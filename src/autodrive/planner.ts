import { SpatialFailureMemory } from './spatialMemory';
import { AutoDriveConfig, EgoPose, Obstacle, SectorClearance } from './types';

export interface NavNode {
  id: string;
  x: number;
  z: number;
  elevationM?: number;
}

export interface NavEdge {
  id: string;
  from: string;
  to: string;
  lengthM: number;
  trafficFactor?: number;
  elevationDeltaM?: number;
  oneWay?: boolean;
  isDeadEnd?: boolean;
}

export interface NavGraph {
  nodes: Map<string, NavNode>;
  adjacency: Map<string, NavEdge[]>;
}

export interface RouteResult {
  nodeIds: string[];
  edgeIds: string[];
  totalCost: number;
  waypoints: { x: number; z: number }[];
  usedFallbackDetour: boolean;
}

export interface FrontierChoice {
  angleOffsetRad: number;
  worldYawRad: number;
  clearanceM: number;
  score: number;
  biasSign: 1 | -1;
}

export interface TurnaroundStep {
  phase: 'forward_turn' | 'reverse_turn' | 'forward_align';
  reverse: boolean;
  steer: number; // [-1..1]
  targetDistM: number;
  maxDurationSec: number;
}

export interface TurnaroundPlan {
  strategy: 'u_turn' | 'three_point_turn';
  feasible: boolean;
  requiredWidthM: number;
  steps: TurnaroundStep[];
}

/**
 * Dynamic A* Router with traffic, elevation, and TTL-decayed TEMP_BLOCKED penalties.
 * Supports penalized re-routing and opposite-branch breadth detours when primary
 * route edges fail.
 */
export function planRouteAStar(
  graph: NavGraph,
  startNodeId: string,
  goalNodeId: string,
  failureMemory: SpatialFailureMemory,
  nowSec: number,
  avoidEdgeIds: Set<string> = new Set(),
): RouteResult | null {
  const start = graph.nodes.get(startNodeId);
  const goal = graph.nodes.get(goalNodeId);
  if (!start || !goal) return null;

  const heuristic = (nodeId: string): number => {
    const n = graph.nodes.get(nodeId);
    if (!n) return Infinity;
    return Math.hypot(goal.x - n.x, goal.z - n.z);
  };

  const openSet = new Set<string>([startNodeId]);
  const cameFrom = new Map<string, { prevNode: string; edge: NavEdge }>();
  const gScore = new Map<string, number>([[startNodeId, 0]]);
  const fScore = new Map<string, number>([[startNodeId, heuristic(startNodeId)]]);
  let usedFallbackDetour = false;

  while (openSet.size > 0) {
    let current = '';
    let bestF = Infinity;
    for (const id of openSet) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = id;
      }
    }

    if (current === goalNodeId) {
      const nodeIds: string[] = [current];
      const edgeIds: string[] = [];
      let cursor = current;
      while (cameFrom.has(cursor)) {
        const step = cameFrom.get(cursor)!;
        nodeIds.push(step.prevNode);
        edgeIds.push(step.edge.id);
        cursor = step.prevNode;
      }
      nodeIds.reverse();
      edgeIds.reverse();
      const waypoints = nodeIds
        .map((id) => graph.nodes.get(id))
        .filter((n): n is NavNode => Boolean(n))
        .map((n) => ({ x: n.x, z: n.z }));
      return {
        nodeIds,
        edgeIds,
        totalCost: gScore.get(goalNodeId) ?? 0,
        waypoints,
        usedFallbackDetour,
      };
    }

    openSet.delete(current);
    const edges = graph.adjacency.get(current) ?? [];
    for (const edge of edges) {
      if (avoidEdgeIds.has(edge.id)) {
        usedFallbackDetour = true;
        continue;
      }
      const blockedPenalty = failureMemory.getEdgePenalty(edge.id, nowSec);
      if (blockedPenalty > 0) usedFallbackDetour = true;

      const traffic = Math.max(0.5, edge.trafficFactor ?? 1.0);
      const slopePenalty = Math.max(0, Math.abs(edge.elevationDeltaM ?? 0) * 1.4);
      const deadEndPenalty = edge.isDeadEnd && edge.to !== goalNodeId ? 400 : 0;
      const edgeCost = edge.lengthM * traffic + slopePenalty + deadEndPenalty + blockedPenalty;

      const tentativeG = (gScore.get(current) ?? Infinity) + edgeCost;
      if (tentativeG < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, { prevNode: current, edge });
        gScore.set(edge.to, tentativeG);
        fScore.set(edge.to, tentativeG + heuristic(edge.to));
        openSet.add(edge.to);
      }
    }
  }

  return null;
}

