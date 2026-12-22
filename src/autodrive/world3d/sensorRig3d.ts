import { Obstacle, SectorClearance, Vec3 } from '../types';
import {
  AutoDrive3DConfig,
  GroundRaySample,
  IWorld3DPhysicsQuery,
  ProximityZoneReading,
  SensorRigScanResult,
  SurfaceMaterialTag,
  World3DRigidBodyState,
} from './types';

const SURFACE_FRICTION: Record<SurfaceMaterialTag, number> = {
  asphalt: 0.95,
  concrete: 0.92,
  cobble: 0.82,
  gravel: 0.62,
  dirt: 0.65,
  mud: 0.34,
  sand: 0.45,
  grass: 0.52,
  snow: 0.36,
  ice: 0.16,
  wet_asphalt: 0.64,
  water: 0.25,
  ramp: 0.85,
  rumble_strip: 0.88,
};

export function getSurfaceFriction(surface: SurfaceMaterialTag): number {
  return SURFACE_FRICTION[surface] ?? 0.8;
}

/**
 * Multi-layer 3D sensor rig with LOD-budgeted tick cadence:
 *  - Ground / slope rays (cliffs, water, ditches, ramps, speed bumps)
 *  - Bumper / chassis fan rays (walls, bollards, parked cars, gaps)
 *  - Overhead clearance box sweep (bridges, tunnels, low props)
 *  - Proximity ultrasonic ring (tight maneuvering & auto-parking)
 */
export class MultiLayerSensorRig3D {
  private lastScanSec = -Infinity;
  private lastResult: SensorRigScanResult | null = null;

  public reset(): void {
    this.lastScanSec = -Infinity;
    this.lastResult = null;
  }

  public computeLodLevel(distanceToCameraM: number, cfg: AutoDrive3DConfig): 0 | 1 | 2 {
    if (distanceToCameraM <= cfg.sensors3d.lod0DistanceM) return 0;
    if (distanceToCameraM <= cfg.sensors3d.lod1DistanceM) return 1;
    return 2;
  }

