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
  name: 'Skyline Bell Helicopter',
  shortName: 'Heli',
  tagline: 'Vertical takeoff, aerial cruise & rooftop sightseeing',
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
  halfWidth: 1.35,
  halfLength: 3.1,
  cameraDist: 28,
  cameraHeight: 11.5,
  hornKind: 'heli',
  engineBaseHz: 110,
};

export function createHelicopterRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleHelicopter';
  const { track, disposeAll } = createResourceTracker();

  const bodyMat = track(
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.45 }),
  );
  const accentMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.34, metalness: 0.48 }),
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.72 }),
  );
  const glassMat = track(
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.08, metalness: 0.88 }),
  );
  const bladeMat = track(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.6 }),
  );
  const tipMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4, metalness: 0.2 }),
  );
  const beaconMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.3, roughness: 0.2 }),
  );
  const searchlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 1.7, roughness: 0.15 }),
  );

  // Twin tubular landing skids & cross-struts anchored cleanly at y = 0.08
  const skidTubeGeom = track(new THREE.CylinderGeometry(0.065, 0.065, 3.85, 8)).rotateX(Math.PI / 2);
  const strutGeom = track(new THREE.CylinderGeometry(0.048, 0.048, 0.72, 6));
  for (const sx of [-0.92, 0.92]) {
    const skid = new THREE.Mesh(skidTubeGeom, darkMetalMat);
    skid.position.set(sx, 0.08, -0.15);
    skid.castShadow = true;
    group.add(skid);

    const toe = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.065, 0.065, 0.45, 8)).rotateX(Math.PI / 4),
      darkMetalMat,
    );
    toe.position.set(sx, 0.21, -2.2);
    group.add(toe);

    for (const sz of [-1.05, 0.72]) {
      const strut = new THREE.Mesh(strutGeom, darkMetalMat);
      strut.position.set(sx * 0.86, 0.42, sz);
      strut.rotation.z = sx > 0 ? 0.22 : -0.22;
      group.add(strut);
    }
  }

  // Main teardrop fuselage cabin
  const fuselage = new THREE.Mesh(track(new THREE.BoxGeometry(1.72, 1.36, 3.45)), bodyMat);
  fuselage.position.set(0, 1.38, -0.25);
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  group.add(fuselage);

  // Blue aerodynamic cheatline stripe + side rescue badge
  const stripe = new THREE.Mesh(track(new THREE.BoxGeometry(1.76, 0.34, 3.48)), accentMat);
  stripe.position.set(0, 1.02, -0.25);
  group.add(stripe);

  const badgeTex = track(createVehicleSignTexture('#0284c7', '#f8fafc', 'SKY-01', 'AIRCRAFT'));
  const badgeMat = track(new THREE.MeshStandardMaterial({ map: badgeTex, roughness: 0.35 }));
  const badgeGeom = track(new THREE.PlaneGeometry(1.15, 0.28));
  for (const side of [-1, 1]) {
    const badge = new THREE.Mesh(badgeGeom, badgeMat);
    badge.position.set(side * 0.89, 1.02, 0.2);
    badge.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(badge);
  }

  // Panoramic front bubble windshield + nose fairing
  const canopy = new THREE.Mesh(track(new THREE.BoxGeometry(1.56, 0.94, 1.25)), glassMat);
  canopy.position.set(0, 1.54, -1.72);
  canopy.rotation.x = 0.28;
  canopy.castShadow = true;
  group.add(canopy);

  const nose = new THREE.Mesh(track(new THREE.BoxGeometry(1.48, 0.56, 0.85)), bodyMat);
  nose.position.set(0, 0.98, -2.06);
  group.add(nose);

  const searchLamp = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 10)).rotateX(Math.PI / 2),
    searchlightMat,
  );
  searchLamp.position.set(0, 0.72, -2.42);
  group.add(searchLamp);

  // Upper turbine cowling & rotor mast
  const turbine = new THREE.Mesh(track(new THREE.BoxGeometry(1.06, 0.56, 2.25)), accentMat);
  turbine.position.set(0, 2.28, 0.15);
  turbine.castShadow = true;
  group.add(turbine);

  const mast = new THREE.Mesh(track(new THREE.CylinderGeometry(0.14, 0.18, 0.52, 10)), darkMetalMat);
  mast.position.set(0, 2.75, -0.05);
  group.add(mast);

  // Tapered tail boom + horizontal stabilizers + vertical tail fin
  const boom = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.42, 3.35)), bodyMat);
  boom.position.set(0, 1.56, 3.05);
  boom.castShadow = true;
  group.add(boom);

  const hStab = new THREE.Mesh(track(new THREE.BoxGeometry(1.75, 0.08, 0.44)), accentMat);
  hStab.position.set(0, 1.56, 3.65);
  group.add(hStab);

  const vFin = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 1.15, 0.68)), accentMat);
  vFin.position.set(0, 2.02, 4.55);
  vFin.rotation.x = -0.22;
  vFin.castShadow = true;
  group.add(vFin);

  const tailBeacon = new THREE.Mesh(track(new THREE.SphereGeometry(0.12, 8, 8)), beaconMat);
  tailBeacon.position.set(0, 2.62, 4.7);
  group.add(tailBeacon);

  // Main 4-blade overhead rotor assembly
  const mainRotorGroup = new THREE.Group();
  mainRotorGroup.position.set(0, 3.02, -0.05);
  group.add(mainRotorGroup);

  const rotorHub = new THREE.Mesh(track(new THREE.CylinderGeometry(0.24, 0.24, 0.18, 12)), darkMetalMat);
  mainRotorGroup.add(rotorHub);

  const bladeGeom = track(new THREE.BoxGeometry(0.24, 0.04, 4.2));
  const tipGeom = track(new THREE.BoxGeometry(0.25, 0.045, 0.36));
  for (let b = 0; b < 4; b++) {
    const arm = new THREE.Group();
    arm.rotation.y = (b * Math.PI) / 2;
    const blade = new THREE.Mesh(bladeGeom, bladeMat);
    blade.position.set(0, 0, 2.25);
    blade.castShadow = true;
    arm.add(blade);
    const tip = new THREE.Mesh(tipGeom, tipMat);
    tip.position.set(0, 0, 4.25);
    arm.add(tip);
    mainRotorGroup.add(arm);
  }

  // Spinning vertical tail rotor assembly
  const tailRotorGroup = new THREE.Group();
  tailRotorGroup.position.set(0.22, 1.98, 4.62);
  group.add(tailRotorGroup);

  const tailBladeGeom = track(new THREE.BoxGeometry(0.04, 1.25, 0.14));
  for (let b = 0; b < 2; b++) {
    const tb = new THREE.Mesh(tailBladeGeom, bladeMat);
    tb.rotation.x = (b * Math.PI) / 2;
    tailRotorGroup.add(tb);
  }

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
