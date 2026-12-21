import * as THREE from 'three';
import { CountryVehicleZone } from '../regionProfile';

export type VehicleId =
  | 'car'
  | 'suv-jeep'
  | 'autorickshaw'
  | 'ksrtc-bus'
  | 'local-bus'
  | 'lorry'
  | 'jcb'
  | 'tanker'
  | 'tractor'
  | 'helicopter'
  | 'airplane'
  | 'fighter-jet'
  | 'supersonic-jet'
  | 'rocket'
  | 'motorbike'
  | 'pickup'
  | 'london-cab'
  | 'double-decker'
  | 'nyc-taxi'
  | 'jdm-taxi'
  | 'kei-van'
  | 'supercar'
  | 'tuk-tuk'
  | 'ship'
  | 'train';

export type VehicleCategory = 'car' | 'heavy' | 'two-wheeler' | 'three-wheeler' | 'air' | 'water' | 'rail';

export type HornKind = 'car' | 'auto' | 'heavy' | 'bike' | 'heli';

export type SteeringControlMode = 'wheel' | 'buttons' | 'slider' | 'tilt' | 'joystick';
export type SteeringSide = 'left' | 'right';
export type DrivingSide = 'auto' | 'left' | 'right';
export type SteeringWheelStyle = 'auto' | 'classic' | 'sport' | 'bus' | 'handlebar' | 'yoke';
export type HeliControlMode = 'dual' | 'simple';
export type HornToneProfile = 'auto' | 'twin' | 'air' | 'city';

export interface VehicleControlSettings {
  groundSteering: SteeringControlMode;
  steeringSide: SteeringSide;
  drivingSide: DrivingSide;
  steeringScale: number; // 0.7 .. 1.65
  steeringRimWidth: number; // 5 .. 15
  steeringWheelStyle: SteeringWheelStyle;
  airControl: HeliControlMode;
  hornTone: HornToneProfile;
  perVehicleSteering: Partial<Record<VehicleId, SteeringControlMode>>;
  perVehicleWheelStyle: Partial<Record<VehicleId, SteeringWheelStyle>>;
  perVehicleColor: Partial<Record<VehicleId, string>>;
}

const VEHICLE_CONTROL_STORAGE_KEY = 'terraosm_vehicle_controls_v1';

export const DEFAULT_VEHICLE_CONTROL_SETTINGS: VehicleControlSettings = {
  groundSteering: 'wheel',
  steeringSide: 'left',
  drivingSide: 'auto',
  steeringScale: 1.08,
  steeringRimWidth: 10,
  steeringWheelStyle: 'auto',
  airControl: 'dual',
  hornTone: 'auto',
  perVehicleSteering: {},
  perVehicleWheelStyle: {},
  perVehicleColor: {},
};

function isValidSteeringMode(val: unknown): val is SteeringControlMode {
  return val === 'wheel' || val === 'buttons' || val === 'slider' || val === 'tilt' || val === 'joystick';
}

function isValidWheelStyle(val: unknown): val is SteeringWheelStyle {
  return (
    val === 'auto' ||
    val === 'classic' ||
    val === 'sport' ||
    val === 'bus' ||
    val === 'handlebar' ||
    val === 'yoke'
  );
}

