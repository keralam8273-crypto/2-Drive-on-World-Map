import { normalizeAngle } from './planner';
import {
  AutoDriveConfig,
  DriveControlMode,
  Obstacle,
  PerceptionFrame,
  SafetyStatus,
} from './types';

export interface LongitudinalOutput {
  throttle: number;
  brake: number;
  targetSpeedMps: number;
  ttcSec: number | null;
  mode: DriveControlMode;
  blockingObstacle: Obstacle | null;
  reason: string;
  shouldYieldWait: boolean;
  canOvertake: boolean;
}

export interface LateralOutput {
  steering: number; // [-1..1]
  steeringAngleRad: number;
  lookaheadM: number;
}

export interface SafetyEvaluation {
  status: SafetyStatus;
  hardStop: boolean;
}

/**
 * Evaluates hard real-world safety invariants:
 * - Watchdog heartbeat timeout
 * - Stale perception frame / localization loss
 * - Geofence containment
 * - Minimum physical clearance around ego vehicle
 */
export function evaluateSafetyInvariants(
  frame: PerceptionFrame,
  config: AutoDriveConfig,
  lastHeartbeatSec: number,
  nowSec: number,
): SafetyEvaluation {
  const frameAgeSec = nowSec - frame.sensors.timestampSec;
  const heartbeatAgeSec = nowSec - lastHeartbeatSec;

  const watchdogOk = heartbeatAgeSec <= config.watchdog.heartbeatTimeoutSec;
  const sensorsOk =
    frameAgeSec <= config.rules.maxStaleFrameSec &&
    !frame.sensors.localizationLost &&
    frame.sensors.imuOk;

  let geofenceOk = true;
  if (config.rules.requireGeofence && frame.geofence) {
    const d = Math.hypot(
      frame.pose.x - frame.geofence.centerX,
      frame.pose.z - frame.geofence.centerZ,
    );
    geofenceOk = d <= frame.geofence.radiusM;
  }

  let clearanceOk = true;
  let closestHazardDist = Infinity;
  for (const o of frame.obstacles) {
    if (o.relLongitudinalM < -frame.pose.y && Math.abs(o.relLongitudinalM) > config.vehicle.lengthM) {
      continue;
    }
    const lat = Math.abs(o.relLateralM);
    const latReq = config.vehicle.widthM * 0.5 + o.halfWidth + config.rules.minClearanceM * 0.4;
    if (o.relLongitudinalM > 0 && lat < latReq) {
      const gap = Math.max(0, o.relLongitudinalM - o.halfLength - config.vehicle.lengthM * 0.5);
      if (gap < closestHazardDist) closestHazardDist = gap;
      if (
        (o.classification === 'water' || o.classification === 'cliff' || o.classification === 'pedestrian') &&
        gap < config.rules.minClearanceM
      ) {
        clearanceOk = false;
      }
    }
  }

  let alertMessage: string | null = null;
  let hardStop = false;
  if (!watchdogOk) {
    alertMessage = 'WATCHDOG_TIMEOUT: Fail-safe stop';
    hardStop = true;
  } else if (!geofenceOk) {
    alertMessage = 'GEOFENCE_BREACH: Hard stop engaged';
    hardStop = true;
  } else if (!sensorsOk) {
    alertMessage = frame.sensors.localizationLost
      ? 'LOCALIZATION_LOST: Holding position safely'
      : 'STALE_SENSOR_FRAME: Holding position';
    hardStop = true;
  } else if (!clearanceOk) {
    alertMessage = `CRITICAL_CLEARANCE (${closestHazardDist.toFixed(1)}m)`;
    hardStop = true;
  }

  return {
    status: {
      watchdogOk,
      geofenceOk,
      clearanceOk,
      sensorsOk,
      failSafeTriggered: hardStop,
      alertMessage,
    },
    hardStop,
  };
}

/**
 * Longitudinal Controller:
 * - Curvature speed cap: v_max_curve = sqrt(a_lat_max / max(|kappa|, eps))
 * - Time-To-Collision (TTC) & stopping-distance braking with jerk limiting
 * - Grade compensation (uphill boost, downhill engine braking/retarder)
 * - Creep/crawl mode & right-of-way rules (lights, stop signs, crosswalks, overtake check)
 */
