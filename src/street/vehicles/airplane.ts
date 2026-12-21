import * as THREE from 'three';
import {
  createResourceTracker,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const AIRPLANE_SPEC: VehicleSpec = {
  id: 'airplane',
  category: 'air',
  name: 'AeroJet A320neo',
  shortName: 'Plane',
  tagline: 'Twin-jet fixed-wing airliner with retractable gear & banked cruise',
  badgeColor: '#0284c7',
  maxForwardSpeed: 256.0, // ~922 km/h realistic commercial jet cruise!
  maxReverseSpeed: 8.5,
  accelRate: 44.0,
  reverseRate: 8.0,
  brakeDecel: 34.0,
  coastDrag: 0.22,
  maxSteerAngle: 0.56,
  turnRateScale: 1.05,
  wheelRadius: 0.32,
  halfWidth: 6.8,
  halfLength: 6.8,
  cameraDist: 31,
  cameraHeight: 8.6,
  hornKind: 'heli',
  engineBaseHz: 172,
};

/**
 * Crisp high-resolution procedural fuselage livery band with aligned oval cabin windows,
 * passenger boarding doors, emergency exit frames, and sleek sweeping airline stripes.
 */
function createFuselageSideTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Gloss pearl white fuselage base
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, w, h);

  // Subtle lower metallic belly transition
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(0, 178, w, 78);

  // Sweeping cobalt + sky + crimson cheatline along cabin belly
  ctx.fillStyle = '#0c3b75';
  ctx.beginPath();
  ctx.moveTo(0, 170);
  ctx.lineTo(w * 0.72, 166);
  ctx.bezierCurveTo(w * 0.86, 164, w * 0.94, 148, w, 128);
  ctx.lineTo(w, 256);
  ctx.lineTo(0, 256);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#0ea5e9';
  ctx.beginPath();
  ctx.moveTo(0, 158);
  ctx.lineTo(w * 0.73, 154);
  ctx.bezierCurveTo(w * 0.87, 152, w * 0.95, 134, w, 114);
  ctx.lineTo(w, 128);
  ctx.bezierCurveTo(w * 0.94, 148, w * 0.86, 164, w * 0.72, 166);
  ctx.lineTo(0, 170);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.moveTo(0, 152);
  ctx.lineTo(w * 0.73, 148);
  ctx.bezierCurveTo(w * 0.87, 146, w * 0.95, 127, w, 108);
  ctx.lineTo(w, 114);
  ctx.bezierCurveTo(w * 0.95, 134, w * 0.87, 152, w * 0.73, 154);
  ctx.lineTo(0, 158);
  ctx.closePath();
  ctx.fill();

  // Subtle fuselage panel seam lines
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 2;
  for (let x = 140; x < w; x += 170) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 166);
    ctx.stroke();
  }

  // Forward & rear boarding doors
  const drawDoor = (dx: number) => {
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(dx, 78, 42, 74, 9);
    ctx.stroke();
    ctx.fillStyle = '#0f294a';
    ctx.beginPath();
    ctx.roundRect(dx + 14, 94, 14, 22, 5);
    ctx.fill();
  };
  drawDoor(168);
  drawDoor(808);

  // Clean aligned row of passenger oval cabin windows
  for (let i = 0; i < 20; i++) {
    const wx = 242 + i * 27;
    if (wx > 785) break;
    // Slight wing emergency exit highlight frame
    if (i === 9 || i === 10) {
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(wx - 9, 86, 18, 46, 5);
      ctx.stroke();
    }
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.roundRect(wx - 7, 94, 14, 22, 6);
    ctx.fill();
    ctx.fillStyle = '#0f2544';
    ctx.beginPath();
    ctx.roundRect(wx - 5.5, 96, 11, 18, 5);
    ctx.fill();
    // Subtle top sky reflection inside window
    ctx.fillStyle = 'rgba(125, 211, 252, 0.35)';
    ctx.beginPath();
    ctx.roundRect(wx - 4, 98, 8, 5.5, 2.5);
    ctx.fill();
  }

  // Crisp SKYJET lettering above forward windows
  ctx.fillStyle = '#0c3b75';
  ctx.font = '800 32px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText('SKYJET', 238, 72);
  ctx.fillStyle = '#0284c7';
  ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('NEO', 368, 70);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Tail vertical stabilizer texture with crisp curved airline sweep
 */
function createTailFinTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c3b75';
  ctx.fillRect(0, 0, w, h);

  // Diagonal luminous sky sweep
  ctx.fillStyle = '#0ea5e9';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.72);
  ctx.quadraticCurveTo(w * 0.45, h * 0.56, w, h * 0.2);
  ctx.lineTo(w, h * 0.42);
  ctx.quadraticCurveTo(w * 0.52, h * 0.76, 0, h * 0.92);
  ctx.closePath();
  ctx.fill();

  // Warm orange accent ribbon
  ctx.fillStyle = '#f97316';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.9);
  ctx.quadraticCurveTo(w * 0.5, h * 0.74, w, h * 0.42);
  ctx.lineTo(w, h * 0.52);
  ctx.quadraticCurveTo(w * 0.55, h * 0.84, 0, h);
  ctx.closePath();
  ctx.fill();

  // Stylized white soaring arc emblem
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(w * 0.24, h * 0.48);
  ctx.quadraticCurveTo(w * 0.58, h * 0.34, w * 0.84, h * 0.14);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAirplaneRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleAirplane';
  const { track, disposeAll } = createResourceTracker();

  const whiteBodyMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.18,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    }),
  );
  const navyMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0c3b75,
      roughness: 0.22,
      metalness: 0.34,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
    }),
  );
  const orangeMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf97316,
      roughness: 0.24,
      metalness: 0.2,
      clearcoat: 0.85,
    }),
  );
  const sideLiveryTex = track(createFuselageSideTexture());
  const sideLiveryMat = track(
    new THREE.MeshPhysicalMaterial({
      map: sideLiveryTex,
      roughness: 0.2,
      metalness: 0.16,
      clearcoat: 0.95,
      clearcoatRoughness: 0.07,
    }),
  );
  const tailTex = track(createTailFinTexture());
  const tailFinMat = track(
    new THREE.MeshPhysicalMaterial({
      map: tailTex,
      roughness: 0.22,
      metalness: 0.28,
      clearcoat: 0.9,
    }),
  );
  const wingMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xeff3f8,
      roughness: 0.28,
      metalness: 0.26,
      clearcoat: 0.65,
    }),
  );
  const flapGrayMat = track(
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.42, metalness: 0.48 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.14, metalness: 0.94 }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.38, metalness: 0.84 }),
  );
  const exhaustTiMat = track(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.3, metalness: 0.88 }),
  );
  const cockpitGlassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x050912,
      roughness: 0.03,
      metalness: 0.94,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.5,
    }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.92 }));
  const navRedMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.0 }),
  );
  const navGreenMat = track(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 2.0 }),
  );
  const beaconMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 1.7 }),
  );
  const landingLightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfef9c3, emissive: 0xfffbeb, emissiveIntensity: 2.2 }),
  );
  const strobeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 1.9 }),
  );
  const jetGlowMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // 1. Sleek sculpted LatheGeometry fuselage along -Z (nose) to +Z (tail APU cone)
  const fuseProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -7.25), // sharp radome tip
    new THREE.Vector2(0.24, -7.02),
    new THREE.Vector2(0.48, -6.58),
    new THREE.Vector2(0.72, -5.98),
    new THREE.Vector2(0.92, -5.22), // cockpit windshield shoulder
    new THREE.Vector2(1.03, -4.35),
    new THREE.Vector2(1.06, -3.25),
    new THREE.Vector2(1.06, 2.85), // long cylindrical cabin
    new THREE.Vector2(1.01, 3.85),
    new THREE.Vector2(0.86, 4.92),
    new THREE.Vector2(0.62, 5.95), // smooth upward tail taper
    new THREE.Vector2(0.32, 6.82),
    new THREE.Vector2(0.14, 7.12), // APU exhaust ring
    new THREE.Vector2(0.01, 7.15),
  ];
  const fuseGeom = track(new THREE.LatheGeometry(fuseProfile, 36));
  fuseGeom.rotateX(Math.PI / 2);
  const fuseMesh = new THREE.Mesh(fuseGeom, whiteBodyMat);
  fuseMesh.position.set(0, 1.96, 0);
  fuseMesh.scale.set(0.96, 1.07, 1.0);
  fuseMesh.castShadow = true;
  fuseMesh.receiveShadow = true;
  group.add(fuseMesh);

  // Curved fuselage livery shells wrapping nose-to-tail along both cabin flanks
  // (guarantees upright windows, doors, stripes & SKYJET NEO lettering on both left & right sides!)
  const makeCurvedCabinFlank = (side: -1 | 1) => {
    const zMin = -3.35;
    const zMax = 3.35;
    const zSegs = 20;
    const pMin = -0.68; // lower belly edge
    const pMax = 0.78;  // upper shoulder edge
    const pSegs = 12;
    const rx = 1.032;   // slightly outside fuselage rx = 1.06 * 0.96 = 1.018
    const ry = 1.148;   // slightly outside fuselage ry = 1.06 * 1.07 = 1.134
    const yc = 1.96;

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let iz = 0; iz <= zSegs; iz++) {
      const tz = iz / zSegs;
      const z = zMin + (zMax - zMin) * tz;
      // Follow slight fuselage aft taper smoothly past z = 2.85
      const taper = z > 2.85 ? 1 - ((z - 2.85) / 0.5) * 0.032 : 1;
      for (let ip = 0; ip <= pSegs; ip++) {
        const tp = ip / pSegs;
        const phi = pMin + (pMax - pMin) * tp;
        const x = side * rx * taper * Math.cos(phi);
        const y = yc + ry * taper * Math.sin(phi);
        positions.push(x, y, z);
        // Flip U on left (-1) vs right (+1) so text reads naturally forward-to-back on both flanks
        const u = side > 0 ? 1 - tz : tz;
        uvs.push(u, tp);
      }
    }

    const row = pSegs + 1;
    for (let iz = 0; iz < zSegs; iz++) {
      for (let ip = 0; ip < pSegs; ip++) {
        const a = iz * row + ip;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        if (side > 0) {
          indices.push(a, b, c, b, d, c);
        } else {
          indices.push(a, c, b, b, c, d);
        }
      }
    }

    const geom = track(new THREE.BufferGeometry());
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  };

  for (const side of [-1, 1] as const) {
    const flank = new THREE.Mesh(makeCurvedCabinFlank(side), sideLiveryMat);
    flank.castShadow = false;
    flank.receiveShadow = true;
    group.add(flank);
  }

  // Dark satin radome nose tip cap (classic Airbus/Boeing look)
  const radomeCap = new THREE.Mesh(
    track(new THREE.ConeGeometry(0.28, 0.45, 20)).rotateX(-Math.PI / 2),
    navyMat,
  );
  radomeCap.position.set(0, 1.92, -7.08);
  group.add(radomeCap);

  // Smooth aerodynamic wing-to-body belly fairing
  const fairingGeom = track(new THREE.CapsuleGeometry(0.92, 4.15, 10, 20)).rotateX(Math.PI / 2);
  const bellyFairing = new THREE.Mesh(fairingGeom, navyMat);
  bellyFairing.scale.set(1.08, 0.48, 1.0);
  bellyFairing.position.set(0, 1.24, -0.05);
  bellyFairing.castShadow = true;
  group.add(bellyFairing);

  // APU dark exhaust nozzle at very tail
  const apuNozzle = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.11, 0.14, 0.36, 12)).rotateX(Math.PI / 2),
    exhaustTiMat,
  );
  apuNozzle.position.set(0, 2.02, 7.06);
  group.add(apuNozzle);

  // 2. Sculpted 6-pane flush dark-tinted cockpit windshield seated cleanly along nose brow
  const cockpitPanes = [
    { x: -0.20, y: 2.48, z: -5.54, ry: 0.24, rx: -0.58, w: 0.36, h: 0.28 },
    { x: 0.20, y: 2.48, z: -5.54, ry: -0.24, rx: -0.58, w: 0.36, h: 0.28 },
    { x: -0.54, y: 2.45, z: -5.26, ry: 0.78, rx: -0.36, w: 0.35, h: 0.26 },
    { x: 0.54, y: 2.45, z: -5.26, ry: -0.78, rx: -0.36, w: 0.35, h: 0.26 },
    { x: -0.79, y: 2.41, z: -4.90, ry: 1.24, rx: -0.16, w: 0.34, h: 0.24 },
    { x: 0.79, y: 2.41, z: -4.90, ry: -1.24, rx: -0.16, w: 0.34, h: 0.24 },
  ];
  const paneGeom = track(new THREE.BoxGeometry(1, 1, 0.055));

  for (const p of cockpitPanes) {
    const pane = new THREE.Mesh(paneGeom, cockpitGlassMat);
    pane.scale.set(p.w, p.h, 1);
    pane.position.set(p.x, p.y, p.z);
    pane.rotation.order = 'YXZ';
    pane.rotation.y = p.ry;
    pane.rotation.x = p.rx;
    group.add(pane);
  }
  const centerMullion = new THREE.Mesh(track(new THREE.BoxGeometry(0.036, 0.29, 0.07)), whiteBodyMat);
  centerMullion.position.set(0, 2.48, -5.59);
  centerMullion.rotation.x = -0.58;
  group.add(centerMullion);

  // Dorsal VHF/SATCOM antennas
  const satcom = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.26, 14, 10)).scale(0.85, 0.45, 2.1),
    whiteBodyMat,
  );
  satcom.position.set(0, 3.07, -1.05);
  group.add(satcom);
  for (const az of [-2.8, 2.15]) {
    const blade = new THREE.Mesh(track(new THREE.BoxGeometry(0.03, 0.22, 0.28)), chromeMat);
    blade.position.set(0, 3.12, az);
    blade.rotation.x = -0.35;
    group.add(blade);
  }

  // 3. Swept-back dihedral main wings + sharklet winglets + flap track fairings + lights
  const makeAirfoilWing = (side: -1 | 1) => {
    const s = new THREE.Shape();
    s.moveTo(0, -1.95); // root leading edge
    s.lineTo(side * 6.95, 1.02); // swept tip leading edge
    s.lineTo(side * 6.95, 1.72); // swept tip trailing edge
    s.lineTo(side * 2.15, 1.38); // yehudi kink
    s.lineTo(0, 1.55); // root trailing edge
    s.closePath();
    const g = track(
      new THREE.ExtrudeGeometry(s, {
        depth: 0.16,
        bevelEnabled: true,
        bevelThickness: 0.055,
        bevelSize: 0.045,
        bevelSegments: 3,
      }),
    );
    g.rotateX(Math.PI / 2);
    g.computeVertexNormals();
    return g;
  };

  const makeSharklet = (side: -1 | 1) => {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(0.88, 0);
    s.bezierCurveTo(1.25, 0.55, 1.48, 1.15, 1.52, 1.56);
    s.lineTo(1.12, 1.54);
    s.bezierCurveTo(0.88, 0.92, 0.45, 0.35, 0, 0.04);
    s.closePath();
    const g = track(
      new THREE.ExtrudeGeometry(s, {
        depth: 0.07,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.02,
        bevelSegments: 2,
      }),
    );
    g.translate(-0.42, 0, -0.035);
    g.rotateY(side > 0 ? Math.PI / 2 : -Math.PI / 2);
    g.computeVertexNormals();
    return g;
  };

  const canoeGeom = track(new THREE.CapsuleGeometry(0.11, 0.85, 6, 10)).rotateX(Math.PI / 2);
  const fanMeshes: THREE.Object3D[] = [];
  const jetGlowMeshes: THREE.Mesh[] = [];

  for (const side of [-1, 1] as const) {
    const wing = new THREE.Mesh(makeAirfoilWing(side), wingMat);
    wing.position.set(side * 0.62, 1.42, 0.15);
    wing.rotation.z = side * 0.075; // authentic upward dihedral!
    wing.castShadow = true;
    wing.receiveShadow = true;
    group.add(wing);

    // Trailing-edge gray flap strip
    const flap = new THREE.Mesh(track(new THREE.BoxGeometry(3.4, 0.06, 0.34)), flapGrayMat);
    flap.position.set(side * 3.1, 1.49, 1.56);
    flap.rotation.y = side * -0.14;
    flap.rotation.z = side * 0.075;
    group.add(flap);

    // 3 teardrop flap track fairing canoes under each wing
    for (const [fx, fz, sc] of [
      [1.85, 1.48, 1.05],
      [3.35, 1.62, 0.9],
      [4.75, 1.72, 0.72],
    ]) {
      const canoe = new THREE.Mesh(canoeGeom, flapGrayMat);
      canoe.position.set(side * fx, 1.24 + (fx - 0.6) * 0.075, fz);
      canoe.scale.setScalar(sc);
      group.add(canoe);
    }

    // Swept Airbus-style blended sharklet wingtip
    const sharklet = new THREE.Mesh(makeSharklet(side), navyMat);
    sharklet.position.set(side * 7.52, 1.92, 1.48);
    sharklet.rotation.z = side * -0.18;
    sharklet.castShadow = true;
    group.add(sharklet);

    const sharkTip = new THREE.Mesh(track(new THREE.BoxGeometry(0.11, 0.42, 0.42)), orangeMat);
    sharkTip.position.set(side * 7.72, 3.18, 2.02);
    sharkTip.rotation.z = side * -0.18;
    sharkTip.rotation.x = -0.25;
    group.add(sharkTip);

    // Wingtip nav & strobe lights
    const navLight = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.11, 8, 8)),
      side < 0 ? navRedMat : navGreenMat,
    );
    navLight.position.set(side * 7.58, 1.94, 1.2);
    group.add(navLight);

    const wingStrobe = new THREE.Mesh(track(new THREE.SphereGeometry(0.08, 8, 8)), strobeMat);
    wingStrobe.position.set(side * 7.58, 1.96, 1.68);
    group.add(wingStrobe);

    // Bright wing-root landing light
    const landLight = new THREE.Mesh(track(new THREE.SphereGeometry(0.13, 10, 8)), landingLightMat);
    landLight.position.set(side * 1.18, 1.38, -1.62);
    group.add(landLight);

    // 4. Sculpted High-Bypass Turbofan Engine Nacelle + Spinning Fan Blades + Exhaust Glow
    const engX = side * 2.75;
    const engY = 0.96;
    const engZ = -0.58;

    const pylonShape = new THREE.Shape();
    pylonShape.moveTo(-0.9, 0.0);
    pylonShape.lineTo(0.85, 0.0);
    pylonShape.lineTo(0.55, 0.68);
    pylonShape.lineTo(-0.42, 0.62);
    pylonShape.closePath();
    const pylonGeom = track(
      new THREE.ExtrudeGeometry(pylonShape, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 2 }),
    );
    pylonGeom.translate(0, 0, -0.1);
    pylonGeom.rotateY(-Math.PI / 2);
    const pylon = new THREE.Mesh(pylonGeom, wingMat);
    pylon.position.set(engX, engY + 0.34, engZ + 0.25);
    group.add(pylon);

    // Sculpted LatheGeometry engine barrel
    const nacPts: THREE.Vector2[] = [
      new THREE.Vector2(0.52, -1.18), // curved intake lip outer
      new THREE.Vector2(0.61, -0.82),
      new THREE.Vector2(0.63, -0.15), // widest fan cowl
      new THREE.Vector2(0.59, 0.55),
      new THREE.Vector2(0.49, 1.05), // rear fan exhaust
      new THREE.Vector2(0.45, 1.06),
    ];
    const nacGeom = track(new THREE.LatheGeometry(nacPts, 24)).rotateX(Math.PI / 2);
    const nacelle = new THREE.Mesh(nacGeom, whiteBodyMat);
    nacelle.position.set(engX, engY, engZ);
    nacelle.castShadow = true;
    group.add(nacelle);

    // Navy engine accent ring
    const nacBand = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.615, 0.63, 0.34, 22, 1, true)).rotateX(Math.PI / 2),
      navyMat,
    );
    nacBand.position.set(engX, engY, engZ - 0.1);
    group.add(nacBand);

    // Brushed chrome intake lip torus
    const lip = new THREE.Mesh(track(new THREE.TorusGeometry(0.52, 0.068, 12, 24)), chromeMat);
    lip.position.set(engX, engY, engZ - 1.15);
    group.add(lip);

    // Dark recessed bypass duct backplate
    const duct = new THREE.Mesh(track(new THREE.CircleGeometry(0.48, 20)), darkMetalMat);
    duct.position.set(engX, engY, engZ - 0.72);
    duct.rotation.y = Math.PI;
    group.add(duct);

    // Spinning turbofan assembly (hub spinner + 12 swept metallic fan blades)
    const fanGrp = new THREE.Group();
    fanGrp.position.set(engX, engY, engZ - 0.92);
    const spinner = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.16, 0.36, 14)).rotateX(-Math.PI / 2),
      darkMetalMat,
    );
    spinner.position.z = -0.14;
    fanGrp.add(spinner);

    const bladeGeom = track(new THREE.BoxGeometry(0.08, 0.34, 0.025));
    for (let b = 0; b < 12; b++) {
      const holder = new THREE.Group();
      holder.rotation.z = (b / 12) * Math.PI * 2;
      const blade = new THREE.Mesh(bladeGeom, chromeMat);
      blade.position.y = 0.25;
      blade.rotation.y = 0.48;
      holder.add(blade);
      fanGrp.add(holder);
    }
    group.add(fanGrp);
    fanMeshes.push(fanGrp);

    // Titanium core exhaust nozzle + plug cone
    const coreNozzle = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.36, 0.44, 0.56, 18)).rotateX(Math.PI / 2),
      exhaustTiMat,
    );
    coreNozzle.position.set(engX, engY, engZ + 1.16);
    group.add(coreNozzle);

    const plug = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.24, 0.68, 14)).rotateX(Math.PI / 2),
      darkMetalMat,
    );
    plug.position.set(engX, engY, engZ + 1.56);
    group.add(plug);

    // Subtle translucent jet exhaust shimmer cone (intensity driven by throttle!)
    const jetCone = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.32, 2.35, 14, 1, true)).rotateX(Math.PI / 2),
      jetGlowMat,
    );
    jetCone.position.set(engX, engY, engZ + 2.45);
    jetCone.visible = false;
    group.add(jetCone);
    jetGlowMeshes.push(jetCone);
  }

  // 5. Sleek swept tail empennage (vertical fin + rudder texture + swept horizontal stabilizers)
  const finShape = new THREE.Shape();
  finShape.moveTo(-1.35, 0);
  finShape.lineTo(1.25, 0);
  finShape.lineTo(2.05, 3.05);
  finShape.lineTo(1.02, 3.12);
  finShape.closePath();
  const finGeom = track(
    new THREE.ExtrudeGeometry(finShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.035,
      bevelSegments: 2,
    }),
  );
  finGeom.translate(0, 0, -0.08);
  // Normalize UVs cleanly onto [0..1] for the crisp tail livery texture
  const fPos = finGeom.attributes.position;
  const fUv = finGeom.attributes.uv;
  for (let i = 0; i < fPos.count; i++) {
    fUv.setXY(i, (fPos.getX(i) + 1.35) / 3.4, fPos.getY(i) / 3.15);
  }
  fUv.needsUpdate = true;
  finGeom.rotateY(-Math.PI / 2);
  finGeom.computeVertexNormals();
  const vFin = new THREE.Mesh(finGeom, tailFinMat);
  vFin.position.set(0, 2.15, 5.25);
  vFin.castShadow = true;
  group.add(vFin);

  // Dorsal tail fillet fairing
  const fillet = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 0.36, 1.35)), navyMat);
  fillet.position.set(0, 2.55, 3.85);
  fillet.rotation.x = 0.28;
  group.add(fillet);

  // Swept horizontal stabilizers (airfoil left & right with subtle dihedral)
  for (const side of [-1, 1] as const) {
    const hs = new THREE.Shape();
    hs.moveTo(0, -0.68);
    hs.lineTo(side * 2.85, 0.45);
    hs.lineTo(side * 2.85, 0.96);
    hs.lineTo(0, 0.65);
    hs.closePath();
    const hg = track(
      new THREE.ExtrudeGeometry(hs, { depth: 0.09, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 2 }),
    );
    hg.rotateX(Math.PI / 2);
    hg.computeVertexNormals();
    const hMesh = new THREE.Mesh(hg, wingMat);
    hMesh.position.set(side * 0.2, 2.18, 5.65);
    hMesh.rotation.z = side * 0.09;
    hMesh.castShadow = true;
    group.add(hMesh);
  }

  // Red anti-collision beacons & tail strobe
  const finBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.1, 8, 8)), beaconMat);
  finBeacon.position.set(0, 5.34, 6.92);
  group.add(finBeacon);
  const bellyBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.09, 8, 8)), beaconMat);
  bellyBeacon.position.set(0, 0.85, 0.35);
  group.add(bellyBeacon);
  const tailStrobe = new THREE.Mesh(track(new THREE.SphereGeometry(0.09, 8, 8)), strobeMat);
  tailStrobe.position.set(0, 2.02, 7.22);
  group.add(tailStrobe);

  // 6. Retractable Tricycle Landing Gear (folds cleanly into fuselage & belly bays!)
  const rollingMeshes: THREE.Group[] = [];
  const frontSteerPivots: THREE.Group[] = [];
  const wheelSmallGeom = track(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 12)).rotateZ(Math.PI / 2);
  const wheelMainGeom = track(new THREE.CylinderGeometry(0.32, 0.32, 0.2, 14)).rotateZ(Math.PI / 2);
  const rimSmallGeom = track(new THREE.CylinderGeometry(0.12, 0.12, 0.175, 10)).rotateZ(Math.PI / 2);
  const rimMainGeom = track(new THREE.CylinderGeometry(0.16, 0.16, 0.215, 10)).rotateZ(Math.PI / 2);

  // Nose gear pivot at belly hinge (folds UP & FORWARD)
  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, 1.15, -4.65);
  const noseStrut = new THREE.Mesh(track(new THREE.CylinderGeometry(0.055, 0.055, 0.94, 8)), chromeMat);
  noseStrut.position.y = -0.47;
  noseGearPivot.add(noseStrut);
  const noseSteer = new THREE.Group();
  noseSteer.position.set(0, -0.91, 0);
  const noseRoll = new THREE.Group();
  for (const wx of [-0.14, 0.14]) {
    const wt = new THREE.Mesh(wheelSmallGeom, tireMat);
    wt.position.x = wx;
    noseRoll.add(wt);
    const wr = new THREE.Mesh(rimSmallGeom, chromeMat);
    wr.position.x = wx;
    noseRoll.add(wr);
  }
  noseSteer.add(noseRoll);
  noseGearPivot.add(noseSteer);
  group.add(noseGearPivot);
  rollingMeshes.push(noseRoll);
  frontSteerPivots.push(noseSteer);

  // Main left & right gear pivots (fold INWARD & UP into wing-belly fairing)
  const makeMainGear = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 1.72, 1.24, 0.55);
    const strut = new THREE.Mesh(track(new THREE.CylinderGeometry(0.075, 0.075, 0.96, 8)), chromeMat);
    strut.position.y = -0.48;
    pivot.add(strut);
    const brace = new THREE.Mesh(track(new THREE.CylinderGeometry(0.032, 0.032, 0.72, 6)), chromeMat);
    brace.position.set(-side * 0.25, -0.25, 0);
    brace.rotation.z = side * 0.72;
    pivot.add(brace);
    const mainRoll = new THREE.Group();
    mainRoll.position.set(0, -0.92, 0);
    for (const wx of [-0.19, 0.19]) {
      const wt = new THREE.Mesh(wheelMainGeom, tireMat);
      wt.position.x = wx;
      mainRoll.add(wt);
      const wr = new THREE.Mesh(rimMainGeom, chromeMat);
      wr.position.x = wx;
      mainRoll.add(wr);
    }
    pivot.add(mainRoll);
    group.add(pivot);
    rollingMeshes.push(mainRoll);
    return pivot;
  };
  const leftGearPivot = makeMainGear(-1);
  const rightGearPivot = makeMainGear(1);

  return {
    group,
    rollingMeshes,
    frontSteerPivots,
    fanMeshes,
    jetGlowMeshes,
    retractableGear: {
      nose: noseGearPivot,
      left: leftGearPivot,
      right: rightGearPivot,
    },
    wheelRadius: AIRPLANE_SPEC.wheelRadius,
    taillightMat: beaconMat,
    dispose: disposeAll,
  };
}
