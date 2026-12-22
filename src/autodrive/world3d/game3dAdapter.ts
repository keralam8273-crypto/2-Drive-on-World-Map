import {
  ActuatorCommand,
  NavGraphState,
  Obstacle,
  PerceptionFrame,
  RoadGeometry,
  SensorHealth,
  TrafficControlCue,
} from '../types';
import { getSurfaceFriction } from './sensorRig3d';
import {
  AudioVfxEvent,
  AutoDrive3DConfig,
  EnvironmentContext3D,
  GearPosition,
  HalCapabilities,
  SensorRigScanResult,
  SurfaceMaterialTag,
  VehicleActuatorCommand,
  VehicleTelemetry,
  World3DRigidBodyState,
} from './types';

export const DEFAULT_GAME_HAL_CAPABILITIES: HalCapabilities = {
  supportedInGame: true,
  supportedInRealWorld: false,
  supportsDoorsAndCabin: true,
  supportsTrailerHitch: true,
  supportsRespawnOrTow: true,
  supportsDiffLock: true,
  supportsV2VRadio: true,
  supportsAutoDip: true,
  supportsAudioVfxEvents: true,
};

export const DEFAULT_REAL_WORLD_HAL_CAPABILITIES: HalCapabilities = {
  supportedInGame: false,
  supportedInRealWorld: true,
  supportsDoorsAndCabin: false,
  supportsTrailerHitch: false,
  supportsRespawnOrTow: false,
  supportsDiffLock: true,
  supportsV2VRadio: true,
  supportsAutoDip: true,
  supportsAudioVfxEvents: false,
};

/**
 * Game3DAdapter bridges a 3D physics rigidbody (Unity/Godot/Three.js) into
 * the Phase 1 PerceptionFrame and translates ActuatorCommand + subsystem state
 * into a capability-aware VehicleActuatorCommand with physics-trap protection.
 */
export class Game3DAdapter {
  private frameCounter = 0;
  private airborneSettleTimerSec = 0;
  private idleAtStopTimerSec = 0;
  private mudRockTimerSec = 0;
  private mudRockReversePhase = false;
  private prevLowSpeedMode: 'forward' | 'reverse' = 'forward';
  private lastGear: GearPosition = 'P';
  private capabilities: HalCapabilities;

  constructor(capabilities: HalCapabilities = DEFAULT_GAME_HAL_CAPABILITIES) {
    this.capabilities = { ...capabilities };
  }

  public setCapabilities(capabilities: HalCapabilities): void {
    this.capabilities = { ...capabilities };
  }

  public getCapabilities(): HalCapabilities {
    return this.capabilities;
  }

  public reset(): void {
    this.airborneSettleTimerSec = 0;
    this.idleAtStopTimerSec = 0;
    this.mudRockTimerSec = 0;
    this.mudRockReversePhase = false;
    this.prevLowSpeedMode = 'forward';
    this.lastGear = 'P';
  }

  /**
   * Computes sub-stepped fixed timestep count so low-FPS spikes never blow up control stability.
   */
  public computePhysicsSubsteps(rawDtSec: number, cfg: AutoDrive3DConfig): { substeps: number; stepDtSec: number } {
    const clampedDt = Math.max(0.001, Math.min(0.25, rawDtSec));
    const fixed = Math.max(1 / 120, cfg.physics3d.fixedTimestepSec);
    const substeps = Math.min(cfg.physics3d.maxSubsteps, Math.max(1, Math.ceil(clampedDt / fixed)));
    return { substeps, stepDtSec: clampedDt / substeps };
  }

