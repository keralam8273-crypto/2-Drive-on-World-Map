import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const KSRTC_BUS_SPEC: VehicleSpec = {
  id: 'ksrtc-bus',
  category: 'heavy',
  name: 'KSRTC Super Fast',
  shortName: 'KSRTC',
  tagline: 'Iconic Kerala state express highway coach',
  badgeColor: '#dc2626',
  regions: ['india'],
  strictRegions: true,
  maxForwardSpeed: 21.5, // ~77 km/h
  maxReverseSpeed: 6.8,
  accelRate: 8.8,
  reverseRate: 6.5,
  brakeDecel: 20.5,
  coastDrag: 1.9,
  maxSteerAngle: 0.4,
  turnRateScale: 1.85,
  wheelRadius: 0.48,
  halfWidth: 1.24,
  halfLength: 4.85,
  cameraDist: 29,
  cameraHeight: 11.4,
  hornKind: 'heavy',
  engineBaseHz: 38,
};

export function createKsrtcBusRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleKsrtcBus';
  const { track, disposeAll } = createResourceTracker();

  // Authentic Kerala RTC Super Fast red & golden-yellow livery
  const redMat = track(
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.34, metalness: 0.38 }),
  );
  const yellowMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.36, metalness: 0.3 }),
  );
  const whiteRoofMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45, metalness: 0.15 }),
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
    new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.32, metalness: 0.82 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.45, roughness: 0.14 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8, roughness: 0.2 }),
  );

  // Chassis underframe & bumpers
  const chassis = new THREE.Mesh(track(new THREE.BoxGeometry(2.34, 0.38, 9.5)), darkTrimMat);
  chassis.position.set(0, 0.56, 0);
  chassis.castShadow = true;
  group.add(chassis);

  // Lower red skirt + bright yellow waist stripe
  const lowerBody = new THREE.Mesh(track(new THREE.BoxGeometry(2.42, 0.98, 9.56)), redMat);
  lowerBody.position.set(0, 1.24, 0);
  lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  group.add(lowerBody);

  const yellowBand = new THREE.Mesh(track(new THREE.BoxGeometry(2.45, 0.34, 9.6)), yellowMat);
  yellowBand.position.set(0, 1.66, 0);
  group.add(yellowBand);

  // Upper window band
  const windowBand = new THREE.Mesh(track(new THREE.BoxGeometry(2.38, 0.96, 9.42)), glassMat);
  windowBand.position.set(0, 2.3, 0);
  windowBand.castShadow = true;
  group.add(windowBand);

  // Red window pillars along sides
  const pillarGeom = track(new THREE.BoxGeometry(2.44, 0.98, 0.18));
  for (let z = -3.8; z <= 3.9; z += 1.54) {
    const p = new THREE.Mesh(pillarGeom, redMat);
    p.position.set(0, 2.3, z);
    group.add(p);
  }

  // Crown & roof
  const upperTrim = new THREE.Mesh(track(new THREE.BoxGeometry(2.4, 0.22, 9.48)), redMat);
  upperTrim.position.set(0, 2.88, 0);
  group.add(upperTrim);

  const roof = new THREE.Mesh(track(new THREE.BoxGeometry(2.22, 0.14, 9.2)), whiteRoofMat);
  roof.position.set(0, 3.04, 0);
  roof.castShadow = true;
  group.add(roof);

  // Roof luggage rack rails
  const rackRailGeom = track(new THREE.BoxGeometry(0.06, 0.12, 4.6));
  for (const sx of [-0.88, 0.88]) {
    const rail = new THREE.Mesh(rackRailGeom, darkTrimMat);
    rail.position.set(sx, 3.16, 1.4);
    group.add(rail);
  }

  // Front KSRTC destination board & chrome radiator grille
  const boardTex = track(createVehicleSignTexture('#facc15', '#7f1d1d', 'KSRTC', 'SUPER FAST', '#dc2626'));
  const boardMat = track(new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.4 }));
  const frontBoard = new THREE.Mesh(track(new THREE.BoxGeometry(1.76, 0.28, 0.05)), boardMat);
  frontBoard.position.set(0, 2.9, -4.77);
  group.add(frontBoard);

  const sideBoardGeom = track(new THREE.BoxGeometry(0.04, 0.3, 1.75));
  for (const sx of [-1.23, 1.23]) {
    const sb = new THREE.Mesh(sideBoardGeom, boardMat);
    sb.position.set(sx, 1.66, -1.6);
    group.add(sb);
  }

  const grille = new THREE.Mesh(track(new THREE.BoxGeometry(1.18, 0.42, 0.08)), darkTrimMat);
  grille.position.set(0, 1.05, -4.78);
  group.add(grille);

  // Long coach mirrors
  const mirrorArmGeom = track(new THREE.BoxGeometry(0.24, 0.26, 0.1));
  for (const sx of [-1.32, 1.32]) {
    const m = new THREE.Mesh(mirrorArmGeom, darkTrimMat);
    m.position.set(sx, 2.1, -4.55);
    group.add(m);
  }

  // Headlights & Taillights
  const hlGeom = track(new THREE.BoxGeometry(0.38, 0.18, 0.08));
  for (const sx of [-0.84, 0.84]) {
    const hl = new THREE.Mesh(hlGeom, headlightMat);
    hl.position.set(sx, 1.02, -4.78);
    group.add(hl);

    const tl = new THREE.Mesh(hlGeom, taillightMat);
    tl.position.set(sx, 1.08, 4.78);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.9, 6.2, -4.8);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, KSRTC_BUS_SPEC.wheelRadius, 0.34, [
    { x: -1.06, z: -2.95, front: true },
    { x: 1.06, z: -2.95, front: true },
    { x: -1.04, z: 2.6, front: false },
    { x: 1.04, z: 2.6, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: KSRTC_BUS_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
