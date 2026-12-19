import { StreetBuilding, StreetRoad, StreetWorldData } from './osmStreetData';

export interface ColliderBox {
  cx: number; // local X (or world X when passed dynamically as traffic)
  cz: number; // local Z
  halfW: number; // half-extent along axis u = (ux, uz)
  halfD: number; // half-extent along perp v = (-uz, ux)
  ux: number;
  uz: number;
  radius: number; // bounding circle radius for fast broadphase
  height?: number; // vertical structure height above local ground
}

export interface WorldCollisionIndex {
  boxes: ColliderBox[];
  cellSize: number;
  grid: Map<number, ColliderBox[]>;
}

const CELL_SIZE = 32;

function hashCell(gx: number, gz: number): number {
  return ((gx & 0xffff) << 16) | (gz & 0xffff);
}

function addBoxToGrid(grid: Map<number, ColliderBox[]>, box: ColliderBox): void {
  const minGx = Math.floor((box.cx - box.radius) / CELL_SIZE);
  const maxGx = Math.floor((box.cx + box.radius) / CELL_SIZE);
  const minGz = Math.floor((box.cz - box.radius) / CELL_SIZE);
  const maxGz = Math.floor((box.cz + box.radius) / CELL_SIZE);

  for (let gx = minGx; gx <= maxGx; gx++) {
    for (let gz = minGz; gz <= maxGz; gz++) {
      const key = hashCell(gx, gz);
      let list = grid.get(key);
      if (!list) {
        list = [];
        grid.set(key, list);
      }
      list.push(box);
    }
  }
}

function buildPolygonObb(pts: [number, number][], height = 6.5): ColliderBox | null {
  if (pts.length < 3) return null;

  let bestLenSq = 0;
  let ux = 1;
  let uz = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const lenSq = dx * dx + dz * dz;
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq;
      const len = Math.sqrt(lenSq) || 1;
      ux = dx / len;
      uz = dz / len;
    }
  }

  const vx = -uz;
  const vz = ux;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  for (const [x, z] of pts) {
    const u = x * ux + z * uz;
    const v = x * vx + z * vz;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const halfW = Math.max(0.4, (maxU - minU) * 0.5);
  const halfD = Math.max(0.4, (maxV - minV) * 0.5);
  const cu = (minU + maxU) * 0.5;
  const cv = (minV + maxV) * 0.5;

  return {
    cx: cu * ux + cv * vx,
    cz: cu * uz + cv * vz,
    halfW,
    halfD,
    ux,
    uz,
    radius: Math.hypot(halfW, halfD),
    height,
  };
}

function isNearRoad(x: number, z: number, roads: StreetRoad[], clearance = 2.0): boolean {
  for (const r of roads) {
    if (r.tier === 'footpath' || r.points.length < 2) continue;
    const minClear = r.width * 0.5 + clearance;
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
      const px = x0 + t * dx;
      const pz = z0 + t * dz;
      if (Math.hypot(x - px, z - pz) < minClear) return true;
    }
  }
  return false;
}

function buildWallSegmentCollider(ax: number, az: number, bx: number, bz: number): ColliderBox | null {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 0.8) return null;
  const ux = dx / len;
  const uz = dz / len;
  const halfW = len * 0.5;
  const halfD = 0.22;
  return {
    cx: (ax + bx) * 0.5,
    cz: (az + bz) * 0.5,
    halfW,
    halfD,
    ux,
    uz,
    radius: Math.hypot(halfW, halfD),
    height: 2.35,
  };
}

