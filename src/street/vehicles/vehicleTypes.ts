import * as THREE from 'three';

export type VehicleId =
  | 'car'
  | 'suv-jeep'
  | 'autorickshaw'
  | 'ksrtc-bus'
  | 'local-bus'
  | 'lorry'
  | 'jcb';

export type HornKind = 'car' | 'auto' | 'heavy';

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  shortName: string;
  tagline: string;
  badgeColor: string;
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

export function addHeadlightGlowPlane(
  parent: THREE.Group,
  track: <T extends THREE.BufferGeometry | THREE.Material | THREE.Texture>(item: T) => T,
  width: number,
  length: number,
  frontZ: number,
): void {
  const beamGeom = track(new THREE.PlaneGeometry(width, length));
  beamGeom.rotateX(-Math.PI / 2);
  const beamMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    }),
  );
  const beamMesh = new THREE.Mesh(beamGeom, beamMat);
  beamMesh.position.set(0, 0.07, frontZ - length * 0.5 - 0.15);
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
