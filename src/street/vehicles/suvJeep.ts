import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const SUV_JEEP_SPEC: VehicleSpec = {
  id: 'suv-jeep',
  category: 'car',
  name: 'SUV / Thar Jeep',
  shortName: 'Thar Jeep',
  tagline: 'High ground clearance & strong off-road grip',
  badgeColor: '#15803d',
  maxForwardSpeed: 26.0, // ~94 km/h
  maxReverseSpeed: 9.8,
  accelRate: 16.5,
  reverseRate: 12.0,
  brakeDecel: 26.0,
  coastDrag: 2.35,
  maxSteerAngle: 0.46,
  turnRateScale: 2.35,
  wheelRadius: 0.42,
  halfWidth: 1.04,
  halfLength: 2.25,
  cameraDist: 22,
  cameraHeight: 9.4,
  hornKind: 'car',
  engineBaseHz: 50,
};

export function createSuvJeepRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleSuvJeep';
  const { track, disposeAll } = createResourceTracker();

  const paintMat = track(
    new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.34, metalness: 0.42 }),
  );
  const roofHardtopMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.68, metalness: 0.16 }),
  );
  const bumperMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.82, metalness: 0.25 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x090f1d, roughness: 0.1, metalness: 0.8 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92, metalness: 0.05 }),
  );
  const rimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.85 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.18, metalness: 0.92 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.6, roughness: 0.14 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.78, roughness: 0.2 }),
  );

  // Elevated chassis frame & rugged side steps
  const frameMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.94, 0.28, 4.35)), bumperMat);
  frameMesh.position.set(0, 0.48, 0);
  frameMesh.castShadow = true;
  group.add(frameMesh);

  const stepGeom = track(new THREE.BoxGeometry(2.14, 0.08, 1.85));
  const steps = new THREE.Mesh(stepGeom, bumperMat);
  steps.position.set(0, 0.44, 0.05);
  group.add(steps);

  // Main boxy Jeep body
  const bodyMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.92, 0.66, 4.24)), paintMat);
  bodyMesh.position.set(0, 0.95, 0.06);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Prominent flat Jeep hood & vertical 7-slot grille block
  const hoodMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.78, 0.2, 1.48)), paintMat);
  hoodMesh.position.set(0, 1.32, -1.32);
  hoodMesh.castShadow = true;
  group.add(hoodMesh);

  const grilleMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.46, 0.12)), chromeMat);
  grilleMesh.position.set(0, 1.06, -2.08);
  group.add(grilleMesh);

  // Boxy upright cab + tinted windows + removable hardtop roof + roof rack
  const glassMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.76, 0.58, 2.26)), glassMat);
  glassMesh.position.set(0, 1.56, 0.45);
  glassMesh.castShadow = true;
  group.add(glassMesh);

  const hardtopMesh = new THREE.Mesh(track(new THREE.BoxGeometry(1.82, 0.14, 2.34)), roofHardtopMat);
  hardtopMesh.position.set(0, 1.89, 0.46);
  hardtopMesh.castShadow = true;
  group.add(hardtopMesh);

  const rackGeom = track(new THREE.BoxGeometry(1.62, 0.08, 1.85));
  const rackMesh = new THREE.Mesh(rackGeom, bumperMat);
  rackMesh.position.set(0, 2.0, 0.5);
  group.add(rackMesh);

  // Heavy front bullbar & rear bumper
  const bullbar = new THREE.Mesh(track(new THREE.BoxGeometry(1.96, 0.28, 0.2)), bumperMat);
  bullbar.position.set(0, 0.68, -2.2);
  group.add(bullbar);
  const rearBumper = new THREE.Mesh(track(new THREE.BoxGeometry(1.96, 0.24, 0.18)), bumperMat);
  rearBumper.position.set(0, 0.56, 2.22);
  group.add(rearBumper);

  // Tailgate-mounted spare wheel
  const spareTire = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.39, 0.39, 0.24, 14)).rotateX(Math.PI / 2),
    tireMat,
  );
  spareTire.position.set(0, 1.08, 2.28);
  spareTire.castShadow = true;
  group.add(spareTire);
  const spareRim = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.22, 0.22, 0.26, 10)).rotateX(Math.PI / 2),
    rimMat,
  );
  spareRim.position.set(0, 1.08, 2.28);
  group.add(spareRim);

  // Wheel arch flares
  const flareGeom = track(new THREE.BoxGeometry(0.22, 0.22, 0.96));
  for (const fx of [-0.98, 0.98]) {
    for (const fz of [-1.36, 1.36]) {
      const fl = new THREE.Mesh(flareGeom, bumperMat);
      fl.position.set(fx, 0.92, fz);
      group.add(fl);
    }
  }

  // Round Jeep headlights & square taillights
  const hlGeom = track(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 12)).rotateX(Math.PI / 2);
  const tlGeom = track(new THREE.BoxGeometry(0.26, 0.18, 0.08));
  for (const sx of [-0.66, 0.66]) {
    const hl = new THREE.Mesh(hlGeom, headlightMat);
    hl.position.set(sx, 1.06, -2.14);
    group.add(hl);
    const tl = new THREE.Mesh(tlGeom, taillightMat);
    tl.position.set(sx, 0.96, 2.2);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.7, 5.8, -2.2);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, SUV_JEEP_SPEC.wheelRadius, 0.3, [
    { x: -0.96, z: -1.36, front: true },
    { x: 0.96, z: -1.36, front: true },
    { x: -0.96, z: 1.36, front: false },
    { x: 0.96, z: 1.36, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: SUV_JEEP_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
