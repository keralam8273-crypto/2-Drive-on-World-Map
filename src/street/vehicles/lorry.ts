import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const LORRY_SPEC: VehicleSpec = {
  id: 'lorry',
  category: 'heavy',
  name: 'Highway Goods Lorry',
  shortName: 'Lorry',
  tagline: 'Heavy-duty goods carrier with high road presence',
  badgeColor: '#d97706',
  maxForwardSpeed: 19.5, // ~70 km/h
  maxReverseSpeed: 6.4,
  accelRate: 8.2,
  reverseRate: 6.2,
  brakeDecel: 19.5,
  coastDrag: 1.9,
  maxSteerAngle: 0.41,
  turnRateScale: 1.9,
  wheelRadius: 0.48,
  halfWidth: 1.22,
  halfLength: 3.95,
  cameraDist: 26,
  cameraHeight: 10.6,
  hornKind: 'heavy',
  engineBaseHz: 35,
};

export function createLorryRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleLorry';
  const { track, disposeAll } = createResourceTracker();

  // Traditional Indian highway lorry styling: ochre-orange cab + maroon & timber cargo carrier
  const cabMat = track(
    new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.36, metalness: 0.32 }),
  );
  const goldAccentMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4, metalness: 0.25 }),
  );
  const cargoWoodMat = track(
    new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.85, metalness: 0.05 }),
  );
  const darkTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.82, metalness: 0.2 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.8 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.9 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.92, metalness: 0.04 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.45, roughness: 0.14 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8, roughness: 0.2 }),
  );

  // Steel ladder frame chassis
  const chassis = new THREE.Mesh(track(new THREE.BoxGeometry(2.1, 0.34, 7.6)), darkTrimMat);
  chassis.position.set(0, 0.62, 0);
  chassis.castShadow = true;
  group.add(chassis);

  // Front cab (nose + upright cockpit)
  const nose = new THREE.Mesh(track(new THREE.BoxGeometry(2.05, 0.96, 1.05)), cabMat);
  nose.position.set(0, 1.24, -3.28);
  nose.castShadow = true;
  group.add(nose);

  const cabBody = new THREE.Mesh(track(new THREE.BoxGeometry(2.26, 1.62, 1.72)), cabMat);
  cabBody.position.set(0, 1.56, -2.14);
  cabBody.castShadow = true;
  group.add(cabBody);

  // Cab roof crown & brow sign
  const cabCrown = new THREE.Mesh(track(new THREE.BoxGeometry(2.2, 0.28, 1.68)), goldAccentMat);
  cabCrown.position.set(0, 2.5, -2.14);
  group.add(cabCrown);

  const signTex = track(
    createVehicleSignTexture('#facc15', '#7c2d12', 'GOODS CARRIER', 'ALL KERALA PERMIT', '#dc2626'),
  );
  const signMat = track(new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4 }));
  const browSign = new THREE.Mesh(track(new THREE.BoxGeometry(1.75, 0.24, 0.05)), signMat);
  browSign.position.set(0, 2.52, -2.99);
  group.add(browSign);

  // Cab windshield & side glass
  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.64, 0.08)), glassMat);
  windshield.position.set(0, 2.02, -3.0);
  group.add(windshield);

  const sideGlass = new THREE.Mesh(track(new THREE.BoxGeometry(2.29, 0.58, 1.1)), glassMat);
  sideGlass.position.set(0, 2.0, -2.1);
  group.add(sideGlass);

  // Chrome front grille & heavy steel bumper
  const grille = new THREE.Mesh(track(new THREE.BoxGeometry(1.24, 0.56, 0.08)), chromeMat);
  grille.position.set(0, 1.24, -3.82);
  group.add(grille);

  const bumper = new THREE.Mesh(track(new THREE.BoxGeometry(2.36, 0.28, 0.22)), goldAccentMat);
  bumper.position.set(0, 0.62, -3.88);
  group.add(bumper);

  // Rear high-walled cargo carrier bed
  const cargoBed = new THREE.Mesh(track(new THREE.BoxGeometry(2.38, 1.56, 4.92)), cargoWoodMat);
  cargoBed.position.set(0, 1.56, 1.38);
  cargoBed.castShadow = true;
  cargoBed.receiveShadow = true;
  group.add(cargoBed);

  // Decorative yellow rib stripes along cargo sides
  const ribGeom = track(new THREE.BoxGeometry(2.42, 0.14, 4.96));
  for (const sy of [1.18, 2.16]) {
    const rib = new THREE.Mesh(ribGeom, goldAccentMat);
    rib.position.set(0, sy, 1.38);
    group.add(rib);
  }

  // Headlights & Taillights
  const lightGeom = track(new THREE.BoxGeometry(0.32, 0.18, 0.08));
  for (const sx of [-0.82, 0.82]) {
    const hl = new THREE.Mesh(lightGeom, headlightMat);
    hl.position.set(sx, 1.04, -3.84);
    group.add(hl);

    const tl = new THREE.Mesh(lightGeom, taillightMat);
    tl.position.set(sx, 0.88, 3.86);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.8, 5.6, -3.85);

  const wheels = addWheelPairOrSingle(group, track, tireMat, chromeMat, LORRY_SPEC.wheelRadius, 0.34, [
    { x: -1.02, z: -2.45, front: true },
    { x: 1.02, z: -2.45, front: true },
    { x: -1.02, z: 2.25, front: false },
    { x: 1.02, z: 2.25, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: LORRY_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
