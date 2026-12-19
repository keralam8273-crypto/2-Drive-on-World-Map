import * as THREE from 'three';
import { ColliderBox } from './collision';
import { ElevationField } from './elevationProvider';
import { StreetRoad, StreetWorldData } from './osmStreetData';
import { CountryVehicleZone } from './regionProfile';
import { sampleDrivableGroundY } from './testCar';
import { getSignalStateForPhase, TrafficSignalStop } from './trafficSignals';

type TrafficKind =
  | 'sedan'
  | 'auto'
  | 'tuk-tuk'
  | 'bus'
  | 'double-decker'
  | 'london-cab'
  | 'nyc-taxi'
  | 'jdm-taxi'
  | 'pickup'
  | 'suv';

interface TrafficUnit {
  group: THREE.Group;
  kind: TrafficKind;
  road: StreetRoad | null;
  segIdx: number;
  segT: number;
  dir: 1 | -1;
  laneOffset: number;
  laneSign: 1 | -1;
  cruiseSpeed: number;
  speed: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  halfWidth: number;
  halfLength: number;
  active: boolean;
}

export interface AiTrafficManager {
  group: THREE.Group;
  seedFromStreetWorld: (
    data: StreetWorldData,
    elevation: ElevationField | null,
    chunkOffsetX: number,
    chunkOffsetZ: number,
    playerX: number,
    playerZ: number,
    zone?: CountryVehicleZone,
    signalStops?: TrafficSignalStop[],
    drivingSideOverride?: 'auto' | 'left' | 'right',
  ) => void;
  setDrivingSide: (side: 'auto' | 'left' | 'right', zone?: CountryVehicleZone) => void;
  step: (
    dt: number,
    elevation: ElevationField | null,
    roads: StreetRoad[],
    chunkOffsetX: number,
    chunkOffsetZ: number,
    playerX: number,
    playerZ: number,
    maxActiveCount: number,
    elapsedSec?: number,
  ) => void;
  getColliders: () => ColliderBox[];
  clear: () => void;
  dispose: () => void;
}

const MAX_TRAFFIC_POOL = 14;
const SEDAN_COLORS = [0xf8fafc, 0x3b82f6, 0x10b981, 0x64748b, 0xf97316, 0x0ea5e9];

function getZoneTrafficMix(zone: CountryVehicleZone): TrafficKind[] {
  switch (zone) {
    case 'india':
      // Auto-rickshaws strictly only in India
      return ['sedan', 'auto', 'bus', 'sedan', 'auto', 'suv'];
    case 'uk':
      return ['london-cab', 'double-decker', 'sedan', 'london-cab', 'suv'];
    case 'usa':
      return ['nyc-taxi', 'pickup', 'sedan', 'bus', 'suv'];
    case 'japan':
      return ['jdm-taxi', 'sedan', 'jdm-taxi', 'bus'];
    case 'uae':
      return ['suv', 'sedan', 'suv', 'bus'];
    case 'thailand':
      return ['sedan', 'tuk-tuk', 'bus', 'tuk-tuk', 'pickup'];
    case 'europe':
    case 'global':
    default:
      return ['sedan', 'pickup', 'bus', 'suv'];
  }
}

function isLeftHandTrafficZone(zone: CountryVehicleZone): boolean {
  return zone === 'india' || zone === 'uk' || zone === 'japan' || zone === 'thailand';
}

