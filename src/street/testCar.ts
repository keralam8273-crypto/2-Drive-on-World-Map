import * as THREE from 'three';
import {
  ColliderBox,
  isVehicleFootprintClear,
  resolveVehicleCollision,
  WorldCollisionIndex,
} from './collision';
import { ElevationField } from './elevationProvider';
import { StreetRoad } from './osmStreetData';
import {
  createVehicleRig,
  getVehicleSpec,
  VehicleId,
  VehicleModelRig,
  VehicleSpec,
} from './vehicles/vehicleRegistry';

export interface DriveInputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  brake: boolean;
  steerAnalog?: number; // -1 (right) .. +1 (left)
  climb?: boolean;
  descend?: boolean;
  strafeLeft?: boolean;
  strafeRight?: boolean;
  gearDownOverride?: boolean | null;
}

export interface CarKinematics {
  x: number;
  y: number;
  z: number;
  heading: number; // radians, 0 faces -Z (North)
  speedMps: number;
  steerAngle: number;
  altitudeAboveGround: number;
  verticalSpeedMps: number;
}

export interface TestCarHandle {
  group: THREE.Group;
  state: CarKinematics;
  getVehicleId: () => VehicleId;
  getVehicleSpec: () => VehicleSpec;
  setVehicle: (id: VehicleId) => void;
  setVehicleColor: (hexColor?: string) => void;
  placeAt: (x: number, z: number, heading: number, groundY: number) => void;
  shiftOrigin: (dx: number, dz: number) => void;
  step: (
    dt: number,
    input: DriveInputState,
    elevation: ElevationField | null,
    roads: StreetRoad[],
    chunkOffsetX?: number,
    chunkOffsetZ?: number,
    collisionIndex?: WorldCollisionIndex | null,
    trafficColliders?: ColliderBox[],
    railways?: { points: [number, number][]; kind: string; name?: string; isBridge: boolean }[],
    waterPolygons?: [number, number][][],
  ) => { dx: number; dy: number; dz: number; speedKmh: number; collided: boolean };
  dispose: () => void;
}