export class LongitudinalController {
  private lastAccelCmd = 0;

  public reset(): void {
    this.lastAccelCmd = 0;
  }

  public compute(
    frame: PerceptionFrame,
    config: AutoDriveConfig,
    dt: number,
  ): LongitudinalOutput {
    const v = Math.max(0, frame.kinematics.speedMps);
    const road = frame.road;
    const rules = config.rules;
    const spd = config.speed;

    // 1. Base speed limit + school/hazard + visibility + curvature caps
    let targetSpeed = Math.min(spd.maxSpeedMps, road.speedLimitMps || spd.defaultCruiseMps);
    let mode: DriveControlMode = 'cruise';
    let reason = 'Cruising at target speed';

    if (road.isSchoolOrHazardZone) {
      targetSpeed = Math.min(targetSpeed, spd.schoolZoneLimitMps);
      reason = 'School/hazard zone speed limit';
    }

    // Sensor visibility degradation scaling
    const visFactor = Math.max(0.25, Math.min(1.0, frame.sensors.visibility));
    if (visFactor < 0.75) {
      targetSpeed *= 0.45 + 0.55 * visFactor;
      reason = `Reduced visibility (${Math.round(visFactor * 100)}%)`;
    }

    // Curvature-based cornering speed limit: v_max_curve = sqrt(a_lat_max / max(|kappa|, eps))
    const frictionScale = Math.max(0.35, Math.min(1.1, road.surfaceFriction || 0.85));
    const aLatMax = spd.maxLateralAccelMps2 * frictionScale;
    const absKappa = Math.abs(road.curvature);
    const vCurveMax = Math.sqrt(aLatMax / Math.max(absKappa, 1e-4));
    if (vCurveMax < targetSpeed) {
      targetSpeed = vCurveMax;
      mode = 'cornering';
      reason = `Cornering limit (${(vCurveMax * 3.6).toFixed(0)} km/h)`;
    }

    // Low lane confidence slow-down
    if (road.confidence < 0.45) {
      targetSpeed = Math.min(targetSpeed, Math.max(spd.creepSpeedMps, targetSpeed * 0.55));
      mode = 'creep';
      reason = 'Low road confidence crawl';
    }

    // Dead-end deceleration
    if (road.isDeadEnd) {
      targetSpeed = Math.min(targetSpeed, spd.creepSpeedMps);
      mode = 'yield';
      reason = 'Dead-end approaching';
    }

    // 2. Traffic rules & right-of-way (lights, stop signs, crosswalks, merge yield)
    const tf = frame.traffic;
    let shouldYieldWait = false;

    if (rules.enforceTrafficLights && (tf.light === 'red' || tf.light === 'yellow')) {
      const stopDist = computeStoppingDist(v, spd.comfortDecelMps2, spd.reactionTimeSec, 1.5);
      if (tf.light === 'red' && tf.lightDistanceM <= Math.max(24, stopDist + 8)) {
        targetSpeed = 0;
        mode = 'yield';
        shouldYieldWait = true;
        reason = `Red light (${Math.round(tf.lightDistanceM)}m)`;
      } else if (tf.light === 'yellow' && tf.lightDistanceM > 6 && tf.lightDistanceM <= Math.max(26, stopDist + 8)) {
        targetSpeed = 0;
        mode = 'yield';
        reason = `Yellow light slow/stop (${Math.round(tf.lightDistanceM)}m)`;
      }
    }

    if (rules.enforceStopSigns && tf.hasStopSign && tf.stopSignDistanceM <= 18) {
      targetSpeed = tf.stopSignDistanceM <= 6 ? 0 : Math.min(targetSpeed, spd.creepSpeedMps);
      mode = 'yield';
      shouldYieldWait = tf.stopSignDistanceM <= 6;
      reason = 'Stop sign yield';
    }

    if (rules.enforceCrosswalks && tf.hasCrosswalk && tf.pedestrianInCrosswalk && tf.crosswalkDistanceM <= 22) {
      targetSpeed = 0;
      mode = 'yield';
      shouldYieldWait = true;
      reason = 'Yielding to pedestrian in crosswalk';
    }

    if (tf.yieldMergePriority) {
      targetSpeed = Math.min(targetSpeed, spd.creepSpeedMps);
      mode = 'yield';
      reason = 'Merge right-of-way yield';
    }

    // 3. Obstacle TTC & stopping-distance evaluation
    let blockingObstacle: Obstacle | null = null;
    let minGap = Infinity;
    let minTtc: number | null = null;
    let emergencyBrake = false;

    const egoHalfW = config.vehicle.widthM * 0.5;
    const egoHalfL = config.vehicle.lengthM * 0.5;

    for (const o of frame.obstacles) {
      if (o.relLongitudinalM <= 0) continue;
      const latCorridor = egoHalfW + o.halfWidth + rules.minClearanceM * 0.55;
      if (Math.abs(o.relLateralM) > latCorridor) continue;

      const gap = Math.max(0, o.relLongitudinalM - o.halfLength - egoHalfL);
      const closing = Math.max(0.01, o.closingSpeedMps > 0 ? o.closingSpeedMps : v);
      const ttc = gap / closing;

      if (gap < minGap) {
        minGap = gap;
        blockingObstacle = o;
      }
      if (minTtc === null || ttc < minTtc) minTtc = ttc;
    }

    let canOvertake = false;
    if (blockingObstacle) {
      const stopComfort = computeStoppingDist(v, spd.comfortDecelMps2, spd.reactionTimeSec, spd.minStopMarginM);
      const stopEmergency = computeStoppingDist(v, spd.emergencyDecelMps2, 0.15, 1.4);

      if (minGap <= stopEmergency || (minTtc !== null && minTtc < 1.15 && v > 1.8)) {
        targetSpeed = 0;
        emergencyBrake = true;
        mode = 'emergency_brake';
        reason = `Emergency brake (${blockingObstacle.classification} ${minGap.toFixed(1)}m)`;
      } else if (minGap <= stopComfort + 4.0) {
        if (
          rules.allowOvertaking &&
          blockingObstacle.isDynamic &&
          blockingObstacle.classification === 'vehicle' &&
          road.oncomingClear &&
          road.visibilityMeters >= rules.overtakeMinVisibilityM &&
          minGap >= Math.max(5.5, rules.minClearanceM * 2.5)
        ) {
          canOvertake = true;
          mode = 'overtake';
          reason = 'Safe overtake opportunity';
        } else {
          const creepRatio = Math.max(0, (minGap - spd.minStopMarginM) / Math.max(4, stopComfort));
          targetSpeed = Math.min(targetSpeed, creepRatio > 0.25 ? spd.creepSpeedMps * creepRatio : 0);
          mode = targetSpeed <= 0.05 ? 'yield' : 'creep';
          shouldYieldWait = blockingObstacle.isDynamic && targetSpeed <= 0.1;
          reason = `Following/yielding (${blockingObstacle.classification} ${minGap.toFixed(1)}m)`;
        }
      }
    }

    // 4. Longitudinal acceleration target with jerk limiting
    const safeDt = Math.max(0.016, Math.min(0.15, dt));
    let desiredAccel = (targetSpeed - v) * 1.15;

    // Grade compensation: boost uphill torque, retard downhill speed
    const grade = frame.kinematics.grade ?? road.grade ?? 0;
    if (grade > 0.02 && targetSpeed > 0.2) {
      desiredAccel += grade * 9.81 * spd.gradeBoostGain;
    } else if (grade < -0.02) {
      desiredAccel += grade * 9.81 * spd.downhillBrakeGain;
    }

    if (emergencyBrake) {
      desiredAccel = -spd.emergencyDecelMps2;
    } else {
      const maxAccelDelta = spd.maxJerkMps3 * safeDt;
      desiredAccel = clamp(
        desiredAccel,
        this.lastAccelCmd - maxAccelDelta,
        this.lastAccelCmd + maxAccelDelta,
      );
      desiredAccel = clamp(desiredAccel, -spd.comfortDecelMps2, 3.8);
    }
    this.lastAccelCmd = desiredAccel;

    let throttle = 0;
    let brake = 0;
    if (targetSpeed <= 0.05 && v < 0.35) {
      brake = emergencyBrake ? 1.0 : 0.72;
    } else if (desiredAccel >= 0) {
      throttle = clamp(desiredAccel / 3.2, 0, 1);
      brake = 0;
    } else {
      throttle = 0;
      const denom = emergencyBrake ? spd.emergencyDecelMps2 : Math.max(2.0, spd.comfortDecelMps2);
      brake = clamp(-desiredAccel / denom, 0, 1);
    }

    return {
      throttle,
      brake,
      targetSpeedMps: Math.max(0, targetSpeed),
      ttcSec: minTtc,
      mode,
      blockingObstacle,
      reason,
      shouldYieldWait,
      canOvertake,
    };
  }
}

