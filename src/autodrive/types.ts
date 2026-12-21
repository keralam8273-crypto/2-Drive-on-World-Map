/**
 * Core unified types & Hardware/Engine Abstraction Layer (HAL) interfaces
 * for the cross-domain Auto-Drive Controller (Game Worlds & Robotics/ROS2).
 */

export type ProfileId =
  | 'GAME_ARCADE'
  | 'GAME_SIM'
  | 'REAL_WORLD_STRICT'
  | 'OFFROAD_SURVIVAL';

export type ObstacleClass =
  | 'vehicle'
  | 'pedestrian'
  | 'barrier'
  | 'water'
  | 'cliff'
  | 'unknown';

export type RecoveryStateId =
  | 'L0_NORMAL'
  | 'L1_YIELD_WAIT'
  | 'L2_REVERSE_ATTEMPT_1'
  | 'L3_ALTERNATE_REVERSE_AND_BIAS'
  | 'L4_REROUTE_AND_SEARCH'
  | 'L5_SAFE_HOLD';

export type DriveControlMode =
  | 'cruise'
  | 'cornering'
  | 'creep'
  | 'yield'
  | 'overtake'
  | 'emergency_brake'
  | 'turnaround'
  | 'reverse_recovery'
  | 'reroute_search'
  | 'safe_hold';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface EgoPose {
  x: number;
  y: number;
  z: number;
  /** Heading yaw in radians (0 = +X in standard robotics frame, adapter normalizes). */
  yaw: number;
  pitch: number;
  roll: number;
}

export interface EgoKinematics {
  speedMps: number;
  /** Forward signed longitudinal velocity (+ forward, - reverse). */
  vx: number;
  vy: number;
  accelerationMps2: number;
  steeringAngleRad: number;
  wheelRpm: number;
  /** Normalized tire slip ratio [0 = grip, 1 = full slip]. */
  slipRatio: number;
  collidedThisStep: boolean;
  /** Current pitch slope tangent / grade (positive = uphill, negative = downhill). */
  grade: number;
}

export interface RoadBoundaryPoint {
  x: number;
  z: number;
}

export interface RoadGeometry {
  laneCenterOffsetM: number;
  laneHeadingErrorRad: number;
  laneWidthM: number;
  /** Signed road curvature kappa (1/m). */
  curvature: number;
  /** Normalized confidence in lane/road geometry [0..1]. */
  confidence: number;
  speedLimitMps: number;
  isOneWay: boolean;
  isSchoolOrHazardZone: boolean;
  isDeadEnd: boolean;
  surfaceFriction: number;
  grade: number;
  leftBoundary: RoadBoundaryPoint[];
  rightBoundary: RoadBoundaryPoint[];
  /** Forward lookahead waypoint in world coordinates (optional). */
  lookaheadPoint?: { x: number; z: number } | null;
  /** Local road tangent vector (unit length). */
  tangentX: number;
  tangentZ: number;
  /** True when oncoming lane is visually clear for overtaking. */
  oncomingClear: boolean;
  visibilityMeters: number;
}

export interface Obstacle {
  id: string;
  classification: ObstacleClass;
  isDynamic: boolean;
  /** World-space position of center. */
  x: number;
  z: number;
  halfLength: number;
  halfWidth: number;
  height: number;
  /** Ego-frame longitudinal (+ ahead, - behind) & lateral (+ right, - left) distances. */
  relLongitudinalM: number;
  relLateralM: number;
  relVxMps: number;
  relVzMps: number;
  /** Closing speed along longitudinal axis (> 0 means approaching). */
  closingSpeedMps: number;
  predictedTrajectory?: { tSec: number; x: number; z: number }[];
  confidence: number;
}

export interface TrafficControlCue {
  light: 'none' | 'green' | 'yellow' | 'red';
  lightDistanceM: number;
  hasStopSign: boolean;
  stopSignDistanceM: number;
  hasCrosswalk: boolean;
  crosswalkDistanceM: number;
  pedestrianInCrosswalk: boolean;
  yieldMergePriority: boolean;
}

export interface NavGraphState {
  currentNodeId: string | null;
  currentEdgeId: string | null;
  goalNodeId: string | null;
  remainingDistanceM: number;
  offRoute: boolean;
  hasValidRoute: boolean;
  /** Optional planned waypoint chain (world x, z). */
  plannedPath?: { x: number; z: number }[];
}

export interface GeofenceCircle {
  centerX: number;
  centerZ: number;
  radiusM: number;
}

export interface SensorHealth {
  /** Frame timestamp in seconds (monotonic clock). */
  timestampSec: number;
  /** True when GPS / NavMesh / Localization is degraded or lost. */
  localizationLost: boolean;
  /** Normalized visibility [0 = blind, 1 = clear]. */
  visibility: number;
  /** Normalized occlusion level [0 = clear, 1 = blocked]. */
  occlusion: number;
  lidarOk: boolean;
  cameraOk: boolean;
  imuOk: boolean;
}