export function createAiTrafficManager(): AiTrafficManager {
  const group = new THREE.Group();
  group.name = 'AiRoadTraffic';

  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  const track = <T extends THREE.BufferGeometry | THREE.Material>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Shared lightweight geometries & materials
  const glassMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.14, metalness: 0.78 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92, metalness: 0.05 }));
  const hlMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.1 }),
  );
  const tlMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.75 }),
  );

  // Sedan / Cab / SUV shared parts
  const sedanBodyGeom = track(new THREE.BoxGeometry(1.78, 0.56, 3.95));
  const sedanCabinGeom = track(new THREE.BoxGeometry(1.46, 0.46, 1.95));
  const suvCabinGeom = track(new THREE.BoxGeometry(1.72, 0.62, 2.38));
  const pickupBedGeom = track(new THREE.BoxGeometry(1.82, 0.52, 1.75));
  const sedanWheelGeom = track(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 10)).rotateZ(Math.PI / 2);

  // 3-Wheeler parts (India Auto & Thailand Tuk-Tuk)
  const autoBlackMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45 }));
  const autoYellowMat = track(new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55 }));
  const tukBlueMat = track(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.35 }));
  const tukCanopyMat = track(new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.65 }));
  const autoBodyGeom = track(new THREE.BoxGeometry(1.28, 0.75, 2.35));
  const autoTopGeom = track(new THREE.BoxGeometry(1.24, 0.52, 1.85));
  const autoWheelGeom = track(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 8)).rotateZ(Math.PI / 2);

  // Bus / Double-decker parts
  const busKsrtcRedMat = track(new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 }));
  const busPrivateBlueMat = track(new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.38 }));
  const busYellowStripeMat = track(new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.42 }));
  const busLowerGeom = track(new THREE.BoxGeometry(2.34, 1.1, 8.2));
  const busGlassGeom = track(new THREE.BoxGeometry(2.26, 0.88, 8.0));
  const busStripeGeom = track(new THREE.BoxGeometry(2.38, 0.26, 8.24));
  const doubleUpperGeom = track(new THREE.BoxGeometry(2.32, 1.4, 8.1));
  const busWheelGeom = track(new THREE.CylinderGeometry(0.44, 0.44, 0.3, 10)).rotateZ(Math.PI / 2);

  const sedanPaintMats = SEDAN_COLORS.map((hex) =>
    track(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.32, metalness: 0.5 })),
  );
  const cabBlackMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.32, metalness: 0.5 }));
  const nycYellowMat = track(new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.28, metalness: 0.42 }));
  const jdmGreenMat = track(new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.28, metalness: 0.48 }));
  const suvForestMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.36, metalness: 0.45 }));
  const pickupBlueMat = track(new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.3, metalness: 0.5 }));
  const roofSignMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xf59e0b, emissiveIntensity: 0.65 }),
  );

  const buildUnitMesh = (
    kind: TrafficKind,
    idx: number,
  ): { unitGroup: THREE.Group; halfW: number; halfL: number } => {
    const u = new THREE.Group();
    if (kind === 'auto' || kind === 'tuk-tuk') {
      const lower = new THREE.Mesh(autoBodyGeom, kind === 'auto' ? autoBlackMat : tukBlueMat);
      lower.position.y = 0.58;
      lower.castShadow = true;
      u.add(lower);

      const top = new THREE.Mesh(autoTopGeom, kind === 'auto' ? autoYellowMat : tukCanopyMat);
      top.position.set(0, 1.24, 0.1);
      top.castShadow = true;
      u.add(top);

      for (const [wx, wz] of [
        [0, -0.88],
        [-0.58, 0.78],
        [0.58, 0.78],
      ]) {
        const w = new THREE.Mesh(autoWheelGeom, tireMat);
        w.position.set(wx, 0.24, wz);
        u.add(w);
      }
      return { unitGroup: u, halfW: 0.68, halfL: 1.32 };
    }

    if (kind === 'bus' || kind === 'double-decker') {
      const useRed = kind === 'double-decker' || idx % 2 === 0;
      const lower = new THREE.Mesh(busLowerGeom, useRed ? busKsrtcRedMat : busPrivateBlueMat);
      lower.position.y = 1.05;
      lower.castShadow = true;
      u.add(lower);

      const stripe = new THREE.Mesh(busStripeGeom, kind === 'double-decker' ? busKsrtcRedMat : busYellowStripeMat);
      stripe.position.y = 1.48;
      u.add(stripe);

      const glass = new THREE.Mesh(busGlassGeom, glassMat);
      glass.position.y = 2.04;
      glass.castShadow = true;
      u.add(glass);

      if (kind === 'double-decker') {
        const upper = new THREE.Mesh(doubleUpperGeom, busKsrtcRedMat);
        upper.position.y = 3.02;
        upper.castShadow = true;
        u.add(upper);
      }

      for (const [wx, wz] of [
        [-1.02, -2.5],
        [1.02, -2.5],
        [-1.02, 2.3],
        [1.02, 2.3],
      ]) {
        const w = new THREE.Mesh(busWheelGeom, tireMat);
        w.position.set(wx, 0.44, wz);
        u.add(w);
      }
      return { unitGroup: u, halfW: 1.18, halfL: 4.15 };
    }

    const bodyMat =
      kind === 'london-cab'
        ? cabBlackMat
        : kind === 'nyc-taxi'
          ? nycYellowMat
          : kind === 'jdm-taxi'
            ? jdmGreenMat
            : kind === 'suv'
              ? suvForestMat
              : kind === 'pickup'
                ? pickupBlueMat
                : sedanPaintMats[idx % sedanPaintMats.length];

    const body = new THREE.Mesh(sedanBodyGeom, bodyMat);
    body.position.y = kind === 'suv' || kind === 'pickup' ? 0.72 : 0.6;
    body.castShadow = true;
    u.add(body);

    if (kind === 'pickup') {
      const cab = new THREE.Mesh(track(new THREE.BoxGeometry(1.66, 0.54, 1.35)), glassMat);
      cab.position.set(0, 1.24, -0.35);
      cab.castShadow = true;
      u.add(cab);
      const bed = new THREE.Mesh(pickupBedGeom, bodyMat);
      bed.position.set(0, 1.05, 1.15);
      u.add(bed);
    } else {
      const cabin = new THREE.Mesh(kind === 'suv' ? suvCabinGeom : sedanCabinGeom, glassMat);
      cabin.position.set(0, kind === 'suv' ? 1.26 : 1.08, 0.14);
      cabin.castShadow = true;
      u.add(cabin);
    }

    if (kind === 'london-cab' || kind === 'nyc-taxi' || kind === 'jdm-taxi') {
      const sign = new THREE.Mesh(track(new THREE.BoxGeometry(0.55, 0.16, 0.2)), roofSignMat);
      sign.position.set(0, 1.4, -0.32);
      u.add(sign);
    }

    const hlL = new THREE.Mesh(track(new THREE.BoxGeometry(0.32, 0.12, 0.06)), hlMat);
    hlL.position.set(-0.6, 0.64, -1.98);
    const hlR = hlL.clone();
    hlR.position.x = 0.6;
    u.add(hlL, hlR);

    const tlL = new THREE.Mesh(track(new THREE.BoxGeometry(0.32, 0.12, 0.06)), tlMat);
    tlL.position.set(-0.6, 0.68, 1.98);
    const tlR = tlL.clone();
    tlR.position.x = 0.6;
    u.add(tlL, tlR);

    for (const [wx, wz] of [
      [-0.86, -1.25],
      [0.86, -1.25],
      [-0.86, 1.25],
      [0.86, 1.25],
    ]) {
      const w = new THREE.Mesh(sedanWheelGeom, tireMat);
      w.position.set(wx, 0.32, wz);
      u.add(w);
    }
    return { unitGroup: u, halfW: 0.92, halfL: 2.02 };
  };

  let currentZone: CountryVehicleZone = 'india';
  let currentSideOverride: 'auto' | 'left' | 'right' = 'auto';
  let activeSignalStops: TrafficSignalStop[] = [];
  const units: TrafficUnit[] = [];
  const colliderPool: ColliderBox[] = [];

  const computeLaneSign = (zone: CountryVehicleZone, override: 'auto' | 'left' | 'right'): 1 | -1 => {
    if (override === 'left') return 1;
    if (override === 'right') return -1;
    return isLeftHandTrafficZone(zone) ? 1 : -1;
  };

  const rebuildUnitsForZone = (zone: CountryVehicleZone) => {
    for (const u of units) {
      group.remove(u.group);
    }
    units.length = 0;

    const mix = getZoneTrafficMix(zone);
    const laneSign: 1 | -1 = computeLaneSign(zone, currentSideOverride);

    for (let i = 0; i < MAX_TRAFFIC_POOL; i++) {
      const kind = mix[i % mix.length];
      const { unitGroup, halfW, halfL } = buildUnitMesh(kind, i);
      unitGroup.visible = false;
      group.add(unitGroup);

      units.push({
        group: unitGroup,
        kind,
        road: null,
        segIdx: 0,
        segT: 0.5,
        dir: i % 2 === 0 ? 1 : -1,
        laneOffset: 1.55,
        laneSign,
        cruiseSpeed:
          kind === 'bus' || kind === 'double-decker'
            ? 8.2
            : kind === 'auto' || kind === 'tuk-tuk'
              ? 7.4
              : 10.6,
        speed: 0,
        x: 0,
        y: 0,
        z: 0,
        heading: 0,
        halfWidth: halfW,
        halfLength: halfL,
        active: false,
      });
    }
  };

  rebuildUnitsForZone(currentZone);

  const placeUnitOnRoadSegment = (
    u: TrafficUnit,
    elevation: ElevationField | null,
    roads: StreetRoad[],
    chunkOffsetX: number,
    chunkOffsetZ: number,
  ) => {
    const road = u.road;
    if (!road || road.points.length < 2) return;
    const p0 = road.points[u.segIdx];
    const p1 = road.points[u.segIdx + 1];
    if (!p0 || !p1) return;

    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const segLen = Math.hypot(dx, dz) || 1;
    const tx = (dx / segLen) * u.dir;
    const tz = (dz / segLen) * u.dir;

    const leftX = tz * u.laneSign;
    const leftZ = -tx * u.laneSign;
    const laneShift = Math.min(road.width * 0.24, u.laneOffset);

    const localX = p0[0] + dx * u.segT + leftX * laneShift;
    const localZ = p0[1] + dz * u.segT + leftZ * laneShift;

    u.x = localX + chunkOffsetX;
    u.z = localZ + chunkOffsetZ;
    u.y = sampleDrivableGroundY(u.x, u.z, elevation, roads, chunkOffsetX, chunkOffsetZ);
    u.heading = Math.atan2(-tx, -tz);

    u.group.position.set(u.x, u.y, u.z);
    u.group.rotation.y = u.heading;
  };

  return {
    group,
    setDrivingSide: (side, zone = currentZone) => {
      currentSideOverride = side;
      const nextSign = computeLaneSign(zone, side);
      for (const u of units) {
        u.laneSign = nextSign;
      }
    },
    seedFromStreetWorld: (
      data,
      elevation,
      chunkOffsetX,
      chunkOffsetZ,
      playerX,
      playerZ,
      zone = 'india',
      signalStops = [],
      drivingSideOverride = currentSideOverride,
    ) => {
      currentSideOverride = drivingSideOverride;
      if (zone !== currentZone) {
        currentZone = zone;
        rebuildUnitsForZone(zone);
      } else {
        const nextSign = computeLaneSign(zone, currentSideOverride);
        for (const u of units) {
          u.laneSign = nextSign;
        }
      }
      activeSignalStops = signalStops;

      for (const u of units) {
        u.active = false;
        u.road = null;
        u.group.visible = false;
      }

      const candidates = data.roads.filter((r) => {
        if (r.tier === 'footpath' || r.isBridge || r.points.length < 2) return false;
        let totalLen = 0;
        for (let i = 1; i < r.points.length; i++) {
          totalLen += Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]);
        }
        return totalLen >= 28;
      });

      if (candidates.length === 0) return;

      candidates.sort((a, b) => {
        const wA = a.tier === 'highway' ? 0 : a.tier === 'secondary' ? 1 : 2;
        const wB = b.tier === 'highway' ? 0 : b.tier === 'secondary' ? 1 : 2;
        return wA - wB;
      });

      const placedCoords: [number, number][] = [];
      let roadCursor = 0;

      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        let spawned = false;
        for (let attempt = 0; attempt < candidates.length * 2; attempt++) {
          const road = candidates[(roadCursor + attempt) % candidates.length];
          const segIdx = Math.min(
            road.points.length - 2,
            Math.floor((((attempt + i) * 0.37) % 1) * (road.points.length - 1)),
          );
          const p0 = road.points[segIdx];
          const p1 = road.points[segIdx + 1];
          const wx = (p0[0] + p1[0]) * 0.5 + chunkOffsetX;
          const wz = (p0[1] + p1[1]) * 0.5 + chunkOffsetZ;

          if (Math.hypot(wx - playerX, wz - playerZ) < 26) continue;
          if (placedCoords.some(([ox, oz]) => Math.hypot(wx - ox, wz - oz) < 30)) continue;

          u.road = road;
          u.segIdx = segIdx;
          u.segT = 0.25 + ((i * 0.29) % 0.5);
          u.speed = u.cruiseSpeed * 0.7;
          u.active = true;
          placeUnitOnRoadSegment(u, elevation, data.roads, chunkOffsetX, chunkOffsetZ);
          placedCoords.push([u.x, u.z]);
          roadCursor = (roadCursor + 1) % candidates.length;
          spawned = true;
          break;
        }
        if (!spawned) {
          u.active = false;
        }
      }
    },
    step: (
      dt,
      elevation,
      roads,
      chunkOffsetX,
      chunkOffsetZ,
      playerX,
      playerZ,
      maxActiveCount,
      elapsedSec = 0,
    ) => {
      colliderPool.length = 0;
      const limit = Math.max(0, Math.min(units.length, maxActiveCount));

      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (i >= limit || !u.active || !u.road || u.road.points.length < 2) {
          u.group.visible = false;
          continue;
        }

        u.group.visible = true;
        const fwdX = -Math.sin(u.heading);
        const fwdZ = -Math.cos(u.heading);

        // 1. Check Red / Yellow Traffic Signals ahead BEFORE the zebra crossing!
        let blocked = false;
        if (activeSignalStops.length > 0) {
          for (let sIdx = 0; sIdx < activeSignalStops.length; sIdx++) {
            const sig = activeSignalStops[sIdx];
            const dirDot = fwdX * sig.approachX + fwdZ * sig.approachZ;
            if (dirDot < 0.72) continue;

            const stopWorldX = sig.x + chunkOffsetX;
            const stopWorldZ = sig.z + chunkOffsetZ;
            const dxS = stopWorldX - u.x;
            const dzS = stopWorldZ - u.z;
            if (dxS * dxS + dzS * dzS > 480) continue;

            const along = dxS * fwdX + dzS * fwdZ - u.halfLength;
            const lateral = Math.abs(-dxS * fwdZ + dzS * fwdX);
            if (along >= -0.6 && along < 14.5 && lateral < 5.5) {
              const light = getSignalStateForPhase(elapsedSec, sig.phase);
              if (light === 'red' || light === 'yellow') {
                blocked = true;
                break;
              }
            }
          }
        }

        // 2. Check player ahead
        if (!blocked) {
          const toPlayerX = playerX - u.x;
          const toPlayerZ = playerZ - u.z;
          const playerDistSq = toPlayerX * toPlayerX + toPlayerZ * toPlayerZ;
          if (playerDistSq < 196) {
            const along = toPlayerX * fwdX + toPlayerZ * fwdZ;
            const lateral = Math.abs(-toPlayerX * fwdZ + toPlayerZ * fwdX);
            if (along > 0 && along < 12.5 + u.halfLength && lateral < 2.8) {
              blocked = true;
            }
          }
        }

        // 3. Check other AI vehicles queuing ahead (automatically stacks cars cleanly at red lights!)
        if (!blocked) {
          for (let j = 0; j < limit; j++) {
            if (i === j || !units[j].active) continue;
            const other = units[j];
            const ox = other.x - u.x;
            const oz = other.z - u.z;
            if (ox * ox + oz * oz > 225) continue;
            const along = ox * fwdX + oz * fwdZ;
            const lateral = Math.abs(-ox * fwdZ + oz * fwdX);
            if (along > 0 && along < 10.5 + u.halfLength + other.halfLength && lateral < 2.4) {
              blocked = true;
              break;
            }
          }
        }

        const targetSpeed = blocked ? 0 : u.cruiseSpeed;
        u.speed = THREE.MathUtils.damp(u.speed, targetSpeed, blocked ? 7.8 : 2.8, dt);

        if (u.speed > 0.05) {
          let moveDist = u.speed * dt;
          while (moveDist > 0.001 && u.road) {
            const p0 = u.road.points[u.segIdx];
            const p1 = u.road.points[u.segIdx + 1];
            const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
            const segAdvance = moveDist / segLen;

            if (u.dir === 1) {
              if (u.segT + segAdvance <= 1) {
                u.segT += segAdvance;
                moveDist = 0;
              } else {
                const consumed = (1 - u.segT) * segLen;
                moveDist -= consumed;
                if (u.segIdx < u.road.points.length - 2) {
                  u.segIdx += 1;
                  u.segT = 0;
                } else {
                  u.dir = -1;
                  u.segT = 1;
                  moveDist = 0;
                }
              }
            } else {
              if (u.segT - segAdvance >= 0) {
                u.segT -= segAdvance;
                moveDist = 0;
              } else {
                const consumed = u.segT * segLen;
                moveDist -= consumed;
                if (u.segIdx > 0) {
                  u.segIdx -= 1;
                  u.segT = 1;
                } else {
                  u.dir = 1;
                  u.segT = 0;
                  moveDist = 0;
                }
              }
            }
          }
          placeUnitOnRoadSegment(u, elevation, roads, chunkOffsetX, chunkOffsetZ);
        }

        colliderPool.push({
          cx: u.x,
          cz: u.z,
          halfW: u.halfWidth,
          halfD: u.halfLength,
          ux: Math.cos(u.heading),
          uz: -Math.sin(u.heading),
          radius: Math.hypot(u.halfWidth, u.halfLength),
        });
      }
    },
    getColliders: () => colliderPool,
    clear: () => {
      for (const u of units) {
        u.active = false;
        u.road = null;
        u.group.visible = false;
      }
      colliderPool.length = 0;
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