/**
 * Fallback Strategy 1: Local Corridor / Frontier Exploration.
 * Evaluates sector occupancy clearances (either from LiDAR/raycasts or obstacle projection)
 * minus spatial failure memory penalties to pick the highest-scoring drivable heading.
 */
export function evaluateFrontierCorridors(
  pose: EgoPose,
  obstacles: Obstacle[],
  sectorClearances: SectorClearance[] | undefined,
  failureMemory: SpatialFailureMemory,
  nowSec: number,
  preferredBias: 1 | -1 | 0 = 0,
  maxRangeM = 24,
): FrontierChoice {
  const candidates: SectorClearance[] =
    sectorClearances && sectorClearances.length > 0
      ? sectorClearances
      : buildSyntheticSectors(obstacles, maxRangeM);

  let best: FrontierChoice = {
    angleOffsetRad: 0,
    worldYawRad: pose.yaw,
    clearanceM: 0,
    score: -Infinity,
    biasSign: preferredBias === 0 ? 1 : preferredBias,
  };

  for (const s of candidates) {
    if (!s.drivable) continue;
    // Skip straight-behind sectors during forward frontier scoring
    if (Math.abs(s.angleOffsetRad) > Math.PI * 0.72) continue;

    const worldYaw = normalizeAngle(pose.yaw + s.angleOffsetRad);
    const failPenalty = failureMemory.getHeadingPenalty(pose.x, pose.z, worldYaw, nowSec) * 2.2;
    const turnPenalty = Math.abs(s.angleOffsetRad) * 3.8;
    const biasBonus =
      preferredBias !== 0 && Math.sign(s.angleOffsetRad) === preferredBias ? 2.4 : 0;
    const score = s.clearanceM - turnPenalty - failPenalty + biasBonus;

    if (score > best.score) {
      best = {
        angleOffsetRad: s.angleOffsetRad,
        worldYawRad: worldYaw,
        clearanceM: s.clearanceM,
        score,
        biasSign: s.angleOffsetRad >= 0 ? 1 : -1,
      };
    }
  }

  return best;
}

export function buildSyntheticSectors(obstacles: Obstacle[], maxRangeM = 24): SectorClearance[] {
  const anglesDeg = [-180, -135, -90, -65, -40, -20, 0, 20, 40, 65, 90, 135];
  return anglesDeg.map((deg) => {
    const angleOffsetRad = (deg * Math.PI) / 180;
    const dx = Math.cos(angleOffsetRad);
    const dy = Math.sin(angleOffsetRad);
    let minC = maxRangeM;

    for (const o of obstacles) {
      const dist = Math.hypot(o.relLongitudinalM, o.relLateralM);
      if (dist > maxRangeM + Math.max(o.halfLength, o.halfWidth)) continue;
      const proj = o.relLongitudinalM * dx + o.relLateralM * dy;
      if (proj <= 0) continue;
      const perp = Math.abs(-o.relLongitudinalM * dy + o.relLateralM * dx);
      const radius = Math.max(o.halfLength, o.halfWidth) + 1.1;
      if (perp <= radius) {
        const hitDist = Math.max(0, proj - radius);
        if (hitDist < minC) minC = hitDist;
      }
    }

    return {
      angleOffsetRad,
      clearanceM: minC,
      drivable: minC > 1.8,
    };
  });
}

