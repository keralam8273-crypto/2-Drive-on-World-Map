import * as THREE from 'three';
import { createResourceTracker, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const FIGHTER_JET_SPEC: VehicleSpec = {
  id: 'fighter-jet',
  category: 'air',
  name: 'Valkyrie F-22 Raptor',
  shortName: 'Fighter',
  tagline: 'Mach 2.2 stealth twin-engine fighter jet with afterburners',
  badgeColor: '#64748b',
  maxForwardSpeed: 670.0, // ~2,412 km/h realistic Mach 2.25 top speed!
  maxReverseSpeed: 8.0,
  accelRate: 115.0,
  reverseRate: 14.0,
  brakeDecel: 82.0,
  coastDrag: 0.14,
  maxSteerAngle: 0.68,
  turnRateScale: 1.65,
  wheelRadius: 0.28,
  halfWidth: 5.5,
  halfLength: 6.4,
  cameraDist: 28,
  cameraHeight: 7.2,
  hornKind: 'heli',
  engineBaseHz: 215,
};

export function createFighterJetRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleFighterJet';
  const { track, disposeAll } = createResourceTracker();

  const stealthDarkMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x3f4c5e,
      roughness: 0.34,
      metalness: 0.62,
      clearcoat: 0.42,
    }),
  );
  const stealthLightMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x6b7c93,
      roughness: 0.36,
      metalness: 0.56,
      clearcoat: 0.35,
    }),
  );
  const ramTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x263140, roughness: 0.45, metalness: 0.7 }),
  );
  // Crisp flush gold-iridium stealth cockpit canopy glass (opaque dark tint)
  const canopyGlassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x1e293b,
      emissive: 0x451a03,
      emissiveIntensity: 0.28,
      roughness: 0.03,
      metalness: 0.96,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.6,
    }),
  );
  const goldTintMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xb45309,
      roughness: 0.05,
      metalness: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
    }),
  );
  const titaniumMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.24, metalness: 0.92 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.95 }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.92 }));
  const navRedMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.2 }),
  );
  const navGreenMat = track(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 2.2 }),
  );
  const strobeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 2.1 }),
  );
  const afterburnerOuterMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const afterburnerInnerMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const missileMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.26, metalness: 0.35 }),
  );
  const missileTipMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.65 }),
  );

  // 1. Sleek chined stealth fuselage (-Z forward, +Z tail)
  const fuseShape = new THREE.Shape();
  fuseShape.moveTo(0, -7.8); // razor stealth radome
  fuseShape.lineTo(0.88, -4.1);
  fuseShape.lineTo(1.64, -1.7);
  fuseShape.lineTo(1.7, 2.5);
  fuseShape.lineTo(1.42, 5.1);
  fuseShape.lineTo(0.98, 5.65);
  fuseShape.lineTo(-0.98, 5.65);
  fuseShape.lineTo(-1.42, 5.1);
  fuseShape.lineTo(-1.7, 2.5);
  fuseShape.lineTo(-1.64, -1.7);
  fuseShape.lineTo(-0.88, -4.1);
  fuseShape.closePath();

  const fuseGeom = track(
    new THREE.ExtrudeGeometry(fuseShape, {
      depth: 0.64,
      bevelEnabled: true,
      bevelThickness: 0.24,
      bevelSize: 0.16,
      bevelSegments: 3,
    }),
  );
  fuseGeom.rotateX(Math.PI / 2);
  fuseGeom.computeVertexNormals();
  const fuseMesh = new THREE.Mesh(fuseGeom, stealthDarkMat);
  fuseMesh.position.set(0, 1.84, 0);
  fuseMesh.castShadow = true;
  fuseMesh.receiveShadow = true;
  group.add(fuseMesh);

  // Needle pitot probe on nose tip
  const pitot = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.015, 0.035, 0.9, 8)).rotateX(Math.PI / 2),
    chromeMat,
  );
  pitot.position.set(0, 1.68, -8.35);
  group.add(pitot);

  // Sculpted upper radome & dorsal spine running flush into canopy sill
  const noseCone = new THREE.Mesh(
    track(new THREE.ConeGeometry(0.76, 4.4, 16)).rotateX(-Math.PI / 2),
    stealthLightMat,
  );
  noseCone.scale.set(1.12, 0.52, 1.0);
  noseCone.position.set(0, 1.96, -5.45);
  group.add(noseCone);

  const spineRear = new THREE.Mesh(
    track(new THREE.ConeGeometry(0.62, 5.2, 12)).rotateX(Math.PI / 2),
    stealthLightMat,
  );
  spineRear.scale.set(1.08, 0.66, 1.0);
  spineRear.position.set(0, 2.16, 1.15);
  group.add(spineRear);

  // 2. Properly fitted low-profile frameless stealth teardrop canopy seated FLUSH in sill
  const sillFrame = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.56, 0.66, 0.22, 18)).scale(0.92, 1, 2.65),
    ramTrimMat,
  );
  sillFrame.position.set(0, 2.08, -2.55);
  group.add(sillFrame);

  const canopyProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -1.78), // sleek front windscreen rake tip
    new THREE.Vector2(0.24, -1.48),
    new THREE.Vector2(0.45, -1.0),
    new THREE.Vector2(0.54, -0.35),
    new THREE.Vector2(0.53, 0.45),
    new THREE.Vector2(0.4, 1.15),
    new THREE.Vector2(0.18, 1.65),
    new THREE.Vector2(0.01, 1.85),
  ];
  const canopyGeom = track(new THREE.LatheGeometry(canopyProfile, 24)).rotateX(Math.PI / 2);
  const canopyMesh = new THREE.Mesh(canopyGeom, goldTintMat);
  canopyMesh.scale.set(0.94, 0.88, 1.0);
  canopyMesh.position.set(0, 2.12, -2.42);
  group.add(canopyMesh);

  // Dark inner HUD windscreen glare arc along front brow
  const bowArch = new THREE.Mesh(
    track(new THREE.TorusGeometry(0.44, 0.032, 8, 18, Math.PI)),
    canopyGlassMat,
  );
  bowArch.position.set(0, 2.16, -2.95);
  bowArch.rotation.x = 0.4;
  group.add(bowArch);

  // Aft dorsal engine deck humps & twin caret stealth intakes
  for (const side of [-1, 1] as const) {
    const hump = new THREE.Mesh(
      track(new THREE.CapsuleGeometry(0.46, 3.8, 8, 14)).rotateX(Math.PI / 2),
      stealthLightMat,
    );
    hump.scale.set(1.04, 0.56, 1.0);
    hump.position.set(side * 0.68, 2.02, 2.68);
    group.add(hump);

    // Side stealth caret air intake with splitter ramp
    const intake = new THREE.Mesh(track(new THREE.BoxGeometry(0.76, 0.58, 2.6)), ramTrimMat);
    intake.position.set(side * 1.54, 1.62, -1.62);
    intake.rotation.y = side * 0.14;
    group.add(intake);
    const intakeMouth = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 0.46, 0.09)), titaniumMat);
    intakeMouth.position.set(side * 1.61, 1.62, -2.92);
    intakeMouth.rotation.y = side * 0.28;
    group.add(intakeMouth);
    const splitter = new THREE.Mesh(track(new THREE.BoxGeometry(0.06, 0.54, 0.46)), stealthLightMat);
    splitter.position.set(side * 1.26, 1.62, -2.86);
    group.add(splitter);
  }

  // 3. Sharp diamond-trapezoid stealth main wings, twin canted V-tails & stabilators
  const jetGlowMeshes: THREE.Mesh[] = [];
  for (const side of [-1, 1] as const) {
    const wing = new THREE.Shape();
    wing.moveTo(0, -2.05);
    wing.lineTo(side * 4.85, 2.18);
    wing.lineTo(side * 4.85, 3.05);
    wing.lineTo(0, 3.25);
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
    wMesh.position.set(side * 1.38, 1.66, 0.15);
    wMesh.castShadow = true;
    wMesh.receiveShadow = true;
    group.add(wMesh);

    // Leading-edge dark RAM radar-absorbing trim stripe
    const nav = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.09, 8, 8)),
      side < 0 ? navRedMat : navGreenMat,
    );
    nav.position.set(side * 6.24, 1.66, 2.68);
    group.add(nav);

    // Horizontal stabilator
    const hs = new THREE.Shape();
    hs.moveTo(0, -0.52);
    hs.lineTo(side * 2.45, 0.88);
    hs.lineTo(side * 2.45, 1.52);
    hs.lineTo(0, 1.32);
    hs.closePath();
    const hGeom = track(
      new THREE.ExtrudeGeometry(hs, {
        depth: 0.09,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.02,
        bevelSegments: 2,
      }),
    );
    hGeom.rotateX(Math.PI / 2);
    const hMesh = new THREE.Mesh(hGeom, stealthDarkMat);
    hMesh.position.set(side * 1.18, 1.66, 4.6);
    hMesh.castShadow = true;
    group.add(hMesh);

    // Tall outward-canted F-22 stealth V-tail fin
    const fin = new THREE.Shape();
    fin.moveTo(-1.25, 0);
    fin.lineTo(1.05, 0);
    fin.lineTo(1.75, 2.42);
    fin.lineTo(0.62, 2.48);
    fin.closePath();
    const fGeom = track(
      new THREE.ExtrudeGeometry(fin, {
        depth: 0.11,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.02,
        bevelSegments: 2,
      }),
    );
    fGeom.translate(0, 0, -0.055);
    fGeom.rotateY(-Math.PI / 2);
    const fMesh = new THREE.Mesh(fGeom, stealthDarkMat);
    fMesh.position.set(side * 1.08, 1.94, 4.28);
    fMesh.rotation.z = side * -0.48;
    fMesh.castShadow = true;
    group.add(fMesh);

    // Slim underwing AMRAAM missile pylons
    const mBody = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.075, 0.075, 2.25, 10)).rotateX(Math.PI / 2),
      missileMat,
    );
    mBody.position.set(side * 3.35, 1.38, 1.48);
    group.add(mBody);
    const mTip = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.075, 0.38, 10)).rotateX(-Math.PI / 2),
      missileTipMat,
    );
    mTip.position.set(side * 3.35, 1.38, 0.18);
    group.add(mTip);

    // Twin 2D thrust-vectoring exhaust nozzles
    const nozzle = new THREE.Mesh(track(new THREE.BoxGeometry(0.72, 0.44, 0.78)), titaniumMat);
    nozzle.position.set(side * 0.68, 1.62, 5.82);
    group.add(nozzle);

    // Dual-layer glowing blue/gold supersonic afterburner flame cone
    const outerCone = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.34, 4.2, 12, 1, true)).rotateX(Math.PI / 2),
      afterburnerOuterMat,
    );
    outerCone.position.set(side * 0.68, 1.62, 8.2);
    outerCone.visible = false;
    group.add(outerCone);
    jetGlowMeshes.push(outerCone);

    const innerCone = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.19, 2.4, 10, 1, true)).rotateX(Math.PI / 2),
      afterburnerInnerMat,
    );
    innerCone.position.set(side * 0.68, 1.62, 7.35);
    innerCone.visible = false;
    group.add(innerCone);
    jetGlowMeshes.push(innerCone);
  }

  const tailStrobe = new THREE.Mesh(track(new THREE.SphereGeometry(0.085, 8, 8)), strobeMat);
  tailStrobe.position.set(0, 2.02, 5.8);
  group.add(tailStrobe);

  // 4. Retractable Tricycle Landing Gear (resting at y = 0)
  const rollingMeshes: THREE.Group[] = [];
  const frontSteerPivots: THREE.Group[] = [];
  const wheelGeom = track(new THREE.CylinderGeometry(0.28, 0.28, 0.18, 12)).rotateZ(Math.PI / 2);
  const rimGeom = track(new THREE.CylinderGeometry(0.14, 0.14, 0.2, 8)).rotateZ(Math.PI / 2);

  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 1.25, -4.35);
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
    pivot.position.set(side * 1.52, 1.32, 1.38);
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
