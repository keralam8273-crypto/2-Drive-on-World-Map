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
  name: 'Kerala Autorickshaw',
  shortName: 'Auto',
  tagline: 'Curved classic 3-wheeler with tight neighborhood agility',
  badgeColor: '#eab308',
  regions: ['india'],
  strictRegions: true,
  maxForwardSpeed: 16.2, // ~58 km/h
  maxReverseSpeed: 6.2,
  accelRate: 13.8,
  reverseRate: 9.0,
  brakeDecel: 24.0,
  coastDrag: 2.75,
  maxSteerAngle: 0.62,
  turnRateScale: 3.35,
  wheelRadius: 0.25,
  halfWidth: 0.72,
  halfLength: 1.42,
  cameraDist: 16.2,
  cameraHeight: 6.6,
  hornKind: 'auto',
  engineBaseHz: 92,
};

export function createAutorickshawRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleAutorickshaw';
  const { track, disposeAll } = createResourceTracker();

  const blackBodyMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x111827,
      roughness: 0.22,
      metalness: 0.45,
      clearcoat: 0.92,
    }),
  );
  const yellowTopMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.65, metalness: 0.08 }),
  );
  const yellowGlossMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xfbbf24,
      roughness: 0.24,
      metalness: 0.35,
      clearcoat: 0.85,
    }),
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1a2e,
      roughness: 0.06,
      metalness: 0.78,
      clearcoat: 1.0,
    }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.92 }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.28, metalness: 0.82 }));
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfefce8, emissive: 0xfef08a, emissiveIntensity: 1.6 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.9 }),
  );

  // Curved scooter-like front apron + rear passenger tub
  const noseCurve = new THREE.Shape();
  noseCurve.moveTo(-1.18, 0.34);
  noseCurve.quadraticCurveTo(-1.26, 0.68, -1.04, 1.06);
  noseCurve.lineTo(-0.56, 1.1);
  noseCurve.lineTo(-0.52, 0.3);
  noseCurve.closePath();
  const noseGeom = track(
    new THREE.ExtrudeGeometry(noseCurve, {
      depth: 0.88,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.05,
      bevelSegments: 4,
    }),
  );
  noseGeom.translate(0, 0, -0.44);
  noseGeom.rotateY(-Math.PI / 2);
  noseGeom.computeVertexNormals();
  const noseMesh = new THREE.Mesh(noseGeom, blackBodyMat);
  noseMesh.castShadow = true;
  group.add(noseMesh);

  // Rear curved passenger tub
  const rearLower = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.72, 1.42)), blackBodyMat);
  rearLower.position.set(0, 0.64, 0.56);
  rearLower.castShadow = true;
  group.add(rearLower);

  const belt = new THREE.Mesh(track(new THREE.BoxGeometry(1.38, 0.16, 1.44)), yellowGlossMat);
  belt.position.set(0, 1.02, 0.56);
  group.add(belt);

  const floor = new THREE.Mesh(track(new THREE.BoxGeometry(1.3, 0.14, 2.38)), blackBodyMat);
  floor.position.set(0, 0.28, 0.08);
  group.add(floor);

  // Rounded front wheel mudguard
  const fender = new THREE.Mesh(
    track(new THREE.TorusGeometry(0.32, 0.075, 8, 14, Math.PI)).rotateY(Math.PI / 2),
    yellowGlossMat,
  );
  fender.position.set(0, 0.3, -1.04);
  group.add(fender);

  // Tinted windshield + curved steel roof frame pillars
  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(0.98, 0.58, 0.08)), glassMat);
  windshield.position.set(0, 1.38, -0.74);
  windshield.rotation.x = 0.22;
  group.add(windshield);

  for (const side of [-1, 1]) {
    for (const sz of [-0.08, 1.18]) {
      const p = new THREE.Mesh(track(new THREE.CylinderGeometry(0.032, 0.032, 0.82, 8)), chromeMat);
      p.position.set(side * 0.62, 1.42, sz);
      group.add(p);
    }
  }

  // Iconic arched yellow canvas canopy roof
  const canopy = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.7, 0.7, 2.04, 16, 1, false, 0, Math.PI))
      .rotateZ(Math.PI / 2)
      .rotateY(Math.PI / 2),
    yellowTopMat,
  );
  canopy.scale.set(1, 0.44, 1);
  canopy.position.set(0, 1.78, 0.26);
  canopy.castShadow = true;
  group.add(canopy);

  const backFlap = new THREE.Mesh(track(new THREE.BoxGeometry(1.26, 0.7, 0.08)), yellowTopMat);
  backFlap.position.set(0, 1.4, 1.24);
  group.add(backFlap);

  const plateTex = track(createVehicleSignTexture('#15803d', '#fef08a', 'AUTO', 'KL · PERMIT', '#facc15'));
  const plateMat = track(new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 }));
  const plate = new THREE.Mesh(track(new THREE.PlaneGeometry(0.56, 0.16)), plateMat);
  plate.position.set(0, 1.0, -1.27);
  plate.rotation.y = Math.PI;
  group.add(plate);

  const hl = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.14, 0.14, 0.08, 14)).rotateX(Math.PI / 2),
    headlightMat,
  );
  hl.position.set(0, 0.76, -1.28);
  group.add(hl);

  for (const sx of [-0.48, 0.48]) {
    const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.22, 0.12, 0.06)), taillightMat);
    tl.position.set(sx, 0.68, 1.28);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 1.9, 4.4, -1.28);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, AUTORICKSHAW_SPEC.wheelRadius, 0.18, [
    { x: 0, z: -1.04, front: true },
    { x: -0.62, z: 0.86, front: false },
    { x: 0.62, z: 0.86, front: false },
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
