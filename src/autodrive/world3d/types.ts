/**
 * Phase 2 + Phase 3: Unified 3D World Integration Types, Vehicle Subsystem
 * Matrix (`VehicleActuatorCommand` / `VehicleTelemetry`), and Capability-Aware HAL.
 *
 * Engine-agnostic (Unity C#, Godot GDScript/C#, WebGL/Three.js/TypeScript).
 */

import {
  AutoDriveConfig,
  DiagnosticSnapshot,
  DriveControlMode,
  EgoPose,
  Obstacle,
  ObstacleClass,
  PerceptionFrame,
  RecoveryStateId,
  SectorClearance,
  Vec3,
} from '../types';

export type Profile3DId = 'GAME_3D_ARCADE' | 'GAME_3D_SIM';

export type GearPosition = 'P' | 'R' | 'N' | 'D' | 'M' | 'L';

export type IndicatorState = 'off' | 'left' | 'right' | 'hazard';

export type SurfaceMaterialTag =
  | 'asphalt'
  | 'concrete'
  | 'cobble'
  | 'gravel'
  | 'dirt'
  | 'mud'
  | 'sand'
  | 'grass'
  | 'snow'
  | 'ice'
  | 'wet_asphalt'
  | 'water'
  | 'ramp'
  | 'rumble_strip';

export type VehiclePriorityClass =
  | 'emergency'
  | 'transit'
  | 'heavy_cargo'
  | 'convoy_leader'
  | 'civilian'
  | 'player';

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface HalCapabilities {
  /** True for features executed inside a game engine runtime. */
  supportedInGame: boolean;
  /** True for features safe/applicable to physical real-world vehicles/ROS2. */
  supportedInRealWorld: boolean;
  supportsDoorsAndCabin: boolean;
  supportsTrailerHitch: boolean;
  supportsRespawnOrTow: boolean;
  supportsDiffLock: boolean;
  supportsV2VRadio: boolean;
  supportsAutoDip: boolean;
  supportsAudioVfxEvents: boolean;
}

export interface WheelTelemetry {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  grounded: boolean;
  rpm: number;
  slipRatio: number;
  suspensionCompression: number; // [0..1]
  surface: SurfaceMaterialTag;
  punctured: boolean;
  wear: number; // [0=new..1=worn]
}

export interface World3DRigidBodyState {
  vehicleId: string;
  position: Vec3;
  rotation: Quat;
  /** Normalized basis vectors in world space. */
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  /** Yaw/pitch/roll in radians extracted in Y-up convention. */
  eulerRad: { yaw: number; pitch: number; roll: number };
  linearVelocity: Vec3;
  angularVelocity: Vec3;
  centerOfMassHeightM: number;
  trackWidthM: number;
  vehicleHeightM: number;
  steeringAngleRad: number;
  wheels: WheelTelemetry[];
  collidedThisStep: boolean;
  impactImpulseN: number;
  trailerAttached: boolean;
  trailerArticulationRad: number;
  trailerJackknifeRisk: number; // [0..1]
}

export interface RayHit3D {
  hit: boolean;
  distanceM: number;
  point: Vec3;
  normal: Vec3;
  tag: ObstacleClass | 'ground' | 'bridge_overhead' | 'ramp' | 'rumble_strip' | 'toll_barrier' | 'cone' | 'none';
  surface?: SurfaceMaterialTag;
  isDynamic?: boolean;
  objectId?: string;
}

/** Engine-provided 3D physics query interface (Physics.Raycast / Godot PhysicsRayQueryParameters3D / Three.js Raycaster). */
export interface IWorld3DPhysicsQuery {
  raycast(origin: Vec3, dir: Vec3, maxDistM: number, layerMask?: string): RayHit3D;
  boxSweep(center: Vec3, halfExtents: Vec3, dir: Vec3, maxDistM: number, yawRad: number): RayHit3D;
  sampleTerrainHeight(x: number, z: number): { y: number; normal: Vec3; surface: SurfaceMaterialTag; valid: boolean };
}

export interface GroundRaySample {
  id: string;
  offsetFwdM: number;
  offsetRightM: number;
  hit: boolean;
  dropM: number; // > 0 means drop below chassis plane (cliff/ditch)
  slopeDeg: number;
  surface: SurfaceMaterialTag;
  isWater: boolean;
  isCliff: boolean;
  isRamp: boolean;
  isSpeedBump: boolean;
}

