import { LANDMARK_PRESETS, OsmLayerConfig } from '../globe/osmLayers';
import { ElevationField, latLonToLocalMeters } from './elevationProvider';
import { getRegisteredCachedPlaces } from './offlineCache';
import {
  clipNonBridgeRoadsOutOfWater,
  deduplicateOverlappingRoads,
  RoadTier,
  StreetBorder,
  StreetPlaceSign,
  StreetPolygon,
  StreetRailway,
  StreetRoad,
  StreetWaterway,
  StreetWorldData,
} from './osmStreetData';
import { RegionProfile } from './regionProfile';
import {
  computeCoveringTiles,
  getLoadedStreetTileImage,
  tileBoundsLocalMeters,
  TileImageLookup,
} from './streetTileUnderlay';

export interface KnownMapPlace {
  name: string;
  localLabel?: string;
  lat: number;
  lon: number;
  isPanchayat?: boolean;
}

export const KNOWN_MAP_PLACES: KnownMapPlace[] = [
  ...LANDMARK_PRESETS.map((p) => ({
    name: p.name,
    localLabel: p.localLabel,
    lat: p.lat,
    lon: p.lon,
    isPanchayat: p.id === 'kadappuram',
  })),
  { name: 'Chavakkad', localLabel: 'ചാവക്കാട്', lat: 10.591, lon: 76.021, isPanchayat: true },
  { name: 'Guruvayur', localLabel: 'ഗുരുവായൂർ', lat: 10.595, lon: 76.041, isPanchayat: true },
  { name: 'Blangad', localLabel: 'ബ്ലാങ്ങാട്', lat: 10.576, lon: 76.013, isPanchayat: true },
  { name: 'Orumanayur', localLabel: 'ഒരുമനയൂർ', lat: 10.556, lon: 76.042, isPanchayat: true },
  { name: 'Vatanappally', localLabel: 'വാടാനപ്പള്ളി', lat: 10.456, lon: 76.058, isPanchayat: true },
  { name: 'Engandiyur', localLabel: 'ഏങ്ങണ്ടിയൂർ', lat: 10.491, lon: 76.052, isPanchayat: true },
  { name: 'Thrissur', localLabel: 'തൃശ്ശൂർ', lat: 10.5276, lon: 76.2144 },
  { name: 'Kodungallur', localLabel: 'കൊടുങ്ങല്ലൂർ', lat: 10.2233, lon: 76.197 },
  { name: 'Ponnani', localLabel: 'പൊന്നാനി', lat: 10.7677, lon: 75.9255 },
  { name: 'Kochi', localLabel: 'കൊച്ചി', lat: 9.9312, lon: 76.2673 },
  { name: 'Triprayar', localLabel: 'തൃപ്രയാർ', lat: 10.4225, lon: 76.1038 },
  { name: 'Kunnamkulam', localLabel: 'കുന്നംകുളം', lat: 10.6512, lon: 76.0715 },
  { name: 'Westminster', lat: 51.4975, lon: -0.1357 },
  { name: 'Greenwich', lat: 51.4826, lon: 0.0077 },
  { name: 'Heathrow', lat: 51.47, lon: -0.4543 },
  { name: 'Shinjuku', lat: 35.6938, lon: 139.7034 },
  { name: 'Yokohama', lat: 35.4437, lon: 139.638 },
  { name: 'Haneda Airport', lat: 35.5494, lon: 139.7798 },
  { name: 'Brooklyn', lat: 40.6782, lon: -73.9442 },
  { name: 'JFK Airport', lat: 40.6413, lon: -73.7781 },
  { name: 'La Défense', lat: 48.8918, lon: 2.2384 },
  { name: 'Versailles', lat: 48.8014, lon: 2.1301 },
];

export interface ActiveStreetMarkerHint {
  title: string;
  subtitle?: string;
  lat: number;
  lon: number;
}

/**
 * Gathers nearby map/label place names from loaded landmarks, cached places,
 * active marker, and nearby named towns for immediate roadside name boards.
 */
