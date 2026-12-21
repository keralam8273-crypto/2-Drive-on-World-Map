import * as THREE from 'three';
import { ColliderBox, resolveVehicleCollision, WorldCollisionIndex } from './collision';
import { ElevationField } from './elevationProvider';
import { StreetRoad } from './osmStreetData';
import { findNearestRoadSpawn, isPointInWaterOrOffshore, sampleDrivableGroundY } from './testCar';
import { createVehicleRig, getVehicleSpec, VehicleId, VehicleModelRig } from './vehicles/vehicleRegistry';

export type DispatchStatus = 'idle' | 'calling' | 'en-route' | 'arrived';

export interface VehicleDispatchSnapshot {
  status: DispatchStatus;
  vehicleId: VehicleId | null;
  vehicleName: string | null;
  distanceMeters: number;
  etaSeconds: number;
  x: number;
  y: number;
  z: number;
  heading: number;
}

export interface VehicleDispatchManager {
  group: THREE.Group;
  requestDispatch: (
    vehicleId: VehicleId,
    playerX: number,
    playerZ: number,
    playerHeading: number,
    roads: StreetRoad[],
    elevation: ElevationField | null,
    chunkOffsetX: number,
    chunkOffsetZ: number,
    waterPolys: [number, number][][],
    collisionIndex: WorldCollisionIndex | null,
    trafficColliders: ColliderBox[],
  ) => void;
  update: (
    dt: number,
    elevation: ElevationField | null,
    roads: StreetRoad[],
    chunkOffsetX: number,
    chunkOffsetZ: number,
    playerX: number,
    playerZ: number,
    collisionIndex: WorldCollisionIndex | null,
    trafficColliders: ColliderBox[],
  ) => VehicleDispatchSnapshot;
  shiftOrigin: (dx: number, dz: number) => void;
  getSnapshot: () => VehicleDispatchSnapshot;
  claimVehicle: () => { vehicleId: VehicleId; x: number; y: number; z: number; heading: number } | null;
  cancel: () => void;
  dispose: () => void;
}

