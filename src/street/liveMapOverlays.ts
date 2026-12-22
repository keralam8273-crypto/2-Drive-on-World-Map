import * as THREE from 'three';
import { ColliderBox } from './collision';
import {
  ElevationField,
  latLonToLocalMeters,
  sampleLocalElevationGrid,
  sampleLocalElevationSync,
} from './elevationProvider';
import { drawMapSymbol } from './mapAssetLibrary';
import {
  BuildingSymbolKind,
  fetchFastOsmRoads,
  fetchOsmStreetData,
  generateProceduralStreetWorld,
  getCachedLiveOsmSync,
  StreetBuilding,
  StreetRoad,
  StreetWaterway,
  StreetWorldData,
} from './osmStreetData';
import { classifyCountryZone, classifyRegion, CountryVehicleZone, RegionProfile } from './regionProfile';
import { getSignalStateForPhase, SignalLightColor, TrafficSignalStop } from './trafficSignals';

export interface PlaceBoardInfo {
  placeName: string;
  localName?: string;
  stateName: string;
  countryName: string;
  lat: number;
  lon: number;
}

export interface SpeedCameraDef {
  id: string;
  x: number;
  z: number;
  limitKmh: number;
  roadName: string;
}

export interface BusStopDef {
  id: string;
  name: string;
  x: number;
  z: number;
  roadName: string;
  isMajor: boolean;
  yaw: number;
}

export interface PinkArrowTarget {
  x: number;
  z: number;
  label?: string;
}

interface TrafficLightVisual {
  phase: 'A' | 'B';
  redMat: THREE.MeshStandardMaterial;
  yellowMat: THREE.MeshStandardMaterial;
  greenMat: THREE.MeshStandardMaterial;
}

type AmbientVehicleKind =
  | 'car'
  | 'suv'
  | 'bus'
  | 'double-decker'
  | 'ksrtc-ord'
  | 'ksrtc-fp'
  | 'ksrtc-sf'
  | 'pvt-city'
  | 'pvt-mofussil'
  | 'pvt-ls'
  | 'light-bus'
  | 'auto'
  | 'auto-taxi'
  | 'tuk-tuk'
  | 'tanker'
  | 'oil-tanker'
  | 'milk-lorry'
  | 'water-tanker'
  | 'tipper'
  | 'cement-mixer'
  | 'container-lorry'
  | 'jcb'
  | 'tractor'
  | 'pickup'
  | 'taxi';

type TrainKind = 'vande-bharat' | 'metro' | 'passenger' | 'goods';

interface AnimatedBoat {
  group: THREE.Group;
  path: [number, number][];
  cumDist: number[];
  totalLen: number;
  dist: number;
  dir: 1 | -1;
  speed: number;
  bobPhase: number;
  isRiver: boolean;
}

interface AnimatedTrain {
  group: THREE.Group;
  kind: TrainKind;
  path: [number, number][];
  cumDist: number[];
  totalLen: number;
  dist: number;
  dir: 1 | -1;
  speed: number;
  maxSpeed: number;
  length: number;
  pauseTimer: number;
  lastStationIdx: number;
  stationDists: number[];
  mixer?: THREE.Object3D;
}

interface CrossingGateRef {
  x: number; // chunk-local X
  z: number; // chunk-local Z
  gates: { pivot: THREE.Group; side: number }[];
  lampMats: THREE.MeshStandardMaterial[];
  closed: boolean;
  closeAmount: number;
}

interface AmbientVehicle {
  group: THREE.Group;
  kind: AmbientVehicleKind;
  road: StreetRoad;
  segIdx: number;
  segT: number;
  dir: 1 | -1;
  laneSign: 1 | -1;
  cruiseSpeed: number;
  speed: number;
  x: number;
  z: number;
  heading: number;
  halfWidth: number;
  halfLength: number;
  wheels: THREE.Object3D[];
  mixerDrum?: THREE.Object3D;
  busPauseTimer?: number;
  lastStopId?: string;
}

interface SkyCraft {
  group: THREE.Group;
  kind: 'plane' | 'heli';
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  angle: number;
  angularSpeed: number;
  rotors: THREE.Object3D[];
}

interface AirportPlaneLoop {
  group: THREE.Group;
  originX: number;
  originZ: number;
  dirX: number;
  dirZ: number;
  heading: number;
  phase: number;
  runwayLen: number;
}

const OVERLAY_ROAD_Y = 0.09;
const MARKING_Y = 0.135;
const ZEBRA_Y = 0.145;
const WORLD_DATA_RADIUS_M = 700;
const AMBIENT_COLORS = [
  0xf8fafc, 0xdc2626, 0x2563eb, 0x059669, 0xf97316, 0x7c3aed, 0x0284c7, 0x334155, 0x64748b,
];

function isLeftHandZone(zone: CountryVehicleZone): boolean {
  return zone === 'india' || zone === 'uk' || zone === 'japan' || zone === 'thailand';
}

function isBusKind(kind: AmbientVehicleKind): boolean {
  return (
    kind === 'bus' ||
    kind === 'double-decker' ||
    kind === 'ksrtc-ord' ||
    kind === 'ksrtc-fp' ||
    kind === 'ksrtc-sf' ||
    kind === 'pvt-city' ||
    kind === 'pvt-mofussil' ||
    kind === 'pvt-ls' ||
    kind === 'light-bus'
  );
}

function getZoneAmbientMix(zone: CountryVehicleZone): AmbientVehicleKind[] {
  switch (zone) {
    case 'india':
      // Authentic Kerala/India fleet: KSRTC, Private MVD buses, Auto vs Auto-Taxi, rare yellow taxi & full lorry mix!
      return [
        'auto',
        'auto-taxi',
        'car',
        'ksrtc-fp',
        'ksrtc-sf',
        'ksrtc-ord',
        'pvt-city',
        'pvt-mofussil',
        'pvt-ls',
        'light-bus',
        'car',
        'suv',
        'tipper',
        'tanker',
        'oil-tanker',
        'milk-lorry',
        'water-tanker',
        'cement-mixer',
        'container-lorry',
        'auto',
        'pickup',
        'tractor',
        'jcb',
        'taxi',
      ];
    case 'uk':
      return ['taxi', 'double-decker', 'car', 'tanker', 'suv', 'pickup', 'container-lorry', 'tipper', 'tractor', 'jcb'];
    case 'usa':
      return ['taxi', 'pickup', 'suv', 'car', 'tanker', 'cement-mixer', 'container-lorry', 'bus', 'tractor', 'jcb'];
    case 'japan':
      return ['taxi', 'car', 'bus', 'pickup', 'milk-lorry', 'container-lorry', 'tanker', 'jcb'];
    case 'thailand':
      return ['tuk-tuk', 'car', 'pickup', 'bus', 'water-tanker', 'tipper', 'tanker', 'tractor'];
    default:
      return ['car', 'suv', 'bus', 'pickup', 'tipper', 'tanker', 'container-lorry', 'tractor', 'jcb'];
  }
}

const BOARD_FONT_STACK = '"Noto Sans Malayalam", "Noto Sans", "Plus Jakarta Sans", system-ui, sans-serif';

/**
 * Wraps arbitrary-language text cleanly across multiple lines without EVER truncating characters,
 * scaling font size down automatically until the FULL text fits inside (maxW × maxH).
 */
function drawFullNameOnBoard(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  cx: number,
  cy: number,
  maxW: number,
  maxH: number,
  color: string,
  options?: { align?: CanvasTextAlign; startSize?: number; minSize?: number; maxLines?: number; weight?: string },
): void {
  const text = rawText.trim().replace(/\s+/g, ' ');
  if (!text) return;
  const align = options?.align ?? 'center';
  const startSize = options?.startSize ?? 30;
  const minSize = options?.minSize ?? 12;
  const maxLines = options?.maxLines ?? 3;
  const weight = options?.weight ?? '800';

  const splitIntoLines = (fontSize: number): string[] => {
    ctx.font = `${weight} ${fontSize}px ${BOARD_FONT_STACK}`;
    if (ctx.measureText(text).width <= maxW) return [text];

    const words = text.split(' ');
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
      if (!current) {
        if (ctx.measureText(word).width <= maxW) {
          current = word;
        } else {
          // Break single extra-long word safely across lines by characters
          let chunk = '';
          for (const ch of Array.from(word)) {
            const next = chunk + ch;
            if (chunk && ctx.measureText(next).width > maxW) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk = next;
            }
          }
          current = chunk;
        }
      } else {
        const candidate = `${current} ${word}`;
        if (ctx.measureText(candidate).width <= maxW) {
          current = candidate;
        } else {
          lines.push(current);
          if (ctx.measureText(word).width <= maxW) {
            current = word;
          } else {
            let chunk = '';
            for (const ch of Array.from(word)) {
              const next = chunk + ch;
              if (chunk && ctx.measureText(next).width > maxW) {
                lines.push(chunk);
                chunk = ch;
              } else {
                chunk = next;
              }
            }
            current = chunk;
          }
        }
      }
    }
    if (current) lines.push(current);
    return lines;
  };

  let chosenSize = minSize;
  let chosenLines = splitIntoLines(minSize);

  for (let size = startSize; size >= minSize; size -= 2) {
    const lines = splitIntoLines(size);
    const lineH = size * 1.18;
    const totalH = lines.length * lineH;
    const widest = lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 0);
    if (lines.length <= maxLines && totalH <= maxH && widest <= maxW * 1.02) {
      chosenSize = size;
      chosenLines = lines;
      break;
    }
    chosenSize = size;
    chosenLines = lines;
  }

  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.font = `${weight} ${chosenSize}px ${BOARD_FONT_STACK}`;
  const lineH = chosenSize * 1.16;
  const startY = cy - ((chosenLines.length - 1) * lineH) * 0.5;
  for (let i = 0; i < chosenLines.length; i++) {
    ctx.fillText(chosenLines[i], cx, startY + i * lineH, maxW);
  }
  ctx.restore();
}

function disposeObjectTree(
  obj: THREE.Object3D,
  seenGeo = new Set<THREE.BufferGeometry>(),
  seenMat = new Set<THREE.Material>(),
  seenTex = new Set<THREE.Texture>(),
): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      if (child.geometry && !seenGeo.has(child.geometry)) {
        seenGeo.add(child.geometry);
        child.geometry.dispose();
      }
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m || seenMat.has(m)) continue;
        seenMat.add(m);
        if ('map' in m && m.map instanceof THREE.Texture && !seenTex.has(m.map)) {
          seenTex.add(m.map);
          m.map.dispose();
        }
        m.dispose();
      }
    }
  });
}

function minDistToRoads(x: number, z: number, roads: StreetRoad[]): number {
  let best = Infinity;
  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    if (r.points.length < 2) continue;
    for (let j = 1; j < r.points.length; j++) {
      const [x0, z0] = r.points[j - 1];
      const [x1, z1] = r.points[j];
      const minX = x0 < x1 ? x0 : x1;
      const maxX = x0 > x1 ? x0 : x1;
      const minZ = z0 < z1 ? z0 : z1;
      const maxZ = z0 > z1 ? z0 : z1;
      if (best < 18 && (x < minX - best || x > maxX + best || z < minZ - best || z > maxZ + best)) {
        continue;
      }
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
      const d = Math.hypot(x - (x0 + t * dx), z - (z0 + t * dz));
      if (d < best) best = d;
    }
  }
  return best;
}

function pointInPoly(x: number, z: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i];
    const [xj, zj] = pts[j];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Live 3D overlay anchored directly onto the continuous map surface (NO separate page swap).
 * Adds strictly level black asphalt roads + markings, real junction zebra crossings & working
 * traffic lights, copied map symbol signboards, welcome place board (with country, state, coords),
 * NASA Terrarium terrain relief around roads, airports with takeoff/landing planes, lighthouses,
 * windmills, ambient global multi-color traffic, and cruising sky aircraft.
 */
export class LiveMapOverlays {
  public readonly group = new THREE.Group();

  private contentGroup = new THREE.Group();
  private foliageGroup = new THREE.Group();
  private buildingsGroup = new THREE.Group();
  private welcomeBoardGroup = new THREE.Group();
  private trafficGroup = new THREE.Group();
  private skyGroup = new THREE.Group();
  private landmarkAnimGroup = new THREE.Group();
  private terrainGroup = new THREE.Group();
  private pinkArrowGroup = new THREE.Group();
  private pinkArrowMesh: THREE.Group | null = null;
  private pinkArrowTarget: PinkArrowTarget | null = null;

  private anchorLat = 10.5424;
  private anchorLon = 76.0278;
  private dataCenterLat = 0;
  private dataCenterLon = 0;
  private chunkOffsetX = 0;
  private chunkOffsetZ = 0;
  private hasLoadedData = false;
  private loadingCellKey = '';
  private activeCellKey = '';
  private activeData: StreetWorldData | null = null;
  private activeRoads: StreetRoad[] = [];
  private speedCameras: SpeedCameraDef[] = [];
  private busStops: BusStopDef[] = [];
  private stageLabel = 'Idle';
  private elevationSource: 'terrarium' | 'procedural' | null = null;
  private drivingSideOverride: 'auto' | 'left' | 'right' = 'auto';
  private zone: CountryVehicleZone = 'india';
  private loadGen = 0;
  private disposed = false;

  private signalVisuals: TrafficLightVisual[] = [];
  private signalStops: TrafficSignalStop[] = [];
  private ambientVehicles: AmbientVehicle[] = [];
  private skyCrafts: SkyCraft[] = [];
  private windmillRotors: THREE.Object3D[] = [];
  private lighthouseBeacons: THREE.Object3D[] = [];
  private airportLoops: AirportPlaneLoop[] = [];
  private trains: AnimatedTrain[] = [];
  private boats: AnimatedBoat[] = [];
  private waterWaveTextures: THREE.CanvasTexture[] = [];
  private externalWaterCheck: ((worldX: number, worldZ: number) => boolean) | null = null;
  private crossingGates: CrossingGateRef[] = [];
  private colliderPool: ColliderBox[] = [];
  private elapsedSec = 0;
  private onDataUpdated: () => void;

  public setExternalWaterCheck(fn: ((worldX: number, worldZ: number) => boolean) | null): void {
    this.externalWaterCheck = fn;
  }

  private lastPlaceInfo: PlaceBoardInfo | null = null;

  constructor(onDataUpdated: () => void) {
    this.onDataUpdated = onDataUpdated;
    this.group.name = 'LiveMapOverlaysRoot';
    this.initPinkArrowBeacon();
    this.group.add(
      this.terrainGroup,
      this.contentGroup,
      this.foliageGroup,
      this.buildingsGroup,
      this.welcomeBoardGroup,
      this.trafficGroup,
      this.landmarkAnimGroup,
      this.skyGroup,
      this.pinkArrowGroup,
    );
    this.buildAmbientSkyTraffic(0, 0);
  }