export function collectMapPlaceNames(
  centerLat: number,
  centerLon: number,
  halfExtent: number,
  region: RegionProfile,
  activeMarker?: ActiveStreetMarkerHint | null,
): StreetPlaceSign[] {
  const out: StreetPlaceSign[] = [];
  const seen = new Set<string>();
  const maxBoardCoord = Math.max(120, halfExtent - 85);

  const pushCandidate = (
    rawName: string | undefined,
    localLabel: string | undefined,
    lat: number,
    lon: number,
    isPanchayat: boolean,
  ) => {
    const clean = rawName?.split('(')[0].trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;

    const [lx, lz] = latLonToLocalMeters(lat, lon, centerLat, centerLon);
    const dist = Math.hypot(lx, lz);
    if (dist > 3400) return;

    seen.add(key);
    // Keep signboards inside visible road zone even if locality pin sits slightly outside chunk center
    const scale = dist > maxBoardCoord ? maxBoardCoord / dist : 1;
    const sx = lx * scale;
    const sz = lz * scale;

    const preferredName = clean;

    out.push({
      name: preferredName,
      localName: localLabel,
      x: sx,
      z: sz,
      isPanchayat,
    });
  };

  if (activeMarker) {
    pushCandidate(
      activeMarker.title,
      activeMarker.subtitle,
      activeMarker.lat,
      activeMarker.lon,
      /panchayat|kadappuram|grama/i.test(activeMarker.title),
    );
  }

  for (const reg of getRegisteredCachedPlaces()) {
    pushCandidate(reg.name, reg.localLabel, reg.lat, reg.lon, true);
  }

  for (const known of KNOWN_MAP_PLACES) {
    pushCandidate(known.name, known.localLabel, known.lat, known.lon, Boolean(known.isPanchayat));
  }

  return out;
}

const EXTRACT_GRID = 192;