export function createVehicleDispatchManager(): VehicleDispatchManager {
  const group = new THREE.Group();
  group.name = 'DispatchedVehicleRoot';
  group.visible = false;

  // Glowing ground beacon ring shown when the dispatched vehicle arrives for boarding
  const beaconGeo = new THREE.RingGeometry(2.6, 3.35, 32);
  beaconGeo.rotateX(-Math.PI / 2);
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
  beaconMesh.position.y = 0.14;
  beaconMesh.visible = false;
  group.add(beaconMesh);
  let beaconPulse = 0;

  let activeRig: VehicleModelRig | null = null;
  let vehicleId: VehicleId | null = null;
  let vehicleName: string | null = null;
  let status: DispatchStatus = 'idle';

  let x = 0;
  let y = 0.2;
  let z = 0;
  let heading = 0;
  let speedMps = 0;
  let altitudeAboveGround = 0;
  let wheelSpin = 0;
  let rotorSpin = 0;
  let distanceMeters = 0;
  let etaSeconds = 0;
  let arrivalTargetX = 0;
  let arrivalTargetZ = 0;
  let orbitAngle = 0;
  let isOrbitingPlane = false;

  const disposeRig = () => {
    if (activeRig) {
      group.remove(activeRig.group);
      activeRig.dispose();
      activeRig = null;
    }
  };

  const reset = () => {
    disposeRig();
    vehicleId = null;
    vehicleName = null;
    status = 'idle';
    group.visible = false;
    beaconMesh.visible = false;
    beaconPulse = 0;
    speedMps = 0;
    altitudeAboveGround = 0;
    distanceMeters = 0;
    etaSeconds = 0;
    orbitAngle = 0;
    isOrbitingPlane = false;
  };

  const snapshot = (): VehicleDispatchSnapshot => ({
    status,
    vehicleId,
    vehicleName,
    distanceMeters: Math.round(distanceMeters),
    etaSeconds: Math.max(0, Math.round(etaSeconds)),
    x,
    y,
    z,
    heading,
  });

  return {
    group,
    requestDispatch: (
      nextId,
      playerX,
      playerZ,
      playerHeading,
      roads,
      elevation,
      chunkOffsetX,
      chunkOffsetZ,
      waterPolys,
      collisionIndex,
      trafficColliders,
    ) => {
      disposeRig();
      const spec = getVehicleSpec(nextId);
      vehicleId = nextId;
      vehicleName = spec.name;
      activeRig = createVehicleRig(nextId);
      group.add(activeRig.group);
      group.visible = true;
      group.rotation.order = 'YXZ';

      // Pick clean arrival LZ/parking spot slightly ahead/beside the player
      const lzAngle = playerHeading + Math.PI * 0.18;
      const lzDist = spec.category === 'air' ? 12.5 : 6.2;
      let lzX = playerX - Math.sin(lzAngle) * lzDist;
      let lzZ = playerZ - Math.cos(lzAngle) * lzDist;
      if (isPointInWaterOrOffshore(lzX, lzZ, elevation, waterPolys, chunkOffsetX, chunkOffsetZ)) {
        const dryLz = findNearestRoadSpawn(
          playerX,
          playerZ,
          roads,
          elevation,
          chunkOffsetX,
          chunkOffsetZ,
          waterPolys,
          collisionIndex,
          spec.halfWidth,
          spec.halfLength,
          trafficColliders,
          playerHeading,
        );
        lzX = dryLz.x;
        lzZ = dryLz.z;
      }
      arrivalTargetX = lzX;
      arrivalTargetZ = lzZ;

      if (spec.category === 'air') {
        const isPlane = nextId === 'airplane';
        isOrbitingPlane = false;
        const spawnAng = playerHeading + Math.PI * 0.85;
        const spawnDist = isPlane ? 250 : 135;
        x = playerX - Math.sin(spawnAng) * spawnDist;
        z = playerZ - Math.cos(spawnAng) * spawnDist;
        altitudeAboveGround = isPlane ? 46 : 52;
        const groundY = sampleDrivableGroundY(x, z, elevation, roads, chunkOffsetX, chunkOffsetZ);
        y = groundY + altitudeAboveGround;
        heading = Math.atan2(-(arrivalTargetX - x), -(arrivalTargetZ - z));
        speedMps = isPlane ? 36 : 22;
      } else {
        // Ground vehicle spawns ~85-115m away on the cleanest road corridor and drives in
        let bestSpawn: { x: number; z: number; heading: number; y: number; dist: number } | null = null;
        for (let k = 0; k < 4; k++) {
          const ang = playerHeading + k * (Math.PI * 0.5);
          const probeX = playerX - Math.sin(ang) * 98;
          const probeZ = playerZ - Math.cos(ang) * 98;
          const cand = findNearestRoadSpawn(
            probeX,
            probeZ,
            roads,
            elevation,
            chunkOffsetX,
            chunkOffsetZ,
            waterPolys,
            collisionIndex,
            spec.halfWidth,
            spec.halfLength,
            trafficColliders,
            ang + Math.PI,
          );
          const d = Math.hypot(cand.x - playerX, cand.z - playerZ);
          if (!bestSpawn || Math.abs(d - 90) < Math.abs(bestSpawn.dist - 90)) {
            bestSpawn = { ...cand, dist: d };
          }
        }
        const chosen = bestSpawn!;
        x = chosen.x;
        z = chosen.z;
        y = chosen.y;
        heading = Math.atan2(-(arrivalTargetX - x), -(arrivalTargetZ - z));
        altitudeAboveGround = 0;
        speedMps = Math.min(15.5, spec.maxForwardSpeed * 0.72);
      }

      status = 'en-route';
      distanceMeters = Math.hypot(arrivalTargetX - x, arrivalTargetZ - z);
      etaSeconds = Math.max(1, distanceMeters / Math.max(8, speedMps));

      group.position.set(x, y, z);
      group.rotation.set(0, heading, 0);
    },
    update: (
      dt,
      elevation,
      roads,
      chunkOffsetX,
      chunkOffsetZ,
      playerX,
      playerZ,
      collisionIndex,
      trafficColliders,
    ) => {
      if (status === 'idle' || !vehicleId || !activeRig) return snapshot();

      const spec = getVehicleSpec(vehicleId);
      const isPlane = vehicleId === 'airplane';
      const isHeli = spec.category === 'air' && !isPlane;

      // Airplanes NEVER hover motionless in mid-air: they circle continuously overhead in a smooth banked turn!
      if (isPlane) {
        const orbitRadius = 68;
        const orbitAlt = 44;
        const groundY = sampleDrivableGroundY(playerX, playerZ, elevation, roads, chunkOffsetX, chunkOffsetZ);
        if (isOrbitingPlane || status === 'arrived') {
          status = 'arrived';
          isOrbitingPlane = true;
          orbitAngle += dt * 0.56;
          const targetX = playerX + Math.cos(orbitAngle) * orbitRadius;
          const targetZ = playerZ + Math.sin(orbitAngle) * orbitRadius;
          const tx = -Math.sin(orbitAngle);
          const tz = Math.cos(orbitAngle);
          x = THREE.MathUtils.damp(x, targetX, 6.0, dt);
          z = THREE.MathUtils.damp(z, targetZ, 6.0, dt);
          altitudeAboveGround = THREE.MathUtils.damp(altitudeAboveGround, orbitAlt, 3.0, dt);
          y = groundY + altitudeAboveGround;
          heading = Math.atan2(-tx, -tz);
          speedMps = 36;
          distanceMeters = Math.hypot(x - playerX, z - playerZ);
          etaSeconds = 0;
          group.position.set(x, y, z);
          group.rotation.y = heading;
          group.rotation.x = 0.02;
          group.rotation.z = 0.34; // realistic inward banked turn
          return snapshot();
        }

        const toDestX = playerX - x;
        const toDestZ = playerZ - z;
        const dist = Math.hypot(toDestX, toDestZ);
        distanceMeters = dist;
        if (dist <= orbitRadius + 8) {
          isOrbitingPlane = true;
          orbitAngle = Math.atan2(z - playerZ, x - playerX);
          status = 'arrived';
          etaSeconds = 0;
          return snapshot();
        }
        const desiredHeading = Math.atan2(-toDestX, -toDestZ);
        const hDiff = Math.atan2(Math.sin(desiredHeading - heading), Math.cos(desiredHeading - heading));
        heading += THREE.MathUtils.clamp(hDiff, -dt * 1.4, dt * 1.4);
        speedMps = 42;
        x += -Math.sin(heading) * speedMps * dt;
        z += -Math.cos(heading) * speedMps * dt;
        altitudeAboveGround = THREE.MathUtils.damp(altitudeAboveGround, orbitAlt, 2.5, dt);
        y = groundY + altitudeAboveGround;
        etaSeconds = Math.max(1, (dist - orbitRadius) / speedMps);
        group.position.set(x, y, z);
        group.rotation.y = heading;
        group.rotation.x = -0.04;
        group.rotation.z = THREE.MathUtils.clamp(hDiff * 1.4, -0.35, 0.35);
        return snapshot();
      }

      if (status === 'arrived') {
        distanceMeters = Math.hypot(x - playerX, z - playerZ);
        etaSeconds = 0;
        beaconPulse += dt * 4.2;
        beaconMesh.visible = true;
        const bScale = 1 + Math.sin(beaconPulse) * 0.16;
        beaconMesh.scale.set(bScale, 1, bScale);
        beaconMat.opacity = 0.45 + (Math.sin(beaconPulse) * 0.5 + 0.5) * 0.42;
        if (isHeli) {
          // Idle rotor spool gently on landing pad while waiting for pilot to board
          rotorSpin += dt * 7.5;
          activeRig.rotorMeshes?.forEach((m) => (m.rotation.y = rotorSpin));
          activeRig.tailRotorMeshes?.forEach((m) => (m.rotation.x = rotorSpin * 1.4));
        }
        return snapshot();
      }
      beaconMesh.visible = false;

      // Dynamically refine parking spot if player stays nearby
      const toDestX = arrivalTargetX - x;
      const toDestZ = arrivalTargetZ - z;
      const dist = Math.hypot(toDestX, toDestZ);
      distanceMeters = Math.hypot(playerX - x, playerZ - z);

      if (isHeli) {
        rotorSpin += dt * 26.0;
        activeRig.rotorMeshes?.forEach((m) => (m.rotation.y = rotorSpin));
        activeRig.tailRotorMeshes?.forEach((m) => (m.rotation.x = rotorSpin * 1.45));

        const targetHeading = dist > 2.5 ? Math.atan2(-toDestX, -toDestZ) : heading;
        const headingDiff = Math.atan2(Math.sin(targetHeading - heading), Math.cos(targetHeading - heading));
        heading += THREE.MathUtils.clamp(headingDiff, -dt * 1.9, dt * 1.9);

        if (dist > 7.0) {
          const desiredSpeed = Math.min(26.0, Math.max(7.0, dist * 0.48));
          speedMps = THREE.MathUtils.damp(speedMps, desiredSpeed, 4.5, dt);
          x += (toDestX / dist) * speedMps * dt;
          z += (toDestZ / dist) * speedMps * dt;
          const cruiseAlt = dist < 35 ? THREE.MathUtils.lerp(12, 48, dist / 35) : 48;
          altitudeAboveGround = THREE.MathUtils.damp(altitudeAboveGround, cruiseAlt, 3.2, dt);
        } else {
          // Hover directly over LZ and descend vertically to land
          speedMps = THREE.MathUtils.damp(speedMps, 0, 5.5, dt);
          if (dist > 0.35) {
            x += (toDestX / dist) * Math.min(dist, 4.0 * dt);
            z += (toDestZ / dist) * Math.min(dist, 4.0 * dt);
          }
          altitudeAboveGround = Math.max(0, altitudeAboveGround - 7.8 * dt);
          if (altitudeAboveGround <= 0.04) {
            altitudeAboveGround = 0;
            speedMps = 0;
            status = 'arrived';
          }
        }

        const groundY = sampleDrivableGroundY(x, z, elevation, roads, chunkOffsetX, chunkOffsetZ);
        y = groundY + altitudeAboveGround;
        etaSeconds = dist / 14 + altitudeAboveGround / 7.8;

        group.position.set(x, y, z);
        group.rotation.y = heading;
        group.rotation.x = THREE.MathUtils.damp(group.rotation.x, status === 'arrived' ? 0 : -0.14, 5, dt);
        group.rotation.z = THREE.MathUtils.damp(group.rotation.z, 0, 5, dt);
        return snapshot();
      }

      // Ground vehicle approach navigation
      if (dist <= 2.4) {
        speedMps = THREE.MathUtils.damp(speedMps, 0, 8.0, dt);
        if (speedMps < 0.25) {
          speedMps = 0;
          status = 'arrived';
        }
      } else {
        const desiredHeading = Math.atan2(-toDestX, -toDestZ);
        const hDiff = Math.atan2(Math.sin(desiredHeading - heading), Math.cos(desiredHeading - heading));
        heading += THREE.MathUtils.clamp(hDiff, -dt * 2.6, dt * 2.6);

        const targetSpeed = dist < 14 ? Math.max(3.5, dist * 0.65) : Math.min(16.5, spec.maxForwardSpeed * 0.72);
        speedMps = THREE.MathUtils.damp(speedMps, targetSpeed, 4.2, dt);

        const fwdX = -Math.sin(heading);
        const fwdZ = -Math.cos(heading);
        const nextX = x + fwdX * speedMps * dt;
        const nextZ = z + fwdZ * speedMps * dt;
        const col = resolveVehicleCollision(
          nextX,
          nextZ,
          heading,
          speedMps,
          spec.halfWidth,
          spec.halfLength,
          collisionIndex,
          chunkOffsetX,
          chunkOffsetZ,
          trafficColliders,
        );
        x = col.x;
        z = col.z;
        if (col.collided && dist < 18) {
          // Safely park cleanly right alongside nearest clear approach if obstacle sits directly between car & LZ
          status = 'arrived';
          speedMps = 0;
        }
      }

      y = sampleDrivableGroundY(x, z, elevation, roads, chunkOffsetX, chunkOffsetZ);
      wheelSpin -= (speedMps * dt) / Math.max(0.2, activeRig.wheelRadius);
      for (const w of activeRig.rollingMeshes) w.rotation.x = wheelSpin;
      activeRig.taillightMat.emissiveIntensity = status === 'arrived' ? 2.1 : 0.75;

      etaSeconds = status === 'arrived' ? 0 : Math.max(1, dist / Math.max(4, speedMps));
      group.position.set(x, y, z);
      group.rotation.set(0, heading, 0);
      return snapshot();
    },
    shiftOrigin: (dx, dz) => {
      x -= dx;
      z -= dz;
      arrivalTargetX -= dx;
      arrivalTargetZ -= dz;
      group.position.x = x;
      group.position.z = z;
    },
    getSnapshot: snapshot,
    claimVehicle: () => {
      if (!vehicleId || status === 'idle') return null;
      const res = { vehicleId, x, y, z, heading };
      reset();
      return res;
    },
    cancel: reset,
    dispose: () => {
      reset();
      beaconGeo.dispose();
      beaconMat.dispose();
    },
  };
}
