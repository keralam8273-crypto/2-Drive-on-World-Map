import { cloneAutoDriveConfig } from './configs';
import {
  evaluateSafetyInvariants,
  LateralController,
  LongitudinalController,
} from './controllers';
import { evaluateFrontierCorridors } from './planner';
import { RecoveryStateMachine } from './recoveryStateMachine';
import { BreadcrumbTrail, OscillationDampener, SpatialFailureMemory } from './spatialMemory';
import {
  ActuatorCommand,
  AutoDriveConfig,
  AutoDriveStepResult,
  DiagnosticSnapshot,
  IActuatorSink,
  ILogger,
  IPerceptionProvider,
  IWorldFallbackHandler,
  PerceptionFrame,
  ProfileId,
} from './types';

/**
 * Complete, HAL-decoupled Auto-Drive Controller.
 * Works identically in Game Worlds (Unity/Godot/WebGL/Canvas/3D/2D) and
 * Real-World / Simulation Robotics (ROS2/Python/C++ port) via:
 *   - IPerceptionProvider -> PerceptionFrame
 *   - AutoDriveController.step(frame, dt) -> ActuatorCommand + DiagnosticSnapshot
 *   - IActuatorSink <- ActuatorCommand
 */
export class AutoDriveController {
  private config: AutoDriveConfig;
  private readonly longitudinal = new LongitudinalController();
  private readonly lateral = new LateralController();
  private readonly recovery = new RecoveryStateMachine();
  private readonly failureMemory: SpatialFailureMemory;
  private readonly oscillator = new OscillationDampener();
  private readonly breadcrumbs = new BreadcrumbTrail(64, 4.5);
  private lastHeartbeatSec = 0;
  private lastDiag: DiagnosticSnapshot | null = null;
  private readonly logger?: ILogger;
  private readonly fallback?: IWorldFallbackHandler;

  constructor(
    profile: ProfileId = 'GAME_ARCADE',
    overrides?: Partial<AutoDriveConfig>,
    options?: { logger?: ILogger; fallback?: IWorldFallbackHandler },
  ) {
    this.config = {
      ...cloneAutoDriveConfig(profile),
      ...(overrides ?? {}),
    };
    this.failureMemory = new SpatialFailureMemory(
      this.config.recovery.failureCellSizeM,
      this.config.recovery.failureMemoryTtlSec,
    );
    this.logger = options?.logger;
    this.fallback = options?.fallback;
  }

  public getConfig(): AutoDriveConfig {
    return this.config;
  }

  public setProfile(profile: ProfileId): void {
    this.config = cloneAutoDriveConfig(profile);
    this.failureMemory.configure(
      this.config.recovery.failureCellSizeM,
      this.config.recovery.failureMemoryTtlSec,
    );
    this.reset();
  }

  public heartbeat(nowSec: number): void {
    this.lastHeartbeatSec = nowSec;
  }

  public shiftOrigin(dx: number, dz: number): void {
    this.failureMemory.shiftOrigin(dx, dz);
    this.breadcrumbs.shiftOrigin(dx, dz);
    this.recovery.shiftOrigin(dx, dz);
  }

  public getFailureMemory(): SpatialFailureMemory {
    return this.failureMemory;
  }

  public getBreadcrumbs(): BreadcrumbTrail {
    return this.breadcrumbs;
  }

  public getLastDiagnostics(): DiagnosticSnapshot | null {
    return this.lastDiag;
  }

  public reset(): void {
    this.longitudinal.reset();
    this.lateral.reset();
    this.recovery.reset();
    this.oscillator.reset();
  }