  /**
   * Builds a rich VehicleTelemetry snapshot including airborne, rollover, hydroplaning, and mud-trap detection.
   */
  public buildTelemetry(
    rb: World3DRigidBodyState,
    scan: SensorRigScanResult,
    env: EnvironmentContext3D,
    cfg: AutoDrive3DConfig,
    state: {
      timestampSec: number;
      fuelLevel: number;
      batterySoc: number;
      isElectric: boolean;
      engineTempC: number;
      damageLevel: number;
      brakeFault: boolean;
      steeringFault: boolean;
      passengersSeated: number;
      dtcs?: string[];
    },
  ): VehicleTelemetry {
    const speedMps = Math.hypot(rb.linearVelocity.x, rb.linearVelocity.y, rb.linearVelocity.z);
    const groundedCount = rb.wheels.filter((w) => w.grounded).length;
    const airborne = groundedCount < cfg.physics3d.airborneMinGroundedWheels;

    const tiltRad = Math.acos(Math.max(-1, Math.min(1, rb.up.y)));
    const tiltAngleDeg = (tiltRad * 180) / Math.PI;
    const cgRatio = rb.centerOfMassHeightM / Math.max(0.8, rb.trackWidthM * 0.5);
    const rolloverRisk = Math.max(
      0,
      Math.min(1, (tiltAngleDeg * cgRatio * cfg.physics3d.cgRolloverFactor) / cfg.physics3d.rolloverTiltHardDeg),
    );

    const avgSlip = rb.wheels.length
      ? rb.wheels.reduce((acc, w) => acc + w.slipRatio, 0) / rb.wheels.length
      : 0;
    const avgWear = rb.wheels.length
      ? rb.wheels.reduce((acc, w) => acc + w.wear, 0) / rb.wheels.length
      : 0;
    const hasPuncture = rb.wheels.some((w) => w.punctured);
    const avgRpm = rb.wheels.length
      ? rb.wheels.reduce((acc, w) => acc + Math.abs(w.rpm), 0) / rb.wheels.length
      : 0;

    const currentSurface: SurfaceMaterialTag = rb.wheels.find((w) => w.grounded)?.surface ?? scan.surfaceAhead;
    const wetFactor = currentSurface === 'wet_asphalt' || currentSurface === 'water' ? 1 : env.rainIntensity;
    const hydroplaningRisk = Math.max(0, Math.min(1, wetFactor * Math.max(0, (speedMps - 12) / 18)));

    const softSurface =
      currentSurface === 'mud' || currentSurface === 'sand' || currentSurface === 'snow';
    const mudTrapped =
      !airborne &&
      softSurface &&
      avgSlip >= cfg.mudRocking.slipTriggerRatio &&
      speedMps <= cfg.mudRocking.speedStuckMps;

    const overheatingDerate = state.engineTempC >= cfg.energy.overheatDerateC;
    const dtcs = [...(state.dtcs ?? [])];
    if (overheatingDerate && !dtcs.includes('P0217_OVERHEAT')) dtcs.push('P0217_OVERHEAT');
    if (state.brakeFault && !dtcs.includes('C0040_BRAKE_FAULT')) dtcs.push('C0040_BRAKE_FAULT');
    if (state.steeringFault && !dtcs.includes('C0545_STEER_FAULT')) dtcs.push('C0545_STEER_FAULT');
    if (hasPuncture && !dtcs.includes('C0750_TIRE_PUNCTURE')) dtcs.push('C0750_TIRE_PUNCTURE');
    if (state.fuelLevel < cfg.energy.lowFuelThreshold && !state.isElectric && !dtcs.includes('P0460_LOW_FUEL')) {
      dtcs.push('P0460_LOW_FUEL');
    }
    if (state.batterySoc < cfg.energy.lowBatteryThreshold && state.isElectric && !dtcs.includes('P0A7F_LOW_SOC')) {
      dtcs.push('P0A7F_LOW_SOC');
    }

    return {
      vehicleId: rb.vehicleId,
      timestampSec: state.timestampSec,
      speedMps,
      rpm: Math.max(750, Math.round(avgRpm * 3.8 + speedMps * 95)),
      gear: this.lastGear,
      fuelLevel: Math.max(0, Math.min(1, state.fuelLevel)),
      batterySoc: Math.max(0, Math.min(1, state.batterySoc)),
      isElectric: state.isElectric,
      engineTempC: state.engineTempC,
      overheatingDerate,
      damageLevel: Math.max(0, Math.min(1, state.damageLevel)),
      dtcs,
      tireWearAvg: avgWear,
      hasPuncture,
      brakeFault: state.brakeFault,
      steeringFault: state.steeringFault,
      airborne,
      wheelsGroundedCount: groundedCount,
      tiltAngleDeg,
      rolloverRisk,
      hydroplaningRisk,
      mudTrapped,
      passengersSeated: state.passengersSeated,
      trailerAttached: rb.trailerAttached,
      trailerJackknifeRisk: rb.trailerJackknifeRisk,
    };
  }