function addCompoundWallColliders(
  b: StreetBuilding,
  roads: StreetRoad[],
  boxes: ColliderBox[],
  grid: Map<number, ColliderBox[]>,
): void {
  const allowCompoundWall =
    b.kind === 'house' ||
    b.kind === 'mosque' ||
    b.kind === 'school' ||
    b.kind === 'temple' ||
    b.kind === 'church' ||
    b.kind === 'hospital' ||
    b.kind === 'yard' ||
    b.kind === 'airport' ||
    (b.kind === 'office' && (b.isCivicCompound || !b.nearRoadEdge));

  if (!allowCompoundWall || b.points.length < 3 || b.points.length > 10) return;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let cx = 0;
  let cz = 0;
  for (const [x, z] of b.points) {
    cx += x;
    cz += z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  cx /= b.points.length;
  cz /= b.points.length;
  const minSpan = Math.max(3, Math.min(maxX - minX, maxZ - minZ));
  if (minSpan < 7.2) return;

  // Find facade edge midpoint (longest edge)
  let bestLen = 0;
  let fcx = cx;
  let fcz = cz;
  for (let i = 0; i < b.points.length; i++) {
    const [x0, z0] = b.points[i];
    const [x1, z1] = b.points[(i + 1) % b.points.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len > bestLen) {
      bestLen = len;
      fcx = (x0 + x1) * 0.5;
      fcz = (z0 + z1) * 0.5;
    }
  }

  const expandDist = b.kind === 'house' ? 2.6 : b.kind === 'yard' || b.kind === 'airport' ? 5.0 : 4.0;
  const compPts: [number, number][] = b.points.map(([px, pz]) => {
    const vx = px - cx;
    const vz = pz - cz;
    const vd = Math.hypot(vx, vz) || 1;
    const nx = px + (vx / vd) * expandDist;
    const nz = pz + (vz / vd) * expandDist;
    return isNearRoad(nx, nz, roads, 2.6) ? [px + (vx / vd) * 0.85, pz + (vz / vd) * 0.85] : [nx, nz];
  });

  // Identify gate edge so the gate opening remains cleanly passable!
  let gateEdgeIdx = 0;
  let bestGateScore = Infinity;
  for (let i = 0; i < compPts.length; i++) {
    const [ax, az] = compPts[i];
    const [bx, bz] = compPts[(i + 1) % compPts.length];
    const d = Math.hypot((ax + bx) * 0.5 - fcx, (az + bz) * 0.5 - fcz);
    if (d < bestGateScore) {
      bestGateScore = d;
      gateEdgeIdx = i;
    }
  }

  for (let i = 0; i < compPts.length; i++) {
    const [ax, az] = compPts[i];
    const [bx, bz] = compPts[(i + 1) % compPts.length];
    const dx = bx - ax;
    const dz = bz - az;
    const edgeLen = Math.hypot(dx, dz);
    if (edgeLen < 2.2) continue;
    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;
    if (isNearRoad(ax, az, roads, 2.2) || isNearRoad(bx, bz, roads, 2.2) || isNearRoad(mx, mz, roads, 2.2)) {
      continue;
    }

    if (i === gateEdgeIdx && edgeLen >= 5.0) {
      const gateW =
        b.kind === 'mosque'
          ? Math.min(5.4, Math.max(4.0, edgeLen * 0.42))
          : b.kind === 'yard' || b.kind === 'airport'
            ? 4.6
            : 3.4;
      const sideLen = (edgeLen - gateW) * 0.5;
      if (sideLen > 0.7) {
        const ux = dx / edgeLen;
        const uz = dz / edgeLen;
        const segA = buildWallSegmentCollider(ax, az, ax + ux * sideLen, az + uz * sideLen);
        const segB = buildWallSegmentCollider(bx - ux * sideLen, bz - uz * sideLen, bx, bz);
        if (segA) {
          boxes.push(segA);
          addBoxToGrid(grid, segA);
        }
        if (segB) {
          boxes.push(segB);
          addBoxToGrid(grid, segB);
        }
      }
    } else {
      const seg = buildWallSegmentCollider(ax, az, bx, bz);
      if (seg) {
        boxes.push(seg);
        addBoxToGrid(grid, seg);
      }
    }
  }
}

export function buildWorldCollisionIndex(data: StreetWorldData): WorldCollisionIndex {
  const boxes: ColliderBox[] = [];
  const grid = new Map<number, ColliderBox[]>();

  for (const b of data.buildings) {
    const structHeight = Math.max(3.5, b.height + 1.8);
    const obb = buildPolygonObb(b.points, structHeight);
    if (obb) {
      boxes.push(obb);
      addBoxToGrid(grid, obb);
    }
    addCompoundWallColliders(b, data.roads, boxes, grid);
  }

  return { boxes, cellSize: CELL_SIZE, grid };
}

// Module-level zero-allocation scratch result
const scratchCandidates = new Set<ColliderBox>();

function pushCircleOutOfObb(
  px: number,
  pz: number,
  circleRadius: number,
  box: ColliderBox,
  offsetX: number,
  offsetZ: number,
): { nx: number; nz: number; pen: number } | null {
  const bcx = box.cx + offsetX;
  const bcz = box.cz + offsetZ;
  const relX = px - bcx;
  const relZ = pz - bcz;

  const totalR = circleRadius + box.radius;
  if (relX * relX + relZ * relZ > totalR * totalR) return null;

  const vx = -box.uz;
  const vz = box.ux;
  const localU = relX * box.ux + relZ * box.uz;
  const localV = relX * vx + relZ * vz;

  const clampedU = Math.max(-box.halfW, Math.min(box.halfW, localU));
  const clampedV = Math.max(-box.halfD, Math.min(box.halfD, localV));

  let diffU = localU - clampedU;
  let diffV = localV - clampedV;
  const distSq = diffU * diffU + diffV * diffV;

  if (distSq >= circleRadius * circleRadius) return null;

  let pushLocalU = 0;
  let pushLocalV = 0;
  let pen = 0;

  if (distSq > 1e-6) {
    const dist = Math.sqrt(distSq);
    pen = circleRadius - dist;
    pushLocalU = diffU / dist;
    pushLocalV = diffV / dist;
  } else {
    // Center inside OBB: pick closest face normal
    const penU = box.halfW - Math.abs(localU) + circleRadius;
    const penV = box.halfD - Math.abs(localV) + circleRadius;
    if (penU < penV) {
      pen = penU;
      pushLocalU = localU >= 0 ? 1 : -1;
      pushLocalV = 0;
    } else {
      pen = penV;
      pushLocalU = 0;
      pushLocalV = localV >= 0 ? 1 : -1;
    }
  }

  return {
    nx: pushLocalU * box.ux + pushLocalV * vx,
    nz: pushLocalU * box.uz + pushLocalV * vz,
    pen,
  };
}

export function resolveVehicleCollision(
  worldX: number,
  worldZ: number,
  heading: number,
  speedMps: number,
  halfWidth: number,
  halfLength: number,
  worldIndex: WorldCollisionIndex | null,
  chunkOffsetX: number,
  chunkOffsetZ: number,
  trafficBoxes: ColliderBox[] = [],
): { x: number; z: number; speedMps: number; collided: boolean } {
  if (!worldIndex && trafficBoxes.length === 0) {
    return { x: worldX, z: worldZ, speedMps, collided: false };
  }

  const probeRadius = Math.max(0.45, halfWidth * 0.84);
  const probeOffset = Math.max(0.22, halfLength - probeRadius * 0.92);
  const fwdX = -Math.sin(heading);
  const fwdZ = -Math.cos(heading);

  let curX = worldX;
  let curZ = worldZ;
  let curSpeed = speedMps;
  let collided = false;

  if (worldIndex) {
    scratchCandidates.clear();
    const localX = curX - chunkOffsetX;
    const localZ = curZ - chunkOffsetZ;
    const reach = halfLength + 4.0;
    const minGx = Math.floor((localX - reach) / worldIndex.cellSize);
    const maxGx = Math.floor((localX + reach) / worldIndex.cellSize);
    const minGz = Math.floor((localZ - reach) / worldIndex.cellSize);
    const maxGz = Math.floor((localZ + reach) / worldIndex.cellSize);

    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const list = worldIndex.grid.get(hashCell(gx, gz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          scratchCandidates.add(list[i]);
        }
      }
    }
  }

  // Two axial probes (front & rear) + center probe for long buses/lorries
  const probeOffsets = probeOffset > 1.8 ? [-probeOffset, 0, probeOffset] : [-probeOffset, probeOffset];

  for (let pass = 0; pass < 3; pass++) {
    for (let pi = 0; pi < probeOffsets.length; pi++) {
      const off = probeOffsets[pi];
      const px = curX + fwdX * off;
      const pz = curZ + fwdZ * off;

      if (worldIndex) {
        scratchCandidates.forEach((box) => {
          const hit = pushCircleOutOfObb(px, pz, probeRadius, box, chunkOffsetX, chunkOffsetZ);
          if (hit && hit.pen > 0.002) {
            const pushCap = Math.min(hit.pen, 0.85);
            curX += hit.nx * pushCap;
            curZ += hit.nz * pushCap;
            collided = true;
            // Smooth wall slide: preserve forward momentum on glancing contact, soften head-on stops
            const alignment = Math.abs(fwdX * hit.nx + fwdZ * hit.nz);
            const velDot = fwdX * curSpeed * hit.nx + fwdZ * curSpeed * hit.nz;
            if (velDot < 0) {
              if (alignment > 0.72) {
                curSpeed *= 0.38;
              } else {
                curSpeed *= 1 - alignment * 0.45;
              }
            }
          }
        });
      }

      for (let ti = 0; ti < trafficBoxes.length; ti++) {
        const box = trafficBoxes[ti];
        const hit = pushCircleOutOfObb(px, pz, probeRadius, box, 0, 0);
        if (hit && hit.pen > 0.002) {
          const pushCap = Math.min(hit.pen, 0.85);
          curX += hit.nx * pushCap;
          curZ += hit.nz * pushCap;
          collided = true;
          const velDot = fwdX * curSpeed * hit.nx + fwdZ * curSpeed * hit.nz;
          if (velDot < 0) {
            curSpeed *= 0.52;
          }
        }
      }
    }
  }

  return { x: curX, z: curZ, speedMps: curSpeed, collided };
}

