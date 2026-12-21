import { EgoPose } from './types';

export interface FailureRecord {
  hash: string;
  cellX: number;
  cellZ: number;
  headingBucket: number;
  obstacleSig: string;
  attemptCount: number;
  lastBiasSign: 1 | -1;
  lastTimestampSec: number;
  weight: number;
}

export interface BlockedSegmentRecord {
  id: string;
  expiresAtSec: number;
  penaltyWeight: number;
}

/**
 * Spatial Failure Memory + TEMP_BLOCKED segment registry with TTL decay.
 * Prevents endless `reverse -> forward -> same crash` loops by hashing
 * quantized spatial cells, heading sectors, and obstacle signatures.
 */
export class SpatialFailureMemory {
  private readonly records = new Map<string, FailureRecord>();
  private readonly blockedEdges = new Map<string, BlockedSegmentRecord>();
  private cellSizeM: number;
  private ttlSec: number;

  constructor(cellSizeM = 5.0, ttlSec = 120) {
    this.cellSizeM = Math.max(1.5, cellSizeM);
    this.ttlSec = Math.max(10, ttlSec);
  }

  public configure(cellSizeM: number, ttlSec: number): void {
    this.cellSizeM = Math.max(1.5, cellSizeM);
    this.ttlSec = Math.max(10, ttlSec);
  }

