import * as THREE from 'three';
import { createResourceTracker, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const ROCKET_SPEC: VehicleSpec = {
  id: 'rocket',
  category: 'air',
  name: 'Astra V Orbital Rocket',
  shortName: 'Rocket',
  tagline: 'Vertical-launch multi-stage orbital rocket reaching stratosphere altitudes',
  badgeColor: '#f97316',
  maxForwardSpeed: 1200.0, // ~4,320 km/h hypersonic horizontal glide
  maxReverseSpeed: 0,
  accelRate: 185.0,
  reverseRate: 24.0,
  brakeDecel: 120.0,
  coastDrag: 0.14,
  maxSteerAngle: 0.65,
  turnRateScale: 1.4,
  wheelRadius: 0.3,
  halfWidth: 2.8,
  halfLength: 2.8,
  cameraDist: 34,
  cameraHeight: 11.5,
  hornKind: 'heli',
  engineBaseHz: 92,
};

function createRocketBodyTex(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 512);

  // Classic orbital black interstage & checker roll band
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 128, 256, 52);
  ctx.fillStyle = '#f97316';
  ctx.fillRect(0, 180, 256, 16);

  // Bottom thermal shield soot band
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 442, 256, 70);

  // Bold vertical lettering
  ctx.save();
  ctx.translate(128, 320);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 34px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('ASTRA V', 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createRocketRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleRocket';
  const { track, disposeAll } = createResourceTracker();

  const bodyTex = track(createRocketBodyTex());
  const bodyMat = track(
    new THREE.MeshPhysicalMaterial({
      map: bodyTex,
      roughness: 0.24,
      metalness: 0.16,
      clearcoat: 0.75,
    }),
  );
  const whiteMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.2,
      metalness: 0.18,
      clearcoat: 0.85,
    }),
  );
  const carbonMat = track(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.56, metalness: 0.55 }),
  );
  const orangeMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0xf97316, roughness: 0.3, metalness: 0.2, clearcoat: 0.6 }),
  );
  const nozzleMat = track(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.34, metalness: 0.88 }),
  );
  const beaconMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.0 }),
  );
  const flameOuterMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const flameInnerMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // Main cylindrical booster stage (sits upright cleanly above y = 0.85 landing clearance)
  const stage1 = new THREE.Mesh(track(new THREE.CylinderGeometry(1.12, 1.15, 11.4, 28)), bodyMat);
  stage1.position.set(0, 6.75, 0);
  stage1.castShadow = true;
  stage1.receiveShadow = true;
  group.add(stage1);

  // Upper payload fairing bulbous nose cone
  const fairingPts: THREE.Vector2[] = [
    new THREE.Vector2(1.12, 0),
    new THREE.Vector2(1.38, 0.85),
    new THREE.Vector2(1.42, 3.15),
    new THREE.Vector2(1.12, 4.75),
    new THREE.Vector2(0.55, 6.05),
    new THREE.Vector2(0.08, 6.65),
    new THREE.Vector2(0.01, 6.72),
  ];
  const fairing = new THREE.Mesh(track(new THREE.LatheGeometry(fairingPts, 28)), whiteMat);
  fairing.position.set(0, 12.42, 0);
  fairing.castShadow = true;
  group.add(fairing);

  const noseTip = new THREE.Mesh(track(new THREE.ConeGeometry(0.18, 0.55, 14)), orangeMat);
  noseTip.position.set(0, 19.25, 0);
  group.add(noseTip);

  const topBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.14, 10, 8)), beaconMat);
  topBeacon.position.set(0, 19.58, 0);
  group.add(topBeacon);

  // Dark-tinted orbital capsule viewport ring & external avionics raceways
  const capsuleGlassMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0x05080f, roughness: 0.04, metalness: 0.94, clearcoat: 1.0 }),
  );
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2;
    const port = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.18, 0.18, 0.08, 14)).rotateX(Math.PI / 2),
      capsuleGlassMat,
    );
    port.position.set(Math.sin(ang) * 1.4, 14.5, Math.cos(ang) * 1.4);
    port.rotation.y = ang;
    group.add(port);

    // Side avionics cable raceway spine
    const raceway = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 10.6, 0.22)), carbonMat);
    raceway.position.set(Math.sin(ang) * 1.18, 6.9, Math.cos(ang) * 1.18);
    raceway.rotation.y = ang;
    group.add(raceway);
  }

  // 4 Titanium hypersonic grid fins near upper booster interstage
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2 + Math.PI / 4;
    const fin = new THREE.Mesh(track(new THREE.BoxGeometry(0.76, 1.04, 0.16)), nozzleMat);
    fin.position.set(Math.cos(ang) * 1.52, 10.65, Math.sin(ang) * 1.52);
    fin.rotation.y = -ang + Math.PI / 2;
    fin.rotation.x = 0.25;
    group.add(fin);
  }

  // 4 Stabilizer fins & carbon landing legs anchored cleanly at y = 0.0
  const legGeom = track(new THREE.BoxGeometry(0.28, 3.25, 0.56));
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2;
    const legHolder = new THREE.Group();
    legHolder.rotation.y = ang;
    const leg = new THREE.Mesh(legGeom, carbonMat);
    leg.position.set(1.65, 1.48, 0);
    leg.rotation.z = -0.44;
    leg.castShadow = true;
    legHolder.add(leg);
    const foot = new THREE.Mesh(track(new THREE.BoxGeometry(0.65, 0.12, 0.65)), orangeMat);
    foot.position.set(2.36, 0.06, 0);
    legHolder.add(foot);
    group.add(legHolder);
  }

  // Cluster of 5 rocket engine bells (1 center + 4 outer)
  const bellGeom = track(new THREE.ConeGeometry(0.36, 0.92, 14, 1, true));
  for (const [bx, bz] of [
    [0, 0],
    [0.58, 0],
    [-0.58, 0],
    [0, 0.58],
    [0, -0.58],
  ]) {
    const bell = new THREE.Mesh(bellGeom, nozzleMat);
    bell.position.set(bx, 0.72, bz);
    group.add(bell);
  }

  // Massive roaring multi-layer vertical rocket exhaust plume
  const jetGlowMeshes: THREE.Mesh[] = [];
  const outerPlume = new THREE.Mesh(
    track(new THREE.ConeGeometry(1.55, 9.5, 18, 1, true)).rotateX(Math.PI),
    flameOuterMat,
  );
  outerPlume.position.set(0, -4.35, 0);
  outerPlume.visible = false;
  group.add(outerPlume);
  jetGlowMeshes.push(outerPlume);

  const innerPlume = new THREE.Mesh(
    track(new THREE.ConeGeometry(0.88, 6.2, 14, 1, true)).rotateX(Math.PI),
    flameInnerMat,
  );
  innerPlume.position.set(0, -2.7, 0);
  innerPlume.visible = false;
  group.add(innerPlume);
  jetGlowMeshes.push(innerPlume);

  return {
    group,
    rollingMeshes: [],
    frontSteerPivots: [],
    jetGlowMeshes,
    wheelRadius: ROCKET_SPEC.wheelRadius,
    taillightMat: beaconMat,
    dispose: disposeAll,
  };
}