export interface ProximityZoneReading {
  zone: 'front_left' | 'front_center' | 'front_right' | 'rear_left' | 'rear_center' | 'rear_right' | 'left_side' | 'right_side';
  distanceM: number;
  critical: boolean;
}

export interface SensorRigScanResult {
  timestampSec: number;
  lodLevel: 0 | 1 | 2;
  groundRays: GroundRaySample[];
  bumperFan: { angleOffsetRad: number; hit: RayHit3D }[];
  sectorClearances: SectorClearance[];
  overheadBlocked: boolean;
  overheadClearanceM: number;
  cliffDetectedAhead: boolean;
  waterDetectedAhead: boolean;
  rampDetectedAhead: boolean;
  speedBumpDetectedAhead: boolean;
  maxAheadSlopeDeg: number;
  proximity: ProximityZoneReading[];
  rearVolumeClearM: number;
  detectedObstacles: Obstacle[];
  surfaceAhead: SurfaceMaterialTag;
  surfaceFrictionAhead: number;
  tollBarrierAheadM: number | null;
}

export type AudioVfxEventType =
  | 'tire_screech'
  | 'surface_particles'
  | 'suspension_bump'
  | 'engine_rpm'
  | 'reverse_beep'
  | 'horn_courtesy'
  | 'horn_alert'
  | 'indicator_click'
  | 'parking_complete_chime'
  | 'collision_impact'
  | 'water_splash'
  | 'mud_spray'
  | 'abs_pulse';

export interface AudioVfxEvent {
  type: AudioVfxEventType;
  intensity: number; // [0..1]
  surface?: SurfaceMaterialTag;
  rpm?: number;
  position?: Vec3;
  timestampSec: number;
}

export interface CabinBodyCommand {
  horn: 'none' | 'courtesy' | 'alert';
  sirenActive: boolean;
  beaconActive: boolean;
  wipersSpeed: 0 | 1 | 2 | 3;
  washerActive: boolean;
  windowsOpenRatio: number; // [0..1]
  doorsLocked: boolean;
  doorOpenFlags: { fl: boolean; fr: boolean; rl: boolean; rr: boolean; trunk: boolean; hood: boolean };
  mirrorsFolded: boolean;
  mirrorDefrost: boolean;
  domeLightOn: boolean;
}

export interface LightingCommand {
  indicators: IndicatorState;
  drlOn: boolean;
  lowBeamOn: boolean;
  highBeamOn: boolean;
  autoDipActive: boolean;
  brakeLightsOn: boolean;
  reverseLightsOn: boolean;
  hazardsOn: boolean;
}

export interface PowertrainCommand {
  ignitionOn: boolean;
  autoStartStopEngaged: boolean;
  gear: GearPosition;
  throttle: number; // [0..1]
  brake: number; // [0..1]
  parkingBrake: boolean;
  creepAssist: boolean;
  launchAssist: boolean;
  absEnabled: boolean;
  escEnabled: boolean;
  tcsEnabled: boolean;
  diffLockEngaged: boolean;
  limpHomeMode: boolean;
}

export interface GameHooksCommand {
  requestFuelStationReroute: boolean;
  requestChargeStationReroute: boolean;
  requestRepairOrTow: boolean;
  requestRespawnPose: EgoPose | null;
  requestEnterExitPassenger: 'none' | 'exit_driver' | 'board_passenger' | 'unload_passenger';
  trailerCoupled: boolean;
  trailerStabilizeBrake: boolean;
  checkpointTriggerId: string | null;
}

export interface CameraComfortHint {
  lookaheadOffsetM: Vec3;
  followDamping: number; // higher = smoother/gentler
  pitchBiasDeg: number;
  reverseModeActive: boolean;
  fovBoostDeg: number;
}

/** Complete unified Phase 2+3 actuator command schema. */
export interface VehicleActuatorCommand {
  frameId: number;
  timestampSec: number;
  /** Normalized steering [-1 = left, +1 = right]. */
  steering: number;
  steeringAngleRad: number;
  targetSpeedMps: number;
  mode: DriveControlMode | 'auto_parking' | 'convoy_follow' | 'emergency_pullover' | 'manual_override';
  recoveryState: RecoveryStateId;
  powertrain: PowertrainCommand;
  lighting: LightingCommand;
  cabin: CabinBodyCommand;
  hooks: GameHooksCommand;
  cameraHint: CameraComfortHint;
  audioVfx: AudioVfxEvent[];
  capabilities: HalCapabilities;
  reason: string;
}

