import * as THREE from 'three';
import { createResourceTracker, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const SUPERSONIC_JET_SPEC: VehicleSpec = {
  id: 'supersonic-jet',
  category: 'air',
  name: 'Concorde SST Mach 2',
  shortName: 'Mach 2',
  tagline: 'Iconic ogival delta-wing supersonic jet for ultra-high speed world flight',
  badgeColor: '#dc2626',
  maxForwardSpeed: 235.0, // ~846 km/h exhilarating Mach cruise over map!
  maxReverseSpeed: 8.0,
  accelRate: 48.0,
  reverseRate: 10.0,
  brakeDecel: 34.0,
  coastDrag: 0.16,
  maxSteerAngle: 0.52,
  turnRateScale: 0.92,
  wheelRadius: 0.34,
  halfWidth: 6.2,
  halfLength: 9.8,
  cameraDist: 38,
  cameraHeight: 8.8,
  hornKind: 'heli',
  engineBaseHz: 248,
};

function createConcordeTailTex(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0c2d6b';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.moveTo(0, 175);
  ctx.lineTo(256, 58);
  ctx.lineTo(256, 125);
  ctx.lineTo(0, 232);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.moveTo(0, 148);
  ctx.lineTo(256, 32);
  ctx.lineTo(256, 62);
  ctx.lineTo(0, 178);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSupersonicJetRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleSupersonicJet';
  const { track, disposeAll } = createResourceTracker();

  const whiteMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.14,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    }),
  );
  const navyMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0c2d6b,
      roughness: 0.22,
      metalness: 0.28,
      clearcoat: 0.9,
    }),
  );
  const redMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xdc2626,
      roughness: 0.24,
      metalness: 0.22,
      clearcoat: 0.85,
    }),
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x08172e,
      roughness: 0.04,
      metalness: 0.9,
      clearcoat: 1.0,
    }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.34, metalness: 0.86 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.94 }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.92 }));
  const tailTex = track(createConcordeTailTex());
  const tailMat = track(new THREE.MeshPhysicalMaterial({ map: tailTex, roughness: 0.2, clearcoat: 0.9 }));

  const navRedMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.2 }),
  );
  const navGreenMat = track(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 2.2 }),
  );
  const strobeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 2.0 }),
  );
  const shockOuterMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const shockInnerMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // 1. Long slender needle-nose Concorde fuselage (-Z forward, +Z tail)
  const fusePts: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -11.4), // sharp needle nose probe tip
    new THREE.Vector2(0.08, -10.5),
    new THREE.Vector2(0.26, -8.8),
    new THREE.Vector2(0.56, -6.8),
    new THREE.Vector2(0.76, -4.6),
    new THREE.Vector2(0.8, 3.8),
    new THREE.Vector2(0.7, 6.2),
    new THREE.Vector2(0.45, 8.2),
    new THREE.Vector2(0.18, 9.6),
    new THREE.Vector2(0.01, 10.1),
  ];
  const fuseGeom = track(new THREE.LatheGeometry(fusePts, 32)).rotateX(Math.PI / 2);
  const fuse = new THREE.Mesh(fuseGeom, whiteMat);
  fuse.position.set(0, 2.05, 0);
  fuse.scale.set(0.96, 1.12, 1.0);
  fuse.castShadow = true;
  fuse.receiveShadow = true;
  group.add(fuse);

  // Crisp red + navy supersonic racing stripe & tiny supersonic windows
  const winGeom = track(new THREE.BoxGeometry(0.03, 0.14, 0.14));
  for (const side of [-1, 1] as const) {
    const rStripe = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.08, 12.2)), redMat);
    rStripe.position.set(side * 0.78, 1.92, -0.35);
    group.add(rStripe);
    const nStripe = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.11, 12.0)), navyMat);
    nStripe.position.set(side * 0.78, 1.81, -0.3);
    group.add(nStripe);
    for (let z = -4.2; z <= 3.6; z += 0.56) {
      const w = new THREE.Mesh(winGeom, glassMat);
      w.position.set(side * 0.77, 2.15, z);
      group.add(w);
    }
  }

  // Sleek visor cockpit glass panes
  const visor = new THREE.Mesh(
    track(new THREE.CapsuleGeometry(0.32, 1.05, 8, 12)).rotateX(Math.PI / 2 - 0.18),
    glassMat,
  );
  visor.scale.set(1.15, 0.65, 1.0);
  visor.position.set(0, 2.48, -6.25);
  group.add(visor);

  // 2. Iconic sweeping ogival delta wings + 4 underwing Olympus afterburner engines
  const jetGlowMeshes: THREE.Mesh[] = [];
  for (const side of [-1, 1] as const) {
    const dw = new THREE.Shape();
    dw.moveTo(0, -4.45);
    dw.bezierCurveTo(side * 0.9, -2.0, side * 1.95, 1.8, side * 5.85, 5.15);
    dw.lineTo(side * 6.0, 6.2);
    dw.lineTo(0, 6.8);
    dw.closePath();
    const dg = track(
      new THREE.ExtrudeGeometry(dw, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.04,
        bevelSegments: 2,
      }),
    );
    dg.rotateX(Math.PI / 2);
    dg.computeVertexNormals();
    const dMesh = new THREE.Mesh(dg, whiteMat);
    dMesh.position.set(side * 0.52, 1.56, 0.45);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    group.add(dMesh);

    const nav = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.1, 8, 8)),
      side < 0 ? navRedMat : navGreenMat,
    );
    nav.position.set(side * 6.52, 1.54, 6.05);
    group.add(nav);

    // Pair of paired rectangular Olympus 593 turbojets under each wing
    for (const exOff of [1.85, 2.68]) {
      const ex = side * exOff;
      const boxNac = new THREE.Mesh(track(new THREE.BoxGeometry(0.68, 0.54, 4.1)), whiteMat);
      boxNac.position.set(ex, 1.24, 4.55);
      boxNac.castShadow = true;
      group.add(boxNac);
      const intake = new THREE.Mesh(track(new THREE.BoxGeometry(0.56, 0.42, 0.1)), darkMetalMat);
      intake.position.set(ex, 1.24, 2.48);
      group.add(intake);
      const nozzle = new THREE.Mesh(
        track(new THREE.CylinderGeometry(0.24, 0.3, 0.72, 14)).rotateX(Math.PI / 2),
        darkMetalMat,
      );
      nozzle.position.set(ex, 1.24, 6.86);
      group.add(nozzle);

      // Shock-diamond blue + yellow Mach afterburner cone
      const outer = new THREE.Mesh(
        track(new THREE.ConeGeometry(0.28, 3.85, 12, 1, true)).rotateX(Math.PI / 2),
        shockOuterMat,
      );
      outer.position.set(ex, 1.24, 9.05);
      outer.visible = false;
      group.add(outer);
      jetGlowMeshes.push(outer);

      const inner = new THREE.Mesh(
        track(new THREE.ConeGeometry(0.15, 2.25, 10, 1, true)).rotateX(Math.PI / 2),
        shockInnerMat,
      );
      inner.position.set(ex, 1.24, 8.25);
      inner.visible = false;
      group.add(inner);
      jetGlowMeshes.push(inner);
    }
  }

  // 3. Tall swept Concorde vertical delta fin
  const fin = new THREE.Shape();
  fin.moveTo(-2.35, 0);
  fin.lineTo(1.85, 0);
  fin.lineTo(2.45, 3.35);
  fin.lineTo(1.15, 3.45);
  fin.closePath();
  const finGeom = track(
    new THREE.ExtrudeGeometry(fin, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 2 }),
  );
  finGeom.translate(0, 0, -0.08);
  const fPos = finGeom.attributes.position;
  const fUv = finGeom.attributes.uv;
  for (let i = 0; i < fPos.count; i++) {
    fUv.setXY(i, (fPos.getX(i) + 2.35) / 4.8, fPos.getY(i) / 3.5);
  }
  fUv.needsUpdate = true;
  finGeom.rotateY(-Math.PI / 2);
  finGeom.computeVertexNormals();
  const vFin = new THREE.Mesh(finGeom, tailMat);
  vFin.position.set(0, 2.32, 6.75);
  vFin.castShadow = true;
  group.add(vFin);

  const strobe = new THREE.Mesh(track(new THREE.SphereGeometry(0.09, 8, 8)), strobeMat);
  strobe.position.set(0, 2.15, 10.12);
  group.add(strobe);

  // 4. Tall Retractable Tricycle Landing Gear (sits cleanly at y = 0)
  const rollingMeshes: THREE.Group[] = [];
  const frontSteerPivots: THREE.Group[] = [];
  const wGeom = track(new THREE.CylinderGeometry(0.32, 0.32, 0.18, 12)).rotateZ(Math.PI / 2);
  const rGeom = track(new THREE.CylinderGeometry(0.16, 0.16, 0.2, 8)).rotateZ(Math.PI / 2);

  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 1.48, -6.2);
  const ns = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.06, 1.18, 8)), chromeMat);
  ns.position.y = -0.59;
  noseGearPivot.add(ns);
  const nSteer = new THREE.Group();
  nSteer.position.set(0, -1.16, 0);
  const nRoll = new THREE.Group();
  for (const wx of [-0.14, 0.14]) {
    const wt = new THREE.Mesh(wGeom, tireMat);
    wt.position.x = wx;
    nRoll.add(wt);
    const wr = new THREE.Mesh(rGeom, chromeMat);
    wr.position.x = wx;
    nRoll.add(wr);
  }
  nSteer.add(nRoll);
  noseGearPivot.add(nSteer);
  group.add(noseGearPivot);
  rollingMeshes.push(nRoll);
  frontSteerPivots.push(nSteer);

  const makeMainGear = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 1.42, 1.52, 2.5);
    const s = new THREE.Mesh(track(new THREE.CylinderGeometry(0.075, 0.075, 1.2, 8)), chromeMat);
    s.position.y = -0.6;
    pivot.add(s);
    const roll = new THREE.Group();
    roll.position.set(0, -1.2, 0);
    for (const wz of [-0.32, 0.32]) {
      const wt = new THREE.Mesh(wGeom, tireMat);
      wt.position.z = wz;
      roll.add(wt);
    }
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
    wheelRadius: SUPERSONIC_JET_SPEC.wheelRadius,
    taillightMat: navRedMat,
    dispose: disposeAll,
  };
}
