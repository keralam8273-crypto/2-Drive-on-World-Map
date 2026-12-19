import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const LOCAL_BUS_SPEC: VehicleSpec = {
  id: 'local-bus',
  category: 'heavy',
  name: 'City Commuter Bus',
  shortName: 'Local Bus',
  tagline: 'Sleek blue stage-carriage bus with crisp cornering',
  badgeColor: '#0284c7',
  regions: ['india', 'global'],
  maxForwardSpeed: 23.0, // ~83 km/h
  maxReverseSpeed: 7.4,
  accelRate: 11.0,
  reverseRate: 7.4,
  brakeDecel: 22.5,
  coastDrag: 2.0,
  maxSteerAngle: 0.43,
  turnRateScale: 2.08,
  wheelRadius: 0.45,
  halfWidth: 1.22,
  halfLength: 4.35,
  cameraDist: 26,
  cameraHeight: 10.2,
  hornKind: 'heavy',
  engineBaseHz: 43,
};

export function createLocalBusRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleLocalBus';
  const { track, disposeAll } = createResourceTracker();

  const blueMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0284c7,
      roughness: 0.24,
      metalness: 0.42,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
    }),
  );
  const deepBlueMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0x1e3a8a, roughness: 0.28, metalness: 0.35, clearcoat: 0.8 }),
  );
  const whiteMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.16, clearcoat: 0.75 }),
  );
  const darkTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x18212f, roughness: 0.78, metalness: 0.22 }),
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1c30,
      roughness: 0.06,
      metalness: 0.78,
      clearcoat: 1.0,
    }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.24, metalness: 0.88 }));
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfefce8, emissive: 0xfef08a, emissiveIntensity: 1.6 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.0 }),
  );

  // Beveled modern transit bus body profile
  const busShape = new THREE.Shape();
  busShape.moveTo(-4.18, 0.54);
  busShape.lineTo(4.24, 0.54);
  busShape.quadraticCurveTo(4.36, 0.68, 4.32, 2.86);
  busShape.quadraticCurveTo(4.28, 3.04, 3.98, 3.06);
  busShape.lineTo(-3.76, 3.06);
  busShape.bezierCurveTo(-4.16, 3.06, -4.3, 2.84, -4.32, 2.38);
  busShape.lineTo(-4.32, 0.76);
  busShape.quadraticCurveTo(-4.32, 0.54, -4.18, 0.54);

  const busGeom = track(
    new THREE.ExtrudeGeometry(busShape, {
      depth: 2.1,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.07,
      bevelSegments: 4,
      curveSegments: 16,
    }),
  );
  busGeom.translate(0, 0, -1.05);
  busGeom.rotateY(-Math.PI / 2);
  busGeom.computeVertexNormals();
  const busMesh = new THREE.Mesh(busGeom, blueMat);
  busMesh.castShadow = true;
  busMesh.receiveShadow = true;
  group.add(busMesh);

  // Crisp white & navy livery ribbons
  const whiteStripe = new THREE.Mesh(track(new THREE.BoxGeometry(2.42, 0.28, 8.66)), whiteMat);
  whiteStripe.position.set(0, 1.54, 0);
  group.add(whiteStripe);

  const navyStripe = new THREE.Mesh(track(new THREE.BoxGeometry(2.43, 0.11, 8.68)), deepBlueMat);
  navyStripe.position.set(0, 1.34, 0);
  group.add(navyStripe);

  const roofPod = new THREE.Mesh(track(new THREE.BoxGeometry(1.42, 0.24, 2.35)), whiteMat);
  roofPod.position.set(0, 3.22, -0.2);
  group.add(roofPod);

  // Panoramic windshield + side windows
  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(2.14, 1.18, 0.14)), glassMat);
  windshield.position.set(0, 2.24, -4.34);
  windshield.rotation.x = 0.08;
  group.add(windshield);

  const rearGlass = new THREE.Mesh(track(new THREE.BoxGeometry(1.98, 0.88, 0.1)), glassMat);
  rearGlass.position.set(0, 2.26, 4.34);
  group.add(rearGlass);

  for (const side of [-1, 1]) {
    const sg = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.94, 7.2)), glassMat);
    sg.position.set(side * 1.19, 2.24, 0.12);
    group.add(sg);

    for (let z = -2.6; z <= 2.9; z += 1.38) {
      const m = new THREE.Mesh(track(new THREE.BoxGeometry(0.095, 0.96, 0.11)), darkTrimMat);
      m.position.set(side * 1.19, 2.24, z);
      group.add(m);
    }

    const mirror = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 0.36, 0.16)), whiteMat);
    mirror.position.set(side * 1.34, 2.1, -4.24);
    group.add(mirror);
  }

  const boardTex = track(
    createVehicleSignTexture('#f8fafc', '#1e3a8a', 'EXPRESS', 'CITY SERVICE', '#0284c7'),
  );
  const boardMat = track(new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.35 }));
  const frontBoard = new THREE.Mesh(track(new THREE.PlaneGeometry(1.7, 0.26)), boardMat);
  frontBoard.position.set(0, 2.92, -4.38);
  frontBoard.rotation.y = Math.PI;
  group.add(frontBoard);

  const bumper = new THREE.Mesh(track(new THREE.BoxGeometry(2.34, 0.26, 0.2)), darkTrimMat);
  bumper.position.set(0, 0.64, -4.34);
  group.add(bumper);

  for (const sx of [-0.82, 0.82]) {
    const hl = new THREE.Mesh(track(new THREE.BoxGeometry(0.38, 0.16, 0.08)), headlightMat);
    hl.position.set(sx, 0.98, -4.38);
    group.add(hl);
    const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 0.44, 0.08)), taillightMat);
    tl.position.set(sx, 1.14, 4.38);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.8, 6.2, -4.38);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, LOCAL_BUS_SPEC.wheelRadius, 0.32, [
    { x: -1.04, z: -2.55, front: true },
    { x: 1.04, z: -2.55, front: true },
    { x: -1.02, z: 2.38, front: false },
    { x: 1.02, z: 2.38, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: LOCAL_BUS_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