function rdpSimplify(pts: [number, number][], epsilon: number): [number, number][] {
  if (pts.length <= 2) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const dx = last[0] - first[0];
  const dz = last[1] - first[1];
  const len = Math.hypot(dx, dz) || 1;

  let maxDist = 0;
  let maxIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const px = pts[i][0] - first[0];
    const pz = pts[i][1] - first[1];
    const d = Math.abs(px * dz - pz * dx) / len;
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(pts.slice(0, maxIdx + 1), epsilon);
    const right = rdpSimplify(pts.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function smoothPolylineOnce(pts: [number, number][]): [number, number][] {
  if (pts.length <= 2) return pts;
  const out: [number, number][] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    out.push([
      prev[0] * 0.25 + cur[0] * 0.5 + next[0] * 0.25,
      prev[1] * 0.25 + cur[1] * 0.5 + next[1] * 0.25,
    ]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function polylineLengthMeters(pts: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return total;
}

function runZhangSuenThinning(mask: Uint8Array, w: number, h: number, maxPasses = 6): void {
  const toClear = new Uint8Array(w * h);
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;

    for (let step = 0; step < 2; step++) {
      toClear.fill(0);
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const idx = row + x;
          if (!mask[idx]) continue;

          const p2 = mask[(y - 1) * w + x];
          const p3 = mask[(y - 1) * w + x + 1];
          const p4 = mask[row + x + 1];
          const p5 = mask[(y + 1) * w + x + 1];
          const p6 = mask[(y + 1) * w + x];
          const p7 = mask[(y + 1) * w + x - 1];
          const p8 = mask[row + x - 1];
          const p9 = mask[(y - 1) * w + x - 1];

          const bp = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (bp < 2 || bp > 6) continue;

          let ap = 0;
          if (p2 === 0 && p3 === 1) ap++;
          if (p3 === 0 && p4 === 1) ap++;
          if (p4 === 0 && p5 === 1) ap++;
          if (p5 === 0 && p6 === 1) ap++;
          if (p6 === 0 && p7 === 1) ap++;
          if (p7 === 0 && p8 === 1) ap++;
          if (p8 === 0 && p9 === 1) ap++;
          if (p9 === 0 && p2 === 1) ap++;
          if (ap !== 1) continue;

          if (step === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          }
          toClear[idx] = 1;
          changed = true;
        }
      }
      for (let i = 0; i < toClear.length; i++) {
        if (toClear[i]) mask[i] = 0;
      }
    }

    if (!changed) break;
  }
}

/**
 * Directly extracts 3D roads, water bodies, green groves, and map place labels
 * synchronously from already-loaded/cached 2D OSM map tiles covering the zoomed globe.
 */
export function extractDirectMapStreetWorld(
  centerLat: number,
  centerLon: number,
  halfExtent: number,
  layer: OsmLayerConfig,
  region: RegionProfile,
  elevation: ElevationField,
  tileLookup: TileImageLookup | null,
  activeMarker?: ActiveStreetMarkerHint | null,
): StreetWorldData {
  const places = collectMapPlaceNames(centerLat, centerLon, halfExtent, region, activeMarker);

  const size = EXTRACT_GRID;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const fallbackEmpty = (): StreetWorldData => ({
    centerLat,
    centerLon,
    radiusMeters: halfExtent,
    polygons: [],
    waterways: [],
    aeroways: [],
    railways: [],
    windmills: [],
    borders: [],
    props: [],
    roads: [],
    buildings: [],
    places,
    treePoints: [],
    source: 'map-direct',
    sourceMirror: layer.name,
  });

  if (!ctx) return fallbackEmpty();

  const toPxX = (xEast: number) => ((xEast + halfExtent) / (halfExtent * 2)) * size;
  const toPxY = (zSouth: number) => ((zSouth + halfExtent) / (halfExtent * 2)) * size;

  const zPrimary = Math.min(16, layer.maxZoom);
  const zDetail = layer.maxZoom >= 17 ? 17 : zPrimary;
  const primaryTiles = computeCoveringTiles(centerLat, centerLon, halfExtent, zPrimary);
  const detailTiles = zDetail > zPrimary ? computeCoveringTiles(centerLat, centerLon, 340, zDetail) : [];

  let paintedAny = false;
  let hasDetailOrPrimary = false;

  const drawTile = (z: number, x: number, y: number, img: HTMLImageElement) => {
    const { x0, z0, x1, z1 } = tileBoundsLocalMeters(z, x, y, centerLat, centerLon);
    const px = toPxX(x0);
    const py = toPxY(z0);
    const pw = toPxX(x1) - px;
    const ph = toPxY(z1) - py;
    if (pw <= 0 || ph <= 0) return false;
    ctx.drawImage(img, px - 0.5, py - 0.5, pw + 1, ph + 1);
    return true;
  };

  ctx.fillStyle = region.grassColor;
  ctx.fillRect(0, 0, size, size);

  const drawnAncestors = new Set<string>();
  for (const t of primaryTiles) {
    if (getLoadedStreetTileImage(layer, zPrimary, t.x, t.y, tileLookup)) continue;
    const ancestor = tileLookup?.getBestAncestorTile(zPrimary - 1, t.x >> 1, t.y >> 1) ?? null;
    if (ancestor && ancestor.z >= 13) {
      const aKey = `${ancestor.z}/${ancestor.x}/${ancestor.y}`;
      if (!drawnAncestors.has(aKey)) {
        drawnAncestors.add(aKey);
        if (drawTile(ancestor.z, ancestor.x, ancestor.y, ancestor.image)) paintedAny = true;
      }
    }
  }

  for (const t of primaryTiles) {
    const img = getLoadedStreetTileImage(layer, zPrimary, t.x, t.y, tileLookup);
    if (img && drawTile(zPrimary, t.x, t.y, img)) {
      paintedAny = true;
      hasDetailOrPrimary = true;
    }
  }

  for (const t of detailTiles) {
    const img = getLoadedStreetTileImage(layer, zDetail, t.x, t.y, tileLookup);
    if (img && drawTile(zDetail, t.x, t.y, img)) {
      paintedAny = true;
      hasDetailOrPrimary = true;
    }
  }

  if (!paintedAny) {
    return fallbackEmpty();
  }

  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(0, 0, size, size).data;
  } catch {
    return fallbackEmpty();
  }

  const totalPx = size * size;
  const waterMask = new Uint8Array(totalPx);
  const candidateTier = new Uint8Array(totalPx); // 0=none, 1=footpath/track, 2=local, 3=secondary, 4=highway
  const railMask = new Uint8Array(totalPx);
  const borderMask = new Uint8Array(totalPx);
  const treePoints: [number, number][] = [];
  const isDarkLayer = layer.id === 'carto-dark';
  const metersPerPx = (halfExtent * 2) / size;

  for (let y = 0; y < size; y++) {
    const zSouth = ((y + 0.5) / size) * (halfExtent * 2) - halfExtent;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const idx = row + x;
      const p4 = idx * 4;
      const r = pixels[p4];
      const g = pixels[p4 + 1];
      const b = pixels[p4 + 2];

      const xEast = ((x + 0.5) / size) * (halfExtent * 2) - halfExtent;
      const coastWater = elevation.isCoastal && elevation.sampleRawElevation(xEast, zSouth) <= 0.24;

      const isWaterPx = isDarkLayer
        ? b > r + 7 && b <= 72 && g <= 52
        : (b - r >= 15 && b >= g - 2 && r < 205) || (b > 170 && g > 170 && r < 175 && b > r + 15);

      if (coastWater || isWaterPx) {
        waterMask[idx] = 1;
        continue;
      }

      // Skip detailed vector tracing if only very coarse globe ancestor tiles were drawn (< Z15)
      if (!hasDetailOrPrimary) continue;

      if (isDarkLayer) {
        if (r >= 58 && r <= 145 && g >= 58 && g <= 145 && b >= 66 && Math.abs(r - g) < 28) {
          candidateTier[idx] = r >= 100 ? 4 : 3;
        }
        continue;
      }

      // Purple / magenta border lines (country/state/municipal administrative boundaries)
      if (r >= 145 && b >= 145 && g <= Math.min(r, b) - 24) {
        borderMask[idx] = 1;
        continue;
      }

      // Neutral dark/medium grey linear lines -> railway corridors
      if (
        r >= 82 &&
        r <= 152 &&
        Math.abs(r - g) <= 10 &&
        Math.abs(g - b) <= 10
      ) {
        railMask[idx] = 1;
        continue;
      }

      // OSM / Voyager / Humanitarian / Topo color-coded roads
      if (r >= 216 && g >= 105 && g <= 232 && b <= 198 && r - b >= 26) {
        candidateTier[idx] = 4; // Motorway / trunk / primary (orange-red/pink-salmon)
      } else if (r >= 232 && g >= 222 && b >= 140 && b <= 212 && r - b >= 18) {
        candidateTier[idx] = 3; // Secondary / tertiary (yellow/cream)
      } else if (r >= 243 && g >= 243 && b >= 241) {
        candidateTier[idx] = 2; // Local residential street (crisp white)
      } else if (r >= 150 && r <= 206 && g >= 112 && g <= 165 && b <= 116 && r - b >= 36) {
        candidateTier[idx] = 1; // Unpaved track / footpath (brown/tan)
      } else if (
        x % 5 === 2 &&
        y % 5 === 2 &&
        g > r + 12 &&
        g > b + 12 &&
        g >= 155 &&
        treePoints.length < 220
      ) {
        // Mapped park / orchard / palm grove patches -> seed foliage inside them
        treePoints.push([xEast, zSouth]);
      }
    }
  }

  // Reject wide solid fills (beaches, wide plazas, bright label boxes) while preserving linear roads
  const roadBin = new Uint8Array(totalPx);
  const horizSpan = new Uint16Array(totalPx);
  const vertSpan = new Uint16Array(totalPx);

  for (let y = 0; y < size; y++) {
    const row = y * size;
    let x = 0;
    while (x < size) {
      if (candidateTier[row + x] === 0) {
        x++;
        continue;
      }
      let end = x;
      while (end < size && candidateTier[row + end] > 0) end++;
      const runLen = end - x;
      for (let k = x; k < end; k++) horizSpan[row + k] = runLen;
      x = end;
    }
  }

  for (let x = 0; x < size; x++) {
    let y = 0;
    while (y < size) {
      if (candidateTier[y * size + x] === 0) {
        y++;
        continue;
      }
      let end = y;
      while (end < size && candidateTier[end * size + x] > 0) end++;
      const runLen = end - y;
      for (let k = y; k < end; k++) vertSpan[k * size + x] = runLen;
      y = end;
    }
  }

  for (let y = 2; y < size - 2; y++) {
    const row = y * size;
    for (let x = 2; x < size - 2; x++) {
      const idx = row + x;
      const tier = candidateTier[idx];
      if (tier === 0) continue;

      // Wide rectangular fill in both X and Y is beach/building/label background, not a linear road
      const maxThickness = tier <= 2 ? 4 : 6;
      if (horizSpan[idx] >= maxThickness && vertSpan[idx] >= maxThickness) {
        continue;
      }

      // Require white local streets to have subtle edge contrast against nearby pixels
      if (tier === 2) {
        const idxL = pixels[(row + x - 2) * 4];
        const idxR = pixels[(row + x + 2) * 4];
        const idxU = pixels[((y - 2) * size + x) * 4];
        const idxD = pixels[((y + 2) * size + x) * 4];
        const curR = pixels[idx * 4];
        if (Math.max(curR - idxL, curR - idxR, curR - idxU, curR - idxD) < 6) {
          continue;
        }
      }

      roadBin[idx] = 1;
    }
  }

  // 1px morphological closing so road labels or dashed ticks don't fragment a street
  const closed = new Uint8Array(roadBin);
  for (let y = 1; y < size - 1; y++) {
    const row = y * size;
    for (let x = 1; x < size - 1; x++) {
      const idx = row + x;
      if (closed[idx] || waterMask[idx]) continue;
      const lr = roadBin[idx - 1] && roadBin[idx + 1];
      const ud = roadBin[(y - 1) * size + x] && roadBin[(y + 1) * size + x];
      const d1 = roadBin[(y - 1) * size + x - 1] && roadBin[(y + 1) * size + x + 1];
      const d2 = roadBin[(y - 1) * size + x + 1] && roadBin[(y + 1) * size + x - 1];
      if (lr || ud || d1 || d2) {
        closed[idx] = 1;
      }
    }
  }

  runZhangSuenThinning(closed, size, size, 6);

  // Trace connected 1px skeleton lines into clean StreetRoad polylines
  const visited = new Uint8Array(totalPx);
  const nbrOffsets: [number, number][] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];

  const degreeAt = (x: number, y: number): number => {
    let count = 0;
    for (const [dx, dy] of nbrOffsets) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < size && ny >= 0 && ny < size && closed[ny * size + nx]) {
        count++;
      }
    }
    return count;
  };

  const traceFrom = (startX: number, startY: number): { pts: [number, number][]; tierSum: number; count: number } => {
    const rawPts: [number, number][] = [];
    let tierSum = 0;
    let count = 0;
    let cx = startX;
    let cy = startY;
    let prevDx = 0;
    let prevDy = 0;

    while (true) {
      const cIdx = cy * size + cx;
      visited[cIdx] = 1;
      rawPts.push([
        ((cx + 0.5) / size) * (halfExtent * 2) - halfExtent,
        ((cy + 0.5) / size) * (halfExtent * 2) - halfExtent,
      ]);
      const t = candidateTier[cIdx];
      if (t > 0) {
        tierSum += t;
        count += 1;
      }

      let bestNx = -1;
      let bestNy = -1;
      let bestAlign = -999;

      for (const [dx, dy] of nbrOffsets) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
        const nIdx = ny * size + nx;
        if (!closed[nIdx] || visited[nIdx]) continue;
        const align = prevDx === 0 && prevDy === 0 ? 0 : dx * prevDx + dy * prevDy;
        if (align > bestAlign) {
          bestAlign = align;
          bestNx = nx;
          bestNy = ny;
        }
      }

      if (bestNx < 0) break;
      prevDx = bestNx - cx;
      prevDy = bestNy - cy;
      cx = bestNx;
      cy = bestNy;
    }

    return { pts: rawPts, tierSum, count };
  };

  const roads: StreetRoad[] = [];

  const pushTracedChain = (pts: [number, number][], tierSum: number, count: number) => {
    if (pts.length < 2) return;
    const lenM = polylineLengthMeters(pts);
    if (lenM < Math.max(8.5, metersPerPx * 1.25)) return;

    const smoothed = smoothPolylineOnce(pts);
    const simplified = rdpSimplify(smoothed, 3.2);
    if (simplified.length < 2) return;

    const avgTier = count > 0 ? tierSum / count : 2.0;
    let tier: RoadTier = 'local';
    let width = 4.6;
    if (avgTier >= 3.45) {
      tier = 'highway';
      width = 10.0;
    } else if (avgTier >= 2.55) {
      tier = 'secondary';
      width = 6.9;
    } else if (avgTier < 1.45) {
      tier = 'footpath';
      width = 2.6;
    }

    roads.push({
      points: simplified,
      tier,
      width,
      isBridge: false,
    });
  };

  // Pass 1: endpoints & junctions first so open & disconnected road branches trace cleanly
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const idx = y * size + x;
      if (!closed[idx] || visited[idx]) continue;
      if (degreeAt(x, y) !== 2) {
        const traced = traceFrom(x, y);
        pushTracedChain(traced.pts, traced.tierSum, traced.count);
      }
    }
  }

  // Pass 2: closed loops (roundabouts / ring roads)
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const idx = y * size + x;
      if (!closed[idx] || visited[idx]) continue;
      const traced = traceFrom(x, y);
      pushTracedChain(traced.pts, traced.tierSum, traced.count);
    }
  }

  // Trace linear river/stream channels from blue water pixels (narrower than wide ocean/lake polygons)
  const waterways: StreetWaterway[] = [];
  const riverBin = new Uint8Array(totalPx);
  const wHoriz = new Uint16Array(totalPx);
  const wVert = new Uint16Array(totalPx);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    let x = 0;
    while (x < size) {
      if (!waterMask[row + x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < size && waterMask[row + end]) end++;
      const runLen = end - x;
      for (let k = x; k < end; k++) wHoriz[row + k] = runLen;
      x = end;
    }
  }
  for (let x = 0; x < size; x++) {
    let y = 0;
    while (y < size) {
      if (!waterMask[y * size + x]) {
        y++;
        continue;
      }
      let end = y;
      while (end < size && waterMask[end * size + x]) end++;
      const runLen = end - y;
      for (let k = y; k < end; k++) wVert[k * size + x] = runLen;
      y = end;
    }
  }
  for (let y = 2; y < size - 2; y++) {
    const row = y * size;
    for (let x = 2; x < size - 2; x++) {
      const idx = row + x;
      if (!waterMask[idx]) continue;
      if (wHoriz[idx] >= 8 && wVert[idx] >= 8) continue;
      const zSouth = ((y + 0.5) / size) * (halfExtent * 2) - halfExtent;
      const xEast = ((x + 0.5) / size) * (halfExtent * 2) - halfExtent;
      if (elevation.isCoastal && elevation.sampleRawElevation(xEast, zSouth) <= 0.14) continue;
      riverBin[idx] = 1;
    }
  }
  runZhangSuenThinning(riverBin, size, size, 6);
  const riverVisited = new Uint8Array(totalPx);
  const traceRiverFrom = (sx: number, sy: number): [number, number][] => {
    const pts: [number, number][] = [];
    let cx = sx;
    let cy = sy;
    let prevDx = 0;
    let prevDy = 0;
    while (true) {
      const cIdx = cy * size + cx;
      riverVisited[cIdx] = 1;
      pts.push([
        ((cx + 0.5) / size) * (halfExtent * 2) - halfExtent,
        ((cy + 0.5) / size) * (halfExtent * 2) - halfExtent,
      ]);
      let bestNx = -1;
      let bestNy = -1;
      let bestAlign = -999;
      for (const [dx, dy] of nbrOffsets) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
        const nIdx = ny * size + nx;
        if (!riverBin[nIdx] || riverVisited[nIdx]) continue;
        const align = prevDx === 0 && prevDy === 0 ? 0 : dx * prevDx + dy * prevDy;
        if (align > bestAlign) {
          bestAlign = align;
          bestNx = nx;
          bestNy = ny;
        }
      }
      if (bestNx < 0) break;
      prevDx = bestNx - cx;
      prevDy = bestNy - cy;
      cx = bestNx;
      cy = bestNy;
    }
    return pts;
  };
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const idx = y * size + x;
      if (!riverBin[idx] || riverVisited[idx]) continue;
      const raw = traceRiverFrom(x, y);
      if (raw.length >= 3 && polylineLengthMeters(raw) >= 16) {
        const simplified = rdpSimplify(smoothPolylineOnce(raw), 3.6);
        if (simplified.length >= 2) {
          waterways.push({ points: simplified, width: Math.max(8.5, metersPerPx * 1.45) });
        }
      }
    }
  }

  // Coarse water polygon blocks so foliage & cars strictly stay clear of mapped water
  const polygons: StreetPolygon[] = [];
  const blockSize = 8; // 8px = ~56m blocks
  for (let by = 0; by < size; by += blockSize) {
    for (let bx = 0; bx < size; bx += blockSize) {
      let waterHits = 0;
      const samples = blockSize * blockSize;
      for (let dy = 0; dy < blockSize && by + dy < size; dy++) {
        for (let dx = 0; dx < blockSize && bx + dx < size; dx++) {
          if (waterMask[(by + dy) * size + (bx + dx)]) waterHits++;
        }
      }
      if (waterHits >= samples * 0.6) {
        const x0 = (bx / size) * (halfExtent * 2) - halfExtent;
        const z0 = (by / size) * (halfExtent * 2) - halfExtent;
        const x1 = (Math.min(size, bx + blockSize) / size) * (halfExtent * 2) - halfExtent;
        const z1 = (Math.min(size, by + blockSize) / size) * (halfExtent * 2) - halfExtent;
        polygons.push({
          kind: 'water',
          points: [
            [x0, z0],
            [x1, z0],
            [x1, z1],
            [x0, z1],
          ],
        });
      }
    }
  }

  // Trace railway tracks & purple border lines into 3D railways and borders
  const railways: StreetRailway[] = [];
  const borders: StreetBorder[] = [];

  const traceLinearMask = (mask: Uint8Array, minMeters: number): [number, number][][] => {
    const outChains: [number, number][][] = [];
    // Bridge 1px gaps for dashed lines (railways & borders are dashed on OSM)
    const bridged = new Uint8Array(mask);
    for (let y = 2; y < size - 2; y++) {
      const row = y * size;
      for (let x = 2; x < size - 2; x++) {
        const idx = row + x;
        if (bridged[idx]) continue;
        const lr = mask[idx - 1] && (mask[idx + 1] || mask[idx + 2]);
        const ud = mask[(y - 1) * size + x] && (mask[(y + 1) * size + x] || mask[(y + 2) * size + x]);
        if (lr || ud) bridged[idx] = 1;
      }
    }
    runZhangSuenThinning(bridged, size, size, 5);
    const maskVis = new Uint8Array(totalPx);
    const traceOne = (sx: number, sy: number): [number, number][] => {
      const pts: [number, number][] = [];
      let cx = sx;
      let cy = sy;
      let pdx = 0;
      let pdy = 0;
      while (true) {
        const cIdx = cy * size + cx;
        maskVis[cIdx] = 1;
        pts.push([
          ((cx + 0.5) / size) * (halfExtent * 2) - halfExtent,
          ((cy + 0.5) / size) * (halfExtent * 2) - halfExtent,
        ]);
        let bnx = -1;
        let bny = -1;
        let bAlign = -999;
        for (const [dx, dy] of nbrOffsets) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
          const nIdx = ny * size + nx;
          if (!bridged[nIdx] || maskVis[nIdx]) continue;
          const align = pdx === 0 && pdy === 0 ? 0 : dx * pdx + dy * pdy;
          if (align > bAlign) {
            bAlign = align;
            bnx = nx;
            bny = ny;
          }
        }
        if (bnx < 0) break;
        pdx = bnx - cx;
        pdy = bny - cy;
        cx = bnx;
        cy = bny;
      }
      return pts;
    };
    for (let y = 1; y < size - 1; y++) {
      for (let x = 1; x < size - 1; x++) {
        const idx = y * size + x;
        if (!bridged[idx] || maskVis[idx]) continue;
        const pts = traceOne(x, y);
        if (pts.length >= 3 && polylineLengthMeters(pts) >= minMeters) {
          const simplified = rdpSimplify(smoothPolylineOnce(pts), 3.6);
          if (simplified.length >= 2) outChains.push(simplified);
        }
      }
    }
    return outChains;
  };

  if (hasDetailOrPrimary) {
    for (const chain of traceLinearMask(railMask, 26)) {
      railways.push({ points: chain, kind: 'rail', isBridge: false });
    }
    for (const chain of traceLinearMask(borderMask, 24)) {
      borders.push({ points: chain, kind: 'admin-border', height: 1.25 });
    }
  }

  const cleanedRoads = deduplicateOverlappingRoads(
    clipNonBridgeRoadsOutOfWater(roads, polygons, waterways, elevation),
  );

  return {
    centerLat,
    centerLon,
    radiusMeters: halfExtent,
    polygons,
    waterways,
    aeroways: [],
    railways,
    windmills: [],
    borders,
    props: [],
    roads: cleanedRoads,
    buildings: [],
    places,
    treePoints,
    source: 'map-direct',
    sourceMirror: layer.name,
  };
}
