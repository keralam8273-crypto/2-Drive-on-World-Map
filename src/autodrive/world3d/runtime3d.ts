import { AutoDriveController } from '../autoDriveController';
import {
  DiagnosticSnapshot,
  IWorldFallbackHandler,
  NavGraphState,
  RoadGeometry,
  TrafficControlCue,
} from '../types';
import { AutoParkingController } from './autoParking';
import { cloneAutoDrive3DConfig } from './configs';
import { ConvoyController, DeadlockResolver } from './deadlockAndConvoy';
import { Game3DAdapter } from './game3dAdapter';
import { AutoDrivePersistence, FlightRecorder, SharedControlHandoff } from './handoffAndPersistence';
import { MultiLayerSensorRig3D } from './sensorRig3d';
import {
  AutoDrive3DConfig,
  ConvoyTargetState,
  DebugGizmoPayload,
  EnvironmentContext3D,
  HandoffState,
  IWorld3DPhysicsQuery,
  ParkingMode,
  ParkingSlot,
  ParkingStatus,
  PlayerInput3D,
  Profile3DId,
  SaveLoadSnapshot,
  SensorRigScanResult,
  V2VAgentInfo,
  VehicleActuatorCommand,
  VehiclePriorityClass,
  VehicleTelemetry,
  World3DRigidBodyState,
} from './types';

export interface AutoDrive3DStepInput {
  rb: World3DRigidBodyState;
  physics: IWorld3DPhysicsQuery;
  road: Partial<RoadGeometry>;
  nav: NavGraphState;
  traffic: TrafficControlCue;
  env: EnvironmentContext3D;
  player: PlayerInput3D;
  vehicleState: {
    fuelLevel: number;
    batterySoc: number;
    isElectric: boolean;
    engineTempC: number;
    damageLevel: number;
    brakeFault: boolean;
    steeringFault: boolean;
    passengersSeated: number;
    priorityClass?: VehiclePriorityClass;
    corridorWidthM?: number;
    distanceToPulloutM?: number;
    inIntersection?: boolean;
  };
  v2vPeers?: V2VAgentInfo[];
  convoyLeader?: ConvoyTargetState | null;
  distanceToCameraM?: number;
  timestampSec: number;
  dt: number;
}

export interface AutoDrive3DStepOutput {
  command: VehicleActuatorCommand;
  telemetry: VehicleTelemetry;
  scan: SensorRigScanResult;
  handoff: HandoffState;
  parking: ParkingStatus;
  diagnostics: DiagnosticSnapshot | null;
  gizmos: DebugGizmoPayload;
}

/**
 * Unified Phase 2 + Phase 3 3D Auto-Drive Runtime Layer.
 * Orchestrates:
 *  - MultiLayerSensorRig3D (LOD-budgeted rays/sweep/proximity)
 *  - Game3DAdapter (rigidbody -> PerceptionFrame + VehicleActuatorCommand + traps)
 *  - Phase 1 AutoDriveController (L0-L5 recovery, spatial memory, planning)
 *  - DeadlockResolver (V2V tie-breaking) & ConvoyController
 *  - AutoParkingController (8 modes + lot/station orchestration)
 *  - SharedControlHandoff (manual <-> auto blending & instant override)
 *  - FlightRecorder (rolling 15-30s JSON black-box) & AutoDrivePersistence
 */
export class AutoDrive3DRuntime {
  private readonly cfg: AutoDrive3DConfig;
  private readonly core: AutoDriveController;
  private readonly adapter = new Game3DAdapter();
  private readonly scanner = new MultiLayerSensorRig3D();
  private readonly parking = new AutoParkingController();
  private readonly deadlock = new DeadlockResolver();
  private readonly convoy = new ConvoyController();
  private readonly handoff = new SharedControlHandoff();
  private readonly recorder: FlightRecorder;
  private lastParkingSlot: ParkingSlot | null = null;
  private lastTelemetry: VehicleTelemetry | null = null;
  private lastNav: NavGraphState | null = null;
  private lastPose: { x: number; y: number; z: number; yaw: number; pitch: number; roll: number } | null = null;

  constructor(
    profile: Profile3DId = 'GAME_3D_ARCADE',
    fallback?: IWorldFallbackHandler,
  ) {
    this.cfg = cloneAutoDrive3DConfig(profile);
    this.core = new AutoDriveController(this.cfg.base.profile, this.cfg.base, { fallback });
    this.recorder = new FlightRecorder(this.cfg.recorder.retentionSec, this.cfg.recorder.sampleHz);
  }

