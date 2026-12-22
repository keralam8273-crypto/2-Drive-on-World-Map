import type { ColliderBox } from '../street/collision';
import type { StreetRoad } from '../street/osmStreetData';
import type { DriveInputState } from '../street/testCar';
import { normalizeAngle } from './planner';
import { ActuatorCommand, Obstacle, PerceptionFrame } from './types';

export interface TerraOsmSignalHint {
  color: 'red' | 'yellow' | 'green';
  distanceM: number;
}

export interface TerraOsmPerceptionInput {
  frameId: number;
  nowSec: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  speedMps: number;
  steerAngleRad: number;
  roads: StreetRoad[];
  offsetX: number;
  offsetZ: number;
  colliders: ColliderBox[];
  signal: TerraOsmSignalHint | null;
  /** Optional navigation destination pin in world meters (matches minimap edge arrow). */
  navTarget?: { wx: number; wz: number } | null;
  visibility?: number;
  localizationLost?: boolean;
  collidedThisStep?: boolean;
}

/**
 * Converts live TerraOSM 3D world state into a unified `PerceptionFrame`.
 *
 * TerraOSM heading convention:
 *   fwd = (-sin(heading), -cos(heading))
 *   right = (cos(heading), -sin(heading))
 * Robotics/AutoDrive convention:
 *   relLongitudinalM (+ ahead, - behind)
 *   relLateralM (+ right, - left)
 *   laneHeadingErrorRad (+ target is right, - target is left)
 */
