import assert from 'node:assert/strict';
import { AutoDriveController } from './autoDriveController';
import { NavGraph, planRouteAStar, planTurnaround } from './planner';
import { SpatialFailureMemory } from './spatialMemory';
import { PerceptionFrame } from './types';

function makeBaseFrame(overrides: Partial<PerceptionFrame> = {}): PerceptionFrame {
  return {
    frameId: 1,
    timestampSec: 10.0,
    pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 },
    kinematics: {
      speedMps: 12.0,
      vx: 12.0,
      vy: 0,
      accelerationMps2: 0,
      steeringAngleRad: 0,
      wheelRpm: 380,
      slipRatio: 0,
      collidedThisStep: false,
      grade: 0,
    },
    road: {
      laneCenterOffsetM: 0,
      laneHeadingErrorRad: 0,
      laneWidthM: 7.0,
      curvature: 0,
      confidence: 0.95,
      speedLimitMps: 16.0,
      isOneWay: false,
      isSchoolOrHazardZone: false,
      isDeadEnd: false,
      surfaceFriction: 0.9,
      grade: 0,
      leftBoundary: [],
      rightBoundary: [],
      tangentX: 1,
      tangentZ: 0,
      oncomingClear: true,
      visibilityMeters: 90,
    },
    obstacles: [],
    traffic: {
      light: 'green',
      lightDistanceM: 120,
      hasStopSign: false,
      stopSignDistanceM: 999,
      hasCrosswalk: false,
      crosswalkDistanceM: 999,
      pedestrianInCrosswalk: false,
      yieldMergePriority: false,
    },
    nav: {
      currentNodeId: 'A',
      currentEdgeId: 'E_AB',
      goalNodeId: 'D',
      remainingDistanceM: 250,
      offRoute: false,
      hasValidRoute: true,
    },
    sensors: {
      timestampSec: 10.0,
      localizationLost: false,
      visibility: 1.0,
      occlusion: 0,
      lidarOk: true,
      cameraOk: true,
      imuOk: true,
    },
    ...overrides,
  };
}

function testSuddenObstacleEmergencyBrake() {
  const ctrl = new AutoDriveController('REAL_WORLD_STRICT');
  const frame = makeBaseFrame({
    obstacles: [
      {
        id: 'ped-1',
        classification: 'pedestrian',
        isDynamic: true,
        x: 6.5,
        z: 0,
        halfLength: 0.4,
        halfWidth: 0.4,
        height: 1.7,
        relLongitudinalM: 6.5,
        relLateralM: 0,
        relVxMps: -12,
        relVzMps: 0,
        closingSpeedMps: 12,
        confidence: 0.98,
      },
    ],
  });
  const res = ctrl.step(frame, 0.05);
  assert.equal(res.command.throttle, 0, 'Throttle must cut to 0 on sudden obstacle');
  assert.ok(res.command.brake >= 0.85, 'Emergency brake must engage hard');
  assert.equal(res.command.targetSpeedMps, 0, 'Target speed must drop to 0');
}

function testDeadEndUTurn() {
  const ctrl = new AutoDriveController('GAME_SIM');
  const base = makeBaseFrame({
    kinematics: {
      speedMps: 0.8,
      vx: 0.8,
      vy: 0,
      accelerationMps2: 0,
      steeringAngleRad: 0,
      wheelRpm: 30,
      slipRatio: 0,
      collidedThisStep: false,
      grade: 0,
    },
    road: {
      ...makeBaseFrame().road,
      isDeadEnd: true,
      laneWidthM: 14.0, // wide road -> single smooth U-turn
    },
  });
  const widePlan = planTurnaround(14.0, ctrl.getConfig(), -1);
  assert.equal(widePlan.strategy, 'u_turn', 'Wide dead-end should use single U-turn');
  const res = ctrl.step(base, 0.1);
  assert.equal(res.command.mode, 'turnaround', 'Controller must enter turnaround mode at dead-end');
  assert.ok(res.command.hazards, 'Hazards should activate during turnaround');
}

