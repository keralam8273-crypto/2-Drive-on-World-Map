import { normalizeAngle } from '../planner';
import {
  AutoDrive3DConfig,
  ConvoyTargetState,
  DeadlockResolution,
  V2VAgentInfo,
  VehiclePriorityClass,
} from './types';

const PRIORITY_RANK: Record<VehiclePriorityClass, number> = {
  emergency: 100,
  transit: 80,
  heavy_cargo: 70,
  convoy_leader: 60,
  player: 50,
  civilian: 40,
};

/**
 * Deterministic Multi-Agent Deadlock & V2V Tie-Breaking Resolver.
 * Priority ladder for narrow head-on corridors & unmarked intersections:
 *   1. Vehicle priority class (emergency > transit > heavy_cargo > convoy_leader > player > civilian)
 *   2. Uphill right-of-way (agent climbing steeper grade proceeds first)
 *   3. Closest-to-pullout (agent closer to a safe shoulder/pullout yields)
 *   4. Deterministic lexicographical vehicle ID tie-breaker
 */
export class DeadlockResolver {
  public resolve(ego: V2VAgentInfo, peers: V2VAgentInfo[]): DeadlockResolution {
    const egoFwdX = Math.sin(ego.yawRad);
    const egoFwdZ = Math.cos(ego.yawRad);

    let closestConflict: V2VAgentInfo | null = null;
    let closestDist = Infinity;

    for (const p of peers) {
      if (p.vehicleId === ego.vehicleId) continue;
      const dx = p.position.x - ego.position.x;
      const dz = p.position.z - ego.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 22) continue;

      const peerFwdX = Math.sin(p.yawRad);
      const peerFwdZ = Math.cos(p.yawRad);
      const facingOpposite = egoFwdX * peerFwdX + egoFwdZ * peerFwdZ < -0.55;
      const narrowCorridor = Math.min(ego.corridorWidthM, p.corridorWidthM) < 4.8;
      const aheadDot = (dx * egoFwdX + dz * egoFwdZ) / Math.max(0.01, dist);

      const headOnTrap = facingOpposite && narrowCorridor && aheadDot > 0.35;
      const intersectionConflict =
        ego.inIntersectionOrChokepoint && p.inIntersectionOrChokepoint && dist < 14;

      if ((headOnTrap || intersectionConflict) && dist < closestDist) {
        closestDist = dist;
        closestConflict = p;
      }
    }

    if (!closestConflict) {
      return {
        inConflict: false,
        deadlockOwnerId: null,
        egoMustYield: false,
        egoShouldPullout: false,
        recommendedSpeedCapMps: null,
        reason: 'No V2V deadlock conflict',
        tieBreakRule: 'none',
      };
    }

    const peer = closestConflict;
    const egoRank = PRIORITY_RANK[ego.priorityClass];
    const peerRank = PRIORITY_RANK[peer.priorityClass];

    let winner: V2VAgentInfo = ego;
    let tieBreakRule: DeadlockResolution['tieBreakRule'] = 'vehicle_id';

    if (egoRank !== peerRank) {
      winner = egoRank > peerRank ? ego : peer;
      tieBreakRule = 'priority_class';
    } else if (Math.abs(ego.slopeGrade - peer.slopeGrade) > 0.03) {
      winner = ego.slopeGrade > peer.slopeGrade ? ego : peer;
      tieBreakRule = 'uphill_row';
    } else if (Math.abs(ego.distanceToPulloutM - peer.distanceToPulloutM) > 1.5) {
      // Agent FARTHER from pullout keeps right-of-way; closer agent yields into pullout
      winner = ego.distanceToPulloutM > peer.distanceToPulloutM ? ego : peer;
      tieBreakRule = 'closest_pullout';
    } else {
      winner = ego.vehicleId < peer.vehicleId ? ego : peer;
      tieBreakRule = 'vehicle_id';
    }

    const egoMustYield = winner.vehicleId !== ego.vehicleId;
    return {
      inConflict: true,
      deadlockOwnerId: winner.vehicleId,
      egoMustYield,
      egoShouldPullout: egoMustYield && ego.distanceToPulloutM < 12,
      recommendedSpeedCapMps: egoMustYield ? 0 : Math.min(6.0, Math.max(2.5, closestDist * 0.4)),
      reason: egoMustYield
        ? `Yielding to ${winner.vehicleId} (${tieBreakRule})`
        : `Right-of-way over ${peer.vehicleId} (${tieBreakRule})`,
      tieBreakRule,
    };
  }
}

export interface ConvoyOutput {
  targetSpeedMps: number;
  steeringBias: number;
  desiredGapM: number;
  actualGapM: number;
  cutInDetected: boolean;
  reason: string;
}

/**
 * Convoy / Follow-the-Leader Controller maintaining a speed-scaled safe time-gap
 * with cut-in vehicle handling.
 */
export class ConvoyController {
  public compute(
    egoPos: { x: number; z: number },
    egoYawRad: number,
    egoSpeedMps: number,
    leader: ConvoyTargetState,
    cfg: AutoDrive3DConfig,
  ): ConvoyOutput {
    const dx = leader.position.x - egoPos.x;
    const dz = leader.position.z - egoPos.z;
    const actualGapM = Math.hypot(dx, dz);
    const desiredGapM = cfg.convoy.minStandstillGapM + egoSpeedMps * cfg.convoy.safeTimeGapSec;

    const cutInDetected =
      leader.cutInVehicleDistanceM !== null && leader.cutInVehicleDistanceM < desiredGapM;

    const effectiveGapM = cutInDetected && leader.cutInVehicleDistanceM !== null
      ? leader.cutInVehicleDistanceM
      : actualGapM;
    const leadSpeed = cutInDetected && leader.cutInVehicleSpeedMps !== null
      ? Math.min(leader.speedMps, leader.cutInVehicleSpeedMps)
      : leader.speedMps;

    const gapError = effectiveGapM - desiredGapM;
    let targetSpeedMps = leadSpeed + gapError * (cutInDetected ? cfg.convoy.cutInDampingGain : 0.45);
    if (leader.brakeLightsOn && gapError < 2) {
      targetSpeedMps = Math.min(targetSpeedMps, Math.max(0, leadSpeed - 2.0));
    }
    targetSpeedMps = Math.max(0, Math.min(cfg.base.speed.maxSpeedMps, targetSpeedMps));

    const bearing = Math.atan2(dx, dz);
    const headingErr = normalizeAngle(bearing - egoYawRad);
    const steeringBias = Math.max(-0.85, Math.min(0.85, headingErr * 1.1));

    return {
      targetSpeedMps,
      steeringBias,
      desiredGapM,
      actualGapM,
      cutInDetected,
      reason: cutInDetected
        ? `Convoy cut-in handling (gap ${effectiveGapM.toFixed(1)}m)`
        : `Following ${leader.leaderId} (gap ${actualGapM.toFixed(1)}/${desiredGapM.toFixed(1)}m)`,
    };
  }
}