export function sampleDrivableGroundY(
  x: number,
  z: number,
  elevation: ElevationField | null,
  roads: StreetRoad[],
  chunkOffsetX = 0,
  chunkOffsetZ = 0,
): number {
  const lx = x - chunkOffsetX;
  const lz = z - chunkOffsetZ;
  const base = elevation ? Math.max(0.08, elevation.sampleHeight(lx, lz)) : 0.2;

  // Match bridge elevation arc from streetWorldBuilder so vehicles drive smoothly across bridges
  for (const r of roads) {
    if (!r.isBridge || r.points.length < 2) continue;
    const halfW = r.width * 0.6;
    const totalSegs = r.points.length - 1;
    for (let i = 0; i < totalSegs; i++) {
      const [x0, z0] = r.points[i];
      const [x1, z1] = r.points[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const segT = Math.max(0, Math.min(1, ((lx - x0) * dx + (lz - z0) * dz) / lenSq));
      const px = x0 + segT * dx;
      const pz = z0 + segT * dz;
      if (Math.hypot(lx - px, lz - pz) <= halfW) {
        const bridgeT = (i + segT) / totalSegs;
        return base + 0.16 + 1.3 + Math.sin(bridgeT * Math.PI) * 2.1;
      }
    }
  }

  return base + 0.15;
}

function pointInWaterPoly2D(x: number, z: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointInWaterOrOffshore(
  worldX: number,
  worldZ: number,
  elevation: ElevationField | null,
  waterPolygons: [number, number][][] = [],
  chunkOffsetX = 0,
  chunkOffsetZ = 0,
): boolean {
  const lx = worldX - chunkOffsetX;
  const lz = worldZ - chunkOffsetZ;
  if (elevation?.isCoastal && elevation.sampleRawElevation(lx, lz) <= 0.28) {
    return true;
  }
  for (const poly of waterPolygons) {
    if (poly.length >= 3 && pointInWaterPoly2D(lx, lz, poly)) return true;
  }
  return false;
}

function alignHeadingNearCurrent(roadHeading: number, currentHeading: number): number {
  const flipped = roadHeading + Math.PI;
  const diffDirect = Math.atan2(Math.sin(roadHeading - currentHeading), Math.cos(roadHeading - currentHeading));
  const diffFlip = Math.atan2(Math.sin(flipped - currentHeading), Math.cos(flipped - currentHeading));
  return Math.abs(diffDirect) <= Math.abs(diffFlip) ? roadHeading : flipped;
}

function findOpenGroundSpiral(
  targetX: number,
  targetZ: number,
  preferredHeading: number,
  elevation: ElevationField | null,
  roads: StreetRoad[],
  chunkOffsetX: number,
  chunkOffsetZ: number,
  waterPolygons: [number, number][][],
  collisionIndex: WorldCollisionIndex | null,
  halfWidth: number,
  halfLength: number,
  trafficBoxes: ColliderBox[],
  minDistFromTarget = 0,
): { found: boolean; x: number; z: number; heading: number; y: number } {
  const radii = minDistFromTarget > 0 ? [5, 8, 12, 17, 24, 34, 46, 62] : [0, 4, 8, 13, 19, 27, 37, 50, 66];
  const angleCount = 12;
  const aheadX = -Math.sin(preferredHeading);
  const aheadZ = -Math.cos(preferredHeading);

  for (const r of radii) {
    if (r < minDistFromTarget) continue;
    const steps = r === 0 ? 1 : angleCount;
    let bestSpot: { x: number; z: number; score: number } | null = null;

    for (let ai = 0; ai < steps; ai++) {
      // Sweep angles prioritizing slightly ahead, then beside, then behind
      const angleOffset = (ai % 2 === 0 ? 1 : -1) * Math.ceil(ai / 2) * ((Math.PI * 2) / angleCount);
      const ang = preferredHeading + angleOffset;
      const wx = targetX - Math.sin(ang) * r;
      const wz = targetZ - Math.cos(ang) * r;

      if (isPointInWaterOrOffshore(wx, wz, elevation, waterPolygons, chunkOffsetX, chunkOffsetZ)) continue;
      if (
        !isVehicleFootprintClear(
          wx,
          wz,
          preferredHeading,
          halfWidth,
          halfLength,
          collisionIndex,
          chunkOffsetX,
          chunkOffsetZ,
          trafficBoxes,
          0.45,
        )
      ) {
        continue;
      }

      const fwdBias = r > 0 ? ((wx - targetX) * aheadX + (wz - targetZ) * aheadZ) / r : 1;
      const score = r - fwdBias * 2.5;
      if (!bestSpot || score < bestSpot.score) {
        bestSpot = { x: wx, z: wz, score };
      }
    }

    if (bestSpot) {
      const y = sampleDrivableGroundY(bestSpot.x, bestSpot.z, elevation, roads, chunkOffsetX, chunkOffsetZ);
      return { found: true, x: bestSpot.x, z: bestSpot.z, heading: preferredHeading, y };
    }
  }

  return {
    found: false,
    x: targetX,
    z: targetZ,
    heading: preferredHeading,
    y: sampleDrivableGroundY(targetX, targetZ, elevation, roads, chunkOffsetX, chunkOffsetZ),
  };
}

export function findNearestRoadSpawn(
  targetX: number,
  targetZ: number,
  roads: StreetRoad[],
  elevation: ElevationField | null,
  chunkOffsetX = 0,
  chunkOffsetZ = 0,
  waterPolygons: [number, number][][] = [],
  collisionIndex: WorldCollisionIndex | null = null,
  halfWidth = 1.05,
  halfLength = 2.35,
  trafficBoxes: ColliderBox[] = [],
  preferredHeading = 0,
): { x: number; z: number; heading: number; y: number } {
  const localTargetX = targetX - chunkOffsetX;
  const localTargetZ = targetZ - chunkOffsetZ;

  const searchPass = (maxDistLimit: number, requireObstacleClear: boolean) => {
    let bestScore = Infinity;
    let found = false;
    let bestLocalX = localTargetX;
    let bestLocalZ = localTargetZ;
    let bestHeading = preferredHeading;

    const alongOffsets = [0, 6, -6, 14, -14];

    for (const r of roads) {
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      const tierBonus = r.tier === 'highway' ? 0 : r.tier === 'secondary' ? 4 : 9;
      const widthPenalty = r.width < halfWidth * 2.2 ? 7 : 0;

      for (let i = 0; i < r.points.length - 1; i++) {
        const [x0, z0] = r.points[i];
        const [x1, z1] = r.points[i + 1];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1) continue;
        const len = Math.sqrt(lenSq);
        const ux = dx / len;
        const uz = dz / len;
        const baseT = Math.max(0, Math.min(1, ((localTargetX - x0) * dx + (localTargetZ - z0) * dz) / lenSq));
        const roadHeading = Math.atan2(-dx, -dz);

        for (const shift of alongOffsets) {
          if (shift !== 0 && !requireObstacleClear) break;
          const shiftedT = Math.max(0, Math.min(1, baseT + shift / len));
          const px = x0 + shiftedT * dx;
          const pz = z0 + shiftedT * dz;

          if (!r.isBridge) {
            if (elevation?.isCoastal && elevation.sampleRawElevation(px, pz) <= 0.35) continue;
            if (waterPolygons.some((poly) => poly.length >= 3 && pointInWaterPoly2D(px, pz, poly))) continue;
          }

          const dist = Math.hypot(localTargetX - px, localTargetZ - pz);
          if (dist >= maxDistLimit) continue;

          const worldX = px + chunkOffsetX;
          const worldZ = pz + chunkOffsetZ;

          if (
            requireObstacleClear &&
            !isVehicleFootprintClear(
              worldX,
              worldZ,
              roadHeading,
              halfWidth,
              halfLength,
              collisionIndex,
              chunkOffsetX,
              chunkOffsetZ,
              trafficBoxes,
              0.42,
            )
          ) {
            // Also try slight lateral lane shifts across road width before skipping
            const perpX = -uz;
            const perpZ = ux;
            let cleared = false;
            for (const lat of [1.6, -1.6]) {
              const cx = worldX + perpX * lat;
              const cz = worldZ + perpZ * lat;
              if (
                !r.isBridge &&
                isPointInWaterOrOffshore(cx, cz, elevation, waterPolygons, chunkOffsetX, chunkOffsetZ)
              ) {
                continue;
              }
              if (
                isVehicleFootprintClear(
                  cx,
                  cz,
                  roadHeading,
                  halfWidth,
                  halfLength,
                  collisionIndex,
                  chunkOffsetX,
                  chunkOffsetZ,
                  trafficBoxes,
                  0.42,
                )
              ) {
                const score = dist + tierBonus + widthPenalty + 2.5;
                if (score < bestScore) {
                  bestScore = score;
                  bestLocalX = cx - chunkOffsetX;
                  bestLocalZ = cz - chunkOffsetZ;
                  bestHeading = roadHeading;
                  found = true;
                }
                cleared = true;
                break;
              }
            }
            void cleared;
            continue;
          }

          const score = dist + tierBonus + widthPenalty + (shift === 0 ? 0 : 3);
          if (score < bestScore) {
            bestScore = score;
            bestLocalX = px;
            bestLocalZ = pz;
            bestHeading = roadHeading;
            found = true;
          }
        }
      }
    }
    return { found, bestLocalX, bestLocalZ, bestHeading };
  };

  // Prefer clear road center within 240m -> anywhere -> spiral open ground -> raw road fallback
  let res = searchPass(240, true);
  if (!res.found) {
    res = searchPass(Infinity, true);
  }

  if (res.found) {
    const worldX = res.bestLocalX + chunkOffsetX;
    const worldZ = res.bestLocalZ + chunkOffsetZ;
    const col = resolveVehicleCollision(
      worldX,
      worldZ,
      res.bestHeading,
      0,
      halfWidth,
      halfLength,
      collisionIndex,
      chunkOffsetX,
      chunkOffsetZ,
      trafficBoxes,
    );
    const y = sampleDrivableGroundY(col.x, col.z, elevation, roads, chunkOffsetX, chunkOffsetZ);
    return { x: col.x, z: col.z, heading: res.bestHeading, y };
  }

  const spiral = findOpenGroundSpiral(
    targetX,
    targetZ,
    preferredHeading,
    elevation,
    roads,
    chunkOffsetX,
    chunkOffsetZ,
    waterPolygons,
    collisionIndex,
    halfWidth,
    halfLength,
    trafficBoxes,
    0,
  );
  if (spiral.found) {
    return { x: spiral.x, z: spiral.z, heading: spiral.heading, y: spiral.y };
  }

  const fallbackRoad = searchPass(Infinity, false);
  const wx = fallbackRoad.bestLocalX + chunkOffsetX;
  const wz = fallbackRoad.bestLocalZ + chunkOffsetZ;
  const col = resolveVehicleCollision(
    wx,
    wz,
    fallbackRoad.bestHeading,
    0,
    halfWidth,
    halfLength,
    collisionIndex,
    chunkOffsetX,
    chunkOffsetZ,
    trafficBoxes,
  );
  const y = sampleDrivableGroundY(col.x, col.z, elevation, roads, chunkOffsetX, chunkOffsetZ);
  return { x: col.x, z: col.z, heading: fallbackRoad.bestHeading, y };
}

/**
 * Finds the nearest unobstructed road or open spot right beside or ahead of the vehicle
 * so a stuck car can be replaced cleanly with one tap while preserving smooth orientation.
 */
export function findNearbyClearSpot(
  curX: number,
  curZ: number,
  curHeading: number,
  roads: StreetRoad[],
  elevation: ElevationField | null,
  chunkOffsetX = 0,
  chunkOffsetZ = 0,
  waterPolygons: [number, number][][] = [],
  collisionIndex: WorldCollisionIndex | null = null,
  halfWidth = 1.05,
  halfLength = 2.35,
  trafficBoxes: ColliderBox[] = [],
): { x: number; z: number; heading: number; y: number } {
  const localX = curX - chunkOffsetX;
  const localZ = curZ - chunkOffsetZ;
  const fwdX = -Math.sin(curHeading);
  const fwdZ = -Math.cos(curHeading);

  // 1. Check nearby road spots within 55m that are clear & smoothly shifted away from trapped spot
  let bestRoadCandidate: { x: number; z: number; heading: number; score: number } | null = null;
  const segStepShifts = [0, 5, -5, 11, -11];

  for (const r of roads) {
    if (r.tier === 'footpath' || r.points.length < 2) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [x0, z0] = r.points[i];
      const [x1, z1] = r.points[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1) continue;
      const len = Math.sqrt(lenSq);
      const baseT = Math.max(0, Math.min(1, ((localX - x0) * dx + (localZ - z0) * dz) / lenSq));
      const roadHeading = alignHeadingNearCurrent(Math.atan2(-dx, -dz), curHeading);

      for (const shift of segStepShifts) {
        const t = Math.max(0, Math.min(1, baseT + shift / len));
        const px = x0 + t * dx;
        const pz = z0 + t * dz;
        const worldX = px + chunkOffsetX;
        const worldZ = pz + chunkOffsetZ;
        const moveDist = Math.hypot(worldX - curX, worldZ - curZ);
        if (moveDist < 3.2 || moveDist > 58) continue;

        if (!r.isBridge && isPointInWaterOrOffshore(worldX, worldZ, elevation, waterPolygons, chunkOffsetX, chunkOffsetZ)) {
          continue;
        }
        if (
          !isVehicleFootprintClear(
            worldX,
            worldZ,
            roadHeading,
            halfWidth,
            halfLength,
            collisionIndex,
            chunkOffsetX,
            chunkOffsetZ,
            trafficBoxes,
            0.48,
          )
        ) {
          continue;
        }

        const aheadDot = ((worldX - curX) * fwdX + (worldZ - curZ) * fwdZ) / moveDist;
        const score = moveDist - aheadDot * 4.0 + (r.tier === 'local' ? 3 : 0);
        if (!bestRoadCandidate || score < bestRoadCandidate.score) {
          bestRoadCandidate = { x: worldX, z: worldZ, heading: roadHeading, score };
        }
      }
    }
  }

  // Prefer a short clear shift right beside/ahead if a road spot is within ~18m or if no close open-ground spot beats it
  if (bestRoadCandidate && bestRoadCandidate.score <= 18) {
    const y = sampleDrivableGroundY(
      bestRoadCandidate.x,
      bestRoadCandidate.z,
      elevation,
      roads,
      chunkOffsetX,
      chunkOffsetZ,
    );
    return { x: bestRoadCandidate.x, z: bestRoadCandidate.z, heading: bestRoadCandidate.heading, y };
  }

  // 2. Check close open-ground spots slightly ahead/beside (5m..16m)
  const spiralClose = findOpenGroundSpiral(
    curX,
    curZ,
    curHeading,
    elevation,
    roads,
    chunkOffsetX,
    chunkOffsetZ,
    waterPolygons,
    collisionIndex,
    halfWidth,
    halfLength,
    trafficBoxes,
    4.5,
  );

  if (bestRoadCandidate && (!spiralClose.found || Math.hypot(bestRoadCandidate.x - curX, bestRoadCandidate.z - curZ) <= 28)) {
    const y = sampleDrivableGroundY(
      bestRoadCandidate.x,
      bestRoadCandidate.z,
      elevation,
      roads,
      chunkOffsetX,
      chunkOffsetZ,
    );
    return { x: bestRoadCandidate.x, z: bestRoadCandidate.z, heading: bestRoadCandidate.heading, y };
  }

  if (spiralClose.found) {
    return { x: spiralClose.x, z: spiralClose.z, heading: spiralClose.heading, y: spiralClose.y };
  }

  // 3. Fallback to full road/open-ground spawn search
  return findNearestRoadSpawn(
    curX,
    curZ,
    roads,
    elevation,
    chunkOffsetX,
    chunkOffsetZ,
    waterPolygons,
    collisionIndex,
    halfWidth,
    halfLength,
    trafficBoxes,
    curHeading,
  );
}

