import { normalizeAngle } from '../planner';
import {
  AutoDrive3DConfig,
  ParkingMode,
  ParkingPhase,
  ParkingSlot,
  ParkingStatus,
  SensorRigScanResult,
  World3DRigidBodyState,
} from './types';

export interface ParkingControlOutput {
  active: boolean;
  steering: number;
  throttle: number;
  brake: number;
  reverse: boolean;
  parkingBrake: boolean;
  gearLockP: boolean;
  mirrorFold: boolean;
  hazards: boolean;
  indicators: 'off' | 'left' | 'right' | 'hazard';
  doneChime: boolean;
  status: ParkingStatus;
}

/**
 * Auto-Parking & Service-Bay Orchestrator.
 * Supports: PARALLEL, PERPENDICULAR_FORWARD, PERPENDICULAR_REVERSE, ANGLED,
 * GARAGE_BAY, FUEL_OR_CHARGE_BAY, UNPARK_EXIT, and EMERGENCY_PULLOVER.
 *
 * Includes full lot workflow:
 *   LOT_APPROACH -> LANE_SEARCH -> VALIDATING_SLOT -> POSITIONING ->
 *   ALIGN_PASS (multi-pass Reeds-Shepp-style pull-forward/reverse) ->
 *   FINAL_SETTLE (P lock, mirror fold, hazards) -> SERVICING -> UNPARKING -> MERGING.
 */
export class AutoParkingController {
  private phase: ParkingPhase = 'IDLE';
  private mode: ParkingMode | null = null;
  private slot: ParkingSlot | null = null;
  private passCount = 0;
  private serviceTimerSec = 0;
  private reverseSubPhase = true;
  private subPhaseDistM = 0;
  private lastPos: { x: number; z: number } | null = null;
  private reason = 'Idle';
  private doneChimeSent = false;

  public start(mode: ParkingMode, slot: ParkingSlot): void {
    this.mode = mode;
    this.slot = slot;
    this.phase = mode === 'UNPARK_EXIT' ? 'UNPARKING' : 'VALIDATING_SLOT';
    this.passCount = 0;
    this.serviceTimerSec = 0;
    this.reverseSubPhase = mode === 'PARALLEL' || mode === 'PERPENDICULAR_REVERSE';
    this.subPhaseDistM = 0;
    this.lastPos = null;
    this.doneChimeSent = false;
    this.reason = `Started ${mode} workflow for slot ${slot.id}`;
  }

  public cancel(): void {
    this.phase = 'IDLE';
    this.mode = null;
    this.slot = null;
    this.passCount = 0;
    this.serviceTimerSec = 0;
    this.reason = 'Cancelled';
  }

  public getStatus(cfg: AutoDrive3DConfig): ParkingStatus {
    const dur = Math.max(0.1, this.slot?.serviceDurationSec ?? 4.0);
    return {
      phase: this.phase,
      mode: this.mode,
      targetSlotId: this.slot?.id ?? null,
      passCount: this.passCount,
      maxPasses: cfg.parking.maxPasses,
      complete: this.phase === 'COMPLETE',
      aborted: this.phase === 'ABORTED_PULLOVER',
      serviceProgress: this.phase === 'SERVICING' ? Math.min(1, this.serviceTimerSec / dur) : this.phase === 'COMPLETE' ? 1 : 0,
      reason: this.reason,
    };
  }

  public validateSlot(slot: ParkingSlot, rb: World3DRigidBodyState, cfg: AutoDrive3DConfig): { valid: boolean; reason: string } {
    if (slot.occupied) return { valid: false, reason: 'Slot already occupied' };
    if (slot.intrusionDetected) return { valid: false, reason: 'Dynamic intrusion detected in slot' };
    if (slot.slopeDeg > cfg.parking.maxSlopeDeg) return { valid: false, reason: `Slot slope too steep (${slot.slopeDeg.toFixed(1)} deg)` };
    if (slot.heightClearanceM < rb.vehicleHeightM + cfg.physics3d.overheadMinMarginM) {
      return { valid: false, reason: 'Insufficient garage overhead clearance' };
    }
    const minLen = cfg.base.vehicle.lengthM + cfg.parking.lengthMarginM;
    const minWid = cfg.base.vehicle.widthM + cfg.parking.widthMarginM;
    if (slot.lengthM < minLen) return { valid: false, reason: `Slot too short (${slot.lengthM.toFixed(2)}m < ${minLen.toFixed(2)}m)` };
    if (slot.widthM < minWid) return { valid: false, reason: `Slot too narrow (${slot.widthM.toFixed(2)}m < ${minWid.toFixed(2)}m)` };
    if (slot.doorSwingClearLeftM < cfg.parking.doorSwingMinM && slot.doorSwingClearRightM < cfg.parking.doorSwingMinM) {
      return { valid: false, reason: 'Door swing clearance blocked on both sides' };
    }
    if (!slot.exitPathClear) return { valid: false, reason: 'Slot exit path blocked' };
    return { valid: true, reason: 'Slot validated' };
  }