  public step(frame: PerceptionFrame, dt: number): AutoDriveStepResult {
    const now = frame.timestampSec;
    if (this.lastHeartbeatSec === 0) this.lastHeartbeatSec = now;

    // 1. Real-world safety invariants & sensor-health validation
    const safetyEval = evaluateSafetyInvariants(frame, this.config, this.lastHeartbeatSec, now);

    // Record breadcrumb whenever localized, safe & making progress
    if (!frame.sensors.localizationLost && !safetyEval.hardStop && frame.kinematics.speedMps > 1.2) {
      this.breadcrumbs.push(frame.pose, now, frame.road.confidence > 0.7 && Math.abs(frame.road.curvature) < 0.03);
    }

    if (safetyEval.hardStop) {
      const safeCmd: ActuatorCommand = {
        throttle: 0,
        brake: 1.0,
        steering: 0,
        steeringAngleRad: 0,
        reverse: false,
        parkingBrake: this.config.recovery.isRealWorldSafetyMode || frame.sensors.localizationLost,
        hazards: true,
        horn: false,
        targetSpeedMps: 0,
        mode: 'safe_hold',
        recoveryState: 'L5_SAFE_HOLD',
        reason: safetyEval.status.alertMessage || 'Safety stop triggered',
      };
      const diag = this.buildDiagnostic(frame, safeCmd, safetyEval.status, null, false);
      this.lastDiag = diag;
      this.logger?.warn(`[AutoDrive] ${safeCmd.reason}`);
      return { command: safeCmd, diagnostics: diag };
    }

    // 2. Longitudinal speed & braking plan
    const lon = this.longitudinal.compute(frame, this.config, dt);

    // 3. Lateral steering (with safe overtake offset or frontier exploration on off-route/low-conf)
    let lateralBiasM = 0;
    if (lon.canOvertake && lon.blockingObstacle) {
      lateralBiasM = Math.max(2.2, frame.road.laneWidthM * 0.62);
    }
    const latOut = this.lateral.compute(frame, this.config, dt, lateralBiasM);

    // Blend gently toward best frontier sector when road confidence drops or off-route
    let rawSteer = latOut.steering;
    if (frame.nav.offRoute || frame.road.confidence < 0.35) {
      const frontier = evaluateFrontierCorridors(
        frame.pose,
        frame.obstacles,
        frame.sectorClearances,
        this.failureMemory,
        now,
      );
      const frontierSteer = Math.max(-1, Math.min(1, frontier.angleOffsetRad * 1.4));
      rawSteer = rawSteer * 0.35 + frontierSteer * 0.65;
    }

    // 4. Oscillation dampener (prevents rapid L-R-L thrashing)
    const osc = this.oscillator.update(
      rawSteer,
      now,
      this.config.recovery.oscillationWindowSec,
      this.config.recovery.oscillationFlipThreshold,
    );

    // 5. Escalating Recovery State Machine (L0 -> L5)
    // Treat being blocked by a static barrier or stalled vehicle (not a red/yellow signal or crosswalk)
    // as active intent so the vehicle never freezes indefinitely in L0 emergency_brake.
    const obstructedWhileNotYieldingRule =
      lon.blockingObstacle !== null &&
      !frame.traffic.pedestrianInCrosswalk &&
      frame.traffic.light !== 'red' &&
      frame.traffic.light !== 'yellow' &&
      !(this.config.rules.enforceStopSigns && frame.traffic.hasStopSign && frame.traffic.stopSignDistanceM <= 6);
    const intentActive =
      (lon.targetSpeedMps > 0.6 && !lon.shouldYieldWait) || obstructedWhileNotYieldingRule;
    const recOut = this.recovery.step(
      frame,
      this.config,
      dt,
      intentActive,
      lon.blockingObstacle,
      osc.locked,
      this.failureMemory,
      this.breadcrumbs,
      this.fallback,
      () => this.lastDiag ?? this.buildDiagnostic(frame, baseCmd, safetyEval.status, lon.ttcSec, osc.locked),
    );

    const baseCmd: ActuatorCommand = {
      throttle: lon.throttle,
      brake: lon.brake,
      steering: osc.steer,
      steeringAngleRad: osc.steer * this.config.vehicle.maxSteerAngleRad,
      reverse: false,
      parkingBrake: false,
      hazards: false,
      horn: false,
      targetSpeedMps: lon.targetSpeedMps,
      mode: lon.mode,
      recoveryState: recOut.state,
      reason: lon.reason,
    };

    const finalCmd = recOut.active && recOut.command ? recOut.command : baseCmd;
    const diagnostics = this.buildDiagnostic(
      frame,
      finalCmd,
      safetyEval.status,
      lon.ttcSec,
      osc.locked,
    );
    this.lastDiag = diagnostics;
    return { command: finalCmd, diagnostics };
  }

  /**
   * Convenience tick runner bound to any HAL perception source + actuator sink
   * (Unity Update, Godot _physics_process, ROS2 Timer callback, WebGL rAF).
   */
  public tickHal(
    perception: IPerceptionProvider,
    actuator: IActuatorSink,
    dt: number,
  ): AutoDriveStepResult {
    const frame = perception.readFrame();
    this.heartbeat(frame.timestampSec);
    const result = this.step(frame, dt);
    actuator.applyCommand(result.command);
    return result;
  }

  private buildDiagnostic(
    frame: PerceptionFrame,
    cmd: ActuatorCommand,
    safety: DiagnosticSnapshot['safety'],
    ttcSec: number | null,
    oscillationLocked: boolean,
  ): DiagnosticSnapshot {
    const mem = this.failureMemory.getStats();
    const recTel = this.recovery.getTelemetry();
    return {
      timestampSec: frame.timestampSec,
      profile: this.config.profile,
      recoveryState: cmd.recoveryState,
      mode: cmd.mode,
      stuckTimerSec: recTel.stuckTimerSec,
      attemptCount: recTel.attemptCount,
      cycleCount: recTel.cycleCount,
      failureMemoryCount: mem.failureCount,
      blockedEdgesCount: mem.blockedEdgeCount,
      oscillationLocked,
      targetSpeedMps: cmd.targetSpeedMps,
      ttcSec,
      lastFailureHash: recTel.lastFailureHash,
      safety,
      reason: cmd.reason,
    };
  }
}
