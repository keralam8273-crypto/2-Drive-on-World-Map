import * as THREE from 'three';

export interface PlayerCharacterHandle {
  group: THREE.Group;
  state: {
    x: number;
    y: number;
    z: number;
    heading: number;
    speedMps: number;
    stridePhase: number;
  };
  placeAt: (x: number, z: number, heading: number, groundY: number) => void;
  shiftOrigin: (dx: number, dz: number) => void;
  updateAnimation: (dt: number, movingSpeedMps: number) => void;
  dispose: () => void;
}

export function createPlayerCharacter(): PlayerCharacterHandle {
  const group = new THREE.Group();
  group.name = 'PlayerWalkerCharacter';

  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  const track = <T extends THREE.BufferGeometry | THREE.Material>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const skinMat = track(new THREE.MeshStandardMaterial({ color: 0xd99b66, roughness: 0.65, metalness: 0.04 }));
  const hairMat = track(new THREE.MeshStandardMaterial({ color: 0x1e1b18, roughness: 0.85 }));
  const jacketMat = track(new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.58, metalness: 0.12 }));
  const shirtMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 }));
  const pantsMat = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.82 }));
  const shoeMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.75 }));

  // Feet sit cleanly at y = 0; hip pivot sits at y = 0.84
  const legGeom = track(new THREE.BoxGeometry(0.18, 0.74, 0.2));
  const shoeGeom = track(new THREE.BoxGeometry(0.2, 0.12, 0.3));
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.12, 0.84, 0);
  const leftLeg = new THREE.Mesh(legGeom, pantsMat);
  leftLeg.position.set(0, -0.37, 0);
  leftLeg.castShadow = true;
  const leftShoe = new THREE.Mesh(shoeGeom, shoeMat);
  leftShoe.position.set(0, -0.78, -0.04);
  leftLegPivot.add(leftLeg, leftShoe);

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.12, 0.84, 0);
  const rightLeg = new THREE.Mesh(legGeom, pantsMat);
  rightLeg.position.set(0, -0.37, 0);
  rightLeg.castShadow = true;
  const rightShoe = new THREE.Mesh(shoeGeom, shoeMat);
  rightShoe.position.set(0, -0.78, -0.04);
  rightLegPivot.add(rightLeg, rightShoe);
  group.add(leftLegPivot, rightLegPivot);

  // Torso jacket + collar
  const torso = new THREE.Mesh(track(new THREE.BoxGeometry(0.46, 0.62, 0.26)), jacketMat);
  torso.position.set(0, 1.16, 0);
  torso.castShadow = true;
  group.add(torso);

  const shirtStrip = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 0.52, 0.28)), shirtMat);
  shirtStrip.position.set(0, 1.18, -0.01);
  group.add(shirtStrip);

  // Arms swinging from shoulders
  const armGeom = track(new THREE.BoxGeometry(0.14, 0.56, 0.16));
  const handGeom = track(new THREE.SphereGeometry(0.075, 8, 8));

  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.31, 1.42, 0);
  const leftArm = new THREE.Mesh(armGeom, jacketMat);
  leftArm.position.set(0, -0.24, 0);
  leftArm.castShadow = true;
  const leftHand = new THREE.Mesh(handGeom, skinMat);
  leftHand.position.set(0, -0.54, 0);
  leftArmPivot.add(leftArm, leftHand);

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.31, 1.42, 0);
  const rightArm = new THREE.Mesh(armGeom, jacketMat);
  rightArm.position.set(0, -0.24, 0);
  rightArm.castShadow = true;
  const rightHand = new THREE.Mesh(handGeom, skinMat);
  rightHand.position.set(0, -0.54, 0);
  rightArmPivot.add(rightArm, rightHand);
  group.add(leftArmPivot, rightArmPivot);

  // Head & hair cap
  const head = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 0.3, 0.28)), skinMat);
  head.position.set(0, 1.66, 0);
  head.castShadow = true;
  group.add(head);

  const hair = new THREE.Mesh(track(new THREE.BoxGeometry(0.3, 0.12, 0.3)), hairMat);
  hair.position.set(0, 1.81, 0.01);
  group.add(hair);

  const state = {
    x: 0,
    y: 0.2,
    z: 0,
    heading: 0,
    speedMps: 0,
    stridePhase: 0,
  };

  return {
    group,
    state,
    placeAt: (x, z, heading, groundY) => {
      state.x = x;
      state.y = groundY;
      state.z = z;
      state.heading = heading;
      state.speedMps = 0;
      group.position.set(x, groundY, z);
      group.rotation.set(0, heading, 0);
    },
    shiftOrigin: (dx, dz) => {
      state.x -= dx;
      state.z -= dz;
      group.position.x = state.x;
      group.position.z = state.z;
    },
    updateAnimation: (dt, movingSpeedMps) => {
      state.speedMps = movingSpeedMps;
      const absSpeed = Math.abs(movingSpeedMps);
      if (absSpeed > 0.12) {
        state.stridePhase += dt * absSpeed * 2.45;
        const swing = Math.sin(state.stridePhase) * Math.min(0.7, absSpeed * 0.16);
        leftLegPivot.rotation.x = swing;
        rightLegPivot.rotation.x = -swing;
        leftArmPivot.rotation.x = -swing * 0.78;
        rightArmPivot.rotation.x = swing * 0.78;
        group.position.set(state.x, state.y + Math.abs(Math.cos(state.stridePhase)) * 0.04, state.z);
      } else {
        leftLegPivot.rotation.x = THREE.MathUtils.damp(leftLegPivot.rotation.x, 0, 12, dt);
        rightLegPivot.rotation.x = THREE.MathUtils.damp(rightLegPivot.rotation.x, 0, 12, dt);
        leftArmPivot.rotation.x = THREE.MathUtils.damp(leftArmPivot.rotation.x, 0, 12, dt);
        rightArmPivot.rotation.x = THREE.MathUtils.damp(rightArmPivot.rotation.x, 0, 12, dt);
        group.position.set(state.x, state.y, state.z);
      }
      group.rotation.set(0, state.heading, 0);
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