  public step(
    rb: World3DRigidBodyState,
    scan: SensorRigScanResult,
    cfg: AutoDrive3DConfig,
    dt: number,
  ): ParkingControlOutput {
    const inactive: ParkingControlOutput = {
      active: false,
      steering: 0,
      throttle: 0,
      brake: 0,
      reverse: false,
      parkingBrake: false,
      gearLockP: false,
      mirrorFold: false,
      hazards: false,
      indicators: 'off',
      doneChime: false,
      status: this.getStatus(cfg),
    };
    if (this.phase === 'IDLE' || !this.slot || !this.mode) return inactive;

    if (this.lastPos) {
      this.subPhaseDistM += Math.hypot(rb.position.x - this.lastPos.x, rb.position.z - this.lastPos.z);
    }
    this.lastPos = { x: rb.position.x, z: rb.position.z };

    const slot = this.slot;
    const dx = slot.center.x - rb.position.x;
    const dz = slot.center.z - rb.position.z;
    const dist = Math.hypot(dx, dz);
    const yawErr = normalizeAngle(slot.yawRad - rb.eulerRad.yaw);
    const speed = Math.hypot(rb.linearVelocity.x, rb.linearVelocity.z);
    const creepThrottle = Math.min(0.45, Math.max(0.18, (cfg.parking.creepSpeedMps - speed) * 0.25 + 0.16));
    const hillHoldBrake = rb.eulerRad.pitch > 0.04 && speed < 0.15 ? 0.25 : 0;

    // 1. Validate slot & handle dynamic intrusion / blocked bay -> ABORTED_PULLOVER
    if (this.phase === 'VALIDATING_SLOT') {
      const check = this.validateSlot(slot, rb, cfg);
      if (!check.valid) {
        this.phase = 'ABORTED_PULLOVER';
        this.reason = `Aborted to emergency pullover: ${check.reason}`;
      } else {
        this.phase = this.mode === 'EMERGENCY_PULLOVER' ? 'FINAL_SETTLE' : 'POSITIONING';
        this.reason = `Validated ${this.mode}; positioning vehicle`;
      }
    }

    if (slot.intrusionDetected && (this.phase === 'POSITIONING' || this.phase === 'ALIGN_PASS')) {
      this.phase = 'ABORTED_PULLOVER';
      this.reason = 'Dynamic intrusion entered bay; executing safe pullover';
    }

    if (this.phase === 'ABORTED_PULLOVER') {
      return {
        active: true,
        steering: 0,
        throttle: 0,
        brake: 1.0,
        reverse: false,
        parkingBrake: true,
        gearLockP: true,
        mirrorFold: false,
        hazards: true,
        indicators: 'hazard',
        doneChime: false,
        status: this.getStatus(cfg),
      };
    }

    // 2. Positioning pass (approach staging point alongside/in front of bay)
    if (this.phase === 'POSITIONING') {
      if (dist <= 3.6 && this.mode === 'PARALLEL') {
        this.phase = 'ALIGN_PASS';
        this.passCount = 1;
        this.reverseSubPhase = true;
        this.subPhaseDistM = 0;
        this.reason = `Parallel park pass 1/${cfg.parking.maxPasses}`;
      } else if (dist <= 2.2) {
        this.phase = 'ALIGN_PASS';
        this.passCount = 1;
        this.reverseSubPhase = this.mode === 'PERPENDICULAR_REVERSE';
        this.subPhaseDistM = 0;
        this.reason = `Aligning into ${this.mode} bay (pass 1/${cfg.parking.maxPasses})`;
      } else {
        const targetYaw = Math.atan2(dx, dz);
        const steer = Math.max(-1, Math.min(1, normalizeAngle(targetYaw - rb.eulerRad.yaw) * 1.4));
        return {
          active: true,
          steering: steer,
          throttle: creepThrottle,
          brake: hillHoldBrake,
          reverse: false,
          parkingBrake: false,
          gearLockP: false,
          mirrorFold: false,
          hazards: false,
          indicators: steer >= 0 ? 'right' : 'left',
          doneChime: false,
          status: this.getStatus(cfg),
        };
      }
    }

    // 3. Multi-pass Reeds-Shepp-style geometric alignment (parallel / perpendicular / angled / garage / service bay)
    if (this.phase === 'ALIGN_PASS') {
      const aligned = dist <= cfg.parking.positionTolM && Math.abs(yawErr) <= cfg.parking.yawTolRad;
      if (aligned) {
        this.phase = 'FINAL_SETTLE';
        this.reason = 'Aligned inside bay; securing vehicle (P + mirror fold)';
      } else if (this.passCount > cfg.parking.maxPasses) {
        this.phase = 'ABORTED_PULLOVER';
        this.reason = `Exceeded MAX_PARKING_PASSES (${cfg.parking.maxPasses}); falling back to pullover`;
      } else {
        // Flip sub-phase when proximity hits critical limit or travel leg completes
        const frontBlocked = scan.proximity.some((p) => p.zone.startsWith('front') && p.critical);
        const rearBlocked = scan.proximity.some((p) => p.zone.startsWith('rear') && p.critical);
        const legDone = this.subPhaseDistM >= (this.mode === 'PARALLEL' ? 2.4 : 2.8);

        if ((this.reverseSubPhase && rearBlocked) || (!this.reverseSubPhase && frontBlocked) || legDone) {
          this.reverseSubPhase = !this.reverseSubPhase;
          this.subPhaseDistM = 0;
          this.passCount += 1;
          this.reason = `Re-align pass ${this.passCount}/${cfg.parking.maxPasses} (${this.reverseSubPhase ? 'reverse' : 'forward'})`;
          if (this.passCount > cfg.parking.maxPasses) {
            this.phase = 'ABORTED_PULLOVER';
            this.reason = `Exceeded MAX_PARKING_PASSES (${cfg.parking.maxPasses}); safe pullover`;
            return this.step(rb, scan, cfg, 0);
          }
        }

        // Parallel S-curve steer bias alternates opposite sign on pull-forward vs reverse
        const baseBias = Math.abs(yawErr) > 0.08 ? Math.sign(yawErr) : dist > 0.6 ? 1 : 0;
        const steer = this.mode === 'PARALLEL'
          ? (this.reverseSubPhase ? -0.78 * (baseBias || 1) : 0.62 * (baseBias || 1))
          : Math.max(-0.85, Math.min(0.85, yawErr * (this.reverseSubPhase ? -1.8 : 1.8)));

        return {
          active: true,
          steering: steer,
          throttle: creepThrottle * 0.85,
          brake: hillHoldBrake,
          reverse: this.reverseSubPhase,
          parkingBrake: false,
          gearLockP: false,
          mirrorFold: false,
          hazards: false,
          indicators: slot.center.x >= rb.position.x ? 'right' : 'left',
          doneChime: false,
          status: this.getStatus(cfg),
        };
      }
    }

    // 4. Final settle: Parking brake, P gear lock, mirror fold, hazard blink, chime
    if (this.phase === 'FINAL_SETTLE') {
      const emitChime = !this.doneChimeSent;
      this.doneChimeSent = true;
      if (this.mode === 'FUEL_OR_CHARGE_BAY' && (slot.serviceDurationSec ?? 0) > 0) {
        this.phase = 'SERVICING';
        this.serviceTimerSec = 0;
        this.reason = `Servicing at ${slot.serviceType ?? 'bay'}`;
      } else {
        this.phase = 'COMPLETE';
        this.reason = `Parked (${this.mode}) in ${this.passCount} pass(es)`;
      }
      return {
        active: true,
        steering: 0,
        throttle: 0,
        brake: 1.0,
        reverse: false,
        parkingBrake: true,
        gearLockP: true,
        mirrorFold: true,
        hazards: true,
        indicators: 'hazard',
        doneChime: emitChime,
        status: this.getStatus(cfg),
      };
    }

    // 5. Service bay dwell (refuel/recharge/wait) then auto-unpark
    if (this.phase === 'SERVICING') {
      this.serviceTimerSec += dt;
      const dur = Math.max(0.1, slot.serviceDurationSec ?? 4.0);
      if (this.serviceTimerSec >= dur) {
        this.phase = 'UNPARKING';
        this.subPhaseDistM = 0;
        this.reason = 'Service complete; unparking safely';
      }
      return {
        active: true,
        steering: 0,
        throttle: 0,
        brake: 1.0,
        reverse: false,
        parkingBrake: true,
        gearLockP: true,
        mirrorFold: true,
        hazards: true,
        indicators: 'hazard',
        doneChime: false,
        status: this.getStatus(cfg),
      };
    }

    // 6. Unpark & merge safely back onto lane
    if (this.phase === 'UNPARKING') {
      if (this.subPhaseDistM >= 4.2) {
        this.phase = 'COMPLETE';
        this.reason = 'Unparked & merged safely';
      }
      return {
        active: true,
        steering: -0.45,
        throttle: creepThrottle,
        brake: 0,
        reverse: this.subPhaseDistM < 1.8 && this.mode !== 'FUEL_OR_CHARGE_BAY',
        parkingBrake: false,
        gearLockP: false,
        mirrorFold: false,
        hazards: false,
        indicators: 'left',
        doneChime: false,
        status: this.getStatus(cfg),
      };
    }

    return {
      active: this.phase === 'COMPLETE',
      steering: 0,
      throttle: 0,
      brake: 1.0,
      reverse: false,
      parkingBrake: true,
      gearLockP: true,
      mirrorFold: true,
      hazards: true,
      indicators: 'hazard',
      doneChime: false,
      status: this.getStatus(cfg),
    };
  }
}
