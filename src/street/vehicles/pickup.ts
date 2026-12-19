import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const PICKUP_SPEC: VehicleSpec = {
  id: 'pickup',
  category: 'car',
  name: '4x4 Crew Pickup',
  shortName: 'Pickup',
  tagline: 'High-torque utility truck with open rear cargo bed',
  badgeColor: '#2563eb',
  regions: ['usa', 'global', 'uae', 'india'],
  maxForwardSpeed: 26.8, // ~96 km/h
  maxReverseSpeed: 9.8,
  accelRate: 15.6,
  reverseRate: 11.4,
  brakeDecel: 25.5,
  coastDrag: 2.3,
  maxSteerAngle: 0.44,
  turnRateScale: 2.2,
  wheelRadius: 0.41,
  halfWidth: 1.06,
  halfLength: 2.55,
  cameraDist: 23.5,
  cameraHeight: 9.6,
  hornKind: 'car',
  engineBaseHz: 52,
};

export function createPickupRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehiclePickup';
  const { track, disposeAll } = createResourceTracker();

  const paintMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.28, metalness: 0.55 }),
  );
  const bedMat = track(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85, metalness: 0.15 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.9 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.82 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92, metalness: 0.04 }),
  );
  const rimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.86 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.55, roughness: 0.14 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8, roughness: 0.2 }),
  );

  // Chassis ladder rails
  const chassis = new THREE.Mesh(track(new THREE.BoxGeometry(1.94, 0.26, 4.95)), bedMat);
  chassis.position.set(0, 0.44, 0);
  chassis.castShadow = true;
  group.add(chassis);

  // Front hood + bold grille
  const hood = new THREE.Mesh(track(new THREE.BoxGeometry(1.98, 0.68, 1.48)), paintMat);
  hood.position.set(0, 0.98, -1.68);
  hood.castShadow = true;
  group.add(hood);

  const grille = new THREE.Mesh(track(new THREE.BoxGeometry(1.42, 0.46, 0.1)), chromeMat);
  grille.position.set(0, 1.0, -2.44);
  group.add(grille);

  // Crew cabin
  const cabBody = new THREE.Mesh(track(new THREE.BoxGeometry(1.96, 0.64, 1.56)), paintMat);
  cabBody.position.set(0, 0.96, -0.2);
  cabBody.castShadow = true;
  group.add(cabBody);

  const cabGlass = new THREE.Mesh(track(new THREE.BoxGeometry(1.76, 0.56, 1.46)), glassMat);
  cabGlass.position.set(0, 1.52, -0.18);
  cabGlass.castShadow = true;
  group.add(cabGlass);

  const cabRoof = new THREE.Mesh(track(new THREE.BoxGeometry(1.72, 0.12, 1.38)), paintMat);
  cabRoof.position.set(0, 1.84, -0.18);
  group.add(cabRoof);

  // Open rear pickup bed (floor + 3 side walls)
  const bedFloor = new THREE.Mesh(track(new THREE.BoxGeometry(1.9, 0.14, 1.92)), bedMat);
  bedFloor.position.set(0, 0.86, 1.54);
  group.add(bedFloor);

  for (const sx of [-0.91, 0.91]) {
    const sideWall = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 0.58, 1.92)), paintMat);
    sideWall.position.set(sx, 1.12, 1.54);
    sideWall.castShadow = true;
    group.add(sideWall);
  }
  const tailgate = new THREE.Mesh(track(new THREE.BoxGeometry(1.96, 0.58, 0.14)), paintMat);
  tailgate.position.set(0, 1.12, 2.46);
  tailgate.castShadow = true;
  group.add(tailgate);

  // Bumpers & lights
  const fBumper = new THREE.Mesh(track(new THREE.BoxGeometry(2.02, 0.24, 0.18)), chromeMat);
  fBumper.position.set(0, 0.54, -2.5);
  group.add(fBumper);
  const rBumper = new THREE.Mesh(track(new THREE.BoxGeometry(2.02, 0.22, 0.18)), chromeMat);
  rBumper.position.set(0, 0.54, 2.52);
  group.add(rBumper);

  const hlGeom = track(new THREE.BoxGeometry(0.32, 0.22, 0.08));
  const tlGeom = track(new THREE.BoxGeometry(0.22, 0.34, 0.08));
  for (const sx of [-0.74, 0.74]) {
    const hl = new THREE.Mesh(hlGeom, headlightMat);
    hl.position.set(sx, 1.0, -2.44);
    group.add(hl);
    const tl = new THREE.Mesh(tlGeom, taillightMat);
    tl.position.set(sx, 1.12, 2.53);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.6, 5.6, -2.5);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, PICKUP_SPEC.wheelRadius, 0.3, [
    { x: -0.96, z: -1.52, front: true },
    { x: 0.96, z: -1.52, front: true },
    { x: -0.96, z: 1.54, front: false },
    { x: 0.96, z: 1.54, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: PICKUP_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