  public getConfig(): AutoDrive3DConfig {
    return this.cfg;
  }

  public getCoreController(): AutoDriveController {
    return this.core;
  }

  public getFlightRecorder(): FlightRecorder {
    return this.recorder;
  }

  public startParking(mode: ParkingMode, slot: ParkingSlot): void {
    this.lastParkingSlot = slot;
    this.parking.start(mode, slot);
  }

  public cancelParking(): void {
    this.parking.cancel();
    this.lastParkingSlot = null;
  }

  public reset(): void {
    this.core.reset();
    this.adapter.reset();
    this.scanner.reset();
    this.parking.cancel();
    this.handoff.reset(true);
    this.recorder.clear();
  }

  public saveState(vehicleId: string, savedAtSec: number): SaveLoadSnapshot | null {
    if (!this.lastTelemetry || !this.lastPose) return null;
    return AutoDrivePersistence.serialize({
      savedAtSec,
      vehicleId,
      profile: this.cfg.id,
      pose: this.lastPose,
      telemetry: this.lastTelemetry,
      routeGoalNodeId: this.lastNav?.goalNodeId ?? null,
      remainingDistanceM: this.lastNav?.remainingDistanceM ?? 0,
      failureMemory: this.core.getFailureMemory(),
      breadcrumbs: this.core.getBreadcrumbs(),
    });
  }

  public loadState(snapshot: SaveLoadSnapshot): void {
    AutoDrivePersistence.restoreMemory(
      snapshot,
      this.core.getFailureMemory(),
      this.core.getBreadcrumbs(),
    );
  }