export function isVehicleFootprintClear(
  worldX: number,
  worldZ: number,
  heading: number,
  halfWidth: number,
  halfLength: number,
  worldIndex: WorldCollisionIndex | null,
  chunkOffsetX: number,
  chunkOffsetZ: number,
  trafficBoxes: ColliderBox[] = [],
  margin = 0.38,
): boolean {
  if (!worldIndex && trafficBoxes.length === 0) return true;

  const probeRadius = Math.max(0.55, halfWidth * 0.96) + margin;
  const probeOffset = Math.max(0.25, halfLength - halfWidth * 0.78);
  const fwdX = -Math.sin(heading);
  const fwdZ = -Math.cos(heading);
  const probeOffsets = probeOffset > 1.8 ? [-probeOffset, 0, probeOffset] : [-probeOffset, probeOffset];

  if (worldIndex) {
    scratchCandidates.clear();
    const localX = worldX - chunkOffsetX;
    const localZ = worldZ - chunkOffsetZ;
    const reach = halfLength + margin + 4.0;
    const minGx = Math.floor((localX - reach) / worldIndex.cellSize);
    const maxGx = Math.floor((localX + reach) / worldIndex.cellSize);
    const minGz = Math.floor((localZ - reach) / worldIndex.cellSize);
    const maxGz = Math.floor((localZ + reach) / worldIndex.cellSize);

    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const list = worldIndex.grid.get(hashCell(gx, gz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          scratchCandidates.add(list[i]);
        }
      }
    }
  }

  for (let pi = 0; pi < probeOffsets.length; pi++) {
    const off = probeOffsets[pi];
    const px = worldX + fwdX * off;
    const pz = worldZ + fwdZ * off;

    if (worldIndex) {
      let blocked = false;
      scratchCandidates.forEach((box) => {
        if (blocked) return;
        const hit = pushCircleOutOfObb(px, pz, probeRadius, box, chunkOffsetX, chunkOffsetZ);
        if (hit && hit.pen > 0.01) {
          blocked = true;
        }
      });
      if (blocked) return false;
    }

    for (let ti = 0; ti < trafficBoxes.length; ti++) {
      const hit = pushCircleOutOfObb(px, pz, probeRadius, trafficBoxes[ti], 0, 0);
      if (hit && hit.pen > 0.01) return false;
    }
  }

  return true;
}

