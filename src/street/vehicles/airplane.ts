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
  name: 'AeroJet Regional',
  shortName: 'Plane',
  tagline: 'Fast fixed-wing aircraft with banked aerial turns & airport cruise',
  badgeColor: '#0284c7',
  maxForwardSpeed: 58.0, // ~208 km/h
  maxReverseSpeed: 6.0,
  accelRate: 18.0,
  reverseRate: 6.0,
  brakeDecel: 16.0,
  coastDrag: 0.72,
  maxSteerAngle: 0.52,
  turnRateScale: 1.55,
  wheelRadius: 0.38,
  halfWidth: 5.2,
  halfLength: 5.4,
  cameraDist: 38,
  cameraHeight: 13.5,
  hornKind: 'heli',
  engineBaseHz: 148,
};

export function createAirplaneRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleAirplane';
  const { track, disposeAll } = createResourceTracker();

  const bodyMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.24, metalness: 0.35 }),
  );
  const accentMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.3, metalness: 0.45 }),
  );
  const trimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.35, metalness: 0.25 }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.48, metalness: 0.78 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.08, metalness: 0.9 }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9, metalness: 0.05 }),
  );
  const navRedMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.6 }),
  );
  const navGreenMat = track(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x16a34a, emissiveIntensity: 1.6 }),
  );
  const beaconMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 1.5 }),
  );

  // Main streamlined fuselage cylinder oriented along -Z forward
  const fuselageGeom = track(new THREE.CylinderGeometry(0.92, 0.88, 7.6, 16)).rotateX(Math.PI / 2);
  const fuselage = new THREE.Mesh(fuselageGeom, bodyMat);
  fuselage.position.set(0, 1.58, 0.1);
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  group.add(fuselage);

  // Nose cone & tail cone
  const noseGeom = track(new THREE.ConeGeometry(0.9, 2.35, 16)).rotateX(-Math.PI / 2);
  const nose = new THREE.Mesh(noseGeom, bodyMat);
  nose.position.set(0, 1.52, -4.85);
  nose.castShadow = true;
  group.add(nose);

  const tailConeGeom = track(new THREE.ConeGeometry(0.88, 3.1, 16)).rotateX(Math.PI / 2);
  const tailCone = new THREE.Mesh(tailConeGeom, bodyMat);
  tailCone.position.set(0, 1.72, 5.42);
  tailCone.castShadow = true;
  group.add(tailCone);

  // Airline livery cheatline & side badge
  const stripeGeom = track(new THREE.CylinderGeometry(0.935, 0.905, 7.4, 16)).rotateX(Math.PI / 2);
  const stripe = new THREE.Mesh(stripeGeom, accentMat);
  stripe.scale.set(1.01, 0.3, 1);
  stripe.position.set(0, 1.38, 0.1);
  group.add(stripe);

  const liveryTex = track(createVehicleSignTexture('#0284c7', '#f8fafc', 'TERRA AIR', 'FLT-204'));
  const liveryMat = track(new THREE.MeshStandardMaterial({ map: liveryTex, roughness: 0.32 }));
  const liveryGeom = track(new THREE.PlaneGeometry(2.1, 0.38));
  for (const side of [-1, 1]) {
    const sign = new THREE.Mesh(liveryGeom, liveryMat);
    sign.position.set(side * 0.94, 1.75, -0.5);
    sign.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(sign);
  }

  // Cockpit wrap-around windshield
  const cockpit = new THREE.Mesh(track(new THREE.BoxGeometry(1.18, 0.42, 0.95)), glassMat);
  cockpit.position.set(0, 2.04, -3.72);
  cockpit.rotation.x = 0.25;
  group.add(cockpit);

  // Swept main wings with orange winglets + navigation lights
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(track(new THREE.BoxGeometry(5.2, 0.16, 1.75)), bodyMat);
    wing.position.set(side * 3.1, 1.34, 0.25);
    wing.rotation.y = side * -0.22;
    wing.rotation.z = side * 0.04;
    wing.castShadow = true;
    wing.receiveShadow = true;
    group.add(wing);

    const winglet = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 0.72, 0.75)), trimMat);
    winglet.position.set(side * 5.58, 1.76, 0.85);
    winglet.rotation.z = side * -0.18;
    group.add(winglet);

    const navLight = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.11, 8, 8)),
      side < 0 ? navRedMat : navGreenMat,
    );
    navLight.position.set(side * 5.65, 1.56, 0.52);
    group.add(navLight);

    // Under-wing turbofan engine pod
    const pod = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.42, 0.36, 1.75, 12)).rotateX(Math.PI / 2),
      darkMetalMat,
    );
    pod.position.set(side * 2.45, 0.92, -0.35);
    pod.castShadow = true;
    group.add(pod);

    const cowling = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.45, 0.45, 0.38, 12)).rotateX(Math.PI / 2),
      accentMat,
    );
    cowling.position.set(side * 2.45, 0.92, -1.12);
    group.add(cowling);
  }

  // Tail vertical stabilizer & horizontal tailplanes
  const vFin = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 2.35, 1.85)), accentMat);
  vFin.position.set(0, 3.05, 5.15);
  vFin.rotation.x = -0.35;
  vFin.castShadow = true;
  group.add(vFin);

  const finStripe = new THREE.Mesh(track(new THREE.BoxGeometry(0.21, 0.36, 1.25)), trimMat);
  finStripe.position.set(0, 3.65, 5.38);
  finStripe.rotation.x = -0.35;
  group.add(finStripe);

  const hStab = new THREE.Mesh(track(new THREE.BoxGeometry(4.4, 0.12, 1.05)), bodyMat);
  hStab.position.set(0, 1.98, 5.25);
  hStab.castShadow = true;
  group.add(hStab);

  const tailBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.13, 8, 8)), beaconMat);
  tailBeacon.position.set(0, 4.18, 5.65);
  group.add(tailBeacon);

  // Tricycle landing gear anchored cleanly at y = 0.0
  const strutGeom = track(new THREE.CylinderGeometry(0.06, 0.06, 0.92, 8));
  const wheelGeom = track(new THREE.CylinderGeometry(0.28, 0.28, 0.2, 10)).rotateZ(Math.PI / 2);
  const rollingMeshes: THREE.Group[] = [];
  for (const [gx, gz] of [
    [0, -3.5],
    [-1.45, 0.45],
    [1.45, 0.45],
  ]) {
    const strut = new THREE.Mesh(strutGeom, darkMetalMat);
    strut.position.set(gx, 0.68, gz);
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
