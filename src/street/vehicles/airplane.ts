import * as THREE from 'three';
import {
  createResourceTracker,
  createVehicleSignTexture,
  VehicleModelRig,
  VehicleSpec,
} from './vehicleTypes';

export const AIRPLANE_SPEC: VehicleSpec = {
  id: 'airplane',
  category: 'air',
  name: 'AeroJet E190 Regional',
  shortName: 'Plane',
  tagline: 'Sculpted twin-jet airliner with banked turns & airport cruise',
  badgeColor: '#0284c7',
  maxForwardSpeed: 62.0, // ~223 km/h
  maxReverseSpeed: 6.5,
  accelRate: 18.5,
  reverseRate: 6.5,
  brakeDecel: 17.0,
  coastDrag: 0.68,
  maxSteerAngle: 0.5,
  turnRateScale: 1.5,
  wheelRadius: 0.38,
  halfWidth: 5.4,
  halfLength: 5.8,
  cameraDist: 34,
  cameraHeight: 11.5,
  hornKind: 'heli',
  engineBaseHz: 148,
};

export function createAirplaneRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleAirplane';
  const { track, disposeAll } = createResourceTracker();

  const whiteMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.2,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    }),
  );
  const blueMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b4a8b,
      roughness: 0.24,
      metalness: 0.38,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
    }),
  );
  const accentOrangeMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xea580c,
      roughness: 0.25,
      metalness: 0.24,
      clearcoat: 0.8,
    }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.82 }),
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.94 }),
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1f3b,
      roughness: 0.06,
      metalness: 0.78,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    }),
  );
  const tireMat = track(new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92 }));
  const navRedMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.8 }),
  );
  const navGreenMat = track(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x16a34a, emissiveIntensity: 1.8 }),
  );
  const beaconMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 1.6 }),
  );
  const strobeMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe2e8f0, emissiveIntensity: 1.7 }),
  );

  // Smooth sculpted LatheGeometry airliner fuselage along -Z forward
  const lathePts: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -6.15), // radome tip
    new THREE.Vector2(0.32, -5.85),
    new THREE.Vector2(0.68, -5.25),
    new THREE.Vector2(0.92, -4.35), // cockpit shoulder
    new THREE.Vector2(0.98, -3.1),
    new THREE.Vector2(0.98, 2.85), // main cabin barrel
    new THREE.Vector2(0.84, 4.35),
    new THREE.Vector2(0.56, 5.55), // tapered tailcone
    new THREE.Vector2(0.24, 6.45),
    new THREE.Vector2(0.01, 6.62), // APU exhaust tip
  ];
  const fuseGeom = track(new THREE.LatheGeometry(lathePts, 28));
  fuseGeom.rotateX(Math.PI / 2);
  const fuseMesh = new THREE.Mesh(fuseGeom, whiteMat);
  fuseMesh.position.set(0, 1.78, 0.05);
  fuseMesh.scale.set(0.98, 1.06, 1.0);
  fuseMesh.castShadow = true;
  fuseMesh.receiveShadow = true;
  group.add(fuseMesh);

  // Sleek blue belly fairing & dynamic orange cheatline
  const bellyGeom = track(new THREE.CylinderGeometry(0.95, 0.86, 6.8, 20)).rotateX(Math.PI / 2);
  const bellyMesh = new THREE.Mesh(bellyGeom, blueMat);
  bellyMesh.scale.set(0.97, 0.44, 1.0);
  bellyMesh.position.set(0, 1.24, -0.05);
  group.add(bellyMesh);

  for (const side of [-1, 1]) {
    const stripe = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.05, 0.14, 7.6)),
      accentOrangeMat,
    );
    stripe.position.set(side * 0.96, 1.54, 0.0);
    group.add(stripe);

    // Row of realistic oval passenger cabin windows
    const winGeom = track(new THREE.CircleGeometry(0.11, 10));
    for (let z = -2.4; z <= 2.9; z += 0.65) {
      const win = new THREE.Mesh(winGeom, glassMat);
      win.position.set(side * 0.965, 1.92, z);
      win.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      win.scale.set(0.82, 1.15, 1.0);
      group.add(win);
    }
  }

  // Airline side logo plate
  const liveryTex = track(createVehicleSignTexture('#0b4a8b', '#f8fafc', 'SKYJET AIR', 'FLT-E190'));
  const liveryMat = track(new THREE.MeshStandardMaterial({ map: liveryTex, roughness: 0.28 }));
  const liveryGeom = track(new THREE.PlaneGeometry(2.15, 0.36));
  for (const side of [-1, 1]) {
    const sign = new THREE.Mesh(liveryGeom, liveryMat);
    sign.position.set(side * 0.97, 2.28, -0.95);
    sign.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(sign);
  }

  // Flush wrap-around tinted cockpit windshield band
  const cockpitGeom = track(
    new THREE.SphereGeometry(0.86, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.48),
  );
  cockpitGeom.scale(0.95, 0.56, 1.12);
  cockpitGeom.rotateX(Math.PI / 2 - 0.16);
  const cockpit = new THREE.Mesh(cockpitGeom, glassMat);
  cockpit.position.set(0, 2.04, -4.15);
  group.add(cockpit);

  // Swept tapered airfoil main wings + sculpted winglets + twin high-bypass turbofans
  const makeWing = (side: -1 | 1) => {
    const s = new THREE.Shape();
    s.moveTo(0, -1.65);
    s.lineTo(side * 5.85, 0.65);
    s.lineTo(side * 5.85, 1.55);
    s.lineTo(0, 0.85);
    s.closePath();
    const g = track(
      new THREE.ExtrudeGeometry(s, {
        depth: 0.18,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.04,
        bevelSegments: 2,
      }),
    );
    g.rotateX(Math.PI / 2);
    g.computeVertexNormals();
    return g;
  };

  for (const side of [-1, 1] as const) {
    const wing = new THREE.Mesh(makeWing(side), whiteMat);
    wing.position.set(side * 0.55, 1.48, 0.18);
    wing.rotation.z = side * 0.045;
    wing.castShadow = true;
    wing.receiveShadow = true;
    group.add(wing);

    const winglet = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.11, 0.96, 0.72)),
      accentOrangeMat,
    );
    winglet.position.set(side * 6.38, 2.02, 1.32);
    winglet.rotation.z = side * -0.22;
    winglet.rotation.x = -0.22;
    group.add(winglet);

    const nav = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.11, 8, 8)),
      side < 0 ? navRedMat : navGreenMat,
    );
    nav.position.set(side * 6.46, 1.88, 1.05);
    group.add(nav);

    // Pylon + high-bypass turbofan nacelle pod
    const pylon = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 0.45, 1.25)), whiteMat);
    pylon.position.set(side * 2.48, 1.24, -0.35);
    group.add(pylon);

    const nacelle = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.48, 0.42, 1.85, 18)).rotateX(Math.PI / 2),
      whiteMat,
    );
    nacelle.position.set(side * 2.48, 0.96, -0.45);
    nacelle.castShadow = true;
    group.add(nacelle);

    const intakeLip = new THREE.Mesh(
      track(new THREE.TorusGeometry(0.45, 0.06, 10, 20)),
      chromeMat,
    );
    intakeLip.position.set(side * 2.48, 0.96, -1.36);
    group.add(intakeLip);

    const fanHole = new THREE.Mesh(
      track(new THREE.CircleGeometry(0.41, 16)),
      darkMetalMat,
    );
    fanHole.position.set(side * 2.48, 0.96, -1.35);
    fanHole.rotation.y = Math.PI;
    group.add(fanHole);

    const exhaust = new THREE.Mesh(
      track(new THREE.ConeGeometry(0.32, 0.65, 12)).rotateX(Math.PI / 2),
      darkMetalMat,
    );
    exhaust.position.set(side * 2.48, 0.96, 0.68);
    group.add(exhaust);
  }

  // Swept vertical tail fin + horizontal tailplanes
  const finShape = new THREE.Shape();
  finShape.moveTo(-1.1, 0);
  finShape.lineTo(1.25, 0);
  finShape.lineTo(1.65, 2.55);
  finShape.lineTo(0.85, 2.65);
  finShape.closePath();
  const finGeom = track(
    new THREE.ExtrudeGeometry(finShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.03,
      bevelSegments: 2,
    }),
  );
  finGeom.translate(0, 0, -0.08);
  finGeom.rotateY(-Math.PI / 2);
  finGeom.computeVertexNormals();
  const vFin = new THREE.Mesh(finGeom, blueMat);
  vFin.position.set(0, 2.1, 5.15);
  vFin.castShadow = true;
  group.add(vFin);

  const hStab = new THREE.Mesh(track(new THREE.BoxGeometry(4.65, 0.12, 1.1)), whiteMat);
  hStab.position.set(0, 2.08, 5.45);
  hStab.castShadow = true;
  group.add(hStab);

  const topBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.12, 10, 8)), beaconMat);
  topBeacon.position.set(0, 4.84, 6.28);
  group.add(topBeacon);

  const tailStrobe = new THREE.Mesh(track(new THREE.SphereGeometry(0.1, 8, 8)), strobeMat);
  tailStrobe.position.set(0, 1.98, 6.66);
  group.add(tailStrobe);

  // Tricycle landing gear anchored cleanly at y = 0.0
  const strutGeom = track(new THREE.CylinderGeometry(0.065, 0.065, 0.96, 8));
  const wheelGeom = track(new THREE.CylinderGeometry(0.28, 0.28, 0.22, 12)).rotateZ(Math.PI / 2);
  const rollingMeshes: THREE.Group[] = [];
  for (const [gx, gz] of [
    [0, -4.1],
    [-1.48, 0.55],
    [1.48, 0.55],
  ]) {
    const strut = new THREE.Mesh(strutGeom, chromeMat);
    strut.position.set(gx, 0.72, gz);
    group.add(strut);

    const wGrp = new THREE.Group();
    wGrp.position.set(gx, 0.28, gz);
    const w = new THREE.Mesh(wheelGeom, tireMat);
    wGrp.add(w);
    group.add(wGrp);
    rollingMeshes.push(wGrp);
  }

  return {
    group,
    rollingMeshes,
    frontSteerPivots: [],
    wheelRadius: AIRPLANE_SPEC.wheelRadius,
    taillightMat: beaconMat,
    dispose: disposeAll,
  };
}
