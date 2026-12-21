import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const LONDON_CAB_SPEC: VehicleSpec = {
  id: 'london-cab',
  category: 'car',
  name: 'London Black Cab',
  shortName: 'Black Cab',
  tagline: 'Iconic UK Hackney carriage with tight turning lock',
  badgeColor: '#1e293b',
  regions: ['uk', 'europe'],
  maxForwardSpeed: 23.0,
  maxReverseSpeed: 8.6,
  accelRate: 14.2,
  reverseRate: 10.5,
  brakeDecel: 26.0,
  coastDrag: 2.5,
  maxSteerAngle: 0.56,
  turnRateScale: 2.75,
  wheelRadius: 0.34,
  halfWidth: 0.94,
  halfLength: 2.25,
  cameraDist: 21,
  cameraHeight: 8.8,
  hornKind: 'car',
  engineBaseHz: 54,
};

export const DOUBLE_DECKER_SPEC: VehicleSpec = {
  id: 'double-decker',
  category: 'heavy',
  name: 'Red Double-Decker Bus',
  shortName: '2-Decker',
  tagline: 'Classic two-story city transit coach with panoramic top deck',
  badgeColor: '#dc2626',
  regions: ['uk', 'europe', 'uae'],
  maxForwardSpeed: 19.5,
  maxReverseSpeed: 6.2,
  accelRate: 8.0,
  reverseRate: 6.0,
  brakeDecel: 19.5,
  coastDrag: 1.85,
  maxSteerAngle: 0.4,
  turnRateScale: 1.75,
  wheelRadius: 0.48,
  halfWidth: 1.24,
  halfLength: 4.95,
  cameraDist: 31,
  cameraHeight: 13.0,
  hornKind: 'heavy',
  engineBaseHz: 36,
};

export const NYC_TAXI_SPEC: VehicleSpec = {
  id: 'nyc-taxi',
  category: 'car',
  name: 'Yellow Metro Taxi',
  shortName: 'Yellow Cab',
  tagline: 'High-visibility yellow city cab built for avenues',
  badgeColor: '#eab308',
  regions: ['usa', 'global'],
  maxForwardSpeed: 25.5,
  maxReverseSpeed: 9.5,
  accelRate: 16.0,
  reverseRate: 11.2,
  brakeDecel: 27.0,
  coastDrag: 2.4,
  maxSteerAngle: 0.45,
  turnRateScale: 2.45,
  wheelRadius: 0.34,
  halfWidth: 0.96,
  halfLength: 2.2,
  cameraDist: 21,
  cameraHeight: 8.8,
  hornKind: 'car',
  engineBaseHz: 58,
};

export const JDM_TAXI_SPEC: VehicleSpec = {
  id: 'jdm-taxi',
  category: 'car',
  name: 'Tokyo Comfort Taxi',
  shortName: 'Tokyo Cab',
  tagline: 'Crisp JDM box sedan taxi with roof lantern & chrome mirrors',
  badgeColor: '#10b981',
  regions: ['japan'],
  maxForwardSpeed: 24.5,
  maxReverseSpeed: 9.0,
  accelRate: 15.2,
  reverseRate: 11.0,
  brakeDecel: 27.5,
  coastDrag: 2.5,
  maxSteerAngle: 0.46,
  turnRateScale: 2.5,
  wheelRadius: 0.33,
  halfWidth: 0.92,
  halfLength: 2.15,
  cameraDist: 20.5,
  cameraHeight: 8.6,
  hornKind: 'car',
  engineBaseHz: 60,
};

export const KEI_VAN_SPEC: VehicleSpec = {
  id: 'kei-van',
  category: 'car',
  name: 'Kei Micro Van',
  shortName: 'Kei Van',
  tagline: 'Ultra-compact Japanese urban delivery micro-van',
  badgeColor: '#f8fafc',
  regions: ['japan', 'thailand'],
  maxForwardSpeed: 20.5,
  maxReverseSpeed: 8.0,
  accelRate: 13.8,
  reverseRate: 10.0,
  brakeDecel: 25.0,
  coastDrag: 2.6,
  maxSteerAngle: 0.54,
  turnRateScale: 2.85,
  wheelRadius: 0.28,
  halfWidth: 0.78,
  halfLength: 1.65,
  cameraDist: 18.5,
  cameraHeight: 8.0,
  hornKind: 'car',
  engineBaseHz: 76,
};

