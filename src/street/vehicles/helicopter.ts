import * as THREE from 'three';
import {
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const HELICOPTER_SPEC: VehicleSpec = {
  id: 'helicopter',
  category: 'air',
  name: 'Skyline H145 Helicopter',
  shortName: 'Heli',
  tagline: 'Twin-turbine vertical takeoff, shrouded tail rotor & aerial cruise',
  badgeColor: '#0ea5e9',
  maxForwardSpeed: 38.0, // ~137 km/h airspeed
  maxReverseSpeed: 12.0,
  accelRate: 14.5,
  reverseRate: 10.5,
  brakeDecel: 16.0,
  coastDrag: 1.45,
  maxSteerAngle: 0.55,
  turnRateScale: 1.9,
  wheelRadius: 0.35,
  halfWidth: 1.42,
  halfLength: 3.3,
  cameraDist: 20.5,
  cameraHeight: 8.2,
  hornKind: 'heli',
  engineBaseHz: 110,
};

function createRotorBlurTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Outer swept tip blur ring (subtle yellow safety streak)
  const tipGrad = ctx.createRadialGradient(cx, cy, size * 0.43, cx, cy, size * 0.495);
  tipGrad.addColorStop(0, 'rgba(250, 204, 21, 0)');
  tipGrad.addColorStop(0.45, 'rgba(250, 204, 21, 0.28)');
  tipGrad.addColorStop(0.85, 'rgba(248, 250, 252, 0.16)');
  tipGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = tipGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.495, 0, Math.PI * 2);
  ctx.fill();

  // Inner swept carbon blade haze
  const discGrad = ctx.createRadialGradient(cx, cy, size * 0.08, cx, cy, size * 0.46);
  discGrad.addColorStop(0, 'rgba(30, 41, 59, 0)');
  discGrad.addColorStop(0.25, 'rgba(30, 41, 59, 0.14)');
  discGrad.addColorStop(0.75, 'rgba(51, 65, 85, 0.11)');
  discGrad.addColorStop(1, 'rgba(30, 41, 59, 0)');
  ctx.fillStyle = discGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.46, 0, Math.PI * 2);
  ctx.fill();

  // Four subtle directional arc streaks
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
  ctx.lineWidth = 4;
  for (let i = 0; i < 4; i++) {
    const start = (i * Math.PI) / 2 + 0.15;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.455, start, start + 0.48);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFenestronBlurTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, size * 0.14, c, c, size * 0.48);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.08)');
  grad.addColorStop(0.65, 'rgba(51, 65, 85, 0.26)');
  grad.addColorStop(0.95, 'rgba(226, 232, 240, 0.18)');
  grad.addColorStop(1, 'rgba(226, 232, 240, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, size * 0.48, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildRoundedWindowShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

export function createHelicopterRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleHelicopter';
  const { track, disposeAll } = createResourceTracker();

  // --- Modern Aviation PBR Material Palette ---
  const fuselageWhiteMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf4f7fb,
      roughness: 0.2,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    }),
  );
  const liveryBlueMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b4a8b,
      roughness: 0.24,
      metalness: 0.38,
      clearcoat: 0.92,
      clearcoatRoughness: 0.1,
    }),
  );
  const accentRedMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xdc2626,
      roughness: 0.24,
      metalness: 0.25,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    }),
  );
  const canopyGlassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0c213d,
      roughness: 0.05,
      metalness: 0.22,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.4,
    }),
  );
  const sideGlassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0f1f38,
      roughness: 0.08,
      metalness: 0.55,
      clearcoat: 0.9,
      clearcoatRoughness: 0.06,
    }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.44, metalness: 0.78 }),
  );
  const interiorMat = track(
    new THREE.MeshStandardMaterial({ color: 0x18202c, roughness: 0.88, metalness: 0.06 }),
  );
  const seatTrimMat = track(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.72, metalness: 0.12 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xdce3ec, roughness: 0.16, metalness: 0.94 }),
  );
  const exhaustMat = track(
    new THREE.MeshStandardMaterial({ color: 0x525d6d, roughness: 0.36, metalness: 0.88 }),
  );
  const intakeBlackMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0a0f18, roughness: 0.85, metalness: 0.25 }),
  );
  const carbonBladeMat = track(
    new THREE.MeshStandardMaterial({ color: 0x242c38, roughness: 0.42, metalness: 0.38 }),
  );
  const bladeTipMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.18 }),
  );
  const bladeBandMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.1 }),
  );
  const avionicsGlowMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    }),
  );
  const beaconMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 1.65,
      roughness: 0.18,
    }),
  );
  const navGreenMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 1.5,
      roughness: 0.18,
    }),
  );
  const strobeWhiteMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe2e8f0,
      emissiveIntensity: 1.6,
      roughness: 0.15,
    }),
  );
  const searchlightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfffbeb,
      emissive: 0xfef08a,
      emissiveIntensity: 1.85,
      roughness: 0.12,
    }),
  );

  // =========================================================================
  // 1. CURVED TUBULAR LANDING SKIDS (CatmullRomCurve3, flush on y = 0)
  // =========================================================================
  const skidCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.36, -2.55), // swept-up ski toe
    new THREE.Vector3(0, 0.14, -2.18),
    new THREE.Vector3(0, 0.085, -1.68),
    new THREE.Vector3(0, 0.085, 0.2),
    new THREE.Vector3(0, 0.085, 1.58),
    new THREE.Vector3(0, 0.12, 1.82), // subtle upturned heel
  ]);
  const skidTubeGeom = track(new THREE.TubeGeometry(skidCurve, 28, 0.068, 12, false));
  const wearPadGeom = track(new THREE.BoxGeometry(0.16, 0.032, 2.55));
  const endCapGeom = track(new THREE.SphereGeometry(0.072, 10, 8));
  const stepPlateGeom = track(new THREE.BoxGeometry(0.24, 0.035, 1.55));

  for (const sx of [-1.05, 1.05]) {
    const skid = new THREE.Mesh(skidTubeGeom, darkMetalMat);
    skid.position.x = sx;
    skid.castShadow = true;
    skid.receiveShadow = true;
    group.add(skid);

    // Rubber ground-contact wear shoes anchored at y = 0.016
    const pad = new THREE.Mesh(wearPadGeom, intakeBlackMat);
    pad.position.set(sx, 0.016, -0.05);
    group.add(pad);

    // Rounded chrome nose cap on skid toe
    const cap = new THREE.Mesh(endCapGeom, chromeMat);
    cap.position.set(sx, 0.36, -2.55);
    group.add(cap);

    // Boarding step bar mounted above skid
    const step = new THREE.Mesh(stepPlateGeom, chromeMat);
    step.position.set(sx * 0.96, 0.44, -0.22);
    group.add(step);
  }

  // Swept aerodynamic cross-tube landing arches connecting both skids smoothly to the belly
  for (const zArch of [-1.02, 0.86]) {
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.05, 0.1, zArch),
      new THREE.Vector3(-0.92, 0.56, zArch + 0.04),
      new THREE.Vector3(-0.48, 0.72, zArch + 0.06),
      new THREE.Vector3(0.48, 0.72, zArch + 0.06),
      new THREE.Vector3(0.92, 0.56, zArch + 0.04),
      new THREE.Vector3(1.05, 0.1, zArch),
    ]);
    const archGeom = track(new THREE.TubeGeometry(archCurve, 24, 0.054, 10, false));
    const arch = new THREE.Mesh(archGeom, darkMetalMat);
    arch.castShadow = true;
    group.add(arch);

    // Skid-to-strut collar brackets
    for (const sx of [-1.05, 1.05]) {
      const collar = new THREE.Mesh(
        track(new THREE.CylinderGeometry(0.088, 0.088, 0.16, 10)).rotateX(Math.PI / 2),
        chromeMat,
      );
      collar.position.set(sx, 0.1, zArch);
      group.add(collar);
    }
  }

  // =========================================================================
  // 2. SCULPTED TEARDROP FUSELAGE (ExtrudeGeometry side silhouette + bevels)
  //    Shape +X maps to +Z (aft), Shape -X maps to -Z (nose) via rotateY(-PI/2)
  // =========================================================================
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-2.32, 0.88); // sleek nose tip
  hullShape.bezierCurveTo(-2.36, 0.68, -1.78, 0.6, -1.0, 0.6); // lower chin curve
  hullShape.lineTo(0.85, 0.62); // flat boat belly
  hullShape.bezierCurveTo(1.52, 0.64, 1.98, 0.96, 2.38, 1.42); // graceful upswept clamshell tailcone
  hullShape.lineTo(2.42, 1.76); // upper boom collar junction
  hullShape.bezierCurveTo(1.88, 2.02, 1.32, 2.24, 0.55, 2.28); // sloping aft roof
  hullShape.lineTo(-0.55, 2.26); // cabin crown
  hullShape.bezierCurveTo(-0.96, 2.24, -1.28, 2.04, -1.52, 1.68); // canopy brow ridge
  hullShape.lineTo(-1.35, 1.15); // recessed cabin bulkhead floor behind glass
  hullShape.lineTo(-2.32, 0.88);

  const hullGeom = track(
    new THREE.ExtrudeGeometry(hullShape, {
      depth: 1.24,
      bevelEnabled: true,
      bevelThickness: 0.34,
      bevelSize: 0.16,
      bevelSegments: 6,
      curveSegments: 24,
    }),
  );
  hullGeom.translate(0, 0, -0.62);
  hullGeom.rotateY(-Math.PI / 2);
  hullGeom.computeVertexNormals();
  const hullMesh = new THREE.Mesh(hullGeom, fuselageWhiteMat);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  group.add(hullMesh);

  // Sculpted Royal-Blue Lower Belly Fairing & Sponson Skirts
  const bellyShape = new THREE.Shape();
  bellyShape.moveTo(-2.34, 0.88);
  bellyShape.bezierCurveTo(-2.38, 0.66, -1.8, 0.56, -0.98, 0.56);
  bellyShape.lineTo(0.86, 0.58);
  bellyShape.bezierCurveTo(1.48, 0.62, 1.9, 0.9, 2.15, 1.18);
  bellyShape.lineTo(1.15, 1.08);
  bellyShape.lineTo(-0.92, 1.02);
  bellyShape.bezierCurveTo(-1.55, 1.0, -2.02, 0.98, -2.34, 0.88);

  const bellyGeom = track(
    new THREE.ExtrudeGeometry(bellyShape, {
      depth: 1.32,
      bevelEnabled: true,
      bevelThickness: 0.34,
      bevelSize: 0.14,
      bevelSegments: 5,
      curveSegments: 20,
    }),
  );
  bellyGeom.translate(0, 0, -0.66);
  bellyGeom.rotateY(-Math.PI / 2);
  bellyGeom.computeVertexNormals();
  const bellyMesh = new THREE.Mesh(bellyGeom, liveryBlueMat);
  bellyMesh.castShadow = true;
  group.add(bellyMesh);

  // Dynamic Crimson Racing Cheatline Ribbons along both flanks
  for (const side of [-1, 1]) {
    const stripeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.78, 0.92, -2.2),
      new THREE.Vector3(side * 0.97, 1.06, -1.1),
      new THREE.Vector3(side * 0.99, 1.12, 0.45),
      new THREE.Vector3(side * 0.84, 1.24, 1.48),
      new THREE.Vector3(side * 0.45, 1.56, 2.45),
    ]);
    const stripeGeom = track(new THREE.TubeGeometry(stripeCurve, 22, 0.045, 8, false));
    const stripe = new THREE.Mesh(stripeGeom, accentRedMat);
    group.add(stripe);
  }

  // Smooth Nose Weather-Radar Radome Cap + Pitot Tube
  const radome = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.46, 18, 14)),
    liveryBlueMat,
  );
  radome.scale.set(1.18, 0.72, 1.38);
  radome.position.set(0, 0.88, -2.38);
  radome.castShadow = true;
  group.add(radome);

  // Pitot probe on nose starboard side
  const pitot = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.015, 0.02, 0.34, 6)).rotateX(Math.PI / 2),
    chromeMat,
  );
  pitot.position.set(0.36, 0.92, -2.76);
  group.add(pitot);

  // Registration plaque (high-res crisp canvas texture)
  const badgeTex = track(createVehicleSignTexture('#0b4a8b', '#f8fafc', 'SKY-01', 'AIR H145'));
  const badgeMat = track(new THREE.MeshStandardMaterial({ map: badgeTex, roughness: 0.28, metalness: 0.15 }));
  const badgeGeom = track(new THREE.PlaneGeometry(1.1, 0.27));
  for (const side of [-1, 1]) {
    const badge = new THREE.Mesh(badgeGeom, badgeMat);
    badge.position.set(side * 0.985, 1.27, 0.84);
    badge.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(badge);
  }

  // =========================================================================
  // 3. COCKPIT INTERIOR + WRAPAROUND PANORAMIC TINTED BUBBLE CANOPY
  // =========================================================================
  // Cabin floor & center console
  const floor = new THREE.Mesh(track(new THREE.BoxGeometry(1.42, 0.12, 1.55)), interiorMat);
  floor.position.set(0, 0.82, -1.28);
  group.add(floor);

  const dash = new THREE.Mesh(track(new THREE.BoxGeometry(1.36, 0.38, 0.56)), interiorMat);
  dash.position.set(0, 1.18, -1.82);
  dash.rotation.x = 0.2;
  group.add(dash);

  // Dual glowing glass cockpit MFD displays
  for (const mx of [-0.34, 0.34]) {
    const mfd = new THREE.Mesh(track(new THREE.PlaneGeometry(0.28, 0.18)), avionicsGlowMat);
    mfd.position.set(mx, 1.24, -1.53);
    mfd.rotation.x = -0.22;
    group.add(mfd);

    // Pilot sculpted seats
    const seatBack = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 0.64, 0.12)), seatTrimMat);
    seatBack.position.set(mx, 1.32, -1.04);
    seatBack.rotation.x = -0.14;
    group.add(seatBack);

    const headrest = new THREE.Mesh(track(new THREE.BoxGeometry(0.22, 0.18, 0.1)), seatTrimMat);
    headrest.position.set(mx, 1.72, -1.0);
    group.add(headrest);

    const stick = new THREE.Mesh(track(new THREE.CylinderGeometry(0.02, 0.022, 0.42, 6)), darkMetalMat);
    stick.position.set(mx, 1.05, -1.44);
    stick.rotation.x = 0.28;
    group.add(stick);
  }

  // Smooth sculpted wraparound bubble windshield canopy (renders over interior!)
  const canopyGeom = track(
    new THREE.SphereGeometry(0.95, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.56),
  );
  canopyGeom.scale(0.95, 0.94, 1.56);
  canopyGeom.rotateX(Math.PI / 2 - 0.18);
  const canopyMesh = new THREE.Mesh(canopyGeom, canopyGlassMat);
  canopyMesh.position.set(0, 1.32, -1.24);
  canopyMesh.renderOrder = 4;
  group.add(canopyMesh);

  // Sleek painted center windshield divider & A-pillar frames
  const centerBow = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.02, -2.52),
    new THREE.Vector3(0, 1.62, -2.02),
    new THREE.Vector3(0, 2.08, -1.32),
    new THREE.Vector3(0, 2.22, -0.78),
  ]);
  const centerFrame = new THREE.Mesh(
    track(new THREE.TubeGeometry(centerBow, 18, 0.036, 8, false)),
    darkMetalMat,
  );
  group.add(centerFrame);

  for (const side of [-1, 1]) {
    const aPillar = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.72, 1.02, -2.08),
      new THREE.Vector3(side * 0.88, 1.58, -1.56),
      new THREE.Vector3(side * 0.8, 2.08, -0.96),
      new THREE.Vector3(side * 0.68, 2.22, -0.68),
    ]);
    const frame = new THREE.Mesh(
      track(new THREE.TubeGeometry(aPillar, 18, 0.042, 8, false)),
      fuselageWhiteMat,
    );
    group.add(frame);

    // Side cabin panoramic windows (two sculpted rounded windows per side)
    const fwdWinGeom = track(
      new THREE.ShapeGeometry(buildRoundedWindowShape(0.76, 0.56, 0.14), 10),
    );
    const fwdWin = new THREE.Mesh(fwdWinGeom, sideGlassMat);
    fwdWin.position.set(side * 0.962, 1.62, -0.25);
    fwdWin.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(fwdWin);

    const aftWinGeom = track(
      new THREE.ShapeGeometry(buildRoundedWindowShape(0.68, 0.52, 0.12), 10),
    );
    const aftWin = new THREE.Mesh(aftWinGeom, sideGlassMat);
    aftWin.position.set(side * 0.96, 1.62, 0.66);
    aftWin.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(aftWin);

    // Lower chin observation window on nose side
    const chinWinGeom = track(
      new THREE.ShapeGeometry(buildRoundedWindowShape(0.38, 0.22, 0.08), 8),
    );
    const chinWin = new THREE.Mesh(chinWinGeom, sideGlassMat);
    chinWin.position.set(side * 0.68, 0.98, -1.78);
    chinWin.rotation.y = side > 0 ? Math.PI / 2 - 0.28 : -Math.PI / 2 + 0.28;
    group.add(chinWin);

    // Subtle door handle bar
    const handle = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.03, 0.04, 0.22)),
      chromeMat,
    );
    handle.position.set(side * 0.985, 1.24, 0.05);
    group.add(handle);
  }

  // Lower nose EO/FLIR gimbal sensor turret + twin LED landing lights
  const gimbalMount = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.14, 0.16, 0.12, 12)),
    darkMetalMat,
  );
  gimbalMount.position.set(0, 0.56, -2.04);
  group.add(gimbalMount);

  const gimbalBall = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.17, 14, 12)),
    darkMetalMat,
  );
  gimbalBall.position.set(0, 0.44, -2.06);
  group.add(gimbalBall);

  const lens = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 12)).rotateX(Math.PI / 2),
    sideGlassMat,
  );
  lens.position.set(0, 0.43, -2.22);
  group.add(lens);

  for (const lx of [-0.34, 0.34]) {
    const housing = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.11, 0.12, 0.12, 12)).rotateX(Math.PI / 2),
      darkMetalMat,
    );
    housing.position.set(lx, 0.62, -2.18);
    group.add(housing);
    const bulb = new THREE.Mesh(
      track(new THREE.CircleGeometry(0.085, 12)),
      searchlightMat,
    );
    bulb.position.set(lx, 0.62, -2.245);
    bulb.rotation.y = Math.PI;
    group.add(bulb);
  }

  // Top & belly wire-strike protection blades + VHF whip antennas
  const wsTop = new THREE.Mesh(track(new THREE.BoxGeometry(0.025, 0.28, 0.18)), darkMetalMat);
  wsTop.position.set(0, 2.38, -0.78);
  wsTop.rotation.x = 0.55;
  group.add(wsTop);

  const wsBot = new THREE.Mesh(track(new THREE.BoxGeometry(0.025, 0.22, 0.16)), darkMetalMat);
  wsBot.position.set(0, 0.48, -1.35);
  wsBot.rotation.x = -0.55;
  group.add(wsBot);

  // =========================================================================
  // 4. SCULPTED TWIN-TURBINE ENGINE COWLING, INTAKES & EXHAUSTS
  // =========================================================================
  const cowlShape = new THREE.Shape();
  cowlShape.moveTo(-1.05, 2.15);
  cowlShape.bezierCurveTo(-0.92, 2.58, -0.45, 2.74, 0.15, 2.72);
  cowlShape.bezierCurveTo(0.88, 2.7, 1.38, 2.46, 1.72, 2.1);
  cowlShape.lineTo(1.62, 1.98);
  cowlShape.lineTo(-1.05, 2.15);

  const cowlGeom = track(
    new THREE.ExtrudeGeometry(cowlShape, {
      depth: 0.92,
      bevelEnabled: true,
      bevelThickness: 0.22,
      bevelSize: 0.12,
      bevelSegments: 5,
      curveSegments: 20,
    }),
  );
  cowlGeom.translate(0, 0, -0.46);
  cowlGeom.rotateY(-Math.PI / 2);
  cowlGeom.computeVertexNormals();
  const cowlMesh = new THREE.Mesh(cowlGeom, liveryBlueMat);
  cowlMesh.castShadow = true;
  group.add(cowlMesh);

  // Twin side air intakes + metallic turbine exhaust nozzles
  for (const side of [-1, 1]) {
    // Intake fairing lip
    const intakeRim = new THREE.Mesh(
      track(new THREE.TorusGeometry(0.18, 0.045, 10, 18)),
      fuselageWhiteMat,
    );
    intakeRim.position.set(side * 0.42, 2.44, -0.78);
    intakeRim.scale.set(1.0, 0.72, 1.0);
    group.add(intakeRim);

    const intakeHole = new THREE.Mesh(
      track(new THREE.CircleGeometry(0.16, 14)),
      intakeBlackMat,
    );
    intakeHole.position.set(side * 0.42, 2.44, -0.795);
    intakeHole.rotation.y = Math.PI;
    intakeHole.scale.set(1.0, 0.7, 1.0);
    group.add(intakeHole);

    // Swept metallic exhaust pipe exiting rear of engine pod
    const exh = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.12, 0.15, 0.64, 14)).rotateX(Math.PI / 2),
      exhaustMat,
    );
    exh.position.set(side * 0.36, 2.38, 1.48);
    exh.rotation.y = side * 0.18;
    exh.rotation.x = -0.06;
    group.add(exh);

    const exhInner = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.095, 0.095, 0.08, 12)).rotateX(Math.PI / 2),
      intakeBlackMat,
    );
    exhInner.position.set(side * 0.41, 2.36, 1.78);
    exhInner.rotation.y = side * 0.18;
    group.add(exhInner);
  }

  // =========================================================================
  // 5. TAPERED TAIL BOOM + AIRFOIL STABILIZERS + SHROUDED FENESTRON TAIL
  // =========================================================================
  const boomGeom = track(new THREE.CylinderGeometry(0.21, 0.42, 3.05, 18));
  boomGeom.rotateX(Math.PI / 2 - 0.04);
  const boomMesh = new THREE.Mesh(boomGeom, fuselageWhiteMat);
  boomMesh.position.set(0, 1.66, 3.45);
  boomMesh.castShadow = true;
  group.add(boomMesh);

  // Blue dorsal spine fairing along tail boom
  const spineGeom = track(new THREE.CylinderGeometry(0.08, 0.18, 2.85, 12));
  spineGeom.rotateX(Math.PI / 2 - 0.04);
  const spineMesh = new THREE.Mesh(spineGeom, liveryBlueMat);
  spineMesh.position.set(0, 1.92, 3.35);
  group.add(spineMesh);

  // Subtle top whip antenna on tail boom
  const antenna = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.012, 0.022, 0.72, 6)),
    darkMetalMat,
  );
  antenna.position.set(0, 2.28, 3.15);
  antenna.rotation.x = -0.45;
  group.add(antenna);

  // Swept Horizontal Stabilizer Wing + Twin Angled Endplate Winglets
  const makeStabHalf = (side: -1 | 1) => {
    const s = new THREE.Shape();
    s.moveTo(0, 0.34);
    s.lineTo(side * 1.16, 0.16);
    s.lineTo(side * 1.16, -0.18);
    s.lineTo(0, -0.26);
    s.closePath();
    if (side < 0) {
      // Ensure outward counter-clockwise winding on mirrored port wing
      const sPort = new THREE.Shape();
      sPort.moveTo(0, -0.26);
      sPort.lineTo(-1.16, -0.18);
      sPort.lineTo(-1.16, 0.16);
      sPort.lineTo(0, 0.34);
      sPort.closePath();
      return sPort;
    }
    return s;
  };

  for (const side of [-1, 1] as const) {
    const wingGeom = track(
      new THREE.ExtrudeGeometry(makeStabHalf(side), {
        depth: 0.065,
        bevelEnabled: true,
        bevelThickness: 0.018,
        bevelSize: 0.018,
        bevelSegments: 2,
      }),
    );
    wingGeom.rotateX(Math.PI / 2);
    wingGeom.computeVertexNormals();
    const wing = new THREE.Mesh(wingGeom, liveryBlueMat);
    wing.position.set(0, 1.69, 3.88);
    wing.castShadow = true;
    group.add(wing);

    // Angled aerodynamic winglet endplates
    const winglet = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.048, 0.54, 0.38)),
      accentRedMat,
    );
    winglet.position.set(side * 1.18, 1.74, 3.89);
    winglet.rotation.z = side * -0.18;
    winglet.rotation.x = -0.15;
    group.add(winglet);

    // Port red / Starboard green navigation lights on stabilizer tips
    const navLight = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.058, 8, 8)),
      side < 0 ? beaconMat : navGreenMat,
    );
    navLight.position.set(side * 1.24, 1.78, 3.74);
    group.add(navLight);
  }

  // Swept Vertical Tail Fin with REAL circular Fenestron ducted tail rotor cutout!
  // Shape coords: x -> Z offset from fin origin, y -> Y height offset
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.56, -0.52); // lower ventral leading edge
  finShape.lineTo(0.28, -0.58); // lower ventral bumper rear
  finShape.lineTo(0.68, 0.08); // aft shroud bulge
  finShape.lineTo(0.84, 1.38); // swept upper fin trailing edge
  finShape.lineTo(0.32, 1.46); // fin cap top
  finShape.lineTo(-0.22, 0.56); // swept leading edge
  finShape.lineTo(-0.74, -0.02); // blends smoothly into boom
  finShape.closePath();

  const ductHole = new THREE.Path();
  ductHole.absarc(0.06, 0.14, 0.44, 0, Math.PI * 2, true);
  finShape.holes.push(ductHole);

  const finGeom = track(
    new THREE.ExtrudeGeometry(finShape, {
      depth: 0.24,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.04,
      bevelSegments: 4,
      curveSegments: 24,
    }),
  );
  finGeom.translate(0, 0, -0.12);
  finGeom.rotateY(-Math.PI / 2); // +X -> +Z, center stays at (0, 0.14, 0.06)
  finGeom.computeVertexNormals();

  const finOriginZ = 4.92;
  const finOriginY = 1.66;
  const finMesh = new THREE.Mesh(finGeom, liveryBlueMat);
  finMesh.position.set(0, finOriginY, finOriginZ);
  finMesh.castShadow = true;
  group.add(finMesh);

  // Brushed metal inner Fenestron duct liner ring
  const ductRing = new THREE.Mesh(
    track(new THREE.TorusGeometry(0.455, 0.036, 12, 28)).rotateY(Math.PI / 2),
    chromeMat,
  );
  ductRing.position.set(0, finOriginY + 0.14, finOriginZ + 0.06);
  group.add(ductRing);

  // Red stripe accent on upper tail fin cap
  const finCap = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 0.11, 0.58)), accentRedMat);
  finCap.position.set(0, finOriginY + 1.44, finOriginZ + 0.58);
  finCap.rotation.x = -0.14;
  group.add(finCap);

  // Top anti-collision red beacon + rear white strobe
  const topBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.088, 12, 10)), beaconMat);
  topBeacon.position.set(0, finOriginY + 1.56, finOriginZ + 0.62);
  group.add(topBeacon);

  const rearStrobe = new THREE.Mesh(track(new THREE.SphereGeometry(0.06, 10, 8)), strobeWhiteMat);
  rearStrobe.position.set(0, finOriginY + 0.85, finOriginZ + 0.82);
  group.add(rearStrobe);

  // Spinning 8-blade Shrouded Fenestron Tail Rotor inside the duct!
  const tailRotorGroup = new THREE.Group();
  tailRotorGroup.position.set(0, finOriginY + 0.14, finOriginZ + 0.06);
  group.add(tailRotorGroup);

  const fenHub = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.11, 0.11, 0.24, 12)).rotateZ(Math.PI / 2),
    darkMetalMat,
  );
  tailRotorGroup.add(fenHub);

  const fenBladeGeom = track(new THREE.BoxGeometry(0.055, 0.34, 0.068));
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI * 2) / 8;
    const holder = new THREE.Group();
    holder.rotation.x = ang;
    const blade = new THREE.Mesh(fenBladeGeom, carbonBladeMat);
    blade.position.y = 0.23;
    blade.rotation.y = 0.32;
    holder.add(blade);
    tailRotorGroup.add(holder);
  }

  // Translucent spinning Fenestron blur disc inside shroud
  const fenBlurTex = track(createFenestronBlurTexture());
  const fenBlurMat = track(
    new THREE.MeshBasicMaterial({
      map: fenBlurTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const fenBlur = new THREE.Mesh(track(new THREE.CircleGeometry(0.43, 24)), fenBlurMat);
  fenBlur.rotation.y = Math.PI / 2;
  tailRotorGroup.add(fenBlur);

  // Small tail skid bumper under lower fin
  const tailBumper = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.022, 0.022, 0.36, 8)).rotateX(Math.PI / 2.6),
    chromeMat,
  );
  tailBumper.position.set(0, 1.05, 4.92);
  group.add(tailBumper);

  // =========================================================================
  // 6. ARTICULATED MAIN ROTOR MAST, SWASHPLATE & 4-BLADE SWEPT ROTOR
  // =========================================================================
  const mastBase = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.28, 0.38, 0.22, 16)),
    darkMetalMat,
  );
  mastBase.position.set(0, 2.74, -0.05);
  group.add(mastBase);

  const mast = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.11, 0.14, 0.56, 14)),
    chromeMat,
  );
  mast.position.set(0, 3.02, -0.05);
  group.add(mast);

  const swashplate = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.27, 0.27, 0.065, 16)),
    darkMetalMat,
  );
  swashplate.position.set(0, 2.94, -0.05);
  group.add(swashplate);

  // Control pitch rods linking swashplate up to rotor hub
  const linkGeom = track(new THREE.CylinderGeometry(0.015, 0.015, 0.32, 6));
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const link = new THREE.Mesh(linkGeom, chromeMat);
    link.position.set(Math.cos(a) * 0.21, 3.08, -0.05 + Math.sin(a) * 0.21);
    group.add(link);
  }

  // Main 4-blade overhead rotor assembly
  const mainRotorGroup = new THREE.Group();
  mainRotorGroup.position.set(0, 3.24, -0.05);
  group.add(mainRotorGroup);

  const hubDome = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.28, 16, 12)),
    darkMetalMat,
  );
  hubDome.scale.set(1.0, 0.55, 1.0);
  mainRotorGroup.add(hubDome);

  const hubCap = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.11, 0.14, 0.16, 12)),
    chromeMat,
  );
  hubCap.position.y = 0.12;
  mainRotorGroup.add(hubCap);

  // Tapered composite airfoil blades with swept-back modern tips & safety stripes
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0.22, -0.09);
  bladeShape.lineTo(3.85, -0.08);
  bladeShape.lineTo(4.32, -0.15); // swept tip
  bladeShape.lineTo(4.42, 0.06);
  bladeShape.lineTo(3.85, 0.11);
  bladeShape.lineTo(0.22, 0.11);
  bladeShape.closePath();

  const bladeAirfoilGeom = track(
    new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.01,
      bevelSegments: 2,
    }),
  );
  bladeAirfoilGeom.rotateX(Math.PI / 2);

  const cuffGeom = track(new THREE.CylinderGeometry(0.065, 0.075, 0.52, 8)).rotateZ(Math.PI / 2);
  const bandGeom = track(new THREE.BoxGeometry(0.24, 0.052, 0.21));
  const tipGeom = track(new THREE.BoxGeometry(0.42, 0.048, 0.22));

  for (let b = 0; b < 4; b++) {
    const arm = new THREE.Group();
    arm.rotation.y = (b * Math.PI) / 2;

    const cuff = new THREE.Mesh(cuffGeom, darkMetalMat);
    cuff.position.set(0.32, 0, 0);
    arm.add(cuff);

    const blade = new THREE.Mesh(bladeAirfoilGeom, carbonBladeMat);
    blade.position.set(0, 0.018, 0);
    blade.castShadow = true;
    arm.add(blade);

    // Subtle white & high-vis yellow painted safety tip markings
    const whiteBand = new THREE.Mesh(bandGeom, bladeBandMat);
    whiteBand.position.set(3.72, 0, 0.015);
    arm.add(whiteBand);

    const tip = new THREE.Mesh(tipGeom, bladeTipMat);
    tip.position.set(4.12, 0, -0.025);
    tip.rotation.y = 0.14;
    arm.add(tip);

    mainRotorGroup.add(arm);
  }

  // Soft translucent spinning motion-blur disc overlay
  const blurTex = track(createRotorBlurTexture());
  const blurMat = track(
    new THREE.MeshBasicMaterial({
      map: blurTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const blurDisc = new THREE.Mesh(track(new THREE.CircleGeometry(4.48, 40)), blurMat);
  blurDisc.rotation.x = -Math.PI / 2;
  blurDisc.position.y = -0.01;
  mainRotorGroup.add(blurDisc);

  return {
    group,
    rollingMeshes: [],
    frontSteerPivots: [],
    rotorMeshes: [mainRotorGroup],
    tailRotorMeshes: [tailRotorGroup],
    wheelRadius: HELICOPTER_SPEC.wheelRadius,
    taillightMat: beaconMat,
    dispose: disposeAll,
  };
}
