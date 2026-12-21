import {
  computeRearClearanceM,
  evaluateFrontierCorridors,
  planTurnaround,
  TurnaroundPlan,
} from './planner';
import { BreadcrumbTrail, SpatialFailureMemory } from './spatialMemory';
import {
  ActuatorCommand,
  AutoDriveConfig,
  DiagnosticSnapshot,
  IWorldFallbackHandler,
  Obstacle,
  PerceptionFrame,
  RecoveryStateId,
} from './types';

export interface RecoveryOverride {
  active: boolean;
  command?: ActuatorCommand;
  state: RecoveryStateId;
  stuckTimerSec: number;
  attemptCount: number;
  cycleCount: number;
  lastFailureHash: string | null;
  reason: string;
}

/**
 * Deterministic Escalating Recovery State Machine (`L0` -> `L5`):
 * - L0_NORMAL: Nominal driving.
 * - L1_YIELD_WAIT: Wait for dynamic obstacle to clear (optional horn in game).
 * - L2_REVERSE_ATTEMPT_1: Reverse safely along clear rear corridor, slight bias steer.
 * - L3_ALTERNATE_REVERSE_AND_BIAS: Repeat failure detected via SpatialFailureMemory!
 *   Reverse further OR run opposite-bias arc / 3-point turn away from recorded failure vector.
 * - L4_REROUTE_AND_SEARCH: Mark edge TEMP_BLOCKED (with TTL) and request alternate path search.
 * - L5_SAFE_HOLD: Game AI respawns to safe breadcrumb; Real World sets parking brake + hazards + takeover request.
 */
export class RecoveryStateMachine {
  private state: RecoveryStateId = 'L0_NORMAL';
  private stateEnteredAtSec = 0;
  private stuckTimerSec = 0;
  private attemptCount = 0;
  private cycleCount = 0;
  private phaseStartX = 0;
  private phaseStartZ = 0;
  private lastBiasSign: 1 | -1 = 1;
  private activeBiasSign: 1 | -1 = 1;
  private lastFailureHash: string | null = null;
  private collisionTimestamps: number[] = [];
  private activeTurnPlan: TurnaroundPlan | null = null;
  private turnStepIdx = 0;
  private turnStepDistM = 0;
  private turnStepStartSec = 0;
  private lastTurnX = 0;
  private lastTurnZ = 0;
  private fallbackInvoked = false;

  public getState(): RecoveryStateId {
    return this.state;
  }

  public getTelemetry(): {
    state: RecoveryStateId;
    stuckTimerSec: number;
    attemptCount: number;
    cycleCount: number;
    lastFailureHash: string | null;
  } {
    return {
      state: this.state,
      stuckTimerSec: this.stuckTimerSec,
      attemptCount: this.attemptCount,
      cycleCount: this.cycleCount,
      lastFailureHash: this.lastFailureHash,
    };
  }

  public reset(): void {
    this.state = 'L0_NORMAL';
    this.stateEnteredAtSec = 0;
    this.stuckTimerSec = 0;
    this.attemptCount = 0;
    this.cycleCount = 0;
    this.lastFailureHash = null;
    this.collisionTimestamps = [];
    this.activeTurnPlan = null;
    this.turnStepIdx = 0;
    this.fallbackInvoked = false;
  }

  public shiftOrigin(dx: number, dz: number): void {
    this.phaseStartX -= dx;
    this.phaseStartZ -= dz;
    this.lastTurnX -= dx;
    this.lastTurnZ -= dz;
  }

