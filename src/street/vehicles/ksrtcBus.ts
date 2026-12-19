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
  tagline: 'Sculpted Kerala state express highway coach',
  badgeColor: '#dc2626',
  regions: ['india'],
  strictRegions: true,
  maxForwardSpeed: 22.0, // ~79 km/h
  maxReverseSpeed: 6.8,
  accelRate: 9.2,
  reverseRate: 6.8,
  brakeDecel: 21.0,
  coastDrag: 1.9,
  maxSteerAngle: 0.4,
  turnRateScale: 1.9,
  wheelRadius: 0.48,
  halfWidth: 1.26,
  halfLength: 4.9,
  cameraDist: 28,
  cameraHeight: 10.6,
  hornKind: 'heavy',
  engineBaseHz: 38,
};

export function createKsrtcBusRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleKsrtcBus';
  const { track, disposeAll } = createResourceTracker();

  const redMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xdc2626,
      roughness: 0.24,
      metalness: 0.36,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
    }),
  );
  const yellowMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xfacc15,
      roughness: 0.28,
      metalness: 0.28,
      clearcoat: 0.85,
    }),
  );
  const whiteRoofMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0xf8fafc, roughness: 0.32, metalness: 0.16, clearcoat: 0.7 }),
  );
  const darkTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x18212f, roughness: 0.78, metalness: 0.24 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.92 }),
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1c30,
      roughness: 0.06,
      metalness: 0.76,
      clearcoat: 1.0,
    }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xdbe4ee, roughness: 0.24, metalness: 0.88 }));
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfefce8, emissive: 0xfef08a, emissiveIntensity: 1.65 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.0 }),
  );

  // Beveled aerodynamic coach shell (ExtrudeGeometry side silhouette)
  const coachShape = new THREE.Shape();
  coachShape.moveTo(-4.72, 0.56);
  coachShape.lineTo(4.78, 0.56);
  coachShape.quadraticCurveTo(4.92, 0.68, 4.88, 2.95);
  coachShape.quadraticCurveTo(4.84, 3.16, 4.55, 3.18);
  coachShape.lineTo(-4.22, 3.18);
  coachShape.bezierCurveTo(-4.68, 3.18, -4.86, 2.92, -4.88, 2.48); // sleek swept front brow
  coachShape.lineTo(-4.88, 0.82);
  coachShape.quadraticCurveTo(-4.88, 0.56, -4.72, 0.56);

  const coachGeom = track(
    new THREE.ExtrudeGeometry(coachShape, {
      depth: 2.18,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.08,
      bevelSegments: 4,
      curveSegments: 16,
    }),
  );
  coachGeom.translate(0, 0, -1.09);
  coachGeom.rotateY(-Math.PI / 2);
  coachGeom.computeVertexNormals();
  const coachMesh = new THREE.Mesh(coachGeom, redMat);
  coachMesh.castShadow = true;
  coachMesh.receiveShadow = true;
  group.add(coachMesh);

  // Signature KSRTC golden-yellow waist ribbon
  const yellowBand = new THREE.Mesh(track(new THREE.BoxGeometry(2.5, 0.36, 9.76)), yellowMat);
  yellowBand.position.set(0, 1.56, 0.0);
  group.add(yellowBand);

  // White lower trim stripe & sculpted AC roof pod
  const roofCap = new THREE.Mesh(track(new THREE.BoxGeometry(2.16, 0.12, 9.1)), whiteRoofMat);
  roofCap.position.set(0, 3.24, 0.15);
  group.add(roofCap);

  const acUnit = new THREE.Mesh(track(new THREE.BoxGeometry(1.48, 0.28, 2.65)), whiteRoofMat);
  acUnit.position.set(0, 3.42, -0.35);
  acUnit.castShadow = true;
  group.add(acUnit);

  // Wrap-around dark glass windshield & continuous panoramic side glass
  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(2.24, 1.24, 0.16)), glassMat);
  windshield.position.set(0, 2.34, -4.92);
  windshield.rotation.x = 0.08;
  group.add(windshield);

  const rearGlass = new THREE.Mesh(track(new THREE.BoxGeometry(2.08, 0.92, 0.12)), glassMat);
  rearGlass.position.set(0, 2.36, 4.92);
  group.add(rearGlass);

  for (const side of [-1, 1]) {
    const sideGlass = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.96, 8.2)), glassMat);
    sideGlass.position.set(side * 1.24, 2.34, 0.15);
    group.add(sideGlass);

    // Sleek dark mullions along window band
    for (let z = -3.1; z <= 3.5; z += 1.65) {
      const m = new THREE.Mesh(track(new THREE.BoxGeometry(0.095, 0.98, 0.12)), darkTrimMat);
      m.position.set(side * 1.24, 2.34, z);
      group.add(m);
    }

    // Long curved coach side mirrors
    const arm = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 0.06, 0.1)), darkTrimMat);
    arm.position.set(side * 1.32, 2.36, -4.78);
    group.add(arm);
    const mirror = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 0.42, 0.18)), darkTrimMat);
    mirror.position.set(side * 1.44, 2.18, -4.82);
    group.add(mirror);
  }

  // Destination LED/Painted board & chrome grille
  const boardTex = track(createVehicleSignTexture('#facc15', '#7f1d1d', 'KSRTC', 'LIMITED · SUPER FAST', '#dc2626'));
  const boardMat = track(new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.35 }));
  const frontBoard = new THREE.Mesh(track(new THREE.PlaneGeometry(1.78, 0.28)), boardMat);
  frontBoard.position.set(0, 3.04, -4.96);
  frontBoard.rotation.y = Math.PI;
  group.add(frontBoard);

  const sideBoardGeom = track(new THREE.PlaneGeometry(1.85, 0.3));
  for (const side of [-1, 1]) {
    const sb = new THREE.Mesh(sideBoardGeom, boardMat);
    sb.position.set(side * 1.26, 1.56, -1.65);
    sb.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(sb);
  }

  const bumper = new THREE.Mesh(track(new THREE.BoxGeometry(2.42, 0.28, 0.24)), darkTrimMat);
  bumper.position.set(0, 0.68, -4.92);
  group.add(bumper);

  const grille = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.34, 0.1)), chromeMat);
  grille.position.set(0, 1.04, -4.94);
  group.add(grille);

  for (const sx of [-0.88, 0.88]) {
    const hl = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.18, 0.08)), headlightMat);
    hl.position.set(sx, 1.02, -4.96);
    group.add(hl);

    const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.32, 0.48, 0.08)), taillightMat);
    tl.position.set(sx, 1.18, 4.94);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.9, 6.8, -4.96);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, KSRTC_BUS_SPEC.wheelRadius, 0.35, [
    { x: -1.08, z: -2.98, front: true },
    { x: 1.08, z: -2.98, front: true },
    { x: -1.06, z: 2.65, front: false },
    { x: 1.06, z: 2.65, front: false },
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
