import { cloneAutoDriveConfig } from '../configs';
import { AutoDrive3DConfig, Profile3DId } from './types';

/**
 * Phase 2 + Phase 3 tunable 3D presets (`GAME_3D_ARCADE`, `GAME_3D_SIM`).
 */
export const DEFAULT_AUTO_DRIVE_3D_CONFIGS: Record<Profile3DId, AutoDrive3DConfig> = {
  GAME_3D_ARCADE: {
    id: 'GAME_3D_ARCADE',
    base: cloneAutoDriveConfig('GAME_ARCADE'),
    physics3d: {
      fixedTimestepSec: 1 / 60,
      maxSubsteps: 4,
      airborneMinGroundedWheels: 2,
      rolloverTiltWarnDeg: 22,
      rolloverTiltHardDeg: 34,
      cgRolloverFactor: 1.0,
      maxClimbSlopeDeg: 30,
      cliffDropThresholdM: 2.0,
      overheadMinMarginM: 0.45,
    },
    sensors3d: {
      groundRayRangeM: 12,
      bumperFanAnglesDeg: [-55, -35, -18, 0, 18, 35, 55],
      bumperFanRangeM: 22,
      proximityCriticalM: 1.0,
      proximityWarnM: 2.6,
      lod0DistanceM: 45,
      lod1DistanceM: 120,
      lodTickHz: [30, 15, 5],
    },
    parking: {
      maxPasses: 5,
      creepSpeedMps: 2.2,
      lengthMarginM: 0.85,
      widthMarginM: 0.45,
      doorSwingMinM: 0.45,
      maxSlopeDeg: 14,
      positionTolM: 0.35,
      yawTolRad: 0.12,
    },
    convoy: {
      safeTimeGapSec: 1.6,
      minStandstillGapM: 4.0,
      cutInDampingGain: 0.85,
    },
    handoff: {
      brakeOverrideThreshold: 0.25,
      steerOverrideThreshold: 0.22,
      blendToAutoSec: 0.65,
      blendToManualSec: 0.22,
      reengageCooldownSec: 1.8,
    },
    energy: {
      lowFuelThreshold: 0.16,
      lowBatteryThreshold: 0.16,
      overheatWarnC: 108,
      overheatDerateC: 118,
      autoDipMinDistM: 110,
    },
    mudRocking: {
      slipTriggerRatio: 0.62,
      speedStuckMps: 0.6,
      rockCycleSec: 1.1,
    },
    recorder: {
      retentionSec: 20,
      sampleHz: 10,
    },
  },

  GAME_3D_SIM: {
    id: 'GAME_3D_SIM',
    base: cloneAutoDriveConfig('GAME_SIM'),
    physics3d: {
      fixedTimestepSec: 1 / 60,
      maxSubsteps: 6,
      airborneMinGroundedWheels: 3,
      rolloverTiltWarnDeg: 16,
      rolloverTiltHardDeg: 26,
      cgRolloverFactor: 1.25,
      maxClimbSlopeDeg: 22,
      cliffDropThresholdM: 1.35,
      overheadMinMarginM: 0.7,
    },
    sensors3d: {
      groundRayRangeM: 16,
      bumperFanAnglesDeg: [-65, -45, -28, -14, 0, 14, 28, 45, 65],
      bumperFanRangeM: 28,
      proximityCriticalM: 1.3,
      proximityWarnM: 3.2,
      lod0DistanceM: 65,
      lod1DistanceM: 160,
      lodTickHz: [60, 20, 8],
    },
    parking: {
      maxPasses: 6,
      creepSpeedMps: 1.35,
      lengthMarginM: 1.15,
      widthMarginM: 0.6,
      doorSwingMinM: 0.65,
      maxSlopeDeg: 10,
      positionTolM: 0.22,
      yawTolRad: 0.08,
    },
    convoy: {
      safeTimeGapSec: 2.2,
      minStandstillGapM: 5.0,
      cutInDampingGain: 1.0,
    },
    handoff: {
      brakeOverrideThreshold: 0.15,
      steerOverrideThreshold: 0.14,
      blendToAutoSec: 0.9,
      blendToManualSec: 0.15,
      reengageCooldownSec: 2.5,
    },
    energy: {
      lowFuelThreshold: 0.2,
      lowBatteryThreshold: 0.2,
      overheatWarnC: 104,
      overheatDerateC: 112,
      autoDipMinDistM: 140,
    },
    mudRocking: {
      slipTriggerRatio: 0.55,
      speedStuckMps: 0.45,
      rockCycleSec: 1.35,
    },
    recorder: {
      retentionSec: 30,
      sampleHz: 15,
    },
  },
};

export function cloneAutoDrive3DConfig(profile: Profile3DId): AutoDrive3DConfig {
  return JSON.parse(JSON.stringify(DEFAULT_AUTO_DRIVE_3D_CONFIGS[profile])) as AutoDrive3DConfig;
}

export interface EdgeCasePolicyRow {
  trigger: string;
  rule: string;
  actuatorResponse: string;
  fallback: string;
}