  private initPinkArrowBeacon(): void {
    const root = new THREE.Group();
    const pinkMat = new THREE.MeshStandardMaterial({
      color: 0xff2e97,
      emissive: 0xec4899,
      emissiveIntensity: 1.45,
      roughness: 0.25,
      metalness: 0.15,
    });
    // Inverted GTA Vice City-style floating chevron arrow pointing straight down
    const cone = new THREE.Mesh(new THREE.ConeGeometry(2.1, 4.2, 4), pinkMat);
    cone.rotation.x = Math.PI;
    cone.position.y = 7.5;
    root.add(cone);

    const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.15, 3.4, 1.15), pinkMat);
    shaft.position.y = 11.1;
    root.add(shaft);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 3.8, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: 0xff2e97,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.position.y = 0.25;
    root.add(ring);

    root.visible = false;
    this.pinkArrowMesh = root;
    this.pinkArrowGroup.add(root);
  }

  public setPinkArrowTarget(target: PinkArrowTarget | null): void {
    this.pinkArrowTarget = target;
    if (!this.pinkArrowMesh) return;
    if (!target) {
      this.pinkArrowMesh.visible = false;
      return;
    }
    this.pinkArrowMesh.visible = true;
    this.pinkArrowMesh.position.set(target.x, 0, target.z);
  }

  public getPinkArrowTarget(): PinkArrowTarget | null {
    return this.pinkArrowTarget;
  }

  public getSpeedCamerasWorld(): SpeedCameraDef[] {
    return this.speedCameras.map((c) => ({
      ...c,
      x: c.x + this.chunkOffsetX,
      z: c.z + this.chunkOffsetZ,
    }));
  }

  public getBusStopsWorld(): BusStopDef[] {
    return this.busStops.map((b) => ({
      ...b,
      x: b.x + this.chunkOffsetX,
      z: b.z + this.chunkOffsetZ,
    }));
  }

  public getSignalStopsWorld(): (TrafficSignalStop & { wx: number; wz: number; color: SignalLightColor })[] {
    return this.signalStops.map((s) => ({
      ...s,
      wx: s.x + this.chunkOffsetX,
      wz: s.z + this.chunkOffsetZ,
      color: getSignalStateForPhase(this.elapsedSec, s.phase),
    }));
  }

  public getElapsedSec(): number {
    return this.elapsedSec;
  }

  public setDrivingSide(side: 'auto' | 'left' | 'right'): void {
    this.drivingSideOverride = side;
    const sign: 1 | -1 =
      side === 'left' ? 1 : side === 'right' ? -1 : isLeftHandZone(this.zone) ? 1 : -1;
    for (const v of this.ambientVehicles) v.laneSign = sign;
  }

  public getRoads(): StreetRoad[] {
    return this.activeRoads;
  }

  public getRailways(): { points: [number, number][]; kind: string; name?: string; isBridge: boolean }[] {
    return this.activeData?.railways ?? [];
  }

  public getWaterPolygons(): [number, number][][] {
    const polys = this.activeData?.polygons;
    if (!polys) return [];
    return polys.filter((p) => p.kind === 'water' && p.points.length >= 3).map((p) => p.points);
  }

  public getStageLabel(): string {
    return this.stageLabel;
  }

  public getBuildingCount(): number {
    return this.activeData?.buildings.length ?? 0;
  }

  public getChunkOffset(): { x: number; z: number } {
    return { x: this.chunkOffsetX, z: this.chunkOffsetZ };
  }

  public getTrafficColliders(): ColliderBox[] {
    return this.colliderPool;
  }

  public getSignalStops(): TrafficSignalStop[] {
    return this.signalStops;
  }

  public getElevationSource(): 'terrarium' | 'procedural' | null {
    return this.elevationSource;
  }

  public findNearestRoadName(worldX: number, worldZ: number): string | null {
    const roads = this.activeRoads;
    if (!roads || roads.length === 0) return null;
    const lx = worldX - this.chunkOffsetX;
    const lz = worldZ - this.chunkOffsetZ;
    let bestD = 18;
    let bestName: string | null = null;
    for (const r of roads) {
      if (!r.name || r.points.length < 2) continue;
      for (let i = 1; i < r.points.length; i++) {
        const [x0, z0] = r.points[i - 1];
        const [x1, z1] = r.points[i];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const lenSq = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((lx - x0) * dx + (lz - z0) * dz) / lenSq));
        const d = Math.hypot(lx - (x0 + t * dx), lz - (z0 + t * dz));
        if (d < bestD) {
          bestD = d;
          bestName = r.name;
        }
      }
    }
    return bestName;
  }

  public getApproachingSignal(
    worldX: number,
    worldZ: number,
    heading: number,
  ): { color: SignalLightColor; distanceM: number; roadName?: string } | null {
    if (this.signalStops.length === 0) return null;
    const fwdX = -Math.sin(heading);
    const fwdZ = -Math.cos(heading);
    let best: { color: SignalLightColor; distanceM: number; roadName?: string } | null = null;
    let bestDist = 48;

    for (const sig of this.signalStops) {
      const dot = fwdX * sig.approachX + fwdZ * sig.approachZ;
      if (dot < 0.62) continue;
      const sx = sig.x + this.chunkOffsetX;
      const sz = sig.z + this.chunkOffsetZ;
      const dx = sx - worldX;
      const dz = sz - worldZ;
      const along = dx * fwdX + dz * fwdZ;
      const lateral = Math.abs(-dx * fwdZ + dz * fwdX);
      if (along >= -1 && along < bestDist && lateral < 8.5) {
        bestDist = along;
        best = {
          color: getSignalStateForPhase(this.elapsedSec, sig.phase),
          distanceM: Math.max(0, Math.round(along)),
          roadName: sig.roadName,
        };
      }
    }
    return best;
  }

  public setAnchor(lat: number, lon: number): void {
    this.anchorLat = lat;
    this.anchorLon = lon;
    this.recomputeChunkOffset();
  }

  private recomputeChunkOffset(): void {
    if (!this.hasLoadedData) return;
    const [dx, dz] = latLonToLocalMeters(
      this.dataCenterLat,
      this.dataCenterLon,
      this.anchorLat,
      this.anchorLon,
    );
    this.chunkOffsetX = dx;
    this.chunkOffsetZ = dz;
    this.contentGroup.position.set(dx, 0, dz);
    this.foliageGroup.position.set(dx, 0, dz);
    this.buildingsGroup.position.set(dx, 0, dz);
    this.terrainGroup.position.set(dx, 0, dz);
    this.landmarkAnimGroup.position.set(dx, 0, dz);
  }

  public shiftOrigin(dx: number, dz: number): void {
    this.chunkOffsetX -= dx;
    this.chunkOffsetZ -= dz;
    this.contentGroup.position.x -= dx;
    this.contentGroup.position.z -= dz;
    this.foliageGroup.position.x -= dx;
    this.foliageGroup.position.z -= dz;
    this.buildingsGroup.position.x -= dx;
    this.buildingsGroup.position.z -= dz;
    this.terrainGroup.position.x -= dx;
    this.terrainGroup.position.z -= dz;
    this.landmarkAnimGroup.position.x -= dx;
    this.landmarkAnimGroup.position.z -= dz;
    this.welcomeBoardGroup.position.x -= dx;
    this.welcomeBoardGroup.position.z -= dz;

    for (const v of this.ambientVehicles) {
      v.x -= dx;
      v.z -= dz;
      v.group.position.x = v.x;
      v.group.position.z = v.z;
    }
    for (const s of this.skyCrafts) {
      s.centerX -= dx;
      s.centerZ -= dz;
    }
  }

  /**
   * Builds or updates the Welcome / Location Board right near the player showing:
   * - Place name (English + Malayalam/local name when present)
   * - State / Region & Country clearly
   * - Latitude / Longitude with the Country, State & Locality written underneath
   */
  public setWelcomeBoard(info: PlaceBoardInfo, worldX: number, worldZ: number, heading = 0): void {
    const key = `${info.placeName}|${info.localName || ''}|${info.stateName}|${info.countryName}|${info.lat.toFixed(4)}|${info.lon.toFixed(4)}`;
    if (
      this.lastPlaceInfo &&
      key ===
        `${this.lastPlaceInfo.placeName}|${this.lastPlaceInfo.localName || ''}|${this.lastPlaceInfo.stateName}|${this.lastPlaceInfo.countryName}|${this.lastPlaceInfo.lat.toFixed(4)}|${this.lastPlaceInfo.lon.toFixed(4)}`
    ) {
      return;
    }
    this.lastPlaceInfo = info;

    this.clearGroup(this.welcomeBoardGroup);

    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Highway green landmark welcome board style
      ctx.fillStyle = '#064e3b';
      ctx.fillRect(0, 0, 640, 300);

      ctx.strokeStyle = '#ecfdf5';
      ctx.lineWidth = 10;
      ctx.strokeRect(10, 10, 620, 280);

      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 3;
      ctx.strokeRect(22, 22, 596, 256);

      // Location pin emblem top-left
      drawMapSymbol(ctx, 'place', 72, 76, 30);

      ctx.fillStyle = '#a7f3d0';
      ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('WELCOME TO', 120, 60);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 40px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(info.placeName.slice(0, 24), 120, 102, 480);

      if (info.localName) {
        ctx.fillStyle = '#fde68a';
        ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(info.localName.slice(0, 24), 120, 138, 480);
      }

      // Horizontal divider
      ctx.fillStyle = 'rgba(236, 253, 245, 0.35)';
      ctx.fillRect(42, 160, 556, 3);

      // State & Country line
      ctx.fillStyle = '#ecfdf5';
      ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${info.stateName}  ·  ${info.countryName}`, 320, 198, 560);

      // Exact Coordinates
      const latDir = info.lat >= 0 ? 'N' : 'S';
      const lonDir = info.lon >= 0 ? 'E' : 'W';
      const coordText = `${Math.abs(info.lat).toFixed(5)}° ${latDir}, ${Math.abs(info.lon).toFixed(5)}° ${lonDir}`;
      ctx.fillStyle = '#fef08a';
      ctx.font = '700 22px "JetBrains Mono", monospace';
      ctx.fillText(coordText, 320, 234, 560);

      // Explicit Country/State/Locality line underneath coordinates
      ctx.fillStyle = '#d1fae5';
      ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `Coordinates inside ${info.placeName}, ${info.stateName}, ${info.countryName}`,
        320,
        262,
        560,
      );
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;

    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4, metalness: 0.12 });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6, metalness: 0.6 });
    const backMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.4 });

    const signRoot = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(7.6, 3.6, 0.22), [
      backMat,
      backMat,
      backMat,
      backMat,
      boardMat,
      boardMat,
    ]);
    board.position.y = 4.2;
    board.castShadow = true;
    signRoot.add(board);

    const postGeom = new THREE.CylinderGeometry(0.14, 0.16, 4.4, 8);
    for (const px of [-2.9, 2.9]) {
      const post = new THREE.Mesh(postGeom, postMat);
      post.position.set(px, 2.2, 0);
      post.castShadow = true;
      signRoot.add(post);
    }

    // Place cleanly ahead and slightly right of spawn so player reads it immediately without blocking road
    const fwdX = -Math.sin(heading);
    const fwdZ = -Math.cos(heading);
    const rightX = Math.cos(heading);
    const rightZ = -Math.sin(heading);
    signRoot.position.set(worldX + fwdX * 14 + rightX * 7.5, 0, worldZ + fwdZ * 14 + rightZ * 7.5);
    signRoot.rotation.y = heading;
    this.welcomeBoardGroup.add(signRoot);
  }

  /**
   * 3-Stage Non-Blocking Progressive Loader:
   * - Stage 0 (0ms, Instant): Lush Grass & Trees + cached/calculated fallback roads & immediate nearby traffic!
   * - Stage 1 (~0.5-1.5s, Fast Road-Only Race): Real OSM black asphalt roads + zebra crossings + traffic lights + snap traffic right near player!
   * - Stage 2 (Progressive): 3D Buildings (pushed clear of roads), copied map symbol signboards, airports/lighthouses/windmills & NASA Terrarium elevation relief outside road corridors.
   */
  public ensureAreaLoaded(
    lat: number,
    lon: number,
    forceOffline: boolean,
    playerX = 0,
    playerZ = 0,
  ): void {
    const cellKey = `${Math.round(lat * 200)}:${Math.round(lon * 200)}`;
    if (cellKey === this.activeCellKey || cellKey === this.loadingCellKey) return;

    this.zone = classifyCountryZone(lat, lon);
    this.loadingCellKey = cellKey;
    const myGen = ++this.loadGen;
    const syncElev = sampleLocalElevationSync(lat, lon, WORLD_DATA_RADIUS_M, 42);
    const region = classifyRegion(lat, lon, syncElev.meanRawElev);

    // 1. Instant hit if already cached in memory
    const syncCached = getCachedLiveOsmSync(lat, lon);
    if (syncCached) {
      this.activeCellKey = cellKey;
      this.loadingCellKey = '';
      this.stageLabel = 'Live OSM ready';
      this.applyStreetData(lat, lon, syncCached, syncElev, region, playerX, playerZ);
      return;
    }

    // 2. STAGE 0 (INSTANT, 0ms!): Show Grass & Trees immediately over the REAL map tile —
    // NEVER plaster fake square procedural grid roads across real curved highways!
    this.dataCenterLat = lat;
    this.dataCenterLon = lon;
    this.hasLoadedData = true;
    this.recomputeChunkOffset();
    this.stageLabel = 'Trees & real map tiles';
    this.applyRoadsStage([], region, [], playerX, playerZ, []);
    this.buildTreesAndGrass(lat, lon, [], [], region);
    this.onDataUpdated();

    const isOffline = forceOffline || typeof navigator === 'undefined' || !navigator.onLine;
    let gotFastRoads = false;
    let gotFullOsm = false;
    let fastRoadsRef: StreetRoad[] = [];

    // 3. STAGE 1 (FAST ROAD-ONLY RACE when online — real curved OSM roads straight over the map tile!)
    if (!isOffline) {
      void fetchFastOsmRoads(lat, lon, WORLD_DATA_RADIUS_M, region, forceOffline).then((fast) => {
        if (this.disposed || myGen !== this.loadGen || !fast || fast.roads.length === 0 || gotFullOsm) return;
        gotFastRoads = true;
        fastRoadsRef = fast.roads;
        // Lock chunk origin strictly to the projection origin used for fast.roads!
        this.dataCenterLat = Number.isFinite(fast.centerLat) ? fast.centerLat : lat;
        this.dataCenterLon = Number.isFinite(fast.centerLon) ? fast.centerLon : lon;
        this.hasLoadedData = true;
        this.recomputeChunkOffset();
        this.stageLabel = `Live roads (${fast.mirrorName})`;
        this.applyRoadsStage(fast.roads, region, [], playerX, playerZ, fast.railways || []);
        this.buildWaterWavesAndBoats(fast.polygons || [], fast.waterways || []);
        this.buildTreesAndGrass(
          this.dataCenterLat,
          this.dataCenterLon,
          fast.roads,
          [],
          region,
          [],
          fast.polygons || [],
          fast.waterways || [],
        );
        this.onDataUpdated();
      });
    }

    // 4. STAGE 2 (FULL OSM — reads IndexedDB cache locally even when offline, then live Overpass when online)
    void (async () => {
      try {
        const data = await fetchOsmStreetData(
          lat,
          lon,
          WORLD_DATA_RADIUS_M,
          region,
          syncElev,
          forceOffline,
        );
        if (this.disposed || myGen !== this.loadGen) return;
        gotFullOsm = true;
        this.activeCellKey = cellKey;
        this.loadingCellKey = '';

        // Accept BOTH real Overpass OSM ('overpass' — live OR downloaded offline cache!) and 'map-direct'.
        // Only reject synthetic 'procedural' square grids so fake roads never overwrite real map tiles.
        const isLiveOsm = data.source === 'overpass' || data.source === 'map-direct';
        const safeData: StreetWorldData = isLiveOsm
          ? data
          : {
              ...data,
              roads: gotFastRoads ? fastRoadsRef : [],
              railways: [],
              buildings: [],
            };

        this.stageLabel = isLiveOsm
          ? `${isOffline ? 'Cached OSM' : 'Live OSM'} · ${safeData.buildings.length} bldgs`
          : gotFastRoads
            ? 'Live roads active'
            : isOffline
              ? 'Offline map ready'
              : 'Map tiles ready';
        this.applyStreetData(lat, lon, safeData, syncElev, region, playerX, playerZ);

        // Record real elevation source metadata without rendering any murky green mesh over the car
        void sampleLocalElevationGrid(lat, lon, WORLD_DATA_RADIUS_M, 42, forceOffline)
          .then((realElev) => {
            if (this.disposed || myGen !== this.loadGen) return;
            this.elevationSource = realElev.source;
            this.onDataUpdated();
          })
          .catch(() => {
            // ignore elevation failure
          });
      } catch {
        if (this.disposed || myGen !== this.loadGen) return;
        this.loadingCellKey = '';
        this.activeCellKey = cellKey;
        this.stageLabel = gotFastRoads ? 'Live roads active' : 'Map tiles ready';
      }
    })();
  }

  public clearAndReload(lat: number, lon: number, forceOffline: boolean, playerX = 0, playerZ = 0): void {
    this.activeCellKey = '';
    this.loadingCellKey = '';
    this.ensureAreaLoaded(lat, lon, forceOffline, playerX, playerZ);
  }

  private clearGroup(g: THREE.Group): void {
    const seenGeo = new Set<THREE.BufferGeometry>();
    const seenMat = new Set<THREE.Material>();
    const seenTex = new Set<THREE.Texture>();
    while (g.children.length > 0) {
      const child = g.children[0];
      g.remove(child);
      disposeObjectTree(child, seenGeo, seenMat, seenTex);
    }
  }

  private applyRoadsStage(
    roads: StreetRoad[],
    _region: RegionProfile,
    buildings: StreetBuilding[],
    playerX: number,
    playerZ: number,
    railways: { points: [number, number][]; kind: string; name?: string; isBridge: boolean }[] = [],
  ): void {
    this.activeRoads = roads;
    this.clearGroup(this.contentGroup);
    this.clearGroup(this.trafficGroup);
    this.signalVisuals = [];
    this.signalStops = [];
    this.ambientVehicles = [];
    this.trains = [];
    this.boats = [];
    this.waterWaveTextures = [];
    this.crossingGates = [];

    // Strictly flat black asphalt roads + lines + side footpaths + guard rails
    this.buildRoadsOverlay(roads);

    // Railway lines & automatic level crossings
    if (railways.length > 0) {
      this.buildRailwaysAndCrossingsOverlay(railways, roads, buildings);
    }

    // Highway Shield Signboards (SH1, SH85, NH66, MDR, etc.) directly along matching roads
    this.buildHighwayShieldBoards(roads);

    // Real Road Junctions ONLY: Zebra Crossings + Working 3D Traffic Lights
    this.buildJunctionSignals(roads, playerX - this.chunkOffsetX, playerZ - this.chunkOffsetZ);

    // Yellow warning triangles & highway zone signboards (curves, junctions, crossings, bumps)
    this.buildRoadWarningSigns(roads, buildings, railways);

    // Roadside Speed Cameras (for SMS speed notifications — NOT limiters!)
    this.buildSpeedCameras(roads);

    // Roadside Bus Stop Shelters (zero humans!)
    this.buildBusStops(roads);

    // Busy multi-color regional traffic spawned RIGHT NEAR THE PLAYER
    this.buildAmbientRoadTraffic(roads, playerX, playerZ);
  }

  private applyStreetData(
    lat: number,
    lon: number,
    data: StreetWorldData,
    elevation: ElevationField,
    region: RegionProfile,
    playerX: number,
    playerZ: number,
  ): void {
    // CRITICAL: Anchor chunk to the EXACT centerLat/centerLon that data's vertex coordinates were projected around!
    // Otherwise cached chunks (~309m cells) shift all 3D roads & buildings far off the OSM map tile roads.
    this.dataCenterLat = Number.isFinite(data.centerLat) ? data.centerLat : lat;
    this.dataCenterLon = Number.isFinite(data.centerLon) ? data.centerLon : lon;
    this.hasLoadedData = true;
    this.activeData = data;
    this.activeRoads = data.roads;
    this.elevationSource = elevation.source;
    this.zone = classifyCountryZone(this.dataCenterLat, this.dataCenterLon);
    this.recomputeChunkOffset();

    this.clearGroup(this.terrainGroup);
    this.clearGroup(this.contentGroup);
    this.clearGroup(this.foliageGroup);
    this.clearGroup(this.buildingsGroup);
    this.clearGroup(this.trafficGroup);
    this.clearGroup(this.landmarkAnimGroup);
    this.signalVisuals = [];
    this.signalStops = [];
    this.ambientVehicles = [];
    this.windmillRotors = [];
    this.lighthouseBeacons = [];
    this.airportLoops = [];
    this.trains = [];
    this.boats = [];
    this.waterWaveTextures = [];
    this.crossingGates = [];

    // 1. Subtle NASA/Terrarium Elevation Relief outside road corridors (roads remain 100% level!)
    this.buildFlatSafeTerrainRelief(elevation, data.roads);

    // 2. Crisp Continuous Miter-Joined Ribbon Roads + Lines + Side Footpaths + Guard Rails
    this.buildRoadsOverlay(data.roads);

    // 2a. Animated Water Waves & Cruising Boats on real OSM rivers, lakes, backwaters & coastlines
    this.buildWaterWavesAndBoats(data.polygons, data.waterways);

    // 2b. Railway Lines + Ballast + Sleepers + Steel Rails + Animated Trains + Automatic Level Crossings
    this.buildRailwaysAndCrossingsOverlay(data.railways, data.roads, data.buildings);

    // 2c. Highway Shield Signboards (SH1, SH85, NH66, MDR, etc.) right along real roads
    this.buildHighwayShieldBoards(data.roads);

    // 3. Real Road Junctions ONLY: Zebra Crossings + Working 3D Traffic Lights
    this.buildJunctionSignals(data.roads, playerX - this.chunkOffsetX, playerZ - this.chunkOffsetZ);

    // 3a. Yellow warning triangles, curve/junction/school/hospital/rail/speed-bump boards & NH/SH milestones
    this.buildRoadWarningSigns(data.roads, data.buildings, data.railways);

    // 3b. Roadside Speed Cameras (SMS alerts only, NO fines, NO limiter)
    this.buildSpeedCameras(data.roads);

    // 3c. Roadside Bus Stop Shelters (zero people!)
    this.buildBusStops(data.roads);

    // 4. Instant Lush Grass Clumps & Regional Trees/Palms strictly OFF water/rivers/sea tiles
    this.buildTreesAndGrass(
      this.dataCenterLat,
      this.dataCenterLon,
      data.roads,
      data.buildings,
      region,
      data.treePoints,
      data.polygons,
      data.waterways,
    );

    // 5. Locally extracted 3D Buildings built directly from real OSM footprints & landmark types
    this.buildBuildingsOverlay(data.buildings, data.roads, region, playerX - this.chunkOffsetX, playerZ - this.chunkOffsetZ);

    // 6. Copied Map Symbol Signboards & Place Name Boards (police, hospital, fuel, school, etc.)
    this.buildPoiSignboards(data);

    // 7. Airports (control tower, hangar, runway, live plane loop), Lighthouses & Windmills
    this.buildSpecialLandmarks(data);

    // 8. Ambient Global Regional Road Traffic (multi-color, country-locked, right near player!)
    this.buildAmbientRoadTraffic(data.roads, playerX, playerZ);

    this.onDataUpdated();
  }

  /**
   * Deterministic coordinate-locked grass clumps and lush regional trees/palms rendered via InstancedMesh
   * so greenery appears instantaneously on Frame 0 at minimal GPU cost.
   */
  private buildTreesAndGrass(
    lat: number,
    lon: number,
    roads: StreetRoad[],
    buildings: StreetBuilding[],
    region: RegionProfile,
    treePoints: [number, number][] = [],
    polygons: { points: [number, number][]; kind: string }[] = [],
    waterways: StreetWaterway[] = [],
  ): void {
    this.clearGroup(this.foliageGroup);
    const seedBase = Math.abs(Math.floor(lat * 10000) * 73856093 ^ Math.floor(lon * 10000) * 19349663) || 17;
    const rand = (idx: number) => {
      const s = Math.sin(seedBase + idx * 12.9898) * 43758.5453;
      return s - Math.floor(s);
    };

    const waterPolys = polygons.filter((p) => p.kind === 'water' && p.points.length >= 3);
    const greenPolys = polygons.filter(
      (p) => (p.kind === 'forest' || p.kind === 'park' || p.kind === 'grass' || p.kind === 'farmland') && p.points.length >= 3,
    );

    const isInWater = (x: number, z: number): boolean => {
      for (let i = 0; i < waterPolys.length; i++) {
        if (pointInPoly(x, z, waterPolys[i].points)) return true;
      }
      // Keep trees & grass completely out of rivers, canals, streams & coastline edges
      for (let w = 0; w < waterways.length; w++) {
        const ww = waterways[w];
        const minClear = Math.max(7.5, ww.width * 0.85 + 4.5);
        const minClearSq = minClear * minClear;
        for (let j = 1; j < ww.points.length; j++) {
          const [ax, az] = ww.points[j - 1];
          const [bx, bz] = ww.points[j];
          const dx = bx - ax;
          const dz = bz - az;
          const lenSq = dx * dx + dz * dz;
          const t = lenSq > 0.01 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq)) : 0;
          const px = ax + dx * t;
          const pz = az + dz * t;
          const ex = x - px;
          const ez = z - pz;
          if (ex * ex + ez * ez < minClearSq) return true;
        }
      }
      // Check actual rendered OSM map tile pixels for blue sea/ocean/river water
      if (this.externalWaterCheck && this.externalWaterCheck(x + this.chunkOffsetX, z + this.chunkOffsetZ)) {
        return true;
      }
      return false;
    };

    const isInsideAnyBuilding = (x: number, z: number): boolean => {
      for (let i = 0; i < buildings.length; i++) {
        const pts = buildings[i].points;
        if (pts.length < 3) continue;
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (let j = 0; j < pts.length; j++) {
          const [px, pz] = pts[j];
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }
        if (x >= minX - 2.5 && x <= maxX + 2.5 && z >= minZ - 2.5 && z <= maxZ + 2.5) return true;
      }
      return false;
    };

    const isPalmZone =
      this.zone === 'india' || this.zone === 'thailand' || region.treeType === 'coconut-palm' || region.treeType === 'date-palm' || Math.abs(lat) < 23;

    // Collect real OSM trees, green-polygon foliage, roadside & open-area candidates
    const treeMatrices: THREE.Matrix4[] = [];
    const palmMatrices: THREE.Matrix4[] = [];
    const grassMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    const maxTrees = 120;
    const maxGrass = 150;

    // 0a. Exact real OpenStreetMap natural=tree points mapped directly onto the globe tile
    let cursor = 1;
    for (let i = 0; i < treePoints.length && treeMatrices.length + palmMatrices.length < maxTrees; i++) {
      const [tx, tz] = treePoints[i];
      if (Math.hypot(tx, tz) > WORLD_DATA_RADIUS_M * 0.94) continue;
      if (isInWater(tx, tz) || isInsideAnyBuilding(tx, tz)) continue;
      if (roads.length > 0 && minDistToRoads(tx, tz, roads) < 3.6) continue;
      dummy.position.set(tx, 0, tz);
      dummy.rotation.set(0, rand(cursor++) * Math.PI * 2, 0);
      dummy.scale.setScalar(0.85 + rand(cursor++) * 0.6);
      dummy.updateMatrix();
      if (isPalmZone && rand(cursor++) > 0.45 && palmMatrices.length < 48) {
        palmMatrices.push(dummy.matrix.clone());
      } else if (treeMatrices.length < maxTrees) {
        treeMatrices.push(dummy.matrix.clone());
      }
    }

    // 0b. Fill real OSM forest / park / grass / farmland polygons with lush matched foliage
    for (let pIdx = 0; pIdx < greenPolys.length && treeMatrices.length < maxTrees; pIdx++) {
      const poly = greenPolys[pIdx];
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let j = 0; j < poly.points.length; j++) {
        const [px, pz] = poly.points[j];
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      const isDense = poly.kind === 'forest' || poly.kind === 'park';
      const attempts = isDense ? 24 : 14;
      for (let a = 0; a < attempts; a++) {
        const tx = minX + rand(cursor++) * (maxX - minX);
        const tz = minZ + rand(cursor++) * (maxZ - minZ);
        if (Math.hypot(tx, tz) > WORLD_DATA_RADIUS_M * 0.92) continue;
        if (!pointInPoly(tx, tz, poly.points)) continue;
        if (isInWater(tx, tz) || isInsideAnyBuilding(tx, tz)) continue;
        if (roads.length > 0 && minDistToRoads(tx, tz, roads) < 5.0) continue;
        dummy.position.set(tx, 0, tz);
        dummy.rotation.set(0, rand(cursor++) * Math.PI * 2, 0);
        if (poly.kind === 'grass' || poly.kind === 'farmland') {
          if (grassMatrices.length < maxGrass) {
            dummy.scale.setScalar(0.95 + rand(cursor++) * 1.15);
            dummy.updateMatrix();
            grassMatrices.push(dummy.matrix.clone());
          }
        } else {
          dummy.scale.setScalar(0.85 + rand(cursor++) * 0.72);
          dummy.updateMatrix();
          if (isPalmZone && rand(cursor++) > 0.5 && palmMatrices.length < 48) {
            palmMatrices.push(dummy.matrix.clone());
          } else if (treeMatrices.length < maxTrees) {
            treeMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }

    // 1. Place scenic trees & grass neatly along road verges first (so driving immediately looks alive!)
    for (let rIdx = 0; rIdx < roads.length; rIdx++) {
      const r = roads[rIdx];
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      for (let i = 1; i < r.points.length; i++) {
        const [x0, z0] = r.points[i - 1];
        const [x1, z1] = r.points[i];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        if (len < 10) continue;
        const nx = -dz / len;
        const nz = dx / len;
        const verge = Math.max(4.5, r.width * 0.62) + 3.2;

        for (let d = 6; d < len - 4; d += 22) {
          const t = d / len;
          const side = rand(cursor++) > 0.5 ? 1 : -1;
          const tx = x0 + dx * t + nx * side * (verge + rand(cursor++) * 5.0);
          const tz = z0 + dz * t + nz * side * (verge + rand(cursor++) * 5.0);
          if (Math.hypot(tx, tz) > WORLD_DATA_RADIUS_M * 0.92) continue;
          if (isInWater(tx, tz) || isInsideAnyBuilding(tx, tz)) continue;
          if (minDistToRoads(tx, tz, roads) < verge - 0.8) continue;

          const scale = 0.8 + rand(cursor++) * 0.65;
          dummy.position.set(tx, 0, tz);
          dummy.rotation.set(0, rand(cursor++) * Math.PI * 2, 0);
          dummy.scale.setScalar(scale);
          dummy.updateMatrix();
          if (isPalmZone && rand(cursor++) > 0.48 && palmMatrices.length < 42) {
            palmMatrices.push(dummy.matrix.clone());
          } else if (treeMatrices.length < maxTrees) {
            treeMatrices.push(dummy.matrix.clone());
          }
        }

        for (let d = 3; d < len - 2 && grassMatrices.length < maxGrass; d += 12) {
          const t = d / len;
          const side = rand(cursor++) > 0.5 ? 1 : -1;
          const gx = x0 + dx * t + nx * side * (verge - 1.2 + rand(cursor++) * 6.5);
          const gz = z0 + dz * t + nz * side * (verge - 1.2 + rand(cursor++) * 6.5);
          if (Math.hypot(gx, gz) > WORLD_DATA_RADIUS_M * 0.92) continue;
          if (isInWater(gx, gz) || isInsideAnyBuilding(gx, gz)) continue;
          if (minDistToRoads(gx, gz, roads) < verge - 2.2) continue;
          dummy.position.set(gx, 0, gz);
          dummy.rotation.set(0, rand(cursor++) * Math.PI * 2, 0);
          dummy.scale.setScalar(0.85 + rand(cursor++) * 0.95);
          dummy.updateMatrix();
          grassMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // 2. Scatter extra greenery across open blocks around the center
    for (let k = 0; k < 220 && treeMatrices.length + palmMatrices.length < maxTrees + 30; k++) {
      const ang = rand(cursor++) * Math.PI * 2;
      const rad = 18 + Math.sqrt(rand(cursor++)) * 340;
      const tx = Math.cos(ang) * rad;
      const tz = Math.sin(ang) * rad;
      if (isInWater(tx, tz) || isInsideAnyBuilding(tx, tz)) continue;
      if (minDistToRoads(tx, tz, roads) < 8.0) continue;
      const scale = 0.78 + rand(cursor++) * 0.78;
      dummy.position.set(tx, 0, tz);
      dummy.rotation.set(0, rand(cursor++) * Math.PI * 2, 0);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      if (isPalmZone && rand(cursor++) > 0.5 && palmMatrices.length < 42) {
        palmMatrices.push(dummy.matrix.clone());
      } else if (treeMatrices.length < maxTrees) {
        treeMatrices.push(dummy.matrix.clone());
      }
    }

    for (let k = 0; k < 180 && grassMatrices.length < maxGrass; k++) {
      const ang = rand(cursor++) * Math.PI * 2;
      const rad = 10 + Math.sqrt(rand(cursor++)) * 280;
      const gx = Math.cos(ang) * rad;
      const gz = Math.sin(ang) * rad;
      if (isInWater(gx, gz) || isInsideAnyBuilding(gx, gz)) continue;
      if (minDistToRoads(gx, gz, roads) < 5.5) continue;
      dummy.position.set(gx, 0, gz);
      dummy.rotation.set(0, rand(cursor++) * Math.PI * 2, 0);
      dummy.scale.setScalar(0.8 + rand(cursor++) * 1.1);
      dummy.updateMatrix();
      grassMatrices.push(dummy.matrix.clone());
    }

    // Lush multi-tiered broadleaf trees (tapered trunk + 3 layered organic foliage crowns)
    if (treeMatrices.length > 0) {
      const trunkGeom = new THREE.CylinderGeometry(0.18, 0.38, 3.8, 7);
      trunkGeom.translate(0, 1.9, 0);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b3b24, roughness: 0.92 });
      const trunkInst = new THREE.InstancedMesh(trunkGeom, trunkMat, treeMatrices.length);
      trunkInst.castShadow = false;
      trunkInst.receiveShadow = true;

      const baseHex = region.parkColor || region.grassColor || '#2f7a3e';
      const crownLowMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(baseHex).multiplyScalar(0.84),
        roughness: 0.88,
      });
      const crownMidMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(baseHex),
        roughness: 0.84,
      });
      const crownTopMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(baseHex).offsetHSL(0.02, 0.08, 0.1),
        roughness: 0.82,
      });

      const lowGeo = new THREE.IcosahedronGeometry(2.15, 1);
      lowGeo.scale(1.15, 0.72, 1.15);
      lowGeo.translate(0, 4.1, 0);

      const midGeo = new THREE.IcosahedronGeometry(1.75, 1);
      midGeo.scale(1.08, 0.78, 1.05);
      midGeo.translate(0.65, 5.1, 0.35);

      const topGeo = new THREE.IcosahedronGeometry(1.45, 1);
      topGeo.scale(1.0, 0.85, 1.0);
      topGeo.translate(-0.55, 5.65, -0.4);

      const lowInst = new THREE.InstancedMesh(lowGeo, crownLowMat, treeMatrices.length);
      const midInst = new THREE.InstancedMesh(midGeo, crownMidMat, treeMatrices.length);
      const topInst = new THREE.InstancedMesh(topGeo, crownTopMat, treeMatrices.length);
      lowInst.castShadow = false;
      lowInst.receiveShadow = true;
      midInst.castShadow = false;
      topInst.castShadow = false;

      for (let i = 0; i < treeMatrices.length; i++) {
        trunkInst.setMatrixAt(i, treeMatrices[i]);
        lowInst.setMatrixAt(i, treeMatrices[i]);
        midInst.setMatrixAt(i, treeMatrices[i]);
        topInst.setMatrixAt(i, treeMatrices[i]);
      }
      trunkInst.instanceMatrix.needsUpdate = true;
      lowInst.instanceMatrix.needsUpdate = true;
      midInst.instanceMatrix.needsUpdate = true;
      topInst.instanceMatrix.needsUpdate = true;
      this.foliageGroup.add(trunkInst, lowInst, midInst, topInst);
    }

    // Authentic Kerala coconut palms (slightly leaning tapered trunk + 7 drooping arched frond blades + coconut cluster)
    if (palmMatrices.length > 0) {
      const pTrunkGeom = new THREE.CylinderGeometry(0.14, 0.32, 8.6, 7);
      pTrunkGeom.translate(0, 4.3, 0);
      pTrunkGeom.rotateZ(0.055);
      const pTrunkMat = new THREE.MeshStandardMaterial({ color: 0x725238, roughness: 0.92 });
      const pTrunkInst = new THREE.InstancedMesh(pTrunkGeom, pTrunkMat, palmMatrices.length);

      const nutGeom = new THREE.SphereGeometry(0.32, 6, 5);
      nutGeom.translate(-0.46, 8.2, 0);
      const nutMat = new THREE.MeshStandardMaterial({ color: 0x4d7c0f, roughness: 0.72 });
      const nutInst = new THREE.InstancedMesh(nutGeom, nutMat, palmMatrices.length);

      const frondMat = new THREE.MeshStandardMaterial({
        color: 0x2d8a3b,
        roughness: 0.76,
        side: THREE.DoubleSide,
      });
      const frondLeafGeo = new THREE.PlaneGeometry(0.95, 3.6, 1, 3);
      // Arch frond outward and droop tip downward naturally
      const fPos = frondLeafGeo.attributes.position as THREE.BufferAttribute;
      for (let vi = 0; vi < fPos.count; vi++) {
        const yVal = fPos.getY(vi); // -1.8 .. +1.8
        const u = (yVal + 1.8) / 3.6; // 0 at base .. 1 at tip
        const widthTaper = Math.sin(u * Math.PI);
        fPos.setX(vi, fPos.getX(vi) * (0.28 + widthTaper * 0.92));
        fPos.setZ(vi, u * 3.4);
        fPos.setY(vi, Math.sin(u * Math.PI * 0.78) * 0.85 - u * u * 1.45);
      }
      frondLeafGeo.computeVertexNormals();

      const frondCount = 7;
      const totalFronds = palmMatrices.length * frondCount;
      const frondInst = new THREE.InstancedMesh(frondLeafGeo, frondMat, totalFronds);
      frondInst.castShadow = false;

      const tmpMat = new THREE.Matrix4();
      const crownOffset = new THREE.Matrix4().makeTranslation(-0.46, 8.55, 0);
      const rotMat = new THREE.Matrix4();
      const pitchMat = new THREE.Matrix4();
      let fCursor = 0;

      for (let i = 0; i < palmMatrices.length; i++) {
        pTrunkInst.setMatrixAt(i, palmMatrices[i]);
        nutInst.setMatrixAt(i, palmMatrices[i]);
        for (let k = 0; k < frondCount; k++) {
          const ang = (k / frondCount) * Math.PI * 2 + (i % 3) * 0.25;
          const droop = (k % 2 === 0 ? -0.14 : 0.1);
          rotMat.makeRotationY(ang);
          pitchMat.makeRotationX(droop);
          tmpMat.copy(palmMatrices[i]).multiply(crownOffset).multiply(rotMat).multiply(pitchMat);
          frondInst.setMatrixAt(fCursor++, tmpMat);
        }
      }
      pTrunkInst.instanceMatrix.needsUpdate = true;
      nutInst.instanceMatrix.needsUpdate = true;
      frondInst.instanceMatrix.needsUpdate = true;
      this.foliageGroup.add(pTrunkInst, nutInst, frondInst);
    }

    // Lush crossed 3-blade grass tufts (vibrant layered meadow green)
    if (grassMatrices.length > 0) {
      const bladeGeo = new THREE.PlaneGeometry(0.95, 0.75, 1, 2);
      const bp = bladeGeo.attributes.position as THREE.BufferAttribute;
      for (let vi = 0; vi < bp.count; vi++) {
        const y = bp.getY(vi);
        if (y > 0.2) bp.setX(vi, bp.getX(vi) * 0.35);
      }
      bladeGeo.translate(0, 0.35, 0);
      bladeGeo.computeVertexNormals();
      const gMat = new THREE.MeshStandardMaterial({
        color: 0x3f9f44,
        roughness: 0.88,
        side: THREE.DoubleSide,
      });
      const gInst = new THREE.InstancedMesh(bladeGeo, gMat, grassMatrices.length * 3);
      const rA = new THREE.Matrix4().makeRotationY(0);
      const rB = new THREE.Matrix4().makeRotationY(Math.PI / 3);
      const rC = new THREE.Matrix4().makeRotationY((Math.PI * 2) / 3);
      const gTmp = new THREE.Matrix4();
      let gIdx = 0;
      for (let i = 0; i < grassMatrices.length; i++) {
        gInst.setMatrixAt(gIdx++, gTmp.copy(grassMatrices[i]).multiply(rA));
        gInst.setMatrixAt(gIdx++, gTmp.copy(grassMatrices[i]).multiply(rB));
        gInst.setMatrixAt(gIdx++, gTmp.copy(grassMatrices[i]).multiply(rC));
      }
      gInst.instanceMatrix.needsUpdate = true;
      this.foliageGroup.add(gInst);
    }
  }

  /**
   * Builds real 3D buildings locally from each OSM polygon footprint, identifying
   * mosques (dome + minaret), churches (steeple + cross), temples (stepped spire),
   * hospitals (red cross), schools, shops/commercial blocks, and houses with matched roofs.
   */
  private buildBuildingsOverlay(
    buildings: StreetBuilding[],
    roads: StreetRoad[],
    region: RegionProfile,
    focusX = 0,
    focusZ = 0,
  ): void {
    this.clearGroup(this.buildingsGroup);
    if (buildings.length === 0) return;

    const wallPalette = region.wallPalette.length > 0
      ? region.wallPalette
      : ['#efe7d8', '#e5e7eb', '#f3e5d8', '#e0ecff', '#fef0c7', '#dce2ea'];
    const roofPalette = region.roofPalette.length > 0
      ? region.roofPalette
      : ['#9a3412', '#991b1b', '#475569', '#334155', '#7c2d12'];

    const createWallTexture = (): THREE.CanvasTexture => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 64, 64);
        ctx.fillStyle = 'rgba(0,0,0,0.08)';
        ctx.fillRect(0, 0, 64, 4);
        ctx.fillRect(0, 32, 64, 3);
        ctx.fillStyle = 'rgba(30,41,59,0.56)';
        for (const wy of [10, 42]) {
          for (const wx of [8, 26, 44]) ctx.fillRect(wx, wy, 12, 14);
        }
        ctx.fillStyle = 'rgba(186,230,253,0.48)';
        for (const wy of [12, 44]) {
          for (const wx of [10, 28, 46]) ctx.fillRect(wx, wy, 8, 5);
        }
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(0.14, 0.14);
      return t;
    };

    // Redesigned realistic Kerala rolling corrugated steel shutters for ground-floor shops
    const createShutterTexture = (): THREE.CanvasTexture => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 128;
      const ctx = c.getContext('2d');
      if (ctx) {
        // Warm plastered masonry facade background & concrete plinth
        ctx.fillStyle = '#e6dfd3';
        ctx.fillRect(0, 0, 256, 128);
        ctx.fillStyle = '#9ca3af';
        ctx.fillRect(0, 118, 256, 10);

        // Awning / fascia header band with thin gold & navy trim + awning cast shadow
        ctx.fillStyle = '#0f2f57';
        ctx.fillRect(0, 0, 256, 22);
        ctx.fillStyle = '#eab308';
        ctx.fillRect(0, 19, 256, 3);
        ctx.fillStyle = 'rgba(15,23,42,0.28)';
        ctx.fillRect(0, 22, 256, 5);

        // Two wide crisp shutter bays separated by clean architectural pilasters
        const bays = [
          { x: 14, w: 102, halfOpen: false },
          { x: 140, w: 102, halfOpen: true },
        ];
        for (const bay of bays) {
          // Pilaster highlight border
          ctx.fillStyle = '#f3eee6';
          ctx.fillRect(bay.x - 4, 27, bay.w + 8, 91);

          // Upper roller drum hood housing box
          ctx.fillStyle = '#334155';
          ctx.fillRect(bay.x - 2, 27, bay.w + 4, 11);
          ctx.fillStyle = '#475569';
          ctx.fillRect(bay.x, 29, bay.w, 4);

          // Dark anodized vertical side guide tracks
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(bay.x, 38, 4, 80);
          ctx.fillRect(bay.x + bay.w - 4, 38, 4, 80);

          const slatTop = 38;
          const slatBottom = bay.halfOpen ? 82 : 114;

          if (bay.halfOpen) {
            // Subtle shaded shop interior counter hint inside partially raised shutter bay
            ctx.fillStyle = '#17202e';
            ctx.fillRect(bay.x + 4, slatBottom, bay.w - 8, 118 - slatBottom);
            ctx.fillStyle = '#3b4a5e';
            ctx.fillRect(bay.x + 12, 98, bay.w - 24, 20);
            ctx.fillStyle = 'rgba(253,224,71,0.22)';
            ctx.fillRect(bay.x + 18, 86, bay.w - 36, 7);
          }

          // Metallic vertical sheen gradient across rolling steel slats
          const metalGrad = ctx.createLinearGradient(bay.x, 0, bay.x + bay.w, 0);
          metalGrad.addColorStop(0, '#7c8ba1');
          metalGrad.addColorStop(0.32, '#cbd5e1');
          metalGrad.addColorStop(0.55, '#94a3b8');
          metalGrad.addColorStop(0.82, '#dbe4ee');
          metalGrad.addColorStop(1, '#64748b');
          ctx.fillStyle = metalGrad;
          ctx.fillRect(bay.x + 4, slatTop, bay.w - 8, slatBottom - slatTop);

          // Horizontal corrugated rib grooves & specular ridge highlights
          for (let ry = slatTop + 3; ry < slatBottom - 2; ry += 5) {
            ctx.fillStyle = 'rgba(15,23,42,0.34)';
            ctx.fillRect(bay.x + 4, ry, bay.w - 8, 1.5);
            ctx.fillStyle = 'rgba(255,255,255,0.42)';
            ctx.fillRect(bay.x + 4, ry + 1.6, bay.w - 8, 1.0);
          }

          // Heavy bottom T-bar, central brass lock plate & twin pull handles
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(bay.x + 3, slatBottom - 5, bay.w - 6, 5);
          ctx.fillStyle = '#ca8a04';
          ctx.fillRect(bay.x + bay.w * 0.5 - 6, slatBottom - 10, 12, 7);
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(bay.x + 18, slatBottom - 7, 10, 2.5);
          ctx.fillRect(bay.x + bay.w - 28, slatBottom - 7, 10, 2.5);
        }
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
      t.repeat.set(0.11, 1);
      return t;
    };

    // Dark reflective black glass curtain wall for 3-4+ story commercial buildings
    const createBlackGlassTexture = (): THREE.CanvasTexture => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#090f1a';
        ctx.fillRect(0, 0, 64, 64);
        // Subtle sky reflection gradient
        const grad = ctx.createLinearGradient(0, 0, 64, 64);
        grad.addColorStop(0, 'rgba(56,189,248,0.22)');
        grad.addColorStop(0.5, 'rgba(15,23,42,0.12)');
        grad.addColorStop(1, 'rgba(148,163,184,0.25)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 64, 64);
        // Aluminum horizontal & vertical mullions
        ctx.fillStyle = '#334155';
        ctx.fillRect(0, 30, 64, 3);
        ctx.fillRect(0, 61, 64, 3);
        ctx.fillRect(20, 0, 2, 64);
        ctx.fillRect(42, 0, 2, 64);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(0.18, 0.16);
      return t;
    };

    const nameBoardTexCache = new Map<string, THREE.CanvasTexture>();
    const createNameBoardTex = (label: string, bgHex: string, borderHex: string): THREE.CanvasTexture => {
      const cacheKey = `${bgHex}|${borderHex}|${label}`;
      const existing = nameBoardTexCache.get(cacheKey);
      if (existing) return existing;
      const c = document.createElement('canvas');
      c.width = 384;
      c.height = 112;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = bgHex;
        ctx.fillRect(0, 0, 384, 112);
        ctx.strokeStyle = borderHex;
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, 376, 104);
        drawFullNameOnBoard(ctx, label, 192, 56, 344, 82, '#ffffff', {
          align: 'center',
          startSize: 32,
          minSize: 13,
          maxLines: 3,
          weight: '800',
        });
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 2;
      nameBoardTexCache.set(cacheKey, t);
      return t;
    };

    const wallTex = createWallTexture();
    const shutterTex = createShutterTexture();
    const blackGlassTex = createBlackGlassTexture();

    const bodyMats = wallPalette.map(
      (hex) =>
        new THREE.MeshStandardMaterial({
          color: hex,
          map: wallTex,
          roughness: 0.78,
          metalness: 0.05,
        }),
    );
    const roofMats = roofPalette.map(
      (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.72, metalness: 0.08 }),
    );
    const shutterMat = new THREE.MeshStandardMaterial({ map: shutterTex, roughness: 0.56, metalness: 0.35 });
    const blackGlassMat = new THREE.MeshStandardMaterial({
      map: blackGlassTex,
      roughness: 0.12,
      metalness: 0.82,
    });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65, metalness: 0.04 });
    const mosqueGreenMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.42, metalness: 0.18 });
    const templeGoldMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.48, metalness: 0.25 });
    const crossRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45, metalness: 0.08 });
    const policeBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.48, metalness: 0.12 });
    const policeKhakiMat = new THREE.MeshStandardMaterial({ color: 0xd6c7a1, map: wallTex, roughness: 0.76 });
    const rationYellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.58 });
    const slateMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.12 });
    const schoolMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, map: wallTex, roughness: 0.76, metalness: 0.04 });
    const wallBorderMat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.88 });
    const gateIronMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.75 });
    const verandahRailMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.65 });

    // Match rendered asphalt + sidewalk widths strictly so NO building ever touches a road!
    const roadClearHalfWidth = (r: StreetRoad): number => {
      if (r.tier === 'footpath') return Math.max(1.35, Math.min(2.3, r.width * 0.68)) + 0.9;
      if (r.tier === 'highway') return Math.max(4.4, Math.min(7.2, r.width * 0.62)) + 1.85 + 1.35;
      if (r.tier === 'secondary') return Math.max(3.5, Math.min(5.6, r.width * 0.58)) + 1.55 + 1.25;
      return Math.max(2.6, Math.min(4.2, r.width * 0.54)) + 0.95 + 1.1;
    };

    const segToSegDist = (
      ax: number, az: number, bx: number, bz: number,
      cx: number, cz: number, dx: number, dz: number,
    ): { dist: number; nx: number; nz: number } => {
      const rdx = dx - cx;
      const rdz = dz - cz;
      const rLenSq = rdx * rdx + rdz * rdz || 1;
      const rLen = Math.sqrt(rLenSq);
      const nx = -rdz / rLen;
      const nz = rdx / rLen;

      // Exact orientation check for segment intersection
      const orient = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) =>
        (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
      const o1 = orient(ax, az, bx, bz, cx, cz);
      const o2 = orient(ax, az, bx, bz, dx, dz);
      const o3 = orient(cx, cz, dx, dz, ax, az);
      const o4 = orient(cx, cz, dx, dz, bx, bz);
      if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
        return { dist: 0, nx, nz };
      }

      const ptDistSq = (px: number, pz: number, sx0: number, sz0: number, sx1: number, sz1: number) => {
        const vx = sx1 - sx0;
        const vz = sz1 - sz0;
        const ls = vx * vx + vz * vz || 1;
        const t = Math.max(0, Math.min(1, ((px - sx0) * vx + (pz - sz0) * vz) / ls));
        const dxp = px - (sx0 + t * vx);
        const dzp = pz - (sz0 + t * vz);
        return dxp * dxp + dzp * dzp;
      };
      const d2 = Math.min(
        ptDistSq(ax, az, cx, cz, dx, dz),
        ptDistSq(bx, bz, cx, cz, dx, dz),
        ptDistSq(cx, cz, ax, az, bx, bz),
        ptDistSq(dx, dz, ax, az, bx, bz),
      );
      return { dist: Math.sqrt(d2), nx, nz };
    };

    const minRoadMargin = (pts: [number, number][]): number => {
      if (roads.length === 0) return Infinity;
      let minM = Infinity;
      for (let rIdx = 0; rIdx < roads.length; rIdx++) {
        const r = roads[rIdx];
        if (r.points.length < 2) continue;
        const req = roadClearHalfWidth(r);
        for (let i = 1; i < r.points.length; i++) {
          const [x0, z0] = r.points[i - 1];
          const [x1, z1] = r.points[i];
          const sMinX = Math.min(x0, x1) - req - 4;
          const sMaxX = Math.max(x0, x1) + req + 4;
          const sMinZ = Math.min(z0, z1) - req - 4;
          const sMaxZ = Math.max(z0, z1) + req + 4;
          for (let j = 0; j < pts.length; j++) {
            const [ax, az] = pts[j];
            const [bx, bz] = pts[(j + 1) % pts.length];
            if (Math.max(ax, bx) < sMinX || Math.min(ax, bx) > sMaxX || Math.max(az, bz) < sMinZ || Math.min(az, bz) > sMaxZ) {
              continue;
            }
            const hit = segToSegDist(ax, az, bx, bz, x0, z0, x1, z1);
            const m = hit.dist - req;
            if (m < minM) minM = m;
          }
        }
      }
      return minM;
    };

    // Shift misplaced buildings cleanly off roads instead of deleting them!
    const nudgePolygonClearOfRoads = (rawPts: [number, number][]): [number, number][] | null => {
      if (roads.length === 0) return rawPts;
      let pts = rawPts;
      for (let pass = 0; pass < 4; pass++) {
        let worstDef = 0;
        let worstInfo: { x0: number; z0: number; x1: number; z1: number; req: number; nx: number; nz: number } | null = null;
        let cx = 0;
        let cz = 0;
        for (const [px, pz] of pts) {
          cx += px;
          cz += pz;
        }
        cx /= pts.length;
        cz /= pts.length;

        for (let rIdx = 0; rIdx < roads.length; rIdx++) {
          const r = roads[rIdx];
          if (r.points.length < 2) continue;
          const req = roadClearHalfWidth(r);
          for (let i = 1; i < r.points.length; i++) {
            const [x0, z0] = r.points[i - 1];
            const [x1, z1] = r.points[i];
            const sMinX = Math.min(x0, x1) - req - 2;
            const sMaxX = Math.max(x0, x1) + req + 2;
            const sMinZ = Math.min(z0, z1) - req - 2;
            const sMaxZ = Math.max(z0, z1) + req + 2;
            for (let j = 0; j < pts.length; j++) {
              const [ax, az] = pts[j];
              const [bx, bz] = pts[(j + 1) % pts.length];
              if (Math.max(ax, bx) < sMinX || Math.min(ax, bx) > sMaxX || Math.max(az, bz) < sMinZ || Math.min(az, bz) > sMaxZ) {
                continue;
              }
              const hit = segToSegDist(ax, az, bx, bz, x0, z0, x1, z1);
              const def = req - hit.dist;
              if (def > worstDef) {
                worstDef = def;
                worstInfo = { x0, z0, x1, z1, req, nx: hit.nx, nz: hit.nz };
              }
            }
          }
        }

        if (worstDef <= 0.05 || !worstInfo) return pts;

        const rdx = worstInfo.x1 - worstInfo.x0;
        const rdz = worstInfo.z1 - worstInfo.z0;
        const rLenSq = rdx * rdx + rdz * rdz || 1;
        const tc = Math.max(0, Math.min(1, ((cx - worstInfo.x0) * rdx + (cz - worstInfo.z0) * rdz) / rLenSq));
        const pxC = worstInfo.x0 + tc * rdx;
        const pzC = worstInfo.z0 + tc * rdz;
        const sign = (cx - pxC) * worstInfo.nx + (cz - pzC) * worstInfo.nz >= 0 ? 1 : -1;

        const shiftAlong = (ax: number, az: number): [number, number][] => {
          let minSigned = Infinity;
          for (const [vx, vz] of pts) {
            const tv = Math.max(0, Math.min(1, ((vx - worstInfo!.x0) * rdx + (vz - worstInfo!.z0) * rdz) / rLenSq));
            const s = (vx - (worstInfo!.x0 + tv * rdx)) * ax + (vz - (worstInfo!.z0 + tv * rdz)) * az;
            if (s < minSigned) minSigned = s;
          }
          const push = Math.min(28, Math.max(worstDef + 1.0, worstInfo!.req + 0.9 - minSigned));
          return pts.map(([vx, vz]): [number, number] => [vx + ax * push, vz + az * push]);
        };

        const candA = shiftAlong(worstInfo.nx * sign, worstInfo.nz * sign);
        const candB = shiftAlong(-worstInfo.nx * sign, -worstInfo.nz * sign);
        let best = candA;
        let bestM = minRoadMargin(candA);
        const mB = minRoadMargin(candB);
        if (mB > bestM + 0.35) {
          best = candB;
          bestM = mB;
        }
        if (bestM < -0.25) {
          const step = Math.min(22, worstDef + 6.5);
          for (let a = 0; a < 8; a++) {
            const ang = (a * Math.PI) / 4;
            const cand = pts.map(([vx, vz]): [number, number] => [vx + Math.cos(ang) * step, vz + Math.sin(ang) * step]);
            const m = minRoadMargin(cand);
            if (m > bestM) {
              bestM = m;
              best = cand;
            }
          }
        }
        pts = best;
      }
      return minRoadMargin(pts) >= -0.4 ? pts : null;
    };

    // Sort closest to player first so immediate neighborhood buildings ALWAYS build first
    const ranked = buildings
      .map((b) => {
        let cx = 0;
        let cz = 0;
        for (let j = 0; j < b.points.length; j++) {
          cx += b.points[j][0];
          cz += b.points[j][1];
        }
        cx /= Math.max(1, b.points.length);
        cz /= Math.max(1, b.points.length);
        return { b, cx, cz, distSq: (cx - focusX) * (cx - focusX) + (cz - focusZ) * (cz - focusZ) };
      })
      .sort((a, b) => a.distSq - b.distSq);

    const cap = Math.min(180, ranked.length);
    let builtCount = 0;
    const isPitchedZone = region.residentialRoof !== 'flat';

    // Shared unit geometries + InstancedMesh batches for compound walls, accent caps, gate pillars & iron gates
    // (only 4 GPU draw calls total for ALL buildings, keeping iOS Safari silky smooth!)
    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const sharedBoardPlaneGeo = new THREE.PlaneGeometry(1, 1);
    const nameBoardMatCache = new Map<string, THREE.MeshStandardMaterial>();
    const compoundWallMatrices: THREE.Matrix4[] = [];
    const compoundWhiteWallMatrices: THREE.Matrix4[] = [];
    const compoundGreenTrimMatrices: THREE.Matrix4[] = [];
    const compoundGateMatrices: THREE.Matrix4[] = [];
    const bDummy = new THREE.Object3D();

    for (let i = 0; i < cap; i++) {
      const { b } = ranked[i];
      if (b.points.length < 3) continue;

      // Shift any OSM-misplaced building cleanly off rendered asphalt & sidewalks!
      const clearedPts = nudgePolygonClearOfRoads(b.points);
      if (!clearedPts) continue;

      let cx = 0;
      let cz = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let j = 0; j < clearedPts.length; j++) {
        const [px, pz] = clearedPts[j];
        cx += px;
        cz += pz;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      cx /= clearedPts.length;
      cz /= clearedPts.length;

      const rawW = maxX - minX;
      const rawD = maxZ - minZ;
      if (rawW < 1.8 || rawD < 1.8) continue;

      const sym = b.symbolKind;
      const kind = b.kind;
      const lowerName = `${b.name || ''} ${b.osmTypeLabel || ''} ${b.subKind || ''}`.toLowerCase();

      const isMosque = kind === 'mosque' || sym === 'mosque';
      const isChurch = kind === 'church' || sym === 'church';
      const isTemple = kind === 'temple' || sym === 'temple';
      const isHospital = kind === 'hospital' || sym === 'hospital';
      const isSchool = kind === 'school' || sym === 'school';
      const isPolice = sym === 'police' || b.subKind === 'police' || /police|പോലീസ്/i.test(lowerName);
      const isRation = b.subKind === 'ration' || /ration|fair price|maveli|supplyco|റേഷൻ/i.test(lowerName);
      const isFuel = sym === 'fuel';
      const isShop =
        sym === 'shop' ||
        sym === 'cafe' ||
        sym === 'office' ||
        sym === 'bank' ||
        sym === 'apartments' ||
        kind === 'commercial' ||
        isRation;
      const levels = Math.max(1, b.levels || Math.round((b.height || 6.2) / 3.4));
      const isTallGlass = isShop && levels >= 3 && !isFuel && !isRation;
      const isTwoStoryVerandah = isShop && levels === 2 && !isFuel && !isRation;

      const h = Math.max(
        isFuel ? 4.4 : isShop ? 4.2 : 3.8,
        Math.min(isTallGlass ? 42 : 24, b.height || (isMosque || isChurch || isTemple ? 9.5 : levels * 3.5)),
      );

      const cleaned: [number, number][] = [];
      for (let j = 0; j < clearedPts.length; j++) {
        const pt = clearedPts[j];
        const prev = cleaned[cleaned.length - 1];
        if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.35) cleaned.push(pt);
      }
      if (cleaned.length > 2) {
        const first = cleaned[0];
        const last = cleaned[cleaned.length - 1];
        if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.35) cleaned.pop();
      }
      if (cleaned.length < 3 || cleaned.length > 48) continue;

      const shape = new THREE.Shape();
      shape.moveTo(cleaned[0][0], -cleaned[0][1]);
      for (let j = 1; j < cleaned.length; j++) shape.lineTo(cleaned[j][0], -cleaned[j][1]);
      shape.closePath();

      let wallMat = bodyMats[(b.colorIndex ?? i) % bodyMats.length];
      let roofMat = roofMats[(b.colorIndex ?? i) % roofMats.length];
      if (isMosque || isChurch || isHospital) wallMat = whiteMat;
      else if (isPolice) wallMat = policeKhakiMat;
      else if (isRation) wallMat = rationYellowMat;
      else if (isTemple || isSchool) wallMat = schoolMat;

      if (isMosque) roofMat = mosqueGreenMat;
      else if (isTemple) roofMat = templeGoldMat;
      else if (isPolice) roofMat = policeBlueMat;
      else if (isRation) roofMat = crossRedMat;
      else if (isHospital) roofMat = slateMat;
      else if (isFuel) roofMat = crossRedMat;

      try {
        if (isShop && !isFuel && (isTwoStoryVerandah || isTallGlass)) {
          // Ground floor: authentic Kerala rolling steel shutters + signboard fascia
          const groundH = Math.min(3.8, h * 0.48);
          const gfGeo = new THREE.ExtrudeGeometry(shape, { depth: groundH, bevelEnabled: false, curveSegments: 1 });
          gfGeo.rotateX(-Math.PI / 2);
          const gfMesh = new THREE.Mesh(gfGeo, isRation ? rationYellowMat : shutterMat);
          gfMesh.castShadow = builtCount < 55;
          gfMesh.receiveShadow = true;
          this.buildingsGroup.add(gfMesh);

          // Upper floors: 3-4+ story black glass curtain wall OR 2-story verandah + terrace
          const upperH = Math.max(2.6, h - groundH);
          const ufGeo = new THREE.ExtrudeGeometry(shape, { depth: upperH, bevelEnabled: false, curveSegments: 1 });
          ufGeo.rotateX(-Math.PI / 2);
          const ufMesh = new THREE.Mesh(ufGeo, isTallGlass ? blackGlassMat : wallMat);
          ufMesh.position.y = groundH;
          ufMesh.castShadow = builtCount < 55;
          ufMesh.receiveShadow = true;
          this.buildingsGroup.add(ufMesh);

          // Balcony / verandah parapet railing ledge on 2-story shops (shared unit box!)
          if (isTwoStoryVerandah) {
            const ledge = new THREE.Mesh(unitBoxGeo, whiteMat);
            ledge.scale.set(rawW + 0.9, 0.22, rawD + 0.9);
            ledge.position.set(cx, groundH + 0.08, cz);
            this.buildingsGroup.add(ledge);

            const rail = new THREE.Mesh(unitBoxGeo, verandahRailMat);
            rail.scale.set(rawW + 0.85, 0.14, rawD + 0.85);
            rail.position.set(cx, groundH + 1.05, cz);
            this.buildingsGroup.add(rail);
          }

          // Clean terrace roof parapet rim (shared unit box!)
          const parapet = new THREE.Mesh(unitBoxGeo, roofMat);
          parapet.scale.set(rawW + 0.3, 0.55, rawD + 0.3);
          parapet.position.set(cx, h + 0.25, cz);
          this.buildingsGroup.add(parapet);
        } else {
          const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
            depth: isFuel ? 0.9 : h,
            bevelEnabled: false,
            curveSegments: 1,
          });
          extrudeGeo.rotateX(-Math.PI / 2);
          const wallMesh = new THREE.Mesh(extrudeGeo, isRation ? rationYellowMat : isShop && !isFuel ? shutterMat : wallMat);
          if (isFuel) wallMesh.position.y = h - 0.9;
          wallMesh.castShadow = builtCount < 55;
          wallMesh.receiveShadow = true;
          this.buildingsGroup.add(wallMesh);
        }

        const roofGeo = new THREE.ShapeGeometry(shape);
        roofGeo.rotateX(-Math.PI / 2);
        const roofMesh = new THREE.Mesh(roofGeo, roofMat);
        roofMesh.position.y = h + 0.08;
        roofMesh.receiveShadow = true;
        this.buildingsGroup.add(roofMesh);

        // Pitched pyramidal cap for smaller residential houses in tiled regions
        const span = Math.min(rawW, rawD);
        if (
          !isMosque &&
          !isChurch &&
          !isTemple &&
          !isHospital &&
          !isFuel &&
          !isShop &&
          !isTallGlass &&
          (isPitchedZone || kind === 'house') &&
          cleaned.length <= 8 &&
          span >= 4.0 &&
          span <= 18
        ) {
          const ridgeH = Math.min(2.6, Math.max(1.1, span * 0.22));
          const hipGeo = new THREE.ConeGeometry(Math.hypot(rawW, rawD) * 0.38, ridgeH, 4);
          hipGeo.rotateY(Math.PI / 4);
          const hipMesh = new THREE.Mesh(hipGeo, roofMat);
          hipMesh.position.set(cx, h + ridgeH * 0.5, cz);
          hipMesh.scale.set(
            rawW / Math.max(1, rawD) > 1.25 ? 1.15 : 0.95,
            1,
            rawD / Math.max(1, rawW) > 1.25 ? 1.15 : 0.95,
          );
          this.buildingsGroup.add(hipMesh);
        }

        // Fuel canopy support columns
        if (isFuel) {
          const colGeo = new THREE.CylinderGeometry(0.24, 0.26, h - 0.9, 6);
          for (const sx of [-0.32, 0.32]) {
            for (const sz of [-0.28, 0.28]) {
              const col = new THREE.Mesh(colGeo, whiteMat);
              col.position.set(cx + rawW * sx, (h - 0.9) * 0.5, cz + rawD * sz);
              this.buildingsGroup.add(col);
            }
          }
        }

        // Official Kerala Ration Shop bold Red top fascia stripe
        if (isRation) {
          const fascia = new THREE.Mesh(new THREE.BoxGeometry(rawW + 0.4, 0.72, rawD + 0.4), crossRedMat);
          fascia.position.set(cx, Math.min(3.5, h - 0.35), cz);
          this.buildingsGroup.add(fascia);
        }

        // Batched compound wall, gate pillars, entrance gate & archway around EVERY building (incl. mosques, churches, temples, schools, hospitals!)
        if (!isFuel && rawW <= 68 && rawD <= 68) {
          const isReligiousOrCivic = isMosque || isChurch || isTemple || isHospital || isSchool || isPolice;
          const pad = isReligiousOrCivic ? 1.85 : 1.15;
          const hw = rawW * 0.5 + pad;
          const hd = rawD * 0.5 + pad;
          const wallH = isMosque ? 1.55 : isReligiousOrCivic ? 1.45 : 1.25;
          const wallThick = 0.24;
          const gateHalfW = isReligiousOrCivic ? Math.min(2.2, Math.max(1.55, hw * 0.28)) : Math.min(1.65, Math.max(1.15, hw * 0.3));
          const pillarH = isMosque ? 2.85 : isReligiousOrCivic ? 2.35 : 1.9;
          const pushBox = (arr: THREE.Matrix4[], px: number, py: number, pz: number, sx: number, sy: number, sz: number) => {
            bDummy.position.set(px, py, pz);
            bDummy.rotation.set(0, 0, 0);
            bDummy.scale.set(sx, sy, sz);
            bDummy.updateMatrix();
            arr.push(bDummy.matrix.clone());
          };
          const wallTarget = isMosque || isChurch ? compoundWhiteWallMatrices : compoundWallMatrices;

          // Back, left, right walls
          pushBox(wallTarget, cx, wallH * 0.5, cz - hd, hw * 2, wallH, wallThick);
          pushBox(wallTarget, cx - hw, wallH * 0.5, cz, wallThick, wallH, hd * 2);
          pushBox(wallTarget, cx + hw, wallH * 0.5, cz, wallThick, wallH, hd * 2);
          // Front wall split cleanly for gate entrance
          const segW = Math.max(0.55, hw - gateHalfW);
          pushBox(wallTarget, cx - hw + segW * 0.5, wallH * 0.5, cz + hd, segW, wallH, wallThick);
          pushBox(wallTarget, cx + hw - segW * 0.5, wallH * 0.5, cz + hd, segW, wallH, wallThick);
          // Twin gate pillars + iron gate
          pushBox(wallTarget, cx - gateHalfW, pillarH * 0.5, cz + hd, 0.46, pillarH, 0.46);
          pushBox(wallTarget, cx + gateHalfW, pillarH * 0.5, cz + hd, 0.46, pillarH, 0.46);
          pushBox(compoundGateMatrices, cx, Math.min(1.25, wallH * 0.88), cz + hd, Math.max(1.2, gateHalfW * 2 - 0.35), Math.min(1.25, wallH * 0.85), 0.1);

          // Decorative emerald-green top coping & entrance arch beam for Mosques
          if (isMosque) {
            pushBox(compoundGreenTrimMatrices, cx, wallH + 0.08, cz - hd, hw * 2 + 0.1, 0.16, wallThick + 0.08);
            pushBox(compoundGreenTrimMatrices, cx - hw, wallH + 0.08, cz, wallThick + 0.08, 0.16, hd * 2 + 0.1);
            pushBox(compoundGreenTrimMatrices, cx + hw, wallH + 0.08, cz, wallThick + 0.08, 0.16, hd * 2 + 0.1);
            pushBox(compoundGreenTrimMatrices, cx - hw + segW * 0.5, wallH + 0.08, cz + hd, segW + 0.06, 0.16, wallThick + 0.08);
            pushBox(compoundGreenTrimMatrices, cx + hw - segW * 0.5, wallH + 0.08, cz + hd, segW + 0.06, 0.16, wallThick + 0.08);
            // Arch beam & pillar caps over Mosque gate
            pushBox(compoundGreenTrimMatrices, cx, pillarH + 0.14, cz + hd, gateHalfW * 2 + 0.72, 0.28, 0.52);
            pushBox(compoundGreenTrimMatrices, cx - gateHalfW, pillarH + 0.34, cz + hd, 0.56, 0.18, 0.56);
            pushBox(compoundGreenTrimMatrices, cx + gateHalfW, pillarH + 0.34, cz + hd, 0.56, 0.18, 0.56);
          }
        }

        // 4-SIDED BUILDING NAME BOARDS on EVERY building (shared cached textures + single unit PlaneGeometry!)
        const fallbackLabel = isPolice
          ? 'POLICE STATION'
          : isRation
            ? 'RATION SHOP'
            : isHospital
              ? 'HOSPITAL'
              : isMosque
                ? 'MASJID'
                : isChurch
                  ? 'CHURCH'
                  : isTemple
                    ? 'TEMPLE'
                    : isSchool
                      ? 'SCHOOL'
                      : isFuel
                        ? 'PETROL PUMP'
                        : isShop
                          ? 'SHOP'
                          : kind === 'office' || kind === 'apartments'
                            ? 'BUILDING'
                            : 'HOUSE';
        const displayTitle = (b.name && b.name.trim()) ? b.name.trim() : fallbackLabel;
        if (rawW >= 3.0 && rawD >= 3.0) {
          const bgHex = isPolice
            ? '#1e3a8a'
            : isRation
              ? '#b91c1c'
              : isMosque
                ? '#065f46'
                : isChurch
                  ? '#1e3a5f'
                  : isTemple
                    ? '#92400e'
                    : isHospital
                      ? '#991b1b'
                      : isSchool
                        ? '#1d4ed8'
                        : isFuel
                          ? '#b45309'
                          : isShop
                            ? '#0f172a'
                            : '#1e293b';
          const borderHex = isRation
            ? '#facc15'
            : isPolice
              ? '#dc2626'
              : isMosque
                ? '#34d399'
                : isTemple
                  ? '#fcd34d'
                  : '#f8fafc';
          const matCacheKey = `${bgHex}|${borderHex}|${displayTitle}`;
          let bMat = nameBoardMatCache.get(matCacheKey);
          if (!bMat) {
            const bTex = createNameBoardTex(displayTitle, bgHex, borderHex);
            bMat = new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.45 });
            nameBoardMatCache.set(matCacheKey, bMat);
          }
          const bY = Math.min(h - 0.6, isShop ? 3.8 : Math.max(2.6, h * 0.68));
          const boardW = Math.min(Math.max(3.2, Math.min(rawW, rawD) * 0.72), 7.2);
          const boardH = Math.min(2.05, Math.max(1.15, boardW * 0.3));

          // Front (+Z), Back (-Z), Right (+X), Left (-X)
          const faces: [number, number, number][] = [
            [cx, cz + rawD * 0.5 + 0.18, 0],
            [cx, cz - rawD * 0.5 - 0.18, Math.PI],
            [cx + rawW * 0.5 + 0.18, cz, Math.PI / 2],
            [cx - rawW * 0.5 - 0.18, cz, -Math.PI / 2],
          ];
          for (const [fx, fz, ry] of faces) {
            const p = new THREE.Mesh(sharedBoardPlaneGeo, bMat);
            p.position.set(fx, bY, fz);
            p.scale.set(boardW, boardH, 1);
            p.rotation.y = ry;
            this.buildingsGroup.add(p);
          }
        }

        // Identified landmark roof features
        if (isMosque) {
          const domeR = Math.max(2.2, Math.min(5.2, span * 0.3));
          const dome = new THREE.Mesh(
            new THREE.SphereGeometry(domeR, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
            mosqueGreenMat,
          );
          dome.position.set(cx, h, cz);
          this.buildingsGroup.add(dome);
          const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.8, 6), templeGoldMat);
          finial.position.set(cx, h + domeR + 0.8, cz);
          this.buildingsGroup.add(finial);
          const minaretH = h + 8.5;
          const minaret = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.82, minaretH, 8), whiteMat);
          minaret.position.set(cx + rawW * 0.36, minaretH * 0.5, cz + rawD * 0.36);
          this.buildingsGroup.add(minaret);
          const mCap = new THREE.Mesh(new THREE.ConeGeometry(0.75, 2.2, 8), mosqueGreenMat);
          mCap.position.set(cx + rawW * 0.36, minaretH + 1.0, cz + rawD * 0.36);
          this.buildingsGroup.add(mCap);
        } else if (isChurch) {
          const towerH = h + 9.0;
          const tower = new THREE.Mesh(new THREE.BoxGeometry(2.4, towerH, 2.4), whiteMat);
          tower.position.set(cx, towerH * 0.5, cz);
          this.buildingsGroup.add(tower);
          const spire = new THREE.Mesh(new THREE.ConeGeometry(1.5, 4.2, 4), slateMat);
          spire.position.set(cx, towerH + 2.1, cz);
          this.buildingsGroup.add(spire);
          const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.0, 0.22), templeGoldMat);
          crossV.position.set(cx, towerH + 4.9, cz);
          const crossH = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.22, 0.22), templeGoldMat);
          crossH.position.set(cx, towerH + 5.2, cz);
          this.buildingsGroup.add(crossV, crossH);
        } else if (isTemple) {
          let curY = h;
          let stepW = Math.max(2.6, Math.min(6.4, span * 0.42));
          for (let tier = 0; tier < 3; tier++) {
            const tierH = 1.9;
            const block = new THREE.Mesh(new THREE.BoxGeometry(stepW, tierH, stepW), templeGoldMat);
            block.position.set(cx, curY + tierH * 0.5, cz);
            this.buildingsGroup.add(block);
            curY += tierH;
            stepW *= 0.68;
          }
          const kalasam = new THREE.Mesh(new THREE.ConeGeometry(0.65, 1.8, 6), templeGoldMat);
          kalasam.position.set(cx, curY + 0.9, cz);
          this.buildingsGroup.add(kalasam);
        } else if (isHospital) {
          const barA = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.45, 1.2), crossRedMat);
          barA.position.set(cx, h + 0.35, cz);
          const barB = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.45, 4.2), crossRedMat);
          barB.position.set(cx, h + 0.35, cz);
          this.buildingsGroup.add(barA, barB);
        }

        builtCount++;
      } catch {
        const fallback = new THREE.Mesh(unitBoxGeo, wallMat);
        fallback.scale.set(Math.max(4, Math.min(34, rawW)), h, Math.max(4, Math.min(34, rawD)));
        fallback.position.set(cx, h * 0.5, cz);
        this.buildingsGroup.add(fallback);
        builtCount++;
      }
    }

    if (compoundWallMatrices.length > 0) {
      const wInst = new THREE.InstancedMesh(unitBoxGeo, wallBorderMat, compoundWallMatrices.length);
      for (let i = 0; i < compoundWallMatrices.length; i++) wInst.setMatrixAt(i, compoundWallMatrices[i]);
      wInst.instanceMatrix.needsUpdate = true;
      wInst.computeBoundingSphere();
      this.buildingsGroup.add(wInst);
    }
    if (compoundWhiteWallMatrices.length > 0) {
      const wwInst = new THREE.InstancedMesh(unitBoxGeo, whiteMat, compoundWhiteWallMatrices.length);
      for (let i = 0; i < compoundWhiteWallMatrices.length; i++) wwInst.setMatrixAt(i, compoundWhiteWallMatrices[i]);
      wwInst.instanceMatrix.needsUpdate = true;
      wwInst.computeBoundingSphere();
      this.buildingsGroup.add(wwInst);
    }
    if (compoundGreenTrimMatrices.length > 0) {
      const gtInst = new THREE.InstancedMesh(unitBoxGeo, mosqueGreenMat, compoundGreenTrimMatrices.length);
      for (let i = 0; i < compoundGreenTrimMatrices.length; i++) gtInst.setMatrixAt(i, compoundGreenTrimMatrices[i]);
      gtInst.instanceMatrix.needsUpdate = true;
      gtInst.computeBoundingSphere();
      this.buildingsGroup.add(gtInst);
    }
    if (compoundGateMatrices.length > 0) {
      const gInst = new THREE.InstancedMesh(unitBoxGeo, gateIronMat, compoundGateMatrices.length);
      for (let i = 0; i < compoundGateMatrices.length; i++) gInst.setMatrixAt(i, compoundGateMatrices[i]);
      gInst.instanceMatrix.needsUpdate = true;
      gInst.computeBoundingSphere();
      this.buildingsGroup.add(gInst);
    }
  }

  /**
   * Intentionally keeps the live tile driving world strictly crisp and flat at y = 0.
   * Rendering an elevated semi-transparent green relief mesh above y = 0 caused cars
   * to appear submerged in green water and obscured the real OSM map lines underneath.
   */
  private buildFlatSafeTerrainRelief(_elevation: ElevationField, _roads: StreetRoad[]): void {
    return;
  }

  private buildRoadsOverlay(roads: StreetRoad[]): void {
    // Rich dark asphalt materials per road tier (DoubleSide + upward +Y normals so roads are NEVER culled!)
    const highwayAsphaltMat = new THREE.MeshStandardMaterial({
      color: 0x161a20,
      roughness: 0.86,
      metalness: 0.05,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
    const secondaryAsphaltMat = new THREE.MeshStandardMaterial({
      color: 0x1e242c,
      roughness: 0.88,
      metalness: 0.04,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    const localAsphaltMat = new THREE.MeshStandardMaterial({
      color: 0x262d37,
      roughness: 0.9,
      metalness: 0.03,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const footpathMat = new THREE.MeshStandardMaterial({
      color: 0x3b4450, // Visible dark-slate paved pocket & rural road lanes!
      roughness: 0.92,
      metalness: 0.03,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.85,
      metalness: 0.05,
    });
    const curbBlackMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.82 });
    const curbWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
    const curbYellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55 });
    const guardSteelMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.36,
      metalness: 0.78,
    });
    const guardPostMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.55,
      metalness: 0.62,
    });
    const dashMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    });
    const yellowDashMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    });
    const edgeMat = new THREE.MeshBasicMaterial({
      color: 0xf1f5f9,
      transparent: true,
      opacity: 0.84,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -7,
      polygonOffsetUnits: -7,
    });

    const hwVerts: number[] = [];
    const hwIdx: number[] = [];
    const secVerts: number[] = [];
    const secIdx: number[] = [];
    const locVerts: number[] = [];
    const locIdx: number[] = [];
    const fpVerts: number[] = [];
    const fpIdx: number[] = [];

    // Continuous miter-joined ribbon builder: eliminates ALL corner gaps, jagged triangles, and slab seams!
    const pushRibbonPolyline = (
      verts: number[],
      idx: number[],
      pts: [number, number][],
      halfW: number,
      y: number,
      lateralOffset = 0,
    ) => {
      if (pts.length < 2) return;
      // Deduplicate ultra-close consecutive points so tangents stay clean
      const clean: [number, number][] = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const last = clean[clean.length - 1];
        if (Math.hypot(pts[i][0] - last[0], pts[i][1] - last[1]) >= 0.35) {
          clean.push(pts[i]);
        }
      }
      if (clean.length < 2) return;

      const base = verts.length / 3;
      const n = clean.length;
      for (let i = 0; i < n; i++) {
        const p = clean[i];
        let mx = 0;
        let mz = 0;
        let miterScale = 1.0;

        if (i === 0) {
          const dx = clean[1][0] - p[0];
          const dz = clean[1][1] - p[1];
          const l = Math.hypot(dx, dz) || 1;
          mx = -dz / l;
          mz = dx / l;
        } else if (i === n - 1) {
          const dx = p[0] - clean[i - 1][0];
          const dz = p[1] - clean[i - 1][1];
          const l = Math.hypot(dx, dz) || 1;
          mx = -dz / l;
          mz = dx / l;
        } else {
          const d0x = p[0] - clean[i - 1][0];
          const d0z = p[1] - clean[i - 1][1];
          const l0 = Math.hypot(d0x, d0z) || 1;
          const n0x = -d0z / l0;
          const n0z = d0x / l0;

          const d1x = clean[i + 1][0] - p[0];
          const d1z = clean[i + 1][1] - p[1];
          const l1 = Math.hypot(d1x, d1z) || 1;
          const n1x = -d1z / l1;
          const n1z = d1x / l1;

          const bx = n0x + n1x;
          const bz = n0z + n1z;
          const bl = Math.hypot(bx, bz);
          if (bl < 1e-3) {
            mx = n0x;
            mz = n0z;
          } else {
            mx = bx / bl;
            mz = bz / bl;
            const dot = mx * n0x + mz * n0z;
            // Clamp miter factor so hairpin corners never spike outward
            miterScale = dot > 0.45 ? Math.min(2.15, 1.0 / dot) : 1.0;
          }
        }

        const cx = p[0] + mx * lateralOffset * miterScale;
        const cz = p[1] + mz * lateralOffset * miterScale;
        const w = halfW * miterScale;
        verts.push(cx + mx * w, y, cz + mz * w, cx - mx * w, y, cz - mz * w);
      }

      for (let i = 0; i < n - 1; i++) {
        const a = base + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        // Counter-clockwise winding viewed from above (+Y normal)
        idx.push(a, c, b, b, c, d);
      }
    };

    const unitQuad = new THREE.PlaneGeometry(1, 1);
    unitQuad.rotateX(-Math.PI / 2);
    const unitBox = new THREE.BoxGeometry(1, 1, 1);

    const dashMatrices: THREE.Matrix4[] = [];
    const yellowDashMatrices: THREE.Matrix4[] = [];
    const edgeMatrices: THREE.Matrix4[] = [];
    const curbMatrices: THREE.Matrix4[] = [];
    const curbBlackMatrices: THREE.Matrix4[] = [];
    const curbWhiteMatrices: THREE.Matrix4[] = [];
    const curbYellowMatrices: THREE.Matrix4[] = [];
    const railMatrices: THREE.Matrix4[] = [];
    const postMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    for (const r of roads) {
      if (r.points.length < 2) continue;

      if (r.tier === 'footpath') {
        const halfW = Math.max(1.35, Math.min(2.3, r.width * 0.68));
        pushRibbonPolyline(fpVerts, fpIdx, r.points, halfW, OVERLAY_ROAD_Y + 0.015);
        continue;
      }

      const halfW =
        r.tier === 'highway'
          ? Math.max(4.4, Math.min(7.2, r.width * 0.62))
          : r.tier === 'secondary'
            ? Math.max(3.5, Math.min(5.6, r.width * 0.58))
            : Math.max(2.6, Math.min(4.2, r.width * 0.54));

      const isHighway = r.tier === 'highway';
      const isSecondary = r.tier === 'secondary';
      const isMain = isHighway || isSecondary;
      const roadY = isHighway ? OVERLAY_ROAD_Y + 0.012 : isSecondary ? OVERLAY_ROAD_Y + 0.006 : OVERLAY_ROAD_Y;
      const targetVerts = isHighway ? hwVerts : isSecondary ? secVerts : locVerts;
      const targetIdx = isHighway ? hwIdx : isSecondary ? secIdx : locIdx;

      // Sidewalk width alongside roads
      const sidewalkW = isHighway ? 1.85 : isSecondary ? 1.55 : 0.95;
      const swHalf = sidewalkW * 0.5;

      // Seamless continuous miter-joined asphalt ribbon + left/right concrete sidewalks!
      pushRibbonPolyline(targetVerts, targetIdx, r.points, halfW, roadY);
      pushRibbonPolyline(fpVerts, fpIdx, r.points, swHalf, roadY + 0.025, halfW + swHalf);
      pushRibbonPolyline(fpVerts, fpIdx, r.points, swHalf, roadY + 0.025, -(halfW + swHalf));

      for (let i = 1; i < r.points.length; i++) {
        const [x0, z0] = r.points[i - 1];
        const [x1, z1] = r.points[i];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        if (len < 1.2) continue;

        const ux = dx / len;
        const uz = dz / len;
        const perpX = -uz;
        const perpZ = ux;
        const yaw = Math.atan2(dx, dz);
        const midX = (x0 + x1) * 0.5;
        const midZ = (z0 + z1) * 0.5;

        // Striped alternating Black-and-White (city/secondary) & Yellow-and-Black (highway) kerb blocks!
        for (const side of [-1, 1]) {
          if (len > 4.5 && curbMatrices.length < 1600) {
            const cOff = halfW + 0.14;
            if (isMain && len > 6 && (curbBlackMatrices.length + curbWhiteMatrices.length + curbYellowMatrices.length < 2200)) {
              const blockLen = 2.0;
              let bIdx = 0;
              for (let d = 1.0; d < len - 0.5; d += blockLen) {
                const t = d / len;
                dummy.position.set(x0 + dx * t + perpX * side * cOff, roadY + 0.1, z0 + dz * t + perpZ * side * cOff);
                dummy.rotation.set(0, yaw, 0);
                dummy.scale.set(0.28, 0.22, Math.min(blockLen, len - d));
                dummy.updateMatrix();
                if (bIdx % 2 === 0) curbBlackMatrices.push(dummy.matrix.clone());
                else if (isHighway) curbYellowMatrices.push(dummy.matrix.clone());
                else curbWhiteMatrices.push(dummy.matrix.clone());
                bIdx++;
              }
            } else {
              dummy.position.set(midX + perpX * side * cOff, roadY + 0.06, midZ + perpZ * side * cOff);
              dummy.rotation.set(0, yaw, 0);
              dummy.scale.set(0.24, 0.14, len);
              dummy.updateMatrix();
              curbMatrices.push(dummy.matrix.clone());
            }
          }
        }

        // Center dashed line (double yellow on highways, crisp white dashes on streets/village roads)
        const markY = roadY + 0.045;
        const step = isHighway ? 7.5 : 7.0;
        for (let d = 1.8; d < len - 1.2; d += step) {
          const t = d / len;
          const dashLen = Math.min(3.5, len - d);
          if (isHighway) {
            for (const ds of [-0.18, 0.18]) {
              dummy.position.set(x0 + dx * t + perpX * ds, markY, z0 + dz * t + perpZ * ds);
              dummy.rotation.set(0, yaw, 0);
              dummy.scale.set(0.15, 1, dashLen);
              dummy.updateMatrix();
              yellowDashMatrices.push(dummy.matrix.clone());
            }
          } else {
            dummy.position.set(x0 + dx * t, markY, z0 + dz * t);
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(isSecondary ? 0.2 : 0.14, 1, dashLen);
            dummy.updateMatrix();
            dashMatrices.push(dummy.matrix.clone());
          }
        }

        // Crisp continuous white edge lines on highways & secondary roads
        if (isMain && len > 4) {
          for (const side of [-1, 1]) {
            dummy.position.set(
              midX + perpX * side * (halfW - 0.32),
              markY - 0.004,
              midZ + perpZ * side * (halfW - 0.32),
            );
            dummy.rotation.set(0, yaw, 0);
            dummy.scale.set(isHighway ? 0.18 : 0.13, 1, len);
            dummy.updateMatrix();
            edgeMatrices.push(dummy.matrix.clone());
          }
        }

        // Galvanized W-beam safety guard rails along highways and major street segments
        if ((isHighway && len > 10) || (isSecondary && len > 24)) {
          const railDist = halfW + sidewalkW + 0.18;
          const railLen = len - 3.6; // leave clean opening at segment corners/junctions
          if (railLen > 5 && railMatrices.length < 360) {
            for (const side of [-1, 1]) {
              dummy.position.set(midX + perpX * side * railDist, roadY + 0.68, midZ + perpZ * side * railDist);
              dummy.rotation.set(0, yaw, 0);
              dummy.scale.set(0.14, 0.24, railLen);
              dummy.updateMatrix();
              railMatrices.push(dummy.matrix.clone());

              const postStep = 7.5;
              for (let d = 2.0; d <= len - 2.0 && postMatrices.length < 850; d += postStep) {
                const t = d / len;
                dummy.position.set(
                  x0 + dx * t + perpX * side * railDist,
                  roadY + 0.42,
                  z0 + dz * t + perpZ * side * railDist,
                );
                dummy.rotation.set(0, yaw, 0);
                dummy.scale.set(0.1, 0.84, 0.1);
                dummy.updateMatrix();
                postMatrices.push(dummy.matrix.clone());
              }
            }
          }
        }
      }
    }

    const addRoadRibbon = (verts: number[], idx: number[], mat: THREE.Material, name: string, order: number) => {
      if (idx.length === 0) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = name;
      mesh.receiveShadow = true;
      mesh.renderOrder = order;
      this.contentGroup.add(mesh);
    };

    addRoadRibbon(fpVerts, fpIdx, footpathMat, 'LiveRoadFootpaths', 4);
    addRoadRibbon(locVerts, locIdx, localAsphaltMat, 'LiveLocalVillageRoads', 5);
    addRoadRibbon(secVerts, secIdx, secondaryAsphaltMat, 'LiveSecondaryRoads', 6);
    addRoadRibbon(hwVerts, hwIdx, highwayAsphaltMat, 'LiveHighwayAsphalt', 6);

    const addInst = (geom: THREE.BufferGeometry, matrices: THREE.Matrix4[], mat: THREE.Material, name: string, order: number, castShadow = false) => {
      if (matrices.length === 0) return;
      const inst = new THREE.InstancedMesh(geom.clone(), mat, matrices.length);
      inst.name = name;
      inst.renderOrder = order;
      inst.castShadow = castShadow;
      inst.receiveShadow = true;
      for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      this.contentGroup.add(inst);
    };

    addInst(unitQuad, dashMatrices, dashMat, 'RoadWhiteDashes', 7);
    addInst(unitQuad, yellowDashMatrices, yellowDashMat, 'RoadYellowDashes', 7);
    addInst(unitQuad, edgeMatrices, edgeMat, 'RoadEdgeLines', 7);
    addInst(unitBox, curbMatrices, curbMat, 'RoadCurbs', 7);
    addInst(unitBox, curbBlackMatrices, curbBlackMat, 'RoadCurbsBlack', 7);
    addInst(unitBox, curbWhiteMatrices, curbWhiteMat, 'RoadCurbsWhite', 7);
    addInst(unitBox, curbYellowMatrices, curbYellowMat, 'RoadCurbsYellow', 7);
    addInst(unitBox, railMatrices, guardSteelMat, 'RoadSafetyGuardRails', 8, false);
    addInst(unitBox, postMatrices, guardPostMat, 'RoadGuardRailPosts', 8, false);

    unitQuad.dispose();
    unitBox.dispose();
  }

  /**
   * Renders animated glistening water waves and cruising/bobbing wooden boats & ferries
   * across real OSM water polygons (lakes/backwaters/seas) and wide rivers/coastlines.
   */
  private buildWaterWavesAndBoats(
    polygons: { points: [number, number][]; kind: string }[],
    waterways: StreetWaterway[],
  ): void {
    const waterPolys = polygons.filter((p) => p.kind === 'water' && p.points.length >= 3);
    const wideRivers = waterways.filter((w) => w.width >= 8 && w.points.length >= 2);
    if (waterPolys.length === 0 && wideRivers.length === 0) return;

    // Shared procedural wave ripple texture (scrolled every frame for gentle sparkling waves!)
    const wc = document.createElement('canvas');
    wc.width = 128;
    wc.height = 128;
    const wctx = wc.getContext('2d');
    if (wctx) {
      wctx.fillStyle = '#0ea5e9';
      wctx.fillRect(0, 0, 128, 128);
      wctx.strokeStyle = 'rgba(224, 242, 254, 0.55)';
      wctx.lineWidth = 3;
      for (let y = 8; y < 128; y += 16) {
        wctx.beginPath();
        for (let x = 0; x <= 128; x += 8) {
          const yy = y + Math.sin((x / 128) * Math.PI * 2 + y * 0.25) * 4;
          if (x === 0) wctx.moveTo(x, yy);
          else wctx.lineTo(x, yy);
        }
        wctx.stroke();
      }
      wctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      wctx.lineWidth = 2;
      for (let y = 16; y < 128; y += 32) {
        wctx.beginPath();
        wctx.moveTo(12, y);
        wctx.quadraticCurveTo(38, y - 5, 64, y);
        wctx.stroke();
        wctx.beginPath();
        wctx.moveTo(76, y + 6);
        wctx.quadraticCurveTo(96, y + 1, 118, y + 6);
        wctx.stroke();
      }
    }
    const waveTex = new THREE.CanvasTexture(wc);
    waveTex.colorSpace = THREE.SRGBColorSpace;
    waveTex.wrapS = THREE.RepeatWrapping;
    waveTex.wrapT = THREE.RepeatWrapping;
    waveTex.repeat.set(3, 3);
    this.waterWaveTextures.push(waveTex);

    const waterMat = new THREE.MeshStandardMaterial({
      map: waveTex,
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.62,
      roughness: 0.22,
      metalness: 0.18,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    // Build stylized cruising wooden boat / ferry mesh helper
    const spawnBoat = (path: [number, number][], isRiver: boolean, idx: number) => {
      const cumDist: number[] = [0];
      for (let i = 1; i < path.length; i++) {
        cumDist.push(cumDist[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
      }
      const totalLen = cumDist[cumDist.length - 1] || 0;
      if (totalLen < 22) return;

      const grp = new THREE.Group();
      const hullColor = idx % 2 === 0 ? 0x7c2d12 : 0x0f766e;
      const hull = new THREE.Mesh(
        new THREE.BoxGeometry(isRiver ? 2.1 : 3.2, 0.75, isRiver ? 6.2 : 8.8),
        new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.62 }),
      );
      hull.position.y = 0.28;
      grp.add(hull);

      const bow = new THREE.Mesh(
        new THREE.ConeGeometry(isRiver ? 1.48 : 2.25, isRiver ? 2.2 : 3.0, 4).rotateX(-Math.PI / 2).rotateZ(Math.PI / 4),
        new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.62 }),
      );
      bow.scale.set(1, 0.5, 1);
      bow.position.set(0, 0.28, isRiver ? -3.8 : -5.4);
      grp.add(bow);

      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(isRiver ? 1.55 : 2.35, isRiver ? 1.15 : 1.75, isRiver ? 2.8 : 4.2),
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }),
      );
      cabin.position.set(0, isRiver ? 1.05 : 1.35, 0.35);
      grp.add(cabin);

      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(isRiver ? 1.85 : 2.65, 0.16, isRiver ? 3.2 : 4.6),
        new THREE.MeshStandardMaterial({ color: idx % 3 === 0 ? 0x0284c7 : 0xf59e0b, roughness: 0.5 }),
      );
      roof.position.set(0, isRiver ? 1.68 : 2.28, 0.35);
      grp.add(roof);

      this.landmarkAnimGroup.add(grp);
      this.boats.push({
        group: grp,
        path,
        cumDist,
        totalLen,
        dist: totalLen * ((0.18 + idx * 0.27) % 0.78),
        dir: idx % 2 === 0 ? 1 : -1,
        speed: isRiver ? 3.2 : 4.4,
        bobPhase: idx * 1.3,
        isRiver,
      });
    };

    // 1. Water polygons (lakes, ponds, sea bays) -> flat animated wave shape + looping boat
    let boatCount = 0;
    for (let i = 0; i < waterPolys.length && i < 16; i++) {
      const pts = waterPolys[i].points;
      const shape = new THREE.Shape();
      shape.moveTo(pts[0][0], -pts[0][1]);
      for (let j = 1; j < pts.length; j++) shape.lineTo(pts[j][0], -pts[j][1]);
      shape.closePath();
      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      // Scale UVs in meters so wave ripples look crisp regardless of pond/sea size
      const posAttr = geo.attributes.position;
      const uvArr = new Float32Array(posAttr.count * 2);
      for (let k = 0; k < posAttr.count; k++) {
        uvArr[k * 2] = posAttr.getX(k) * 0.04;
        uvArr[k * 2 + 1] = posAttr.getZ(k) * 0.04;
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      const mesh = new THREE.Mesh(geo, waterMat);
      mesh.position.y = 0.015;
      mesh.renderOrder = 2;
      this.contentGroup.add(mesh);

      if (boatCount < 6) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const [px, pz] of pts) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }
        const span = Math.min(maxX - minX, maxZ - minZ);
        if (span >= 32) {
          const cx = (minX + maxX) * 0.5;
          const cz = (minZ + maxZ) * 0.5;
          const rx = Math.min(48, (maxX - minX) * 0.28);
          const rz = Math.min(48, (maxZ - minZ) * 0.28);
          const loop: [number, number][] = [];
          for (let s = 0; s <= 12; s++) {
            const a = (s / 12) * Math.PI * 2;
            loop.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]);
          }
          spawnBoat(loop, false, boatCount++);
        }
      }
    }

    // 2. Wide rivers & coastlines -> ribbon wave surface + river boats
    const rVerts: number[] = [];
    const rUvs: number[] = [];
    const rIdx: number[] = [];
    for (let i = 0; i < wideRivers.length && i < 12; i++) {
      const ww = wideRivers[i];
      const hw = Math.max(4.5, Math.min(18, ww.width * 0.55));
      const base = rVerts.length / 3;
      let acc = 0;
      for (let j = 0; j < ww.points.length; j++) {
        const p = ww.points[j];
        if (j > 0) acc += Math.hypot(p[0] - ww.points[j - 1][0], p[1] - ww.points[j - 1][1]);
        const prev = ww.points[Math.max(0, j - 1)];
        const next = ww.points[Math.min(ww.points.length - 1, j + 1)];
        const dx = next[0] - prev[0];
        const dz = next[1] - prev[1];
        const l = Math.hypot(dx, dz) || 1;
        const nx = -dz / l;
        const nz = dx / l;
        rVerts.push(p[0] + nx * hw, 0.018, p[1] + nz * hw, p[0] - nx * hw, 0.018, p[1] - nz * hw);
        rUvs.push(0, acc * 0.05, 1, acc * 0.05);
      }
      for (let j = 0; j < ww.points.length - 1; j++) {
        const a = base + j * 2;
        rIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      if (boatCount < 10) {
        spawnBoat(ww.points, true, boatCount++);
      }
    }
    if (rIdx.length > 0) {
      const rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(rVerts, 3));
      rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rUvs, 2));
      rGeo.setIndex(rIdx);
      rGeo.computeVertexNormals();
      const rMesh = new THREE.Mesh(rGeo, waterMat);
      rMesh.renderOrder = 2;
      this.contentGroup.add(rMesh);
    }
  }

  /**
   * Renders crushed-stone railway ballast beds, instanced sleepers, twin steel rails,
   * and automatic road-rail level crossings with striped barrier arms and X crossbucks.
   */
  private buildRailwaysAndCrossingsOverlay(
    railways: { points: [number, number][]; kind: string; name?: string; isBridge: boolean }[],
    roads: StreetRoad[],
    buildings: StreetBuilding[] = [],
  ): void {
    if (!railways || railways.length === 0) return;

    const ballastMat = new THREE.MeshStandardMaterial({
      color: 0x57534e,
      roughness: 0.96,
      metalness: 0.04,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const sleeperMat = new THREE.MeshStandardMaterial({
      color: 0x44362a,
      roughness: 0.92,
      metalness: 0.05,
    });
    const steelRailMat = new THREE.MeshStandardMaterial({
      color: 0xd1d5db,
      roughness: 0.24,
      metalness: 0.92,
    });
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.85,
      metalness: 0.1,
      side: THREE.DoubleSide,
    });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.7 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
    const redMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0x991b1b,
      emissiveIntensity: 0.35,
      roughness: 0.35,
    });
    const yellowMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -9,
      polygonOffsetUnits: -9,
    });

    const ballastVerts: number[] = [];
    const ballastIdx: number[] = [];
    const railMatrices: THREE.Matrix4[] = [];
    const sleeperMatrices: THREE.Matrix4[] = [];
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const dummy = new THREE.Object3D();

    const RAIL_GAUGE_HALF = 0.72; // ~1.44m standard gauge
    const railY = OVERLAY_ROAD_Y + 0.06;

    const placedCrossings: [number, number][] = [];

    const segIntersect = (
      ax: number, az: number, bx: number, bz: number,
      cx: number, cz: number, dx: number, dz: number,
    ): [number, number] | null => {
      const rX = bx - ax;
      const rZ = bz - az;
      const sX = dx - cx;
      const sZ = dz - cz;
      const denom = rX * sZ - rZ * sX;
      if (Math.abs(denom) < 1e-4) return null;
      const t = ((cx - ax) * sZ - (cz - az) * sX) / denom;
      const u = ((cx - ax) * rZ - (cz - az) * rX) / denom;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        return [ax + t * rX, az + t * rZ];
      }
      return null;
    };

    for (const rw of railways) {
      if (rw.points.length < 2) continue;
      for (let i = 1; i < rw.points.length; i++) {
        const [x0, z0] = rw.points[i - 1];
        const [x1, z1] = rw.points[i];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        if (len < 1.5) continue;

        const ux = dx / len;
        const uz = dz / len;
        const perpX = -uz;
        const perpZ = ux;
        const yaw = Math.atan2(dx, dz);
        const midX = (x0 + x1) * 0.5;
        const midZ = (z0 + z1) * 0.5;

        // Crushed granite ballast strip (upward +Y winding)
        const bx = perpX * 1.65;
        const bz = perpZ * 1.65;
        const base = ballastVerts.length / 3;
        ballastVerts.push(
          x0 + bx, railY - 0.02, z0 + bz,
          x0 - bx, railY - 0.02, z0 - bz,
          x1 + bx, railY - 0.02, z1 + bz,
          x1 - bx, railY - 0.02, z1 - bz,
        );
        ballastIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);

        // Twin gleaming steel rails
        for (const side of [-1, 1]) {
          dummy.position.set(midX + perpX * side * RAIL_GAUGE_HALF, railY + 0.09, midZ + perpZ * side * RAIL_GAUGE_HALF);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(0.11, 0.14, len);
          dummy.updateMatrix();
          railMatrices.push(dummy.matrix.clone());
        }

        // Timber/concrete sleepers every 1.4m
        for (let d = 0.7; d < len - 0.4 && sleeperMatrices.length < 2200; d += 1.4) {
          const t = d / len;
          dummy.position.set(x0 + dx * t, railY + 0.02, z0 + dz * t);
          dummy.rotation.set(0, yaw, 0);
          dummy.scale.set(2.35, 0.08, 0.24);
          dummy.updateMatrix();
          sleeperMatrices.push(dummy.matrix.clone());
        }

        // Detect road intersections -> build full railway level crossing!
        for (const rd of roads) {
          if (rd.tier === 'footpath' || rd.points.length < 2) continue;
          for (let j = 1; j < rd.points.length; j++) {
            const [rx0, rz0] = rd.points[j - 1];
            const [rx1, rz1] = rd.points[j];
            const hit = segIntersect(x0, z0, x1, z1, rx0, rz0, rx1, rz1);
            if (!hit) continue;
            const [hx, hz] = hit;
            if (placedCrossings.some(([cx, cz]) => Math.hypot(cx - hx, cz - hz) < 28)) continue;
            placedCrossings.push([hx, hz]);

            const rdx = rx1 - rx0;
            const rdz = rz1 - rz0;
            const rLen = Math.hypot(rdx, rdz) || 1;
            const rYaw = Math.atan2(rdx, rdz);
            const rPerpX = -rdz / rLen;
            const rPerpZ = rdx / rLen;
            const rux = rdx / rLen;
            const ruz = rdz / rLen;
            const roadW = Math.max(6.2, Math.min(11.5, rd.width * 1.12));

            // Concrete level-crossing apron flush across the rails
            const apron = new THREE.Mesh(new THREE.PlaneGeometry(roadW + 1.2, 5.2).rotateX(-Math.PI / 2), apronMat);
            apron.position.set(hx, railY + 0.03, hz);
            apron.rotation.y = yaw;
            apron.renderOrder = 7;
            this.contentGroup.add(apron);

            // Bold yellow X hazard box on crossing deck
            for (const ang of [Math.PI / 4, -Math.PI / 4]) {
              const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.28, roadW * 0.92).rotateX(-Math.PI / 2), yellowMat);
              bar.position.set(hx, railY + 0.06, hz);
              bar.rotation.y = rYaw + ang;
              bar.renderOrder = 8;
              this.contentGroup.add(bar);
            }

            // Twin crossing gates & St. Andrew's Cross warning signposts on both sides of tracks
            for (const side of [-1, 1]) {
              const px = hx + perpX * side * 3.8 + rPerpX * side * (roadW * 0.56 + 0.8);
              const pz = hz + perpZ * side * 3.8 + rPerpZ * side * (roadW * 0.56 + 0.8);

              const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 3.8, 8), poleMat);
              post.position.set(px, 1.9, pz);
              post.castShadow = true;
              this.contentGroup.add(post);

              // Red/white crossbuck X sign
              for (const xa of [0.78, -0.78]) {
                const arm = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.16, 0.06), whiteMat);
                arm.position.set(px, 3.25, pz);
                arm.rotation.y = rYaw;
                arm.rotation.z = xa;
                this.contentGroup.add(arm);
              }

              // Twin red warning beacons (animated alternately when train approaches!)
              const crossingLampMats: THREE.MeshStandardMaterial[] = [];
              for (const lx of [-0.28, 0.28]) {
                const lMat = new THREE.MeshStandardMaterial({
                  color: 0xdc2626,
                  emissive: 0xdc2626,
                  emissiveIntensity: 0.2,
                  roughness: 0.35,
                });
                const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), lMat);
                lamp.position.set(px + rPerpX * lx, 2.55, pz + rPerpZ * lx);
                this.contentGroup.add(lamp);
                crossingLampMats.push(lMat);
              }

              // Animated red-and-white striped boom gate barrier (lowers automatically for approaching trains!)
              const gatePivot = new THREE.Group();
              gatePivot.position.set(px, 1.15, pz);
              gatePivot.rotation.y = rYaw;
              gatePivot.rotation.z = side > 0 ? 1.12 : -1.12; // starts raised cleanly
              const segCount = 6;
              for (let s = 0; s < segCount; s++) {
                const seg = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.12, 0.09), s % 2 === 0 ? redMat : whiteMat);
                seg.position.x = -side * (0.4 + s * 0.72);
                gatePivot.add(seg);
              }
              this.contentGroup.add(gatePivot);
              let existing = this.crossingGates.find((g) => Math.hypot(g.x - hx, g.z - hz) < 4);
              if (!existing) {
                existing = { x: hx, z: hz, gates: [], lampMats: [], closed: false, closeAmount: 0 };
                this.crossingGates.push(existing);
              }
              existing.gates.push({ pivot: gatePivot, side });
              existing.lampMats.push(...crossingLampMats);
              void rux;
              void ruz;
            }
          }
        }
      }
    }

    if (ballastIdx.length > 0) {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(ballastVerts, 3));
      bg.setIndex(ballastIdx);
      bg.computeVertexNormals();
      const bm = new THREE.Mesh(bg, ballastMat);
      bm.name = 'RailwayBallastBed';
      bm.receiveShadow = true;
      bm.renderOrder = 4;
      this.contentGroup.add(bm);
    }

    if (sleeperMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(unitBox.clone(), sleeperMat, sleeperMatrices.length);
      inst.name = 'RailwaySleepers';
      inst.receiveShadow = true;
      inst.renderOrder = 5;
      for (let i = 0; i < sleeperMatrices.length; i++) inst.setMatrixAt(i, sleeperMatrices[i]);
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      this.contentGroup.add(inst);
    }

    if (railMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(unitBox.clone(), steelRailMat, railMatrices.length);
      inst.name = 'RailwaySteelTracks';
      inst.castShadow = true;
      inst.renderOrder = 6;
      for (let i = 0; i < railMatrices.length; i++) inst.setMatrixAt(i, railMatrices[i]);
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      this.contentGroup.add(inst);
    }

    // Spawn animated trains (Vande Bharat, Metro, Passenger, Goods) on real OSM tracks!
    const stationPoints: [number, number][] = buildings
      .filter((b) => b.symbolKind === 'station' || /station|halt|railway|മെട്രോ/i.test(`${b.name || ''} ${b.osmTypeLabel || ''}`))
      .map((b) => [
        b.points.reduce((a, p) => a + p[0], 0) / Math.max(1, b.points.length),
        b.points.reduce((a, p) => a + p[1], 0) / Math.max(1, b.points.length),
      ]);

    const trainCycle: TrainKind[] = ['vande-bharat', 'passenger', 'metro', 'goods'];
    // Stitch split Overpass railway ways sharing endpoints within 18m so long trains run smoothly!
    const stitchedRailways: { points: [number, number][]; kind: string; name?: string; isBridge: boolean }[] = [];
    const usedRw = new Uint8Array(railways.length);
    for (let i = 0; i < railways.length; i++) {
      if (usedRw[i] || railways[i].points.length < 2) continue;
      usedRw[i] = 1;
      const chain: [number, number][] = railways[i].points.slice();
      let extended = true;
      while (extended) {
        extended = false;
        const tail = chain[chain.length - 1];
        const head = chain[0];
        for (let j = 0; j < railways.length; j++) {
          if (usedRw[j] || railways[j].points.length < 2) continue;
          const pts = railways[j].points;
          const pStart = pts[0];
          const pEnd = pts[pts.length - 1];
          if (Math.hypot(pStart[0] - tail[0], pStart[1] - tail[1]) < 18) {
            chain.push(...pts.slice(1));
            usedRw[j] = 1;
            extended = true;
            break;
          }
          if (Math.hypot(pEnd[0] - tail[0], pEnd[1] - tail[1]) < 18) {
            chain.push(...pts.slice(0, -1).reverse());
            usedRw[j] = 1;
            extended = true;
            break;
          }
          if (Math.hypot(pEnd[0] - head[0], pEnd[1] - head[1]) < 18) {
            chain.unshift(...pts.slice(0, -1));
            usedRw[j] = 1;
            extended = true;
            break;
          }
          if (Math.hypot(pStart[0] - head[0], pStart[1] - head[1]) < 18) {
            chain.unshift(...pts.slice(1).reverse());
            usedRw[j] = 1;
            extended = true;
            break;
          }
        }
      }
      stitchedRailways.push({ ...railways[i], points: chain });
    }

    const validTracks = stitchedRailways
      .map((rw) => {
        const cumDist: number[] = [0];
        for (let i = 1; i < rw.points.length; i++) {
          cumDist.push(
            cumDist[i - 1] + Math.hypot(rw.points[i][0] - rw.points[i - 1][0], rw.points[i][1] - rw.points[i - 1][1]),
          );
        }
        return { rw, cumDist, totalLen: cumDist[cumDist.length - 1] || 0 };
      })
      .filter((t) => t.totalLen >= 45)
      .sort((a, b) => b.totalLen - a.totalLen)
      .slice(0, 6);

    validTracks.forEach((tr, idx) => {
      const kind: TrainKind = tr.rw.kind === 'subway' || tr.rw.kind === 'light_rail' || tr.rw.kind === 'tram'
        ? 'metro'
        : trainCycle[idx % trainCycle.length];

      const trainGrp = new THREE.Group();
      const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.14, metalness: 0.85 });
      const bogieMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, metalness: 0.55 });
      const carLen = kind === 'goods' ? 8.2 : 9.4;
      const carCount = kind === 'metro' ? 3 : 4;
      const gap = 0.65;
      const bodyColor =
        kind === 'vande-bharat'
          ? 0xf8fafc
          : kind === 'metro'
            ? 0xe2e8f0
            : kind === 'passenger'
              ? 0x1d4ed8
              : 0x991b1b;
      const stripeColor =
        kind === 'vande-bharat'
          ? 0xf97316
          : kind === 'metro'
            ? 0x06b6d4
            : kind === 'passenger'
              ? 0xfde68a
              : 0xfacc15;
      const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.36, metalness: 0.32 });
      const stripeMat = new THREE.MeshStandardMaterial({ color: stripeColor, roughness: 0.38, metalness: 0.25 });
      const freightColors = [0x0284c7, 0x059669, 0xd97706, 0x475569];

      for (let c = 0; c < carCount; c++) {
        const zOff = (c - (carCount - 1) * 0.5) * (carLen + gap);
        const coach = new THREE.Group();
        coach.position.z = zOff;

        const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.55, carLen - 0.2), bogieMat);
        chassis.position.y = 0.55;
        coach.add(chassis);

        if (kind === 'goods' && c > 0) {
          const box = new THREE.Mesh(
            new THREE.BoxGeometry(2.65, 2.3, carLen - 0.4),
            new THREE.MeshStandardMaterial({ color: freightColors[c % freightColors.length], roughness: 0.65 }),
          );
          box.position.y = 1.98;
          box.castShadow = true;
          coach.add(box);
        } else {
          const body = new THREE.Mesh(new THREE.BoxGeometry(2.72, 2.45, carLen), bodyMat);
          body.position.y = 2.02;
          body.castShadow = true;
          coach.add(body);

          const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.78, 0.34, carLen + 0.04), stripeMat);
          stripe.position.y = 1.6;
          coach.add(stripe);

          const win = new THREE.Mesh(new THREE.BoxGeometry(2.76, 0.78, carLen - 1.1), glassMat);
          win.position.y = 2.38;
          coach.add(win);

          if (c === 0 && (kind === 'vande-bharat' || kind === 'metro')) {
            const nose = new THREE.Mesh(new THREE.ConeGeometry(1.42, 3.2, 6).rotateX(-Math.PI / 2), bodyMat);
            nose.position.set(0, 1.85, -carLen * 0.5 - 1.35);
            nose.scale.set(0.95, 0.85, 1);
            coach.add(nose);
          }
        }
        trainGrp.add(coach);
      }

      this.landmarkAnimGroup.add(trainGrp);

      // Compute station stop distances along this track
      const stationDists: number[] = [];
      for (const [sx, sz] of stationPoints) {
        let bestD = Infinity;
        let bestTrackDist = -1;
        for (let i = 1; i < tr.rw.points.length; i++) {
          const [ax, az] = tr.rw.points[i - 1];
          const [bx, bz] = tr.rw.points[i];
          const dx = bx - ax;
          const dz = bz - az;
          const segLen = Math.hypot(dx, dz) || 1;
          const t = Math.max(0, Math.min(1, ((sx - ax) * dx + (sz - az) * dz) / (segLen * segLen)));
          const d = Math.hypot(sx - (ax + dx * t), sz - (az + dz * t));
          if (d < bestD) {
            bestD = d;
            bestTrackDist = tr.cumDist[i - 1] + t * segLen;
          }
        }
        if (bestD < 38 && bestTrackDist > 18 && bestTrackDist < tr.totalLen - 18) {
          stationDists.push(bestTrackDist);
        }
      }

      this.trains.push({
        group: trainGrp,
        kind,
        path: tr.rw.points,
        cumDist: tr.cumDist,
        totalLen: tr.totalLen,
        dist: tr.totalLen * (0.18 + (idx * 0.21) % 0.6),
        dir: idx % 2 === 0 ? 1 : -1,
        speed: kind === 'vande-bharat' ? 18 : kind === 'metro' ? 14 : kind === 'goods' ? 8.5 : 13,
        maxSpeed: kind === 'vande-bharat' ? 20 : kind === 'metro' ? 15 : kind === 'goods' ? 9.5 : 14,
        length: carCount * (carLen + gap),
        pauseTimer: 0,
        lastStationIdx: -1,
        stationDists,
      });
    });

    unitBox.dispose();
  }

  private buildJunctionSignals(roads: StreetRoad[], focusLocalX = 0, focusLocalZ = 0): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.72 });
    const housingMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6, metalness: 0.4 });
    const zebraMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.94,
      polygonOffset: true,
      polygonOffsetFactor: -9,
      polygonOffsetUnits: -9,
    });

    const nodeHits = new Map<string, { x: number; z: number; roads: { dx: number; dz: number; w: number; name?: string }[] }>();
    for (const r of roads) {
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      for (let i = 0; i < r.points.length; i++) {
        const [px, pz] = r.points[i];
        const key = `${Math.round(px / 7)}:${Math.round(pz / 7)}`;
        let entry = nodeHits.get(key);
        if (!entry) {
          entry = { x: px, z: pz, roads: [] };
          nodeHits.set(key, entry);
        }
        if (i < r.points.length - 1) {
          const dx = r.points[i + 1][0] - px;
          const dz = r.points[i + 1][1] - pz;
          const l = Math.hypot(dx, dz);
          if (l > 6) entry.roads.push({ dx: dx / l, dz: dz / l, w: r.width, name: r.name });
        }
        if (i > 0) {
          const dx = r.points[i - 1][0] - px;
          const dz = r.points[i - 1][1] - pz;
          const l = Math.hypot(dx, dz);
          if (l > 6) entry.roads.push({ dx: dx / l, dz: dz / l, w: r.width, name: r.name });
        }
      }
    }

    const placedJunctions: [number, number][] = [];
    let signalCount = 0;

    const placeSignalNode = (node: { x: number; z: number; roads: { dx: number; dz: number; w: number; name?: string }[] }) => {
      if (placedJunctions.some(([ox, oz]) => Math.hypot(ox - node.x, oz - node.z) < 70)) return;
      placedJunctions.push([node.x, node.z]);
      signalCount += 1;

      // Pick up to 2 crossing arms
      const arms = node.roads.slice(0, 2);
      arms.forEach((arm, idx) => {
        const phase: 'A' | 'B' = idx === 0 ? 'A' : 'B';
        const roadW = Math.max(5.5, Math.min(10.5, arm.w));
        const perpX = -arm.dz;
        const perpZ = arm.dx;
        const yaw = Math.atan2(arm.dx, arm.dz);

        // Zebra crossing bars directly across the junction arm
        const zCenterX = node.x + arm.dx * 7.2;
        const zCenterZ = node.z + arm.dz * 7.2;
        const barGeom = new THREE.PlaneGeometry(0.55, 2.7);
        barGeom.rotateX(-Math.PI / 2);
        const barCount = Math.max(4, Math.floor(roadW / 1.05));
        for (let b = 0; b < barCount; b++) {
          const off = ((b - (barCount - 1) * 0.5) * roadW) / barCount;
          const bar = new THREE.Mesh(barGeom, zebraMat);
          bar.position.set(zCenterX + perpX * off, ZEBRA_Y, zCenterZ + perpZ * off);
          bar.rotation.y = yaw;
          bar.renderOrder = 8;
          this.contentGroup.add(bar);
        }

        // 3D Traffic light pole + red/yellow/green lamps
        const poleX = zCenterX + perpX * (roadW * 0.56 + 1.15);
        const poleZ = zCenterZ + perpZ * (roadW * 0.56 + 1.15);

        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.2, 8), poleMat);
        pole.position.set(poleX, 2.6, poleZ);
        pole.castShadow = true;
        this.contentGroup.add(pole);

        const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.65, 0.42), housingMat);
        box.position.set(poleX, 4.9, poleZ);
        box.rotation.y = yaw;
        this.contentGroup.add(box);

        const redMat = new THREE.MeshStandardMaterial({
          color: 0xef4444,
          emissive: 0xef4444,
          emissiveIntensity: 0.2,
        });
        const yellowMat = new THREE.MeshStandardMaterial({
          color: 0xfacc15,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.2,
        });
        const greenMat = new THREE.MeshStandardMaterial({
          color: 0x22c55e,
          emissive: 0x10b981,
          emissiveIntensity: 0.2,
        });

        const bulbGeom = new THREE.SphereGeometry(0.19, 10, 10);
        const lampGroup = new THREE.Group();
        lampGroup.position.set(poleX, 4.9, poleZ);
        lampGroup.rotation.y = yaw;

        const rBulb = new THREE.Mesh(bulbGeom, redMat);
        rBulb.position.set(0, 0.5, 0.21);
        const yBulb = new THREE.Mesh(bulbGeom, yellowMat);
        yBulb.position.set(0, 0, 0.21);
        const gBulb = new THREE.Mesh(bulbGeom, greenMat);
        gBulb.position.set(0, -0.5, 0.21);
        lampGroup.add(rBulb, yBulb, gBulb);
        this.contentGroup.add(lampGroup);

        this.signalVisuals.push({ phase, redMat, yellowMat, greenMat });

        // Stop line approaching junction
        this.signalStops.push({
          x: node.x + arm.dx * 10.5,
          z: node.z + arm.dz * 10.5,
          approachX: -arm.dx,
          approachZ: -arm.dz,
          phase,
          intersectionX: node.x,
          intersectionZ: node.z,
          roadName: arm.name,
        });
      });
    };

    // ONLY place traffic lights at genuine multi-way junctions (at least 3 distinct road directions >= 35 deg apart!)
    const countDistinctDirections = (arms: { dx: number; dz: number }[]): number => {
      const angles: number[] = [];
      for (const a of arms) {
        const ang = Math.atan2(a.dz, a.dx);
        const dup = angles.some((old) => {
          let d = Math.abs(ang - old);
          if (d > Math.PI) d = Math.PI * 2 - d;
          return d < 0.62; // ~35 deg
        });
        if (!dup) angles.push(ang);
      }
      return angles.length;
    };

    const sortedNodes = Array.from(nodeHits.values())
      .filter((n) => n.roads.length >= 3 && countDistinctDirections(n.roads) >= 3)
      .sort((a, b) => Math.hypot(a.x - focusLocalX, a.z - focusLocalZ) - Math.hypot(b.x - focusLocalX, b.z - focusLocalZ));

    for (const node of sortedNodes) {
      if (signalCount >= 8) break;
      placeSignalNode(node);
    }
  }

  /**
   * Builds subtle roadside Speed Cameras (radar pole + camera box + limit sign) along main roads.
   * Triggers SMS notifications in Messages ONLY (NO fines, NO artificial speed limiter).
   */
  private buildSpeedCameras(roads: StreetRoad[]): void {
    this.speedCameras = [];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.72 });
    const camMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.65 });
    const lensMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.6 });

    let idx = 0;
    for (const r of roads) {
      if ((r.tier !== 'highway' && r.tier !== 'secondary') || r.points.length < 2) continue;
      if (this.speedCameras.length >= 6) break;
      for (let i = 1; i < r.points.length; i++) {
        const [x0, z0] = r.points[i - 1];
        const [x1, z1] = r.points[i];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        if (len < 65) continue;

        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        if (this.speedCameras.some((c) => Math.hypot(c.x - mx, c.z - mz) < 220)) continue;

        const perpX = -dz / len;
        const perpZ = dx / len;
        const side = idx % 2 === 0 ? 1 : -1;
        const off = Math.max(4.5, r.width * 0.58) + 2.2;
        const cx = mx + perpX * side * off;
        const cz = mz + perpZ * side * off;
        const limitKmh = r.tier === 'highway' ? 80 : 60;
        const yaw = Math.atan2(dx, dz);

        const grp = new THREE.Group();
        grp.position.set(cx, 0, cz);
        grp.rotation.y = yaw;

        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.4, 8), poleMat);
        pole.position.y = 2.2;
        pole.castShadow = true;
        grp.add(pole);

        const box = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.34, 0.56), camMat);
        box.position.set(0, 4.4, 0);
        grp.add(box);

        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.11, 10), lensMat);
        lens.position.set(0, 4.4, -0.29);
        lens.rotation.y = Math.PI;
        grp.add(lens);

        // Clean circular speed-limit plate
        const cv = document.createElement('canvas');
        cv.width = 128;
        cv.height = 128;
        const ctx = cv.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(64, 64, 58, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#dc2626';
          ctx.lineWidth = 12;
          ctx.stroke();
          ctx.fillStyle = '#0f172a';
          ctx.font = '800 46px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(limitKmh), 64, 67);
        }
        const tex = new THREE.CanvasTexture(cv);
        tex.colorSpace = THREE.SRGBColorSpace;
        const sign = new THREE.Mesh(
          new THREE.CircleGeometry(0.52, 20),
          new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4, side: THREE.DoubleSide }),
        );
        sign.position.set(0, 3.25, -0.1);
        grp.add(sign);

        this.contentGroup.add(grp);
        this.speedCameras.push({
          id: `cam-${idx}`,
          x: mx,
          z: mz,
          limitKmh,
          roadName: r.name || (r.tier === 'highway' ? 'Highway Corridor' : 'Main Street'),
        });
        idx += 1;
        break;
      }
    }
  }

  /**
   * Builds roadside Bus Stop shelters (zero people/passengers!) spaced cleanly along main roads
   * so buses pause briefly and players can run Ordinary / Limited Stop / Private Express bus routes.
   */
  private buildBusStops(roads: StreetRoad[]): void {
    this.busStops = [];
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.38, metalness: 0.55 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.32, metalness: 0.45 });
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.78 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.36,
      roughness: 0.12,
      side: THREE.DoubleSide,
    });

    const boardCanvas = document.createElement('canvas');
    boardCanvas.width = 256;
    boardCanvas.height = 80;
    const bctx = boardCanvas.getContext('2d');
    if (bctx) {
      // Authentic KSRTC / Kerala Bus Stop yellow & red/blue signboard
      bctx.fillStyle = this.zone === 'india' ? '#b91c1c' : '#0f172a';
      bctx.fillRect(0, 0, 256, 80);
      bctx.strokeStyle = this.zone === 'india' ? '#facc15' : '#38bdf8';
      bctx.lineWidth = 6;
      bctx.strokeRect(4, 4, 248, 72);
      bctx.fillStyle = '#f8fafc';
      bctx.font = '800 24px "Plus Jakarta Sans", sans-serif';
      bctx.textAlign = 'center';
      bctx.textBaseline = 'middle';
      bctx.fillText(this.zone === 'india' ? 'KSRTC BUS STOP' : 'BUS STOP', 128, 42);
    }
    const boardTex = new THREE.CanvasTexture(boardCanvas);
    boardTex.colorSpace = THREE.SRGBColorSpace;
    const boardMat = new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.4 });

    const stopSuffixes = ['Junction', 'Market', 'Hospital', 'College', 'Beach Road', 'Central', 'Bypass', 'Depot'];
    let count = 0;

    const addStopAt = (r: StreetRoad, x0: number, z0: number, x1: number, z1: number, t: number) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz) || 1;
      const rx = x0 + dx * t;
      const rz = z0 + dz * t;
      if (this.busStops.some((b) => Math.hypot(b.x - rx, b.z - rz) < 165)) return;

      const perpX = -dz / len;
      const perpZ = dx / len;
      const side = count % 2 === 0 ? 1 : -1;
      const offset = Math.max(4.4, r.width * 0.58) + 2.6;
      const sx = rx + perpX * side * offset;
      const sz = rz + perpZ * side * offset;
      const yaw = Math.atan2(dx, dz) + (side > 0 ? Math.PI / 2 : -Math.PI / 2);

      const grp = new THREE.Group();
      grp.position.set(sx, 0, sz);
      grp.rotation.y = yaw;

      // Platform slab
      const base = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.16, 2.2), new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.9 }));
      base.position.y = 0.08;
      grp.add(base);

      // Shelter columns + blue canopy roof
      for (const px of [-2.2, 2.2]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.6, 8), frameMat);
        col.position.set(px, 1.38, -0.78);
        col.castShadow = true;
        grp.add(col);
      }
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.16, 2.0), roofMat);
      canopy.position.set(0, 2.7, 0);
      canopy.castShadow = true;
      grp.add(canopy);

      const backGlass = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 2.1), glassMat);
      backGlass.position.set(0, 1.38, -0.78);
      grp.add(backGlass);

      const bench = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 0.48), benchMat);
      bench.position.set(0, 0.62, -0.35);
      grp.add(bench);

      const sign = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.65, 0.12), boardMat);
      sign.position.set(0, 3.12, 0.72);
      grp.add(sign);

      this.contentGroup.add(grp);
      const baseName = r.name || stopSuffixes[count % stopSuffixes.length];
      this.busStops.push({
        id: `stop-${count}`,
        name: `${baseName.slice(0, 16)} ${stopSuffixes[count % stopSuffixes.length]}`,
        x: rx,
        z: rz,
        roadName: r.name || 'Main Road',
        isMajor: r.tier === 'highway' || count % 2 === 0,
        yaw,
      });
      count += 1;
    };

    for (const r of roads) {
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      if (count >= 8) break;
      for (let i = 1; i < r.points.length; i++) {
        const [x0, z0] = r.points[i - 1];
        const [x1, z1] = r.points[i];
        if (Math.hypot(x1 - x0, z1 - z0) < 28) continue;
        addStopAt(r, x0, z0, x1, z1, 0.5);
        if (count >= 8) break;
      }
    }
  }

  private createSymbolSignboardMesh(symbol: BuildingSymbolKind | 'place', label: string, sub?: string): THREE.Group {
    const grp = new THREE.Group();
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = symbol === 'place' ? '#065f46' : '#0f172a';
      ctx.fillRect(0, 0, 384, 128);
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 6;
      ctx.strokeRect(5, 5, 374, 118);

      drawMapSymbol(ctx, symbol, 54, 64, 30);

      drawFullNameOnBoard(ctx, label, 102, sub ? 50 : 66, 260, sub ? 66 : 92, '#ffffff', {
        align: 'left',
        startSize: 28,
        minSize: 13,
        maxLines: sub ? 2 : 3,
        weight: '800',
      });
      if (sub) {
        drawFullNameOnBoard(ctx, sub, 102, 98, 260, 28, '#bae6fd', {
          align: 'left',
          startSize: 16,
          minSize: 11,
          maxLines: 1,
          weight: '600',
        });
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 2;

    const frontMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42 });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.4 });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.55, metalness: 0.68 });

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 3.8, 6), poleMat);
    pole.position.y = 1.9;
    grp.add(pole);

    const panel = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.48, 0.12), [
      sideMat, sideMat, sideMat, sideMat, frontMat, frontMat,
    ]);
    panel.position.y = 3.95;
    grp.add(panel);
    return grp;
  }

  /**
   * Places crisp yellow/green/blue Highway Shield signboards (SH1, SH85, NH66, MDR, MC, etc.)
   * along real OSM roads with FULL wrapped names and yellow highway milestone posts.
   */
  private buildHighwayShieldBoards(roads: StreetRoad[]): void {
    const placed: [number, number][] = [];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.45, metalness: 0.72 });
    const sideMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.35 });
    const postGeo = new THREE.CylinderGeometry(0.06, 0.08, 3.6, 6);
    const boardGeo = new THREE.BoxGeometry(2.9, 1.42, 0.12);
    const codeRegex = /\b(NH|SH|MDR|AH|MC|E|M|I|US|SR|A|B)[-\s]?\d{1,4}\b|\bMDR\b/i;

    let count = 0;
    for (const r of roads) {
      if (count >= 24) break;
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      const rawRef = r.ref?.trim() || (r.name && codeRegex.test(r.name) ? r.name.match(codeRegex)?.[0] : undefined);
      if (!rawRef && r.tier !== 'highway') continue;
      const cleanCode = rawRef
        ? rawRef.split(/[;,/]/)[0].trim().toUpperCase()
        : (r.name ? r.name.split(/\s+/)[0].toUpperCase() : 'HWY');
      if (!cleanCode) continue;

      const midIdx = Math.floor(r.points.length * 0.5);
      const pA = r.points[Math.max(0, midIdx - 1)];
      const pB = r.points[Math.min(r.points.length - 1, midIdx)];
      const dx = pB[0] - pA[0];
      const dz = pB[1] - pA[1];
      const segLen = Math.hypot(dx, dz) || 1;
      const tx = dx / segLen;
      const tz = dz / segLen;
      const rx = -tz;
      const rz = tx;
      const sx = pB[0] + rx * (r.width * 0.5 + 2.5);
      const sz = pB[1] + rz * (r.width * 0.5 + 2.5);
      if (placed.some(([ox, oz]) => Math.hypot(ox - sx, oz - sz) < 62)) continue;
      placed.push([sx, sz]);

      const isNH = /^NH|^E\d/i.test(cleanCode);
      const isSH = /^SH|^MC/i.test(cleanCode) || (!rawRef && r.tier === 'highway');
      const bgColor = isNH ? '#15803d' : isSH ? '#facc15' : '#1d4ed8';
      const fgColor = isSH ? '#0f172a' : '#ffffff';
      const borderColor = isSH ? '#0f172a' : '#f8fafc';

      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 152;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, 320, 152);
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 10;
        ctx.strokeRect(8, 8, 304, 136);

        const subName = r.name && r.name.toUpperCase() !== cleanCode ? r.name : '';
        drawFullNameOnBoard(ctx, cleanCode, 160, subName ? 52 : 76, 276, subName ? 64 : 104, fgColor, {
          align: 'center',
          startSize: 52,
          minSize: 24,
          maxLines: 1,
          weight: '900',
        });
        if (subName) {
          drawFullNameOnBoard(ctx, subName, 160, 110, 276, 48, fgColor, {
            align: 'center',
            startSize: 22,
            minSize: 12,
            maxLines: 2,
            weight: '700',
          });
        }
      }

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 2;
      const frontMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.36, metalness: 0.12 });

      const grp = new THREE.Group();
      const postL = new THREE.Mesh(postGeo, poleMat);
      postL.position.set(-1.05, 1.8, 0);
      const postR = new THREE.Mesh(postGeo, poleMat);
      postR.position.set(1.05, 1.8, 0);
      grp.add(postL, postR);

      const board = new THREE.Mesh(boardGeo, [
        sideMat, sideMat, sideMat, sideMat, frontMat, frontMat,
      ]);
      board.position.y = 3.7;
      grp.add(board);

      grp.position.set(sx, 0, sz);
      grp.rotation.y = Math.atan2(tx, tz);
      this.contentGroup.add(grp);
      count += 1;
    }
  }

  /**
   * Standing Yellow Road Warning Triangles/Diamonds & Zone Signs along real roads:
   * Sharp Curves, Crossroads/Junctions, Zebra/Pedestrian Crossings, School Zones,
   * Hospital Zones, Railway Level Crossings, Speed Breakers & Yellow Highway Milestones!
   * Uses only 8 shared cached CanvasTextures so GPU memory impact is near zero.
   */
  private buildRoadWarningSigns(
    roads: StreetRoad[],
    buildings: StreetBuilding[],
    railways: { points: [number, number][]; kind: string; name?: string; isBridge: boolean }[],
  ): void {
    type WarnKind = 'curve-left' | 'curve-right' | 'junction' | 'crossing' | 'school' | 'hospital' | 'rail' | 'bump';
    const makeWarnMat = (kind: WarnKind): THREE.MeshStandardMaterial => {
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 160;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, 160, 160);
        if (kind === 'hospital') {
          ctx.fillStyle = '#1d4ed8';
          ctx.fillRect(8, 8, 144, 144);
          ctx.strokeStyle = '#f8fafc';
          ctx.lineWidth = 8;
          ctx.strokeRect(12, 12, 136, 136);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(36, 26, 88, 72);
          ctx.fillStyle = '#dc2626';
          ctx.fillRect(70, 36, 20, 52);
          ctx.fillRect(54, 52, 52, 20);
          ctx.fillStyle = '#ffffff';
          ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('HOSPITAL', 80, 128);
        } else {
          // Bright Kerala / Indian Highway Yellow Warning Diamond with bold border
          ctx.save();
          ctx.fillStyle = '#facc15';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.moveTo(80, 12);
          ctx.lineTo(148, 80);
          ctx.lineTo(80, 148);
          ctx.lineTo(12, 80);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = '#b91c1c';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(80, 22);
          ctx.lineTo(138, 80);
          ctx.lineTo(80, 138);
          ctx.lineTo(22, 80);
          ctx.closePath();
          ctx.stroke();
          ctx.restore();

          ctx.strokeStyle = '#0f172a';
          ctx.fillStyle = '#0f172a';
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';

          if (kind === 'curve-left' || kind === 'curve-right') {
            ctx.save();
            if (kind === 'curve-left') {
              ctx.translate(160, 0);
              ctx.scale(-1, 1);
            }
            ctx.lineWidth = 10;
            ctx.beginPath();
            ctx.moveTo(64, 114);
            ctx.lineTo(64, 80);
            ctx.quadraticCurveTo(64, 58, 96, 58);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(92, 42);
            ctx.lineTo(114, 58);
            ctx.lineTo(92, 74);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          } else if (kind === 'junction') {
            ctx.lineWidth = 12;
            ctx.beginPath();
            ctx.moveTo(80, 44);
            ctx.lineTo(80, 116);
            ctx.moveTo(44, 80);
            ctx.lineTo(116, 80);
            ctx.stroke();
          } else if (kind === 'crossing') {
            for (const x of [48, 66, 84, 102]) {
              ctx.fillRect(x, 76, 10, 34);
            }
            ctx.beginPath();
            ctx.arc(80, 52, 9, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillRect(72, 62, 16, 12);
          } else if (kind === 'school') {
            ctx.beginPath();
            ctx.arc(68, 52, 8, 0, Math.PI * 2);
            ctx.arc(95, 58, 7, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillRect(60, 62, 16, 26);
            ctx.fillRect(88, 66, 14, 22);
            ctx.font = '900 18px "Plus Jakarta Sans", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('SCHOOL', 80, 112);
          } else if (kind === 'rail') {
            ctx.lineWidth = 8;
            ctx.beginPath();
            ctx.moveTo(46, 54);
            ctx.lineTo(114, 106);
            ctx.moveTo(114, 54);
            ctx.lineTo(46, 106);
            ctx.stroke();
            ctx.font = '900 16px "Plus Jakarta Sans", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('RAIL', 80, 126);
          } else if (kind === 'bump') {
            ctx.beginPath();
            ctx.moveTo(36, 98);
            ctx.quadraticCurveTo(80, 44, 124, 98);
            ctx.closePath();
            ctx.fill();
            ctx.fillRect(36, 98, 88, 8);
          }
        }
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 2;
      return new THREE.MeshStandardMaterial({
        map: tex,
        transparent: kind !== 'hospital',
        alphaTest: 0.25,
        side: THREE.DoubleSide,
        roughness: 0.38,
      });
    };

    const mats: Record<WarnKind, THREE.MeshStandardMaterial> = {
      'curve-left': makeWarnMat('curve-left'),
      'curve-right': makeWarnMat('curve-right'),
      junction: makeWarnMat('junction'),
      crossing: makeWarnMat('crossing'),
      school: makeWarnMat('school'),
      hospital: makeWarnMat('hospital'),
      rail: makeWarnMat('rail'),
      bump: makeWarnMat('bump'),
    };
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.5, metalness: 0.7 });
    const poleGeo = new THREE.CylinderGeometry(0.055, 0.075, 3.1, 6);
    const panelGeo = new THREE.PlaneGeometry(1.45, 1.45);
    const mileGeo = new THREE.BoxGeometry(0.45, 0.92, 0.28);
    const mileYellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55 });
    const mileWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });

    const placed: [number, number][] = [];
    let totalPlaced = 0;

    const addSign = (kind: WarnKind, x: number, z: number, yaw: number, minGap = 30) => {
      if (totalPlaced >= 46) return;
      if (placed.some(([ox, oz]) => Math.hypot(ox - x, oz - z) < minGap)) return;
      placed.push([x, z]);
      const grp = new THREE.Group();
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 1.55;
      const plate = new THREE.Mesh(panelGeo, mats[kind]);
      plate.position.y = 3.05;
      grp.add(pole, plate);
      grp.position.set(x, 0, z);
      grp.rotation.y = yaw;
      this.contentGroup.add(grp);
      totalPlaced++;
    };

    // 1. Sharp bends / curves & yellow highway milestone posts
    const mileMatricesYellow: THREE.Matrix4[] = [];
    const mileMatricesWhite: THREE.Matrix4[] = [];
    const mDummy = new THREE.Object3D();

    for (const r of roads) {
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      const sideOff = r.width * 0.5 + 2.3;

      for (let i = 1; i < r.points.length - 1; i++) {
        const p0 = r.points[i - 1];
        const p1 = r.points[i];
        const p2 = r.points[i + 1];
        const dx1 = p1[0] - p0[0];
        const dz1 = p1[1] - p0[1];
        const dx2 = p2[0] - p1[0];
        const dz2 = p2[1] - p1[1];
        const l1 = Math.hypot(dx1, dz1);
        const l2 = Math.hypot(dx2, dz2);
        if (l1 < 8 || l2 < 8) continue;
        const ux1 = dx1 / l1;
        const uz1 = dz1 / l1;
        const ux2 = dx2 / l2;
        const uz2 = dz2 / l2;
        const dot = Math.max(-1, Math.min(1, ux1 * ux2 + uz1 * uz2));
        const angleDeg = (Math.acos(dot) * 180) / Math.PI;
        if (angleDeg >= 30 && angleDeg <= 135) {
          const cross = ux1 * uz2 - uz1 * ux2;
          const sx = p1[0] - uz1 * sideOff;
          const sz = p1[1] + ux1 * sideOff;
          addSign(cross > 0 ? 'curve-right' : 'curve-left', sx, sz, Math.atan2(ux1, uz1), 38);
        }
      }

      // Yellow-top concrete highway milestone posts along highways & secondary roads
      if ((r.tier === 'highway' || r.tier === 'secondary') && mileMatricesWhite.length < 48) {
        let acc = 0;
        for (let i = 1; i < r.points.length && mileMatricesWhite.length < 48; i++) {
          const [x0, z0] = r.points[i - 1];
          const [x1, z1] = r.points[i];
          const dx = x1 - x0;
          const dz = z1 - z0;
          const len = Math.hypot(dx, dz);
          if (len < 10) continue;
          acc += len;
          if (acc >= 68) {
            acc = 0;
            const nx = -dz / len;
            const nz = dx / len;
            const mx = x1 + nx * (r.width * 0.5 + 1.9);
            const mz = z1 + nz * (r.width * 0.5 + 1.9);
            const yaw = Math.atan2(dx, dz);
            mDummy.position.set(mx, 0.36, mz);
            mDummy.rotation.set(0, yaw, 0);
            mDummy.scale.set(1, 0.72, 1);
            mDummy.updateMatrix();
            mileMatricesWhite.push(mDummy.matrix.clone());
            mDummy.position.set(mx, 0.84, mz);
            mDummy.scale.set(1.02, 0.34, 1.02);
            mDummy.updateMatrix();
            mileMatricesYellow.push(mDummy.matrix.clone());
          }
        }
      }
    }

    if (mileMatricesWhite.length > 0) {
      const mw = new THREE.InstancedMesh(mileGeo, mileWhiteMat, mileMatricesWhite.length);
      const my = new THREE.InstancedMesh(mileGeo, mileYellowMat, mileMatricesYellow.length);
      for (let i = 0; i < mileMatricesWhite.length; i++) {
        mw.setMatrixAt(i, mileMatricesWhite[i]);
        my.setMatrixAt(i, mileMatricesYellow[i]);
      }
      mw.instanceMatrix.needsUpdate = true;
      my.instanceMatrix.needsUpdate = true;
      this.contentGroup.add(mw, my);
    }

    // 2. School & Hospital & Speed Breaker roadside warning signs near real buildings
    for (const b of buildings) {
      if (totalPlaced >= 46) break;
      const isSchool = b.kind === 'school' || b.symbolKind === 'school';
      const isHospital = b.kind === 'hospital' || b.symbolKind === 'hospital';
      if (!isSchool && !isHospital) continue;
      const cx = b.points.reduce((a, p) => a + p[0], 0) / b.points.length;
      const cz = b.points.reduce((a, p) => a + p[1], 0) / b.points.length;
      let bestDist = Infinity;
      let sx = cx;
      let sz = cz;
      let yaw = 0;
      for (const r of roads) {
        if (r.tier === 'footpath' || r.points.length < 2) continue;
        for (let i = 1; i < r.points.length; i++) {
          const [x0, z0] = r.points[i - 1];
          const [x1, z1] = r.points[i];
          const dx = x1 - x0;
          const dz = z1 - z0;
          const ls = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((cx - x0) * dx + (cz - z0) * dz) / ls));
          const px = x0 + t * dx;
          const pz = z0 + t * dz;
          const d = Math.hypot(cx - px, cz - pz);
          if (d < bestDist && d < 55) {
            bestDist = d;
            const len = Math.sqrt(ls);
            sx = px + (-dz / len) * (r.width * 0.5 + 2.2);
            sz = pz + (dx / len) * (r.width * 0.5 + 2.2);
            yaw = Math.atan2(dx, dz);
          }
        }
      }
      if (bestDist < 55) {
        addSign(isSchool ? 'school' : 'hospital', sx, sz, yaw, 28);
        if (isSchool) addSign('bump', sx + Math.sin(yaw) * 14, sz + Math.cos(yaw) * 14, yaw, 12);
      }
    }

    // 3. Railway Crossing ahead warning signs
    for (const rw of railways) {
      if (totalPlaced >= 46 || rw.points.length < 2) continue;
      for (let ri = 1; ri < rw.points.length; ri++) {
        const [rx0, rz0] = rw.points[ri - 1];
        const [rx1, rz1] = rw.points[ri];
        for (const r of roads) {
          if (r.tier === 'footpath' || r.points.length < 2) continue;
          for (let i = 1; i < r.points.length; i++) {
            const [x0, z0] = r.points[i - 1];
            const [x1, z1] = r.points[i];
            const mx = (x0 + x1) * 0.5;
            const mz = (z0 + z1) * 0.5;
            const rdx = rx1 - rx0;
            const rdz = rz1 - rz0;
            const rls = rdx * rdx + rdz * rdz || 1;
            const rt = Math.max(0, Math.min(1, ((mx - rx0) * rdx + (mz - rz0) * rdz) / rls));
            const dist = Math.hypot(mx - (rx0 + rt * rdx), mz - (rz0 + rt * rdz));
            if (dist < 18) {
              const dx = x1 - x0;
              const dz = z1 - z0;
              const len = Math.hypot(dx, dz) || 1;
              addSign(
                'rail',
                mx + (-dz / len) * (r.width * 0.5 + 2.4),
                mz + (dx / len) * (r.width * 0.5 + 2.4),
                Math.atan2(dx, dz),
                32,
              );
            }
          }
        }
      }
    }

    // 4. Junction & Zebra Crossing yellow warning boards from existing traffic signals
    for (let s = 0; s < this.signalStops.length && totalPlaced < 46; s++) {
      const sig = this.signalStops[s];
      const yaw = Math.atan2(sig.approachX, sig.approachZ);
      addSign(s % 2 === 0 ? 'junction' : 'crossing', sig.x - sig.approachX * 14, sig.z - sig.approachZ * 14, yaw, 34);
    }
  }

  private buildPoiSignboards(data: StreetWorldData): void {
    const placed: [number, number][] = [];
    let placeCount = 0;
    let poiCount = 0;

    // 1. Standing 3D Place Name boards for EVERY real OSM place node on the map!
    for (const p of data.places) {
      if (placeCount >= 40) break;
      if (placed.some(([ox, oz]) => Math.hypot(ox - p.x, oz - p.z) < 22)) continue;
      placed.push([p.x, p.z]);
      const board = this.createSymbolSignboardMesh('place', p.name, p.localName);
      board.position.set(p.x, 0, p.z);
      this.contentGroup.add(board);
      placeCount += 1;
    }

    // 2. Standing 3D Symbol Boards for real map POIs (police, hospital, fuel, school, bank, worship, station, etc.)
    for (const b of data.buildings) {
      if (poiCount >= 52) break;
      if (!b.symbolKind || b.symbolKind === 'house' || b.symbolKind === 'apartments') continue;
      if (!b.name && !b.osmTypeLabel && b.symbolKind !== 'police' && b.symbolKind !== 'hospital' && b.symbolKind !== 'fuel') {
        continue;
      }
      const cx = b.points.reduce((acc, pt) => acc + pt[0], 0) / b.points.length;
      const cz = b.points.reduce((acc, pt) => acc + pt[1], 0) / b.points.length;
      if (placed.some(([ox, oz]) => Math.hypot(ox - cx, oz - cz) < 18)) continue;
      placed.push([cx, cz]);

      const board = this.createSymbolSignboardMesh(
        b.symbolKind,
        b.name || b.osmTypeLabel || b.symbolKind.toUpperCase(),
        b.name ? b.osmTypeLabel : b.symbolKind.toUpperCase(),
      );
      board.position.set(cx, 0, cz);
      this.contentGroup.add(board);
      poiCount += 1;
    }

    // 3. Standing 3D Road Name signboards along named roads
    let roadBoardCount = 0;
    const seenRoadNames = new Set<string>();
    for (const r of data.roads) {
      if (roadBoardCount >= 18) break;
      if (!r.name || r.tier === 'footpath' || r.points.length < 2) continue;
      const rKey = r.name.toLowerCase();
      if (seenRoadNames.has(rKey)) continue;
      const midIdx = Math.floor(r.points.length / 2);
      const p0 = r.points[Math.max(0, midIdx - 1)];
      const p1 = r.points[Math.min(r.points.length - 1, midIdx)];
      const rx = (p0[0] + p1[0]) * 0.5;
      const rz = (p0[1] + p1[1]) * 0.5;
      const dx = p1[0] - p0[0];
      const dz = p1[1] - p0[1];
      const len = Math.hypot(dx, dz) || 1;
      const ox = rx + (-dz / len) * (r.width * 0.5 + 3.0);
      const oz = rz + (dx / len) * (r.width * 0.5 + 3.0);
      if (placed.some(([px, pz]) => Math.hypot(px - ox, pz - oz) < 28)) continue;
      placed.push([ox, oz]);
      seenRoadNames.add(rKey);
      const board = this.createSymbolSignboardMesh('place', r.name, r.ref || 'ROAD');
      board.position.set(ox, 0, oz);
      board.rotation.y = Math.atan2(dx, dz);
      this.contentGroup.add(board);
      roadBoardCount += 1;
    }
  }

  private buildSpecialLandmarks(data: StreetWorldData): void {
    // Windmills (rotating 3-blade rotor)
    const towerMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4, metalness: 0.28 });
    const hubMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.5 });

    for (const wm of data.windmills.slice(0, 10)) {
      const grp = new THREE.Group();
      grp.position.set(wm.x, 0, wm.z);
      const h = Math.max(18, Math.min(48, wm.height));
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.95, h, 10), towerMat);
      mast.position.y = h * 0.5;
      mast.castShadow = true;
      grp.add(mast);

      const nacelle = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 3.0), hubMat);
      nacelle.position.set(0, h + 0.5, 0);
      grp.add(nacelle);

      const rotor = new THREE.Group();
      rotor.position.set(0, h + 0.5, 1.65);
      const bladeGeom = new THREE.BoxGeometry(0.45, h * 0.38, 0.14);
      for (let i = 0; i < 3; i++) {
        const arm = new THREE.Group();
        arm.rotation.z = (i * Math.PI * 2) / 3;
        const b = new THREE.Mesh(bladeGeom, towerMat);
        b.position.y = h * 0.19;
        arm.add(b);
        rotor.add(arm);
      }
      grp.add(rotor);
      this.windmillRotors.push(rotor);
      this.landmarkAnimGroup.add(grp);
    }

    // Lighthouses (red/white stripes + rotating beacon beam)
    const lhRed = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 });
    const lhWhite = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    for (const pr of (data.props || []).filter((p) => p.kind === 'lighthouse').slice(0, 6)) {
      const grp = new THREE.Group();
      grp.position.set(pr.x, 0, pr.z);
      for (let s = 0; s < 5; s++) {
        const rBot = 2.6 - s * 0.3;
        const rTop = 2.6 - (s + 1) * 0.3;
        const seg = new THREE.Mesh(
          new THREE.CylinderGeometry(rTop, rBot, 4.4, 12),
          s % 2 === 0 ? lhWhite : lhRed,
        );
        seg.position.y = 2.2 + s * 4.4;
        seg.castShadow = true;
        grp.add(seg);
      }
      const lantern = new THREE.Mesh(
        new THREE.CylinderGeometry(1.15, 1.15, 2.2, 10),
        new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfacc15, emissiveIntensity: 1.6 }),
      );
      lantern.position.y = 23.2;
      grp.add(lantern);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(1.45, 2.2, 10), lhRed);
      cap.position.y = 25.4;
      grp.add(cap);

      const pivot = new THREE.Group();
      pivot.position.y = 23.2;
      const beam = new THREE.Mesh(new THREE.ConeGeometry(4.5, 42, 8, 1, true).rotateX(Math.PI / 2), beamMat);
      beam.position.z = 21;
      pivot.add(beam);
      grp.add(pivot);
      this.lighthouseBeacons.push(pivot);
      this.landmarkAnimGroup.add(grp);
    }

    // Airports: runway, tall control tower, terminal hangar & animated landing/takeoff plane!
    const runways = data.aeroways.filter((a) => a.kind === 'runway' && a.points.length >= 2);
    if (runways.length > 0) {
      const rw = runways[0];
      const p0 = rw.points[0];
      const p1 = rw.points[rw.points.length - 1];
      const midX = (p0[0] + p1[0]) * 0.5;
      const midZ = (p0[1] + p1[1]) * 0.5;
      const dx = p1[0] - p0[0];
      const dz = p1[1] - p0[1];
      const len = Math.max(120, Math.hypot(dx, dz));
      const ux = dx / (Math.hypot(dx, dz) || 1);
      const uz = dz / (Math.hypot(dx, dz) || 1);
      const yaw = Math.atan2(ux, uz);

      // Control Tower beside runway
      const tower = new THREE.Group();
      tower.position.set(midX - uz * 42, 0, midZ + ux * 42);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.6, 26, 10), lhWhite);
      shaft.position.y = 13;
      shaft.castShadow = true;
      tower.add(shaft);

      const cab = new THREE.Mesh(
        new THREE.CylinderGeometry(5.6, 3.4, 5.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.85 }),
      );
      cab.position.y = 28.4;
      tower.add(cab);

      const roof = new THREE.Mesh(new THREE.CylinderGeometry(6.0, 5.8, 0.9, 8), lhWhite);
      roof.position.y = 31.3;
      tower.add(roof);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 6, 6), new THREE.MeshStandardMaterial({ color: 0xdc2626 }));
      mast.position.y = 34.8;
      tower.add(mast);

      const radar = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.9, 0.35), lhWhite);
      radar.position.y = 35.8;
      tower.add(radar);
      this.windmillRotors.push(radar);
      this.landmarkAnimGroup.add(tower);

      // Terminal Hangar
      const hangar = new THREE.Mesh(
        new THREE.BoxGeometry(28, 10, 18),
        new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.55, metalness: 0.35 }),
      );
      hangar.position.set(midX - uz * 42 + ux * 28, 5, midZ + ux * 42 + uz * 28);
      hangar.rotation.y = yaw;
      hangar.castShadow = true;
      this.landmarkAnimGroup.add(hangar);

      // Apron slab + 3 Parked Airplanes beside the terminal hangar
      const apronMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(118, 66).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9, side: THREE.DoubleSide }),
      );
      apronMesh.position.set(midX - uz * 56, 0.14, midZ + ux * 56);
      apronMesh.rotation.y = yaw;
      this.landmarkAnimGroup.add(apronMesh);

      const parkedColors = [0x0284c7, 0xdc2626, 0x059669];
      for (let p = 0; p < 3; p++) {
        const parked = this.buildSimpleAircraftMesh('plane', parkedColors[p]).group;
        parked.scale.setScalar(1.22);
        const alongOff = -28 + p * 26;
        parked.position.set(
          midX - uz * 58 + ux * alongOff,
          0.18,
          midZ + ux * 58 + uz * alongOff,
        );
        parked.rotation.y = Math.atan2(uz, -ux); // nose facing toward taxiway/runway
        this.landmarkAnimGroup.add(parked);
      }

      // Live Aircraft: Gate -> Taxi -> Line up -> Takeoff -> Cruise -> Touchdown -> Taxi Back!
      const planeGrp = this.buildSimpleAircraftMesh('plane', 0xea580c).group;
      planeGrp.scale.setScalar(1.3);
      this.landmarkAnimGroup.add(planeGrp);
      this.airportLoops.push({
        group: planeGrp,
        originX: midX,
        originZ: midZ,
        dirX: ux,
        dirZ: uz,
        heading: Math.atan2(-ux, -uz),
        phase: 0,
        runwayLen: len,
      });
    }
  }

  private buildSimpleAircraftMesh(kind: 'plane' | 'heli', accentHex: number): { group: THREE.Group; rotors: THREE.Object3D[] } {
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.32, metalness: 0.3 });
    const accent = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.36, metalness: 0.4 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.65 });
    const rotors: THREE.Object3D[] = [];

    if (kind === 'heli') {
      const glass = new THREE.MeshStandardMaterial({ color: 0x0f2544, roughness: 0.1, metalness: 0.8 });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.95, 12, 10), white);
      body.scale.set(0.92, 0.78, 1.85);
      body.position.set(0, 1.25, -0.15);
      g.add(body);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.76, 10, 8), glass);
      canopy.scale.set(0.92, 0.75, 1.15);
      canopy.position.set(0, 1.38, -1.05);
      g.add(canopy);
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.65, 2.1, 10).rotateX(Math.PI / 2), accent);
      stripe.scale.set(1.22, 0.45, 1.0);
      stripe.position.set(0, 0.92, -0.1);
      g.add(stripe);
      const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 3.2, 8).rotateX(Math.PI / 2), white);
      boom.position.set(0, 1.38, 2.65);
      g.add(boom);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.35, 0.85), accent);
      fin.position.set(0, 1.82, 4.15);
      fin.rotation.x = -0.24;
      g.add(fin);
      const hStab = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.42), accent);
      hStab.position.set(0, 1.42, 3.35);
      g.add(hStab);
      const rotor = new THREE.Group();
      rotor.position.set(0, 2.18, -0.05);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.07, 0.24), dark);
      const blade2 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 7.6), dark);
      rotor.add(blade, blade2);
      g.add(rotor);
      rotors.push(rotor);
      return { group: g, rotors };
    }

    const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.72, 7.2, 10).rotateX(Math.PI / 2), white);
    fuse.position.y = 1.3;
    g.add(fuse);
    const wings = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.16, 1.55), white);
    wings.position.set(0, 1.25, 0.2);
    g.add(wings);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.1, 1.5), accent);
    tail.position.set(0, 2.2, 3.2);
    g.add(tail);
    const hTail = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.12, 0.9), accent);
    hTail.position.set(0, 1.65, 3.1);
    g.add(hTail);
    return { group: g, rotors };
  }

  private buildAmbientSkyTraffic(centerX: number, centerZ: number): void {
    this.clearGroup(this.skyGroup);
    this.skyCrafts = [];

    const specs: { kind: 'plane' | 'heli'; r: number; alt: number; speed: number; angle: number; color: number }[] = [
      { kind: 'plane', r: 340, alt: 135, speed: 0.11, angle: 0.2, color: 0x0284c7 },
      { kind: 'plane', r: 460, alt: 175, speed: -0.09, angle: 2.3, color: 0xdc2626 },
      { kind: 'heli', r: 190, alt: 78, speed: 0.16, angle: 1.4, color: 0xf59e0b },
      { kind: 'heli', r: 280, alt: 105, speed: -0.13, angle: 4.1, color: 0x059669 },
    ];
    for (const s of specs) {
      const built = this.buildSimpleAircraftMesh(s.kind, s.color);
      this.skyGroup.add(built.group);
      this.skyCrafts.push({
        group: built.group,
        kind: s.kind,
        centerX,
        centerZ,
        radius: s.r,
        altitude: s.alt,
        angle: s.angle,
        angularSpeed: s.speed,
        rotors: built.rotors,
      });
    }
  }

  private buildAmbientVehicleMesh(kind: AmbientVehicleKind, colorHex: number): {
    group: THREE.Group;
    halfWidth: number;
    halfLength: number;
    wheels: THREE.Object3D[];
    mixerDrum?: THREE.Object3D;
  } {
    const g = new THREE.Group();
    const paint = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.34, metalness: 0.42 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.85 });
    const tire = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9 });
    const yellow = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.42 });
    const orange = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.4 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.25 });
    const red = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 });
    const maroon = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.42 });
    const ksrtcBlue = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.38 });
    const pvtGreen = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.4 });
    const skyBlue = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.38 });
    const wheels: THREE.Object3D[] = [];

    const addWheel = (x: number, y: number, z: number, r: number, w: number) => {
      const wg = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 10).rotateZ(Math.PI / 2), tire);
      wg.position.set(x, y, z);
      g.add(wg);
      wheels.push(wg);
    };

    // Auto-Rickshaw (black lower + yellow canopy) vs Auto-Taxi (green lower + yellow canopy + TAXI sign!)
    if (kind === 'auto' || kind === 'auto-taxi' || kind === 'tuk-tuk') {
      const lowerMat =
        kind === 'auto-taxi' ? pvtGreen : kind === 'auto' ? tire : ksrtcBlue;
      const lower = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.72, 2.32), lowerMat);
      lower.position.y = 0.56;
      lower.castShadow = true;
      g.add(lower);
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.52, 1.82), kind === 'tuk-tuk' ? red : yellow);
      top.position.set(0, 1.22, 0.1);
      g.add(top);
      const shield = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.46, 0.12), glass);
      shield.position.set(0, 1.1, -0.78);
      g.add(shield);
      if (kind === 'auto-taxi') {
        const sign = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.22), white);
        sign.position.set(0, 1.56, -0.2);
        g.add(sign);
      }
      addWheel(0, 0.24, -0.88, 0.24, 0.18);
      addWheel(-0.56, 0.24, 0.75, 0.24, 0.18);
      addWheel(0.56, 0.24, 0.75, 0.24, 0.18);
      return { group: g, halfWidth: 0.68, halfLength: 1.32, wheels };
    }

    // Authentic Kerala KSRTC & Private MVD color-coded buses!
    if (isBusKind(kind)) {
      const isLight = kind === 'light-bus';
      const busLen = isLight ? 5.9 : 8.2;
      let lowerMat = paint;
      let upperBandMat = white;
      if (kind === 'ksrtc-ord') {
        lowerMat = ksrtcBlue;
        upperBandMat = white;
      } else if (kind === 'ksrtc-fp') {
        lowerMat = red;
        upperBandMat = yellow;
      } else if (kind === 'ksrtc-sf') {
        lowerMat = red;
        upperBandMat = orange;
      } else if (kind === 'pvt-city') {
        lowerMat = pvtGreen;
        upperBandMat = white;
      } else if (kind === 'pvt-mofussil') {
        lowerMat = ksrtcBlue;
        upperBandMat = white;
      } else if (kind === 'pvt-ls') {
        lowerMat = maroon;
        upperBandMat = white;
      } else if (kind === 'double-decker') {
        lowerMat = red;
        upperBandMat = red;
      } else if (kind === 'light-bus') {
        lowerMat = white;
        upperBandMat = skyBlue;
      }

      const body = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.18, busLen), lowerMat);
      body.position.y = 1.06;
      body.castShadow = true;
      g.add(body);
      const win = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.86, busLen - 0.22), glass);
      win.position.y = 2.04;
      g.add(win);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.34, busLen - 0.04), upperBandMat);
      roof.position.y = 2.62;
      g.add(roof);

      // Private Limited Stop (LS) signature: THREE horizontal white lines along lower sides!
      if (kind === 'pvt-ls') {
        for (const ly of [0.76, 0.98, 1.2]) {
          const line = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.08, busLen + 0.02), white);
          line.position.y = ly;
          g.add(line);
        }
      }
      // KSRTC Super Fast bright yellow/orange front fascia accent
      if (kind === 'ksrtc-sf' || kind === 'ksrtc-fp') {
        const frontBand = new THREE.Mesh(new THREE.BoxGeometry(2.34, 0.52, 0.14), yellow);
        frontBand.position.set(0, 1.38, -busLen * 0.5 - 0.02);
        g.add(frontBand);
      }
      if (kind === 'double-decker') {
        const up = new THREE.Mesh(new THREE.BoxGeometry(2.28, 1.4, busLen - 0.1), red);
        up.position.y = 3.05;
        g.add(up);
      }

      const zAx = busLen * 0.3;
      addWheel(-1.02, 0.44, -zAx, 0.44, 0.3);
      addWheel(1.02, 0.44, -zAx, 0.44, 0.3);
      addWheel(-1.02, 0.44, zAx * 0.92, 0.44, 0.3);
      addWheel(1.02, 0.44, zAx * 0.92, 0.44, 0.3);
      return { group: g, halfWidth: 1.18, halfLength: busLen * 0.5 + 0.15, wheels };
    }

    // Specialized Lorries: Oil Tanker, Milk Lorry (Milma blue/white), Water Tanker, Standard Tanker
    if (kind === 'tanker' || kind === 'oil-tanker' || kind === 'milk-lorry' || kind === 'water-tanker') {
      const cabMat = kind === 'milk-lorry' ? ksrtcBlue : kind === 'water-tanker' ? skyBlue : yellow;
      const tankMat = kind === 'water-tanker' ? skyBlue : white;
      const bandMat = kind === 'milk-lorry' ? ksrtcBlue : kind === 'water-tanker' ? white : red;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.65, 2.0), cabMat);
      cab.position.set(0, 1.5, -2.8);
      cab.castShadow = true;
      g.add(cab);
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 5.1, 12).rotateX(Math.PI / 2), tankMat);
      tank.position.set(0, 1.8, 1.1);
      tank.castShadow = true;
      g.add(tank);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(1.03, 1.03, kind === 'oil-tanker' ? 1.2 : 0.48, 12).rotateX(Math.PI / 2), bandMat);
      band.position.set(0, 1.8, 1.1);
      g.add(band);
      addWheel(-1.0, 0.45, -2.7, 0.45, 0.32);
      addWheel(1.0, 0.45, -2.7, 0.45, 0.32);
      addWheel(-1.0, 0.45, 2.1, 0.45, 0.32);
      addWheel(1.0, 0.45, 2.1, 0.45, 0.32);
      return { group: g, halfWidth: 1.18, halfLength: 4.0, wheels };
    }

    // Cement Mixer Lorry (rotating angled drum!)
    if (kind === 'cement-mixer') {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.65, 2.0), orange);
      cab.position.set(0, 1.5, -2.8);
      cab.castShadow = true;
      g.add(cab);
      const drumPivot = new THREE.Group();
      drumPivot.position.set(0, 2.05, 1.0);
      drumPivot.rotation.x = 0.25;
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, 4.4, 12).rotateX(Math.PI / 2), white);
      drum.castShadow = true;
      drumPivot.add(drum);
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 1.06, 0.55, 12).rotateX(Math.PI / 2), orange);
      drumPivot.add(stripe);
      g.add(drumPivot);
      addWheel(-1.0, 0.45, -2.7, 0.45, 0.32);
      addWheel(1.0, 0.45, -2.7, 0.45, 0.32);
      addWheel(-1.0, 0.45, 2.1, 0.45, 0.32);
      addWheel(1.0, 0.45, 2.1, 0.45, 0.32);
      return { group: g, halfWidth: 1.18, halfLength: 4.0, wheels, mixerDrum: drum };
    }

    // Tipper Lorry & Container Lorry
    if (kind === 'tipper' || kind === 'container-lorry') {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.68, 2.0), kind === 'tipper' ? red : white);
      cab.position.set(0, 1.52, -2.85);
      cab.castShadow = true;
      g.add(cab);
      const bed = new THREE.Mesh(
        new THREE.BoxGeometry(2.3, kind === 'container-lorry' ? 2.45 : 1.55, 5.2),
        kind === 'container-lorry' ? paint : yellow,
      );
      bed.position.set(0, kind === 'container-lorry' ? 2.08 : 1.62, 1.05);
      bed.castShadow = true;
      g.add(bed);
      addWheel(-1.0, 0.45, -2.7, 0.45, 0.32);
      addWheel(1.0, 0.45, -2.7, 0.45, 0.32);
      addWheel(-1.0, 0.45, 2.1, 0.45, 0.32);
      addWheel(1.0, 0.45, 2.1, 0.45, 0.32);
      return { group: g, halfWidth: 1.18, halfLength: 4.0, wheels };
    }

    if (kind === 'tractor') {
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.72, 1.8), paint);
      hood.position.set(0, 1.15, -0.75);
      g.add(hood);
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.12, 1.2), paint);
      canopy.position.set(0, 2.35, 0.65);
      g.add(canopy);
      addWheel(-0.68, 0.35, -1.25, 0.35, 0.24);
      addWheel(0.68, 0.35, -1.25, 0.35, 0.24);
      addWheel(-0.85, 0.68, 0.75, 0.68, 0.34);
      addWheel(0.85, 0.68, 0.75, 0.68, 0.34);
      return { group: g, halfWidth: 1.05, halfLength: 2.0, wheels };
    }

    if (kind === 'jcb') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.0, 2.8), yellow);
      body.position.set(0, 1.0, 0);
      body.castShadow = true;
      g.add(body);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.1, 1.2), glass);
      cab.position.set(0, 1.95, 0.2);
      g.add(cab);
      const boom = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 2.3), yellow);
      boom.position.set(0, 1.6, 2.0);
      boom.rotation.x = 0.5;
      g.add(boom);
      addWheel(-0.85, 0.42, -0.95, 0.42, 0.28);
      addWheel(0.85, 0.42, -0.95, 0.42, 0.28);
      addWheel(-0.92, 0.62, 0.95, 0.62, 0.34);
      addWheel(0.92, 0.62, 0.95, 0.62, 0.34);
      return { group: g, halfWidth: 1.1, halfLength: 2.5, wheels };
    }

    // Car / SUV / Taxi / Pickup
    const bodyMat = kind === 'taxi' ? yellow : paint;
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.58, 3.9), bodyMat);
    body.position.y = kind === 'suv' || kind === 'pickup' ? 0.72 : 0.6;
    body.castShadow = true;
    g.add(body);
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(1.48, kind === 'suv' ? 0.62 : 0.46, kind === 'pickup' ? 1.3 : 2.0),
      glass,
    );
    cabin.position.set(0, kind === 'suv' ? 1.28 : 1.08, kind === 'pickup' ? -0.35 : 0.12);
    g.add(cabin);
    if (kind === 'taxi') {
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.26), white);
      sign.position.set(0, 1.4, -0.05);
      g.add(sign);
    }
    addWheel(-0.84, 0.32, -1.22, 0.32, 0.22);
    addWheel(0.84, 0.32, -1.22, 0.32, 0.22);
    addWheel(-0.84, 0.32, 1.22, 0.32, 0.22);
    addWheel(0.84, 0.32, 1.22, 0.32, 0.22);
    return { group: g, halfWidth: 0.92, halfLength: 2.0, wheels };
  }

  private buildAmbientRoadTraffic(roads: StreetRoad[], playerX = 0, playerZ = 0): void {
    const focusLocalX = playerX - this.chunkOffsetX;
    const focusLocalZ = playerZ - this.chunkOffsetZ;

    // Gather all drivable road segments sorted closest to the player FIRST so traffic is IMMEDIATELY visible!
    const segCandidates: { road: StreetRoad; segIdx: number; dist: number; segLen: number }[] = [];
    for (let rIdx = 0; rIdx < roads.length; rIdx++) {
      const r = roads[rIdx];
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      for (let s = 0; s < r.points.length - 1; s++) {
        const p0 = r.points[s];
        const p1 = r.points[s + 1];
        const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        if (segLen < 12) continue;
        const mx = (p0[0] + p1[0]) * 0.5;
        const mz = (p0[1] + p1[1]) * 0.5;
        segCandidates.push({
          road: r,
          segIdx: s,
          dist: Math.hypot(mx - focusLocalX, mz - focusLocalZ),
          segLen,
        });
      }
    }
    if (segCandidates.length === 0) return;

    segCandidates.sort((a, b) => a.dist - b.dist);

    const mix = getZoneAmbientMix(this.zone);
    const laneSign: 1 | -1 =
      this.drivingSideOverride === 'left'
        ? 1
        : this.drivingSideOverride === 'right'
          ? -1
          : isLeftHandZone(this.zone)
            ? 1
            : -1;

    // Spawn up to 18 lively regional vehicles near the player for smooth 60fps mobile performance
    const count = Math.min(18, Math.max(10, Math.floor(segCandidates.length * 0.55)));
    const usedPositions: [number, number][] = [];

    for (let i = 0; i < count; i++) {
      let pickIdx = i % segCandidates.length;
      for (let attempt = 0; attempt < 8; attempt++) {
        const candIdx = (i * 2 + attempt * 3) % Math.min(segCandidates.length, 56);
        const cand = segCandidates[candIdx];
        const p0 = cand.road.points[cand.segIdx];
        const p1 = cand.road.points[cand.segIdx + 1];
        const mx = (p0[0] + p1[0]) * 0.5;
        const mz = (p0[1] + p1[1]) * 0.5;
        if (!usedPositions.some(([ux, uz]) => Math.hypot(ux - mx, uz - mz) < 14)) {
          pickIdx = candIdx;
          usedPositions.push([mx, mz]);
          break;
        }
      }

      const pick = segCandidates[pickIdx];
      const road = pick.road;
      const segIdx = pick.segIdx;
      const kind = mix[i % mix.length];
      const color = AMBIENT_COLORS[(i * 3 + 1) % AMBIENT_COLORS.length];
      const built = this.buildAmbientVehicleMesh(kind, color);
      const p0 = road.points[segIdx];
      const p1 = road.points[segIdx + 1];
      const dx = p1[0] - p0[0];
      const dz = p1[1] - p0[1];
      const len = Math.hypot(dx, dz) || 1;
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const tx = (dx / len) * dir;
      const tz = (dz / len) * dir;
      const laneOff = Math.min(road.width * 0.24, 1.55);
      const lx = p0[0] + dx * 0.5 + tz * laneSign * laneOff;
      const lz = p0[1] + dz * 0.5 - tx * laneSign * laneOff;

      const x = lx + this.chunkOffsetX;
      const z = lz + this.chunkOffsetZ;
      const heading = Math.atan2(-tx, -tz);
      built.group.position.set(x, OVERLAY_ROAD_Y + 0.04, z);
      built.group.rotation.y = heading;
      this.trafficGroup.add(built.group);

      this.ambientVehicles.push({
        group: built.group,
        kind,
        road,
        segIdx,
        segT: 0.5,
        dir,
        laneSign,
        cruiseSpeed:
          kind === 'tractor'
            ? 5.5
            : kind === 'jcb'
              ? 6.2
              : isBusKind(kind) || kind === 'tanker' || kind === 'oil-tanker' || kind === 'milk-lorry' || kind === 'water-tanker' || kind === 'tipper' || kind === 'cement-mixer' || kind === 'container-lorry'
                ? 8.5
                : 11.4,
        speed: 7.5,
        x,
        z,
        heading,
        halfWidth: built.halfWidth,
        halfLength: built.halfLength,
        wheels: built.wheels,
        mixerDrum: built.mixerDrum,
      });
    }
  }

  public update(dt: number, playerX: number, playerZ: number): void {
    this.elapsedSec += dt;

    // 1. Update Traffic Signal lamp bulbs
    for (const sig of this.signalVisuals) {
      const state = getSignalStateForPhase(this.elapsedSec, sig.phase);
      sig.redMat.emissiveIntensity = state === 'red' ? 2.6 : 0.12;
      sig.yellowMat.emissiveIntensity = state === 'yellow' ? 2.4 : 0.12;
      sig.greenMat.emissiveIntensity = state === 'green' ? 2.4 : 0.12;
    }

    // 2. Spin Windmills & Radar Dishes + Rotate Lighthouse Beacons
    for (const rotor of this.windmillRotors) {
      rotor.rotation.z += dt * 1.15;
    }
    for (const beacon of this.lighthouseBeacons) {
      beacon.rotation.y += dt * 1.25;
    }

    // 3. Realistic Airport Lifecycle: Taxi out from apron -> Line up -> Takeoff -> Cruise -> Land -> Taxi back!
    for (const ap of this.airportLoops) {
      ap.phase = (ap.phase + dt * 0.028) % 1;
      const t = ap.phase;
      let along = -ap.runwayLen * 0.45;
      let lateral = 0; // perpendicular offset toward apron (-uz, +ux)
      let alt = 0;
      let pitch = 0;
      let yaw = ap.heading;
      const gateAlong = -ap.runwayLen * 0.34;
      const gateLat = 48;

      if (t < 0.16) {
        // Slowly taxi out from gate toward runway threshold
        const u = t / 0.16;
        along = THREE.MathUtils.lerp(gateAlong, -ap.runwayLen * 0.46, u);
        lateral = THREE.MathUtils.lerp(gateLat, 0, u);
        yaw = Math.atan2(-(ap.dirX * (-ap.runwayLen * 0.46 - gateAlong) - ap.dirZ * (-gateLat)), -(ap.dirZ * (-ap.runwayLen * 0.46 - gateAlong) + ap.dirX * (-gateLat)));
      } else if (t < 0.24) {
        // Smoothly turn & hold lined up on runway centerline
        const u = (t - 0.16) / 0.08;
        along = -ap.runwayLen * 0.46;
        lateral = 0;
        yaw = ap.heading;
        void u;
      } else if (t < 0.44) {
        // Accelerate down runway & smooth rotation liftoff
        const u = (t - 0.24) / 0.2;
        const ease = u * u;
        along = THREE.MathUtils.lerp(-ap.runwayLen * 0.46, ap.runwayLen * 0.56, ease);
        alt = u > 0.58 ? Math.pow((u - 0.58) / 0.42, 1.5) * 44 : 0;
        pitch = u > 0.5 ? -0.17 : 0;
        yaw = ap.heading;
      } else if (t < 0.74) {
        // High scenic banked loop back
        const u = (t - 0.44) / 0.3;
        along = THREE.MathUtils.lerp(ap.runwayLen * 0.56, -ap.runwayLen * 0.65, u);
        lateral = -Math.sin(u * Math.PI) * 185;
        alt = 44 + Math.sin(u * Math.PI) * 56;
        yaw = ap.heading + Math.PI;
      } else if (t < 0.9) {
        // Final approach & gentle touchdown rollout
        const u = (t - 0.74) / 0.16;
        along = THREE.MathUtils.lerp(-ap.runwayLen * 0.65, ap.runwayLen * 0.22, u);
        alt = u < 0.62 ? Math.pow(1 - u / 0.62, 1.4) * 44 : 0;
        pitch = u < 0.62 ? 0.08 * (1 - u / 0.62) : 0;
        yaw = ap.heading;
      } else {
        // Decelerate and taxi back to apron gate
        const u = (t - 0.9) / 0.1;
        along = THREE.MathUtils.lerp(ap.runwayLen * 0.22, gateAlong, u);
        lateral = THREE.MathUtils.lerp(0, gateLat, u);
        yaw = ap.heading + Math.PI * 0.85;
      }

      ap.group.position.set(
        ap.originX + ap.dirX * along - ap.dirZ * lateral,
        alt + 0.18,
        ap.originZ + ap.dirZ * along + ap.dirX * lateral,
      );
      ap.group.rotation.y = yaw;
      ap.group.rotation.x = pitch;
    }

    // 3b. Animate bobbing pink GTA Vice City target arrow beacon
    if (this.pinkArrowMesh && this.pinkArrowMesh.visible) {
      this.pinkArrowMesh.position.y = Math.sin(this.elapsedSec * 4.2) * 1.45;
      this.pinkArrowMesh.rotation.y = this.elapsedSec * 1.6;
    }

    // 4. Ambient Sky Aircraft orbiting gracefully above the map
    for (const sc of this.skyCrafts) {
      sc.angle += sc.angularSpeed * dt;
      const sx = playerX + Math.cos(sc.angle) * sc.radius;
      const sz = playerZ + Math.sin(sc.angle) * sc.radius;
      const dirSign = sc.angularSpeed >= 0 ? 1 : -1;
      const tx = -Math.sin(sc.angle) * dirSign;
      const tz = Math.cos(sc.angle) * dirSign;
      sc.group.position.set(sx, sc.altitude, sz);
      sc.group.rotation.y = Math.atan2(-tx, -tz);
      sc.group.rotation.z = sc.kind === 'plane' ? dirSign * 0.18 : 0;
      for (const r of sc.rotors) r.rotation.y += dt * 18;
    }

    // 4a. Animate water ripples & cruising boats on rivers, lakes, backwaters & coastlines!
    for (let w = 0; w < this.waterWaveTextures.length; w++) {
      const wt = this.waterWaveTextures[w];
      wt.offset.x = (wt.offset.x + dt * 0.08) % 1;
      wt.offset.y = (wt.offset.y + dt * 0.05) % 1;
    }
    for (const boat of this.boats) {
      boat.dist += boat.dir * boat.speed * dt;
      if (boat.dist >= boat.totalLen - 4) {
        boat.dist = boat.totalLen - 4;
        boat.dir = -1;
      } else if (boat.dist <= 4) {
        boat.dist = 4;
        boat.dir = 1;
      }
      let segI = 0;
      while (segI < boat.cumDist.length - 2 && boat.cumDist[segI + 1] < boat.dist) segI++;
      const d0 = boat.cumDist[segI];
      const d1 = boat.cumDist[segI + 1] || d0 + 1;
      const u = Math.max(0, Math.min(1, (boat.dist - d0) / Math.max(0.01, d1 - d0)));
      const p0 = boat.path[segI];
      const p1 = boat.path[segI + 1];
      const bx = p0[0] + (p1[0] - p0[0]) * u;
      const bz = p0[1] + (p1[1] - p0[1]) * u;
      const dx = (p1[0] - p0[0]) * boat.dir;
      const dz = (p1[1] - p0[1]) * boat.dir;
      const bobY = Math.sin(this.elapsedSec * 2.2 + boat.bobPhase) * 0.09;
      boat.group.position.set(bx, 0.05 + bobY, bz);
      boat.group.rotation.y = Math.atan2(-dx, -dz);
      boat.group.rotation.z = Math.sin(this.elapsedSec * 1.8 + boat.bobPhase) * 0.045;
      boat.group.rotation.x = Math.cos(this.elapsedSec * 1.5 + boat.bobPhase) * 0.03;
    }

    // 4b. Animate Trains (Vande Bharat, Metro, Passenger, Goods) with real station stops!
    const trainPositions: { x: number; z: number }[] = [];
    for (const tr of this.trains) {
      if (tr.pauseTimer > 0) {
        tr.pauseTimer -= dt;
        tr.speed = THREE.MathUtils.damp(tr.speed, 0, 5.0, dt);
      } else {
        tr.speed = THREE.MathUtils.damp(tr.speed, tr.maxSpeed, 2.2, dt);
        tr.dist += tr.dir * tr.speed * dt;
        if (tr.dist >= tr.totalLen - 20) {
          tr.dist = tr.totalLen - 20;
          tr.dir = -1;
          tr.pauseTimer = 3.2;
          tr.lastStationIdx = -1;
        } else if (tr.dist <= 20) {
          tr.dist = 20;
          tr.dir = 1;
          tr.pauseTimer = 3.2;
          tr.lastStationIdx = -1;
        }
        // Pause briefly when passing an OSM railway station!
        for (let sIdx = 0; sIdx < tr.stationDists.length; sIdx++) {
          if (tr.lastStationIdx === sIdx) continue;
          if (Math.abs(tr.dist - tr.stationDists[sIdx]) < 5.0) {
            tr.pauseTimer = 4.6;
            tr.lastStationIdx = sIdx;
            tr.speed = 0;
            break;
          }
        }
      }

      // Sample position & tangent along track polyline
      let segI = 0;
      while (segI < tr.cumDist.length - 2 && tr.cumDist[segI + 1] < tr.dist) segI++;
      const d0 = tr.cumDist[segI];
      const d1 = tr.cumDist[segI + 1] || d0 + 1;
      const u = Math.max(0, Math.min(1, (tr.dist - d0) / Math.max(0.01, d1 - d0)));
      const p0 = tr.path[segI];
      const p1 = tr.path[segI + 1];
      const tx = p0[0] + (p1[0] - p0[0]) * u;
      const tz = p0[1] + (p1[1] - p0[1]) * u;
      const dx = (p1[0] - p0[0]) * tr.dir;
      const dz = (p1[1] - p0[1]) * tr.dir;
      tr.group.position.set(tx, OVERLAY_ROAD_Y + 0.14, tz);
      tr.group.rotation.y = Math.atan2(-dx, -dz);
      trainPositions.push({ x: tx, z: tz });
    }

    // 4c. Automatic Level-Crossing Boom Gates & Flashing Red Warning Beacons!
    for (const cg of this.crossingGates) {
      let approaching = false;
      for (const tp of trainPositions) {
        if (Math.hypot(tp.x - cg.x, tp.z - cg.z) < 72) {
          approaching = true;
          break;
        }
      }
      cg.closed = approaching;
      cg.closeAmount = THREE.MathUtils.damp(cg.closeAmount, approaching ? 1 : 0, approaching ? 4.5 : 3.2, dt);
      for (const g of cg.gates) {
        // 1.12 rad = raised open, 0 rad = horizontal closed across road!
        g.pivot.rotation.z = g.side * (1 - cg.closeAmount) * 1.12;
      }
      const blink = Math.floor(this.elapsedSec * 5) % 2 === 0;
      cg.lampMats.forEach((lm, li) => {
        lm.emissiveIntensity = approaching ? ((li % 2 === 0) === blink ? 3.2 : 0.2) : 0.15;
      });
    }

    // 5. Ambient Regional Road Traffic (obeys red lights, closed railway gates, & stops at bus stops!)
    this.colliderPool.length = 0;
    for (let i = 0; i < this.ambientVehicles.length; i++) {
      const v = this.ambientVehicles[i];
      if (v.mixerDrum && v.speed > 0.2) v.mixerDrum.rotation.z += dt * 1.6;
      const fwdX = -Math.sin(v.heading);
      const fwdZ = -Math.cos(v.heading);
      let blocked = false;

      // Stop before red/yellow traffic lights
      for (let s = 0; s < this.signalStops.length; s++) {
        const sig = this.signalStops[s];
        if (fwdX * sig.approachX + fwdZ * sig.approachZ < 0.7) continue;
        const sx = sig.x + this.chunkOffsetX - v.x;
        const sz = sig.z + this.chunkOffsetZ - v.z;
        const along = sx * fwdX + sz * fwdZ - v.halfLength;
        const lat = Math.abs(-sx * fwdZ + sz * fwdX);
        if (along >= -0.6 && along < 14.5 && lat < 5.2) {
          const light = getSignalStateForPhase(this.elapsedSec, sig.phase);
          if (light === 'red' || light === 'yellow') {
            blocked = true;
            break;
          }
        }
      }

      // Stop before player vehicle (sensor prevents crashes!)
      if (!blocked) {
        const px = playerX - v.x;
        const pz = playerZ - v.z;
        const along = px * fwdX + pz * fwdZ;
        const lat = Math.abs(-px * fwdZ + pz * fwdX);
        if (along > 0 && along < 12 + v.halfLength && lat < 3.1) blocked = true;
      }

      // Stop before other traffic vehicles ahead
      if (!blocked) {
        for (let j = 0; j < this.ambientVehicles.length; j++) {
          if (i === j) continue;
          const o = this.ambientVehicles[j];
          const ox = o.x - v.x;
          const oz = o.z - v.z;
          if (ox * ox + oz * oz > 256) continue;
          const along = ox * fwdX + oz * fwdZ;
          const lat = Math.abs(-ox * fwdZ + oz * fwdX);
          if (along > 0 && along < 9.5 + v.halfLength + o.halfLength && lat < 2.6) {
            blocked = true;
            break;
          }
        }
      }

      // Stop before closed railway level-crossing gates!
      if (!blocked && this.crossingGates.length > 0) {
        for (let gIdx = 0; gIdx < this.crossingGates.length; gIdx++) {
          const cg = this.crossingGates[gIdx];
          if (!cg.closed && cg.closeAmount < 0.25) continue;
          const gx = cg.x + this.chunkOffsetX - v.x;
          const gz = cg.z + this.chunkOffsetZ - v.z;
          const along = gx * fwdX + gz * fwdZ - v.halfLength;
          const lat = Math.abs(-gx * fwdZ + gz * fwdX);
          if (along > 0 && along < 18 && lat < 6.5) {
            blocked = true;
            break;
          }
        }
      }

      // Ambient KSRTC & Private buses pause cleanly at roadside Bus Stops then continue forward!
      if (!blocked && isBusKind(v.kind) && this.busStops.length > 0) {
        if (v.busPauseTimer && v.busPauseTimer > 0) {
          v.busPauseTimer -= dt;
          blocked = true;
        } else {
          for (let b = 0; b < this.busStops.length; b++) {
            const st = this.busStops[b];
            if (v.lastStopId === st.id) continue;
            const d = Math.hypot(st.x + this.chunkOffsetX - v.x, st.z + this.chunkOffsetZ - v.z);
            if (d < 11.5) {
              v.busPauseTimer = 3.2;
              v.lastStopId = st.id;
              blocked = true;
              break;
            }
          }
        }
      }

      v.speed = THREE.MathUtils.damp(v.speed, blocked ? 0 : v.cruiseSpeed, blocked ? 7.5 : 2.8, dt);

      if (v.speed > 0.05) {
        let moveDist = v.speed * dt;
        while (moveDist > 0.001) {
          const p0 = v.road.points[v.segIdx];
          const p1 = v.road.points[v.segIdx + 1];
          const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
          const adv = moveDist / segLen;
          if (v.dir === 1) {
            if (v.segT + adv <= 1) {
              v.segT += adv;
              moveDist = 0;
            } else {
              moveDist -= (1 - v.segT) * segLen;
              if (v.segIdx < v.road.points.length - 2) {
                v.segIdx += 1;
                v.segT = 0;
              } else {
                v.dir = -1;
                v.segT = 1;
                moveDist = 0;
              }
            }
          } else {
            if (v.segT - adv >= 0) {
              v.segT -= adv;
              moveDist = 0;
            } else {
              moveDist -= v.segT * segLen;
              if (v.segIdx > 0) {
                v.segIdx -= 1;
                v.segT = 1;
              } else {
                v.dir = 1;
                v.segT = 0;
                moveDist = 0;
              }
            }
          }
        }

        const p0 = v.road.points[v.segIdx];
        const p1 = v.road.points[v.segIdx + 1];
        const dx = p1[0] - p0[0];
        const dz = p1[1] - p0[1];
        const segLen = Math.hypot(dx, dz) || 1;
        const tx = (dx / segLen) * v.dir;
        const tz = (dz / segLen) * v.dir;
        const laneOff = Math.min(v.road.width * 0.24, 1.55);
        v.x = p0[0] + dx * v.segT + tz * v.laneSign * laneOff + this.chunkOffsetX;
        v.z = p0[1] + dz * v.segT - tx * v.laneSign * laneOff + this.chunkOffsetZ;
        v.heading = Math.atan2(-tx, -tz);
        v.group.position.set(v.x, OVERLAY_ROAD_Y + 0.04, v.z);
        v.group.rotation.y = v.heading;
        for (const w of v.wheels) w.rotation.x -= v.speed * dt * 2.2;
      }

      // Recycle any vehicle that wanders > 320m away back onto a road near the player so traffic stays lively!
      if (Math.hypot(v.x - playerX, v.z - playerZ) > 320 && this.activeRoads.length > 0) {
        const focusLX = playerX - this.chunkOffsetX;
        const focusLZ = playerZ - this.chunkOffsetZ;
        let bestRoad: StreetRoad | null = null;
        let bestSeg = 0;
        let bestScore = Infinity;
        for (let rIdx = 0; rIdx < this.activeRoads.length; rIdx++) {
          const r = this.activeRoads[rIdx];
          if (r.tier === 'footpath' || r.points.length < 2) continue;
          const s = (i * 3 + rIdx) % (r.points.length - 1);
          const p0 = r.points[s];
          const p1 = r.points[s + 1];
          const d = Math.hypot((p0[0] + p1[0]) * 0.5 - focusLX, (p0[1] + p1[1]) * 0.5 - focusLZ);
          const score = Math.abs(d - 110);
          if (d > 48 && score < bestScore) {
            bestScore = score;
            bestRoad = r;
            bestSeg = s;
          }
        }
        if (bestRoad) {
          v.road = bestRoad;
          v.segIdx = bestSeg;
          v.segT = 0.5;
          const p0 = bestRoad.points[bestSeg];
          const p1 = bestRoad.points[bestSeg + 1];
          const dx = p1[0] - p0[0];
          const dz = p1[1] - p0[1];
          const segLen = Math.hypot(dx, dz) || 1;
          const tx = (dx / segLen) * v.dir;
          const tz = (dz / segLen) * v.dir;
          const laneOff = Math.min(bestRoad.width * 0.24, 1.55);
          v.x = p0[0] + dx * 0.5 + tz * v.laneSign * laneOff + this.chunkOffsetX;
          v.z = p0[1] + dz * 0.5 - tx * v.laneSign * laneOff + this.chunkOffsetZ;
          v.heading = Math.atan2(-tx, -tz);
          v.group.position.set(v.x, OVERLAY_ROAD_Y + 0.04, v.z);
          v.group.rotation.y = v.heading;
        }
      }

      this.colliderPool.push({
        cx: v.x,
        cz: v.z,
        halfW: v.halfWidth,
        halfD: v.halfLength,
        ux: Math.cos(v.heading),
        uz: -Math.sin(v.heading),
        radius: Math.hypot(v.halfWidth, v.halfLength),
      });
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearGroup(this.terrainGroup);
    this.clearGroup(this.contentGroup);
    this.clearGroup(this.foliageGroup);
    this.clearGroup(this.buildingsGroup);
    this.clearGroup(this.welcomeBoardGroup);
    this.clearGroup(this.trafficGroup);
    this.clearGroup(this.landmarkAnimGroup);
    this.clearGroup(this.skyGroup);
  }
}