export const SUPERCAR_SPEC: VehicleSpec = {
  id: 'supercar',
  category: 'car',
  name: 'Desert GT Supercar',
  shortName: 'Supercar',
  tagline: 'Low-slung twin-turbo coupe built for grand boulevards',
  badgeColor: '#f97316',
  regions: ['uae', 'usa', 'europe', 'global'],
  maxForwardSpeed: 89.0, // ~320 km/h authentic GT supercar top speed!
  maxReverseSpeed: 16.0,
  accelRate: 38.0,
  reverseRate: 16.0,
  brakeDecel: 44.0,
  coastDrag: 1.85,
  maxSteerAngle: 0.43,
  turnRateScale: 2.65,
  wheelRadius: 0.34,
  halfWidth: 1.0,
  halfLength: 2.2,
  cameraDist: 20.5,
  cameraHeight: 8.2,
  hornKind: 'car',
  engineBaseHz: 72,
};

export const TUK_TUK_SPEC: VehicleSpec = {
  id: 'tuk-tuk',
  category: 'three-wheeler',
  name: 'Bangkok Royal Tuk-Tuk',
  shortName: 'Tuk-Tuk',
  tagline: 'Open-sided Southeast Asian 3-wheeler with striped canopy',
  badgeColor: '#2563eb',
  regions: ['thailand'],
  strictRegions: true,
  maxForwardSpeed: 16.5,
  maxReverseSpeed: 6.2,
  accelRate: 13.8,
  reverseRate: 9.0,
  brakeDecel: 24.0,
  coastDrag: 2.8,
  maxSteerAngle: 0.62,
  turnRateScale: 3.35,
  wheelRadius: 0.24,
  halfWidth: 0.74,
  halfLength: 1.44,
  cameraDist: 17.5,
  cameraHeight: 7.4,
  hornKind: 'auto',
  engineBaseHz: 94,
};

