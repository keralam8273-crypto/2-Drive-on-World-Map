import {
  AutoDrive3DConfig,
  FlightRecorderSample,
  HandoffMode,
  HandoffState,
  PlayerInput3D,
  SaveLoadSnapshot,
  VehicleActuatorCommand,
  VehicleTelemetry,
} from './types';
import { DiagnosticSnapshot, EgoPose, PerceptionFrame, RecoveryStateId } from '../types';
import { BreadcrumbTrail, SpatialFailureMemory } from '../spatialMemory';

/**
 * Shared Control Manual <-> Auto-Drive Handoff Manager.
 * - Instant player override whenever brake/steer exceeds threshold.
 * - Smooth torque/steer blending on toggle transitions.
 * - Configurable re-engage cooldown after manual override.
 */
export class SharedControlHandoff {
  private mode: HandoffMode = 'AUTO';
  private blendWeight = 1.0; // 0 = full manual, 1 = full auto
  private cooldownRemainingSec = 0;
  private reason = 'Auto-drive engaged';

  public reset(startAuto = true): void {
    this.mode = startAuto ? 'AUTO' : 'MANUAL';
    this.blendWeight = startAuto ? 1 : 0;
    this.cooldownRemainingSec = 0;
    this.reason = startAuto ? 'Auto-drive engaged' : 'Manual control active';
  }

  public getState(): HandoffState {
    return {
      mode: this.mode,
      autoBlendWeight: this.blendWeight,
      overrideTriggered: this.mode === 'BLENDING_TO_MANUAL' || this.mode === 'COOLDOWN',
      cooldownRemainingSec: this.cooldownRemainingSec,
      reason: this.reason,
    };
  }

  public step(
    player: PlayerInput3D,
    cfg: AutoDrive3DConfig,
    dt: number,
  ): HandoffState {
    if (this.cooldownRemainingSec > 0) {
      this.cooldownRemainingSec = Math.max(0, this.cooldownRemainingSec - dt);
      if (this.cooldownRemainingSec === 0 && this.mode === 'COOLDOWN') {
        this.mode = 'MANUAL';
        this.reason = 'Cooldown complete; ready to re-engage auto-drive';
      }
    }

    const brakeOverride = player.brake >= cfg.handoff.brakeOverrideThreshold;
    const steerOverride = Math.abs(player.steering) >= cfg.handoff.steerOverrideThreshold;
    const isAutoActive = this.mode === 'AUTO' || this.mode === 'BLENDING_TO_AUTO';

    // Instant override on player brake/steer threshold
    if (isAutoActive && (brakeOverride || steerOverride)) {
      this.mode = 'COOLDOWN';
      this.blendWeight = 0;
      this.cooldownRemainingSec = cfg.handoff.reengageCooldownSec;
      this.reason = brakeOverride
        ? 'Player brake override -> immediate manual control'
        : 'Player steering override -> immediate manual control';
      return this.getState();
    }

    // Explicit toggle button
    if (player.toggleAutoDrivePressed) {
      if (isAutoActive) {
        this.mode = 'BLENDING_TO_MANUAL';
        this.reason = 'Blending to manual control';
      } else if (this.cooldownRemainingSec <= 0) {
        this.mode = 'BLENDING_TO_AUTO';
        this.reason = 'Blending to auto-drive';
      } else {
        this.reason = `Cannot re-engage yet (${this.cooldownRemainingSec.toFixed(1)}s cooldown)`;
      }
    }

    if (this.mode === 'BLENDING_TO_MANUAL') {
      const rate = dt / Math.max(0.05, cfg.handoff.blendToManualSec);
      this.blendWeight = Math.max(0, this.blendWeight - rate);
      if (this.blendWeight <= 0.001) {
        this.blendWeight = 0;
        this.mode = 'MANUAL';
        this.reason = 'Manual control active';
      }
    } else if (this.mode === 'BLENDING_TO_AUTO') {
      const rate = dt / Math.max(0.05, cfg.handoff.blendToAutoSec);
      this.blendWeight = Math.min(1, this.blendWeight + rate);
      if (this.blendWeight >= 0.999) {
        this.blendWeight = 1;
        this.mode = 'AUTO';
        this.reason = 'Auto-drive engaged';
      }
    }

    return this.getState();
  }

  /**
   * Smoothly blends auto-drive command with player input using current blend weight.
   */
  public blendCommand(autoCmd: VehicleActuatorCommand, player: PlayerInput3D): VehicleActuatorCommand {
    const w = this.blendWeight;
    if (w >= 0.999) return autoCmd;

    const wm = 1 - w;
    return {
      ...autoCmd,
      steering: autoCmd.steering * w + player.steering * wm,
      steeringAngleRad: (autoCmd.steering * w + player.steering * wm) * 0.58,
      mode: w <= 0.01 ? 'manual_override' : autoCmd.mode,
      powertrain: {
        ...autoCmd.powertrain,
        throttle: autoCmd.powertrain.throttle * w + player.throttle * wm,
        brake: autoCmd.powertrain.brake * w + player.brake * wm,
      },
      reason: w <= 0.01 ? this.reason : `${autoCmd.reason} [blend ${(w * 100).toFixed(0)}%]`,
    };
  }
}