function collectRigPaintMaterials(
  rig: VehicleModelRig,
  spec: VehicleSpec,
): Map<THREE.MeshStandardMaterial, number> {
  const matOriginalHex = new Map<THREE.MeshStandardMaterial, number>();
  const targetColor = new THREE.Color(spec.badgeColor);
  const scored: { mat: THREE.MeshStandardMaterial; origHex: number; dist: number; isPrimaryMesh: boolean }[] = [];
  const seen = new Set<THREE.MeshStandardMaterial>();

  rig.group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      if (seen.has(m)) continue;
      seen.add(m);
      if (m === rig.taillightMat || m.emissive.getHex() !== 0 || m.transparent) continue;
      // Ignore very dark rubber tires / tinted cabin glass / pure metallic silver chrome
      const hsl = { h: 0, s: 0, l: 0 };
      m.color.getHSL(hsl);
      if (hsl.l < 0.12) continue;
      if (hsl.s < 0.08 && m.metalness > 0.65) continue;

      const dr = m.color.r - targetColor.r;
      const dg = m.color.g - targetColor.g;
      const db = m.color.b - targetColor.b;
      const dist = Math.hypot(dr, dg, db);
      const isPrimaryMesh = hsl.s >= 0.15 || dist < 0.45;
      scored.push({ mat: m, origHex: m.color.getHex(), dist, isPrimaryMesh });
    }
  });

  // Prefer materials closest to the vehicle's signature paint color
  let minDist = Infinity;
  for (const s of scored) {
    if (s.dist < minDist) minDist = s.dist;
  }

  for (const s of scored) {
    if (s.dist <= minDist + 0.32 || (s.isPrimaryMesh && s.dist <= 0.65)) {
      matOriginalHex.set(s.mat, s.origHex);
    }
  }
  if (matOriginalHex.size === 0 && scored.length > 0) {
    scored.sort((a, b) => a.dist - b.dist);
    matOriginalHex.set(scored[0].mat, scored[0].origHex);
  }
  return matOriginalHex;
}