  public step(
    frame: PerceptionFrame,
    config: AutoDriveConfig,
    dt: number,
    intentActive: boolean,
    blockingObstacle: Obstacle | null,
    oscillationLocked: boolean,
    failureMemory: SpatialFailureMemory,
    breadcrumbs: BreadcrumbTrail,
    fallback?: IWorldFallbackHandler,
    buildDiagnostic?: () => DiagnosticSnapshot,
  ): RecoveryOverride {
    const rec = config.recovery;
    const now = frame.timestampSec;
    const speedAbs = Math.abs(frame.kinematics.speedMps);

    // Track collisions within rolling window W
    if (frame.kinematics.collidedThisStep) {
      this.collisionTimestamps.push(now);
    }
    this.collisionTimestamps = this.collisionTimestamps.filter(
      (t) => now - t <= rec.collisionWindowSec,
    );
    const repeatCollision = this.collisionTimestamps.length >= rec.collisionCountThreshold;

    // Dead-end triggers turnaround immediately when moving slowly
    if (this.state === 'L0_NORMAL' && frame.road.isDeadEnd && speedAbs < 2.2) {
      this.startTurnaround(frame, config, now, this.flipBias());
      return this.runTurnaroundStep(frame, config, now, 'Dead-end turnaround initiated');
    }

    // Active turnaround execution (U-turn or 3-point turn)
    if (this.activeTurnPlan && this.state === 'L3_ALTERNATE_REVERSE_AND_BIAS') {
      return this.runTurnaroundStep(frame, config, now, 'Executing multi-point turnaround');
    }

    // Update stuck timer in L0_NORMAL
    if (this.state === 'L0_NORMAL') {
      if (intentActive && speedAbs < rec.stuckSpeedEpsMps) {
        this.stuckTimerSec += dt;
      } else if (speedAbs > rec.stuckSpeedEpsMps * 2.2) {
        this.stuckTimerSec = Math.max(0, this.stuckTimerSec - dt * 1.6);
      }

      const stuckTriggered =
        this.stuckTimerSec >= rec.stuckDurationSec || repeatCollision || oscillationLocked;
      if (!stuckTriggered) {
        return {
          active: false,
          state: 'L0_NORMAL',
          stuckTimerSec: this.stuckTimerSec,
          attemptCount: this.attemptCount,
          cycleCount: this.cycleCount,
          lastFailureHash: this.lastFailureHash,
          reason: 'Nominal',
        };
      }

      const obsSig = blockingObstacle
        ? `${blockingObstacle.classification}:${Math.round(blockingObstacle.x / 4)}:${Math.round(blockingObstacle.z / 4)}`
        : oscillationLocked
          ? 'oscillation'
          : 'stuck';
      const memHit = failureMemory.getFailure(
        frame.pose.x,
        frame.pose.z,
        frame.pose.yaw,
        obsSig,
        now,
      );

      // Escalate straight to L3 if hitting the SAME spatial failure zone again after a reverse!
      if (memHit && memHit.attemptCount >= 1) {
        const updated = failureMemory.recordFailure(
          frame.pose.x,
          frame.pose.z,
          frame.pose.yaw,
          obsSig,
          now,
        );
        this.lastFailureHash = updated.hash;
        this.attemptCount = updated.attemptCount;
        this.activeBiasSign = updated.lastBiasSign;
        this.lastBiasSign = updated.lastBiasSign;
        this.enterState('L3_ALTERNATE_REVERSE_AND_BIAS', frame, now);
        if (frame.road.laneWidthM < config.vehicle.minTurningRadiusM * 2.2) {
          this.startTurnaround(frame, config, now, this.activeBiasSign);
        }
      } else if (blockingObstacle?.isDynamic) {
        this.enterState('L1_YIELD_WAIT', frame, now);
      } else {
        const recEntry = failureMemory.recordFailure(
          frame.pose.x,
          frame.pose.z,
          frame.pose.yaw,
          obsSig,
          now,
          this.lastBiasSign,
        );
        this.lastFailureHash = recEntry.hash;
        this.attemptCount = recEntry.attemptCount;
        this.activeBiasSign = recEntry.lastBiasSign;
        this.enterState('L2_REVERSE_ATTEMPT_1', frame, now);
      }
      this.stuckTimerSec = 0;
    }

    const elapsed = now - this.stateEnteredAtSec;
    const distFromStart = Math.hypot(
      frame.pose.x - this.phaseStartX,
      frame.pose.z - this.phaseStartZ,
    );
    const rearClearance = computeRearClearanceM(
      frame.obstacles,
      config.vehicle.widthM * 0.5,
      14,
    );

    // State handlers
    if (this.state === 'L1_YIELD_WAIT') {
      if (!blockingObstacle && speedAbs < 0.2 && elapsed > 0.6) {
        this.enterState('L0_NORMAL', frame, now);
        return this.inactive('Dynamic obstacle cleared');
      }
      if (elapsed >= rec.l1WaitTimeoutSec) {
        const obsSig = blockingObstacle
          ? `${blockingObstacle.classification}:${Math.round(blockingObstacle.x / 4)}:${Math.round(blockingObstacle.z / 4)}`
          : 'yield_timeout';
        const fRec = failureMemory.recordFailure(
          frame.pose.x,
          frame.pose.z,
          frame.pose.yaw,
          obsSig,
          now,
          this.flipBias(),
        );
        this.lastFailureHash = fRec.hash;
        this.attemptCount = fRec.attemptCount;
        this.activeBiasSign = fRec.lastBiasSign;
        this.enterState('L2_REVERSE_ATTEMPT_1', frame, now);
      } else {
        return this.override(
          frame,
          config,
          {
            throttle: 0,
            brake: 0.8,
            steering: 0,
            steeringAngleRad: 0,
            reverse: false,
            parkingBrake: false,
            hazards: false,
            horn: rec.allowHornOnYield && elapsed > 1.2 && elapsed < 1.65,
            targetSpeedMps: 0,
            mode: 'yield',
            recoveryState: 'L1_YIELD_WAIT',
            reason: `L1 wait for dynamic obstacle (${elapsed.toFixed(1)}s/${rec.l1WaitTimeoutSec.toFixed(1)}s)`,
          },
        );
      }
    }

    if (this.state === 'L2_REVERSE_ATTEMPT_1') {
      const done = distFromStart >= rec.l2ReverseDistM || elapsed >= rec.l2ReverseTimeoutSec;
      const rearBlocked = rearClearance < rec.rearSafeClearanceM;
      if (rearBlocked) {
        // Cannot reverse safely — escalate immediately to L3 opposite bias / reroute
        this.activeBiasSign = this.flipBias();
        this.enterState('L4_REROUTE_AND_SEARCH', frame, now);
      } else if (done) {
        this.enterState('L0_NORMAL', frame, now);
        return this.inactive('L2 reverse complete — re-attempting forward');
      } else {
        const frontier = evaluateFrontierCorridors(
          frame.pose,
          frame.obstacles,
          frame.sectorClearances,
          failureMemory,
          now,
          this.activeBiasSign,
        );
        // Steering-lock reversal mapping: to swing nose toward frontier bias while reversing, steer opposite
        const steerTarget = -frontier.biasSign * 0.42;
        return this.override(frame, config, {
          throttle: 0.48,
          brake: 0,
          steering: steerTarget,
          steeringAngleRad: steerTarget * config.vehicle.maxSteerAngleRad,
          reverse: true,
          parkingBrake: false,
          hazards: true,
          horn: false,
          targetSpeedMps: Math.min(config.speed.maxReverseSpeedMps, 2.8),
          mode: 'reverse_recovery',
          recoveryState: 'L2_REVERSE_ATTEMPT_1',
          reason: `L2 reverse (${distFromStart.toFixed(1)}m / ${rec.l2ReverseDistM}m, rear ${rearClearance.toFixed(1)}m)`,
        });
      }
    }

    if (this.state === 'L3_ALTERNATE_REVERSE_AND_BIAS') {
      const done = distFromStart >= rec.l3ReverseDistM || elapsed >= rec.l3ReverseTimeoutSec;
      const rearBlocked = rearClearance < rec.rearSafeClearanceM;
      if (rearBlocked || done) {
        this.enterState('L4_REROUTE_AND_SEARCH', frame, now);
      } else {
        // Reverse wider with enforced opposite steering bias away from failure vector
        const revSteer = -this.activeBiasSign * 0.72;
        return this.override(frame, config, {
          throttle: 0.52,
          brake: 0,
          steering: revSteer,
          steeringAngleRad: revSteer * config.vehicle.maxSteerAngleRad,
          reverse: true,
          parkingBrake: false,
          hazards: true,
          horn: false,
          targetSpeedMps: Math.min(config.speed.maxReverseSpeedMps, 2.4),
          mode: 'reverse_recovery',
          recoveryState: 'L3_ALTERNATE_REVERSE_AND_BIAS',
          reason: `L3 opposite-bias reverse (${this.activeBiasSign > 0 ? 'R' : 'L'} bias, ${distFromStart.toFixed(1)}m)`,
        });
      }
    }

    if (this.state === 'L4_REROUTE_AND_SEARCH') {
      // Mark failing road edge TEMP_BLOCKED with TTL so A* reroutes around it
      if (frame.nav.currentEdgeId) {
        failureMemory.markEdgeBlocked(frame.nav.currentEdgeId, now, rec.l4BlockTtlSec, 1500);
      }
      if (elapsed < 0.05 || !this.fallbackInvoked) {
        this.fallbackInvoked = true;
        fallback?.onRerouteRequested?.(frame.nav.currentEdgeId, frame.pose);
      }

      this.cycleCount += 1;
      this.fallbackInvoked = false;
      if (this.cycleCount >= rec.maxCycles) {
        this.enterState('L5_SAFE_HOLD', frame, now);
      } else {
        const frontier = evaluateFrontierCorridors(
          frame.pose,
          frame.obstacles,
          frame.sectorClearances,
          failureMemory,
          now,
          this.activeBiasSign,
        );
        if (frontier.clearanceM > 5.0 && elapsed >= 1.2) {
          this.enterState('L0_NORMAL', frame, now);
          return this.inactive('L4 reroute selected new corridor');
        }
        return this.override(frame, config, {
          throttle: 0.35,
          brake: 0,
          steering: frontier.biasSign * 0.65,
          steeringAngleRad: frontier.biasSign * 0.65 * config.vehicle.maxSteerAngleRad,
          reverse: false,
          parkingBrake: false,
          hazards: true,
          horn: false,
          targetSpeedMps: config.speed.creepSpeedMps,
          mode: 'reroute_search',
          recoveryState: 'L4_REROUTE_AND_SEARCH',
          reason: `L4 reroute cycle ${this.cycleCount}/${rec.maxCycles}`,
        });
      }
    }

    // L5_SAFE_HOLD / RECOVERY_FAILED
    if (!this.fallbackInvoked) {
      this.fallbackInvoked = true;
      const snap = buildDiagnostic?.();
      if (rec.isRealWorldSafetyMode) {
        if (snap) fallback?.onHumanTakeoverRequest?.(snap);
      } else {
        const safePose = breadcrumbs.getLastSafeJunction();
        if (safePose) {
          fallback?.onRespawnToBreadcrumb?.(safePose);
        } else if (snap) {
          fallback?.onMissionFallback?.('Recovery cycles exhausted', snap);
        }
      }
    }

    return this.override(frame, config, {
      throttle: 0,
      brake: 1.0,
      steering: 0,
      steeringAngleRad: 0,
      reverse: false,
      parkingBrake: true,
      hazards: true,
      horn: false,
      targetSpeedMps: 0,
      mode: 'safe_hold',
      recoveryState: 'L5_SAFE_HOLD',
      reason: rec.isRealWorldSafetyMode
        ? 'L5 SAFE_HOLD: Parking brake + hazards + takeover requested'
        : 'L5 SAFE_HOLD: Max cycles reached (respawn/fallback)',
    });
  }