/**
 * Rolling Black-Box Flight Recorder (last 15-30s ring buffer).
 * Exportable as JSON on crash, rollover, or stuck escalation.
 */
export class FlightRecorder {
  private readonly buffer: FlightRecorderSample[] = [];
  private readonly maxSamples: number;
  private readonly minIntervalSec: number;
  private lastSampleSec = -Infinity;

  constructor(retentionSec = 20, sampleHz = 10) {
    this.maxSamples = Math.max(30, Math.ceil(retentionSec * sampleHz));
    this.minIntervalSec = 1 / Math.max(1, sampleHz);
  }

  public record(
    frame: PerceptionFrame,
    recoveryState: RecoveryStateId,
    command: VehicleActuatorCommand,
    telemetry: VehicleTelemetry,
    diagnostics: DiagnosticSnapshot | null,
  ): void {
    if (frame.timestampSec - this.lastSampleSec < this.minIntervalSec) return;
    this.lastSampleSec = frame.timestampSec;

    this.buffer.push({
      timestampSec: frame.timestampSec,
      frame,
      recoveryState,
      activePathLength: frame.nav.plannedPath?.length ?? 0,
      command,
      telemetry,
      diagnostics,
    });
    if (this.buffer.length > this.maxSamples) {
      this.buffer.shift();
    }
  }

  public getSamples(): readonly FlightRecorderSample[] {
    return this.buffer;
  }

  public exportJson(reason = 'manual_export'): string {
    return JSON.stringify(
      {
        exportedAtSec: this.buffer[this.buffer.length - 1]?.timestampSec ?? 0,
        reason,
        sampleCount: this.buffer.length,
        samples: this.buffer,
      },
      null,
      2,
    );
  }

  public clear(): void {
    this.buffer.length = 0;
    this.lastSampleSec = -Infinity;
  }
}

/**
 * Save/Load serialization for route progress, blocked-edge TTLs,
 * spatial failure memory, breadcrumbs, energy, damage, and tire wear.
 */
export class AutoDrivePersistence {
  public static serialize(params: {
    savedAtSec: number;
    vehicleId: string;
    profile: SaveLoadSnapshot['profile'];
    pose: EgoPose;
    telemetry: VehicleTelemetry;
    routeGoalNodeId: string | null;
    remainingDistanceM: number;
    failureMemory: SpatialFailureMemory;
    breadcrumbs: BreadcrumbTrail;
  }): SaveLoadSnapshot {
    // Extract internal maps safely via JSON-friendly helper accessors if exposed, else snapshot stats
    const rawMem = params.failureMemory as unknown as {
      records?: Map<string, SaveLoadSnapshot['failureCells'][number]>;
      blockedEdges?: Map<string, SaveLoadSnapshot['blockedEdges'][number]>;
    };
    const rawCrumbs = params.breadcrumbs as unknown as {
      crumbs?: SaveLoadSnapshot['breadcrumbs'];
    };

    return {
      version: 1,
      savedAtSec: params.savedAtSec,
      vehicleId: params.vehicleId,
      profile: params.profile,
      pose: { ...params.pose },
      fuelLevel: params.telemetry.fuelLevel,
      batterySoc: params.telemetry.batterySoc,
      damageLevel: params.telemetry.damageLevel,
      tireWearAvg: params.telemetry.tireWearAvg,
      dtcs: [...params.telemetry.dtcs],
      routeGoalNodeId: params.routeGoalNodeId,
      remainingDistanceM: params.remainingDistanceM,
      blockedEdges: rawMem.blockedEdges ? Array.from(rawMem.blockedEdges.values()).map((b) => ({ ...b })) : [],
      failureCells: rawMem.records ? Array.from(rawMem.records.values()).map((f) => ({ ...f })) : [],
      breadcrumbs: rawCrumbs.crumbs ? rawCrumbs.crumbs.map((c) => ({ ...c })) : [],
    };
  }

  public static restoreMemory(
    snapshot: SaveLoadSnapshot,
    failureMemory: SpatialFailureMemory,
    breadcrumbs: BreadcrumbTrail,
  ): void {
    failureMemory.clear();
    breadcrumbs.clear();

    const rawMem = failureMemory as unknown as {
      records?: Map<string, SaveLoadSnapshot['failureCells'][number]>;
      blockedEdges?: Map<string, SaveLoadSnapshot['blockedEdges'][number]>;
    };
    if (rawMem.records) {
      for (const rec of snapshot.failureCells) rawMem.records.set(rec.hash, { ...rec });
    }
    if (rawMem.blockedEdges) {
      for (const edge of snapshot.blockedEdges) rawMem.blockedEdges.set(edge.id, { ...edge });
    }
    for (const c of snapshot.breadcrumbs) {
      breadcrumbs.push(c, c.timestampSec, c.isJunction);
    }
  }
}
