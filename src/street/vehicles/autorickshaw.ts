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
  tagline: 'Tight turning radius & zippy neighborhood agility',
  badgeColor: '#eab308',
  regions: ['india'],
  strictRegions: true,
  maxForwardSpeed: 15.8, // ~57 km/h
  maxReverseSpeed: 6.2,
  accelRate: 13.5,
  reverseRate: 9.0,
  brakeDecel: 24.0,
  coastDrag: 2.8,
  maxSteerAngle: 0.62,
  turnRateScale: 3.35,
  wheelRadius: 0.24,
  halfWidth: 0.72,
  halfLength: 1.4,
  cameraDist: 17.5,
  cameraHeight: 7.4,
  hornKind: 'auto',
  engineBaseHz: 92,
};

export function createAutorickshawRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleAutorickshaw';
  const { track, disposeAll } = createResourceTracker();

  // Authentic Kerala Yellow-and-Black Autorickshaw livery
  const blackBodyMat = track(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.35, metalness: 0.45 }),
  );
  const yellowTopMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.68, metalness: 0.08 }),
  );
  const yellowTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.32, metalness: 0.4 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.78 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.92, metalness: 0.04 }),
  );
  const rimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.28, metalness: 0.8 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.45, roughness: 0.14 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.8, roughness: 0.2 }),
  );

  // Chassis base floorpan
  const floor = new THREE.Mesh(track(new THREE.BoxGeometry(1.3, 0.16, 2.55)), blackBodyMat);
  floor.position.set(0, 0.26, 0.05);
  floor.castShadow = true;
  group.add(floor);

  // Front tapered cowl / nose apron (yellow top stripe on black cowl)
  const noseLower = new THREE.Mesh(track(new THREE.BoxGeometry(0.92, 0.76, 0.78)), blackBodyMat);
  noseLower.position.set(0, 0.68, -0.82);
  noseLower.castShadow = true;
  group.add(noseLower);

  const noseAccent = new THREE.Mesh(track(new THREE.BoxGeometry(0.94, 0.2, 0.8)), yellowTrimMat);
  noseAccent.position.set(0, 0.98, -0.82);
  group.add(noseAccent);

  // Front wheel mudguard
  const fender = new THREE.Mesh(track(new THREE.BoxGeometry(0.32, 0.12, 0.56)), yellowTrimMat);
  fender.position.set(0, 0.5, -1.04);
  group.add(fender);

  // Rear passenger tub (black lower + yellow beltline)
  const rearLower = new THREE.Mesh(track(new THREE.BoxGeometry(1.34, 0.68, 1.38)), blackBodyMat);
  rearLower.position.set(0, 0.64, 0.56);
  rearLower.castShadow = true;
  group.add(rearLower);

  const rearBelt = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.16, 1.4)), yellowTrimMat);
  rearBelt.position.set(0, 1.0, 0.56);
  group.add(rearBelt);

  // Tinted front windshield & side pillars
  const windshield = new THREE.Mesh(track(new THREE.BoxGeometry(0.98, 0.54, 0.08)), glassMat);
  windshield.position.set(0, 1.34, -0.68);
  windshield.rotation.x = 0.2;
  group.add(windshield);

  const pillarGeom = track(new THREE.BoxGeometry(0.08, 0.78, 0.08));
  for (const sx of [-0.6, 0.6]) {
    for (const sz of [-0.1, 1.16]) {
      const p = new THREE.Mesh(pillarGeom, blackBodyMat);
      p.position.set(sx, 1.4, sz);
      group.add(p);
    }
  }

  // Iconic arched yellow canvas canopy roof
  const canopy = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.68, 0.68, 1.98, 12, 1, false, 0, Math.PI))
      .rotateZ(Math.PI / 2)
      .rotateY(Math.PI / 2),
    yellowTopMat,
  );
  canopy.scale.set(1, 0.45, 1);
  canopy.position.set(0, 1.78, 0.26);
  canopy.castShadow = true;
  group.add(canopy);

  // Back vinyl flap
  const backFlap = new THREE.Mesh(track(new THREE.BoxGeometry(1.26, 0.68, 0.08)), yellowTopMat);
  backFlap.position.set(0, 1.4, 1.24);
  group.add(backFlap);

  // AUTO meter plate on front apron
  const plateTex = track(createVehicleSignTexture('#15803d', '#fef08a', 'AUTO', 'KL · PERMIT', '#facc15'));
  const plateMat = track(new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.45 }));
  const plate = new THREE.Mesh(track(new THREE.BoxGeometry(0.56, 0.16, 0.04)), plateMat);
  plate.position.set(0, 1.0, -1.24);
  group.add(plate);

  // Single center round headlight & twin rear taillights
  const hl = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 12)).rotateX(Math.PI / 2),
    headlightMat,
  );
  hl.position.set(0, 0.72, -1.22);
  group.add(hl);

  const tlGeom = track(new THREE.BoxGeometry(0.22, 0.12, 0.06));
  for (const sx of [-0.48, 0.48]) {
    const tl = new THREE.Mesh(tlGeom, taillightMat);
    tl.position.set(sx, 0.68, 1.26);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 1.8, 4.0, -1.22);

  // Authentic 3-wheel configuration: 1 front steered wheel + 2 rear drive wheels
  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, AUTORICKSHAW_SPEC.wheelRadius, 0.18, [
    { x: 0, z: -0.98, front: true },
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