const occlusionCandidates = new Set<ColliderBox>();

function intersectRaySlab(
  o: number,
  d: number,
  minB: number,
  maxB: number,
  tMin: number,
  tMax: number,
): [number, number] | null {
  if (Math.abs(d) < 1e-6) {
    if (o < minB || o > maxB) return null;
    return [tMin, tMax];
  }
  const invD = 1 / d;
  let t1 = (minB - o) * invD;
  let t2 = (maxB - o) * invD;
  if (t1 > t2) {
    const tmp = t1;
    t1 = t2;
    t2 = tmp;
  }
  const nextMin = Math.max(tMin, t1);
  const nextMax = Math.min(tMax, t2);
  if (nextMin > nextMax) return null;
  return [nextMin, nextMax];
}

/**
 * Tests the line-of-sight segment from vehicle focus (start) to desired camera position (end)
 * against buildings and perimeter walls, returning the earliest blocking fraction t in (0, 1).
 */
export function findCameraOcclusionFraction(
  startX: number,
  startY: number,
  startZ: number,
  endX: number,
  endY: number,
  endZ: number,
  worldIndex: WorldCollisionIndex | null,
  chunkOffsetX: number,
  chunkOffsetZ: number,
  groundBaseY: number,
): { occluded: boolean; hitT: number; topHeight: number } {
  if (!worldIndex) {
    return { occluded: false, hitT: 1, topHeight: 0 };
  }

  occlusionCandidates.clear();
  const lStartX = startX - chunkOffsetX;
  const lStartZ = startZ - chunkOffsetZ;
  const lEndX = endX - chunkOffsetX;
  const lEndZ = endZ - chunkOffsetZ;

  const minGx = Math.floor((Math.min(lStartX, lEndX) - 2) / worldIndex.cellSize);
  const maxGx = Math.floor((Math.max(lStartX, lEndX) + 2) / worldIndex.cellSize);
  const minGz = Math.floor((Math.min(lStartZ, lEndZ) - 2) / worldIndex.cellSize);
  const maxGz = Math.floor((Math.max(lStartZ, lEndZ) + 2) / worldIndex.cellSize);

  for (let gx = minGx; gx <= maxGx; gx++) {
    for (let gz = minGz; gz <= maxGz; gz++) {
      const list = worldIndex.grid.get(hashCell(gx, gz));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        occlusionCandidates.add(list[i]);
      }
    }
  }

  const dx = lEndX - lStartX;
  const dy = endY - startY;
  const dz = lEndZ - lStartZ;

  let bestT = 1;
  let bestTop = 0;

  occlusionCandidates.forEach((box) => {
    const structH = box.height ?? 5.5;
    // Skip low perimeter walls when camera sightline already sails clearly above
    if (Math.min(startY, endY) > groundBaseY + structH + 0.65) return;

    const relStartX = lStartX - box.cx;
    const relStartZ = lStartZ - box.cz;
    const vx = -box.uz;
    const vz = box.ux;

    const su = relStartX * box.ux + relStartZ * box.uz;
    const sv = relStartX * vx + relStartZ * vz;
    const du = dx * box.ux + dz * box.uz;
    const dv = dx * vx + dz * vz;

    const pad = 0.65;
    const uHit = intersectRaySlab(su, du, -box.halfW - pad, box.halfW + pad, 0.04, bestT);
    if (!uHit) return;
    const vHit = intersectRaySlab(sv, dv, -box.halfD - pad, box.halfD + pad, uHit[0], uHit[1]);
    if (!vHit) return;

    const tEnter = vHit[0];
    const tExit = vHit[1];
    const yAtEnter = startY + dy * tEnter;
    const yAtExit = startY + dy * tExit;
    const boxTopY = groundBaseY + structH + 0.45;

    if (yAtEnter <= boxTopY || yAtExit <= boxTopY) {
      if (tEnter < bestT) {
        bestT = tEnter;
        bestTop = boxTopY;
      }
    }
  });

  return {
    occluded: bestT < 0.995,
    hitT: bestT,
    topHeight: bestTop,
  };
}