/**
 * Hybrid Pure Pursuit + Stanley Lateral Controller:
 * - Velocity-aware lookahead
 * - Steering rate limiter
 * - Understeer / slip compensation
 * - Low-confidence intersection/missing-lane damping
 */
export class LateralController {
  private lastSteerAngleRad = 0;

  public reset(): void {
    this.lastSteerAngleRad = 0;
  }

  public compute(
    frame: PerceptionFrame,
    config: AutoDriveConfig,
    dt: number,
    lateralBiasM = 0,
  ): LateralOutput {
    const v = Math.max(0.5, Math.abs(frame.kinematics.speedMps));
    const lat = config.lateral;
    const veh = config.vehicle;

    // Velocity-aware lookahead distance
    const lookaheadM = clamp(
      lat.lookaheadMinM + lat.lookaheadTimeSec * v,
      lat.lookaheadMinM,
      lat.lookaheadMaxM,
    );

    const effectiveCrossTrack = frame.road.laneCenterOffsetM - lateralBiasM;

    // 1. Pure Pursuit term (either toward explicit lookahead point or geometric lane projection)
    let alpha: number;
    if (frame.road.lookaheadPoint) {
      const dx = frame.road.lookaheadPoint.x - frame.pose.x;
      const dz = frame.road.lookaheadPoint.z - frame.pose.z;
      const targetYaw = Math.atan2(dz, dx);
      alpha = normalizeAngle(targetYaw - frame.pose.yaw);
    } else {
      alpha = normalizeAngle(
        frame.road.laneHeadingErrorRad + Math.atan2(effectiveCrossTrack, lookaheadM),
      );
    }
    const purePursuitAngle = Math.atan2(2 * veh.wheelbaseM * Math.sin(alpha), lookaheadM);

    // 2. Stanley term (heading error + cross-track error inversely proportional to speed)
    const stanleyAngle =
      frame.road.laneHeadingErrorRad +
      Math.atan2(lat.stanleyGain * effectiveCrossTrack, v + 1.2);

    // 3. Weighted blend
    let rawAngle =
      purePursuitAngle * lat.purePursuitWeight + stanleyAngle * lat.stanleyWeight;

    // 4. Slip / understeer compensation
    const slip = Math.max(0, Math.min(1, frame.kinematics.slipRatio));
    rawAngle *= 1 + slip * lat.understeerGain;

    // 5. Low-confidence damping (missing lane markings / ambiguous intersection)
    const conf = Math.max(0.15, Math.min(1, frame.road.confidence));
    if (conf < 0.55) {
      rawAngle *= lat.lowConfidenceDamp + (1 - lat.lowConfidenceDamp) * (conf / 0.55);
    }

    // 6. Clamp to physical lock & steering rate limit
    const clampedTarget = clamp(rawAngle, -veh.maxSteerAngleRad, veh.maxSteerAngleRad);
    const maxStep = veh.maxSteerRateRadPerSec * Math.max(0.016, Math.min(0.15, dt));
    const limitedAngle = clamp(
      clampedTarget,
      this.lastSteerAngleRad - maxStep,
      this.lastSteerAngleRad + maxStep,
    );
    this.lastSteerAngleRad = limitedAngle;

    return {
      steering: clamp(limitedAngle / Math.max(0.05, veh.maxSteerAngleRad), -1, 1),
      steeringAngleRad: limitedAngle,
      lookaheadM,
    };
  }
}

export function computeStoppingDist(
  speedMps: number,
  decelMps2: number,
  reactionTimeSec: number,
  marginM: number,
): number {
  const safeDecel = Math.max(1.0, decelMps2);
  return speedMps * reactionTimeSec + (speedMps * speedMps) / (2 * safeDecel) + marginM;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