  /**
   * Maps 3D rigidbody + multi-layer scan into the unified Phase 1 PerceptionFrame.
   */
  public toPerceptionFrame(
    rb: World3DRigidBodyState,
    scan: SensorRigScanResult,
    roadInput: Partial<RoadGeometry>,
    nav: NavGraphState,
    traffic: TrafficControlCue,
    env: EnvironmentContext3D,
    extraObstacles: Obstacle[] = [],
  ): PerceptionFrame {
    this.frameCounter += 1;
    const vx =
      rb.linearVelocity.x * rb.forward.x +
      rb.linearVelocity.y * rb.forward.y +
      rb.linearVelocity.z * rb.forward.z;
    const vy =
      rb.linearVelocity.x * rb.right.x +
      rb.linearVelocity.y * rb.right.y +
      rb.linearVelocity.z * rb.right.z;
    const speedMps = Math.hypot(rb.linearVelocity.x, rb.linearVelocity.z);
    const avgSlip = rb.wheels.length
      ? rb.wheels.reduce((s, w) => s + w.slipRatio, 0) / rb.wheels.length
      : 0;
    const avgRpm = rb.wheels.length
      ? rb.wheels.reduce((s, w) => s + w.rpm, 0) / rb.wheels.length
      : 0;
    const grade = Math.tan(rb.eulerRad.pitch);
    const groundedSurface = rb.wheels.find((w) => w.grounded)?.surface ?? scan.surfaceAhead;
    const friction = Math.min(getSurfaceFriction(groundedSurface), scan.surfaceFrictionAhead);

    // Visibility scaled by weather, night, fog, and glare
    const visPenalty = Math.max(
      env.fogDensity * 0.72,
      env.rainIntensity * 0.42,
      env.glareIntensity * 0.48,
      env.isNight ? 0.25 : 0,
    );
    const visibility = Math.max(0.1, 1 - visPenalty);
    const visibilityMeters = Math.max(12, 120 * visibility);

    const sensors: SensorHealth = {
      timestampSec: scan.timestampSec,
      localizationLost: env.gnssDropout || !nav.hasValidRoute,
      visibility,
      occlusion: Math.min(1, env.fogDensity * 0.55),
      lidarOk: true,
      cameraOk: env.glareIntensity < 0.92,
      imuOk: true,
    };

    const road: RoadGeometry = {
      laneCenterOffsetM: roadInput.laneCenterOffsetM ?? 0,
      laneHeadingErrorRad: roadInput.laneHeadingErrorRad ?? 0,
      laneWidthM: roadInput.laneWidthM ?? 3.6,
      curvature: roadInput.curvature ?? 0,
      confidence: roadInput.confidence ?? (nav.hasValidRoute ? 0.9 : 0.2),
      speedLimitMps: roadInput.speedLimitMps ?? 16.0,
      isOneWay: roadInput.isOneWay ?? false,
      isSchoolOrHazardZone: Boolean(
        roadInput.isSchoolOrHazardZone || env.inConstructionZone || env.inOneLaneBridge,
      ),
      isDeadEnd: Boolean(roadInput.isDeadEnd || scan.overheadBlocked),
      surfaceFriction: friction,
      grade,
      leftBoundary: roadInput.leftBoundary ?? [],
      rightBoundary: roadInput.rightBoundary ?? [],
      lookaheadPoint: roadInput.lookaheadPoint ?? null,
      tangentX: roadInput.tangentX ?? rb.forward.x,
      tangentZ: roadInput.tangentZ ?? rb.forward.z,
      oncomingClear: roadInput.oncomingClear ?? !env.oncomingHighBeamDetected,
      visibilityMeters,
    };

    return {
      frameId: this.frameCounter,
      timestampSec: scan.timestampSec,
      pose: {
        x: rb.position.x,
        y: rb.position.y,
        z: rb.position.z,
        yaw: rb.eulerRad.yaw,
        pitch: rb.eulerRad.pitch,
        roll: rb.eulerRad.roll,
      },
      kinematics: {
        speedMps,
        vx,
        vy,
        accelerationMps2: 0,
        steeringAngleRad: rb.steeringAngleRad,
        wheelRpm: avgRpm,
        slipRatio: avgSlip,
        collidedThisStep: rb.collidedThisStep,
        grade,
      },
      road,
      obstacles: [...scan.detectedObstacles, ...extraObstacles],
      traffic,
      nav,
      sensors,
      sectorClearances: scan.sectorClearances,
      geofence: null,
    };
  }

