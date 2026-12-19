import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const TANKER_SPEC: VehicleSpec = {
  id: 'tanker',
  category: 'heavy',
  name: 'Fuel Tanker Lorry',
  shortName: 'Tanker',
  tagline: 'Heavy oil & petrol highway tanker carrier',
  badgeColor: '#dc2626',
  maxForwardSpeed: 18.5,
  maxReverseSpeed: 6.0,
  accelRate: 7.4,
  reverseRate: 5.5,
  brakeDecel: 18.5,
  coastDrag: 1.9,
  maxSteerAngle: 0.39,
  turnRateScale: 1.75,
  wheelRadius: 0.48,
  halfWidth: 1.24,
  halfLength: 4.3,
  cameraDist: 28,
  cameraHeight: 11,
  hornKind: 'heavy',
  engineBaseHz: 32,
};

export function createTankerRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleTanker';
  const { track, disposeAll } = createResourceTracker();

  const cabMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.36, metalness: 0.32 }),
  );
  const tankMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25, metalness: 0.62 }),
  );
  const stripeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.38, metalness: 0.25 }),
  );
  const chassisMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8, metalness: 0.25 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.9 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.82 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.92, metalness: 0.04 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.4 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8 }),
  );

  // Steel frame chassis
  const chassis = new THREE.Mesh(track(new THREE.BoxGeometry(2.12, 0.34, 8.2)), chassisMat);
  chassis.position.set(0, 0.62, 0.05);
  chassis.castShadow = true;
  group.add(chassis);

  // Cab body
  const cab = new THREE.Mesh(track(new THREE.BoxGeometry(2.26, 1.75, 2.1)), cabMat);
  cab.position.set(0, 1.62, -2.85);
  cab.castShadow = true;
  group.add(cab);

  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(2.04, 0.66, 0.08)), glassMat);
  windshield.position.set(0, 2.02, -3.92);
  group.add(windshield);

  const bumper = new THREE.Mesh(track(new THREE.BoxGeometry(2.38, 0.28, 0.22)), stripeMat);
  bumper.position.set(0, 0.62, -4.05);
  group.add(bumper);

  // Cylindrical pressurized fuel tank
  const tankGeom = track(new THREE.CylinderGeometry(1.06, 1.06, 5.45, 20)).rotateX(Math.PI / 2);
  const tank = new THREE.Mesh(tankGeom, tankMat);
  tank.position.set(0, 1.88, 1.3);
  tank.castShadow = true;
  tank.receiveShadow = true;
  group.add(tank);

  // Red safety hazard bands wrapping the tank
  const bandGeom = track(new THREE.CylinderGeometry(1.08, 1.08, 0.32, 20)).rotateX(Math.PI / 2);
  for (const bz of [-0.95, 1.3, 3.55]) {
    const band = new THREE.Mesh(bandGeom, stripeMat);
    band.position.set(0, 1.88, bz);
    group.add(band);
  }

  // Top safety walkway rail & hatches
  const hatchGeom = track(new THREE.CylinderGeometry(0.24, 0.24, 0.2, 12));
  for (const hz of [-0.15, 1.3, 2.75]) {
    const hatch = new THREE.Mesh(hatchGeom, chromeMat);
    hatch.position.set(0, 2.98, hz);
    group.add(hatch);
  }

  // Side hazard signage
  const signTex = track(createVehicleSignTexture('#dc2626', '#fef08a', 'FLAMMABLE', 'PETROL / OIL', '#f8fafc'));
  const signMat = track(new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.38 }));
  const signGeom = track(new THREE.PlaneGeometry(2.15, 0.52));
  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(signGeom, signMat);
    panel.position.set(side * 1.1, 1.92, 1.3);
    panel.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(panel);
  }

  // Rear lights & cab headlights
  const lightGeom = track(new THREE.BoxGeometry(0.32, 0.16, 0.08));
  for (const sx of [-0.82, 0.82]) {
    const hl = new THREE.Mesh(lightGeom, headlightMat);
    hl.position.set(sx, 1.02, -3.96);
    group.add(hl);
    const tl = new THREE.Mesh(lightGeom, taillightMat);
    tl.position.set(sx, 0.88, 4.18);
    group.add(tl);
  }
  addHeadlightGlowPlane(group, track, 2.8, 5.6, -4.0);

  const wheels = addWheelPairOrSingle(group, track, tireMat, chromeMat, TANKER_SPEC.wheelRadius, 0.34, [
    { x: -1.04, z: -2.95, front: true },
    { x: 1.04, z: -2.95, front: true },
    { x: -1.04, z: 1.75, front: false },
    { x: 1.04, z: 1.75, front: false },
    { x: -1.04, z: 2.85, front: false },
    { x: 1.04, z: 2.85, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: TANKER_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
