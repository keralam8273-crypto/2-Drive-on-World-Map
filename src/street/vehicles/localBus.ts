import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const LOCAL_BUS_SPEC: VehicleSpec = {
  id: 'local-bus',
  category: 'heavy',
  name: 'City Commuter Bus',
  shortName: 'Local Bus',
  tagline: 'Blue stage-carriage commuter bus with crisp cornering',
  badgeColor: '#0284c7',
  regions: ['india', 'global'],
  maxForwardSpeed: 22.8, // ~82 km/h
  maxReverseSpeed: 7.4,
  accelRate: 10.6,
  reverseRate: 7.4,
  brakeDecel: 22.0,
  coastDrag: 2.0,
  maxSteerAngle: 0.43,
  turnRateScale: 2.05,
  wheelRadius: 0.45,
  halfWidth: 1.2,
  halfLength: 4.3,
  cameraDist: 27,
  cameraHeight: 10.8,
  hornKind: 'heavy',
  engineBaseHz: 43,
};

export function createLocalBusRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleLocalBus';
  const { track, disposeAll } = createResourceTracker();

  // Authentic Kerala blue private bus livery with crisp white & cyan striping
  const blueMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.3, metalness: 0.42 }),
  );
  const deepBlueMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.35, metalness: 0.35 }),
  );
  const whiteMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, metalness: 0.18 }),
  );
  const darkTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8, metalness: 0.2 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.82 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.92, metalness: 0.04 }),
  );
  const rimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.28, metalness: 0.84 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.45, roughness: 0.14 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8, roughness: 0.2 }),
  );

  // Underframe
  const chassis = new THREE.Mesh(track(new THREE.BoxGeometry(2.26, 0.36, 8.4)), darkTrimMat);
  chassis.position.set(0, 0.54, 0);
  chassis.castShadow = true;
  group.add(chassis);

  // Main blue body lower + white waist stripe
  const lowerBody = new THREE.Mesh(track(new THREE.BoxGeometry(2.34, 0.92, 8.46)), blueMat);
  lowerBody.position.set(0, 1.18, 0);
  lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  group.add(lowerBody);

  const whiteStripe = new THREE.Mesh(track(new THREE.BoxGeometry(2.37, 0.26, 8.5)), whiteMat);
  whiteStripe.position.set(0, 1.56, 0);
  group.add(whiteStripe);

  const accentStripe = new THREE.Mesh(track(new THREE.BoxGeometry(2.38, 0.1, 8.5)), deepBlueMat);
  accentStripe.position.set(0, 1.38, 0);
  group.add(accentStripe);

  // Panoramic window band & pillars
  const windowBand = new THREE.Mesh(track(new THREE.BoxGeometry(2.3, 0.94, 8.32)), glassMat);
  windowBand.position.set(0, 2.2, 0);
  windowBand.castShadow = true;
  group.add(windowBand);

  const pillarGeom = track(new THREE.BoxGeometry(2.36, 0.95, 0.16));
  for (let z = -3.3; z <= 3.4; z += 1.34) {
    const p = new THREE.Mesh(pillarGeom, blueMat);
    p.position.set(0, 2.2, z);
    group.add(p);
  }

  // Roof & ventilators
  const roofTrim = new THREE.Mesh(track(new THREE.BoxGeometry(2.32, 0.2, 8.38)), blueMat);
  roofTrim.position.set(0, 2.77, 0);
  group.add(roofTrim);

  const roof = new THREE.Mesh(track(new THREE.BoxGeometry(2.14, 0.14, 8.1)), whiteMat);
  roof.position.set(0, 2.92, 0);
  roof.castShadow = true;
  group.add(roof);

  // Destination board (Kadappuram - Chavakkad)
  const boardTex = track(
    createVehicleSignTexture('#f8fafc', '#1e3a8a', 'CHAVAKKAD', 'KADAPPURAM · LOCAL', '#0284c7'),
  );
  const boardMat = track(new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.4 }));
  const frontBoard = new THREE.Mesh(track(new THREE.BoxGeometry(1.74, 0.26, 0.05)), boardMat);
  frontBoard.position.set(0, 2.78, -4.22);
  group.add(frontBoard);

  // Front bumper & grille
  const grille = new THREE.Mesh(track(new THREE.BoxGeometry(1.14, 0.36, 0.08)), whiteMat);
  grille.position.set(0, 0.96, -4.25);
  group.add(grille);

  const mirrorGeom = track(new THREE.BoxGeometry(0.22, 0.24, 0.1));
  for (const sx of [-1.26, 1.26]) {
    const m = new THREE.Mesh(mirrorGeom, whiteMat);
    m.position.set(sx, 2.02, -4.02);
    group.add(m);
  }

  // Headlights & Taillights
  const hlGeom = track(new THREE.BoxGeometry(0.36, 0.16, 0.08));
  for (const sx of [-0.8, 0.8]) {
    const hl = new THREE.Mesh(hlGeom, headlightMat);
    hl.position.set(sx, 0.96, -4.25);
    group.add(hl);

    const tl = new THREE.Mesh(hlGeom, taillightMat);
    tl.position.set(sx, 1.02, 4.25);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.8, 5.8, -4.26);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, LOCAL_BUS_SPEC.wheelRadius, 0.32, [
    { x: -1.02, z: -2.55, front: true },
    { x: 1.02, z: -2.55, front: true },
    { x: -1.0, z: 2.35, front: false },
    { x: 1.0, z: 2.35, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: LOCAL_BUS_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