export function createTestCar(initialVehicleId: VehicleId = 'car'): TestCarHandle {
  const group = new THREE.Group();
  group.name = 'PlayerVehicleRoot';

  let currentId: VehicleId = initialVehicleId;
  let currentSpec: VehicleSpec = getVehicleSpec(currentId);
  let activeRig: VehicleModelRig = createVehicleRig(currentId);
  let activeCustomColor: string | undefined;
  let rigPaintOriginals = collectRigPaintMaterials(activeRig, currentSpec);
  group.add(activeRig.group);

  const applyActiveColorToRig = () => {
    rigPaintOriginals.forEach((origHex, mat) => {
      if (activeCustomColor) {
        mat.color.set(activeCustomColor);
      } else {
        mat.color.setHex(origHex);
      }
    });
  };

  const state: CarKinematics = {
    x: 0,
    y: 0.2,
    z: 0,
    heading: 0,
    speedMps: 0,
    steerAngle: 0,
    altitudeAboveGround: 0,
    verticalSpeedMps: 0,
  };

  let wheelSpin = 0;
  let rotorSpin = 0;
  let fanSpin = 0;
  let gearDeploy = 1.0; // 1 = down, 0 = fully retracted
  let planePitch = 0;
  let planeBank = 0;
  let stuckTimer = 0;
  let lateralSpeedMps = 0;

  const syncTransform = (
    elevation: ElevationField | null,
    roads: StreetRoad[],
    chunkOffsetX = 0,
    chunkOffsetZ = 0,
    dt = 0.016,
  ) => {
    group.position.set(state.x, state.y, state.z);
    group.rotation.order = 'YXZ';
    group.rotation.y = state.heading;

    if (
      currentSpec.id === 'airplane' ||
      currentSpec.id === 'fighter-jet' ||
      currentSpec.id === 'supersonic-jet'
    ) {
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, planePitch, 6.0, dt);
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, planeBank, 6.5, dt);
      return;
    }

    if (currentSpec.id === 'rocket') {
      // Dramatic upright launch stance; subtle tilt while steering horizontally
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, planePitch, 4.8, dt);
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, planeBank, 5.2, dt);
      return;
    }

    if (currentSpec.category === 'air') {
      const airFactor = Math.min(1, state.altitudeAboveGround / 1.2);
      const targetPitch = airFactor * THREE.MathUtils.clamp(-(state.speedMps / currentSpec.maxForwardSpeed) * 0.22, -0.24, 0.16);
      const yawRoll = THREE.MathUtils.clamp((state.steerAngle / Math.max(0.1, currentSpec.maxSteerAngle)) * 0.22, -0.24, 0.24);
      const bankRoll = THREE.MathUtils.clamp((-lateralSpeedMps / 14) * 0.36, -0.38, 0.38);
      const targetRoll = THREE.MathUtils.clamp(airFactor * yawRoll + (Math.abs(lateralSpeedMps) > 0.2 ? bankRoll : 0), -0.44, 0.44);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, targetPitch, 6.5, dt);
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, targetRoll, 7.2, dt);
      return;
    }

    if (elevation) {
      const fwdX = -Math.sin(state.heading);
      const fwdZ = -Math.cos(state.heading);
      const rightX = Math.cos(state.heading);
      const rightZ = -Math.sin(state.heading);

      const spanL = Math.max(1.2, currentSpec.halfLength * 0.72);
      const spanW = Math.max(0.7, currentSpec.halfWidth * 0.9);
      const hFront = sampleDrivableGroundY(
        state.x + fwdX * spanL,
        state.z + fwdZ * spanL,
        elevation,
        roads,
        chunkOffsetX,
        chunkOffsetZ,
      );
      const hBack = sampleDrivableGroundY(
        state.x - fwdX * spanL,
        state.z - fwdZ * spanL,
        elevation,
        roads,
        chunkOffsetX,
        chunkOffsetZ,
      );
      const hRight = sampleDrivableGroundY(
        state.x + rightX * spanW,
        state.z + rightZ * spanW,
        elevation,
        roads,
        chunkOffsetX,
        chunkOffsetZ,
      );
      const hLeft = sampleDrivableGroundY(
        state.x - rightX * spanW,
        state.z - rightZ * spanW,
        elevation,
        roads,
        chunkOffsetX,
        chunkOffsetZ,
      );

      const targetPitch = THREE.MathUtils.clamp(Math.atan2(hFront - hBack, spanL * 2), -0.35, 0.35);
      const targetRoll = THREE.MathUtils.clamp(Math.atan2(hLeft - hRight, spanW * 2), -0.25, 0.25);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, targetPitch, 9.5, dt);
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, targetRoll, 9.5, dt);
    } else {
      group.rotation.x = 0;
      group.rotation.z = 0;
    }
  };

  return {
    group,
    state,
    getVehicleId: () => currentId,
    getVehicleSpec: () => currentSpec,
    setVehicle: (nextId: VehicleId) => {
      if (nextId === currentId) return;
      const prevVisible = group.visible;
      group.remove(activeRig.group);
      activeRig.dispose();

      currentId = nextId;
      currentSpec = getVehicleSpec(nextId);
      activeRig = createVehicleRig(nextId);
      rigPaintOriginals = collectRigPaintMaterials(activeRig, currentSpec);
      applyActiveColorToRig();
      group.add(activeRig.group);
      group.visible = prevVisible;

      // Clamp active speed seamlessly if switching down to a slower vehicle without resetting position
      state.speedMps = THREE.MathUtils.clamp(
        state.speedMps,
        -currentSpec.maxReverseSpeed,
        currentSpec.maxForwardSpeed,
      );
      state.steerAngle = THREE.MathUtils.clamp(
        state.steerAngle,
        -currentSpec.maxSteerAngle,
        currentSpec.maxSteerAngle,
      );
      if (currentSpec.category !== 'air') {
        state.altitudeAboveGround = 0;
        state.verticalSpeedMps = 0;
      }
    },
    setVehicleColor: (hexColor?: string) => {
      activeCustomColor = hexColor && /^#[0-9a-fA-F]{6}$/.test(hexColor) ? hexColor : undefined;
      applyActiveColorToRig();
    },
    placeAt: (x: number, z: number, heading: number, groundY: number) => {
      state.x = x;
      state.y = groundY;
      state.z = z;
      state.heading = heading;
      state.speedMps = 0;
      state.steerAngle = 0;
      state.altitudeAboveGround = 0;
      state.verticalSpeedMps = 0;
      planePitch = 0;
      planeBank = 0;
      gearDeploy = 1.0;
      syncTransform(null, []);
    },
    shiftOrigin: (dx: number, dz: number) => {
      state.x -= dx;
      state.z -= dz;
      group.position.x = state.x;
      group.position.z = state.z;
    },
    step: (
      dt,
      input,
      elevation,
      roads,
      chunkOffsetX = 0,
      chunkOffsetZ = 0,
      collisionIndex = null,
      trafficColliders = [],
      railways = [],
      waterPolygons = [],
    ) => {
      const prevX = state.x;
      const prevY = state.y;
      const prevZ = state.z;
      const spec = currentSpec;
      const isPlane =
        spec.id === 'airplane' ||
        spec.id === 'fighter-jet' ||
        spec.id === 'supersonic-jet';
      const isRocket = spec.id === 'rocket';
      const isHeli = spec.category === 'air' && !isPlane && !isRocket;
      const isAir = isHeli || isPlane || isRocket;
      const isWater = spec.category === 'water';
      const isRail = spec.category === 'rail';

      const throttle = input.forward ? 1 : 0;
      const reverse = input.backward ? 1 : 0;

      const hasAnalog = typeof input.steerAnalog === 'number' && Math.abs(input.steerAnalog) > 0.02;
      const targetSteer = hasAnalog
        ? THREE.MathUtils.clamp(input.steerAnalog!, -1, 1)
        : (input.left ? 1 : 0) - (input.right ? 1 : 0);
      state.steerAngle = THREE.MathUtils.damp(state.steerAngle, targetSteer * spec.maxSteerAngle, isPlane ? 6.5 : 12.0, dt);

      if (isRocket) {
        const maxAlt = 150000; // 150 km orbital Earth-globe altitude!
        const airborne = state.altitudeAboveGround > 0.25;
        const thrusting = throttle > 0 || input.climb;
        const retro = input.descend || reverse > 0;
        // Progressive vertical speed scaling so reaching orbit feels thrilling (fast climb above stratosphere)
        const altScale = 1 + Math.min(28, state.altitudeAboveGround / 650);

        // Vertical launch / ascent / retro descent
        let targetVert = 0;
        if (input.brake) {
          targetVert = 0;
        } else if (thrusting && !retro) {
          targetVert = (input.climb ? 115 : 85) * altScale;
        } else if (retro && !thrusting) {
          targetVert = (input.descend ? -95 : -65) * altScale;
        } else if (airborne) {
          targetVert = 0;
        }
        state.verticalSpeedMps = THREE.MathUtils.damp(state.verticalSpeedMps, targetVert, 3.0, dt);
        state.altitudeAboveGround = THREE.MathUtils.clamp(
          state.altitudeAboveGround + state.verticalSpeedMps * dt,
          0,
          maxAlt,
        );
        if (state.altitudeAboveGround <= 0.05) {
          state.altitudeAboveGround = 0;
          state.verticalSpeedMps = Math.max(0, state.verticalSpeedMps);
        }

        // Horizontal hypersonic cruise drift when steering in flight
        if (airborne) {
          const targetHoriz =
            input.brake ? 0 : throttle > 0 ? spec.maxForwardSpeed * 0.72 : Math.abs(state.speedMps) > 4 ? state.speedMps * 0.96 : 0;
          state.speedMps = THREE.MathUtils.damp(state.speedMps, targetHoriz, 1.15, dt);
          state.heading += state.steerAngle * 0.92 * dt;
          const steerNorm = state.steerAngle / Math.max(0.1, spec.maxSteerAngle);
          planeBank = THREE.MathUtils.damp(planeBank, steerNorm * 0.26, 4.2, dt);
          planePitch = THREE.MathUtils.damp(planePitch, -(state.speedMps / 900) * 0.26, 3.6, dt);
        } else {
          state.speedMps = 0;
          planeBank = THREE.MathUtils.damp(planeBank, 0, 8.0, dt);
          planePitch = THREE.MathUtils.damp(planePitch, 0, 8.0, dt);
        }
        lateralSpeedMps = 0;
      } else if (isPlane) {
        const airborne = state.altitudeAboveGround > 0.25;
        const isSupersonic = spec.id === 'supersonic-jet';
        const isFighter = spec.id === 'fighter-jet';
        const minCruiseSpeed = isSupersonic ? 140.0 : isFighter ? 95.0 : 58.0;
        const minApproachSpeed = isSupersonic ? 58.0 : isFighter ? 42.0 : 28.0;
        const vrSpeed = isSupersonic ? 56.0 : isFighter ? 40.0 : 30.0;
        const maxAlt = isSupersonic ? 22000 : isFighter ? 18000 : 12000;
        const bankMax = isFighter ? 0.92 : isSupersonic ? 0.72 : 0.66;
        const pitchMax = isFighter ? 0.52 : isSupersonic ? 0.42 : 0.34;

        if (airborne) {
          // Fixed-wing jet throttle — never stops dead at 0 km/h in mid-air!
          if (throttle && !reverse && !input.brake) {
            state.speedMps = Math.min(spec.maxForwardSpeed, state.speedMps + spec.accelRate * 0.95 * dt);
          } else if (reverse || input.brake) {
            state.speedMps = Math.max(minApproachSpeed, state.speedMps - spec.brakeDecel * 0.85 * dt);
          } else {
            // Smoothly settle toward natural cruise airspeed
            state.speedMps = THREE.MathUtils.damp(state.speedMps, Math.max(minCruiseSpeed, state.speedMps * 0.96), 0.75, dt);
            if (state.speedMps < minCruiseSpeed) {
              state.speedMps = THREE.MathUtils.damp(state.speedMps, minCruiseSpeed, 1.4, dt);
            }
          }

          // Pitch up/down (climb/dive) with slight airspeed coupling in dives/climbs
          const pitchInput = (input.climb ? 1 : 0) - (input.descend ? 1 : 0);
          const targetPitch = pitchInput * pitchMax;
          planePitch = THREE.MathUtils.damp(planePitch, targetPitch, isFighter ? 5.8 : 4.2, dt);

          const speedLiftRatio = THREE.MathUtils.clamp(state.speedMps / (vrSpeed * 1.4), 0.55, 1.65);
          const targetVert = Math.sin(planePitch) * state.speedMps * 0.98 * speedLiftRatio;
          state.speedMps = THREE.MathUtils.clamp(
            state.speedMps - Math.sin(planePitch) * 6.5 * dt,
            minApproachSpeed,
            spec.maxForwardSpeed,
          );

          state.verticalSpeedMps = THREE.MathUtils.damp(state.verticalSpeedMps, targetVert, 4.6, dt);
          state.altitudeAboveGround = THREE.MathUtils.clamp(
            state.altitudeAboveGround + state.verticalSpeedMps * dt,
            0,
            maxAlt,
          );

          // Touchdown when descending back to ground level
          if (state.altitudeAboveGround <= 0.1) {
            state.altitudeAboveGround = 0;
            state.verticalSpeedMps = 0;
            planePitch = THREE.MathUtils.damp(planePitch, 0, 8.0, dt);
          }

          // Coordinated banked aviation turns — rolling left/right carves sweeping turns
          const bankTarget = THREE.MathUtils.clamp(
            (state.steerAngle / Math.max(0.1, spec.maxSteerAngle)) * bankMax,
            -bankMax,
            bankMax,
          );
          planeBank = THREE.MathUtils.damp(planeBank, bankTarget, isFighter ? 6.2 : 4.5, dt);
          const turnFromBank = Math.sin(planeBank) * ((isFighter ? 0.95 : 0.72) + Math.min(0.45, state.speedMps / 120));
          state.heading += turnFromBank * dt;
        } else {
          // Ground runway / taxi roll physics
          planeBank = THREE.MathUtils.damp(planeBank, 0, 8.5, dt);
          if (input.brake) {
            const sign = Math.sign(state.speedMps);
            state.speedMps = sign * Math.max(0, Math.abs(state.speedMps) - spec.brakeDecel * 1.15 * dt);
          } else if (throttle && !reverse) {
            state.speedMps = Math.min(spec.maxForwardSpeed, state.speedMps + spec.accelRate * dt);
          } else if (reverse && !throttle) {
            if (state.speedMps > 0.5) {
              state.speedMps = Math.max(0, state.speedMps - spec.brakeDecel * dt);
            } else {
              state.speedMps = Math.max(-spec.maxReverseSpeed, state.speedMps - spec.reverseRate * dt);
            }
          } else {
            state.speedMps *= Math.exp(-spec.coastDrag * 1.5 * dt);
            if (Math.abs(state.speedMps) < 0.08) state.speedMps = 0;
          }

          // Nose-wheel taxi steering on ground
          if (Math.abs(state.speedMps) > 0.25) {
            const dirSign = state.speedMps >= 0 ? 1 : -1;
            const taxiFactor = Math.min(1, Math.abs(state.speedMps) / 5.5);
            state.heading += state.steerAngle * 0.92 * dirSign * taxiFactor * dt;
          }

          // Takeoff rotation (Vr) when pulling Nose Up, or smooth auto-rotation at high thrust
          const vrReady = state.speedMps >= vrSpeed;
          const autoRotate = state.speedMps >= vrSpeed * 1.75 && throttle > 0 && !input.descend;
          if (vrReady && (input.climb || autoRotate)) {
            planePitch = THREE.MathUtils.damp(planePitch, 0.24, 4.2, dt);
            state.verticalSpeedMps = THREE.MathUtils.damp(state.verticalSpeedMps, isSupersonic ? 18 : isFighter ? 16 : 10.5, 4.5, dt);
            state.altitudeAboveGround = Math.min(maxAlt, state.altitudeAboveGround + Math.max(2.2, state.verticalSpeedMps) * dt);
          } else {
            planePitch = THREE.MathUtils.damp(planePitch, 0, 7.5, dt);
            state.verticalSpeedMps = 0;
          }
        }

        lateralSpeedMps = 0;
      } else {
        if (input.brake) {
          const sign = Math.sign(state.speedMps);
          const nextMag = Math.max(0, Math.abs(state.speedMps) - spec.brakeDecel * dt);
          state.speedMps = sign * nextMag;
        } else if (throttle && !reverse) {
          if (state.speedMps < 0) {
            state.speedMps = Math.min(0, state.speedMps + spec.brakeDecel * dt);
          } else {
            state.speedMps = Math.min(spec.maxForwardSpeed, state.speedMps + spec.accelRate * dt);
          }
        } else if (reverse && !throttle) {
          if (state.speedMps > 0.4) {
            state.speedMps = Math.max(0, state.speedMps - spec.brakeDecel * dt);
          } else {
            state.speedMps = Math.max(-spec.maxReverseSpeed, state.speedMps - spec.reverseRate * dt);
          }
        } else {
          state.speedMps *= Math.exp(-spec.coastDrag * dt);
          if (Math.abs(state.speedMps) < 0.05) state.speedMps = 0;
        }

        // Helicopter collective vertical thrust & hover stabilization (realistic ~4,000 m ceiling!)
        if (isHeli) {
          const heliAltScale = 1 + Math.min(4.5, state.altitudeAboveGround / 320);
          const targetVert = input.climb ? 22.0 * heliAltScale : input.descend ? -18.0 * heliAltScale : 0;
          state.verticalSpeedMps = THREE.MathUtils.damp(state.verticalSpeedMps, targetVert, 5.2, dt);
          state.altitudeAboveGround = THREE.MathUtils.clamp(
            state.altitudeAboveGround + state.verticalSpeedMps * dt,
            0,
            4000,
          );
          if (state.altitudeAboveGround <= 0.05) {
            state.altitudeAboveGround = 0;
            state.verticalSpeedMps = Math.max(0, state.verticalSpeedMps);
            if (Math.abs(state.speedMps) > 3.5 && throttle) {
              state.altitudeAboveGround = Math.min(4000, state.altitudeAboveGround + 2.4 * dt);
            }
          }
        }

        if (isHeli) {
          const yawFactor = state.altitudeAboveGround > 0.3 ? 1.0 : Math.min(1, Math.abs(state.speedMps) / 3.0);
          state.heading += state.steerAngle * spec.turnRateScale * yawFactor * dt;
          const strafeDir = (input.strafeRight ? 1 : 0) - (input.strafeLeft ? 1 : 0);
          const targetLat = strafeDir * (state.altitudeAboveGround > 0.4 ? 15.5 : 8.5);
          lateralSpeedMps = THREE.MathUtils.damp(lateralSpeedMps, targetLat, 5.2, dt);
          if (Math.abs(lateralSpeedMps) < 0.04) lateralSpeedMps = 0;
        } else {
          if (Math.abs(state.speedMps) > 0.08) {
            const dirSign = state.speedMps >= 0 ? 1 : -1;
            const speedFactor = Math.min(1, Math.abs(state.speedMps) / 4.2);
            const turnRate = state.steerAngle * spec.turnRateScale * dirSign * speedFactor;
            state.heading += turnRate * dt;
          }
          lateralSpeedMps = 0;
        }
      }

      const brakingNow =
        input.brake ||
        (reverse && state.speedMps > 0.3) ||
        (throttle && state.speedMps < -0.3) ||
        state.speedMps < -0.2;
      activeRig.taillightMat.emissiveIntensity = brakingNow ? 2.4 : 0.75;

      for (const pivot of activeRig.frontSteerPivots) {
        pivot.rotation.y = isPlane && state.altitudeAboveGround > 0.5 ? 0 : state.steerAngle;
      }

      const fwdX = -Math.sin(state.heading);
      const fwdZ = -Math.cos(state.heading);
      const rightX = Math.cos(state.heading);
      const rightZ = -Math.sin(state.heading);
      let nextX = state.x + (fwdX * state.speedMps + rightX * lateralSpeedMps) * dt;
      let nextZ = state.z + (fwdZ * state.speedMps + rightZ * lateralSpeedMps) * dt;

      // Train follows nearest real OSM railway track smoothly if within 18m
      if (isRail && railways && railways.length > 0 && Math.abs(state.speedMps) > 0.05) {
        const lx = nextX - chunkOffsetX;
        const lz = nextZ - chunkOffsetZ;
        let bestDist = 18;
        let bestPx = lx;
        let bestPz = lz;
        let bestHeading = state.heading;
        for (const rw of railways) {
          if (rw.points.length < 2) continue;
          for (let i = 0; i < rw.points.length - 1; i++) {
            const [x0, z0] = rw.points[i];
            const [x1, z1] = rw.points[i + 1];
            const dx = x1 - x0;
            const dz = z1 - z0;
            const lenSq = dx * dx + dz * dz;
            if (lenSq < 0.5) continue;
            const t = Math.max(0, Math.min(1, ((lx - x0) * dx + (lz - z0) * dz) / lenSq));
            const px = x0 + t * dx;
            const pz = z0 + t * dz;
            const d = Math.hypot(lx - px, lz - pz);
            if (d < bestDist) {
              bestDist = d;
              bestPx = px;
              bestPz = pz;
              bestHeading = alignHeadingNearCurrent(Math.atan2(-dx, -dz), state.heading);
            }
          }
        }
        if (bestDist < 18) {
          const snapAlpha = 1 - Math.exp(-10 * dt);
          nextX = THREE.MathUtils.lerp(nextX, bestPx + chunkOffsetX, snapAlpha);
          nextZ = THREE.MathUtils.lerp(nextZ, bestPz + chunkOffsetZ, snapAlpha);
          const hDiff = Math.atan2(Math.sin(bestHeading - state.heading), Math.cos(bestHeading - state.heading));
          state.heading += hDiff * snapAlpha;
        }
      }

      // Ground vehicles smoothly slide along coastal shoreline instead of freezing hard,
      // while ships freely cruise across sea/water!
      if (!isWater && !isRail && (!isAir || state.altitudeAboveGround < 0.8) && elevation?.isCoastal) {
        const curRawE = elevation.sampleRawElevation(state.x - chunkOffsetX, state.z - chunkOffsetZ);
        const nextRawE = elevation.sampleRawElevation(nextX - chunkOffsetX, nextZ - chunkOffsetZ);
        if (nextRawE <= 0.16 && nextRawE <= curRawE) {
          const eRight = elevation.sampleRawElevation(nextX - chunkOffsetX + 2.5, nextZ - chunkOffsetZ);
          const eLeft = elevation.sampleRawElevation(nextX - chunkOffsetX - 2.5, nextZ - chunkOffsetZ);
          const eDown = elevation.sampleRawElevation(nextX - chunkOffsetX, nextZ - chunkOffsetZ + 2.5);
          const eUp = elevation.sampleRawElevation(nextX - chunkOffsetX, nextZ - chunkOffsetZ - 2.5);
          const gx = eRight - eLeft;
          const gz = eDown - eUp;
          const gLen = Math.hypot(gx, gz) || 1;
          const landNx = gx / gLen;
          const landNz = gz / gLen;
          const stepDx = nextX - state.x;
          const stepDz = nextZ - state.z;
          const intoWater = stepDx * landNx + stepDz * landNz;
          if (intoWater < 0) {
            nextX -= landNx * (intoWater - 0.12 * dt);
            nextZ -= landNz * (intoWater - 0.12 * dt);
          }
          state.speedMps *= 0.72;
        }
      }

      // Skip building/traffic collisions for high-altitude aircraft, ships on open water, and rail trains
      const skipGroundCollisions =
        (isAir && state.altitudeAboveGround > 8.5) ||
        isWater ||
        isRail;
      void waterPolygons;
      const col = skipGroundCollisions
        ? { x: nextX, z: nextZ, speedMps: state.speedMps, collided: false }
        : resolveVehicleCollision(
            nextX,
            nextZ,
            state.heading,
            state.speedMps,
            spec.halfWidth,
            spec.halfLength,
            collisionIndex,
            chunkOffsetX,
            chunkOffsetZ,
            trafficColliders,
          );

      state.x = col.x;
      state.z = col.z;
      state.speedMps = col.speedMps;

      // Smooth anti-wedge recovery: if player actively drives/steers into a tight corner and displacement stalls,
      // gently slide perpendicular/outward so the vehicle glides free instead of jamming.
      const drivingIntent = throttle > 0 || reverse > 0;
      const actualMove = Math.hypot(state.x - prevX, state.z - prevZ);
      if (!skipGroundCollisions && drivingIntent && col.collided && actualMove < 0.025) {
        stuckTimer += dt;
        if (stuckTimer > 0.22) {
          const rightX = Math.cos(state.heading);
          const rightZ = -Math.sin(state.heading);
          const slideSign = targetSteer >= 0 ? 1 : -1;
          const escapeDir = reverse > 0 ? -1 : 1;
          const candA = {
            x: state.x + rightX * slideSign * 2.6 * dt - fwdX * escapeDir * 1.4 * dt,
            z: state.z + rightZ * slideSign * 2.6 * dt - fwdZ * escapeDir * 1.4 * dt,
          };
          const colEscape = resolveVehicleCollision(
            candA.x,
            candA.z,
            state.heading,
            state.speedMps,
            spec.halfWidth * 0.85,
            spec.halfLength * 0.85,
            collisionIndex,
            chunkOffsetX,
            chunkOffsetZ,
            trafficColliders,
          );
          state.x = colEscape.x;
          state.z = colEscape.z;
          state.heading += slideSign * 0.9 * dt;
        }
      } else {
        stuckTimer = 0;
      }

      // Smooth ground elevation + helicopter / airplane altitude & animations
      const hCenter = sampleDrivableGroundY(state.x, state.z, elevation, roads, chunkOffsetX, chunkOffsetZ);
      if (isRocket) {
        const targetY = hCenter + state.altitudeAboveGround;
        state.y = THREE.MathUtils.damp(state.y, targetY, 8.5, dt);
        if (activeRig.jetGlowMeshes) {
          const igniting = throttle > 0 || input.climb || state.altitudeAboveGround > 0.4;
          const thrustBoost = (throttle > 0 || input.climb) ? 1.55 : input.descend ? 0.55 : 0.82;
          const flicker = 0.92 + Math.sin(performance.now() * 0.055) * 0.14;
          for (const jm of activeRig.jetGlowMeshes) {
            jm.visible = igniting;
            jm.scale.set(1, thrustBoost * flicker, 1);
          }
        }
      } else if (isPlane) {
        const targetY = hCenter + state.altitudeAboveGround;
        state.y = THREE.MathUtils.damp(state.y, targetY, 8.5, dt);

        // Spinning turbofan blades proportional to airspeed / thrust
        const fanSpeed = 12 + Math.abs(state.speedMps) * 0.85 + (throttle ? 14 : 0);
        fanSpin += dt * fanSpeed;
        if (activeRig.fanMeshes) {
          for (const fm of activeRig.fanMeshes) fm.rotation.z = fanSpin;
        }

        // Subtle jet exhaust shimmer glow at higher throttle/airspeed
        if (activeRig.jetGlowMeshes) {
          const glowActive = state.speedMps > 20 || throttle > 0;
          const glowScaleZ = 0.65 + (Math.abs(state.speedMps) / spec.maxForwardSpeed) * 0.85 + (throttle ? 0.35 : 0);
          for (const jm of activeRig.jetGlowMeshes) {
            jm.visible = glowActive;
            jm.scale.set(1, 1, glowScaleZ);
          }
        }

        // Smooth retractable tricycle landing gear (folds up above 10m; deploys below 14m or via manual Gear button)
        const wantGearDown =
          state.altitudeAboveGround < 11.0
            ? true
            : typeof input.gearDownOverride === 'boolean'
              ? input.gearDownOverride
              : false;
        gearDeploy = THREE.MathUtils.damp(gearDeploy, wantGearDown ? 1 : 0, 2.8, dt);
        if (activeRig.retractableGear) {
          const retract = 1 - gearDeploy;
          // Nose gear folds forward/up into nose bay; main gear folds inward/up into belly bay
          activeRig.retractableGear.nose.rotation.x = retract * -1.52;
          activeRig.retractableGear.left.rotation.z = retract * 1.48;
          activeRig.retractableGear.right.rotation.z = retract * -1.48;
          const hideGear = gearDeploy < 0.04;
          activeRig.retractableGear.nose.visible = !hideGear;
          activeRig.retractableGear.left.visible = !hideGear;
          activeRig.retractableGear.right.visible = !hideGear;
        }

        if (state.altitudeAboveGround <= 0.3) {
          wheelSpin -= (state.speedMps * dt) / Math.max(0.2, activeRig.wheelRadius);
          for (const wheel of activeRig.rollingMeshes) wheel.rotation.x = wheelSpin;
        }
      } else if (isHeli) {
        const targetY = hCenter + state.altitudeAboveGround;
        state.y = THREE.MathUtils.damp(state.y, targetY, 8.5, dt);
        const rotorRate = state.altitudeAboveGround > 0.25 || throttle || input.climb ? 26.0 : 9.5;
        rotorSpin += dt * rotorRate;
        if (activeRig.rotorMeshes) {
          for (const rm of activeRig.rotorMeshes) rm.rotation.y = rotorSpin;
        }
        if (activeRig.tailRotorMeshes) {
          for (const tm of activeRig.tailRotorMeshes) tm.rotation.x = rotorSpin * 1.45;
        }
      } else if (isWater) {
        const waveT = performance.now() * 0.0018;
        const bob = Math.sin(waveT) * 0.14 + Math.cos(waveT * 1.4) * 0.07;
        state.y = THREE.MathUtils.damp(state.y, 0.05 + bob, 5.0, dt);
        if (activeRig.jetGlowMeshes) {
          const wakeScale = Math.min(1.6, 0.4 + Math.abs(state.speedMps) / 14);
          for (const wm of activeRig.jetGlowMeshes) {
            wm.visible = Math.abs(state.speedMps) > 0.6;
            wm.scale.set(0.8 + wakeScale * 0.2, 1, wakeScale);
          }
        }
      } else {
        const probeSpan = Math.max(1.2, spec.halfLength * 0.72);
        const hFront = sampleDrivableGroundY(
          state.x + fwdX * probeSpan,
          state.z + fwdZ * probeSpan,
          elevation,
          roads,
          chunkOffsetX,
          chunkOffsetZ,
        );
        const hRear = sampleDrivableGroundY(
          state.x - fwdX * probeSpan,
          state.z - fwdZ * probeSpan,
          elevation,
          roads,
          chunkOffsetX,
          chunkOffsetZ,
        );
        const aheadSign = state.speedMps >= -0.2 ? 1 : -1;
        const lookDist = 2.6 + Math.abs(state.speedMps) * 0.15;
        const hAhead = sampleDrivableGroundY(
          state.x + fwdX * aheadSign * lookDist,
          state.z + fwdZ * aheadSign * lookDist,
          elevation,
          roads,
          chunkOffsetX,
          chunkOffsetZ,
        );

        const targetSurfaceY = Math.max(
          hCenter,
          (hFront + hRear) * 0.5,
          hCenter * 0.68 + hAhead * 0.32 - 0.03,
        );
        const smoothY = THREE.MathUtils.damp(state.y, targetSurfaceY, 10.5, dt);
        state.y = Math.max(smoothY, hCenter - 0.04);

        wheelSpin -= (state.speedMps * dt) / Math.max(0.2, activeRig.wheelRadius);
        for (const wheel of activeRig.rollingMeshes) {
          wheel.rotation.x = wheelSpin;
        }
      }

      syncTransform(isWater ? null : elevation, roads, chunkOffsetX, chunkOffsetZ, dt);
      if (isWater) {
        const wt = performance.now() * 0.0014;
        group.rotation.x = Math.sin(wt * 1.1) * 0.025 - (state.speedMps / spec.maxForwardSpeed) * 0.03;
        group.rotation.z = Math.cos(wt * 0.85) * 0.028;
      }

      return {
        dx: state.x - prevX,
        dy: state.y - prevY,
        dz: state.z - prevZ,
        speedKmh: Math.round(Math.abs(state.speedMps) * 3.6),
        collided: col.collided,
      };
    },
    dispose: () => {
      activeRig.dispose();
    },
  };
}