export function loadVehicleControlSettings(): VehicleControlSettings {
  try {
    const raw = localStorage.getItem(VEHICLE_CONTROL_STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_VEHICLE_CONTROL_SETTINGS,
        perVehicleSteering: {},
        perVehicleWheelStyle: {},
        perVehicleColor: {},
      };
    }
    const parsed = JSON.parse(raw) as Partial<VehicleControlSettings>;
    const hornTone: HornToneProfile =
      parsed.hornTone === 'twin' || parsed.hornTone === 'air' || parsed.hornTone === 'city'
        ? parsed.hornTone
        : 'auto';
    const steeringScale =
      typeof parsed.steeringScale === 'number' && Number.isFinite(parsed.steeringScale)
        ? Math.max(0.7, Math.min(1.65, parsed.steeringScale))
        : DEFAULT_VEHICLE_CONTROL_SETTINGS.steeringScale;
    const steeringRimWidth =
      typeof parsed.steeringRimWidth === 'number' && Number.isFinite(parsed.steeringRimWidth)
        ? Math.max(5, Math.min(15, parsed.steeringRimWidth))
        : DEFAULT_VEHICLE_CONTROL_SETTINGS.steeringRimWidth;

    return {
      groundSteering: isValidSteeringMode(parsed.groundSteering) ? parsed.groundSteering : 'wheel',
      steeringSide: parsed.steeringSide === 'right' ? 'right' : 'left',
      drivingSide:
        parsed.drivingSide === 'left' || parsed.drivingSide === 'right' ? parsed.drivingSide : 'auto',
      steeringScale,
      steeringRimWidth,
      steeringWheelStyle: isValidWheelStyle(parsed.steeringWheelStyle) ? parsed.steeringWheelStyle : 'auto',
      airControl: parsed.airControl === 'simple' ? 'simple' : 'dual',
      hornTone,
      perVehicleSteering:
        parsed.perVehicleSteering && typeof parsed.perVehicleSteering === 'object'
          ? parsed.perVehicleSteering
          : {},
      perVehicleWheelStyle:
        parsed.perVehicleWheelStyle && typeof parsed.perVehicleWheelStyle === 'object'
          ? parsed.perVehicleWheelStyle
          : {},
      perVehicleColor:
        parsed.perVehicleColor && typeof parsed.perVehicleColor === 'object'
          ? parsed.perVehicleColor
          : {},
    };
  } catch {
    return {
      ...DEFAULT_VEHICLE_CONTROL_SETTINGS,
      perVehicleSteering: {},
      perVehicleWheelStyle: {},
      perVehicleColor: {},
    };
  }
}