function createStandardCabRig(
  name: string,
  bodyHex: number,
  roofSignBg: string,
  roofSignText: string,
  roofSignTitle: string,
  spec: VehicleSpec,
  boxy = false,
): VehicleModelRig {
  const group = new THREE.Group();
  group.name = name;
  const { track, disposeAll } = createResourceTracker();

  const paintMat = track(new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.26, metalness: 0.52 }));
  const trimMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.78, metalness: 0.16 }));
  const glassMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.82 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.92, metalness: 0.04 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.88 }));
  const hlMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.5, roughness: 0.15 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.78, roughness: 0.2 }),
  );

  const skirt = new THREE.Mesh(track(new THREE.BoxGeometry(1.86, 0.22, 4.32)), trimMat);
  skirt.position.set(0, 0.36, 0);
  skirt.castShadow = true;
  group.add(skirt);

  const body = new THREE.Mesh(track(new THREE.BoxGeometry(1.84, boxy ? 0.62 : 0.52, 4.24)), paintMat);
  body.position.set(0, 0.74, 0);
  body.castShadow = true;
  group.add(body);

  const cabin = new THREE.Mesh(track(new THREE.BoxGeometry(1.56, boxy ? 0.64 : 0.52, 2.26)), glassMat);
  cabin.position.set(0, boxy ? 1.35 : 1.24, 0.14);
  cabin.castShadow = true;
  group.add(cabin);

  const roof = new THREE.Mesh(track(new THREE.BoxGeometry(1.52, 0.12, 2.02)), paintMat);
  roof.position.set(0, boxy ? 1.7 : 1.53, 0.14);
  roof.castShadow = true;
  group.add(roof);

  // Illuminated Taxi Roof Sign
  const signTex = track(createVehicleSignTexture(roofSignBg, roofSignText, roofSignTitle));
  const signMat = track(
    new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: new THREE.Color(roofSignBg),
      emissiveIntensity: 0.45,
      roughness: 0.35,
    }),
  );
  const signMesh = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 0.2, 0.22)), signMat);
  signMesh.position.set(0, boxy ? 1.84 : 1.67, -0.35);
  group.add(signMesh);

  const lightGeom = track(new THREE.BoxGeometry(0.32, 0.14, 0.08));
  for (const sx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(lightGeom, hlMat);
    hl.position.set(sx, 0.74, -2.14);
    group.add(hl);
    const tl = new THREE.Mesh(lightGeom, taillightMat);
    tl.position.set(sx, 0.78, 2.14);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.5, 5.2, -2.15);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, spec.wheelRadius, 0.26, [
    { x: -0.92, z: -1.32, front: true },
    { x: 0.92, z: -1.32, front: true },
    { x: -0.92, z: 1.32, front: false },
    { x: 0.92, z: 1.32, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: spec.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}

export function createLondonCabRig(): VehicleModelRig {
  return createStandardCabRig('VehicleLondonCab', 0x0f172a, '#f59e0b', '#0f172a', 'TAXI', LONDON_CAB_SPEC, true);
}

export function createNycTaxiRig(): VehicleModelRig {
  return createStandardCabRig('VehicleNycTaxi', 0xfacc15, '#111827', '#facc15', 'TAXI', NYC_TAXI_SPEC, false);
}

export function createJdmTaxiRig(): VehicleModelRig {
  return createStandardCabRig('VehicleJdmTaxi', 0x059669, '#fef08a', '#111827', '空車', JDM_TAXI_SPEC, true);
}

export function createDoubleDeckerRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleDoubleDecker';
  const { track, disposeAll } = createResourceTracker();

  const redMat = track(new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.34, metalness: 0.32 }));
  const creamMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));
  const trimMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.78 }));
  const glassMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.8 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x0b0f19, roughness: 0.92 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.25, metalness: 0.82 }));
  const hlMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.5, roughness: 0.15 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8, roughness: 0.2 }),
  );

  // Lower deck
  const lowerBody = new THREE.Mesh(track(new THREE.BoxGeometry(2.42, 1.35, 9.65)), redMat);
  lowerBody.position.set(0, 1.16, 0);
  lowerBody.castShadow = true;
  group.add(lowerBody);

  const lowerGlass = new THREE.Mesh(track(new THREE.BoxGeometry(2.46, 0.74, 8.9)), glassMat);
  lowerGlass.position.set(0, 1.48, -0.1);
  group.add(lowerGlass);

  // Mid deck waist band
  const band = new THREE.Mesh(track(new THREE.BoxGeometry(2.46, 0.28, 9.7)), redMat);
  band.position.set(0, 2.02, 0);
  group.add(band);

  // Upper deck
  const upperBody = new THREE.Mesh(track(new THREE.BoxGeometry(2.4, 1.48, 9.55)), redMat);
  upperBody.position.set(0, 2.9, 0);
  upperBody.castShadow = true;
  group.add(upperBody);

  const upperGlass = new THREE.Mesh(track(new THREE.BoxGeometry(2.44, 0.82, 9.1)), glassMat);
  upperGlass.position.set(0, 2.96, -0.05);
  group.add(upperGlass);

  const roofCap = new THREE.Mesh(track(new THREE.BoxGeometry(2.3, 0.16, 9.35)), creamMat);
  roofCap.position.set(0, 3.72, 0);
  group.add(roofCap);

  // Destination blind on front upper deck
  const destTex = track(createVehicleSignTexture('#090d16', '#fde68a', 'PICCADILLY', 'ROUTE 15', '#dc2626'));
  const destMat = track(new THREE.MeshStandardMaterial({ map: destTex, roughness: 0.4 }));
  const destSign = new THREE.Mesh(track(new THREE.BoxGeometry(1.5, 0.34, 0.06)), destMat);
  destSign.position.set(0, 2.28, -4.84);
  group.add(destSign);

  const bumper = new THREE.Mesh(track(new THREE.BoxGeometry(2.46, 0.28, 0.18)), trimMat);
  bumper.position.set(0, 0.52, -4.88);
  group.add(bumper);

  const hlGeom = track(new THREE.BoxGeometry(0.32, 0.18, 0.08));
  for (const sx of [-0.88, 0.88]) {
    const hl = new THREE.Mesh(hlGeom, hlMat);
    hl.position.set(sx, 0.78, -4.85);
    group.add(hl);
    const tl = new THREE.Mesh(hlGeom, taillightMat);
    tl.position.set(sx, 0.96, 4.85);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.9, 6.2, -4.9);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, DOUBLE_DECKER_SPEC.wheelRadius, 0.32, [
    { x: -1.06, z: -2.95, front: true },
    { x: 1.06, z: -2.95, front: true },
    { x: -1.06, z: 2.75, front: false },
    { x: 1.06, z: 2.75, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: DOUBLE_DECKER_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}

export function createKeiVanRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleKeiVan';
  const { track, disposeAll } = createResourceTracker();

  const whiteMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.32, metalness: 0.28 }));
  const trimMat = track(new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8 }));
  const glassMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.82 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.26, metalness: 0.82 }));
  const hlMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.45 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.78 }),
  );

  const lower = new THREE.Mesh(track(new THREE.BoxGeometry(1.48, 0.72, 3.22)), whiteMat);
  lower.position.set(0, 0.68, 0);
  lower.castShadow = true;
  group.add(lower);

  const upper = new THREE.Mesh(track(new THREE.BoxGeometry(1.44, 0.7, 3.06)), whiteMat);
  upper.position.set(0, 1.38, 0.04);
  upper.castShadow = true;
  group.add(upper);

  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(1.34, 0.56, 0.08)), glassMat);
  windshield.position.set(0, 1.36, -1.5);
  group.add(windshield);

  const sideWin = new THREE.Mesh(track(new THREE.BoxGeometry(1.46, 0.46, 1.15)), glassMat);
  sideWin.position.set(0, 1.38, -0.78);
  group.add(sideWin);

  const bumper = new THREE.Mesh(track(new THREE.BoxGeometry(1.5, 0.22, 0.14)), trimMat);
  bumper.position.set(0, 0.42, -1.64);
  group.add(bumper);

  for (const sx of [-0.52, 0.52]) {
    const hl = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.18, 0.06)), hlMat);
    hl.position.set(sx, 0.74, -1.62);
    group.add(hl);
    const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.16, 0.34, 0.06)), taillightMat);
    tl.position.set(sx, 0.76, 1.62);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.0, 4.5, -1.65);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, KEI_VAN_SPEC.wheelRadius, 0.2, [
    { x: -0.74, z: -1.04, front: true },
    { x: 0.74, z: -1.04, front: true },
    { x: -0.74, z: 1.04, front: false },
    { x: 0.74, z: 1.04, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: KEI_VAN_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}

export function createSupercarRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleSupercar';
  const { track, disposeAll } = createResourceTracker();

  const paintMat = track(new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.18, metalness: 0.68 }));
  const carbonMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.4, metalness: 0.55 }));
  const glassMat = track(new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.06, metalness: 0.88 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.9 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.18, metalness: 0.92 }));
  const hlMat = track(
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe0f2fe, emissiveIntensity: 1.8 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.95 }),
  );

  // Low aero splitter & wide body shell
  const splitter = new THREE.Mesh(track(new THREE.BoxGeometry(1.98, 0.14, 4.38)), carbonMat);
  splitter.position.set(0, 0.25, 0);
  splitter.castShadow = true;
  group.add(splitter);

  const chassis = new THREE.Mesh(track(new THREE.BoxGeometry(1.94, 0.44, 4.26)), paintMat);
  chassis.position.set(0, 0.52, 0);
  chassis.castShadow = true;
  group.add(chassis);

  const canopy = new THREE.Mesh(track(new THREE.BoxGeometry(1.48, 0.38, 1.98)), glassMat);
  canopy.position.set(0, 0.9, 0.08);
  canopy.castShadow = true;
  group.add(canopy);

  const roof = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.08, 1.4)), paintMat);
  roof.position.set(0, 1.1, 0.12);
  group.add(roof);

  // Rear GT spoiler wing
  for (const sx of [-0.52, 0.52]) {
    const pylon = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.32, 0.18)), carbonMat);
    pylon.position.set(sx, 0.88, 1.9);
    group.add(pylon);
  }
  const wing = new THREE.Mesh(track(new THREE.BoxGeometry(1.88, 0.08, 0.34)), carbonMat);
  wing.position.set(0, 1.06, 1.95);
  wing.rotation.x = 0.12;
  wing.castShadow = true;
  group.add(wing);

  for (const sx of [-0.7, 0.7]) {
    const hl = new THREE.Mesh(track(new THREE.BoxGeometry(0.34, 0.09, 0.08)), hlMat);
    hl.position.set(sx, 0.56, -2.14);
    group.add(hl);
    const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.38, 0.09, 0.08)), taillightMat);
    tl.position.set(sx, 0.6, 2.14);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.6, 6.0, -2.2);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, SUPERCAR_SPEC.wheelRadius, 0.3, [
    { x: -0.96, z: -1.36, front: true },
    { x: 0.96, z: -1.36, front: true },
    { x: -0.96, z: 1.36, front: false },
    { x: 0.96, z: 1.36, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: SUPERCAR_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}

export function createTukTukRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleTukTuk';
  const { track, disposeAll } = createResourceTracker();

  const blueMat = track(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.3, metalness: 0.5 }));
  const stripeMat = track(new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.38 }));
  const canopyMat = track(new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.65 }));
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.92 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.88 }));
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0x05070b, roughness: 0.04, metalness: 0.92, clearcoat: 1.0 }),
  );
  const hlMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.55 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8 }),
  );

  const floor = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.16, 2.68)), blueMat);
  floor.position.set(0, 0.26, 0.05);
  floor.castShadow = true;
  group.add(floor);

  const frontCowl = new THREE.Mesh(track(new THREE.BoxGeometry(1.22, 0.82, 0.86)), blueMat);
  frontCowl.position.set(0, 0.72, -0.84);
  frontCowl.castShadow = true;
  group.add(frontCowl);

  const rearBench = new THREE.Mesh(track(new THREE.BoxGeometry(1.38, 0.7, 1.58)), blueMat);
  rearBench.position.set(0, 0.66, 0.46);
  rearBench.castShadow = true;
  group.add(rearBench);

  const trim = new THREE.Mesh(track(new THREE.BoxGeometry(1.42, 0.16, 1.64)), stripeMat);
  trim.position.set(0, 1.04, 0.46);
  group.add(trim);

  // Enclosed dark-tinted cabin shell with closed sides so empty interior is hidden
  const cabinShell = new THREE.Mesh(track(new THREE.BoxGeometry(1.28, 0.66, 1.88)), blueMat);
  cabinShell.position.set(0, 1.42, 0.28);
  cabinShell.castShadow = true;
  group.add(cabinShell);

  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(1.18, 0.6, 0.08)), glassMat);
  windshield.position.set(0, 1.42, -0.72);
  windshield.rotation.x = 0.24;
  group.add(windshield);

  for (const side of [-1, 1]) {
    const sw = new THREE.Mesh(track(new THREE.BoxGeometry(0.05, 0.46, 1.46)), glassMat);
    sw.position.set(side * 0.65, 1.44, 0.26);
    group.add(sw);
  }

  const rearWin = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 0.44, 0.06)), glassMat);
  rearWin.position.set(0, 1.44, 1.24);
  group.add(rearWin);

  const roof = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.16, 2.06)), canopyMat);
  roof.position.set(0, 1.81, 0.26);
  roof.castShadow = true;
  group.add(roof);

  const hl = new THREE.Mesh(track(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 12)).rotateX(Math.PI / 2), hlMat);
  hl.position.set(0, 0.74, -1.29);
  group.add(hl);

  const tlGeom = track(new THREE.BoxGeometry(0.22, 0.12, 0.06));
  for (const sx of [-0.48, 0.48]) {
    const tl = new THREE.Mesh(tlGeom, taillightMat);
    tl.position.set(sx, 0.7, 1.28);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 1.8, 4.0, -1.25);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, TUK_TUK_SPEC.wheelRadius, 0.18, [
    { x: 0, z: -1.0, front: true },
    { x: -0.64, z: 0.88, front: false },
    { x: 0.64, z: 0.88, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: TUK_TUK_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
