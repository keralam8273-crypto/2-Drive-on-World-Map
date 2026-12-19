export type SignalLightColor = 'green' | 'yellow' | 'red';

export interface TrafficSignalStop {
  /** Local chunk X coordinate of the stop line immediately before the zebra crossing */
  x: number;
  /** Local chunk Z coordinate of the stop line immediately before the zebra crossing */
  z: number;
  /** Unit vector X pointing toward the intersection along the approaching travel lane */
  approachX: number;
  /** Unit vector Z pointing toward the intersection along the approaching travel lane */
  approachZ: number;
  /** Signal timing group: 'A' (main axis) or 'B' (cross axis) */
  phase: 'A' | 'B';
  /** Intersection center local X */
  intersectionX: number;
  /** Intersection center local Z */
  intersectionZ: number;
  /** Road name for optional stop telemetry */
  roadName?: string;
}

const CYCLE_SECONDS = 26;

/**
 * Deterministic real-time traffic signal controller synchronized across 3D lamp bulbs,
 * AI road traffic stopping before zebra crossings, and player HUD signal alerts.
 */
export function getSignalStateForPhase(elapsedSec: number, phase: 'A' | 'B'): SignalLightColor {
  const t = ((elapsedSec % CYCLE_SECONDS) + CYCLE_SECONDS) % CYCLE_SECONDS;
  if (phase === 'A') {
    if (t < 9.5) return 'green';
    if (t < 12.2) return 'yellow';
    return 'red';
  }
  if (t < 13.0) return 'red';
  if (t < 22.5) return 'green';
  if (t < 25.2) return 'yellow';
  return 'red';
}
