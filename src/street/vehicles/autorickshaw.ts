import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const AUTORICKSHAW_SPEC: VehicleSpec = {
  id: 'autorickshaw',
  category: 'three-wheeler',
  name: 'Modern Enclosed Auto',
  shortName: 'Auto',
  tagline: 'Sleek enclosed 3-wheeler with closed doors & dark tinted glass',
  badgeColor: '#eab308',
  maxForwardSpeed: 19.5, // ~70 km/h
  maxReverseSpeed: 7.0,
  accelRate: 14.8,
  reverseRate: 9.2,
  brakeDecel: 26.0,
  coastDrag: 2.6,
  maxSteerAngle: 0.62,
  turnRateScale: 3.35,
  wheelRadius: 0.25,
  halfWidth: 0.74,
  halfLength: 1.48,
  cameraDist: 16.0,
  cameraHeight: 6.5,
  hornKind: 'auto',
  engineBaseHz: 94,
};

export function createAutorickshawRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleAutorickshawEnclosed';
  const { track, disposeAll } = createResourceTracker();

  const lowerBodyMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x111827,
      roughness: 0.22,
      metalness: 0.48,
      clearcoat: 0.94,
      clearcoatRoughness: 0.06,
    }),
  );
  const yellowAccentMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xfacc15,
      roughness: 0.24,
      metalness: 0.34,
      clearcoat: 0.88,
    }),
  );
  const roofMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xfbbf24,
      roughness: 0.26,
      metalness: 0.28,
      clearcoat: 0.82,
    }),
  );
  // Opaque ultra-dark tinted black glass so empty interior is completely hidden
  const tintedBlackGlassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x05070b,
      roughness: 0.04,
      metalness: 0.9,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.4,
    }),
  );
  const trimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.65, metalness: 0.3 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.94 }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x0a0d14, roughness: 0.92 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.26, metalness: 0.85 }));
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfefce8, emissive: 0xfef08a, emissiveIntensity: 1.8 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.95 }),
  );
  const turnMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0xea580c, emissiveIntensity: 1.0 }),
  );

  // Heavy lower chassis platform
  const floor = new THREE.Mesh(track(new THREE.BoxGeometry(1.38, 0.16, 2.52)), trimMat);
  floor.position.set(0, 0.28, 0.06);
  floor.castShadow = true;
  group.add(floor);

  // Sculpted aero front nose fairing
  const noseShape = new THREE.Shape();
  noseShape.moveTo(-1.32, 0.34);
  noseShape.quadraticCurveTo(-1.42, 0.68, -1.16, 1.08);
  noseShape.lineTo(-0.56, 1.12);
  noseShape.lineTo(-0.52, 0.32);
  noseShape.closePath();
  const noseGeom = track(
    new THREE.ExtrudeGeometry(noseShape, {
      depth: 1.24,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 4,
    }),
  );
  noseGeom.translate(0, 0, -0.62);
  noseGeom.rotateY(-Math.PI / 2);
  noseGeom.computeVertexNormals();
  const noseMesh = new THREE.Mesh(noseGeom, lowerBodyMat);
  noseMesh.castShadow = true;
  noseMesh.receiveShadow = true;
  group.add(noseMesh);

  // Yellow aero nose brow stripe
  const noseBand = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.14, 0.68)), yellowAccentMat);
  noseBand.position.set(0, 1.05, -0.84);
  noseBand.castShadow = true;
  group.add(noseBand);

  // Fully enclosed solid lower body shell with CLOSED doors left & right
  const lowerHull = new THREE.Mesh(track(new THREE.BoxGeometry(1.42, 0.72, 1.98)), lowerBodyMat);
  lowerHull.position.set(0, 0.66, 0.34);
  lowerHull.castShadow = true;
  lowerHull.receiveShadow = true;
  group.add(lowerHull);

  // Yellow horizontal signature waist beltline wrapping all 4 sides
  const waistBelt = new THREE.Mesh(track(new THREE.BoxGeometry(1.45, 0.16, 2.02)), yellowAccentMat);
  waistBelt.position.set(0, 1.04, 0.34);
  group.add(waistBelt);

  // Opaque dark cabin core so zero light/gaps reveal an empty interior from any angle
  const cabinCore = new THREE.Mesh(track(new THREE.BoxGeometry(1.32, 0.66, 1.92)), lowerBodyMat);
  cabinCore.position.set(0, 1.44, 0.32);
  cabinCore.castShadow = true;
  group.add(cabinCore);

  // Flush sloped dark-black tinted panoramic front windshield
  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(1.24, 0.66, 0.08)), tintedBlackGlassMat);
  windshield.position.set(0, 1.42, -0.78);
  windshield.rotation.x = 0.34;
  group.add(windshield);

  // Windshield frame wiper bar
  const wiper = new THREE.Mesh(track(new THREE.BoxGeometry(0.46, 0.035, 0.04)), chromeMat);
  wiper.position.set(0.08, 1.26, -0.88);
  wiper.rotation.z = -0.3;
  group.add(wiper);

  // Flush closed side doors + dark tinted side windows + chrome door handles on both sides
  for (const side of [-1, 1] as const) {
    // Door panel crease lines
    const seamFront = new THREE.Mesh(track(new THREE.BoxGeometry(0.03, 0.64, 0.03)), trimMat);
    seamFront.position.set(side * 0.72, 0.68, -0.22);
    group.add(seamFront);
    const seamMid = new THREE.Mesh(track(new THREE.BoxGeometry(0.03, 0.64, 0.03)), trimMat);
    seamMid.position.set(side * 0.72, 0.68, 0.42);
    group.add(seamMid);

    // Chrome door handle
    const handle = new THREE.Mesh(track(new THREE.BoxGeometry(0.045, 0.05, 0.16)), chromeMat);
    handle.position.set(side * 0.735, 0.94, 0.24);
    group.add(handle);

    // Front side tinted black glass window
    const fwdWin = new THREE.Mesh(track(new THREE.BoxGeometry(0.05, 0.48, 0.68)), tintedBlackGlassMat);
    fwdWin.position.set(side * 0.695, 1.44, -0.26);
    group.add(fwdWin);

    // Rear passenger tinted black glass window
    const rearWin = new THREE.Mesh(track(new THREE.BoxGeometry(0.05, 0.48, 0.86)), tintedBlackGlassMat);
    rearWin.position.set(side * 0.695, 1.44, 0.68);
    group.add(rearWin);

    // Body-colored B-pillar dividing front & rear closed doors
    const bPillar = new THREE.Mesh(track(new THREE.BoxGeometry(0.07, 0.66, 0.14)), lowerBodyMat);
    bPillar.position.set(side * 0.685, 1.44, 0.16);
    group.add(bPillar);

    // Side mirrors
    const mirror = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 0.1, 0.08)), trimMat);
    mirror.position.set(side * 0.8, 1.24, -0.66);
    group.add(mirror);
  }

  // Rear solid tailgate + dark tinted rear glass window
  const rearWindow = new THREE.Mesh(track(new THREE.BoxGeometry(1.12, 0.46, 0.06)), tintedBlackGlassMat);
  rearWindow.position.set(0, 1.44, 1.29);
  group.add(rearWindow);

  // Rounded aerodynamic hard-top yellow roof shell + luggage rail
  const roofCap = new THREE.Mesh(track(new THREE.BoxGeometry(1.38, 0.16, 2.08)), roofMat);
  roofCap.position.set(0, 1.81, 0.28);
  roofCap.castShadow = true;
  group.add(roofCap);
  const roofCrown = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.68, 0.68, 2.02, 16, 1, false, 0, Math.PI))
      .rotateZ(Math.PI / 2)
      .rotateY(Math.PI / 2),
    roofMat,
  );
  roofCrown.scale.set(1, 0.22, 1);
  roofCrown.position.set(0, 1.85, 0.28);
  group.add(roofCrown);

  // Chrome roof luggage bars
  for (const sx of [-0.46, 0.46]) {
    const rail = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.05, 1.38)), chromeMat);
    rail.position.set(sx, 1.98, 0.36);
    group.add(rail);
  }

  // Rounded front wheel mudguard & bumper
  const fender = new THREE.Mesh(
    track(new THREE.TorusGeometry(0.32, 0.08, 8, 14, Math.PI)).rotateY(Math.PI / 2),
    yellowAccentMat,
  );
  fender.position.set(0, 0.31, -1.04);
  group.add(fender);

  const frontBumper = new THREE.Mesh(track(new THREE.BoxGeometry(1.32, 0.16, 0.14)), chromeMat);
  frontBumper.position.set(0, 0.38, -1.36);
  group.add(frontBumper);
  const rearBumper = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, 0.16, 0.14)), chromeMat);
  rearBumper.position.set(0, 0.38, 1.36);
  group.add(rearBumper);

  // Permit / license badge
  const plateTex = track(createVehicleSignTexture('#15803d', '#fef08a', 'AUTO EV', 'CLOSED CAB', '#facc15'));
  const plateMat = track(new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.35 }));
  const plate = new THREE.Mesh(track(new THREE.PlaneGeometry(0.58, 0.16)), plateMat);
  plate.position.set(0, 0.88, -1.32);
  plate.rotation.y = Math.PI;
  group.add(plate);

  // Twin modern LED headlights + amber turn indicators
  for (const sx of [-0.44, 0.44]) {
    const hl = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.14, 0.08)), headlightMat);
    hl.position.set(sx, 0.72, -1.34);
    group.add(hl);
    const sig = new THREE.Mesh(track(new THREE.BoxGeometry(0.1, 0.08, 0.06)), turnMat);
    sig.position.set(sx * 1.28, 0.72, -1.32);
    group.add(sig);
    const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.26, 0.13, 0.06)), taillightMat);
    tl.position.set(sx, 0.72, 1.34);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.0, 4.8, -1.34);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, AUTORICKSHAW_SPEC.wheelRadius, 0.19, [
    { x: 0, z: -1.04, front: true },
    { x: -0.64, z: 0.86, front: false },
    { x: 0.64, z: 0.86, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: AUTORICKSHAW_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
