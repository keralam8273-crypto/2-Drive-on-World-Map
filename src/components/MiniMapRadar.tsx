import { type MouseEvent, type MutableRefObject, useEffect, useRef } from 'react';
import type { RadarSnapshot } from '../street/missionTypes';
import type { StreetRoad } from '../street/osmStreetData';

interface MiniMapRadarProps {
  radarRef: MutableRefObject<RadarSnapshot>;
  onPinDestination: (wx: number, wz: number) => void;
  onClearDestination?: () => void;
  onOpenWorldNav?: () => void;
  hasPin?: boolean;
}

interface Pt {
  x: number;
  z: number;
}

interface GraphNode {
  id: number;
  x: number;
  z: number;
  edges: { to: number; w: number }[];
}

function quantKey(x: number, z: number): string {
  // Snap road endpoints within ~6m cells so connected OSM segments share graph nodes
  return `${Math.round(x / 6)}_${Math.round(z / 6)}`;
}

/**
 * Lightweight A* road pathfinder for the blue GPS navigation route.
 * Operates in world meters (road local + offset).
 */
function computeRoadRoute(
  roads: StreetRoad[],
  offX: number,
  offZ: number,
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
): Pt[] {
  if (!roads.length) {
    return [
      { x: startX, z: startZ },
      { x: goalX, z: goalZ },
    ];
  }

  const maxSearchR = Math.max(480, Math.hypot(goalX - startX, goalZ - startZ) * 1.65);
  const midX = (startX + goalX) * 0.5;
  const midZ = (startZ + goalZ) * 0.5;

  const nodes: GraphNode[] = [];
  const keyMap = new Map<string, number>();

  const getOrAdd = (x: number, z: number): number => {
    const k = quantKey(x, z);
    const existing = keyMap.get(k);
    if (existing !== undefined) return existing;
    const id = nodes.length;
    nodes.push({ id, x, z, edges: [] });
    keyMap.set(k, id);
    return id;
  };

  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    if (r.tier === 'footpath') continue;
    const pts = r.points;
    for (let j = 1; j < pts.length; j++) {
      const ax = pts[j - 1][0] + offX;
      const az = pts[j - 1][1] + offZ;
      const bx = pts[j][0] + offX;
      const bz = pts[j][1] + offZ;
      if (Math.hypot(ax - midX, az - midZ) > maxSearchR && Math.hypot(bx - midX, bz - midZ) > maxSearchR) {
        continue;
      }
      const a = getOrAdd(ax, az);
      const b = getOrAdd(bx, bz);
      if (a === b) continue;
      const w = Math.hypot(bx - ax, bz - az);
      nodes[a].edges.push({ to: b, w });
      nodes[b].edges.push({ to: a, w });
    }
  }

  if (nodes.length < 2) {
    return [
      { x: startX, z: startZ },
      { x: goalX, z: goalZ },
    ];
  }

  let startId = 0;
  let goalId = 0;
  let bestStartD = Infinity;
  let bestGoalD = Infinity;

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const ds = Math.hypot(n.x - startX, n.z - startZ);
    if (ds < bestStartD) {
      bestStartD = ds;
      startId = i;
    }
    const dg = Math.hypot(n.x - goalX, n.z - goalZ);
    if (dg < bestGoalD) {
      bestGoalD = dg;
      goalId = i;
    }
  }

  if (startId === goalId || bestStartD > 160 || bestGoalD > 200) {
    return [
      { x: startX, z: startZ },
      { x: goalX, z: goalZ },
    ];
  }

  const nCount = nodes.length;
  const gScore = new Float32Array(nCount).fill(Infinity);
  const fScore = new Float32Array(nCount).fill(Infinity);
  const cameFrom = new Int32Array(nCount).fill(-1);
  const closed = new Uint8Array(nCount);

  gScore[startId] = 0;
  fScore[startId] = Math.hypot(nodes[goalId].x - nodes[startId].x, nodes[goalId].z - nodes[startId].z);
  const open: number[] = [startId];

  let found = false;
  let guard = 0;
  while (open.length > 0 && guard++ < 2200) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestIdx]]) bestIdx = i;
    }
    const curr = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();

    if (curr === goalId) {
      found = true;
      break;
    }
    if (closed[curr]) continue;
    closed[curr] = 1;

    const cNode = nodes[curr];
    for (let e = 0; e < cNode.edges.length; e++) {
      const edge = cNode.edges[e];
      if (closed[edge.to]) continue;
      const tentative = gScore[curr] + edge.w;
      if (tentative < gScore[edge.to]) {
        cameFrom[edge.to] = curr;
        gScore[edge.to] = tentative;
        const tNode = nodes[edge.to];
        fScore[edge.to] = tentative + Math.hypot(nodes[goalId].x - tNode.x, nodes[goalId].z - tNode.z);
        open.push(edge.to);
      }
    }
  }

  if (!found) {
    return [
      { x: startX, z: startZ },
      { x: goalX, z: goalZ },
    ];
  }

  const rev: Pt[] = [{ x: goalX, z: goalZ }];
  let cur = goalId;
  while (cur !== -1) {
    rev.push({ x: nodes[cur].x, z: nodes[cur].z });
    cur = cameFrom[cur];
  }
  rev.push({ x: startX, z: startZ });
  rev.reverse();
  return rev;
}