/**
 * Computes minimum rear clearance directly behind ego vehicle for reverse safety guards.
 */
export function computeRearClearanceM(obstacles: Obstacle[], vehicleHalfWidth: number, maxRangeM = 16): number {
  let minRear = maxRangeM;
  for (const o of obstacles) {
    if (o.relLongitudinalM >= 0) continue;
    const lat = Math.abs(o.relLateralM);
    if (lat <= vehicleHalfWidth + o.halfWidth + 0.65) {
      const gap = Math.max(0, -o.relLongitudinalM - o.halfLength);
      if (gap < minRear) minRear = gap;
    }
  }
  return minRear;
}

/**
 * Fallback Strategy 2: U-Turn / Multi-Point Turnaround Planner.
 * Checks turning-radius feasibility (`2 * R_min + width`) against available road width.
 * If road is wide enough -> single U-turn arc; otherwise emits deterministic 3-point turn!
 */
export function planTurnaround(
  availableWidthM: number,
  config: AutoDriveConfig,
  turnBias: 1 | -1 = -1,
): TurnaroundPlan {
  const rMin =
    config.vehicle.minTurningRadiusM > 0
      ? config.vehicle.minTurningRadiusM
      : config.vehicle.wheelbaseM / Math.max(0.1, Math.tan(config.vehicle.maxSteerAngleRad));
  const requiredUTurnWidth = rMin * 2.0 + config.vehicle.widthM + 0.8;

  if (availableWidthM >= requiredUTurnWidth) {
    return {
      strategy: 'u_turn',
      feasible: true,
      requiredWidthM: requiredUTurnWidth,
      steps: [
        {
          phase: 'forward_turn',
          reverse: false,
          steer: turnBias,
          targetDistM: Math.PI * rMin,
          maxDurationSec: 8.0,
        },
      ],
    };
  }

  // Narrow alley: 3-point turn fits down to ~1.45 * length + margin
  const minThreePointWidth = Math.max(config.vehicle.lengthM * 1.15, 5.2);
  return {
    strategy: 'three_point_turn',
    feasible: availableWidthM >= minThreePointWidth,
    requiredWidthM: minThreePointWidth,
    steps: [
      {
        phase: 'forward_turn',
        reverse: false,
        steer: turnBias,
        targetDistM: Math.max(2.6, availableWidthM * 0.48),
        maxDurationSec: 3.4,
      },
      {
        phase: 'reverse_turn',
        reverse: true,
        steer: -turnBias, // Steering-lock reversal mapping
        targetDistM: Math.max(2.8, availableWidthM * 0.52),
        maxDurationSec: 3.8,
      },
      {
        phase: 'forward_align',
        reverse: false,
        steer: turnBias * 0.85,
        targetDistM: Math.max(3.0, availableWidthM * 0.5),
        maxDurationSec: 3.6,
      },
    ],
  };
}

/**
 * Fallback Strategy 3 (Goal Relaxation): finds nearest safe reachable node/spot
 * outside failed/blocked zones when the original goal cannot be reached.
 */
export function findSafeGoalFallback(
  graph: NavGraph,
  pose: EgoPose,
  failureMemory: SpatialFailureMemory,
  nowSec: number,
): NavNode | null {
  let best: NavNode | null = null;
  let bestScore = Infinity;

  for (const node of graph.nodes.values()) {
    const dist = Math.hypot(node.x - pose.x, node.z - pose.z);
    if (dist < 4.0) continue;
    const pen = failureMemory.getHeadingPenalty(node.x, node.z, pose.yaw, nowSec) * 15;
    const score = dist + pen;
    if (score < bestScore) {
      bestScore = score;
      best = node;
    }
  }
  return best;
}

export function normalizeAngle(rad: number): number {
  let a = ((rad + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}
