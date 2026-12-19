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
  name: 'Thar Trail 4x4',
  shortName: 'Thar 4x4',
  tagline: 'Sculpted off-road SUV with high clearance & rugged stance',
  badgeColor: '#15803d',
  maxForwardSpeed: 26.5, // ~95 km/h
  maxReverseSpeed: 9.8,
  accelRate: 16.8,
  reverseRate: 12.0,
  brakeDecel: 26.5,
  coastDrag: 2.3,
  maxSteerAngle: 0.46,
  turnRateScale: 2.38,
  wheelRadius: 0.43,
  halfWidth: 1.05,
  halfLength: 2.26,
  cameraDist: 19.5,
  cameraHeight: 8.0,
  hornKind: 'car',
  engineBaseHz: 50,
};

export function createSuvJeepRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleSuvJeep';
  const { track, disposeAll } = createResourceTracker();

  const paintMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x166534,
      roughness: 0.24,
      metalness: 0.46,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
    }),
  );
  const hardtopMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1b2432, roughness: 0.68, metalness: 0.16 }),
  );
  const bumperMat = track(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.82, metalness: 0.26 }),
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x091628,
      roughness: 0.06,
      metalness: 0.78,
      clearcoat: 1.0,
    }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.92 }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.22, metalness: 0.88 }));
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfefce8, emissive: 0xfef08a, emissiveIntensity: 1.75 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.95 }),
  );

  // Beveled rugged 4x4 body profile
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-2.06, 0.56);
  bodyShape.lineTo(2.12, 0.56);
  bodyShape.lineTo(2.12, 1.32);
  bodyShape.lineTo(1.78, 1.38);
  bodyShape.lineTo(-0.56, 1.38);
  bodyShape.lineTo(-0.82, 1.36);
  bodyShape.lineTo(-2.02, 1.3);
  bodyShape.quadraticCurveTo(-2.14, 1.24, -2.14, 0.9);
  bodyShape.lineTo(-2.06, 0.56);

  const bodyGeom = track(
    new THREE.ExtrudeGeometry(bodyShape, {
      depth: 1.72,
      bevelEnabled: true,
      bevelThickness: 0.12,
      bevelSize: 0.06,
      bevelSegments: 4,
    }),
  );
  bodyGeom.translate(0, 0, -0.86);
  bodyGeom.rotateY(-Math.PI / 2);
  bodyGeom.computeVertexNormals();
  const bodyMesh = new THREE.Mesh(bodyGeom, paintMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Rugged side step rails
  const stepGeom = track(new THREE.BoxGeometry(2.16, 0.08, 1.85));
  group.add(Object.assign(new THREE.Mesh(stepGeom, bumperMat), { position: new THREE.Vector3(0, 0.44, 0.06) }));

  // Hardtop cabin greenhouse + roof expedition rack
  const cabGlass = new THREE.Mesh(track(new THREE.BoxGeometry(1.72, 0.56, 2.38)), glassMat);
  cabGlass.position.set(0, 1.66, 0.55);
  cabGlass.castShadow = true;
  group.add(cabGlass);

  const roof = new THREE.Mesh(track(new THREE.BoxGeometry(1.82, 0.16, 2.48)), hardtopMat);
  roof.position.set(0, 1.98, 0.56);
  roof.castShadow = true;
  group.add(roof);

  // Iconic 7-slot vertical chrome grille
  for (let i = -3; i <= 3; i++) {
    const slot = new THREE.Mesh(track(new THREE.BoxGeometry(0.09, 0.36, 0.08)), bumperMat);
    slot.position.set(i * 0.16, 1.02, -2.18);
    group.add(slot);
  }
  const grilleFrame = new THREE.Mesh(track(new THREE.BoxGeometry(1.24, 0.44, 0.06)), chromeMat);
  grilleFrame.position.set(0, 1.02, -2.16);
  group.add(grilleFrame);

  // Front steel bullbar & rear bumper
  const bullbar = new THREE.Mesh(track(new THREE.BoxGeometry(2.02, 0.28, 0.22)), bumperMat);
  bullbar.position.set(0, 0.66, -2.26);
  group.add(bullbar);
  const rBumper = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.24, 0.18)), bumperMat);
  rBumper.position.set(0, 0.56, 2.24);
  group.add(rBumper);

  // Sculpted wheel-arch eyebrow flares
  for (const side of [-1, 1]) {
    for (const wz of [-1.36, 1.36]) {
      const arch = new THREE.Mesh(
        track(new THREE.TorusGeometry(0.49, 0.075, 8, 16, Math.PI)).rotateY(Math.PI / 2),
        bumperMat,
      );
      arch.position.set(side * 0.96, 0.44, wz);
      group.add(arch);
    }
    const mirror = new THREE.Mesh(track(new THREE.BoxGeometry(0.22, 0.14, 0.14)), paintMat);
    mirror.position.set(side * 1.02, 1.44, -0.45);
    group.add(mirror);
  }

  // Tailgate-mounted spare tire + alloy rim
  const spareTire = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.4, 0.4, 0.24, 16)).rotateX(Math.PI / 2),
    tireMat,
  );
  spareTire.position.set(0, 1.12, 2.3);
  spareTire.castShadow = true;
  group.add(spareTire);
  const spareRim = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.22, 0.22, 0.26, 12)).rotateX(Math.PI / 2),
    rimMat,
  );
  spareRim.position.set(0, 1.12, 2.3);
  group.add(spareRim);

  // Classic round LED headlights + square taillights
  const hlGeom = track(new THREE.CylinderGeometry(0.15, 0.15, 0.09, 14)).rotateX(Math.PI / 2);
  for (const sx of [-0.72, 0.72]) {
    const hl = new THREE.Mesh(hlGeom, headlightMat);
    hl.position.set(sx, 1.02, -2.18);
    group.add(hl);
    const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.26, 0.22, 0.08)), taillightMat);
    tl.position.set(sx, 1.02, 2.22);
    group.add(tl);
  }

  addHeadlightGlowPlane(group, track, 2.75, 6.2, -2.24);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, SUV_JEEP_SPEC.wheelRadius, 0.31, [
    { x: -0.97, z: -1.36, front: true },
    { x: 0.97, z: -1.36, front: true },
    { x: -0.97, z: 1.36, front: false },
    { x: 0.97, z: 1.36, front: false },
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