  public scan(
    rb: World3DRigidBodyState,
    physics: IWorld3DPhysicsQuery,
    cfg: AutoDrive3DConfig,
    timestampSec: number,
    distanceToCameraM = 0,
    forceImmediate = false,
  ): SensorRigScanResult {
    const lod = this.computeLodLevel(distanceToCameraM, cfg);
    const minIntervalSec = 1 / Math.max(1, cfg.sensors3d.lodTickHz[lod]);
    if (!forceImmediate && this.lastResult && timestampSec - this.lastScanSec < minIntervalSec) {
      return this.lastResult;
    }

    const fwd = rb.forward;
    const right = rb.right;
    const pos = rb.position;
    const halfLen = cfg.base.vehicle.lengthM * 0.5;
    const halfWid = cfg.base.vehicle.widthM * 0.5;

    // 1. Ground & slope rays ahead (left/center/right near & far)
    const groundOffsets = [
      { id: 'near_l', f: halfLen + 1.8, r: -halfWid * 0.8 },
      { id: 'near_c', f: halfLen + 2.2, r: 0 },
      { id: 'near_r', f: halfLen + 1.8, r: halfWid * 0.8 },
      { id: 'far_c', f: halfLen + 6.0, r: 0 },
    ];
    const groundRays: GroundRaySample[] = [];
    let cliffDetectedAhead = false;
    let waterDetectedAhead = false;
    let rampDetectedAhead = false;
    let speedBumpDetectedAhead = false;
    let maxAheadSlopeDeg = 0;
    let surfaceAhead: SurfaceMaterialTag = 'asphalt';

    for (const o of groundOffsets) {
      const origin: Vec3 = {
        x: pos.x + fwd.x * o.f + right.x * o.r,
        y: pos.y + 1.2,
        z: pos.z + fwd.z * o.f + right.z * o.r,
      };
      const hit = physics.raycast(origin, { x: 0, y: -1, z: 0 }, cfg.sensors3d.groundRayRangeM, 'ground');
      const expectedDist = 1.2;
      const dropM = hit.hit ? hit.distanceM - expectedDist : cfg.sensors3d.groundRayRangeM;
      const slopeDeg = hit.hit ? (Math.acos(Math.max(-1, Math.min(1, hit.normal.y))) * 180) / Math.PI : 90;
      const surface: SurfaceMaterialTag = hit.surface ?? 'asphalt';
      const isWater = surface === 'water' || hit.tag === 'water';
      const isCliff = !hit.hit || dropM >= cfg.physics3d.cliffDropThresholdM || hit.tag === 'cliff';
      const isRamp = hit.tag === 'ramp' || surface === 'ramp';
      const isSpeedBump = hit.tag === 'rumble_strip' || surface === 'rumble_strip';

      if (o.id === 'near_c') surfaceAhead = surface;
      if (isCliff) cliffDetectedAhead = true;
      if (isWater) waterDetectedAhead = true;
      if (isRamp) rampDetectedAhead = true;
      if (isSpeedBump) speedBumpDetectedAhead = true;
      if (slopeDeg > maxAheadSlopeDeg && !isCliff) maxAheadSlopeDeg = slopeDeg;

      groundRays.push({
        id: o.id,
        offsetFwdM: o.f,
        offsetRightM: o.r,
        hit: hit.hit,
        dropM,
        slopeDeg,
        surface,
        isWater,
        isCliff,
        isRamp,
        isSpeedBump,
      });
    }

    // 2. Bumper / chassis fan rays (forward arc + side/rear for sector clearances)
    const anglesDeg = lod === 2 ? [-35, 0, 35] : cfg.sensors3d.bumperFanAnglesDeg;
    const bumperOrigin: Vec3 = {
      x: pos.x + fwd.x * (halfLen * 0.9),
      y: pos.y + 0.65,
      z: pos.z + fwd.z * (halfLen * 0.9),
    };
    const bumperFan: { angleOffsetRad: number; hit: ReturnType<IWorld3DPhysicsQuery['raycast']> }[] = [];
    const sectorClearances: SectorClearance[] = [];
    const detectedObstacles: Obstacle[] = [];
    let tollBarrierAheadM: number | null = null;

    for (const deg of anglesDeg) {
      const ang = (deg * Math.PI) / 180;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const dir: Vec3 = {
        x: fwd.x * c + right.x * s,
        y: 0,
        z: fwd.z * c + right.z * s,
      };
      const hit = physics.raycast(bumperOrigin, dir, cfg.sensors3d.bumperFanRangeM, 'obstacle');
      bumperFan.push({ angleOffsetRad: ang, hit });

      const clearanceM = hit.hit ? hit.distanceM : cfg.sensors3d.bumperFanRangeM;
      sectorClearances.push({
        angleOffsetRad: ang,
        clearanceM,
        drivable: clearanceM > 3.0 && hit.tag !== 'cliff' && hit.tag !== 'water',
      });

      if (hit.hit && hit.tag === 'toll_barrier') {
        if (tollBarrierAheadM === null || hit.distanceM < tollBarrierAheadM) {
          tollBarrierAheadM = hit.distanceM;
        }
      }

      if (hit.hit && hit.tag !== 'ground' && hit.tag !== 'ramp' && hit.tag !== 'rumble_strip') {
        const cls =
          hit.tag === 'vehicle' || hit.tag === 'pedestrian' || hit.tag === 'water' || hit.tag === 'cliff'
            ? hit.tag
            : hit.tag === 'barrier' || hit.tag === 'toll_barrier' || hit.tag === 'cone'
              ? 'barrier'
              : 'unknown';
        const relLong = hit.distanceM * c + halfLen;
        const relLat = hit.distanceM * s;
        detectedObstacles.push({
          id: hit.objectId || `ray_${deg}`,
          classification: cls,
          isDynamic: Boolean(hit.isDynamic),
          x: hit.point.x,
          z: hit.point.z,
          halfLength: 1.0,
          halfWidth: 0.9,
          height: 1.6,
          relLongitudinalM: relLong,
          relLateralM: relLat,
          relVxMps: 0,
          relVzMps: 0,
          closingSpeedMps: Math.max(0, Math.hypot(rb.linearVelocity.x, rb.linearVelocity.z) * Math.max(0, c)),
          confidence: 0.92,
        });
      }
    }

    // Add synthetic cliff/water obstacle if ground ray detected drop or water
    if (cliffDetectedAhead || waterDetectedAhead) {
      detectedObstacles.push({
        id: cliffDetectedAhead ? 'ground_cliff_ahead' : 'ground_water_ahead',
        classification: cliffDetectedAhead ? 'cliff' : 'water',
        isDynamic: false,
        x: pos.x + fwd.x * (halfLen + 2.4),
        z: pos.z + fwd.z * (halfLen + 2.4),
        halfLength: 1.2,
        halfWidth: halfWid + 0.5,
        height: 2.0,
        relLongitudinalM: halfLen + 2.4,
        relLateralM: 0,
        relVxMps: 0,
        relVzMps: 0,
        closingSpeedMps: Math.max(0, rb.linearVelocity.x * fwd.x + rb.linearVelocity.z * fwd.z),
        confidence: 0.98,
      });
    }

    // 3. Overhead / low-prop box sweep (bridges, tunnels, awnings)
    const sweepCenter: Vec3 = {
      x: pos.x + fwd.x * (halfLen + 0.5),
      y: pos.y + rb.vehicleHeightM + cfg.physics3d.overheadMinMarginM * 0.5,
      z: pos.z + fwd.z * (halfLen + 0.5),
    };
    const overheadHit = physics.boxSweep(
      sweepCenter,
      { x: halfWid * 0.9, y: cfg.physics3d.overheadMinMarginM * 0.5, z: 0.6 },
      fwd,
      14,
      rb.eulerRad.yaw,
    );
    const overheadBlocked = overheadHit.hit && overheadHit.distanceM < 12;
    const overheadClearanceM = overheadHit.hit ? rb.vehicleHeightM + overheadHit.distanceM * 0.05 : 99;

    // 4. Proximity ring (8 ultrasonic zones for parking & tight spaces)
    const rearOrigin: Vec3 = { x: pos.x - fwd.x * halfLen, y: pos.y + 0.6, z: pos.z - fwd.z * halfLen };
    const proxQueries: { zone: ProximityZoneReading['zone']; origin: Vec3; dir: Vec3 }[] = [
      { zone: 'front_left', origin: bumperOrigin, dir: { x: fwd.x * 0.86 - right.x * 0.5, y: 0, z: fwd.z * 0.86 - right.z * 0.5 } },
      { zone: 'front_center', origin: bumperOrigin, dir: fwd },
      { zone: 'front_right', origin: bumperOrigin, dir: { x: fwd.x * 0.86 + right.x * 0.5, y: 0, z: fwd.z * 0.86 + right.z * 0.5 } },
      { zone: 'rear_left', origin: rearOrigin, dir: { x: -fwd.x * 0.86 - right.x * 0.5, y: 0, z: -fwd.z * 0.86 - right.z * 0.5 } },
      { zone: 'rear_center', origin: rearOrigin, dir: { x: -fwd.x, y: 0, z: -fwd.z } },
      { zone: 'rear_right', origin: rearOrigin, dir: { x: -fwd.x * 0.86 + right.x * 0.5, y: 0, z: -fwd.z * 0.86 + right.z * 0.5 } },
      { zone: 'left_side', origin: { x: pos.x - right.x * halfWid, y: pos.y + 0.6, z: pos.z - right.z * halfWid }, dir: { x: -right.x, y: 0, z: -right.z } },
      { zone: 'right_side', origin: { x: pos.x + right.x * halfWid, y: pos.y + 0.6, z: pos.z + right.z * halfWid }, dir: right },
    ];
    const proximity: ProximityZoneReading[] = proxQueries.map((q) => {
      const h = physics.raycast(q.origin, q.dir, 6.0, 'obstacle');
      const d = h.hit ? h.distanceM : 6.0;
      return { zone: q.zone, distanceM: d, critical: d <= cfg.sensors3d.proximityCriticalM };
    });

    const rearCenter = proximity.find((p) => p.zone === 'rear_center')?.distanceM ?? 6.0;
    const rearLeft = proximity.find((p) => p.zone === 'rear_left')?.distanceM ?? 6.0;
    const rearRight = proximity.find((p) => p.zone === 'rear_right')?.distanceM ?? 6.0;
    const rearVolumeClearM = Math.min(rearCenter, Math.max(rearLeft, rearRight));

    const result: SensorRigScanResult = {
      timestampSec,
      lodLevel: lod,
      groundRays,
      bumperFan,
      sectorClearances,
      overheadBlocked,
      overheadClearanceM,
      cliffDetectedAhead,
      waterDetectedAhead,
      rampDetectedAhead,
      speedBumpDetectedAhead,
      maxAheadSlopeDeg,
      proximity,
      rearVolumeClearM,
      detectedObstacles,
      surfaceAhead,
      surfaceFrictionAhead: getSurfaceFriction(surfaceAhead),
      tollBarrierAheadM,
    };

    this.lastScanSec = timestampSec;
    this.lastResult = result;
    return result;
  }
}

/**
 * Snap navigation waypoints to 3D terrain height (`y`) and surface normal.
 */
export function snapWaypointsToTerrain3D(
  waypoints: { x: number; z: number; laneWidthM?: number; isOneWay?: boolean }[],
  physics: IWorld3DPhysicsQuery,
): { x: number; y: number; z: number; normal: Vec3; laneWidthM: number; isOneWay: boolean; surface: SurfaceMaterialTag; valid: boolean }[] {
  return waypoints.map((wp) => {
    const sample = physics.sampleTerrainHeight(wp.x, wp.z);
    return {
      x: wp.x,
      y: sample.y,
      z: wp.z,
      normal: sample.normal,
      laneWidthM: wp.laneWidthM ?? 3.6,
      isOneWay: Boolean(wp.isOneWay),
      surface: sample.surface,
      valid: sample.valid,
    };
  });
}
