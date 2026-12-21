import * as THREE from 'three';
import {
  addHeadlightGlowPlane,
  addWheelPairOrSingle,
  createResourceTracker,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const CAR_SPEC: VehicleSpec = {
  id: 'car',
  category: 'car',
  name: 'Apex GT Sedan',
  shortName: 'Sedan',
  tagline: 'Sculpted sport sedan with balanced handling & brisk speed',
  badgeColor: '#f8fafc',
  maxForwardSpeed: 26.0, // ~94 km/h
  maxReverseSpeed: 9.5,
  accelRate: 16.5,
  reverseRate: 11.5,
  brakeDecel: 28.0,
  coastDrag: 2.4,
  maxSteerAngle: 0.46,
  turnRateScale: 2.5,
  wheelRadius: 0.35,
  halfWidth: 0.98,
  halfLength: 2.24,
  cameraDist: 17.5,
  cameraHeight: 6.8,
  hornKind: 'car',
  engineBaseHz: 60,
};

export function createCarRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleSedan';
  const { track, disposeAll } = createResourceTracker();

  // Rich clearcoat metallic sport-sedan PBR materials
  const paintMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.22,
      metalness: 0.35,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    }),
  );
  const glossBlackMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x111827,
      roughness: 0.16,
      metalness: 0.45,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
    }),
  );
  const matteTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.78, metalness: 0.2 }),
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1a2e,
      roughness: 0.06,
      metalness: 0.72,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.5,
    }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.92 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92, metalness: 0.04 }),
  );
  const rimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xdbe4ee, roughness: 0.2, metalness: 0.9 }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfefce8,
      emissive: 0xfef9c3,
      emissiveIntensity: 1.7,
      roughness: 0.12,
    }),
  );
  const drlMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x7dd3fc,
      emissiveIntensity: 1.3,
      roughness: 0.15,
    }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 1.0,
      roughness: 0.18,
    }),
  );
  const plateMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45, metalness: 0.1 }),
  );

  // =========================================================================
  // 1. SCULPTED SIDE-PROFILE LOWER BODY (ExtrudeGeometry + smooth bevels)
  //    Shape +X maps to +Z (rear), -X maps to -Z (front) via rotateY(-PI/2)
  // =========================================================================
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-2.16, 0.34); // front splitter lip
  bodyShape.lineTo(2.14, 0.36); // rocker / diffuser bottom
  bodyShape.quadraticCurveTo(2.28, 0.42, 2.24, 0.72); // sculpted rear bumper
  bodyShape.lineTo(2.06, 0.98); // decklid lip
  bodyShape.lineTo(1.18, 1.0); // trunk edge
  bodyShape.lineTo(-0.78, 0.94); // beltline base
  bodyShape.bezierCurveTo(-1.42, 0.9, -1.96, 0.8, -2.18, 0.62); // sleek low hood curve
  bodyShape.quadraticCurveTo(-2.26, 0.48, -2.16, 0.34);

  const bodyGeom = track(
    new THREE.ExtrudeGeometry(bodyShape, {
      depth: 1.62,
      bevelEnabled: true,
      bevelThickness: 0.16,
      bevelSize: 0.08,
      bevelSegments: 5,
      curveSegments: 22,
    }),
  );
  bodyGeom.translate(0, 0, -0.81);
  bodyGeom.rotateY(-Math.PI / 2);
  bodyGeom.computeVertexNormals();
  const bodyMesh = new THREE.Mesh(bodyGeom, paintMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Sculpted fastback greenhouse cabin silhouette
  const cabinShape = new THREE.Shape();
  cabinShape.moveTo(-0.92, 0.88);
  cabinShape.bezierCurveTo(-0.56, 1.32, -0.34, 1.46, 0.06, 1.48); // sleek swept windshield
  cabinShape.lineTo(0.68, 1.46); // roof arch
  cabinShape.bezierCurveTo(1.08, 1.42, 1.42, 1.16, 1.72, 0.92); // fastback rear glass
  cabinShape.lineTo(-0.92, 0.88);

  const cabinGeom = track(
    new THREE.ExtrudeGeometry(cabinShape, {
      depth: 1.32,
      bevelEnabled: true,
      bevelThickness: 0.12,
      bevelSize: 0.05,
      bevelSegments: 4,
      curveSegments: 20,
    }),
  );
  cabinGeom.translate(0, 0, -0.66);
  cabinGeom.rotateY(-Math.PI / 2);
  cabinGeom.computeVertexNormals();
  const cabinMesh = new THREE.Mesh(cabinGeom, glassMat);
  cabinMesh.castShadow = true;
  group.add(cabinMesh);

  // Painted Roof Panel Cap sitting cleanly over the dark glass greenhouse
  const roofCap = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.08, 1.18)), paintMat);
  roofCap.position.set(0, 1.49, 0.34);
  roofCap.castShadow = true;
  group.add(roofCap);

  // Shark-fin roof antenna
  const sharkFin = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.06, 0.14, 0.24)),
    glossBlackMat,
  );
  sharkFin.position.set(0, 1.56, 0.72);
  sharkFin.rotation.x = -0.32;
  group.add(sharkFin);

  // Side glossy B-pillar bars & sculpted side body creases
  for (const side of [-1, 1]) {
    const bPillar = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.04, 0.44, 0.09)),
      glossBlackMat,
    );
    bPillar.position.set(side * 0.77, 1.18, 0.22);
    group.add(bPillar);

    // Sleek lower aerodynamic side skirts
    const skirt = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.1, 0.12, 2.28)),
      glossBlackMat,
    );
    skirt.position.set(side * 0.96, 0.34, 0.0);
    group.add(skirt);

    // Flush body-colored wing mirrors on black stalks
    const stalk = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.16, 0.06, 0.1)),
      glossBlackMat,
    );
    stalk.position.set(side * 0.88, 0.98, -0.58);
    group.add(stalk);

    const mirrorCap = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.22, 0.12, 0.16)),
      paintMat,
    );
    mirrorCap.position.set(side * 0.99, 1.02, -0.56);
    group.add(mirrorCap);

    // Recessed flush chrome door handles
    for (const hz of [-0.14, 0.62]) {
      const handle = new THREE.Mesh(
        track(new THREE.BoxGeometry(0.03, 0.035, 0.18)),
        chromeMat,
      );
      handle.position.set(side * 0.985, 0.84, hz);
      group.add(handle);
    }

    // Subtle dark wheel-arch fender eyebrows
    for (const wz of [-1.34, 1.32]) {
      const arch = new THREE.Mesh(
        track(new THREE.TorusGeometry(0.41, 0.045, 8, 16, Math.PI)).rotateY(Math.PI / 2),
        matteTrimMat,
      );
      arch.position.set(side * 0.94, 0.36, wz);
      group.add(arch);
    }
  }

  // Subtle hood power bulge crease
  const hoodCrease = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.86, 0.05, 1.06)),
    paintMat,
  );
  hoodCrease.position.set(0, 0.92, -1.32);
  hoodCrease.rotation.x = 0.09;
  group.add(hoodCrease);

  // =========================================================================
  // 2. FRONT FASCIA: HONEYCOMB GRILLE, SPLITTER, LED MATRIX HEADLIGHTS & DRLs
  // =========================================================================
  const grille = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.12, 0.24, 0.09)),
    glossBlackMat,
  );
  grille.position.set(0, 0.56, -2.23);
  group.add(grille);

  const grilleBar = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.06, 0.03, 0.1)),
    chromeMat,
  );
  grilleBar.position.set(0, 0.6, -2.24);
  group.add(grilleBar);

  const splitter = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.88, 0.07, 0.22)),
    glossBlackMat,
  );
  splitter.position.set(0, 0.29, -2.18);
  group.add(splitter);

  const fPlate = new THREE.Mesh(track(new THREE.BoxGeometry(0.48, 0.13, 0.03)), plateMat);
  fPlate.position.set(0, 0.44, -2.255);
  group.add(fPlate);

  for (const sx of [-0.66, 0.66]) {
    // Swept slim LED projector headlight
    const hl = new THREE.Mesh(track(new THREE.BoxGeometry(0.44, 0.1, 0.1)), headlightMat);
    hl.position.set(sx, 0.72, -2.19);
    hl.rotation.y = sx > 0 ? -0.18 : 0.18;
    group.add(hl);

    // Crisp cool-blue DRL signature eyebrow strip
    const drl = new THREE.Mesh(track(new THREE.BoxGeometry(0.46, 0.03, 0.11)), drlMat);
    drl.position.set(sx, 0.78, -2.185);
    drl.rotation.y = sx > 0 ? -0.18 : 0.18;
    group.add(drl);
  }

  // =========================================================================
  // 3. REAR FASCIA: FULL-WIDTH LED LIGHTBAR, LIP SPOILER, DIFFUSER & EXHAUSTS
  // =========================================================================
  // Full-width glowing modern LED taillight bar
  const tailBar = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.76, 0.085, 0.08)),
    taillightMat,
  );
  tailBar.position.set(0, 0.84, 2.24);
  group.add(tailBar);

  const tailTrim = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.8, 0.12, 0.06)),
    glossBlackMat,
  );
  tailTrim.position.set(0, 0.84, 2.22);
  group.add(tailTrim);

  // Subtle ducktail gloss-black sport lip spoiler
  const spoiler = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.52, 0.065, 0.22)),
    glossBlackMat,
  );
  spoiler.position.set(0, 1.07, 2.1);
  spoiler.rotation.x = 0.22;
  spoiler.castShadow = true;
  group.add(spoiler);

  // Rear sporty diffuser & dual chrome exhaust tips
  const diffuser = new THREE.Mesh(
    track(new THREE.BoxGeometry(1.72, 0.2, 0.14)),
    glossBlackMat,
  );
  diffuser.position.set(0, 0.36, 2.2);
  group.add(diffuser);

  const rPlate = new THREE.Mesh(track(new THREE.BoxGeometry(0.48, 0.13, 0.03)), plateMat);
  rPlate.position.set(0, 0.62, 2.26);
  group.add(rPlate);

  const exhaustGeom = track(new THREE.CylinderGeometry(0.06, 0.06, 0.18, 12)).rotateX(Math.PI / 2);
  for (const ex of [-0.56, 0.56]) {
    const tip = new THREE.Mesh(exhaustGeom, chromeMat);
    tip.position.set(ex, 0.34, 2.28);
    group.add(tip);
  }

  addHeadlightGlowPlane(group, track, 2.7, 5.8, -2.24);

  const wheels = addWheelPairOrSingle(group, track, tireMat, rimMat, CAR_SPEC.wheelRadius, 0.27, [
    { x: -0.94, z: -1.34, front: true },
    { x: 0.94, z: -1.34, front: true },
    { x: -0.94, z: 1.32, front: false },
    { x: 0.94, z: 1.32, front: false },
  ]);

  return {
    group,
    rollingMeshes: wheels.rollingMeshes,
    frontSteerPivots: wheels.frontSteerPivots,
    wheelRadius: CAR_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
