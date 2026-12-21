import * as THREE from 'three';
import { createResourceTracker, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const FIGHTER_JET_SPEC: VehicleSpec = {
  id: 'fighter-jet',
  category: 'air',
  name: 'Valkyrie F-22 Raptor',
  shortName: 'Jet',
  tagline: 'Stealth twin-engine fighter jet with afterburners & high-altitude climb',
  badgeColor: '#64748b',
  maxForwardSpeed: 135.0, // ~486 km/h
  maxReverseSpeed: 8.0,
  accelRate: 36.0,
  reverseRate: 10.0,
  brakeDecel: 30.0,
  coastDrag: 0.25,
  maxSteerAngle: 0.65,
  turnRateScale: 1.55,
  wheelRadius: 0.28,
  halfWidth: 5.4,
  halfLength: 6.2,
  cameraDist: 28,
  cameraHeight: 7.5,
  hornKind: 'heli',
  engineBaseHz: 215,
};

export function createFighterJetRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleFighterJet';
  const { track, disposeAll } = createResourceTracker();

  const stealthDarkMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x475569,
      roughness: 0.36,
      metalness: 0.58,
      clearcoat: 0.35,
    }),
  );
  const stealthLightMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x64748b,
      roughness: 0.38,
      metalness: 0.52,
      clearcoat: 0.3,
    }),
  );
  const ramTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.65 }),
  );
  const goldCanopyMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xd97706,
      roughness: 0.06,
      metalness: 0.92,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
    }),
  );
  const titaniumMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.28, metalness: 0.9 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.94 }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.92 }));
  const navRedMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.2 }),
  );
  const navGreenMat = track(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 2.2 }),
  );
  const strobeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 2.0 }),
  );
  const afterburnerOuterMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const afterburnerInnerMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const missileMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.28, metalness: 0.35 }),
  );
  const missileTipMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.6 }),
  );

  // 1. Sleek chined stealth fuselage (-Z forward, +Z tail)
  const fuseShape = new THREE.Shape();
  fuseShape.moveTo(0, -7.1); // razor nose
  fuseShape.lineTo(0.85, -3.9);
  fuseShape.lineTo(1.55, -1.6); // wide twin-intake shoulder
  fuseShape.lineTo(1.62, 2.4);
  fuseShape.lineTo(1.38, 4.9);
  fuseShape.lineTo(0.95, 5.4);
  fuseShape.lineTo(-0.95, 5.4);
  fuseShape.lineTo(-1.38, 4.9);
  fuseShape.lineTo(-1.62, 2.4);
  fuseShape.lineTo(-1.55, -1.6);
  fuseShape.lineTo(-0.85, -3.9);
  fuseShape.closePath();

  const fuseGeom = track(
    new THREE.ExtrudeGeometry(fuseShape, {
      depth: 0.68,
      bevelEnabled: true,
      bevelThickness: 0.24,
      bevelSize: 0.16,
      bevelSegments: 2,
    }),
  );
  fuseGeom.rotateX(Math.PI / 2);
  fuseGeom.computeVertexNormals();
  const fuseMesh = new THREE.Mesh(fuseGeom, stealthDarkMat);
  fuseMesh.position.set(0, 1.82, 0);
  fuseMesh.castShadow = true;
  fuseMesh.receiveShadow = true;
  group.add(fuseMesh);

  // Chined dorsal spine along upper centerline
  const spine = new THREE.Mesh(
    track(new THREE.ConeGeometry(0.62, 6.2, 6)).rotateX(-Math.PI / 2),
    stealthLightMat,
  );
  spine.scale.set(1.2, 0.52, 1.0);
  spine.position.set(0, 2.1, -3.6);
  group.add(spine);

  // Gold-tinted stealth bubble canopy
  const canopyGeom = track(new THREE.CapsuleGeometry(0.56, 2.35, 10, 16)).rotateX(Math.PI / 2);
  const canopy = new THREE.Mesh(canopyGeom, goldCanopyMat);
  canopy.scale.set(0.92, 0.78, 1.0);
  canopy.position.set(0, 2.24, -2.55);
  group.add(canopy);

  // Aft dorsal engine deck humps
  for (const side of [-1, 1] as const) {
    const hump = new THREE.Mesh(
      track(new THREE.CapsuleGeometry(0.46, 3.6, 8, 14)).rotateX(Math.PI / 2),
      stealthLightMat,
    );
    hump.scale.set(1.0, 0.56, 1.0);
    hump.position.set(side * 0.68, 2.02, 2.55);
    group.add(hump);

    // Side stealth caret air intake
    const intake = new THREE.Mesh(track(new THREE.BoxGeometry(0.72, 0.58, 2.4)), ramTrimMat);
    intake.position.set(side * 1.48, 1.62, -1.65);
    intake.rotation.y = side * 0.14;
    group.add(intake);
    const intakeMouth = new THREE.Mesh(track(new THREE.BoxGeometry(0.58, 0.44, 0.08)), titaniumMat);
    intakeMouth.position.set(side * 1.54, 1.62, -2.84);
    intakeMouth.rotation.y = side * 0.25;
    group.add(intakeMouth);
  }

  // 2. Diamond-trapezoid stealth main wings + twin canted V-tails + stabilators
  const jetGlowMeshes: THREE.Mesh[] = [];
  for (const side of [-1, 1] as const) {
    const wing = new THREE.Shape();
    wing.moveTo(0, -1.75);
    wing.lineTo(side * 4.45, 2.15);
    wing.lineTo(side * 4.45, 2.95);
    wing.lineTo(0, 3.15);
    wing.closePath();
    const wGeom = track(
      new THREE.ExtrudeGeometry(wing, {
        depth: 0.12,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.04,
        bevelSegments: 2,
      }),
    );
    wGeom.rotateX(Math.PI / 2);
    wGeom.computeVertexNormals();
    const wMesh = new THREE.Mesh(wGeom, stealthLightMat);
    wMesh.position.set(side * 1.35, 1.66, 0.15);
    wMesh.castShadow = true;
    wMesh.receiveShadow = true;
    group.add(wMesh);

    // Wingtip nav light
    const nav = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.09, 8, 8)),
      side < 0 ? navRedMat : navGreenMat,
    );
    nav.position.set(side * 5.82, 1.66, 2.65);
    group.add(nav);

    // Horizontal stabilator
    const hs = new THREE.Shape();
    hs.moveTo(0, -0.45);
    hs.lineTo(side * 2.25, 0.85);
    hs.lineTo(side * 2.25, 1.45);
    hs.lineTo(0, 1.25);
    hs.closePath();
    const hGeom = track(
      new THREE.ExtrudeGeometry(hs, { depth: 0.09, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 2 }),
    );
    hGeom.rotateX(Math.PI / 2);
    const hMesh = new THREE.Mesh(hGeom, stealthDarkMat);
    hMesh.position.set(side * 1.15, 1.66, 4.45);
    hMesh.castShadow = true;
    group.add(hMesh);

    // Twin canted outward stealth vertical tail fin (28° cant)
    const fin = new THREE.Shape();
    fin.moveTo(-1.1, 0);
    fin.lineTo(0.95, 0);
    fin.lineTo(1.55, 2.15);
    fin.lineTo(0.55, 2.22);
    fin.closePath();
    const fGeom = track(
      new THREE.ExtrudeGeometry(fin, { depth: 0.11, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 2 }),
    );
    fGeom.translate(0, 0, -0.055);
    fGeom.rotateY(-Math.PI / 2);
    const fMesh = new THREE.Mesh(fGeom, stealthDarkMat);
    fMesh.position.set(side * 1.05, 1.92, 4.15);
    fMesh.rotation.z = side * -0.48; // unmistakable F-22 V-tail!
    fMesh.castShadow = true;
    group.add(fMesh);

    // Underwing slim external fuel/missile pylon
    const mBody = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.08, 0.08, 2.15, 10)).rotateX(Math.PI / 2),
      missileMat,
    );
    mBody.position.set(side * 3.15, 1.38, 1.45);
    group.add(mBody);
    const mTip = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.08, 0.36, 10)).rotateX(-Math.PI / 2),
      missileTipMat,
    );
    mTip.position.set(side * 3.15, 1.38, 0.22);
    group.add(mTip);

    // Twin 2D thrust-vectoring exhaust nozzle
    const nozzle = new THREE.Mesh(track(new THREE.BoxGeometry(0.68, 0.44, 0.72)), titaniumMat);
    nozzle.position.set(side * 0.68, 1.62, 5.56);
    group.add(nozzle);

    // Dual-layer glowing blue/gold supersonic afterburner flame cone
    const outerCone = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.32, 3.6, 12, 1, true)).rotateX(Math.PI / 2),
      afterburnerOuterMat,
    );
    outerCone.position.set(side * 0.68, 1.62, 7.65);
    outerCone.visible = false;
    group.add(outerCone);
    jetGlowMeshes.push(outerCone);

    const innerCone = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.18, 2.1, 10, 1, true)).rotateX(Math.PI / 2),
      afterburnerInnerMat,
    );
    innerCone.position.set(side * 0.68, 1.62, 6.95);
    innerCone.visible = false;
    group.add(innerCone);
    jetGlowMeshes.push(innerCone);
  }

  const tailStrobe = new THREE.Mesh(track(new THREE.SphereGeometry(0.08, 8, 8)), strobeMat);
  tailStrobe.position.set(0, 2.02, 5.55);
  group.add(tailStrobe);

  // 3. Retractable Tricycle Landing Gear (resting at y = 0)
  const rollingMeshes: THREE.Group[] = [];
  const frontSteerPivots: THREE.Group[] = [];
  const wheelGeom = track(new THREE.CylinderGeometry(0.28, 0.28, 0.18, 12)).rotateZ(Math.PI / 2);
  const rimGeom = track(new THREE.CylinderGeometry(0.14, 0.14, 0.2, 8)).rotateZ(Math.PI / 2);

  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 1.25, -4.15);
  const nStrut = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.05, 0.98, 8)), chromeMat);
  nStrut.position.y = -0.49;
  noseGearPivot.add(nStrut);
  const nSteer = new THREE.Group();
  nSteer.position.set(0, -0.97, 0);
  const nRoll = new THREE.Group();
  nRoll.add(new THREE.Mesh(wheelGeom, tireMat));
  nRoll.add(new THREE.Mesh(rimGeom, chromeMat));
  nSteer.add(nRoll);
  noseGearPivot.add(nSteer);
  group.add(noseGearPivot);
  rollingMeshes.push(nRoll);
  frontSteerPivots.push(nSteer);

  const makeMainGear = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 1.48, 1.32, 1.35);
    const strut = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.06, 1.04, 8)), chromeMat);
    strut.position.y = -0.52;
    pivot.add(strut);
    const roll = new THREE.Group();
    roll.position.set(0, -1.04, 0);
    roll.add(new THREE.Mesh(wheelGeom, tireMat));
    roll.add(new THREE.Mesh(rimGeom, chromeMat));
    pivot.add(roll);
    group.add(pivot);
    rollingMeshes.push(roll);
    return pivot;
  };
  const leftGearPivot = makeMainGear(-1);
  const rightGearPivot = makeMainGear(1);

  return {
    group,
    rollingMeshes,
    frontSteerPivots,
    jetGlowMeshes,
    retractableGear: {
      nose: noseGearPivot,
      left: leftGearPivot,
      right: rightGearPivot,
    },
    wheelRadius: FIGHTER_JET_SPEC.wheelRadius,
    taillightMat: navRedMat,
    dispose: disposeAll,
  };
}