function distToPolyline(px: number, pz: number, poly: Pt[]): { minDist: number; segIdx: number } {
  let minDist = Infinity;
  let segIdx = 0;
  for (let i = 1; i < poly.length; i++) {
    const ax = poly[i - 1].x;
    const az = poly[i - 1].z;
    const bx = poly[i].x;
    const bz = poly[i].z;
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
    const d = Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
    if (d < minDist) {
      minDist = d;
      segIdx = i - 1;
    }
  }
  return { minDist, segIdx };
}

export default function MiniMapRadar({
  radarRef,
  onPinDestination,
  onClearDestination,
  onOpenWorldNav,
  hasPin = false,
}: MiniMapRadarProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const routeCacheRef = useRef<{
    targetX: number;
    targetZ: number;
    roadCount: number;
    points: Pt[];
    offRouteSince: number | null;
    lastCalcMs: number;
  }>({
    targetX: NaN,
    targetZ: NaN,
    roadCount: -1,
    points: [],
    offRouteSince: null,
    lastCalcMs: 0,
  });
  const smoothZoomRangeRef = useRef(155);

  useEffect(() => {
    let rafId = 0;
    let lastDraw = 0;

    const draw = (now: number) => {
      rafId = requestAnimationFrame(draw);
      if (now - lastDraw < 33) return; // ~30fps crisp radar without bogging down mobile GPUs
      lastDraw = now;

      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const s = radarRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssSize = canvas.clientWidth || 116;
      const pxSize = Math.round(cssSize * dpr);
      if (canvas.width !== pxSize || canvas.height !== pxSize) {
        canvas.width = pxSize;
        canvas.height = pxSize;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const cx = cssSize * 0.5;
      const cy = cssSize * 0.5;
      const r = cx - 4;

      // Smooth dynamic speed zoom (meters visible from center to rim)
      const targetRange = s.isAir
        ? Math.min(680, 260 + s.speedKmh * 2.2 + s.altitudeM * 0.9)
        : Math.min(390, 130 + s.speedKmh * 2.35);
      smoothZoomRangeRef.current += (targetRange - smoothZoomRangeRef.current) * 0.08;
      const rangeM = smoothZoomRangeRef.current;
      const scale = r / rangeM;

      // Heading-up rotation helper:
      // Player forward is (-sin(h), -cos(h)).
      // Rotate world point relative to player so player forward maps straight UP (0, -1).
      const cosH = Math.cos(s.heading);
      const sinH = Math.sin(s.heading);
      const toScreen = (wx: number, wz: number): { sx: number; sy: number } => {
        const dx = wx - s.playerX;
        const dz = wz - s.playerZ;
        // Standard heading-up projection derived from fwd = (-sin(h), -cos(h)), right = (cos(h), -sin(h))
        const rx = dx * cosH - dz * sinH;
        const ry = dx * sinH + dz * cosH;
        return {
          sx: cx + rx * scale,
          sy: cy + ry * scale,
        };
      };

      // Clear & draw circular clipped radar interior
      ctx.clearRect(0, 0, cssSize, cssSize);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();

      // Clean tinted radar base (distinct minimal sky radar in air mode vs road map on ground)
      ctx.fillStyle = s.isAir ? 'rgba(9, 24, 46, 0.88)' : 'rgba(13, 21, 34, 0.90)';
      ctx.fillRect(0, 0, cssSize, cssSize);

      // Subtle concentric distance ring
      ctx.strokeStyle = s.isAir ? 'rgba(56, 189, 248, 0.16)' : 'rgba(148, 163, 184, 0.13)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.52, 0, Math.PI * 2);
      ctx.stroke();

      if (s.isAir) {
        // Minimal crosshair axes for clean aviation radar (zero road clutter!)
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.12)';
        ctx.beginPath();
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy + r);
        ctx.moveTo(cx - r, cy);
        ctx.lineTo(cx + r, cy);
        ctx.stroke();
      } else {
        // Ground mode: draw OSM roads relative to player
        const maxCull = rangeM * 1.45;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < s.roads.length; i++) {
            const road = s.roads[i];
            if (road.tier === 'footpath') continue;
            const isMajor = road.tier === 'highway' || road.tier === 'secondary';
            if ((pass === 0 && isMajor) || (pass === 1 && !isMajor)) continue;
            const pts = road.points;
            if (pts.length < 2) continue;

            ctx.strokeStyle =
              road.tier === 'highway'
                ? 'rgba(226, 232, 240, 0.62)'
                : road.tier === 'secondary'
                  ? 'rgba(148, 163, 184, 0.52)'
                  : 'rgba(100, 116, 139, 0.42)';
            ctx.lineWidth =
              road.tier === 'highway' ? 3.2 : road.tier === 'secondary' ? 2.2 : 1.3;

            let started = false;
            ctx.beginPath();
            for (let j = 0; j < pts.length; j++) {
              const wx = pts[j][0] + s.offsetX;
              const wz = pts[j][1] + s.offsetZ;
              if (Math.abs(wx - s.playerX) > maxCull && Math.abs(wz - s.playerZ) > maxCull) {
                started = false;
                continue;
              }
              const p = toScreen(wx, wz);
              if (!started) {
                ctx.moveTo(p.sx, p.sy);
                started = true;
              } else {
                ctx.lineTo(p.sx, p.sy);
              }
            }
            ctx.stroke();
          }
        }

        // Subtle bus stops (sky blue squares) & speed cameras (amber dots)
        ctx.fillStyle = '#38bdf8';
        for (let i = 0; i < s.busStops.length; i++) {
          const st = s.busStops[i];
          const p = toScreen(st.wx, st.wz);
          if (Math.hypot(p.sx - cx, p.sy - cy) > r - 3) continue;
          ctx.fillRect(p.sx - 2.2, p.sy - 2.2, 4.4, 4.4);
        }

        ctx.fillStyle = '#f59e0b';
        for (let i = 0; i < s.speedCameras.length; i++) {
          const cam = s.speedCameras[i];
          const p = toScreen(cam.wx, cam.wz);
          if (Math.hypot(p.sx - cx, p.sy - cy) > r - 3) continue;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Draw active target route (blue road-following route on ground, clean straight line in air)
      const target = s.activeTarget;
      let edgePinkAngle: number | null = null;

      if (target) {
        const targetPt = toScreen(target.x, target.z);
        const targetDistPx = Math.hypot(targetPt.sx - cx, targetPt.sy - cy);
        if (targetDistPx > r - 7) {
          edgePinkAngle = Math.atan2(targetPt.sy - cy, targetPt.sx - cx);
        }

        if (s.isAir) {
          // Clean direct line from aircraft to destination
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(targetPt.sx, targetPt.sy);
          ctx.stroke();
          ctx.setLineDash([]);

          // Direction arrowhead slightly ahead along line
          const ang = Math.atan2(targetPt.sy - cy, targetPt.sx - cx);
          const ad = Math.min(28, targetDistPx * 0.5);
          if (ad > 8) {
            const ax = cx + Math.cos(ang) * ad;
            const ay = cy + Math.sin(ang) * ad;
            ctx.save();
            ctx.translate(ax, ay);
            ctx.rotate(ang);
            ctx.fillStyle = '#7dd3fc';
            ctx.beginPath();
            ctx.moveTo(6, 0);
            ctx.lineTo(-4, -4);
            ctx.lineTo(-4, 4);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }
        } else {
          // Ground mode: prefer real OSRM road route when navigating to a world geo destination
          const extPts = s.routeWorldPts;
          let routePts: Pt[];
          let activeSegIdx = 0;

          if (extPts && extPts.length >= 2) {
            routePts = extPts.map(([x, z]) => ({ x, z }));
            const check = distToPolyline(s.playerX, s.playerZ, routePts);
            activeSegIdx = check.segIdx;
          } else {
            // Fallback: local A* road-following blue route on OSM chunks
            const cache = routeCacheRef.current;
            const targetMoved =
              !Number.isFinite(cache.targetX) ||
              Math.hypot(cache.targetX - target.x, cache.targetZ - target.z) > 12;
            const roadsChanged =
              cache.roadCount < 1 && s.roads.length > 0 && now - cache.lastCalcMs > 1200;

            let needRecalc = targetMoved || roadsChanged;

            if (!needRecalc && cache.points.length >= 2) {
              const check = distToPolyline(s.playerX, s.playerZ, cache.points);
              activeSegIdx = check.segIdx;
              if (check.minDist > 55) {
                // Require genuine sustained off-route (>2.2s) before rerouting — zero turn jitter!
                if (cache.offRouteSince === null) {
                  cache.offRouteSince = now;
                } else if (now - cache.offRouteSince > 2200 && now - cache.lastCalcMs > 1800) {
                  needRecalc = true;
                }
              } else {
                cache.offRouteSince = null;
              }
            }

            if (needRecalc) {
              cache.points = computeRoadRoute(
                s.roads,
                s.offsetX,
                s.offsetZ,
                s.playerX,
                s.playerZ,
                target.x,
                target.z,
              );
              cache.targetX = target.x;
              cache.targetZ = target.z;
              cache.roadCount = s.roads.length;
              cache.offRouteSince = null;
              cache.lastCalcMs = now;
              activeSegIdx = 0;
            }
            routePts = cache.points;
          }

          if (routePts.length >= 2) {
            ctx.strokeStyle = '#3b82f6';
            ctx.lineWidth = 3.2;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            const p0 = toScreen(s.playerX, s.playerZ);
            ctx.moveTo(p0.sx, p0.sy);
            for (let i = activeSegIdx + 1; i < routePts.length; i++) {
              const pi = toScreen(routePts[i].x, routePts[i].z);
              ctx.lineTo(pi.sx, pi.sy);
            }
            ctx.stroke();

            // Blue route direction/turn arrow slightly ahead of player
            const nextIdx = Math.min(routePts.length - 1, activeSegIdx + 1);
            const lookPt = toScreen(routePts[nextIdx].x, routePts[nextIdx].z);
            const ldx = lookPt.sx - cx;
            const ldy = lookPt.sy - cy;
            const lDist = Math.hypot(ldx, ldy);
            if (lDist > 12) {
              const ang = Math.atan2(ldy, ldx);
              const ad = Math.min(26, lDist * 0.65);
              ctx.save();
              ctx.translate(cx + Math.cos(ang) * ad, cy + Math.sin(ang) * ad);
              ctx.rotate(ang);
              ctx.fillStyle = '#eff6ff';
              ctx.strokeStyle = '#1d4ed8';
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(6.2, 0);
              ctx.lineTo(-4.2, -4.1);
              ctx.lineTo(-2.2, 0);
              ctx.lineTo(-4.2, 4.1);
              ctx.closePath();
              ctx.fill();
              ctx.stroke();
              ctx.restore();
            }
          }
        }

        // GTA Vice City hot-pink destination dot when inside radar circle
        if (edgePinkAngle === null) {
          ctx.fillStyle = '#ff2ea6';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(targetPt.sx, targetPt.sy, 5.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Player marker centered, always facing straight UP
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(5.2, 5.5);
      ctx.lineTo(0, 2.5);
      ctx.lineTo(-5.2, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore(); // end circle clip

      // Crisp circular bezel ring
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.42)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      // Rotating 'N' (North) indicator on the circular rim
      const northPt = toScreen(s.playerX, s.playerZ - 100);
      const nAng = Math.atan2(northPt.sy - cy, northPt.sx - cx);
      const nx = cx + Math.cos(nAng) * (r - 1);
      const ny = cy + Math.sin(nAng) * (r - 1);
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(nx, ny, 7.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 8.5px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', nx, ny + 0.4);

      // GTA Vice City hot-pink edge chevron marker when target lies outside radar circle
      if (edgePinkAngle !== null) {
        const px = cx + Math.cos(edgePinkAngle) * (r - 1);
        const py = cy + Math.sin(edgePinkAngle) * (r - 1);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(edgePinkAngle);
        ctx.fillStyle = '#ff2ea6';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(7.5, 0);
        ctx.lineTo(-4.5, -5.5);
        ctx.lineTo(-2, 0);
        ctx.lineTo(-4.5, 5.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [radarRef]);

  const handleRadarClick = (e: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.5;
    const r = cx - 4;
    const sx = e.clientX - rect.left - cx;
    const sy = e.clientY - rect.top - cy;
    if (Math.hypot(sx, sy) > r) return;

    if (onOpenWorldNav) {
      onOpenWorldNav();
      return;
    }

    const s = radarRef.current;
    const scale = r / smoothZoomRangeRef.current;
    const rx = sx / scale;
    const ry = sy / scale;

    // Exact inverse of toScreen rotation matrix
    const cosH = Math.cos(s.heading);
    const sinH = Math.sin(s.heading);
    const dx = rx * cosH + ry * sinH;
    const dz = -rx * sinH + ry * cosH;
    onPinDestination(s.playerX + dx, s.playerZ + dz);
  };

  return (
    <div className="pointer-events-auto relative flex flex-col items-start gap-1">
      <div className="relative h-[108px] w-[108px] sm:h-[126px] sm:w-[126px] rounded-full shadow-[0_6px_22px_rgba(0,0,0,0.55)]">
        <canvas
          ref={canvasRef}
          onClick={handleRadarClick}
          title={onOpenWorldNav ? 'Tap radar to open World Map & Navigation' : 'Tap anywhere on radar to pin destination'}
          aria-label="Circular rotating radar minimap — tap to open world navigation map"
          className="h-full w-full rounded-full cursor-pointer block"
        />
        {hasPin && onClearDestination && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClearDestination();
            }}
            aria-label="Clear pinned destination"
            title="Clear destination pin"
            className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-[#ff2ea6] border border-white text-white text-[10px] font-bold flex items-center justify-center shadow"
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}
