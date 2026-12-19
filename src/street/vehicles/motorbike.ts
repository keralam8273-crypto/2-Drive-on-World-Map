import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const MOTORBIKE_SPEC: VehicleSpec = {
  id: 'motorbike',
  category: 'two-wheeler',
  name: 'Classic Cruiser Bike',
  shortName: 'Bike',
  tagline: 'Nimble two-wheeler built for narrow lanes & quick gaps',
  badgeColor: '#334155',
  maxForwardSpeed: 28.5, // ~103 km/h
  maxReverseSpeed: 4.5,
  accelRate: 19.5,
  reverseRate: 6.5,
  brakeDecel: 29.0,
  coastDrag: 2.3,
  maxSteerAngle: 0.56,
  turnRateScale: 3.1,
  wheelRadius: 0.31,
  halfWidth: 0.48,
  halfLength: 1.15,
  cameraDist: 16.0,
  cameraHeight: 6.6,
  hornKind: 'bike',
  engineBaseHz: 84,
};

export function createMotorbikeRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleMotorbike';
  const { track, disposeAll } = createResourceTracker();

  const frameMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.65 }));
  const tankMat = track(new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.24, metalness: 0.62 }));
  const chromeMat = track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.92 }));
  const leatherMat = track(new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.75, metalness: 0.08 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92, metalness: 0.05 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.22, metalness: 0.88 }));
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.65, roughness: 0.15 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.85, roughness: 0.2 }),
  );

  // Engine block & main chassis spine
  const engine = new THREE.Mesh(track(new THREE.BoxGeometry(0.38, 0.42, 0.56)), chromeMat);
  engine.position.set(0, 0.48, 0.02);
  engine.castShadow = true;
  group.add(engine);

  const chassisBeam = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.22, 1.38)), frameMat);
  chassisBeam.position.set(0, 0.62, 0.06);
  group.add(chassisBeam);

  // Teardrop fuel tank
  const tank = new THREE.Mesh(track(new THREE.BoxGeometry(0.38, 0.3, 0.62)), tankMat);
  tank.position.set(0, 0.9, -0.25);
  tank.rotation.x = 0.08;
  tank.castShadow = true;
  group.add(tank);

  // Leather saddle & rear fender
  const seat = new THREE.Mesh(track(new THREE.BoxGeometry(0.34, 0.16, 0.76)), leatherMat);
  seat.position.set(0, 0.82, 0.38);
  seat.castShadow = true;
  group.add(seat);

  const rearFender = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.1, 0.55)), tankMat);
  rearFender.position.set(0, 0.68, 0.84);
  rearFender.rotation.x = -0.3;
  group.add(rearFender);

  // Chrome twin exhaust muffler
  const pipeGeom = track(new THREE.CylinderGeometry(0.055, 0.065, 1.05, 8)).rotateX(Math.PI / 2);
  for (const sx of [-0.24, 0.24]) {
    const pipe = new THREE.Mesh(pipeGeom, chromeMat);
    pipe.position.set(sx, 0.34, 0.42);
    group.add(pipe);
  }

  // Steered front fork, handlebar & classic round headlamp
  const forkPivot = new THREE.Group();
  forkPivot.position.set(0, 0.75, -0.68);
  group.add(forkPivot);

  const forkGeom = track(new THREE.CylinderGeometry(0.036, 0.036, 0.76, 8));
  for (const sx of [-0.14, 0.14]) {
    const fork = new THREE.Mesh(forkGeom, chromeMat);
    fork.position.set(sx, -0.1, -0.05);
    fork.rotation.x = 0.22;
    forkPivot.add(fork);
  }

  const handlebar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.025, 0.025, 0.78, 8)).rotateZ(Math.PI / 2), chromeMat);
  handlebar.position.set(0, 0.32, 0.04);
  forkPivot.add(handlebar);

  const hl = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.12, 0.12, 0.14, 12)).rotateX(Math.PI / 2),
    headlightMat,
  );
  hl.position.set(0, 0.16, -0.2);
  forkPivot.add(hl);

  const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.16, 0.1, 0.06)), taillightMat);
  tl.position.set(0, 0.74, 1.06);
  group.add(tl);

  addHeadlightGlowPlane(group, track, 1.4, 4.4, -1.1);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, MOTORBIKE_SPEC.wheelRadius, 0.15, [
    { x: 0, z: -0.78, front: true },
    { x: 0, z: 0.76, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: [...wheels.frontSteerPivots, forkPivot],
    wheelRadius: MOTORBIKE_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
