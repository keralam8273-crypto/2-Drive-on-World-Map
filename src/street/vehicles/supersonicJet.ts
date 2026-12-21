import * as THREE from 'three';
import { createResourceTracker, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const SUPERSONIC_JET_SPEC: VehicleSpec = {
  id: 'supersonic-jet',
  category: 'air',
  name: 'Concorde SST Mach 2',
  shortName: 'Mach 2',
  tagline: 'Ogival delta-wing supersonic jet built for high-altitude global flight',
  badgeColor: '#dc2626',
  maxForwardSpeed: 605.0, // ~2,178 km/h authentic Mach 2.04 cruise!
  maxReverseSpeed: 8.0,
  accelRate: 96.0,
  reverseRate: 12.0,
  brakeDecel: 64.0,
  coastDrag: 0.12,
  maxSteerAngle: 0.54,
  turnRateScale: 1.0,
  wheelRadius: 0.34,
  halfWidth: 6.4,
  halfLength: 10.2,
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
      roughness: 0.12,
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
  // Crisp dark tinted supersonic visor windshield glass
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x060f1d,
      roughness: 0.03,
      metalness: 0.94,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.5,
    }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.32, metalness: 0.88 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.95 }),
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
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const shockInnerMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // 1. Long slender needle-nose Concorde fuselage (-Z forward, +Z tail)
  const fusePts: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -12.1), // sharp needle nose probe tip
    new THREE.Vector2(0.06, -11.0),
    new THREE.Vector2(0.24, -9.2),
    new THREE.Vector2(0.54, -7.2),
    new THREE.Vector2(0.76, -5.0),
    new THREE.Vector2(0.82, -3.6),
    new THREE.Vector2(0.82, 4.0),
    new THREE.Vector2(0.72, 6.4),
    new THREE.Vector2(0.46, 8.4),
    new THREE.Vector2(0.18, 9.8),
    new THREE.Vector2(0.01, 10.3),
  ];
  const fuseGeom = track(new THREE.LatheGeometry(fusePts, 32)).rotateX(Math.PI / 2);
  const fuse = new THREE.Mesh(fuseGeom, whiteMat);
  fuse.position.set(0, 2.05, 0);
  fuse.scale.set(0.96, 1.12, 1.0);
  fuse.castShadow = true;
  fuse.receiveShadow = true;
  group.add(fuse);

  // Chrome supersonic pitot nose boom
  const pitot = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.016, 0.032, 1.25, 8)).rotateX(Math.PI / 2),
    chromeMat,
  );
  pitot.position.set(0, 2.05, -12.6);
  group.add(pitot);

  // Crisp red + navy supersonic cheatline & small high-altitude oval windows
  const winGeom = track(new THREE.BoxGeometry(0.03, 0.14, 0.14));
  for (const side of [-1, 1] as const) {
    const rStripe = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.08, 12.6)), redMat);
    rStripe.position.set(side * 0.795, 1.92, -0.35);
    group.add(rStripe);
    const nStripe = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.11, 12.4)), navyMat);
    nStripe.position.set(side * 0.795, 1.81, -0.3);
    group.add(nStripe);
    for (let z = -4.2; z <= 3.8; z += 0.56) {
      const w = new THREE.Mesh(winGeom, glassMat);
      w.position.set(side * 0.785, 2.18, z);
      group.add(w);
    }
  }

  // 2. Authentic flush-fitted Concorde supersonic visor cockpit windshield (NO protruding pill!)
  const visorFrame = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.46, 0.62, 1.55, 20)).rotateX(Math.PI / 2 - 0.14),
    whiteMat,
  );
  visorFrame.scale.set(1.06, 0.72, 1.0);
  visorFrame.position.set(0, 2.42, -6.22);
  group.add(visorFrame);

  // Multi-pane V-swept dark tinted windshield wrapped flush onto visor brow
  const panes = [
    { x: -0.18, y: 2.58, z: -6.78, ry: 0.34, rx: -0.58, w: 0.36, h: 0.28 },
    { x: 0.18, y: 2.58, z: -6.78, ry: -0.34, rx: -0.58, w: 0.36, h: 0.28 },
    { x: -0.44, y: 2.54, z: -6.48, ry: 0.94, rx: -0.34, w: 0.34, h: 0.24 },
    { x: 0.44, y: 2.54, z: -6.48, ry: -0.94, rx: -0.34, w: 0.34, h: 0.24 },
  ];
  const paneGeom = track(new THREE.BoxGeometry(1, 1, 0.06));
  for (const p of panes) {
    const pane = new THREE.Mesh(paneGeom, glassMat);
    pane.scale.set(p.w, p.h, 1);
    pane.position.set(p.x, p.y, p.z);
    pane.rotation.order = 'YXZ';
    pane.rotation.y = p.ry;
    pane.rotation.x = p.rx;
    group.add(pane);
  }

  // Sleek center windscreen mullion divider
  const divider = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.32, 0.08)), navyMat);
  divider.position.set(0, 2.58, -6.88);
  divider.rotation.x = -0.58;
  group.add(divider);

  // 3. Sweeping ogival delta wings + elevons + 4 Olympus 593 turbojet engines
  const jetGlowMeshes: THREE.Mesh[] = [];
  for (const side of [-1, 1] as const) {
    const dw = new THREE.Shape();
    dw.moveTo(0, -4.75);
    dw.bezierCurveTo(side * 1.0, -2.15, side * 2.1, 1.75, side * 6.25, 5.25);
    dw.lineTo(side * 6.45, 6.45);
    dw.lineTo(0, 6.95);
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

    // Subtle dark leading-edge thermal anti-ice border strip
    const nav = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.11, 8, 8)),
      side < 0 ? navRedMat : navGreenMat,
    );
    nav.position.set(side * 6.96, 1.54, 6.22);
    group.add(nav);

    // Trailing elevon accent flap
    const elevon = new THREE.Mesh(track(new THREE.BoxGeometry(2.8, 0.07, 0.36)), redMat);
    elevon.position.set(side * 4.5, 1.52, 6.98);
    elevon.rotation.y = side * -0.06;
    group.add(elevon);

    // Pair of twin rectangular Olympus 593 turbojet nacelles under each delta wing
    for (const exOff of [1.85, 2.72]) {
      const ex = side * exOff;
      const boxNac = new THREE.Mesh(track(new THREE.BoxGeometry(0.7, 0.56, 4.35)), whiteMat);
      boxNac.position.set(ex, 1.24, 4.65);
      boxNac.castShadow = true;
      group.add(boxNac);
      const intake = new THREE.Mesh(track(new THREE.BoxGeometry(0.58, 0.44, 0.12)), darkMetalMat);
      intake.position.set(ex, 1.24, 2.45);
      group.add(intake);
      const nozzle = new THREE.Mesh(
        track(new THREE.CylinderGeometry(0.25, 0.31, 0.78, 14)).rotateX(Math.PI / 2),
        darkMetalMat,
      );
      nozzle.position.set(ex, 1.24, 7.05);
      group.add(nozzle);

      // Shock-diamond blue + yellow Mach 2 afterburner cone
      const outer = new THREE.Mesh(
        track(new THREE.ConeGeometry(0.3, 4.35, 12, 1, true)).rotateX(Math.PI / 2),
        shockOuterMat,
      );
      outer.position.set(ex, 1.24, 9.45);
      outer.visible = false;
      group.add(outer);
      jetGlowMeshes.push(outer);

      const inner = new THREE.Mesh(
        track(new THREE.ConeGeometry(0.16, 2.6, 10, 1, true)).rotateX(Math.PI / 2),
        shockInnerMat,
      );
      inner.position.set(ex, 1.24, 8.55);
      inner.visible = false;
      group.add(inner);
      jetGlowMeshes.push(inner);
    }
  }

  // 4. Tall swept Concorde vertical delta fin
  const fin = new THREE.Shape();
  fin.moveTo(-2.45, 0);
  fin.lineTo(1.9, 0);
  fin.lineTo(2.55, 3.55);
  fin.lineTo(1.18, 3.65);
  fin.closePath();
  const finGeom = track(
    new THREE.ExtrudeGeometry(fin, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.03,
      bevelSegments: 2,
    }),
  );
  finGeom.translate(0, 0, -0.08);
  const fPos = finGeom.attributes.position;
  const fUv = finGeom.attributes.uv;
  for (let i = 0; i < fPos.count; i++) {
    fUv.setXY(i, (fPos.getX(i) + 2.45) / 5.0, fPos.getY(i) / 3.7);
  }
  fUv.needsUpdate = true;
  finGeom.rotateY(-Math.PI / 2);
  finGeom.computeVertexNormals();
  const vFin = new THREE.Mesh(finGeom, tailMat);
  vFin.position.set(0, 2.32, 6.95);
  vFin.castShadow = true;
  group.add(vFin);

  const strobe = new THREE.Mesh(track(new THREE.SphereGeometry(0.095, 8, 8)), strobeMat);
  strobe.position.set(0, 2.15, 10.35);
  group.add(strobe);

  // 5. Tall Retractable Tricycle Landing Gear (sits cleanly at y = 0)
  const rollingMeshes: THREE.Group[] = [];
  const frontSteerPivots: THREE.Group[] = [];
  const wGeom = track(new THREE.CylinderGeometry(0.32, 0.32, 0.18, 12)).rotateZ(Math.PI / 2);
  const rGeom = track(new THREE.CylinderGeometry(0.16, 0.16, 0.2, 8)).rotateZ(Math.PI / 2);

  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 1.48, -6.35);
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