export function saveVehicleControlSettings(settings: VehicleControlSettings): void {
  try {
    localStorage.setItem(VEHICLE_CONTROL_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota / privacy failures
  }
}

export function getSteeringModeForVehicle(
  settings: VehicleControlSettings,
  vehicleId: VehicleId,
): SteeringControlMode {
  return settings.perVehicleSteering[vehicleId] ?? settings.groundSteering;
}

export function getWheelStyleForVehicle(
  settings: VehicleControlSettings,
  vehicleId: VehicleId,
): SteeringWheelStyle {
  return settings.perVehicleWheelStyle[vehicleId] ?? settings.steeringWheelStyle;
}

export interface VehicleSpec {
  id: VehicleId;
  category: VehicleCategory;
  name: string;
  shortName: string;
  tagline: string;
  badgeColor: string;
  /** Restrict or associate vehicle with specific country zones; undefined means available worldwide */
  regions?: CountryVehicleZone[];
  /** Strict geographic lock (e.g. India Autorickshaw cannot spawn or appear outside listed zones) */
  strictRegions?: boolean;
  maxForwardSpeed: number; // m/s
  maxReverseSpeed: number; // m/s
  accelRate: number; // m/s^2
  reverseRate: number; // m/s^2
  brakeDecel: number; // m/s^2
  coastDrag: number;
  maxSteerAngle: number; // radians
  turnRateScale: number;
  wheelRadius: number;
  halfWidth: number;
  halfLength: number;
  cameraDist: number;
  cameraHeight: number;
  hornKind: HornKind;
  engineBaseHz: number;
}

export interface VehicleModelRig {
  group: THREE.Group;
  rollingMeshes: THREE.Group[];
  frontSteerPivots: THREE.Group[];
  rotorMeshes?: THREE.Object3D[];
  tailRotorMeshes?: THREE.Object3D[];
  fanMeshes?: THREE.Object3D[];
  jetGlowMeshes?: THREE.Mesh[];
  retractableGear?: {
    nose: THREE.Group;
    left: THREE.Group;
    right: THREE.Group;
  };
  wheelRadius: number;
  taillightMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function createResourceTracker() {
  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const track = <T extends THREE.BufferGeometry | THREE.Material | THREE.Texture>(item: T): T => {
    disposables.push(item);
    return item;
  };
  return {
    track,
    disposeAll: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}

export function addWheelPairOrSingle(
  parent: THREE.Group,
  track: <T extends THREE.BufferGeometry | THREE.Material | THREE.Texture>(item: T) => T,
  tireMat: THREE.Material,
  rimMat: THREE.Material,
  radius: number,
  width: number,
  coords: { x: number; z: number; front: boolean; yOffset?: number }[],
): { rollingMeshes: THREE.Group[]; frontSteerPivots: THREE.Group[] } {
  const tireGeom = track(new THREE.CylinderGeometry(radius, radius, width, 16));
  tireGeom.rotateZ(Math.PI / 2);
  const rimGeom = track(new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.025, 10));
  rimGeom.rotateZ(Math.PI / 2);
  const hubGeom = track(new THREE.CylinderGeometry(radius * 0.22, radius * 0.22, width + 0.04, 8));
  hubGeom.rotateZ(Math.PI / 2);

  const rollingMeshes: THREE.Group[] = [];
  const frontSteerPivots: THREE.Group[] = [];

  for (const w of coords) {
    const steerPivot = new THREE.Group();
    steerPivot.position.set(w.x, w.yOffset ?? radius, w.z);
    parent.add(steerPivot);

    const spinGroup = new THREE.Group();
    steerPivot.add(spinGroup);

    const tire = new THREE.Mesh(tireGeom, tireMat);
    tire.castShadow = true;
    spinGroup.add(tire);

    const rim = new THREE.Mesh(rimGeom, rimMat);
    spinGroup.add(rim);

    const hub = new THREE.Mesh(hubGeom, tireMat);
    spinGroup.add(hub);

    rollingMeshes.push(spinGroup);
    if (w.front) frontSteerPivots.push(steerPivot);
  }

  return { rollingMeshes, frontSteerPivots };
}

function createHeadlightBeamTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 192;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Twin soft tapered beams flaring smoothly from lamp edge (y = h) to far fade (y = 0)
  for (const cx of [w * 0.34, w * 0.66]) {
    const grad = ctx.createRadialGradient(cx, h * 0.96, 2, cx, h * 0.38, h * 0.66);
    grad.addColorStop(0, 'rgba(255, 251, 224, 0.56)');
    grad.addColorStop(0.28, 'rgba(254, 240, 168, 0.30)');
    grad.addColorStop(0.68, 'rgba(253, 230, 138, 0.10)');
    grad.addColorStop(1, 'rgba(253, 230, 138, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(cx - 8, h);
    ctx.lineTo(cx - 42, 0);
    ctx.lineTo(cx + 42, 0);
    ctx.lineTo(cx + 8, h);
    ctx.closePath();
    ctx.fill();
  }

  // Soft center ambient wash
  const fade = ctx.createLinearGradient(0, h, 0, 0);
  fade.addColorStop(0, 'rgba(255, 252, 235, 0.20)');
  fade.addColorStop(0.55, 'rgba(254, 243, 199, 0.07)');
  fade.addColorStop(1, 'rgba(254, 243, 199, 0.0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function addHeadlightGlowPlane(
  parent: THREE.Group,
  track: <T extends THREE.BufferGeometry | THREE.Material | THREE.Texture>(item: T) => T,
  width: number,
  length: number,
  frontZ: number,
): void {
  const nearHalfW = Math.max(0.58, width * 0.34);
  const farHalfW = Math.max(nearHalfW + 0.9, width * 0.88);
  const zNear = frontZ - 0.08;
  const zFar = frontZ - length;
  const y = 0.08;

  // Trapezoid flaring wider forward with UV aligned so texture base sits at lamps
  const geom = track(new THREE.BufferGeometry());
  const verts = new Float32Array([
    -nearHalfW, y, zNear, // 0: near left
     nearHalfW, y, zNear, // 1: near right
    -farHalfW,  y, zFar,  // 2: far left
     farHalfW,  y, zFar,  // 3: far right
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    0, 1,
    1, 1,
  ]);
  geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex([0, 2, 1, 1, 2, 3]);
  geom.computeVertexNormals();

  const beamTex = track(createHeadlightBeamTexture());
  const beamMat = track(
    new THREE.MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -10,
      polygonOffsetUnits: -10,
    }),
  );
  const beamMesh = new THREE.Mesh(geom, beamMat);
  beamMesh.renderOrder = 9;
  parent.add(beamMesh);
}

export function createVehicleSignTexture(
  bgHex: string,
  textHex: string,
  title: string,
  sub?: string,
  borderHex?: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 64);

  if (borderHex) {
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 4;
    ctx.strokeRect(3, 3, 250, 58);
  }

  ctx.fillStyle = textHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (sub) {
    ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(title, 128, 22, 236);
    ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(sub, 128, 46, 236);
  } else {
    ctx.font = '800 24px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(title, 128, 32, 236);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