export interface VehicleTelemetry {
  vehicleId: string;
  timestampSec: number;
  speedMps: number;
  rpm: number;
  gear: GearPosition;
  fuelLevel: number; // [0..1]
  batterySoc: number; // [0..1]
  isElectric: boolean;
  engineTempC: number; // nominal ~90, overheat >= 115
  overheatingDerate: boolean;
  damageLevel: number; // [0..1]
  dtcs: string[]; // Diagnostic Trouble Codes
  tireWearAvg: number; // [0..1]
  hasPuncture: boolean;
  brakeFault: boolean;
  steeringFault: boolean;
  airborne: boolean;
  wheelsGroundedCount: number;
  tiltAngleDeg: number;
  rolloverRisk: number; // [0..1]
  hydroplaningRisk: number; // [0..1]
  mudTrapped: boolean;
  passengersSeated: number;
  trailerAttached: boolean;
  trailerJackknifeRisk: number;
}

export interface EnvironmentContext3D {
  isNight: boolean;
  fogDensity: number; // [0..1]
  rainIntensity: number; // [0..1]
  glareIntensity: number; // [0..1]
  oncomingHighBeamDetected: boolean;
  oncomingVehicleDistanceM: number | null;
  emergencyVehicleApproaching: boolean;
  emergencyVehicleDirection: 'rear' | 'side' | 'front' | 'none';
  inRoundabout: boolean;
  inConstructionZone: boolean;
  inOneLaneBridge: boolean;
  tailgaterClose: boolean;
  gnssDropout: boolean;
  tollGateClosed: boolean;
  tollGateDistanceM: number | null;
  ambientTempC: number;
  hasNearestServiceStation: { id: string; x: number; y: number; z: number; type: 'fuel' | 'charge' | 'garage' } | null;
}

export type ParkingMode =
  | 'PARALLEL'
  | 'PERPENDICULAR_FORWARD'
  | 'PERPENDICULAR_REVERSE'
  | 'ANGLED'
  | 'GARAGE_BAY'
  | 'FUEL_OR_CHARGE_BAY'
  | 'UNPARK_EXIT'
  | 'EMERGENCY_PULLOVER';

export type ParkingPhase =
  | 'IDLE'
  | 'LOT_APPROACH'
  | 'LANE_SEARCH'
  | 'VALIDATING_SLOT'
  | 'POSITIONING'
  | 'ALIGN_PASS'
  | 'FINAL_SETTLE'
  | 'SERVICING'
  | 'UNPARKING'
  | 'MERGING'
  | 'COMPLETE'
  | 'ABORTED_PULLOVER';

export interface ParkingSlot {
  id: string;
  mode: ParkingMode;
  center: Vec3;
  yawRad: number;
  lengthM: number;
  widthM: number;
  heightClearanceM: number;
  slopeDeg: number;
  occupied: boolean;
  intrusionDetected: boolean;
  doorSwingClearLeftM: number;
  doorSwingClearRightM: number;
  exitPathClear: boolean;
  laneArrowYawRad?: number;
  serviceType?: 'fuel' | 'charge' | 'wait';
  serviceDurationSec?: number;
}

export interface ParkingStatus {
  phase: ParkingPhase;
  mode: ParkingMode | null;
  targetSlotId: string | null;
  passCount: number;
  maxPasses: number;
  complete: boolean;
  aborted: boolean;
  serviceProgress: number; // [0..1]
  reason: string;
}

export interface V2VAgentInfo {
  vehicleId: string;
  priorityClass: VehiclePriorityClass;
  position: Vec3;
  yawRad: number;
  speedMps: number;
  slopeGrade: number; // > 0 uphill
  distanceToPulloutM: number;
  corridorWidthM: number;
  inIntersectionOrChokepoint: boolean;
  intent: 'straight' | 'left' | 'right' | 'park' | 'emergency';
}

export interface DeadlockResolution {
  inConflict: boolean;
  deadlockOwnerId: string | null;
  egoMustYield: boolean;
  egoShouldPullout: boolean;
  recommendedSpeedCapMps: number | null;
  reason: string;
  tieBreakRule: 'none' | 'priority_class' | 'uphill_row' | 'closest_pullout' | 'vehicle_id';
}

