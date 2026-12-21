import * as THREE from 'three';
import { createResourceTracker, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const SHIP_SPEC: VehicleSpec = {
  id: 'ship',
  category: 'water',
  name: 'Ocean Explorer Ship',
  shortName: 'Ship',
  tagline: 'Coastal & ocean cruise liner with tinted bridge, radar mast & bow wake',
  badgeColor: '#0369a1',
  maxForwardSpeed: 24.0, // ~86 km/h (fast express vessel feel over sea!)
  maxReverseSpeed: 7.5,
  accelRate: 6.2,
  reverseRate: 4.0,
  brakeDecel: 8.5,
  coastDrag: 0.75,
  maxSteerAngle: 0.42,
  turnRateScale: 0.85,
  wheelRadius: 0.4,
  halfWidth: 2.35,
  halfLength: 8.4,
  cameraDist: 36,
  cameraHeight: 12.5,
  hornKind: 'heavy',
  engineBaseHz: 32,
};

export function createShipRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleShip';
  const { track, disposeAll } = createResourceTracker();

  const hullNavyMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0x0f2544, roughness: 0.34, metalness: 0.36, clearcoat: 0.6 }),
  );
  const hullRedMat = track(
    new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.55, metalness: 0.15 }),
  );
  const whiteMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0xf8fafc, roughness: 0.24, metalness: 0.1, clearcoat: 0.8 }),
  );
  const deckMat = track(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.78 }));
  const funnelMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0xf59e0b, roughness: 0.28, metalness: 0.2, clearcoat: 0.7 }),
  );
  const darkMetalMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.75 }));
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x05080f,
      roughness: 0.04,
      metalness: 0.94,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
    }),
  );
  const containerBlue = track(new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.55 }));
  const containerOrange = track(new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.55 }));
  const navRedMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.0 }),
  );
  const navGreenMat = track(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 2.0 }),
  );
  const spotlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 2.0 }),
  );
  const wakeMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // Sculpted ship hull profile (-Z bow forward, +Z stern)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, -8.8); // razor flared bow
  hullShape.quadraticCurveTo(2.1, -6.0, 2.35, -3.2);
  hullShape.lineTo(2.35, 6.8);
  hullShape.quadraticCurveTo(2.25, 8.2, 1.5, 8.4);
  hullShape.lineTo(-1.5, 8.4);
  hullShape.quadraticCurveTo(-2.25, 8.2, -2.35, 6.8);
  hullShape.lineTo(-2.35, -3.2);
  hullShape.quadraticCurveTo(-2.1, -6.0, 0, -8.8);

  const lowerBootGeom = track(new THREE.ExtrudeGeometry(hullShape, { depth: 0.85, bevelEnabled: false }));
  lowerBootGeom.rotateX(Math.PI / 2);
  const lowerBoot = new THREE.Mesh(lowerBootGeom, hullRedMat);
  lowerBoot.position.set(0, 0.85, 0);
  lowerBoot.castShadow = true;
  lowerBoot.receiveShadow = true;
  group.add(lowerBoot);

  const upperHullGeom = track(
    new THREE.ExtrudeGeometry(hullShape, {
      depth: 1.55,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.12,
      bevelSegments: 2,
    }),
  );
  upperHullGeom.rotateX(Math.PI / 2);
  const upperHull = new THREE.Mesh(upperHullGeom, hullNavyMat);
  upperHull.position.set(0, 2.38, 0);
  upperHull.castShadow = true;
  upperHull.receiveShadow = true;
  group.add(upperHull);

  // Dark gray weather deck inlay
  const deckGeom = track(new THREE.ExtrudeGeometry(hullShape, { depth: 0.12, bevelEnabled: false }));
  deckGeom.rotateX(Math.PI / 2);
  const deck = new THREE.Mesh(deckGeom, deckMat);
  deck.scale.set(0.92, 1, 0.96);
  deck.position.set(0, 2.52, 0.1);
  deck.receiveShadow = true;
  group.add(deck);

  // Multi-tier white bridge superstructure (aft-center) with opaque dark tinted windows
  const tier1 = new THREE.Mesh(track(new THREE.BoxGeometry(3.8, 1.5, 5.2)), whiteMat);
  tier1.position.set(0, 3.25, 2.8);
  tier1.castShadow = true;
  group.add(tier1);
  const t1Glass = new THREE.Mesh(track(new THREE.BoxGeometry(3.86, 0.48, 4.6)), glassMat);
  t1Glass.position.set(0, 3.42, 2.75);
  group.add(t1Glass);

  const tier2 = new THREE.Mesh(track(new THREE.BoxGeometry(3.5, 1.3, 3.8)), whiteMat);
  tier2.position.set(0, 4.65, 2.65);
  tier2.castShadow = true;
  group.add(tier2);
  const t2Glass = new THREE.Mesh(track(new THREE.BoxGeometry(3.56, 0.46, 3.4)), glassMat);
  t2Glass.position.set(0, 4.78, 2.62);
  group.add(t2Glass);

  // Panoramic command bridge with wing projections
  const bridge = new THREE.Mesh(track(new THREE.BoxGeometry(4.4, 1.15, 2.1)), whiteMat);
  bridge.position.set(0, 5.85, 2.2);
  bridge.castShadow = true;
  group.add(bridge);
  const bridgeGlass = new THREE.Mesh(track(new THREE.BoxGeometry(4.48, 0.52, 1.75)), glassMat);
  bridgeGlass.position.set(0, 5.92, 2.12);
  group.add(bridgeGlass);

  // Radar mast + spinning scanner bar visual
  const mast = new THREE.Mesh(track(new THREE.CylinderGeometry(0.12, 0.24, 2.4, 10)), whiteMat);
  mast.position.set(0, 7.6, 2.4);
  group.add(mast);
  const radarBar = new THREE.Mesh(track(new THREE.BoxGeometry(1.8, 0.14, 0.26)), darkMetalMat);
  radarBar.position.set(0, 8.65, 2.4);
  group.add(radarBar);

  // Iconic amber funnel with black soot cap
  const funnel = new THREE.Mesh(track(new THREE.CylinderGeometry(0.56, 0.72, 2.2, 14)), funnelMat);
  funnel.position.set(0, 5.85, 4.35);
  funnel.rotation.x = 0.18;
  funnel.castShadow = true;
  group.add(funnel);
  const funnelCap = new THREE.Mesh(track(new THREE.CylinderGeometry(0.58, 0.58, 0.42, 14)), darkMetalMat);
  funnelCap.position.set(0, 6.9, 4.54);
  funnelCap.rotation.x = 0.18;
  group.add(funnelCap);

  // Foredeck stacked cargo containers for authentic maritime silhouette
  const cGeom = track(new THREE.BoxGeometry(1.65, 1.05, 3.2));
  const c1 = new THREE.Mesh(cGeom, containerBlue);
  c1.position.set(-0.92, 3.05, -2.2);
  c1.castShadow = true;
  group.add(c1);
  const c2 = new THREE.Mesh(cGeom, containerOrange);
  c2.position.set(0.92, 3.05, -2.2);
  c2.castShadow = true;
  group.add(c2);
  const c3 = new THREE.Mesh(cGeom, containerBlue);
  c3.position.set(0, 4.1, -2.2);
  c3.castShadow = true;
  group.add(c3);

  // Port (red) / Starboard (green) navigation lights + bow searchlight
  const portLight = new THREE.Mesh(track(new THREE.SphereGeometry(0.16, 8, 8)), navRedMat);
  portLight.position.set(-2.22, 6.0, 2.2);
  group.add(portLight);
  const stbdLight = new THREE.Mesh(track(new THREE.SphereGeometry(0.16, 8, 8)), navGreenMat);
  stbdLight.position.set(2.22, 6.0, 2.2);
  group.add(stbdLight);
  const bowLamp = new THREE.Mesh(track(new THREE.SphereGeometry(0.22, 10, 8)), spotlightMat);
  bowLamp.position.set(0, 2.65, -7.8);
  group.add(bowLamp);

  // Subtle trailing white stern wake plane
  const wakeMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(4.6, 9.5).rotateX(-Math.PI / 2)), wakeMat);
  wakeMesh.position.set(0, 0.12, 12.8);
  wakeMesh.visible = true;
  group.add(wakeMesh);

  return {
    group,
    rollingMeshes: [],
    frontSteerPivots: [],
    jetGlowMeshes: [wakeMesh],
    wheelRadius: SHIP_SPEC.wheelRadius,
    taillightMat: navRedMat,
    dispose: disposeAll,
  };
}