export const EDGE_CASE_POLICY_TABLE: EdgeCasePolicyRow[] = [
  {
    trigger: 'Airborne / wheel-lift (< minGroundedWheels)',
    rule: 'Suppress steering oscillation & pause stuck timer',
    actuatorResponse: 'throttle=0, brake=0, steering=damped(0), suspension_bump event',
    fallback: 'Re-engage normal control once wheels settle for 0.15s',
  },
  {
    trigger: 'High-CG rollover / steep lateral tilt',
    rule: 'Enforce lateral stability limit before tip-over',
    actuatorResponse: 'Cut throttle, apply gentle ESC brake, counter-steer downslope',
    fallback: 'Emergency stop + parking brake + hazard lights',
  },
  {
    trigger: 'Cliff drop / deep water ahead',
    rule: 'Hard drivable boundary prohibition',
    actuatorResponse: 'Emergency brake=1.0, gear=D->R prep, hazards=on, inject cliff/water obstacle',
    fallback: 'L2/L3 reverse away + L4 TTL edge block & reroute',
  },
  {
    trigger: 'Low overhead clearance (bridge/tunnel/prop)',
    rule: 'Height + safety margin >= vehicleHeightM',
    actuatorResponse: 'Emergency stop before portal, hazards=on, horn_alert',
    fallback: 'Mark edge TEMP_BLOCKED (TTL) and reroute around obstacle',
  },
  {
    trigger: 'Speed bump / rumble strip ahead',
    rule: 'Comfort & suspension protection limit',
    actuatorResponse: 'Cap speed to <= 6.5 m/s, emit suspension_bump on traversal',
    fallback: 'Resume cruise speed after clearance',
  },
  {
    trigger: 'Toll booth / closed barrier',
    rule: 'Must halt at bar distance while gate closed',
    actuatorResponse: 'Smooth decel to 0, auto-start-stop if idle > 3s, gear=D hold',
    fallback: 'L1_YIELD_WAIT until gate opens; alert if stuck > timeout',
  },
  {
    trigger: 'Oncoming vehicle with high beams at night',
    rule: 'Auto-dip high beams within autoDipMinDistM',
    actuatorResponse: 'highBeamOn=false, lowBeamOn=true, autoDipActive=true',
    fallback: 'Restore high beams once oncoming clears',
  },
  {
    trigger: 'Emergency vehicle approaching (siren)',
    rule: 'Immediate pull-over right & yield corridor',
    actuatorResponse: 'indicators=right, speed cap <= 3.0 m/s, yield to shoulder',
    fallback: 'Full stop + hazards until emergency agent passes',
  },
  {
    trigger: 'Mud / sand / snow wheelspin trap',
    rule: 'Engage diff-lock + alternating forward/reverse rocking',
    actuatorResponse: 'diffLock=true, tcs=false(mud rock), alternate D/R pulse, mud_spray VFX',
    fallback: 'L4 reroute or L5 safe hold + tow request',
  },
  {
    trigger: 'Hydroplaning / ice / wet asphalt',
    rule: 'Derate max lateral accel & increase stopping margin',
    actuatorResponse: 'ABS/ESC/TCS active, speed cap scaled by friction, water_splash VFX',
    fallback: 'Creep speed or emergency pullover',
  },
  {
    trigger: 'Low fuel / low battery SoC',
    rule: 'Proactive energy reroute before strand',
    actuatorResponse: 'Set requestFuelStationReroute/requestChargeStationReroute + eco speed cap',
    fallback: 'Emergency pullover + tow/respawn hook if energy = 0',
  },
  {
    trigger: 'Overheating engine / brake or steering fault',
    rule: 'Derate powertrain & enforce safe limp-home speed',
    actuatorResponse: 'limpHomeMode=true, hazards=on, emit DTC code, cap speed <= 8 m/s',
    fallback: 'Emergency pullover + L5_SAFE_HOLD',
  },
  {
    trigger: 'Fog / glare / night low visibility',
    rule: 'Scale sensor visibility & limit speed to stopping sight distance',
    actuatorResponse: 'lowBeamOn=true, wipers on rain, fog/glare speed cap',
    fallback: 'Pull over if visibility < 0.15',
  },
  {
    trigger: 'GNSS / NavMesh disconnect',
    rule: 'Reject stale/lost localization for route-following',
    actuatorResponse: 'Decel to safe hold, parkingBrake=true, hazards=on',
    fallback: 'Breadcrumb backtrack or game respawn hook',
  },
  {
    trigger: 'Trailer articulation jackknife risk',
    rule: 'Suppress trailer swing under heavy braking/reversing',
    actuatorResponse: 'trailerStabilizeBrake=true, cut throttle, damp steering rate',
    fallback: 'Halt straight and pull forward to realign hitch',
  },
  {
    trigger: 'Player brake/steer override',
    rule: 'Human always wins control immediately',
    actuatorResponse: 'Blend auto weight -> 0, enter COOLDOWN before auto re-engage',
    fallback: 'Require explicit toggle after cooldown expiry',
  },
];