export function buildTerraOsmPerceptionFrame(inp: TerraOsmPerceptionInput): PerceptionFrame {
  const fwdX = -Math.sin(inp.heading);
  const fwdZ = -Math.cos(inp.heading);
  const rightX = Math.cos(inp.heading);
  const rightZ = -Math.sin(inp.heading);

  const lx = inp.x - inp.offsetX;
  const lz = inp.z - inp.offsetZ;

  // 1. Find nearest road segment & estimate cross-track error, heading error, curvature, dead-end
  let bestD = 34;
  let bestRoad: StreetRoad | null = null;
  let bestSegIdx = -1;
  let targetTx = fwdX;
  let targetTz = fwdZ;
  let lanePx = lx;
  let lanePz = lz;
  let laneWidthM = 6.5;
  let curvature = 0;
  let isDeadEnd = false;
  let lookaheadPoint: { x: number; z: number } | null = null;

  // Navigation pin unit vector (same direction as minimap edge arrow!)
  let hasPin = false;
  let pinDirX = fwdX;
  let pinDirZ = fwdZ;
  let pinDistM = 0;
  if (inp.navTarget) {
    const pdx = inp.navTarget.wx - inp.x;
    const pdz = inp.navTarget.wz - inp.z;
    pinDistM = Math.hypot(pdx, pdz);
    if (pinDistM > 3.0) {
      hasPin = true;
      pinDirX = pdx / pinDistM;
      pinDirZ = pdz / pinDistM;
    }
  }

  for (let i = 0; i < inp.roads.length; i++) {
    const r = inp.roads[i];
    if (r.points.length < 2) continue;
    for (let j = 1; j < r.points.length; j++) {
      const [x0, z0] = r.points[j - 1];
      const [x1, z1] = r.points[j];
      const rdx = x1 - x0;
      const rdz = z1 - z0;
      const lenSq = rdx * rdx + rdz * rdz;
      if (lenSq < 0.01) continue;
      const t = Math.max(0, Math.min(1, ((lx - x0) * rdx + (lz - z0) * rdz) / lenSq));
      const px = x0 + t * rdx;
      const pz = z0 + t * rdz;
      const d = Math.hypot(lx - px, lz - pz);
      if (d < bestD) {
        bestD = d;
        bestRoad = r;
        bestSegIdx = j;
        const slen = Math.sqrt(lenSq);
        let tx = rdx / slen;
        let tz = rdz / slen;
        // Prefer heading toward the nav pin if both directions are roughly perpendicular
        const dotFwd = tx * fwdX + tz * fwdZ;
        const dotPin = hasPin ? tx * pinDirX + tz * pinDirZ : 0;
        const forwardAlign = hasPin && Math.abs(dotFwd) < 0.25 ? dotPin >= 0 : dotFwd >= 0;
        if (!forwardAlign) {
          tx = -tx;
          tz = -tz;
        }
        targetTx = tx;
        targetTz = tz;
        lanePx = px;
        lanePz = pz;
        laneWidthM = Math.max(4.0, r.width || 6.5);

        // Estimate curvature from next segment along travel direction
        const nextJ = forwardAlign ? j + 1 : j - 1;
        if (nextJ >= 1 && nextJ < r.points.length) {
          const [nx0, nz0] = r.points[nextJ - 1];
          const [nx1, nz1] = r.points[nextJ];
          const ndx = nx1 - nx0;
          const ndz = nz1 - nz0;
          const nlen = Math.hypot(ndx, ndz);
          if (nlen > 0.5) {
            let ntx = ndx / nlen;
            let ntz = ndz / nlen;
            if (!forwardAlign) {
              ntx = -ntx;
              ntz = -ntz;
            }
            const a0 = Math.atan2(-tz, -tx);
            const a1 = Math.atan2(-ntz, -ntx);
            const da = normalizeAngle(a1 - a0);
            curvature = da / Math.max(6, (slen + nlen) * 0.5);
            const lookDist = Math.min(nlen, 10);
            lookaheadPoint = {
              x: (forwardAlign ? x1 : x0) + ntx * lookDist + inp.offsetX,
              z: (forwardAlign ? z1 : z0) + ntz * lookDist + inp.offsetZ,
            };
          }
        } else {
          // Near end of current polyline -> search OTHER OSM road ways for an angled continuation!
          const endX = forwardAlign ? x1 : x0;
          const endZ = forwardAlign ? z1 : z0;
          const distToEnd = Math.hypot(endX - lx, endZ - lz);
          let bestContScore = -Infinity;
          let contTx = tx;
          let contTz = tz;
          let contLook: { x: number; z: number } | null = null;

          if (distToEnd < 24) {
            for (let oi = 0; oi < inp.roads.length; oi++) {
              const or = inp.roads[oi];
              if (or === r || or.points.length < 2) continue;
              const oStart = or.points[0];
              const oEnd = or.points[or.points.length - 1];
              const dStart = Math.hypot(oStart[0] - endX, oStart[1] - endZ);
              const dEnd = Math.hypot(oEnd[0] - endX, oEnd[1] - endZ);
              if (dStart > 22 && dEnd > 22) continue;

              const useStart = dStart <= dEnd;
              const pA = useStart ? or.points[0] : or.points[or.points.length - 1];
              const pB = useStart ? or.points[1] : or.points[or.points.length - 2];
              const cdx = pB[0] - pA[0];
              const cdz = pB[1] - pA[1];
              const clen = Math.hypot(cdx, cdz);
              if (clen < 1.0) continue;
              const ctx = cdx / clen;
              const ctz = cdz / clen;
              const align = ctx * tx + ctz * tz;
              // Allow angled continuations up to ~125 deg (dot > -0.57)
              if (align < -0.57) continue;
              const pinBonus = hasPin ? (ctx * pinDirX + ctz * pinDirZ) * 1.4 : 0;
              const score = align + pinBonus - (useStart ? dStart : dEnd) * 0.04;
              if (score > bestContScore) {
                bestContScore = score;
                contTx = ctx;
                contTz = ctz;
                contLook = {
                  x: pA[0] + ctx * Math.min(clen, 12) + inp.offsetX,
                  z: pA[1] + ctz * Math.min(clen, 12) + inp.offsetZ,
                };
              }
            }
          }

          if (contLook) {
            // Seamlessly follow the angled continuing road way!
            if (distToEnd < 12) {
              targetTx = contTx;
              targetTz = contTz;
            }
            lookaheadPoint = contLook;
            isDeadEnd = false;
          } else if (distToEnd < 10) {
            isDeadEnd = true;
          }
        }
      }
    }
  }

  // If NO road exists nearby (or GPS/map hasn't loaded a road), turn straight toward the minimap pin!
  const usingPinFallback = !bestRoad && hasPin;
  if (usingPinFallback) {
    targetTx = pinDirX;
    targetTz = pinDirZ;
    lookaheadPoint = {
      x: inp.x + pinDirX * Math.min(28, pinDistM),
      z: inp.z + pinDirZ * Math.min(28, pinDistM),
    };
    isDeadEnd = false;
  }

  const targetHeading = Math.atan2(-targetTx, -targetTz);
  // In TerraOSM heading, +diff turns LEFT; AutoDrive uses + = RIGHT
  const laneHeadingErrorRad = normalizeAngle(-(targetHeading - inp.heading));
  const toLaneX = usingPinFallback ? 0 : lanePx - lx;
  const toLaneZ = usingPinFallback ? 0 : lanePz - lz;
  const laneCenterOffsetM = toLaneX * rightX + toLaneZ * rightZ;

  // 2. Project traffic/static colliders into ego-frame Obstacles
  const obstacles: Obstacle[] = [];
  for (let i = 0; i < inp.colliders.length; i++) {
    const col = inp.colliders[i];
    const dx = col.cx - inp.x;
    const dz = col.cz - inp.z;
    if (dx * dx + dz * dz > 1600) continue; // 40m sensor bubble
    const relLongitudinalM = dx * fwdX + dz * fwdZ;
    const relLateralM = dx * rightX + dz * rightZ;
    obstacles.push({
      id: `col-${i}`,
      classification: 'vehicle',
      isDynamic: true,
      x: col.cx,
      z: col.cz,
      halfLength: col.halfD,
      halfWidth: col.halfW,
      height: 1.8,
      relLongitudinalM,
      relLateralM,
      relVxMps: 0,
      relVzMps: 0,
      closingSpeedMps: Math.max(0, inp.speedMps * 0.85),
      confidence: 0.92,
    });
  }

  const roadConfidence = bestRoad
    ? Math.max(0.28, 1.0 - bestD / 28)
    : usingPinFallback
      ? 0.72
      : 0.15;
  const speedLimitMps =
    bestRoad?.tier === 'highway'
      ? 22.2
      : bestRoad?.tier === 'secondary'
        ? 16.6
        : usingPinFallback
          ? 14.0
          : 11.1;

  return {
    frameId: inp.frameId,
    timestampSec: inp.nowSec,
    pose: {
      x: inp.x,
      y: inp.y,
      z: inp.z,
      yaw: Math.atan2(fwdZ, fwdX),
      pitch: 0,
      roll: 0,
    },
    kinematics: {
      speedMps: inp.speedMps,
      vx: inp.speedMps,
      vy: 0,
      accelerationMps2: 0,
      steeringAngleRad: inp.steerAngleRad,
      wheelRpm: Math.abs(inp.speedMps) * 32,
      slipRatio: 0,
      collidedThisStep: Boolean(inp.collidedThisStep),
      grade: 0,
    },
    road: {
      laneCenterOffsetM,
      laneHeadingErrorRad,
      laneWidthM,
      curvature,
      confidence: roadConfidence,
      speedLimitMps,
      isOneWay: false,
      isSchoolOrHazardZone: false,
      isDeadEnd: isDeadEnd && bestRoad !== null && bestSegIdx >= 1,
      surfaceFriction: 0.88,
      grade: 0,
      leftBoundary: [],
      rightBoundary: [],
      lookaheadPoint,
      tangentX: targetTx,
      tangentZ: targetTz,
      oncomingClear: obstacles.every((o) => o.relLateralM >= -1 || o.relLongitudinalM < 0),
      visibilityMeters: (inp.visibility ?? 1.0) * 90,
    },
    obstacles,
    traffic: {
      light: inp.signal?.color ?? 'none',
      lightDistanceM: inp.signal?.distanceM ?? 999,
      hasStopSign: false,
      stopSignDistanceM: 999,
      hasCrosswalk: false,
      crosswalkDistanceM: 999,
      pedestrianInCrosswalk: false,
      yieldMergePriority: false,
    },
    nav: {
      currentNodeId: null,
      currentEdgeId: bestRoad ? `road-${bestRoad.name || bestRoad.tier}` : usingPinFallback ? 'pin-direct' : null,
      goalNodeId: hasPin ? 'nav-pin' : null,
      remainingDistanceM: hasPin ? pinDistM : 0,
      offRoute: !bestRoad && !usingPinFallback,
      hasValidRoute: bestRoad !== null || usingPinFallback,
    },
    sensors: {
      timestampSec: inp.nowSec,
      localizationLost: Boolean(inp.localizationLost),
      visibility: inp.visibility ?? 1.0,
      occlusion: 0,
      lidarOk: true,
      cameraOk: true,
      imuOk: true,
    },
  };
}

/**
 * Translates an `ActuatorCommand` into TerraOSM's `DriveInputState`.
 * Notice TerraOSM steerAnalog uses `-1 = right, +1 = left`.
 */
export function actuatorCommandToDriveInput(
  cmd: ActuatorCommand,
  rawInp: DriveInputState,
  manualSteerOverride: boolean,
): DriveInputState {
  const manualBrake = rawInp.backward || rawInp.brake;
  if (manualBrake) {
    return { ...rawInp, forward: false, backward: rawInp.backward, brake: true };
  }
  return {
    ...rawInp,
    forward: !cmd.reverse && cmd.throttle > 0.05,
    backward: cmd.reverse && cmd.throttle > 0.05,
    brake: cmd.parkingBrake || cmd.brake > 0.25,
    steerAnalog: manualSteerOverride ? rawInp.steerAnalog : -cmd.steering,
  };
}