  private startTurnaround(
    frame: PerceptionFrame,
    config: AutoDriveConfig,
    nowSec: number,
    bias: 1 | -1,
  ): void {
    this.activeTurnPlan = planTurnaround(Math.max(4.5, frame.road.laneWidthM * 2), config, bias);
    this.turnStepIdx = 0;
    this.turnStepDistM = 0;
    this.turnStepStartSec = nowSec;
    this.lastTurnX = frame.pose.x;
    this.lastTurnZ = frame.pose.z;
    this.enterState('L3_ALTERNATE_REVERSE_AND_BIAS', frame, nowSec);
  }

  private runTurnaroundStep(
    frame: PerceptionFrame,
    config: AutoDriveConfig,
    nowSec: number,
    label: string,
  ): RecoveryOverride {
    const plan = this.activeTurnPlan;
    if (!plan || this.turnStepIdx >= plan.steps.length) {
      this.activeTurnPlan = null;
      this.enterState('L0_NORMAL', frame, nowSec);
      return this.inactive('Turnaround completed');
    }

    const step = plan.steps[this.turnStepIdx];
    const moved = Math.hypot(frame.pose.x - this.lastTurnX, frame.pose.z - this.lastTurnZ);
    this.lastTurnX = frame.pose.x;
    this.lastTurnZ = frame.pose.z;
    this.turnStepDistM += moved;

    const rearBlocked =
      step.reverse &&
      computeRearClearanceM(frame.obstacles, config.vehicle.widthM * 0.5, 10) <
        config.recovery.rearSafeClearanceM;

    if (
      rearBlocked ||
      this.turnStepDistM >= step.targetDistM ||
      nowSec - this.turnStepStartSec >= step.maxDurationSec
    ) {
      this.turnStepIdx += 1;
      this.turnStepDistM = 0;
      this.turnStepStartSec = nowSec;
      if (this.turnStepIdx >= plan.steps.length) {
        this.activeTurnPlan = null;
        this.enterState('L0_NORMAL', frame, nowSec);
        return this.inactive(`${plan.strategy} completed`);
      }
    }

    const cur = plan.steps[this.turnStepIdx];
    return this.override(frame, config, {
      throttle: 0.45,
      brake: 0,
      steering: cur.steer,
      steeringAngleRad: cur.steer * config.vehicle.maxSteerAngleRad,
      reverse: cur.reverse,
      parkingBrake: false,
      hazards: true,
      horn: false,
      targetSpeedMps: cur.reverse
        ? Math.min(config.speed.maxReverseSpeedMps, 2.2)
        : Math.min(config.speed.creepSpeedMps, 3.2),
      mode: 'turnaround',
      recoveryState: 'L3_ALTERNATE_REVERSE_AND_BIAS',
      reason: `${label} (${plan.strategy}: ${cur.phase})`,
    });
  }

  private enterState(next: RecoveryStateId, frame: PerceptionFrame, nowSec: number): void {
    this.state = next;
    this.stateEnteredAtSec = nowSec;
    this.phaseStartX = frame.pose.x;
    this.phaseStartZ = frame.pose.z;
    this.fallbackInvoked = false;
  }

  private flipBias(): 1 | -1 {
    this.lastBiasSign = this.lastBiasSign === 1 ? -1 : 1;
    return this.lastBiasSign;
  }

  private inactive(reason: string): RecoveryOverride {
    return {
      active: false,
      state: this.state,
      stuckTimerSec: this.stuckTimerSec,
      attemptCount: this.attemptCount,
      cycleCount: this.cycleCount,
      lastFailureHash: this.lastFailureHash,
      reason,
    };
  }

  private override(_frame: PerceptionFrame, _config: AutoDriveConfig, command: ActuatorCommand): RecoveryOverride {
    return {
      active: true,
      command,
      state: this.state,
      stuckTimerSec: this.stuckTimerSec,
      attemptCount: this.attemptCount,
      cycleCount: this.cycleCount,
      lastFailureHash: this.lastFailureHash,
      reason: command.reason,
    };
  }
}
