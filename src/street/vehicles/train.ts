import * as THREE from 'three';
import { addHeadlightGlowPlane, createResourceTracker, createVehicleSignTexture, VehicleModelRig, VehicleSpec } from './vehicleTypes';

export const TRAIN_SPEC: VehicleSpec = {
  id: 'train',
  category: 'rail',
  name: 'Vande Express Rail',
  shortName: 'Train',
  tagline: 'Aerodynamic high-speed electric train that runs along railway tracks',
  badgeColor: '#0284c7',
  maxForwardSpeed: 50.0, // ~180 km/h authentic express rail speed!
  maxReverseSpeed: 22.0,
  accelRate: 12.5,
  reverseRate: 9.0,
  brakeDecel: 18.0,
  coastDrag: 0.45,
  maxSteerAngle: 0.35,
  turnRateScale: 0.9,
  wheelRadius: 0.42,
  halfWidth: 1.55,
  halfLength: 10.6,
  cameraDist: 34,
  cameraHeight: 10.5,
  hornKind: 'heavy',
  engineBaseHz: 62,
};

export function createTrainRig(): VehicleModelRig {
  const group = new THREE.Group();
  group.name = 'VehicleTrain';
  const { track, disposeAll } = createResourceTracker();

  const pearlWhiteMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0xf8fafc, roughness: 0.16, metalness: 0.18, clearcoat: 0.95 }),
  );
  const cobaltMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0x0c4a6e, roughness: 0.24, metalness: 0.34, clearcoat: 0.85 }),
  );
  const orangeStripeMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0xf97316, roughness: 0.26, metalness: 0.22, clearcoat: 0.8 }),
  );
  const darkMetalMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.48, metalness: 0.78 }));
  const steelMat = track(new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.9 }));
  // Continuous opaque dark-black tinted panoramic train window band
  const tintedGlassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x05080f,
      roughness: 0.04,
      metalness: 0.92,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
    }),
  );
  const headlightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef08a, emissiveIntensity: 2.2 }),
  );
  const taillightMat = track(
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.0 }),
  );

  // Build locomotive lead car (-Z front) + coupled passenger coach (+Z rear)
  const buildCarBody = (zCenter: number, len: number, isLead: boolean) => {
    const car = new THREE.Group();
    car.position.z = zCenter;
    group.add(car);

    // Lower bogie skirt
    const skirt = new THREE.Mesh(track(new THREE.BoxGeometry(2.86, 0.56, len)), darkMetalMat);
    skirt.position.set(0, 0.78, 0);
    skirt.castShadow = true;
    car.add(skirt);

    // Main pearl-white carriage body
    const body = new THREE.Mesh(track(new THREE.BoxGeometry(2.96, 2.35, len)), pearlWhiteMat);
    body.position.set(0, 2.22, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    car.add(body);

    // Sleek cobalt + orange speed livery bands
    const stripeB = new THREE.Mesh(track(new THREE.BoxGeometry(3.0, 0.32, len + 0.02)), cobaltMat);
    stripeB.position.set(0, 1.48, 0);
    car.add(stripeB);
    const stripeO = new THREE.Mesh(track(new THREE.BoxGeometry(3.02, 0.14, len + 0.02)), orangeStripeMat);
    stripeO.position.set(0, 1.72, 0);
    car.add(stripeO);

    // Continuous dark tinted panoramic window strip along both sides
    const winBand = new THREE.Mesh(track(new THREE.BoxGeometry(3.01, 0.86, len - 0.8)), tintedGlassMat);
    winBand.position.set(0, 2.48, 0);
    car.add(winBand);

    // Rounded aerodynamic roof cap + HVAC units
    const roof = new THREE.Mesh(track(new THREE.BoxGeometry(2.74, 0.24, len - 0.2)), pearlWhiteMat);
    roof.position.set(0, 3.5, 0);
    car.add(roof);
    for (const az of [-len * 0.26, len * 0.26]) {
      const hvac = new THREE.Mesh(track(new THREE.BoxGeometry(1.65, 0.28, 1.85)), steelMat);
      hvac.position.set(0, 3.72, az);
      car.add(hvac);
    }

    // Steel flanged wheels & bogie frames
    const wGeom = track(new THREE.CylinderGeometry(0.42, 0.42, 0.16, 12)).rotateZ(Math.PI / 2);
    for (const bz of [-len * 0.32, len * 0.32]) {
      const bogie = new THREE.Mesh(track(new THREE.BoxGeometry(2.15, 0.36, 1.9)), darkMetalMat);
      bogie.position.set(0, 0.46, bz);
      car.add(bogie);
      for (const wz of [-0.62, 0.62]) {
        for (const wx of [-0.78, 0.78]) {
          const wh = new THREE.Mesh(wGeom, steelMat);
          wh.position.set(wx, 0.42, bz + wz);
          car.add(wh);
        }
      }
    }

    if (isLead) {
      // Tapered aerodynamic bullet nose cone facing -Z
      const noseShape = new THREE.Shape();
      noseShape.moveTo(0, 0.72);
      noseShape.lineTo(-2.6, 0.78);
      noseShape.quadraticCurveTo(-2.2, 2.15, -0.25, 3.45);
      noseShape.lineTo(0, 3.48);
      noseShape.closePath();
      const noseGeom = track(
        new THREE.ExtrudeGeometry(noseShape, {
          depth: 2.74,
          bevelEnabled: true,
          bevelThickness: 0.14,
          bevelSize: 0.1,
          bevelSegments: 3,
        }),
      );
      noseGeom.translate(0, 0, -1.37);
      noseGeom.rotateY(-Math.PI / 2);
      noseGeom.computeVertexNormals();
      const nose = new THREE.Mesh(noseGeom, pearlWhiteMat);
      nose.position.set(0, 0, -len * 0.5 + 0.04);
      nose.castShadow = true;
      car.add(nose);

      // Sloped dark-tinted cab windshield glass
      const cabGlass = new THREE.Mesh(track(new THREE.BoxGeometry(2.38, 1.05, 0.12)), tintedGlassMat);
      cabGlass.position.set(0, 2.48, -len * 0.5 - 1.05);
      cabGlass.rotation.x = 0.64;
      car.add(cabGlass);

      // Orange chevron nose stripe & LED twin headlights
      const noseTrim = new THREE.Mesh(track(new THREE.BoxGeometry(2.4, 0.22, 0.14)), orangeStripeMat);
      noseTrim.position.set(0, 1.44, -len * 0.5 - 1.88);
      car.add(noseTrim);

      for (const lx of [-0.76, 0.76]) {
        const lamp = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.18, 0.1)), headlightMat);
        lamp.position.set(lx, 1.24, -len * 0.5 - 2.04);
        car.add(lamp);
      }

      // Destination LED signboard
      const destTex = track(createVehicleSignTexture('#0c4a6e', '#fef08a', 'EXPRESS', 'RAIL LINE', '#f97316'));
      const destMat = track(new THREE.MeshStandardMaterial({ map: destTex, roughness: 0.35 }));
      const dest = new THREE.Mesh(track(new THREE.PlaneGeometry(1.4, 0.28)), destMat);
      dest.position.set(0, 3.06, -len * 0.5 - 0.55);
      dest.rotation.y = Math.PI;
      dest.rotation.x = -0.62;
      car.add(dest);

      // Overhead electric pantograph diamond frame
      const pBase = new THREE.Mesh(track(new THREE.BoxGeometry(1.2, 0.12, 1.2)), darkMetalMat);
      pBase.position.set(0, 3.68, 2.2);
      car.add(pBase);
      const pArm1 = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 1.3, 0.08)), steelMat);
      pArm1.position.set(0, 4.22, 1.9);
      pArm1.rotation.x = 0.52;
      car.add(pArm1);
      const pShoe = new THREE.Mesh(track(new THREE.BoxGeometry(1.45, 0.07, 0.18)), orangeStripeMat);
      pShoe.position.set(0, 4.78, 1.56);
      car.add(pShoe);
    } else {
      // Rear red marker lights on tail coach
      for (const tx of [-0.78, 0.78]) {
        const tl = new THREE.Mesh(track(new THREE.BoxGeometry(0.32, 0.2, 0.08)), taillightMat);
        tl.position.set(tx, 1.48, len * 0.5 + 0.04);
        car.add(tl);
      }
    }
  };

  buildCarBody(-4.6, 9.6, true);
  // Rubber inter-car vestibule coupler bellow
  const bellow = new THREE.Mesh(track(new THREE.BoxGeometry(2.55, 2.2, 0.95)), darkMetalMat);
  bellow.position.set(0, 2.18, 0.65);
  group.add(bellow);
  buildCarBody(5.95, 9.6, false);

  addHeadlightGlowPlane(group, track, 3.1, 7.8, -11.4);

  return {
    group,
    rollingMeshes: [],
    frontSteerPivots: [],
    wheelRadius: TRAIN_SPEC.wheelRadius,
    taillightMat,
    dispose: disposeAll,
  };
}