export interface PerceptionFrame {
  frameId: number;
  timestampSec: number;
  pose: EgoPose;
  kinematics: EgoKinematics;
  road: RoadGeometry;
  obstacles: Obstacle[];
  traffic: TrafficControlCue;
  nav: NavGraphState;
  sensors: SensorHealth;
  /** Optional occupancy sector clearances in meters (0=front, +left/+right sweeps). */
  sectorClearances?: SectorClearance[];
  geofence?: GeofenceCircle | null;
}

export interface SectorClearance {
  /** Angle offset from ego forward heading in radians (-PI..PI; 0 = straight ahead). */
  angleOffsetRad: number;
  clearanceM: number;
  drivable: boolean;
}

export interface ActuatorCommand {
  throttle: number; // [0..1]
  brake: number; // [0..1]
  /** Normalized steering [-1 = full left, +1 = full right]. */
  steering: number;
  /** Raw steering angle target in radians. */
  steeringAngleRad: number;
  reverse: boolean;
  parkingBrake: boolean;
  hazards: boolean;
  horn: boolean;
  targetSpeedMps: number;
  mode: DriveControlMode;
  recoveryState: RecoveryStateId;
  reason: string;
}

export interface SafetyStatus {
  watchdogOk: boolean;
  geofenceOk: boolean;
  clearanceOk: boolean;
  sensorsOk: boolean;
  failSafeTriggered: boolean;
  alertMessage: string | null;
}

export interface DiagnosticSnapshot {
  timestampSec: number;
  profile: ProfileId;
  recoveryState: RecoveryStateId;
  mode: DriveControlMode;
  stuckTimerSec: number;
  attemptCount: number;
  cycleCount: number;
  failureMemoryCount: number;
  blockedEdgesCount: number;
  oscillationLocked: boolean;
  targetSpeedMps: number;
  ttcSec: number | null;
  lastFailureHash: string | null;
  safety: SafetyStatus;
  reason: string;
}

export interface AutoDriveConfig {
  profile: ProfileId;
  vehicle: {
    wheelbaseM: number;
    lengthM: number;
    widthM: number;
    maxSteerAngleRad: number;
    maxSteerRateRadPerSec: number;
    minTurningRadiusM: number;
  };
  speed: {
    defaultCruiseMps: number;
    maxSpeedMps: number;
    maxReverseSpeedMps: number;
    creepSpeedMps: number;
    schoolZoneLimitMps: number;
    maxLateralAccelMps2: number;
    comfortDecelMps2: number;
    emergencyDecelMps2: number;
    maxJerkMps3: number;
    reactionTimeSec: number;
    minStopMarginM: number;
    gradeBoostGain: number;
    downhillBrakeGain: number;
  };
  lateral: {
    lookaheadMinM: number;
    lookaheadMaxM: number;
    lookaheadTimeSec: number;
    stanleyGain: number;
    purePursuitWeight: number;
    stanleyWeight: number;
    understeerGain: number;
    lowConfidenceDamp: number;
  };
  rules: {
    enforceTrafficLights: boolean;
    enforceStopSigns: boolean;
    enforceCrosswalks: boolean;
    enforceLaneKeeping: boolean;
    enforceOneWay: boolean;
    allowOvertaking: boolean;
    overtakeMinVisibilityM: number;
    overtakeMinOncomingGapM: number;
    minClearanceM: number;
    requireGeofence: boolean;
    maxStaleFrameSec: number;
  };
  recovery: {
    stuckSpeedEpsMps: number;
    stuckDurationSec: number;
    collisionWindowSec: number;
    collisionCountThreshold: number;
    oscillationWindowSec: number;
    oscillationFlipThreshold: number;
    l1WaitTimeoutSec: number;
    l2ReverseDistM: number;
    l2ReverseTimeoutSec: number;
    l3ReverseDistM: number;
    l3ReverseTimeoutSec: number;
    l4BlockTtlSec: number;
    maxCycles: number;
    failureCellSizeM: number;
    failureMemoryTtlSec: number;
    rearSafeClearanceM: number;
    allowHornOnYield: boolean;
    isRealWorldSafetyMode: boolean;
  };
  watchdog: {
    heartbeatTimeoutSec: number;
  };
}

/** Hardware / Engine Abstraction Layer (HAL) interfaces */
export interface IPerceptionProvider {
  readFrame(): PerceptionFrame;
}

export interface IActuatorSink {
  applyCommand(cmd: ActuatorCommand): void;
}

export interface IWorldFallbackHandler {
  onRespawnToBreadcrumb?(pose: EgoPose): void;
  onMissionFallback?(reason: string, snapshot: DiagnosticSnapshot): void;
  onHumanTakeoverRequest?(snapshot: DiagnosticSnapshot): void;
  onRerouteRequested?(blockedEdgeId: string | null, avoidPose: EgoPose): void;
}

export interface ILogger {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
  error(msg: string, meta?: unknown): void;
}

export interface AutoDriveStepResult {
  command: ActuatorCommand;
  diagnostics: DiagnosticSnapshot;
}
