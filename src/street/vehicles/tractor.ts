import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const TRACTOR_SPEC: VehicleSpec = {
  id: 'tractor',
  category: 'heavy',
  name: 'Farm Tractor',
  shortName: 'Tractor',
  tagline: 'All-terrain agricultural tractor with oversized rear tires',
  badgeColor: '#16a34a',
  maxForwardSpeed: 12.5,
  maxReverseSpeed: 5.0,
  accelRate: 6.8,
  reverseRate: 5.0,
  brakeDecel: 18.0,
  coastDrag: 2.4,
  maxSteerAngle: 0.56,
  turnRateScale: 2.3,
  wheelRadius: 0.68,
  halfWidth: 1.05,
  halfLength: 2.1,
  cameraDist: 17,
  cameraHeight: 7.4,
  hornKind: 'heavy',
  engineBaseHz: 28,
};

export function createTractorRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleTractor';
  const { track, disposeAll } = createResourceTracker();

  const bodyMat = track(
    new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.36, metalness: 0.25 }),
  );
  const accentMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.42, metalness: 0.22 }),
  );
  const metalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.68, metalness: 0.55 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.94, metalness: 0.04 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.3 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8 }),
  );

  // Heavy lower engine frame & axle housing
  const frame = new THREE.Mesh(track(new THREE.BoxGeometry(0.95, 0.46, 3.1)), metalMat);
  frame.position.set(0, 0.68, -0.05);
  frame.castShadow = true;
  group.add(frame);

  // Classic tapered engine hood
  const hood = new THREE.Mesh(track(new THREE.BoxGeometry(0.86, 0.72, 1.85)), bodyMat);
  hood.position.set(0, 1.24, -0.78);
  hood.castShadow = true;
  group.add(hood);

  const stripe = new THREE.Mesh(track(new THREE.BoxGeometry(0.89, 0.14, 1.88)), accentMat);
  stripe.position.set(0, 1.26, -0.78);
  group.add(stripe);

  // Vertical exhaust stack pipe
  const exhaust = new THREE.Mesh(track(new THREE.CylinderGeometry(0.055, 0.065, 1.05, 8)), metalMat);
  exhaust.position.set(-0.34, 1.98, -0.92);
  exhaust.castShadow = true;
  group.add(exhaust);

  // Rear cab fenders & open canopy roof
  for (const side of [-1, 1]) {
    const fender = new THREE.Mesh(track(new THREE.BoxGeometry(0.46, 0.18, 1.32)), bodyMat);
    fender.position.set(side * 0.86, 1.48, 0.78);
    fender.castShadow = true;
    group.add(fender);

    const post = new THREE.Mesh(track(new THREE.CylinderGeometry(0.045, 0.045, 1.15, 6)), metalMat);
    post.position.set(side * 0.56, 2.02, 1.12);
    group.add(post);
  }

  const canopy = new THREE.Mesh(track(new THREE.BoxGeometry(1.38, 0.1, 1.35)), bodyMat);
  canopy.position.set(0, 2.58, 0.72);
  canopy.castShadow = true;
  group.add(canopy);

  // Seat & steering column
  const seat = new THREE.Mesh(track(new THREE.BoxGeometry(0.56, 0.42, 0.52)), metalMat);
  seat.position.set(0, 1.38, 0.78);
  group.add(seat);

  // Headlights & taillights
  const hlGeom = track(new THREE.CylinderGeometry(0.09, 0.09, 0.1, 8)).rotateX(Math.PI / 2);
  for (const sx of [-0.36, 0.36]) {
    const hl = new THREE.Mesh(hlGeom, headlightMat);
    hl.position.set(sx, 1.18, -1.72);
    group.add(hl);
    const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 0.12, 0.06)), taillightMat);
    tl.position.set(sx * 2.2, 1.48, 1.44);
    group.add(tl);
  }
  addHeadlightGlowPlane(group, track, 2.0, 4.4, -1.75);

  const frontWheels = addWheelPairOrSingle(group, track, tireMat, accentMat, 0.36, 0.24, [
    { x: -0.68, z: -1.32, front: true },
    { x: 0.68, z: -1.32, front: true },
  ]);
  const rearWheels = addWheelPairOrSingle(group, track, tireMat, accentMat, 0.72, 0.38, [
    { x: -0.88, z: 0.82, front: false },
    { x: 0.88, z: 0.82, front: false },
  ]);

  return {
    group,
    rollingMeshes: [...frontWheels.rollingMeshes, ...rearWheels.rollingMeshes],
    frontSteerPivots: frontWheels.frontSteerPivots,
    wheelRadius: TRACTOR_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
