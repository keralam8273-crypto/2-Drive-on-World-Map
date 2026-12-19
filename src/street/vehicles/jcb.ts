import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const JCB_SPEC: VehicleSpec = {
  id: 'jcb',
  category: 'heavy',
  name: 'JCB Backhoe Loader',
  shortName: 'JCB',
  tagline: 'Heavy yellow earthmover with front bucket & rear boom',
  badgeColor: '#eab308',
  maxForwardSpeed: 11.8, // ~42 km/h
  maxReverseSpeed: 5.5,
  accelRate: 8.6,
  reverseRate: 6.4,
  brakeDecel: 24.0,
  coastDrag: 3.0,
  maxSteerAngle: 0.48,
  turnRateScale: 2.3,
  wheelRadius: 0.48,
  halfWidth: 1.15,
  halfLength: 2.65,
  cameraDist: 23,
  cameraHeight: 9.8,
  hornKind: 'heavy',
  engineBaseHz: 44,
};

export function createJcbRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleJcb';
  const { track, disposeAll } = createResourceTracker();

  const jcbYellowMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.34, metalness: 0.35 }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.72, metalness: 0.45 }),
  );
  const steelMat = track(
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.85 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.82 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.94, metalness: 0.04 }),
  );
  const rimYellowMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.35, metalness: 0.55 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.45, roughness: 0.14 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8, roughness: 0.2 }),
  );

  // Heavy lower tractor chassis
  const chassis = new THREE.Mesh(track(new THREE.BoxGeometry(1.52, 0.48, 3.2)), darkMetalMat);
  chassis.position.set(0, 0.68, 0);
  chassis.castShadow = true;
  group.add(chassis);

  // Front engine hood & radiator nose
  const hood = new THREE.Mesh(track(new THREE.BoxGeometry(1.12, 0.74, 1.48)), jcbYellowMat);
  hood.position.set(0, 1.24, -0.82);
  hood.castShadow = true;
  group.add(hood);

  const grille = new THREE.Mesh(track(new THREE.BoxGeometry(0.96, 0.52, 0.08)), darkMetalMat);
  grille.position.set(0, 1.22, -1.58);
  group.add(grille);

  // Vertical exhaust stack
  const stack = new THREE.Mesh(track(new THREE.CylinderGeometry(0.055, 0.055, 0.95, 8)), darkMetalMat);
  stack.position.set(-0.42, 2.02, -0.78);
  group.add(stack);

  // ROPS cab (no human driver inside)
  const cabGlass = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 1.18, 1.38)), glassMat);
  cabGlass.position.set(0, 1.88, 0.52);
  cabGlass.castShadow = true;
  group.add(cabGlass);

  const cabRoof = new THREE.Mesh(track(new THREE.BoxGeometry(1.48, 0.14, 1.52)), darkMetalMat);
  cabRoof.position.set(0, 2.52, 0.52);
  cabRoof.castShadow = true;
  group.add(cabRoof);

  // Cab corner pillars
  const pillarGeom = track(new THREE.BoxGeometry(0.1, 1.2, 0.1));
  for (const sx of [-0.67, 0.67]) {
    for (const sz of [-0.15, 1.19]) {
      const p = new THREE.Mesh(pillarGeom, jcbYellowMat);
      p.position.set(sx, 1.88, sz);
      group.add(p);
    }
  }

  // Front hydraulic loader arms + wide steel bucket
  const armGeom = track(new THREE.BoxGeometry(0.14, 0.18, 1.75));
  for (const sx of [-0.82, 0.82]) {
    const arm = new THREE.Mesh(armGeom, jcbYellowMat);
    arm.position.set(sx, 1.06, -1.45);
    arm.rotation.x = 0.24;
    arm.castShadow = true;
    group.add(arm);
  }

  const bucketBack = new THREE.Mesh(track(new THREE.BoxGeometry(2.18, 0.62, 0.12)), darkMetalMat);
  bucketBack.position.set(0, 0.72, -2.35);
  bucketBack.castShadow = true;
  group.add(bucketBack);

  const bucketFloor = new THREE.Mesh(track(new THREE.BoxGeometry(2.18, 0.1, 0.56)), darkMetalMat);
  bucketFloor.position.set(0, 0.44, -2.56);
  bucketFloor.castShadow = true;
  group.add(bucketFloor);

  // Rear excavator kingpost + folded travel boom & dipper arm
  const rearFrame = new THREE.Mesh(track(new THREE.BoxGeometry(1.56, 0.42, 0.45)), darkMetalMat);
  rearFrame.position.set(0, 0.82, 1.65);
  group.add(rearFrame);

  const boom = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 1.45, 0.26)), jcbYellowMat);
  boom.position.set(0, 1.65, 1.98);
  boom.rotation.x = -0.35;
  boom.castShadow = true;
  group.add(boom);

  const dipper = new THREE.Mesh(track(new THREE.BoxGeometry(0.2, 1.15, 0.2)), darkMetalMat);
  dipper.position.set(0, 1.62, 2.48);
  dipper.rotation.x = 0.42;
  dipper.castShadow = true;
  group.add(dipper);

  const rearBucket = new THREE.Mesh(track(new THREE.BoxGeometry(0.46, 0.42, 0.46)), steelMat);
  rearBucket.position.set(0, 1.04, 2.58);
  group.add(rearBucket);

  // Work headlights & rear lamps
  const lightGeom = track(new THREE.BoxGeometry(0.22, 0.14, 0.08));
  for (const sx of [-0.52, 0.52]) {
    const hl = new THREE.Mesh(lightGeom, headlightMat);
    hl.position.set(sx, 2.42, -0.2);
    group.add(hl);

    const tl = new THREE.Mesh(lightGeom, taillightMat);
    tl.position.set(sx, 1.12, 1.66);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.4, 4.8, -2.55);

  // Smaller steered front wheels + large rear tractor wheels
  const frontWheels = addWheelPairOrSingle(group, track, tireMat, rimYellowMat, 0.38, 0.28, [
    { x: -0.92, z: -1.16, front: true, yOffset: 0.38 },
    { x: 0.92, z: -1.16, front: true, yOffset: 0.38 },
  ]);
  const rearWheels = addWheelPairOrSingle(group, track, tireMat, rimYellowMat, 0.56, 0.4, [
    { x: -0.96, z: 0.88, front: false, yOffset: 0.56 },
    { x: 0.96, z: 0.88, front: false, yOffset: 0.56 },
  ]);

  return {
    group,
    rollingMeshes: [...frontWheels.rollingMeshes, ...rearWheels.rollingMeshes],
    frontSteerPivots: frontWheels.frontSteerPivots,
    wheelRadius: JCB_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