  public step(input: AutoDrive3DStepInput): AutoDrive3DStepOutput {
    const { substeps, stepDtSec } = this.adapter.computePhysicsSubsteps(input.dt, this.cfg);
    const frameDtSec = stepDtSec * substeps;
    const now = input.timestampSec;

    // 1. Multi-layer 3D sensor scan (LOD budgeted)
    const scan = this.scanner.scan(
      input.rb,
      input.physics,
      this.cfg,
      now,
      input.distanceToCameraM ?? 0,
    );

    // 2. Build 3D telemetry (airborne, rollover, hydroplaning, mud, energy, DTCs)
    const telemetry = this.adapter.buildTelemetry(input.rb, scan, input.env, this.cfg, {
      timestampSec: now,
      fuelLevel: input.vehicleState.fuelLevel,
      batterySoc: input.vehicleState.batterySoc,
      isElectric: input.vehicleState.isElectric,
      engineTempC: input.vehicleState.engineTempC,
      damageLevel: input.vehicleState.damageLevel,
      brakeFault: input.vehicleState.brakeFault,
      steeringFault: input.vehicleState.steeringFault,
      passengersSeated: input.vehicleState.passengersSeated,
    });
    this.lastTelemetry = telemetry;
    this.lastNav = input.nav;
    this.lastPose = {
      x: input.rb.position.x,
      y: input.rb.position.y,
      z: input.rb.position.z,
      yaw: input.rb.eulerRad.yaw,
      pitch: input.rb.eulerRad.pitch,
      roll: input.rb.eulerRad.roll,
    };

    // 3. Player handoff state
    const handoffState = this.handoff.step(input.player, this.cfg, frameDtSec);

    // 4. V2V Deadlock resolution
    const deadlockRes = input.v2vPeers?.length
      ? this.deadlock.resolve(
          {
            vehicleId: input.rb.vehicleId,
            priorityClass: input.vehicleState.priorityClass ?? 'civilian',
            position: input.rb.position,
            yawRad: input.rb.eulerRad.yaw,
            speedMps: telemetry.speedMps,
            slopeGrade: Math.tan(input.rb.eulerRad.pitch),
            distanceToPulloutM: input.vehicleState.distanceToPulloutM ?? 20,
            corridorWidthM: input.vehicleState.corridorWidthM ?? (input.road.laneWidthM ?? 3.6) * 2,
            inIntersectionOrChokepoint: Boolean(input.vehicleState.inIntersection),
            intent: 'straight',
          },
          input.v2vPeers,
        )
      : {
          inConflict: false,
          deadlockOwnerId: null,
          egoMustYield: false,
          egoShouldPullout: false,
          recommendedSpeedCapMps: null,
          reason: 'Clear',
          tieBreakRule: 'none' as const,
        };

    // 5. Phase 1 PerceptionFrame & core AutoDriveController step
    const frame = this.adapter.toPerceptionFrame(
      input.rb,
      scan,
      input.road,
      input.nav,
      input.traffic,
      input.env,
    );
    this.core.heartbeat(now);

    // Temporarily pause stuck escalation while airborne
    const coreOut = this.core.step(frame, telemetry.airborne ? 0 : frameDtSec);
    let baseCmd = coreOut.command;

    // 6. Auto-Parking override if active
    const parkOut = this.parking.step(input.rb, scan, this.cfg, frameDtSec);
    let overrideMode: VehicleActuatorCommand['mode'] | undefined;
    let customReason: string | undefined;
    if (parkOut.active) {
      baseCmd = {
        ...baseCmd,
        steering: parkOut.steering,
        throttle: parkOut.throttle,
        brake: parkOut.brake,
        reverse: parkOut.reverse,
        parkingBrake: parkOut.parkingBrake,
        hazards: parkOut.hazards,
        targetSpeedMps: parkOut.status.phase === 'COMPLETE' ? 0 : this.cfg.parking.creepSpeedMps,
        mode: 'creep',
        reason: parkOut.status.reason,
      };
      overrideMode = parkOut.status.phase === 'ABORTED_PULLOVER' ? 'emergency_pullover' : 'auto_parking';
      customReason = parkOut.status.reason;
    } else if (deadlockRes.inConflict && deadlockRes.egoMustYield) {
      baseCmd = {
        ...baseCmd,
        throttle: 0,
        brake: Math.max(baseCmd.brake, 0.75),
        targetSpeedMps: 0,
        mode: 'yield',
        reason: deadlockRes.reason,
      };
      customReason = deadlockRes.reason;
    } else if (input.convoyLeader) {
      const convoyOut = this.convoy.compute(
        input.rb.position,
        input.rb.eulerRad.yaw,
        telemetry.speedMps,
        input.convoyLeader,
        this.cfg,
      );
      baseCmd = {
        ...baseCmd,
        targetSpeedMps: Math.min(baseCmd.targetSpeedMps, convoyOut.targetSpeedMps),
        steering: baseCmd.steering * 0.4 + convoyOut.steeringBias * 0.6,
        throttle: convoyOut.targetSpeedMps > telemetry.speedMps ? Math.max(0.18, baseCmd.throttle) : 0,
        brake: convoyOut.targetSpeedMps < telemetry.speedMps - 1.5 ? Math.max(0.45, baseCmd.brake) : baseCmd.brake,
        reason: convoyOut.reason,
      };
      overrideMode = 'convoy_follow';
      customReason = convoyOut.reason;
    }

    // 7. Build full capability-aware VehicleActuatorCommand
    const autoCmd = this.adapter.buildVehicleCommand({
      baseCmd,
      rb: input.rb,
      scan,
      telemetry,
      env: input.env,
      cfg: this.cfg,
      dt: frameDtSec,
      overrideMode,
      parkingMirrorFold: parkOut.mirrorFold,
      parkingGearLock: parkOut.gearLockP,
      parkingDoneChime: parkOut.doneChime,
      indicatorOverride: parkOut.active ? parkOut.indicators : undefined,
      customReason,
    });

    // 8. Blend with manual player input via SharedControlHandoff
    const finalCmd = this.handoff.blendCommand(autoCmd, input.player);

    // 9. Record rolling Black-Box Flight Recorder sample
    this.recorder.record(frame, finalCmd.recoveryState, finalCmd, telemetry, coreOut.diagnostics);

    // 10. Non-figurative 3D debug gizmos payload
    const gizmos: DebugGizmoPayload = {
      recoveryState: finalCmd.recoveryState,
      deadlockOwnerId: deadlockRes.deadlockOwnerId,
      cones: scan.sectorClearances.map((s) => ({
        origin: input.rb.position,
        angleOffsetRad: s.angleOffsetRad,
        lengthM: s.clearanceM,
        drivable: s.drivable,
      })),
      blockedTtls: [],
      heatCells: [],
      parkingSlotOutline: this.lastParkingSlot
        ? {
            center: this.lastParkingSlot.center,
            yawRad: this.lastParkingSlot.yawRad,
            lengthM: this.lastParkingSlot.lengthM,
            widthM: this.lastParkingSlot.widthM,
          }
        : null,
      overheadWarning: scan.overheadBlocked,
    };

    return {
      command: finalCmd,
      telemetry,
      scan,
      handoff: handoffState,
      parking: parkOut.status,
      diagnostics: coreOut.diagnostics,
      gizmos,
    };
  }
}