  /**
   * Augments a Phase 1 ActuatorCommand with 3D physics guards (airborne, rollover,
   * overhead clearance, cliff/water, speed bump, toll gate, mud rocking, auto-dip,
   * emergency vehicle yield, energy reroute, trailer stabilization, cabin & audio/VFX).
   */
  public buildVehicleCommand(params: {
    baseCmd: ActuatorCommand;
    rb: World3DRigidBodyState;
    scan: SensorRigScanResult;
    telemetry: VehicleTelemetry;
    env: EnvironmentContext3D;
    cfg: AutoDrive3DConfig;
    dt: number;
    overrideMode?: VehicleActuatorCommand['mode'];
    parkingMirrorFold?: boolean;
    parkingGearLock?: boolean;
    parkingDoneChime?: boolean;
    indicatorOverride?: VehicleActuatorCommand['lighting']['indicators'];
    customReason?: string;
  }): VehicleActuatorCommand {
    const { baseCmd, rb, scan, telemetry, env, cfg, dt } = params;
    const now = scan.timestampSec;
    const audioVfx: AudioVfxEvent[] = [];

    let throttle = baseCmd.throttle;
    let brake = baseCmd.brake;
    let steering = baseCmd.steering;
    let reverse = baseCmd.reverse;
    let parkingBrake = baseCmd.parkingBrake;
    let hazards = baseCmd.hazards;
    let horn: 'none' | 'courtesy' | 'alert' = baseCmd.horn ? 'courtesy' : 'none';
    let targetSpeedMps = baseCmd.targetSpeedMps;
    let mode: VehicleActuatorCommand['mode'] = params.overrideMode ?? baseCmd.mode;
    let reason = params.customReason ?? baseCmd.reason;
    let diffLockEngaged = false;
    let tcsEnabled = true;
    let limpHomeMode = telemetry.overheatingDerate || telemetry.brakeFault || telemetry.steeringFault;
    let trailerStabilizeBrake = false;
    let indicators: VehicleActuatorCommand['lighting']['indicators'] =
      params.indicatorOverride ??
      (steering < -0.25 ? 'left' : steering > 0.25 ? 'right' : 'off');

    // --- 3D Physics Trap Guards ---
    // 1. Airborne / wheel-lift guard: suppress oscillation & zero inputs mid-air
    if (telemetry.airborne) {
      this.airborneSettleTimerSec = 0.15;
      throttle = 0;
      brake = 0;
      steering *= 0.15;
      reason = 'Airborne / wheel-lift guard active';
      audioVfx.push({ type: 'suspension_bump', intensity: 0.7, timestampSec: now, position: rb.position });
    } else if (this.airborneSettleTimerSec > 0) {
      this.airborneSettleTimerSec = Math.max(0, this.airborneSettleTimerSec - dt);
      steering *= 0.5;
    }

    // 2. High-CG rollover / tilt guard
    if (telemetry.rolloverRisk >= 0.65) {
      throttle = 0;
      brake = Math.max(brake, 0.55);
      // Counter-steer downslope to reduce lateral overturning moment
      const rollSign = rb.eulerRad.roll >= 0 ? -1 : 1;
      steering = rollSign * Math.min(0.65, telemetry.rolloverRisk * 0.75);
      hazards = true;
      reason = `Rollover guard (${telemetry.tiltAngleDeg.toFixed(1)} deg tilt)`;
      if (telemetry.rolloverRisk >= 0.95) {
        brake = 1.0;
        parkingBrake = true;
        mode = 'safe_hold';
      }
    }

    // 3. Cliff / water / overhead clearance hard stop
    if (scan.cliffDetectedAhead || scan.waterDetectedAhead) {
      throttle = 0;
      brake = 1.0;
      hazards = true;
      horn = 'alert';
      targetSpeedMps = 0;
      mode = 'emergency_brake';
      reason = scan.cliffDetectedAhead ? 'Cliff drop detected ahead' : 'Water hazard detected ahead';
    } else if (scan.overheadBlocked) {
      throttle = 0;
      brake = 1.0;
      hazards = true;
      horn = 'alert';
      targetSpeedMps = 0;
      mode = 'emergency_brake';
      reason = `Low overhead clearance (${scan.overheadClearanceM.toFixed(1)}m < vehicle height)`;
    }

    // 4. Speed bump / rumble strip cap
    if (scan.speedBumpDetectedAhead && targetSpeedMps > 6.5) {
      targetSpeedMps = 6.5;
      throttle = Math.min(throttle, 0.35);
      audioVfx.push({ type: 'suspension_bump', intensity: 0.45, timestampSec: now, position: rb.position });
    }

    // 5. Closed toll barrier
    if (
      (env.tollGateClosed && env.tollGateDistanceM !== null && env.tollGateDistanceM < 12) ||
      (scan.tollBarrierAheadM !== null && scan.tollBarrierAheadM < 9)
    ) {
      throttle = 0;
      brake = Math.max(brake, 0.8);
      targetSpeedMps = 0;
      mode = 'yield';
      reason = 'Stopped for closed toll barrier';
    }

    // 6. Emergency vehicle approaching (pull right & yield)
    if (env.emergencyVehicleApproaching) {
      indicators = 'right';
      hazards = false;
      targetSpeedMps = Math.min(targetSpeedMps, 2.5);
      throttle = Math.min(throttle, 0.25);
      steering = Math.min(0.65, steering + 0.32);
      if (telemetry.speedMps <= 1.2) {
        throttle = 0;
        brake = Math.max(brake, 0.6);
        hazards = true;
      }
      mode = 'emergency_pullover';
      reason = `Yielding to emergency vehicle (${env.emergencyVehicleDirection})`;
    }

    // 7. Mud / sand / snow wheelspin rocking
    if (telemetry.mudTrapped) {
      this.mudRockTimerSec += dt;
      if (this.mudRockTimerSec >= cfg.mudRocking.rockCycleSec) {
        this.mudRockTimerSec = 0;
        this.mudRockReversePhase = !this.mudRockReversePhase;
      }
      diffLockEngaged = true;
      tcsEnabled = false; // Allow controlled wheelspin rocking
      reverse = this.mudRockReversePhase;
      throttle = 0.72;
      brake = 0;
      steering = this.mudRockReversePhase ? -0.25 : 0.25;
      mode = 'reverse_recovery';
      reason = this.mudRockReversePhase ? 'Mud rocking: reverse pulse' : 'Mud rocking: forward pulse';
      audioVfx.push({ type: 'mud_spray', intensity: 0.9, surface: 'mud', timestampSec: now, position: rb.position });
    } else {
      this.mudRockTimerSec = 0;
    }

    // 8. Limp-home / overheating / brake or steering fault
    if (limpHomeMode) {
      targetSpeedMps = Math.min(targetSpeedMps, 8.0);
      throttle = Math.min(throttle, 0.45);
      hazards = true;
      if (telemetry.brakeFault || telemetry.steeringFault) {
        targetSpeedMps = Math.min(targetSpeedMps, 4.0);
        reason = telemetry.brakeFault
          ? 'Brake fault: emergency limp-home'
          : 'Steering fault: emergency limp-home';
      }
    }

    // 9. Trailer jackknife guard
    if (rb.trailerAttached && rb.trailerJackknifeRisk >= 0.55) {
      trailerStabilizeBrake = true;
      throttle = 0;
      brake = Math.max(brake, 0.35);
      steering *= 0.35;
      reason = 'Trailer jackknife guard active';
    }

    // 10. Low fuel / low battery station reroute request
    const needsFuel = !telemetry.isElectric && telemetry.fuelLevel <= cfg.energy.lowFuelThreshold;
    const needsCharge = telemetry.isElectric && telemetry.batterySoc <= cfg.energy.lowBatteryThreshold;
    const requestFuelStationReroute = needsFuel && Boolean(env.hasNearestServiceStation);
    const requestChargeStationReroute = needsCharge && Boolean(env.hasNearestServiceStation);

    // 11. Gear & auto-start-stop
    const gear: GearPosition = params.parkingGearLock
      ? 'P'
      : parkingBrake && telemetry.speedMps < 0.25
        ? 'P'
        : reverse
          ? 'R'
          : diffLockEngaged
            ? 'L'
            : 'D';
    this.lastGear = gear;

    if (telemetry.speedMps < 0.15 && brake > 0.3 && throttle < 0.05) {
      this.idleAtStopTimerSec += dt;
    } else {
      this.idleAtStopTimerSec = 0;
    }
    const autoStartStopEngaged = !telemetry.isElectric && this.idleAtStopTimerSec >= 3.0 && gear !== 'R';

    // 12. Lighting (DRL, night low/high beam + oncoming auto-dip)
    const lowVisibility = env.isNight || env.fogDensity > 0.35 || env.rainIntensity > 0.45;
    const oncomingClose =
      env.oncomingHighBeamDetected ||
      (env.oncomingVehicleDistanceM !== null && env.oncomingVehicleDistanceM <= cfg.energy.autoDipMinDistM);
    const autoDipActive = Boolean(this.capabilities.supportsAutoDip && env.isNight && oncomingClose);
    const highBeamOn = env.isNight && !autoDipActive && env.fogDensity < 0.4;
    const lowBeamOn = lowVisibility || highBeamOn;

    // 13. Cabin & Wipers
    const wipersSpeed: 0 | 1 | 2 | 3 =
      env.rainIntensity >= 0.75 ? 3 : env.rainIntensity >= 0.4 ? 2 : env.rainIntensity > 0.08 ? 1 : 0;
    const mirrorDefrost = env.ambientTempC <= 4 || env.fogDensity > 0.5;

    // 14. Audio & VFX events
    if (this.capabilities.supportsAudioVfxEvents) {
      audioVfx.push({
        type: 'engine_rpm',
        intensity: Math.min(1, telemetry.rpm / 6500),
        rpm: telemetry.rpm,
        timestampSec: now,
      });
      if (gear === 'R' && telemetry.speedMps > 0.2) {
        audioVfx.push({ type: 'reverse_beep', intensity: 0.7, timestampSec: now, position: rb.position });
      }
      if (telemetry.hydroplaningRisk > 0.35 || (env.rainIntensity > 0.3 && telemetry.speedMps > 6)) {
        audioVfx.push({ type: 'water_splash', intensity: Math.max(telemetry.hydroplaningRisk, env.rainIntensity * 0.6), surface: 'wet_asphalt', timestampSec: now, position: rb.position });
      }
      if (brake > 0.85 && telemetry.speedMps > 5) {
        audioVfx.push({ type: 'abs_pulse', intensity: brake, timestampSec: now });
        audioVfx.push({ type: 'tire_screech', intensity: Math.min(1, brake * 0.9), timestampSec: now, position: rb.position });
      }
      if (rb.collidedThisStep) {
        audioVfx.push({ type: 'collision_impact', intensity: Math.min(1, rb.impactImpulseN / 5000), timestampSec: now, position: rb.position });
      }
      if (horn !== 'none') {
        audioVfx.push({ type: horn === 'alert' ? 'horn_alert' : 'horn_courtesy', intensity: 0.85, timestampSec: now, position: rb.position });
      }
      if (params.parkingDoneChime) {
        audioVfx.push({ type: 'parking_complete_chime', intensity: 0.8, timestampSec: now });
      }
    }

    // 15. Camera comfort hints
    const isReversing = gear === 'R' || baseCmd.recoveryState === 'L2_REVERSE_ATTEMPT_1' || baseCmd.recoveryState === 'L3_ALTERNATE_REVERSE_AND_BIAS';
    this.prevLowSpeedMode = isReversing ? 'reverse' : 'forward';
    const lookDist = Math.min(10, telemetry.speedMps * 0.35);
    const cameraHint = {
      lookaheadOffsetM: {
        x: (this.prevLowSpeedMode === 'reverse' ? -rb.forward.x : rb.forward.x) * lookDist + rb.right.x * steering * 2.5,
        y: 0,
        z: (this.prevLowSpeedMode === 'reverse' ? -rb.forward.z : rb.forward.z) * lookDist + rb.right.z * steering * 2.5,
      },
      followDamping: isReversing || mode === 'auto_parking' ? 0.85 : 0.45,
      pitchBiasDeg: isReversing ? -6 : Math.min(4, Math.max(-4, -rb.eulerRad.pitch * 15)),
      reverseModeActive: isReversing,
      fovBoostDeg: Math.min(12, Math.max(0, (telemetry.speedMps - 14) * 0.55)),
    };

    const canRespawn = this.capabilities.supportsRespawnOrTow;
    const requestRespawnPose =
      canRespawn && baseCmd.recoveryState === 'L5_SAFE_HOLD' && telemetry.damageLevel >= 0.95
        ? { x: rb.position.x, y: rb.position.y, z: rb.position.z, yaw: rb.eulerRad.yaw, pitch: 0, roll: 0 }
        : null;

    return {
      frameId: baseCmd.recoveryState ? this.frameCounter : 0,
      timestampSec: now,
      steering: Math.max(-1, Math.min(1, steering)),
      steeringAngleRad: Math.max(-1, Math.min(1, steering)) * cfg.base.vehicle.maxSteerAngleRad,
      targetSpeedMps,
      mode,
      recoveryState: baseCmd.recoveryState,
      powertrain: {
        ignitionOn: true,
        autoStartStopEngaged,
        gear,
        throttle: Math.max(0, Math.min(1, throttle)),
        brake: Math.max(0, Math.min(1, brake)),
        parkingBrake,
        creepAssist: mode === 'auto_parking' || targetSpeedMps <= cfg.base.speed.creepSpeedMps,
        launchAssist: false,
        absEnabled: true,
        escEnabled: true,
        tcsEnabled,
        diffLockEngaged: this.capabilities.supportsDiffLock && diffLockEngaged,
        limpHomeMode,
      },
      lighting: {
        indicators: hazards ? 'hazard' : indicators,
        drlOn: true,
        lowBeamOn,
        highBeamOn,
        autoDipActive,
        brakeLightsOn: brake > 0.08,
        reverseLightsOn: gear === 'R',
        hazardsOn: hazards,
      },
      cabin: {
        horn,
        sirenActive: false,
        beaconActive: false,
        wipersSpeed,
        washerActive: false,
        windowsOpenRatio: env.rainIntensity > 0.1 || env.ambientTempC < 10 ? 0 : 0,
        doorsLocked: telemetry.speedMps > 2.5,
        doorOpenFlags: { fl: false, fr: false, rl: false, rr: false, trunk: false, hood: false },
        mirrorsFolded: Boolean(this.capabilities.supportsDoorsAndCabin && params.parkingMirrorFold),
        mirrorDefrost,
        domeLightOn: Boolean(params.parkingGearLock && env.isNight),
      },
      hooks: {
        requestFuelStationReroute,
        requestChargeStationReroute,
        requestRepairOrTow: canRespawn && (telemetry.damageLevel >= 0.9 || telemetry.mudTrapped && telemetry.speedMps < 0.05),
        requestRespawnPose,
        requestEnterExitPassenger: 'none',
        trailerCoupled: this.capabilities.supportsTrailerHitch && rb.trailerAttached,
        trailerStabilizeBrake,
        checkpointTriggerId: null,
      },
      cameraHint,
      audioVfx,
      capabilities: this.capabilities,
      reason,
    };
  }
}