  public computeHash(x: number, z: number, yawRad: number, obstacleSig = 'none'): {
    hash: string;
    cellX: number;
    cellZ: number;
    headingBucket: number;
  } {
    const cellX = Math.round(x / this.cellSizeM);
    const cellZ = Math.round(z / this.cellSizeM);
    // 8 heading sectors (45 deg each)
    const normYaw = ((yawRad % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const headingBucket = Math.round((normYaw / (Math.PI * 2)) * 8) % 8;
    const hash = `${cellX}:${cellZ}:h${headingBucket}:${obstacleSig}`;
    return { hash, cellX, cellZ, headingBucket };
  }

  public recordFailure(
    x: number,
    z: number,
    yawRad: number,
    obstacleSig: string,
    timestampSec: number,
    preferredBias?: 1 | -1,
  ): FailureRecord {
    this.prune(timestampSec);
    const { hash, cellX, cellZ, headingBucket } = this.computeHash(x, z, yawRad, obstacleSig);
    const existing = this.records.get(hash);
    if (existing) {
      existing.attemptCount += 1;
      existing.lastTimestampSec = timestampSec;
      existing.weight = Math.min(20, existing.weight + 1.5);
      if (preferredBias) {
        existing.lastBiasSign = preferredBias;
      } else {
        // Automatically flip steering/search bias on repeat failure at same spot
        existing.lastBiasSign = existing.lastBiasSign === 1 ? -1 : 1;
      }
      return existing;
    }

    const rec: FailureRecord = {
      hash,
      cellX,
      cellZ,
      headingBucket,
      obstacleSig,
      attemptCount: 1,
      lastBiasSign: preferredBias ?? 1,
      lastTimestampSec: timestampSec,
      weight: 1.5,
    };
    this.records.set(hash, rec);
    return rec;
  }

  public getFailure(x: number, z: number, yawRad: number, obstacleSig: string, nowSec: number): FailureRecord | null {
    this.prune(nowSec);
    const { hash } = this.computeHash(x, z, yawRad, obstacleSig);
    return this.records.get(hash) ?? null;
  }

  public getHeadingPenalty(x: number, z: number, yawRad: number, nowSec: number): number {
    this.prune(nowSec);
    const { cellX, cellZ, headingBucket } = this.computeHash(x, z, yawRad, '');
    let total = 0;
    for (const rec of this.records.values()) {
      const distCells = Math.hypot(rec.cellX - cellX, rec.cellZ - cellZ);
      if (distCells > 2) continue;
      let bDiff = Math.abs(rec.headingBucket - headingBucket);
      if (bDiff > 4) bDiff = 8 - bDiff;
      if (bDiff <= 1) {
        total += rec.weight / (1 + distCells * 0.5 + bDiff * 0.5);
      }
    }
    return total;
  }

  public markEdgeBlocked(edgeId: string, nowSec: number, ttlSec: number, penaltyWeight = 1000): void {
    this.blockedEdges.set(edgeId, {
      id: edgeId,
      expiresAtSec: nowSec + ttlSec,
      penaltyWeight,
    });
  }

  public getEdgePenalty(edgeId: string, nowSec: number): number {
    const rec = this.blockedEdges.get(edgeId);
    if (!rec) return 0;
    if (nowSec >= rec.expiresAtSec) {
      this.blockedEdges.delete(edgeId);
      return 0;
    }
    return rec.penaltyWeight;
  }

  public isEdgeBlocked(edgeId: string, nowSec: number): boolean {
    return this.getEdgePenalty(edgeId, nowSec) > 0;
  }

  public prune(nowSec: number): void {
    for (const [k, rec] of this.records.entries()) {
      if (nowSec - rec.lastTimestampSec > this.ttlSec) {
        this.records.delete(k);
      }
    }
    for (const [id, b] of this.blockedEdges.entries()) {
      if (nowSec >= b.expiresAtSec) {
        this.blockedEdges.delete(id);
      }
    }
  }

  public shiftOrigin(dx: number, dz: number): void {
    const shiftX = Math.round(dx / this.cellSizeM);
    const shiftZ = Math.round(dz / this.cellSizeM);
    if (shiftX === 0 && shiftZ === 0) return;
    const next = new Map<string, FailureRecord>();
    for (const rec of this.records.values()) {
      rec.cellX -= shiftX;
      rec.cellZ -= shiftZ;
      rec.hash = `${rec.cellX}:${rec.cellZ}:h${rec.headingBucket}:${rec.obstacleSig}`;
      next.set(rec.hash, rec);
    }
    this.records.clear();
    for (const [k, v] of next.entries()) this.records.set(k, v);
  }

  public getStats(): { failureCount: number; blockedEdgeCount: number } {
    return {
      failureCount: this.records.size,
      blockedEdgeCount: this.blockedEdges.size,
    };
  }

  public clear(): void {
    this.records.clear();
    this.blockedEdges.clear();
  }
}

/**
 * Oscillation Dampener: detects rapid left-right-left steering thrashing
 * inside a rolling time window and locks steering to a smoothed directional bias.
 */
export class OscillationDampener {
  private lastSign: -1 | 0 | 1 = 0;
  private flipTimestamps: number[] = [];
  private lockedUntilSec = -1;
  private lockedBias: 1 | -1 = 1;
  private smoothedSteer = 0;

  public update(
    rawSteer: number,
    nowSec: number,
    windowSec: number,
    flipThreshold: number,
  ): { steer: number; locked: boolean; flipCount: number } {
    const deadzone = 0.22;
    const sign: -1 | 0 | 1 = rawSteer > deadzone ? 1 : rawSteer < -deadzone ? -1 : 0;

    if (sign !== 0 && this.lastSign !== 0 && sign !== this.lastSign) {
      this.flipTimestamps.push(nowSec);
    }
    if (sign !== 0) this.lastSign = sign;

    this.flipTimestamps = this.flipTimestamps.filter((t) => nowSec - t <= windowSec);
    const flipCount = this.flipTimestamps.length;

    if (flipCount >= flipThreshold && nowSec >= this.lockedUntilSec) {
      this.lockedUntilSec = nowSec + Math.max(1.5, windowSec * 0.65);
      this.lockedBias = this.smoothedSteer >= 0 ? 1 : -1;
    }

    const locked = nowSec < this.lockedUntilSec;
    if (locked) {
      // Hold gentle damped bias instead of oscillating violently
      const target = this.lockedBias * Math.min(0.45, Math.max(0.18, Math.abs(rawSteer) * 0.55));
      this.smoothedSteer = this.smoothedSteer * 0.78 + target * 0.22;
      return { steer: this.smoothedSteer, locked: true, flipCount };
    }

    this.smoothedSteer = this.smoothedSteer * 0.45 + rawSteer * 0.55;
    return { steer: this.smoothedSteer, locked: false, flipCount };
  }

  public reset(): void {
    this.lastSign = 0;
    this.flipTimestamps = [];
    this.lockedUntilSec = -1;
    this.smoothedSteer = 0;
  }
}

/**
 * Verified Safe Breadcrumb Trail for Rückwärts (reverse-trace) fallback
 * and Game AI respawn.
 */
export class BreadcrumbTrail {
  private readonly crumbs: (EgoPose & { isJunction: boolean; timestampSec: number })[] = [];
  private readonly maxSize: number;
  private readonly minSpacingM: number;

  constructor(maxSize = 64, minSpacingM = 4.5) {
    this.maxSize = maxSize;
    this.minSpacingM = minSpacingM;
  }

  public push(pose: EgoPose, timestampSec: number, isJunction = false): void {
    const last = this.crumbs[this.crumbs.length - 1];
    if (!last || Math.hypot(pose.x - last.x, pose.z - last.z) >= this.minSpacingM) {
      this.crumbs.push({ ...pose, isJunction, timestampSec });
      if (this.crumbs.length > this.maxSize) this.crumbs.shift();
    } else if (isJunction && !last.isJunction) {
      last.isJunction = true;
    }
  }

  public getLastSafeJunction(): EgoPose | null {
    for (let i = this.crumbs.length - 1; i >= 0; i--) {
      if (this.crumbs[i].isJunction) return this.crumbs[i];
    }
    return this.crumbs.length >= 2 ? this.crumbs[this.crumbs.length - 2] : this.crumbs[0] ?? null;
  }

  public getLatest(): EgoPose | null {
    return this.crumbs[this.crumbs.length - 1] ?? null;
  }

  public getReverseTraceTarget(current: EgoPose, minBackDistM = 4.0): EgoPose | null {
    for (let i = this.crumbs.length - 1; i >= 0; i--) {
      const c = this.crumbs[i];
      if (Math.hypot(c.x - current.x, c.z - current.z) >= minBackDistM) return c;
    }
    return this.crumbs[0] ?? null;
  }

  public shiftOrigin(dx: number, dz: number): void {
    for (const c of this.crumbs) {
      c.x -= dx;
      c.z -= dz;
    }
  }

  public clear(): void {
    this.crumbs.length = 0;
  }
}