function testRepeatedFrontObstacleEscalatesL2ToL3() {
  const ctrl = new AutoDriveController('GAME_ARCADE');
  const wallObs = [
    {
      id: 'wall-1',
      classification: 'barrier' as const,
      isDynamic: false,
      x: 3.2,
      z: 0,
      halfLength: 0.5,
      halfWidth: 2.0,
      height: 1.5,
      relLongitudinalM: 3.2,
      relLateralM: 0,
      relVxMps: 0,
      relVzMps: 0,
      closingSpeedMps: 0.2,
      confidence: 0.99,
    },
  ];
  let t = 0;
  let sawL2 = false;
  let sawL3 = false;
  let l2SteerSign = 0;
  let l3SteerSign = 0;
  const xPos = 0;

  // Phase 1: stuck until L2 engages
  for (let i = 0; i < 30; i++) {
    t += 0.1;
    ctrl.heartbeat(t);
    const f = makeBaseFrame({
      frameId: i,
      timestampSec: t,
      pose: { x: xPos, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 },
      kinematics: { ...makeBaseFrame().kinematics, speedMps: 0.05, vx: 0.05 },
      obstacles: wallObs,
      sensors: { ...makeBaseFrame().sensors, timestampSec: t },
    });
    const out = ctrl.step(f, 0.1);
    if (out.command.recoveryState === 'L2_REVERSE_ATTEMPT_1') {
      sawL2 = true;
      l2SteerSign = Math.sign(out.command.steering);
      break;
    }
  }
  assert.ok(sawL2, 'First stuck event must trigger L2_REVERSE_ATTEMPT_1');

  // Simulate reverse completing (>2.6s) returning to L0
  for (let i = 0; i < 35; i++) {
    t += 0.1;
    ctrl.heartbeat(t);
    const f = makeBaseFrame({
      frameId: 100 + i,
      timestampSec: t,
      pose: { x: xPos - i * 0.2, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 },
      kinematics: { ...makeBaseFrame().kinematics, speedMps: -2.0, vx: -2.0 },
      obstacles: wallObs,
      sensors: { ...makeBaseFrame().sensors, timestampSec: t },
    });
    const out = ctrl.step(f, 0.1);
    if (out.command.recoveryState === 'L0_NORMAL') break;
  }

  // Phase 2: drive back to SAME obstacle zone -> must escalate to L3 with opposite bias!
  for (let i = 0; i < 35; i++) {
    t += 0.1;
    ctrl.heartbeat(t);
    const f = makeBaseFrame({
      frameId: 200 + i,
      timestampSec: t,
      pose: { x: xPos, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 },
      kinematics: { ...makeBaseFrame().kinematics, speedMps: 0.05, vx: 0.05 },
      obstacles: wallObs,
      sensors: { ...makeBaseFrame().sensors, timestampSec: t },
    });
    const out = ctrl.step(f, 0.1);
    if (out.command.recoveryState === 'L3_ALTERNATE_REVERSE_AND_BIAS') {
      sawL3 = true;
      l3SteerSign = Math.sign(out.command.steering);
      break;
    }
  }
  assert.ok(sawL3, 'Repeat stuck at same spatial cell MUST escalate to L3_ALTERNATE_REVERSE_AND_BIAS');
  assert.notEqual(l3SteerSign, l2SteerSign, 'L3 must flip steering bias opposite to L2');
}

function testNarrowAlleyThreePointTurnAndReroute() {
  const ctrl = new AutoDriveController('GAME_SIM');
  const narrowPlan = planTurnaround(6.0, ctrl.getConfig(), 1);
  assert.equal(narrowPlan.strategy, 'three_point_turn', 'Narrow alley must produce 3-point turn');
  assert.equal(narrowPlan.steps.length, 3, '3-point turn must have 3 steps');
  assert.equal(narrowPlan.steps[1].reverse, true, 'Middle step must reverse with opposite steer');
  assert.ok(
    Math.sign(narrowPlan.steps[1].steer) === -Math.sign(narrowPlan.steps[0].steer),
    'Reverse step must invert steering lock',
  );

  // Also verify A* TTL-penalized rerouting avoids TEMP_BLOCKED edge
  const graph: NavGraph = {
    nodes: new Map([
      ['A', { id: 'A', x: 0, z: 0 }],
      ['B', { id: 'B', x: 50, z: 0 }],
      ['C', { id: 'C', x: 25, z: 30 }],
      ['D', { id: 'D', x: 100, z: 0 }],
    ]),
    adjacency: new Map([
      [
        'A',
        [
          { id: 'AB', from: 'A', to: 'B', lengthM: 50 },
          { id: 'AC', from: 'A', to: 'C', lengthM: 40 },
        ],
      ],
      ['B', [{ id: 'BD', from: 'B', to: 'D', lengthM: 50 }]],
      ['C', [{ id: 'CD', from: 'C', to: 'D', lengthM: 80 }]],
    ]),
  };
  const mem = new SpatialFailureMemory();
  const primary = planRouteAStar(graph, 'A', 'D', mem, 10);
  assert.deepEqual(primary?.edgeIds, ['AB', 'BD']);
  mem.markEdgeBlocked('AB', 10, 60, 1000);
  const detour = planRouteAStar(graph, 'A', 'D', mem, 12);
  assert.deepEqual(detour?.edgeIds, ['AC', 'CD'], 'A* must detour around TEMP_BLOCKED edge');
}

function testGpsAndLocalizationLossFailSafe() {
  let takeoverCalled = false;
  const ctrl = new AutoDriveController('REAL_WORLD_STRICT', undefined, {
    fallback: {
      onHumanTakeoverRequest: () => {
        takeoverCalled = true;
      },
    },
  });
  const lostFrame = makeBaseFrame({
    sensors: {
      timestampSec: 10.0,
      localizationLost: true,
      visibility: 0.9,
      occlusion: 0.1,
      lidarOk: true,
      cameraOk: true,
      imuOk: true,
    },
  });
  const res = ctrl.step(lostFrame, 0.05);
  assert.equal(res.command.mode, 'safe_hold', 'Localization loss must engage safe_hold');
  assert.equal(res.command.parkingBrake, true, 'Parking brake must engage on GPS loss');
  assert.equal(res.command.hazards, true, 'Hazards must engage on GPS loss');
  assert.equal(res.diagnostics.safety.failSafeTriggered, true);
  assert.equal(takeoverCalled, false); // Immediate safety stop; L5 takeover fires after exhausted recovery
}

export function runAllAutoDriveTests(): { passed: number; names: string[] } {
  const tests: [string, () => void][] = [
    ['Sudden obstacle emergency braking', testSuddenObstacleEmergencyBrake],
    ['Dead-end U-turn planning', testDeadEndUTurn],
    ['Repeated front obstacle L2->L3 opposite-bias escalation', testRepeatedFrontObstacleEscalatesL2ToL3],
    ['Narrow alley 3-point turn & TTL-penalized A* reroute', testNarrowAlleyThreePointTurnAndReroute],
    ['GPS/NavMesh localization loss fail-safe hold', testGpsAndLocalizationLossFailSafe],
  ];
  for (const [, fn] of tests) fn();
  return { passed: tests.length, names: tests.map(([n]) => n) };
}
