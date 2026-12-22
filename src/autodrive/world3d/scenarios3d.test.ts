import assert from 'node:assert/strict';
import {
  AutoDrive3DRuntime,
  EnvironmentContext3D,
  IWorld3DPhysicsQuery,
  ParkingSlot,
  PlayerInput3D,
  RayHit3D,
  SurfaceMaterialTag,
  World3DRigidBodyState,
} from './index';

function makeRb(overrides: Partial<World3DRigidBodyState> = {}): World3DRigidBodyState {
  return {
    vehicleId: 'ego_1',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    forward: { x: 0, y: 0, z: 1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    eulerRad: { yaw: 0, pitch: 0, roll: 0 },
    linearVelocity: { x: 0, y: 0, z: 8 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    centerOfMassHeightM: 0.62,
    trackWidthM: 1.65,
    vehicleHeightM: 1.55,
    steeringAngleRad: 0,
    wheels: [
      { id: 'FL', grounded: true, rpm: 320, slipRatio: 0.04, suspensionCompression: 0.4, surface: 'asphalt', punctured: false, wear: 0.1 },
      { id: 'FR', grounded: true, rpm: 320, slipRatio: 0.04, suspensionCompression: 0.4, surface: 'asphalt', punctured: false, wear: 0.1 },
      { id: 'RL', grounded: true, rpm: 320, slipRatio: 0.05, suspensionCompression: 0.4, surface: 'asphalt', punctured: false, wear: 0.1 },
      { id: 'RR', grounded: true, rpm: 320, slipRatio: 0.05, suspensionCompression: 0.4, surface: 'asphalt', punctured: false, wear: 0.1 },
    ],
    collidedThisStep: false,
    impactImpulseN: 0,
    trailerAttached: false,
    trailerArticulationRad: 0,
    trailerJackknifeRisk: 0,
    ...overrides,
  };
}

function makeEnv(overrides: Partial<EnvironmentContext3D> = {}): EnvironmentContext3D {
  return {
    isNight: false,
    fogDensity: 0,
    rainIntensity: 0,
    glareIntensity: 0,
    oncomingHighBeamDetected: false,
    oncomingVehicleDistanceM: null,
    emergencyVehicleApproaching: false,
    emergencyVehicleDirection: 'none',
    inRoundabout: false,
    inConstructionZone: false,
    inOneLaneBridge: false,
    tailgaterClose: false,
    gnssDropout: false,
    tollGateClosed: false,
    tollGateDistanceM: null,
    ambientTempC: 24,
    hasNearestServiceStation: { id: 'station_1', x: 120, y: 0, z: 40, type: 'fuel' },
    ...overrides,
  };
}

function makePlayer(overrides: Partial<PlayerInput3D> = {}): PlayerInput3D {
  return {
    throttle: 0,
    brake: 0,
    steering: 0,
    toggleAutoDrivePressed: false,
    timestampSec: 1,
    ...overrides,
  };
}

const NO_HIT: RayHit3D = {
  hit: false,
  distanceM: 99,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 1, z: 0 },
  tag: 'none',
};

function makePhysics(opts?: {
  groundHit?: (originZ: number) => RayHit3D;
  obstacleHit?: (dirX: number, dirZ: number) => RayHit3D;
  boxHit?: RayHit3D;
  surface?: SurfaceMaterialTag;
}): IWorld3DPhysicsQuery {
  const surface = opts?.surface ?? 'asphalt';
  return {
    raycast: (origin, dir, _maxDist, mask) => {
      if (mask === 'ground') {
        if (opts?.groundHit) return opts.groundHit(origin.z);
        return { hit: true, distanceM: 1.2, point: { x: origin.x, y: 0, z: origin.z }, normal: { x: 0, y: 1, z: 0 }, tag: 'ground', surface };
      }
      if (opts?.obstacleHit) return opts.obstacleHit(dir.x, dir.z);
      return NO_HIT;
    },
    boxSweep: () => opts?.boxHit ?? NO_HIT,
    sampleTerrainHeight: () => ({ y: 0, normal: { x: 0, y: 1, z: 0 }, surface, valid: true }),
  };
}

const BASE_NAV = {
  currentNodeId: 'n1',
  currentEdgeId: 'e1',
  goalNodeId: 'n9',
  remainingDistanceM: 180,
  offRoute: false,
  hasValidRoute: true,
};

const BASE_TRAFFIC = {
  light: 'none' as const,
  lightDistanceM: 99,
  hasStopSign: false,
  stopSignDistanceM: 99,
  hasCrosswalk: false,
  crosswalkDistanceM: 99,
  pedestrianInCrosswalk: false,
  yieldMergePriority: false,
};

const BASE_VEHICLE_STATE = {
  fuelLevel: 0.75,
  batterySoc: 0.8,
  isElectric: false,
  engineTempC: 90,
  damageLevel: 0,
  brakeFault: false,
  steeringFault: false,
  passengersSeated: 1,
};

function testRampAndCliffEdge(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_SIM');
  const physics = makePhysics({
    groundHit: (originZ) =>
      originZ > 6
        ? { hit: true, distanceM: 6.5, point: { x: 0, y: -5.3, z: originZ }, normal: { x: 0, y: 1, z: 0 }, tag: 'cliff', surface: 'dirt' }
        : { hit: true, distanceM: 1.2, point: { x: 0, y: 0, z: originZ }, normal: { x: 0, y: 0.92, z: -0.39 }, tag: 'ramp', surface: 'ramp' },
  });
  const out = rt.step({
    rb: makeRb(),
    physics,
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1.0,
    dt: 0.05,
  });
  assert.equal(out.scan.cliffDetectedAhead, true, 'Must detect cliff drop ahead');
  assert.equal(out.scan.rampDetectedAhead, true, 'Must detect ramp ahead');
  assert.equal(out.command.powertrain.brake, 1.0, 'Must emergency brake before cliff');
  assert.equal(out.command.lighting.hazardsOn, true, 'Must enable hazards before cliff');
}

function testDeadEndThreePointTurn(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_ARCADE');
  const physics = makePhysics({
    obstacleHit: (dx, dz) =>
      dz > 0.6
        ? { hit: true, distanceM: 2.5, point: { x: dx * 2, y: 0.6, z: 2.5 }, normal: { x: 0, y: 0, z: -1 }, tag: 'barrier', objectId: 'deadend_wall' }
        : NO_HIT,
  });
  let state = 'L0_NORMAL';
  for (let i = 0; i < 90; i++) {
    const out = rt.step({
      rb: makeRb({ linearVelocity: { x: 0, y: 0, z: 0 } }),
      physics,
      road: { isDeadEnd: true },
      nav: BASE_NAV,
      traffic: BASE_TRAFFIC,
      env: makeEnv(),
      player: makePlayer(),
      vehicleState: BASE_VEHICLE_STATE,
      timestampSec: 1 + i * 0.1,
      dt: 0.1,
    });
    state = out.command.recoveryState;
    if (state === 'L2_REVERSE_ATTEMPT_1' || state === 'L3_ALTERNATE_REVERSE_AND_BIAS' || state === 'L4_REROUTE_AND_SEARCH') {
      break;
    }
  }
  assert.ok(
    state === 'L2_REVERSE_ATTEMPT_1' || state === 'L3_ALTERNATE_REVERSE_AND_BIAS' || state === 'L4_REROUTE_AND_SEARCH',
    `Dead-end must trigger recovery/turnaround, got ${state}`,
  );
}

function testRepeatedObstacleEscalates(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_ARCADE');
  const physics = makePhysics({
    obstacleHit: (_dx, dz) =>
      dz > 0.75
        ? { hit: true, distanceM: 2.2, point: { x: 0, y: 0.6, z: 2.2 }, normal: { x: 0, y: 0, z: -1 }, tag: 'barrier', objectId: 'repeat_wall' }
        : NO_HIT,
  });
  let sawL2 = false;
  let sawL3 = false;
  for (let i = 0; i < 160; i++) {
    const out = rt.step({
      rb: makeRb({ linearVelocity: { x: 0, y: 0, z: 0 }, collidedThisStep: i % 15 === 0 }),
      physics,
      road: {},
      nav: BASE_NAV,
      traffic: BASE_TRAFFIC,
      env: makeEnv(),
      player: makePlayer(),
      vehicleState: BASE_VEHICLE_STATE,
      timestampSec: 1 + i * 0.1,
      dt: 0.1,
    });
    if (out.command.recoveryState === 'L2_REVERSE_ATTEMPT_1') sawL2 = true;
    if (out.command.recoveryState === 'L3_ALTERNATE_REVERSE_AND_BIAS') {
      sawL3 = true;
      break;
    }
  }
  assert.equal(sawL2, true, 'Must enter L2_REVERSE_ATTEMPT_1 on repeated obstacle');
  assert.equal(sawL3, true, 'Must escalate to L3_ALTERNATE_REVERSE_AND_BIAS');
}

function testHeadOnNarrowAlleyDeadlock(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_SIM');
  const out = rt.step({
    rb: makeRb({ vehicleId: 'car_b', linearVelocity: { x: 0, y: 0, z: 3 } }),
    physics: makePhysics(),
    road: { laneWidthM: 2.0 },
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: { ...BASE_VEHICLE_STATE, priorityClass: 'civilian', corridorWidthM: 3.4, distanceToPulloutM: 4 },
    v2vPeers: [
      {
        vehicleId: 'amb_1',
        priorityClass: 'emergency',
        position: { x: 0, y: 0, z: 12 },
        yawRad: Math.PI,
        speedMps: 4,
        slopeGrade: 0.02,
        distanceToPulloutM: 18,
        corridorWidthM: 3.4,
        inIntersectionOrChokepoint: true,
        intent: 'emergency',
      },
    ],
    timestampSec: 2,
    dt: 0.05,
  });
  assert.equal(out.gizmos.deadlockOwnerId, 'amb_1', 'Emergency vehicle must win V2V deadlock');
  assert.equal(out.command.powertrain.throttle, 0, 'Yielding vehicle must cut throttle');
  assert.ok(out.command.powertrain.brake >= 0.75, 'Yielding vehicle must brake firmly');
}

function testOverheadClearance(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_SIM');
  const physics = makePhysics({
    boxHit: { hit: true, distanceM: 6, point: { x: 0, y: 1.9, z: 6 }, normal: { x: 0, y: -1, z: 0 }, tag: 'bridge_overhead', objectId: 'low_bridge' },
  });
  const out = rt.step({
    rb: makeRb({ vehicleHeightM: 3.1 }),
    physics,
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1,
    dt: 0.05,
  });
  assert.equal(out.scan.overheadBlocked, true, 'Must detect low overhead bridge clearance');
  assert.equal(out.command.powertrain.brake, 1.0, 'Must brake hard before low bridge');
  assert.equal(out.gizmos.overheadWarning, true, 'Debug gizmo must flag overhead warning');
}

function testNavMeshDisconnect(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_SIM');
  const out = rt.step({
    rb: makeRb(),
    physics: makePhysics(),
    road: {},
    nav: { ...BASE_NAV, hasValidRoute: false, offRoute: true },
    traffic: BASE_TRAFFIC,
    env: makeEnv({ gnssDropout: true }),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1,
    dt: 0.05,
  });
  assert.equal(out.command.recoveryState, 'L5_SAFE_HOLD', 'NavMesh/GNSS loss must enter L5_SAFE_HOLD');
  assert.equal(out.command.powertrain.parkingBrake, true, 'Must engage parking brake on localization loss');
}

function testTightParallelParkRealign(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_ARCADE');
  const slot: ParkingSlot = {
    id: 'par_1',
    mode: 'PARALLEL',
    center: { x: 0.1, y: 0, z: 0.1 },
    yawRad: 0.04,
    lengthM: 6.2,
    widthM: 2.7,
    heightClearanceM: 4.5,
    slopeDeg: 1.5,
    occupied: false,
    intrusionDetected: false,
    doorSwingClearLeftM: 0.8,
    doorSwingClearRightM: 0.8,
    exitPathClear: true,
  };
  rt.startParking('PARALLEL', slot);
  // First step validates & enters POSITIONING -> ALIGN_PASS
  let out = rt.step({
    rb: makeRb({ position: { x: 1.4, y: 0, z: 2.0 }, eulerRad: { yaw: 0.35, pitch: 0, roll: 0 }, linearVelocity: { x: 0, y: 0, z: 0 } }),
    physics: makePhysics(),
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1,
    dt: 0.1,
  });
  assert.equal(out.parking.phase, 'ALIGN_PASS', 'Must begin parallel align pass');
  // Snap close to aligned target -> settles in P gear with mirror fold & hazards
  out = rt.step({
    rb: makeRb({ position: { x: 0.1, y: 0, z: 0.1 }, eulerRad: { yaw: 0.04, pitch: 0, roll: 0 }, linearVelocity: { x: 0, y: 0, z: 0 } }),
    physics: makePhysics(),
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1.2,
    dt: 0.1,
  });
  assert.equal(out.parking.complete, true, 'Parallel park must complete cleanly');
  assert.equal(out.command.powertrain.gear, 'P', 'Must lock P gear when parked');
  assert.equal(out.command.cabin.mirrorsFolded, true, 'Must fold mirrors when parked');
  assert.equal(out.command.lighting.hazardsOn, true, 'Must blink hazards on park complete');
}

function testBlockedSlotPullover(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_SIM');
  const blockedSlot: ParkingSlot = {
    id: 'blk_1',
    mode: 'PERPENDICULAR_REVERSE',
    center: { x: 0, y: 0, z: 5 },
    yawRad: 0,
    lengthM: 6,
    widthM: 3,
    heightClearanceM: 4,
    slopeDeg: 1,
    occupied: false,
    intrusionDetected: true,
    doorSwingClearLeftM: 1,
    doorSwingClearRightM: 1,
    exitPathClear: true,
  };
  rt.startParking('PERPENDICULAR_REVERSE', blockedSlot);
  const out = rt.step({
    rb: makeRb({ linearVelocity: { x: 0, y: 0, z: 0 } }),
    physics: makePhysics(),
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1,
    dt: 0.1,
  });
  assert.equal(out.parking.aborted, true, 'Intruded slot must abort parking');
  assert.equal(out.command.mode, 'emergency_pullover', 'Must fall back to emergency pullover');
  assert.equal(out.command.powertrain.parkingBrake, true, 'Pullover must engage parking brake');
}

function testOncomingAutoDip(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_SIM');
  const out = rt.step({
    rb: makeRb(),
    physics: makePhysics(),
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv({ isNight: true, oncomingHighBeamDetected: true, oncomingVehicleDistanceM: 75 }),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1,
    dt: 0.05,
  });
  assert.equal(out.command.lighting.autoDipActive, true, 'Auto-dip must activate for oncoming night traffic');
  assert.equal(out.command.lighting.highBeamOn, false, 'High beams must drop');
  assert.equal(out.command.lighting.lowBeamOn, true, 'Low beams must stay on');
}

function testEmergencyVehicleYield(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_ARCADE');
  const out = rt.step({
    rb: makeRb({ linearVelocity: { x: 0, y: 0, z: 12 } }),
    physics: makePhysics(),
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv({ emergencyVehicleApproaching: true, emergencyVehicleDirection: 'rear' }),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1,
    dt: 0.05,
  });
  assert.equal(out.command.mode, 'emergency_pullover', 'Must enter emergency pullover mode');
  assert.equal(out.command.lighting.indicators, 'right', 'Must signal right while yielding');
  assert.ok(out.command.targetSpeedMps <= 2.5, 'Must slow sharply to yield corridor');
}

function testLowFuelStationReroute(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_ARCADE');
  const out = rt.step({
    rb: makeRb(),
    physics: makePhysics(),
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: { ...BASE_VEHICLE_STATE, fuelLevel: 0.09 },
    timestampSec: 1,
    dt: 0.05,
  });
  assert.equal(out.command.hooks.requestFuelStationReroute, true, 'Must request fuel station reroute when fuel low');
  assert.ok(out.telemetry.dtcs.includes('P0460_LOW_FUEL'), 'Must emit low fuel DTC');
}

function testMudRocking(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_ARCADE');
  const mudWheels = makeRb().wheels.map((w) => ({ ...w, surface: 'mud' as SurfaceMaterialTag, slipRatio: 0.85, rpm: 450 }));
  const physics = makePhysics({ surface: 'mud' });
  const out1 = rt.step({
    rb: makeRb({ wheels: mudWheels, linearVelocity: { x: 0, y: 0, z: 0.1 } }),
    physics,
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1.0,
    dt: 0.2,
  });
  assert.equal(out1.telemetry.mudTrapped, true, 'Must detect mud wheelspin trap');
  assert.equal(out1.command.powertrain.diffLockEngaged, true, 'Must engage diff-lock in mud');
  assert.equal(out1.command.powertrain.tcsEnabled, false, 'Must disable TCS for rocking pulse');
  assert.ok(out1.command.audioVfx.some((e) => e.type === 'mud_spray'), 'Must emit mud_spray VFX event');

  // Advance past rockCycleSec to verify D <-> R rocking alternation
  let flippedToReverse = false;
  for (let i = 1; i <= 10; i++) {
    const o = rt.step({
      rb: makeRb({ wheels: mudWheels, linearVelocity: { x: 0, y: 0, z: 0.1 } }),
      physics,
      road: {},
      nav: BASE_NAV,
      traffic: BASE_TRAFFIC,
      env: makeEnv(),
      player: makePlayer(),
      vehicleState: BASE_VEHICLE_STATE,
      timestampSec: 1.0 + i * 0.2,
      dt: 0.2,
    });
    if (o.command.powertrain.gear === 'R') {
      flippedToReverse = true;
      break;
    }
  }
  assert.equal(flippedToReverse, true, 'Mud rocking must alternate to reverse gear');
}

function testPlayerOverrideHandoffAndPersistence(): void {
  const rt = new AutoDrive3DRuntime('GAME_3D_SIM');
  // Normal auto tick
  rt.step({
    rb: makeRb(),
    physics: makePhysics(),
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer(),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1.0,
    dt: 0.05,
  });

  // Instant player brake override
  const overridden = rt.step({
    rb: makeRb(),
    physics: makePhysics(),
    road: {},
    nav: BASE_NAV,
    traffic: BASE_TRAFFIC,
    env: makeEnv(),
    player: makePlayer({ brake: 0.85, steering: -0.4 }),
    vehicleState: BASE_VEHICLE_STATE,
    timestampSec: 1.1,
    dt: 0.05,
  });
  assert.equal(overridden.handoff.mode, 'COOLDOWN', 'Player brake override must enter COOLDOWN');
  assert.equal(overridden.handoff.autoBlendWeight, 0, 'Override must immediately hand 100% control to player');
  assert.equal(overridden.command.mode, 'manual_override', 'Command mode must reflect manual override');

  // Verify flight recorder JSON export & save/load roundtrip
  const recJson = rt.getFlightRecorder().exportJson('test_export');
  const parsed = JSON.parse(recJson) as { sampleCount: number };
  assert.ok(parsed.sampleCount >= 1, 'Flight recorder must export recorded samples');

  const saved = rt.saveState('ego_1', 1.2);
  assert.ok(saved !== null && saved.version === 1, 'Persistence must serialize state snapshot');
  if (saved) rt.loadState(saved);
}

export function runAllAutoDrive3DTests(): { passed: number; names: string[] } {
  const tests: [string, () => void][] = [
    ['Ramp & cliff edge detection + emergency brake', testRampAndCliffEdge],
    ['Dead-end 3-point turn / recovery trigger', testDeadEndThreePointTurn],
    ['Repeated obstacle after reverse L2->L3 escalation', testRepeatedObstacleEscalates],
    ['Head-on narrow-alley V2V deadlock resolution', testHeadOnNarrowAlleyDeadlock],
    ['Overhead bridge clearance hard stop', testOverheadClearance],
    ['NavMesh / GNSS disconnect L5 fail-safe hold', testNavMeshDisconnect],
    ['Tight parallel park with re-align pass & P lock', testTightParallelParkRealign],
    ['Blocked slot intrusion abort to pullover', testBlockedSlotPullover],
    ['Oncoming night vehicle auto-dip high beams', testOncomingAutoDip],
    ['Emergency vehicle right pull-over & yield', testEmergencyVehicleYield],
    ['Low-fuel station reroute & DTC emission', testLowFuelStationReroute],
    ['Mud wheelspin trap diff-lock & D/R rocking', testMudRocking],
    ['Player override handoff + recorder + save/load', testPlayerOverrideHandoffAndPersistence],
  ];

  for (const [, fn] of tests) fn();
  return { passed: tests.length, names: tests.map(([name]) => name) };
}
