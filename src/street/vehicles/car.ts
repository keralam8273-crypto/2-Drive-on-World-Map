import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const CAR_SPEC: VehicleSpec = {
  id: 'car',
  category: 'car',
  name: 'City Sedan',
  shortName: 'Sedan',
  tagline: 'Balanced handling & brisk street speed',
  badgeColor: '#e11d48',
  maxForwardSpeed: 24.5, // ~88 km/h
  maxReverseSpeed: 9.2,
  accelRate: 15.8,
  reverseRate: 11.2,
  brakeDecel: 27.0,
  coastDrag: 2.5,
  maxSteerAngle: 0.45,
  turnRateScale: 2.45,
  wheelRadius: 0.34,
  halfWidth: 0.96,
  halfLength: 2.15,
  cameraDist: 21,
  cameraHeight: 8.8,
  hornKind: 'car',
  engineBaseHz: 58,
};

export function createCarRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleSedan';
  const { track, disposeAll } = createResourceTracker();

  const paintMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.25, metalness: 0.6 }),
  );
  const trimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78, metalness: 0.18 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.8 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92, metalness: 0.04 }),
  );
  const rimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.88 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.45, roughness: 0.15 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.75, roughness: 0.2 }),
  );

  // Lower chassis skirt
  const underMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.88, 0.24, 4.26)), trimMat);
  underMesh.position.set(0, 0.36, 0);
  underMesh.castShadow = true;
  underMesh.receiveShadow = true;
  group.add(underMesh);

  // Main painted body shell
  const bodyMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.84, 0.52, 4.18)), paintMat);
  bodyMesh.position.set(0, 0.72, 0);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Sloped hood
  const hoodMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.74, 0.12, 1.28)), paintMat);
  hoodMesh.position.set(0, 0.96, -1.36);
  hoodMesh.rotation.x = 0.08;
  hoodMesh.castShadow = true;
  group.add(hoodMesh);

  // Tinted greenhouse cabin & roof
  const glassMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.52, 0.48, 2.08)), glassMat);
  glassMesh.position.set(0, 1.2, 0.16);
  glassMesh.castShadow = true;
  group.add(glassMesh);

  const roofMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.48, 0.12, 1.82)), paintMat);
  roofMesh.position.set(0, 1.46, 0.18);
  roofMesh.castShadow = true;
  group.add(roofMesh);

  // Bumpers & mirrors
  const bumperGeom = track(new THREE.BoxGeometry(1.88, 0.22, 0.16));
  const frontBumper = new THREE.Mesh(bumperGeom, trimMat);
  frontBumper.position.set(0, 0.44, -2.14);
  group.add(frontBumper);
  const rearBumper = new THREE.Mesh(bumperGeom, trimMat);
  rearBumper.position.set(0, 0.44, 2.14);
  group.add(rearBumper);

  const mirrorGeom = track(new THREE.BoxGeometry(0.18, 0.1, 0.14));
  for (const sx of [-0.98, 0.98]) {
    const m = new THREE.Mesh(mirrorGeom, paintMat);
    m.position.set(sx, 1.04, -0.52);
    group.add(m);
  }

  // Headlights & Taillights
  const lightGeom = track(new THREE.BoxGeometry(0.36, 0.14, 0.08));
  for (const sx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(lightGeom, headlightMat);
    hl.position.set(sx, 0.74, -2.1);
    group.add(hl);
    const tl = new THREE.Mesh(lightGeom, taillightMat);
    tl.position.set(sx, 0.78, 2.1);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.5, 5.2, -2.1);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, CAR_SPEC.wheelRadius, 0.26, [
    { x: -0.92, z: -1.32, front: true },
    { x: 0.92, z: -1.32, front: true },
    { x: -0.92, z: 1.32, front: false },
    { x: 0.92, z: 1.32, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: CAR_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