export interface ConvoyTargetState {
  leaderId: string;
  position: Vec3;
  yawRad: number;
  speedMps: number;
  brakeLightsOn: boolean;
  cutInVehicleDistanceM: number | null;
  cutInVehicleSpeedMps: number | null;
}

export interface PlayerInput3D {
  throttle: number; // [0..1]
  brake: number; // [0..1]
  steering: number; // [-1..1]
  toggleAutoDrivePressed: boolean;
  timestampSec: number;
}

export type HandoffMode = 'AUTO' | 'BLENDING_TO_MANUAL' | 'BLENDING_TO_AUTO' | 'MANUAL' | 'COOLDOWN';

export interface HandoffState {
  mode: HandoffMode;
  autoBlendWeight: number; // [0 = manual, 1 = full auto]
  overrideTriggered: boolean;
  cooldownRemainingSec: number;
  reason: string;
}

export interface FlightRecorderSample {
  timestampSec: number;
  frame: PerceptionFrame;
  recoveryState: RecoveryStateId;
  activePathLength: number;
  command: VehicleActuatorCommand;
  telemetry: VehicleTelemetry;
  diagnostics: DiagnosticSnapshot | null;
}

export interface SaveLoadSnapshot {
  version: number;
  savedAtSec: number;
  vehicleId: string;
  profile: Profile3DId;
  pose: EgoPose;
  fuelLevel: number;
  batterySoc: number;
  damageLevel: number;
  tireWearAvg: number;
  dtcs: string[];
  routeGoalNodeId: string | null;
  remainingDistanceM: number;
  blockedEdges: { id: string; expiresAtSec: number; penaltyWeight: number }[];
  failureCells: {
    hash: string;
    cellX: number;
    cellZ: number;
    headingBucket: number;
    obstacleSig: string;
    attemptCount: number;
    lastBiasSign: 1 | -1;
    lastTimestampSec: number;
    weight: number;
  }[];
  breadcrumbs: (EgoPose & { isJunction: boolean; timestampSec: number })[];
}

export interface DebugGizmoPayload {
  recoveryState: RecoveryStateId;
  deadlockOwnerId: string | null;
  cones: { origin: Vec3; angleOffsetRad: number; lengthM: number; drivable: boolean }[];
  blockedTtls: { id: string; remainingSec: number }[];
  heatCells: { x: number; z: number; weight: number }[];
  parkingSlotOutline: { center: Vec3; yawRad: number; lengthM: number; widthM: number } | null;
  overheadWarning: boolean;
}

export interface AutoDrive3DConfig {
  id: Profile3DId;
  base: AutoDriveConfig;
  physics3d: {
    fixedTimestepSec: number;
    maxSubsteps: number;
    airborneMinGroundedWheels: number;
    rolloverTiltWarnDeg: number;
    rolloverTiltHardDeg: number;
    cgRolloverFactor: number;
    maxClimbSlopeDeg: number;
    cliffDropThresholdM: number;
    overheadMinMarginM: number;
  };
  sensors3d: {
    groundRayRangeM: number;
    bumperFanAnglesDeg: number[];
    bumperFanRangeM: number;
    proximityCriticalM: number;
    proximityWarnM: number;
    lod0DistanceM: number;
    lod1DistanceM: number;
    lodTickHz: [number, number, number];
  };
  parking: {
    maxPasses: number;
    creepSpeedMps: number;
    lengthMarginM: number;
    widthMarginM: number;
    doorSwingMinM: number;
    maxSlopeDeg: number;
    positionTolM: number;
    yawTolRad: number;
  };
  convoy: {
    safeTimeGapSec: number;
    minStandstillGapM: number;
    cutInDampingGain: number;
  };
  handoff: {
    brakeOverrideThreshold: number;
    steerOverrideThreshold: number;
    blendToAutoSec: number;
    blendToManualSec: number;
    reengageCooldownSec: number;
  };
  energy: {
    lowFuelThreshold: number;
    lowBatteryThreshold: number;
    overheatWarnC: number;
    overheatDerateC: number;
    autoDipMinDistM: number;
  };
  mudRocking: {
    slipTriggerRatio: number;
    speedStuckMps: number;
    rockCycleSec: number;
  };
  recorder: {
    retentionSec: number;
    sampleHz: number;
  };
}
