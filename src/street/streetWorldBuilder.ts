import * as THREE from 'three';
import { LANDMARK_PRESETS, OsmLayerConfig } from '../globe/osmLayers';
import { latLonToTile } from '../globe/projection';
import { ElevationField, latLonToLocalMeters, localMetersToLatLon } from './elevationProvider';
import {
  BuildingKind,
  BuildingSubKind,
  BuildingSymbolKind,
  clipNonBridgeRoadsOutOfWater,
  deduplicateOverlappingRoads,
  StreetAeroway,
  StreetBuilding,
  StreetPlaceSign,
  StreetRailway,
  StreetRoad,
  StreetWindmill,
  StreetWorldData,
} from './osmStreetData';
import {
  buildBordersAndWallsGeometry,
  buildMapPropsMeshes,
  createAnimatedTrainGroup,
  createWindmillRig,
  drawMapSymbol,
} from './mapAssetLibrary';
import { RegionProfile } from './regionProfile';
import { getSignalStateForPhase, TrafficSignalStop } from './trafficSignals';
import {
  computeCoveringTiles,
  createStreetTileUnderlay,
  getLoadedStreetTileImage,
  tileBoundsLocalMeters,
  TileImageLookup,
} from './streetTileUnderlay';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export function getQualityShaderDistances(quality: GraphicsQuality): { near: number; far: number; foliageScale: number } {
  if (quality === 'low') return { near: 230, far: 370, foliageScale: 0.42 };
  if (quality === 'high') return { near: 500, far: 690, foliageScale: 1.0 };
  return { near: 390, far: 580, foliageScale: 0.72 };
}

export interface StreetWorldHandle {
  group: THREE.Group;
  signalStops: TrafficSignalStop[];
  setRevealProgress?: (progress: number, isSwap: boolean) => void;
  setQualitySettings?: (quality: GraphicsQuality) => void;
  updateAnimations?: (delta: number, elapsed: number) => void;
  dispose: () => void;
}

export interface StreetBeaconSpec {
  title: string;
  subtitle?: string;
  x: number;
  z: number;
}

export interface StreetBuildOptions {
  layer: OsmLayerConfig;
  tileLookup: TileImageLookup | null;
  forceOffline: boolean;
  onTextureUpdate: () => void;
  onDetailTilesReady?: () => void;
  beacons?: StreetBeaconSpec[];
  startPlaceLabel?: string;
  quality?: GraphicsQuality;
}

interface RevealUniforms {
  uChunkReveal: { value: number };
  uSwapMode: { value: number };
  uDrawFadeNear: { value: number };
  uDrawFadeFar: { value: number };
}

function applyGtaRevealShader(mat: THREE.Material, uniforms: RevealUniforms): void {
  mat.customProgramCacheKey = () => 'gta-chunk-reveal-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uChunkReveal = uniforms.uChunkReveal;
    shader.uniforms.uSwapMode = uniforms.uSwapMode;
    shader.uniforms.uDrawFadeNear = uniforms.uDrawFadeNear;
    shader.uniforms.uDrawFadeFar = uniforms.uDrawFadeFar;

    shader.vertexShader = `varying float vGtaViewDist;\n${shader.vertexShader}`.replace(
      '#include <project_vertex>',
      `#include <project_vertex>\n  vGtaViewDist = -mvPosition.z;`,
    );

    shader.fragmentShader =
      `uniform float uChunkReveal;\nuniform float uSwapMode;\nuniform float uDrawFadeNear;\nuniform float uDrawFadeFar;\nvarying float vGtaViewDist;\n${shader.fragmentShader}`.replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
  float gtaDistFade = 1.0 - smoothstep(uDrawFadeNear, uDrawFadeFar, vGtaViewDist);
  float gtaReveal = uSwapMode > 0.5
    ? mix(1.0, uChunkReveal, smoothstep(85.0, 175.0, vGtaViewDist))
    : uChunkReveal;
  float gtaVis = min(gtaReveal, gtaDistFade);
  if (gtaVis < 0.995) {
    float gtaDither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (gtaDither > gtaVis) discard;
  }`,
      );
  };
}

/**
 * Merges indexed or non-indexed BufferGeometries that share (position, normal, uv) attributes
 * into a single draw call.
 */
function mergeSimpleGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geometries.length === 0) return null;

  let totalVerts = 0;
  let totalIndices = 0;

  const prepared: THREE.BufferGeometry[] = [];
  for (const g of geometries) {
    const pos = g.getAttribute('position');
    if (!pos || pos.count === 0) continue;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const idx = g.getIndex();

    totalVerts += pos.count;
    totalIndices += idx ? idx.count : pos.count;
    prepared.push(g);

    void norm;
    void uv;
  }

  if (prepared.length === 0 || totalVerts === 0) return null;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (const g of prepared) {
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const norm = g.getAttribute('normal') as THREE.BufferAttribute;
    const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    const idx = g.getIndex();

    for (let i = 0; i < pos.count; i++) {
      const dst = (vOffset + i) * 3;
      positions[dst] = pos.getX(i);
      positions[dst + 1] = pos.getY(i);
      positions[dst + 2] = pos.getZ(i);

      normals[dst] = norm.getX(i);
      normals[dst + 1] = norm.getY(i);
      normals[dst + 2] = norm.getZ(i);

      const uvDst = (vOffset + i) * 2;
      if (uv) {
        uvs[uvDst] = uv.getX(i);
        uvs[uvDst + 1] = uv.getY(i);
      } else {
        uvs[uvDst] = 0;
        uvs[uvDst + 1] = 0;
      }
    }

    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        indices[iOffset + i] = idx.getX(i) + vOffset;
      }
      iOffset += idx.count;
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices[iOffset + i] = vOffset + i;
      }
      iOffset += pos.count;
    }

    vOffset += pos.count;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  out.computeBoundingSphere();
  return out;
}

function createWindowFacadeTexture(wallColorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = wallColorHex;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle horizontal floor band lines
  ctx.fillStyle = 'rgba(0,0,0,0.06)';
  for (let y = 0; y < 256; y += 64) {
    ctx.fillRect(0, y, 256, 4);
  }

  // Crisp sunlit architectural window bays (4 cols x 4 rows)
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const wx = col * 64 + 14;
      const wy = row * 64 + 14;
      ctx.fillStyle = '#2d4761';
      ctx.fillRect(wx, wy, 36, 34);
      ctx.fillStyle = 'rgba(186, 230, 253, 0.35)';
      ctx.fillRect(wx + 3, wy + 3, 14, 28);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(wx - 2, wy + 34, 40, 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

function createShopPlasterWallTexture(wallColorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = wallColorHex;
  ctx.fillRect(0, 0, 256, 256);

  // Warm shop floor molding band and subtle stucco shade
  ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
  ctx.fillRect(0, 0, 256, 8);
  ctx.fillRect(0, 236, 256, 20);

  // Upper veranda/window accents that stay subtle
  for (let col = 0; col < 2; col++) {
    const wx = col * 128 + 38;
    ctx.fillStyle = '#334e68';
    ctx.fillRect(wx, 58, 52, 46);
    ctx.fillStyle = 'rgba(224, 242, 254, 0.32)';
    ctx.fillRect(wx + 4, 62, 18, 38);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.fillRect(wx - 4, 104, 60, 5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

function createRollingShutterTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Galvanized steel rolling shutter frame + top roll hood
  ctx.fillStyle = '#64748b';
  ctx.fillRect(0, 0, 128, 128);

  // Top shutter hood box
  ctx.fillStyle = '#334155';
  ctx.fillRect(0, 0, 128, 16);

  // Ribbed horizontal rolling metal slats
  for (let y = 18; y < 118; y += 7) {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(4, y, 120, 3);
    ctx.fillStyle = '#475569';
    ctx.fillRect(4, y + 3, 120, 2);
  }

  // Bottom heavy lock bar & center latch handle
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(2, 118, 124, 10);
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(52, 112, 24, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

// Canvas helper: fit text cleanly inside maxWidth with optional crisp Malayalam/Latin rendering
function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  startPx: number,
  minPx: number,
  weight = '700',
): void {
  let fontSize = startPx;
  while (fontSize > minPx) {
    ctx.font = `${weight} ${fontSize}px "Plus Jakarta Sans", "Noto Sans Malayalam", sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) break;
    fontSize -= 2;
  }
  ctx.font = `${weight} ${fontSize}px "Plus Jakarta Sans", "Noto Sans Malayalam", sans-serif`;
  ctx.fillText(text, x, y, maxWidth);
}

/**
 * Instant synchronous 2D OSM ground plane shown from frame 0 while DEM & Overpass load.
 */
export function createProvisionalGround(
  centerLat: number,
  centerLon: number,
  halfExtent: number,
  layer: OsmLayerConfig,
  region: RegionProfile,
  tileLookup: TileImageLookup | null,
  forceOffline: boolean,
  onTextureUpdate: () => void,
): StreetWorldHandle {
  const group = new THREE.Group();
  group.name = 'ProvisionalOsmGround';

  const underlay = createStreetTileUnderlay(
    centerLat,
    centerLon,
    halfExtent,
    layer,
    region,
    tileLookup,
    forceOffline,
    onTextureUpdate,
  );

  const geom = new THREE.PlaneGeometry(halfExtent * 2, halfExtent * 2, 1, 1);
  geom.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    map: underlay.texture,
    roughness: 0.94,
    metalness: 0.02,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.y = 0.02;
  mesh.receiveShadow = true;
  group.add(mesh);

  return {
    group,
    signalStops: [],
    dispose: () => {
      geom.dispose();
      mat.dispose();
      underlay.dispose();
    },
  };
}

function resamplePolyline(points: [number, number][], maxStep = 14): [number, number][] {
  if (points.length < 2) return points;
  const out: [number, number][] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [x0, z0] = points[i - 1];
    const [x1, z1] = points[i];
    const dist = Math.hypot(x1 - x0, z1 - z0);
    if (dist > maxStep) {
      const steps = Math.ceil(dist / maxStep);
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
      }
    }
    out.push([x1, z1]);
  }
  return out;
}

function smoothCenterHeights(heights: number[], passes = 2): number[] {
  if (heights.length <= 2) return heights;
  let cur = [...heights];
  for (let p = 0; p < passes; p++) {
    const next = [...cur];
    for (let i = 1; i < cur.length - 1; i++) {
      next[i] = cur[i - 1] * 0.25 + cur[i] * 0.5 + cur[i + 1] * 0.25;
    }
    cur = next;
  }
  return cur;
}

function buildRibbonGeometry(
  rawPoints: [number, number][],
  width: number,
  elevation: ElevationField,
  yOffset: number,
  isBridge = false,
  addEndCaps = false,
  spineHeightPts?: [number, number][],
  addSkirts = false,
): THREE.BufferGeometry | null {
  const maxStep = isBridge ? 8 : 6.5;
  const pts = resamplePolyline(rawPoints, maxStep);
  if (pts.length < 2) return null;

  const refPts =
    spineHeightPts && spineHeightPts.length >= 2 ? resamplePolyline(spineHeightPts, maxStep) : null;

  const rawHeights: number[] = new Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const [hx, hz] =
      refPts && refPts.length > 0
        ? refPts[Math.min(refPts.length - 1, Math.round((i / Math.max(1, pts.length - 1)) * (refPts.length - 1)))]
        : pts[i];
    const t = i / (pts.length - 1);
    const bridgeLift = isBridge ? 1.3 + Math.sin(t * Math.PI) * 2.1 : 0;
    rawHeights[i] = Math.max(0, elevation.sampleHeight(hx, hz)) + yOffset + bridgeLift;
  }
  const centerHeights = isBridge ? rawHeights : smoothCenterHeights(rawHeights, 2);

  const halfW = width * 0.5;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  let accumDist = 0;

  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    if (i > 0) {
      accumDist += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]);
    }

    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;

    // Perpendicular right vector in XZ; BOTH left and right edges share the exact same y -> zero lateral bank
    const nx = -dz;
    const nz = dx;
    const y = centerHeights[i];

    positions.push(x - nx * halfW, y, z - nz * halfW);
    positions.push(x + nx * halfW, y, z + nz * halfW);

    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, accumDist / 10, 1, accumDist / 10);

    if (i > 0) {
      const b = (i - 1) * 2;
      indices.push(b, b + 1, b + 3);
      indices.push(b, b + 3, b + 2);
    }
  }

  // Vertical shoulder aprons on road edges so flat decks sit grounded even across hillside cuts
  if (addSkirts && !isBridge) {
    const skirtDepth = 0.42;
    for (const side of [-1, 1]) {
      const baseV = positions.length / 3;
      for (let i = 0; i < pts.length; i++) {
        const [x, z] = pts[i];
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        let dx = next[0] - prev[0];
        let dz = next[1] - prev[1];
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
        const nx = -dz * side;
        const nz = dx * side;
        const y = centerHeights[i];
        const ex = x + nx * halfW;
        const ez = z + nz * halfW;
        positions.push(ex, y, ez);
        positions.push(ex, y - skirtDepth, ez);
        normals.push(nx, 0, nz, nx, 0, nz);
        uvs.push(0, i / pts.length, 0, i / pts.length);
        if (i > 0) {
          const b = baseV + (i - 1) * 2;
          if (side === 1) {
            indices.push(b, b + 1, b + 3, b, b + 3, b + 2);
          } else {
            indices.push(b, b + 3, b + 1, b, b + 2, b + 3);
          }
        }
      }
    }
  }

  // Semicircular end caps at identical flat horizontal height
  if (addEndCaps && !isBridge) {
    const appendCap = (ptIdx: number, dirSign: number) => {
      const [cx, cz] = pts[ptIdx];
      const adj = pts[ptIdx === 0 ? 1 : pts.length - 2];
      let dx = cx - adj[0];
      let dz = cz - adj[1];
      const len = Math.hypot(dx, dz) || 1;
      dx = (dx / len) * dirSign;
      dz = (dz / len) * dirSign;
      const baseAngle = Math.atan2(dz, dx);
      const baseY = centerHeights[ptIdx];
      const centerVert = positions.length / 3;
      positions.push(cx, baseY, cz);
      normals.push(0, 1, 0);
      uvs.push(0.5, 0.5);

      const segs = 6;
      for (let s = 0; s <= segs; s++) {
        const a = baseAngle - Math.PI * 0.5 + (s / segs) * Math.PI;
        const rx = cx + Math.cos(a) * halfW;
        const rz = cz + Math.sin(a) * halfW;
        positions.push(rx, baseY, rz);
        normals.push(0, 1, 0);
        uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
        if (s > 0) {
          indices.push(centerVert, centerVert + s, centerVert + s + 1);
        }
      }
    };
    appendCap(0, 1);
    appendCap(pts.length - 1, 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function buildHighwayCenterDashes(
  rawPoints: [number, number][],
  elevation: ElevationField,
  isBridge: boolean,
  yOffset = 0.33,
): THREE.BufferGeometry[] {
  const pts = resamplePolyline(rawPoints, 6.5);
  const rawHeights = pts.map(([x, z], i) => {
    const t = i / Math.max(1, pts.length - 1);
    const lift = isBridge ? 1.3 + Math.sin(t * Math.PI) * 2.1 : 0;
    return Math.max(0, elevation.sampleHeight(x, z)) + yOffset + lift;
  });
  const heights = isBridge ? rawHeights : smoothCenterHeights(rawHeights, 2);

  const dashes: THREE.BufferGeometry[] = [];
  let accum = 0;

  for (let i = 1; i < pts.length; i++) {
    const [x0, z0] = pts[i - 1];
    const [x1, z1] = pts[i];
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    accum += segLen;
    if (segLen < 1.2 || Math.floor(accum / 6.8) % 2 === 1) continue;

    const dx = (x1 - x0) / segLen;
    const dz = (z1 - z0) / segLen;
    const nx = -dz * 0.13;
    const nz = dx * 0.13;
    const y0 = heights[i - 1];
    const y1 = heights[i];

    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          x0 - nx, y0, z0 - nz,
          x0 + nx, y0, z0 + nz,
          x1 + nx, y1, z1 + nz,
          x1 - nx, y1, z1 - nz,
        ],
        3,
      ),
    );
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    dashes.push(g);
  }
  return dashes;
}

function buildBridgeStructure(
  road: StreetRoad,
  elevation: ElevationField,
): THREE.BufferGeometry[] {
  const pts = resamplePolyline(road.points, 12);
  if (pts.length < 2) return [];

  const parts: THREE.BufferGeometry[] = [];
  const halfW = road.width * 0.5 + 0.35;

  // Left & Right concrete parapets
  for (const side of [-1, 1]) {
    for (let i = 1; i < pts.length; i++) {
      const [x0, z0] = pts[i - 1];
      const [x1, z1] = pts[i];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 0.5) continue;

      const t0 = (i - 1) / (pts.length - 1);
      const t1 = i / (pts.length - 1);
      const y0 = Math.max(0, elevation.sampleHeight(x0, z0)) + 1.3 + Math.sin(t0 * Math.PI) * 2.1;
      const y1 = Math.max(0, elevation.sampleHeight(x1, z1)) + 1.3 + Math.sin(t1 * Math.PI) * 2.1;

      const dx = (x1 - x0) / segLen;
      const dz = (z1 - z0) / segLen;
      const nx = -dz;
      const nz = dx;

      const cx = (x0 + x1) * 0.5 + nx * side * halfW;
      const cz = (z0 + z1) * 0.5 + nz * side * halfW;
      const cy = (y0 + y1) * 0.5 + 0.45;

      const rail = new THREE.BoxGeometry(0.45, 1.05, segLen + 0.3);
      rail.rotateY(Math.atan2(dx, dz));
      rail.translate(cx, cy, cz);
      parts.push(rail);
    }
  }

  // Support piers under bridge midpoint
  const mid = pts[Math.floor(pts.length / 2)];
  const midY = Math.max(0, elevation.sampleHeight(mid[0], mid[1])) + 3.2;
  for (const side of [-1, 1]) {
    const pier = new THREE.CylinderGeometry(0.6, 0.8, 5.5, 10);
    pier.translate(mid[0] + side * (road.width * 0.35), midY - 2.9, mid[1]);
    parts.push(pier);
  }

  return parts;
}

function buildWaterPolygonsGeometry(
  data: StreetWorldData,
  elevation: ElevationField,
): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];

  for (const poly of data.polygons) {
    if (poly.kind !== 'water' || poly.points.length < 3) continue;
    const shapePts = poly.points.map(([x, z]) => new THREE.Vector2(x, -z));
    const shape = new THREE.Shape(shapePts);
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    const posAttr = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      posAttr.setY(i, Math.max(0.08, elevation.sampleHeight(vx, vz) + 0.08));
    }
    posAttr.needsUpdate = true;
    g.computeVertexNormals();
    parts.push(g);
  }

  for (const ww of data.waterways) {
    const ribbon = buildRibbonGeometry(ww.points, ww.width, elevation, 0.09, false);
    if (ribbon) parts.push(ribbon);
  }

  // Coastal sea specular surface matching Terrarium / coastal sea-level elevation
  if (elevation.isCoastal) {
    const segs = elevation.gridSize - 1;
    const step = (elevation.halfExtent * 2) / segs;
    for (let iz = 0; iz < segs; iz++) {
      const z = -elevation.halfExtent + (iz + 0.5) * step;
      for (let ix = 0; ix < segs; ix++) {
        const x = -elevation.halfExtent + (ix + 0.5) * step;
        if (elevation.sampleRawElevation(x, z) <= 0.1) {
          const seaCell = new THREE.PlaneGeometry(step + 0.4, step + 0.4);
          seaCell.rotateX(-Math.PI / 2);
          seaCell.translate(x, 0.06, z);
          parts.push(seaCell);
        }
      }
    }
  }

  return parts;
}

function ensureCounterClockwise(pts: [number, number][]): [number, number][] {
  const cleaned: [number, number][] = [];
  for (const pt of pts) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.25) {
      cleaned.push(pt);
    }
  }
  if (cleaned.length >= 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.3) {
      cleaned.pop();
    }
  }
  if (cleaned.length < 3) return [];

  let area = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const [x0, z0] = cleaned[i];
    const [x1, z1] = cleaned[(i + 1) % cleaned.length];
    area += x0 * z1 - x1 * z0;
  }
  // In XZ plane (+X east, +Z south), positive shoelace area means CW from above; reverse for outward CCW
  if (area > 0) cleaned.reverse();
  return cleaned;
}

function createPolygonWallsAndCap(
  pts: [number, number][],
  baseY: number,
  topY: number,
): { walls: THREE.BufferGeometry; cap: THREE.BufferGeometry } {
  const n = pts.length;
  const wallPos: number[] = [];
  const wallNorm: number[] = [];
  const wallUv: number[] = [];
  const wallIdx: number[] = [];

  const wallH = topY - baseY;
  let vBase = 0;

  for (let i = 0; i < n; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % n];
    const edgeLen = Math.hypot(x1 - x0, z1 - z0);
    if (edgeLen < 0.1) continue;

    // Outward normal for CCW polygon in (x, -z) -> normal in XZ
    const dx = (x1 - x0) / edgeLen;
    const dz = (z1 - z0) / edgeLen;
    const nx = -dz;
    const nz = dx;

    wallPos.push(
      x0, baseY, z0,
      x1, baseY, z1,
      x1, topY, z1,
      x0, topY, z0,
    );

    for (let k = 0; k < 4; k++) {
      wallNorm.push(nx, 0, nz);
    }

    const uMax = Math.max(1, edgeLen / 6.5);
    const vMax = Math.max(1, wallH / 3.2);
    wallUv.push(0, 0, uMax, 0, uMax, vMax, 0, vMax);

    wallIdx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    vBase += 4;
  }

  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  walls.setAttribute('normal', new THREE.Float32BufferAttribute(wallNorm, 3));
  walls.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
  walls.setIndex(wallIdx);

  const shapePts = pts.map(([x, z]) => new THREE.Vector2(x, -z));
  const shape = new THREE.Shape(shapePts);
  const cap = new THREE.ShapeGeometry(shape);
  cap.rotateX(-Math.PI / 2);
  cap.translate(0, topY, 0);

  return { walls, cap };
}

function createSlopedRoofGeometry(
  pts: [number, number][],
  topY: number,
  ridgeHeight: number,
): THREE.BufferGeometry {
  let cx = 0;
  let cz = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const [x, z] of pts) {
    cx += x;
    cz += z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  cx /= pts.length;
  cz /= pts.length;

  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  // Build subtle eave overhang outward from centroid + peak ridge
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let v = 0;

  const peakY = topY + ridgeHeight;
  const eavePts = pts.map(([x, z]): [number, number] => {
    const dx = x - cx;
    const dz = z - cz;
    const d = Math.hypot(dx, dz) || 1;
    return [x + (dx / d) * 0.45, z + (dz / d) * 0.45];
  });

  // Slightly elongated hip ridge along dominant axis
  const ridgeHalf = Math.max(0, (Math.max(spanX, spanZ) - Math.min(spanX, spanZ)) * 0.28);
  const alongX = spanX >= spanZ;

  for (let i = 0; i < eavePts.length; i++) {
    const [x0, z0] = eavePts[i];
    const [x1, z1] = eavePts[(i + 1) % eavePts.length];

    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    let rx = cx;
    let rz = cz;
    if (ridgeHalf > 0.4) {
      if (alongX) rx = cx + Math.sign(mx - cx) * ridgeHalf;
      else rz = cz + Math.sign(mz - cz) * ridgeHalf;
    }

    pos.push(
      x0, topY - 0.08, z0,
      x1, topY - 0.08, z1,
      rx, peakY, rz,
    );
    uv.push(0, 0, 1, 0, 0.5, 1);
    idx.push(v, v + 1, v + 2);
    v += 3;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function findFrontFacadeEdge(pts: [number, number][]): {
  cx: number;
  cz: number;
  nx: number;
  nz: number;
  tx: number;
  tz: number;
  len: number;
  yaw: number;
} {
  let bestLen = 0;
  let fx0 = pts[0][0];
  let fz0 = pts[0][1];
  let fx1 = pts[1][0];
  let fz1 = pts[1][1];

  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len > bestLen) {
      bestLen = len;
      fx0 = x0;
      fz0 = z0;
      fx1 = x1;
      fz1 = z1;
    }
  }

  const len = bestLen || 1;
  const tx = (fx1 - fx0) / len;
  const tz = (fz1 - fz0) / len;
  // CCW outward normal for (x, z)
  const nx = -tz;
  const nz = tx;
  const yaw = Math.atan2(nx, nz);

  return {
    cx: (fx0 + fx1) * 0.5,
    cz: (fz0 + fz1) * 0.5,
    nx,
    nz,
    tx,
    tz,
    len,
    yaw,
  };
}

function createParapetSegments(pts: [number, number][], topY: number, height = 0.52): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.8) continue;

    const nx = -dz / len;
    const nz = dx / len;
    const rail = new THREE.BoxGeometry(len, height, 0.24);
    rail.rotateY(Math.atan2(-dz, dx));
    rail.translate((x0 + x1) * 0.5 - nx * 0.12, topY + height * 0.5, (z0 + z1) * 0.5 - nz * 0.12);
    parts.push(rail);
  }
  return parts;
}

function createHouseWallTexture(wallColorHex: string, variantSeed: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = wallColorHex;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle plinth & plaster banding
  ctx.fillStyle = 'rgba(15, 23, 42, 0.09)';
  ctx.fillRect(0, 224, 256, 32);
  ctx.fillRect(0, 122, 256, 6);

  // Varied residential windows by location seed
  const cols = variantSeed % 2 === 0 ? 3 : 2;
  const stepX = Math.floor(256 / cols);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < cols; col++) {
      const wx = col * stepX + Math.floor(stepX * 0.28);
      const wy = row * 128 + 30;
      const ww = cols === 3 ? 38 : 54;
      const wh = 46;
      // Timber or painted frame
      ctx.fillStyle = variantSeed % 3 === 0 ? '#5b3a29' : '#334155';
      ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      // Glazed pane
      ctx.fillStyle = '#294863';
      ctx.fillRect(wx, wy, ww, wh);
      ctx.fillStyle = 'rgba(186, 230, 253, 0.38)';
      ctx.fillRect(wx + 4, wy + 4, Math.floor(ww * 0.42), wh - 8);
      // Sunshade sill
      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.fillRect(wx - 6, wy + wh + 3, ww + 12, 5);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

interface MosqueGateAnchor {
  x: number;
  y: number;
  z: number;
  yaw: number;
  archWidth: number;
}

interface GateSignAnchor {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

function findNearestRoadPoint(
  x: number,
  z: number,
  roads: StreetRoad[],
): { rx: number; rz: number; dist: number } | null {
  let bestDist = Infinity;
  let bestRx = x;
  let bestRz = z;
  for (const r of roads) {
    if (r.tier === 'footpath' || r.points.length < 2) continue;
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
      const px = x0 + t * dx;
      const pz = z0 + t * dz;
      const d = Math.hypot(x - px, z - pz);
      if (d < bestDist) {
        bestDist = d;
        bestRx = px;
        bestRz = pz;
      }
    }
  }
  return Number.isFinite(bestDist) ? { rx: bestRx, rz: bestRz, dist: bestDist } : null;
}

function buildBuildingsBatched(
  buildings: StreetBuilding[],
  roads: StreetRoad[],
  elevation: ElevationField,
  region: RegionProfile,
  revealUniforms: RevealUniforms,
): {
  meshes: THREE.Mesh[];
  textures: THREE.Texture[];
  mosqueGates: Map<StreetBuilding, MosqueGateAnchor>;
  gateSignAnchors: Map<StreetBuilding, GateSignAnchor>;
} {
  const houseWallBuckets: THREE.BufferGeometry[][] = region.wallPalette.map(() => []);
  const apartmentWallGeoms: THREE.BufferGeometry[] = [];
  const commercialWallGeoms: THREE.BufferGeometry[] = [];
  const shutterGeoms: THREE.BufferGeometry[] = [];
  const institutionalWallGeoms: THREE.BufferGeometry[] = [];
  const doorGeoms: THREE.BufferGeometry[] = [];
  const windowGlassGeoms: THREE.BufferGeometry[] = [];
  const compoundWallCreamGeoms: THREE.BufferGeometry[] = [];
  const compoundWallTerracottaGeoms: THREE.BufferGeometry[] = [];
  const compoundWallStoneGeoms: THREE.BufferGeometry[] = [];
  const compoundCapGeoms: THREE.BufferGeometry[] = [];
  const gateIronGeoms: THREE.BufferGeometry[] = [];
  const gatePaintedGeoms: THREE.BufferGeometry[] = [];
  const mosqueArchGeoms: THREE.BufferGeometry[] = [];
  const yardContainerGeoms: THREE.BufferGeometry[] = [];
  const mosqueGates = new Map<StreetBuilding, MosqueGateAnchor>();
  const gateSignAnchors = new Map<StreetBuilding, GateSignAnchor>();

  const terracottaRoofGeoms: THREE.BufferGeometry[] = [];
  const slateRoofGeoms: THREE.BufferGeometry[] = [];
  const flatRoofGeoms: THREE.BufferGeometry[] = [];
  const industrialRoofGeoms: THREE.BufferGeometry[] = [];
  const domeAccentGeoms: THREE.BufferGeometry[] = [];
  const goldAccentGeoms: THREE.BufferGeometry[] = [];
  const airportGlassGeoms: THREE.BufferGeometry[] = [];

  const clampCompoundPtOutsideRoads = (px: number, pz: number): [number, number] => {
    let rx = px;
    let rz = pz;
    for (const r of roads) {
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      const minClear = r.width * 0.5 + 1.25;
      for (let i = 1; i < r.points.length; i++) {
        const [x0, z0] = r.points[i - 1];
        const [x1, z1] = r.points[i];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const lenSq = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((rx - x0) * dx + (rz - z0) * dz) / lenSq));
        const cx = x0 + t * dx;
        const cz = z0 + t * dz;
        const dist = Math.hypot(rx - cx, rz - cz);
        if (dist < minClear) {
          const ux = dist > 0.05 ? (rx - cx) / dist : 0;
          const uz = dist > 0.05 ? (rz - cz) / dist : 1;
          rx = cx + ux * minClear;
          rz = cz + uz * minClear;
        }
      }
    }
    return [rx, rz];
  };

  for (const b of buildings) {
    const pts = ensureCounterClockwise(b.points);
    if (pts.length < 3) continue;

    let minGround = Infinity;
    let cx = 0;
    let cz = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const [x, z] of pts) {
      const h = Math.max(0.05, elevation.sampleHeight(x, z));
      if (h < minGround) minGround = h;
      cx += x;
      cz += z;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    cx /= pts.length;
    cz /= pts.length;
    const minSpan = Math.max(3, Math.min(maxX - minX, maxZ - minZ));

    const baseY = minGround - 0.6;
    const topY = minGround + b.height;
    const { walls, cap } = createPolygonWallsAndCap(pts, baseY, topY);
    const facade = findFrontFacadeEdge(pts);

    // Route wall geometry by building tag
    if (b.kind === 'apartments') {
      apartmentWallGeoms.push(walls);
    } else if (b.kind === 'commercial') {
      commercialWallGeoms.push(walls);
    } else if (
      b.kind === 'mosque' ||
      b.kind === 'hospital' ||
      b.kind === 'church' ||
      b.kind === 'school' ||
      b.kind === 'airport'
    ) {
      institutionalWallGeoms.push(walls);
    } else if (b.kind === 'office' || b.kind === 'yard' || b.kind === 'warehouse') {
      if (b.isCivicCompound) {
        institutionalWallGeoms.push(walls);
      } else {
        houseWallBuckets[(b.colorIndex + 1) % houseWallBuckets.length].push(walls);
      }
    } else {
      houseWallBuckets[b.colorIndex % houseWallBuckets.length].push(walls);
    }

    // 3D front doors, threshold steps & multi-floor framed facade windows
    if (
      b.kind === 'house' ||
      b.kind === 'office' ||
      b.kind === 'school' ||
      b.kind === 'hospital' ||
      b.kind === 'apartments'
    ) {
      const doorW = b.kind === 'house' ? 1.15 : 1.75;
      const doorH = Math.min(2.25, Math.max(1.75, b.height - 0.5));
      if (facade.len >= 3.0 && b.height >= 2.3) {
        const door = new THREE.BoxGeometry(doorW, doorH, 0.14);
        door.rotateY(facade.yaw);
        door.translate(
          facade.cx + facade.nx * 0.08,
          minGround + doorH * 0.5,
          facade.cz + facade.nz * 0.08,
        );
        doorGeoms.push(door);

        const frame = new THREE.BoxGeometry(doorW + 0.24, doorH + 0.14, 0.08);
        frame.rotateY(facade.yaw);
        frame.translate(
          facade.cx + facade.nx * 0.04,
          minGround + (doorH + 0.14) * 0.5,
          facade.cz + facade.nz * 0.04,
        );
        flatRoofGeoms.push(frame);
      }

      if (facade.len >= 5.0 && b.height >= 2.6) {
        const winOffset = Math.min(facade.len * 0.3, 2.55);
        const winStyleW = b.colorIndex % 2 === 0 ? 1.18 : 0.95;
        for (const side of [-1, 1]) {
          const win = new THREE.BoxGeometry(winStyleW, 1.08, 0.12);
          win.rotateY(facade.yaw);
          win.translate(
            facade.cx + facade.tx * (side * winOffset) + facade.nx * 0.07,
            minGround + 1.58,
            facade.cz + facade.tz * (side * winOffset) + facade.nz * 0.07,
          );
          windowGlassGeoms.push(win);
        }

        // Upper-floor 3D windows on 2+ story buildings
        if (b.levels >= 2 || b.height >= 5.6) {
          for (const side of [-1, 0, 1]) {
            if (side === 0 && facade.len < 7.5) continue;
            const win2 = new THREE.BoxGeometry(winStyleW, 1.08, 0.12);
            win2.rotateY(facade.yaw);
            win2.translate(
              facade.cx + facade.tx * (side * winOffset) + facade.nx * 0.07,
              minGround + 4.35,
              facade.cz + facade.tz * (side * winOffset) + facade.nz * 0.07,
            );
            windowGlassGeoms.push(win2);
          }
        }
      }
    }

    // Special architectural landmarks, shuttered shops, offices, yards, airports, & varied residential models
    if (b.kind === 'commercial') {
      // Kerala / local 1–2 floor shopfront with ribbed rolling metal shutters + front sunshade overhang
      const shutterBays = facade.len >= 9.0 ? 2 : 1;
      const bayW = Math.min(3.15, (facade.len - 1.2) / shutterBays - (shutterBays > 1 ? 0.5 : 0));
      if (bayW >= 1.5) {
        const bayH = Math.min(2.65, b.height - 0.45);
        const spanOffset = shutterBays === 2 ? bayW * 0.58 + 0.35 : 0;
        for (let sb = 0; sb < shutterBays; sb++) {
          const along = shutterBays === 2 ? (sb === 0 ? -spanOffset : spanOffset) : 0;
          const shutter = new THREE.BoxGeometry(bayW, bayH, 0.16);
          shutter.rotateY(facade.yaw);
          shutter.translate(
            facade.cx + facade.tx * along + facade.nx * 0.08,
            minGround + bayH * 0.5,
            facade.cz + facade.tz * along + facade.nz * 0.08,
          );
          shutterGeoms.push(shutter);
        }
      }

      // Projecting sunshade / shop rain canopy above shutters
      const canopyW = Math.min(facade.len + 0.4, Math.max(3.4, facade.len * 0.92));
      const canopyY = minGround + Math.min(3.05, b.height - 0.35);
      const canopy = new THREE.BoxGeometry(canopyW, 0.15, 1.15);
      canopy.rotateX(0.14);
      canopy.rotateY(facade.yaw);
      canopy.translate(facade.cx + facade.nx * 0.58, canopyY, facade.cz + facade.nz * 0.58);
      if (b.roofStyle === 'sloped-terracotta') {
        terracottaRoofGeoms.push(canopy);
        cap.dispose();
        terracottaRoofGeoms.push(createSlopedRoofGeometry(pts, topY, Math.min(2.15, minSpan * 0.24)));
      } else {
        industrialRoofGeoms.push(canopy);
        flatRoofGeoms.push(cap);
        commercialWallGeoms.push(...createParapetSegments(pts, topY, 0.42));
      }
    } else if (b.kind === 'airport') {
      flatRoofGeoms.push(cap);
      industrialRoofGeoms.push(...createParapetSegments(pts, topY, 0.55));
      if (facade.len >= 6) {
        const concourse = new THREE.BoxGeometry(Math.min(facade.len * 0.85, 28), Math.min(3.8, b.height * 0.72), 0.18);
        concourse.rotateY(facade.yaw);
        concourse.translate(
          facade.cx + facade.nx * 0.1,
          minGround + Math.min(2.4, b.height * 0.45),
          facade.cz + facade.nz * 0.1,
        );
        airportGlassGeoms.push(concourse);
      }

      // Airport control tower when terminal footprint is large
      if (minSpan >= 11 || b.height >= 6.5) {
        const tx = cx + facade.nx * 2.2;
        const tz = cz + facade.nz * 2.2;
        const shaftH = 11.5;
        const shaft = new THREE.CylinderGeometry(1.55, 2.05, shaftH, 8);
        shaft.translate(tx, topY + shaftH * 0.5, tz);
        institutionalWallGeoms.push(shaft);

        const cab = new THREE.CylinderGeometry(2.9, 2.1, 2.6, 8);
        cab.translate(tx, topY + shaftH + 1.2, tz);
        airportGlassGeoms.push(cab);

        const cabRoof = new THREE.CylinderGeometry(3.2, 3.2, 0.4, 8);
        cabRoof.translate(tx, topY + shaftH + 2.65, tz);
        industrialRoofGeoms.push(cabRoof);

        const mast = new THREE.CylinderGeometry(0.1, 0.15, 2.8, 6);
        mast.translate(tx, topY + shaftH + 4.1, tz);
        goldAccentGeoms.push(mast);
      }
    } else if (b.kind === 'yard') {
      industrialRoofGeoms.push(cap);
      institutionalWallGeoms.push(...createParapetSegments(pts, topY, 0.35));
      // Paved depot apron & multiple yard storage containers beside the depot building
      const yardPad = new THREE.BoxGeometry(minSpan + 14, 0.12, minSpan + 14);
      yardPad.translate(cx, minGround + 0.04, cz);
      flatRoofGeoms.push(yardPad);

      for (let ci = 0; ci < 2; ci++) {
        const cSideX = cx + facade.tx * (facade.len * 0.45 + 3.4 + ci * 3.1);
        const cSideZ = cz + facade.tz * (facade.len * 0.45 + 3.4 + ci * 3.1);
        const [clx, clz] = clampCompoundPtOutsideRoads(cSideX, cSideZ);
        if (Math.hypot(clx - cx, clz - cz) >= minSpan * 0.45) {
          const contY = Math.max(0.08, elevation.sampleHeight(clx, clz));
          const cont = new THREE.BoxGeometry(5.6, 2.55, 2.4);
          cont.rotateY(facade.yaw + ci * 0.12);
          cont.translate(clx, contY + 1.27, clz);
          yardContainerGeoms.push(cont);
        }
      }
    } else if (b.kind === 'office') {
      if (b.roofStyle === 'sloped-terracotta' && !b.isCivicCompound) {
        cap.dispose();
        terracottaRoofGeoms.push(createSlopedRoofGeometry(pts, topY, Math.min(2.6, minSpan * 0.26)));
      } else {
        flatRoofGeoms.push(cap);
        institutionalWallGeoms.push(...createParapetSegments(pts, topY, 0.48));
      }
      if (facade.len >= 4.2) {
        const porchCanopy = new THREE.BoxGeometry(Math.min(4.2, facade.len * 0.56), 0.18, 1.35);
        porchCanopy.rotateY(facade.yaw);
        porchCanopy.translate(facade.cx + facade.nx * 0.68, minGround + 2.95, facade.cz + facade.nz * 0.68);
        industrialRoofGeoms.push(porchCanopy);
      }
    } else if (b.kind === 'house') {
      // 5 distinct coordinate-seeded residential variations (no uniform repeating houses)
      const houseVariant = Math.abs(Math.round(cx * 3.7 + cz * 5.3 + b.colorIndex)) % 5;
      const wallBucketIdx = b.colorIndex % houseWallBuckets.length;

      if (b.roofStyle === 'flat') {
        flatRoofGeoms.push(cap);
        if (houseVariant % 2 === 0) {
          houseWallBuckets[wallBucketIdx].push(...createParapetSegments(pts, topY, 0.55));
        } else {
          const hood = new THREE.BoxGeometry(Math.min(3.4, facade.len * 0.55), 0.16, 1.1);
          hood.rotateY(facade.yaw);
          hood.translate(facade.cx + facade.nx * 0.55, minGround + 2.85, facade.cz + facade.nz * 0.55);
          flatRoofGeoms.push(hood);
        }
      } else if (houseVariant === 1) {
        // Variant 1: Kerala sit-out / front veranda porch house with columns + sloped roof
        cap.dispose();
        terracottaRoofGeoms.push(createSlopedRoofGeometry(pts, topY, Math.min(2.9, minSpan * 0.3)));

        const porchW = Math.min(4.8, Math.max(2.8, facade.len * 0.56));
        const porchStep = new THREE.BoxGeometry(porchW, 0.36, 1.55);
        porchStep.rotateY(facade.yaw);
        porchStep.translate(facade.cx + facade.nx * 0.78, minGround + 0.14, facade.cz + facade.nz * 0.78);
        flatRoofGeoms.push(porchStep);

        for (const pSide of [-1, 1]) {
          const col = new THREE.BoxGeometry(0.24, 2.55, 0.24);
          col.rotateY(facade.yaw);
          col.translate(
            facade.cx + facade.tx * (pSide * (porchW * 0.42)) + facade.nx * 1.38,
            minGround + 1.55,
            facade.cz + facade.tz * (pSide * (porchW * 0.42)) + facade.nz * 1.38,
          );
          institutionalWallGeoms.push(col);
        }

        const porchRoof = new THREE.BoxGeometry(porchW + 0.45, 0.16, 1.85);
        porchRoof.rotateX(0.16);
        porchRoof.rotateY(facade.yaw);
        porchRoof.translate(facade.cx + facade.nx * 0.9, minGround + 2.9, facade.cz + facade.nz * 0.9);
        terracottaRoofGeoms.push(porchRoof);
      } else if (houseVariant === 2) {
        flatRoofGeoms.push(cap);
        houseWallBuckets[wallBucketIdx].push(...createParapetSegments(pts, topY, 0.54));

        const canopy = new THREE.BoxGeometry(Math.min(3.6, facade.len * 0.52), 0.18, 1.15);
        canopy.rotateY(facade.yaw);
        canopy.translate(facade.cx + facade.nx * 0.58, minGround + 2.95, facade.cz + facade.nz * 0.58);
        industrialRoofGeoms.push(canopy);
      } else if (houseVariant === 3) {
        cap.dispose();
        const pitchH =
          b.roofStyle === 'steep-slate' ? Math.min(4.6, minSpan * 0.48) : Math.min(3.3, minSpan * 0.34);
        slateRoofGeoms.push(createSlopedRoofGeometry(pts, topY, pitchH));

        const visor = new THREE.BoxGeometry(Math.min(3.0, facade.len * 0.45), 0.14, 0.9);
        visor.rotateX(0.15);
        visor.rotateY(facade.yaw);
        visor.translate(facade.cx + facade.nx * 0.45, minGround + 2.75, facade.cz + facade.nz * 0.45);
        slateRoofGeoms.push(visor);
      } else if (houseVariant === 4 && b.roofStyle !== 'steep-slate') {
        flatRoofGeoms.push(cap);
        houseWallBuckets[wallBucketIdx].push(...createParapetSegments(pts, topY, 0.45));

        const cabinW = Math.min(2.4, minSpan * 0.32);
        const cabin = new THREE.BoxGeometry(cabinW, 1.65, cabinW);
        cabin.translate(cx, topY + 0.82, cz);
        houseWallBuckets[wallBucketIdx].push(cabin);

        const cabinCap = new THREE.BoxGeometry(cabinW + 0.35, 0.16, cabinW + 0.35);
        cabinCap.translate(cx, topY + 1.72, cz);
        terracottaRoofGeoms.push(cabinCap);
      } else {
        cap.dispose();
        const roofTarget = b.roofStyle === 'sloped-terracotta' ? terracottaRoofGeoms : slateRoofGeoms;
        const roofH =
          b.roofStyle === 'sloped-terracotta'
            ? Math.min(3.0, minSpan * 0.3)
            : b.roofStyle === 'steep-slate'
              ? Math.min(4.7, minSpan * 0.5)
              : Math.min(3.4, minSpan * 0.35);
        roofTarget.push(createSlopedRoofGeometry(pts, topY, roofH));

        const windowHood = new THREE.BoxGeometry(Math.min(3.2, facade.len * 0.48), 0.12, 0.72);
        windowHood.rotateX(0.12);
        windowHood.rotateY(facade.yaw);
        windowHood.translate(facade.cx + facade.nx * 0.36, minGround + 2.65, facade.cz + facade.nz * 0.36);
        roofTarget.push(windowHood);
      }
    } else if (b.kind === 'mosque') {
      flatRoofGeoms.push(cap);
      const drumR = Math.min(5.5, minSpan * 0.34);
      const drum = new THREE.CylinderGeometry(drumR, drumR * 1.04, 1.8, 18);
      drum.translate(cx, topY + 0.9, cz);
      institutionalWallGeoms.push(drum);

      const dome = new THREE.SphereGeometry(drumR * 0.98, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
      dome.translate(cx, topY + 1.7, cz);
      domeAccentGeoms.push(dome);

      const finial = new THREE.ConeGeometry(0.32, 1.7, 8);
      finial.translate(cx, topY + 1.7 + drumR + 0.7, cz);
      goldAccentGeoms.push(finial);

      const mx = maxX - 1.4;
      const mz = minZ + 1.4;
      const minaret = new THREE.CylinderGeometry(0.95, 1.35, b.height * 1.15, 14);
      minaret.translate(mx, topY + b.height * 0.55, mz);
      institutionalWallGeoms.push(minaret);

      const balcony = new THREE.CylinderGeometry(1.45, 1.25, 0.7, 14);
      balcony.translate(mx, topY + b.height * 0.85, mz);
      domeAccentGeoms.push(balcony);

      const spire = new THREE.ConeGeometry(1.0, 2.8, 14);
      spire.translate(mx, topY + b.height * 1.15 + 1.3, mz);
      domeAccentGeoms.push(spire);

      const minFinial = new THREE.SphereGeometry(0.35, 10, 10);
      minFinial.translate(mx, topY + b.height * 1.15 + 2.85, mz);
      goldAccentGeoms.push(minFinial);
    } else if (b.kind === 'temple') {
      flatRoofGeoms.push(cap);
      let tierY = topY;
      let tierW = Math.min(8.5, minSpan * 0.55);
      for (let t = 0; t < 3; t++) {
        const tierH = 2.0 - t * 0.35;
        const tier = new THREE.BoxGeometry(tierW, tierH, tierW);
        tier.translate(cx, tierY + tierH * 0.5, cz);
        terracottaRoofGeoms.push(tier);
        tierY += tierH;
        tierW *= 0.68;
      }
      const kalash = new THREE.ConeGeometry(0.55, 1.8, 10);
      kalash.translate(cx, tierY + 0.9, cz);
      goldAccentGeoms.push(kalash);
    } else if (b.kind === 'church') {
      cap.dispose();
      slateRoofGeoms.push(createSlopedRoofGeometry(pts, topY, Math.min(3.8, minSpan * 0.35)));
      const tx = cx;
      const tz = minZ + 2.4;
      const tower = new THREE.BoxGeometry(3.6, b.height * 0.75, 3.6);
      tower.translate(tx, topY + b.height * 0.35, tz);
      institutionalWallGeoms.push(tower);

      const steeple = new THREE.ConeGeometry(2.3, 6.2, 4);
      steeple.rotateY(Math.PI / 4);
      steeple.translate(tx, topY + b.height * 0.72 + 3.0, tz);
      slateRoofGeoms.push(steeple);

      const cross = new THREE.BoxGeometry(0.28, 1.4, 0.28);
      cross.translate(tx, topY + b.height * 0.72 + 6.4, tz);
      goldAccentGeoms.push(cross);
    } else if (b.kind === 'hospital') {
      flatRoofGeoms.push(cap);
      const crossA = new THREE.BoxGeometry(3.8, 0.25, 1.2);
      crossA.translate(cx, topY + 0.14, cz);
      terracottaRoofGeoms.push(crossA);
      const crossB = new THREE.BoxGeometry(1.2, 0.25, 3.8);
      crossB.translate(cx, topY + 0.14, cz);
      terracottaRoofGeoms.push(crossB);
    } else if (b.kind === 'monument') {
      flatRoofGeoms.push(cap);
      const plinth = new THREE.BoxGeometry(minSpan * 0.55, 2.2, minSpan * 0.55);
      plinth.translate(cx, topY + 1.1, cz);
      industrialRoofGeoms.push(plinth);
      const obelisk = new THREE.CylinderGeometry(0.7, 1.45, 7.5, 4);
      obelisk.rotateY(Math.PI / 4);
      obelisk.translate(cx, topY + 5.9, cz);
      goldAccentGeoms.push(obelisk);
    } else if (b.roofStyle === 'sloped-terracotta') {
      cap.dispose();
      terracottaRoofGeoms.push(createSlopedRoofGeometry(pts, topY, Math.min(3.2, minSpan * 0.32)));
    } else if (b.roofStyle === 'steep-slate') {
      cap.dispose();
      slateRoofGeoms.push(createSlopedRoofGeometry(pts, topY, Math.min(4.8, minSpan * 0.52)));
    } else if (b.roofStyle === 'pitched-slate') {
      cap.dispose();
      slateRoofGeoms.push(createSlopedRoofGeometry(pts, topY, Math.min(3.5, minSpan * 0.36)));
    } else if (b.roofStyle === 'industrial') {
      industrialRoofGeoms.push(cap);
    } else {
      flatRoofGeoms.push(cap);
    }

    // Varied perimeter compound walls & gates:
    // STRICTLY EXCLUDE commercial shops AND roadside non-civic offices sitting right along the road edge
    const allowCompoundWall =
      b.kind === 'house' ||
      b.kind === 'mosque' ||
      b.kind === 'school' ||
      b.kind === 'temple' ||
      b.kind === 'church' ||
      b.kind === 'hospital' ||
      b.kind === 'yard' ||
      b.kind === 'airport' ||
      (b.kind === 'office' && (b.isCivicCompound || !b.nearRoadEdge));

    const roadHint = b.kind === 'mosque' ? findNearestRoadPoint(cx, cz, roads) : null;
    const mosqueRoadDirX = roadHint && roadHint.dist > 0.2 ? (roadHint.rx - cx) / roadHint.dist : facade.nx;
    const mosqueRoadDirZ = roadHint && roadHint.dist > 0.2 ? (roadHint.rz - cz) / roadHint.dist : facade.nz;

    const wallStyle = Math.abs(Math.round(cx * 2.3 + cz * 4.1 + b.colorIndex)) % 3;
    const wallBucket =
      b.kind === 'mosque' || b.kind === 'school' || b.kind === 'hospital' || b.isCivicCompound
        ? compoundWallCreamGeoms
        : wallStyle === 1
          ? compoundWallTerracottaGeoms
          : wallStyle === 2
            ? compoundWallStoneGeoms
            : compoundWallCreamGeoms;
    const gateBucket = b.colorIndex % 2 === 0 ? gateIronGeoms : gatePaintedGeoms;

    const buildMosqueArchAtGate = (
      midX: number,
      midZ: number,
      midY: number,
      ux: number,
      uz: number,
      edgeYaw: number,
      gateW: number,
      baseWallH: number,
    ) => {
      // Ensure gate arch + signboard face outward away from mosque centroid toward the road
      let outNx = -uz;
      let outNz = ux;
      if (outNx * (midX - cx) + outNz * (midZ - cz) < 0) {
        outNx = -outNx;
        outNz = -outNz;
      }
      const faceYaw = Math.atan2(outNx, outNz);
      const archH = Math.max(3.6, baseWallH + 2.15);

      for (const pSide of [-1, 1]) {
        const px = midX + ux * (pSide * (gateW * 0.5));
        const pz = midZ + uz * (pSide * (gateW * 0.5));
        const py = Math.max(0.08, elevation.sampleHeight(px, pz));
        const pillar = new THREE.BoxGeometry(0.62, archH + 0.4, 0.62);
        pillar.rotateY(edgeYaw);
        pillar.translate(px, py + (archH + 0.4) * 0.5 - 0.15, pz);
        mosqueArchGeoms.push(pillar);

        const capOrb = new THREE.SphereGeometry(0.28, 10, 8);
        capOrb.translate(px, py + archH + 0.42, pz);
        goldAccentGeoms.push(capOrb);
      }

      // Overhead Mughal/Kerala arched beam & decorative crest spanning the main mosque gate
      const beam = new THREE.BoxGeometry(gateW + 0.9, 0.85, 0.58);
      beam.rotateY(faceYaw);
      beam.translate(midX, midY + archH - 0.1, midZ);
      mosqueArchGeoms.push(beam);

      const archCrown = new THREE.CylinderGeometry(gateW * 0.42, gateW * 0.46, 0.56, 14, 1, false, 0, Math.PI);
      archCrown.rotateZ(Math.PI / 2);
      archCrown.rotateY(faceYaw + Math.PI / 2);
      archCrown.translate(midX, midY + archH + 0.28, midZ);
      domeAccentGeoms.push(archCrown);

      const crestFinial = new THREE.ConeGeometry(0.2, 0.85, 8);
      crestFinial.translate(midX, midY + archH + gateW * 0.44 + 0.35, midZ);
      goldAccentGeoms.push(crestFinial);

      mosqueGates.set(b, {
        x: midX + outNx * 0.35,
        y: midY + archH + 0.45,
        z: midZ + outNz * 0.35,
        yaw: faceYaw,
        archWidth: gateW + 0.6,
      });
    };

    if (allowCompoundWall && minSpan >= 5.2 && pts.length <= 10 && (!elevation.isCoastal || minGround >= 0.45)) {
      const expandDist =
        b.kind === 'house' ? 3.2 : b.kind === 'yard' || b.kind === 'airport' ? 5.2 : 4.2;
      const wallHeight =
        b.kind === 'house'
          ? 1.15 + (b.colorIndex % 3) * 0.18
          : b.kind === 'yard' || b.kind === 'airport'
            ? 1.85
            : 1.5;
      const compPts: [number, number][] = pts.map(([px, pz]) => {
        const vx = px - cx;
        const vz = pz - cz;
        const vd = Math.hypot(vx, vz) || 1;
        return clampCompoundPtOutsideRoads(px + (vx / vd) * expandDist, pz + (vz / vd) * expandDist);
      });

      // Find compound front edge: for mosques, pick edge facing nearest road; otherwise facing building front facade
      let gateEdgeIdx = 0;
      let bestGateScore = b.kind === 'mosque' ? -Infinity : Infinity;
      for (let i = 0; i < compPts.length; i++) {
        const [ax, az] = compPts[i];
        const [bx, bz] = compPts[(i + 1) % compPts.length];
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        const edgeLen = Math.hypot(bx - ax, bz - az);
        if (b.kind === 'mosque') {
          if (edgeLen < 4.5) continue;
          const vx = mx - cx;
          const vz = mz - cz;
          const vLen = Math.hypot(vx, vz) || 1;
          const align = (vx * mosqueRoadDirX + vz * mosqueRoadDirZ) / vLen;
          if (align > bestGateScore) {
            bestGateScore = align;
            gateEdgeIdx = i;
          }
        } else {
          const d = Math.hypot(mx - facade.cx, mz - facade.cz);
          if (d < bestGateScore) {
            bestGateScore = d;
            gateEdgeIdx = i;
          }
        }
      }

      const isPillaredGrillWall = b.kind === 'house' && wallStyle === 2;

      for (let i = 0; i < compPts.length; i++) {
        const [ax, az] = compPts[i];
        const [bx, bz] = compPts[(i + 1) % compPts.length];
        const dx = bx - ax;
        const dz = bz - az;
        const edgeLen = Math.hypot(dx, dz);
        if (edgeLen < 2.2) continue;

        const ux = dx / edgeLen;
        const uz = dz / edgeLen;
        const yaw = Math.atan2(-dz, dx);

        if (i === gateEdgeIdx && edgeLen >= 5.0) {
          const gateW =
            b.kind === 'mosque'
              ? Math.min(5.4, Math.max(4.0, edgeLen * 0.42))
              : b.kind === 'yard' || b.kind === 'airport'
                ? 4.6
                : 3.4;
          const sideLen = (edgeLen - gateW) * 0.5;
          if (sideLen > 0.7) {
            for (const endSign of [-1, 1]) {
              const sMidX = endSign < 0 ? ax + ux * (sideLen * 0.5) : bx - ux * (sideLen * 0.5);
              const sMidZ = endSign < 0 ? az + uz * (sideLen * 0.5) : bz - uz * (sideLen * 0.5);
              const sY = Math.max(0.08, elevation.sampleHeight(sMidX, sMidZ));
              const solidH = isPillaredGrillWall ? wallHeight * 0.52 : wallHeight;
              const seg = new THREE.BoxGeometry(sideLen, solidH, 0.24);
              seg.rotateY(yaw);
              seg.translate(sMidX, sY + solidH * 0.5 - 0.15, sMidZ);
              wallBucket.push(seg);

              if (isPillaredGrillWall) {
                const grillTop = new THREE.BoxGeometry(sideLen, 0.08, 0.08);
                grillTop.rotateY(yaw);
                grillTop.translate(sMidX, sY + wallHeight - 0.18, sMidZ);
                gateIronGeoms.push(grillTop);
              } else {
                const capSeg = new THREE.BoxGeometry(sideLen + 0.08, 0.12, 0.34);
                capSeg.rotateY(yaw);
                capSeg.translate(sMidX, sY + wallHeight - 0.1, sMidZ);
                compoundCapGeoms.push(capSeg);
              }
            }
          }

          const midX = (ax + bx) * 0.5;
          const midZ = (az + bz) * 0.5;
          const midY = Math.max(0.08, elevation.sampleHeight(midX, midZ));

          if (b.kind === 'mosque') {
            buildMosqueArchAtGate(midX, midZ, midY, ux, uz, yaw, gateW, wallHeight);
          } else {
            for (const pSide of [-1, 1]) {
              const px = midX + ux * (pSide * (gateW * 0.5));
              const pz = midZ + uz * (pSide * (gateW * 0.5));
              const py = Math.max(0.08, elevation.sampleHeight(px, pz));
              const pillar = new THREE.BoxGeometry(0.46, wallHeight + 0.45, 0.46);
              pillar.rotateY(yaw);
              pillar.translate(px, py + (wallHeight + 0.45) * 0.5 - 0.15, pz);
              compoundCapGeoms.push(pillar);
            }

            // Record gate-side signboard anchor for schools, offices, hospitals, yards, airports, institutions
            if (b.kind !== 'house') {
              let outNx = -uz;
              let outNz = ux;
              if (outNx * (midX - cx) + outNz * (midZ - cz) < 0) {
                outNx = -outNx;
                outNz = -outNz;
              }
              const offsetAlongEdge = Math.min(edgeLen * 0.44, gateW * 0.5 + 1.55);
              const sx = midX + ux * offsetAlongEdge + outNx * 0.38;
              const sz = midZ + uz * offsetAlongEdge + outNz * 0.38;
              const sy = Math.max(0.08, elevation.sampleHeight(sx, sz));
              gateSignAnchors.set(b, {
                x: sx,
                y: sy,
                z: sz,
                yaw: Math.atan2(outNx, outNz),
              });
            }
          }

          const leafW = gateW * 0.47;
          const gateVariant = b.colorIndex % 3;
          for (const pSide of [-1, 1]) {
            const gx = midX + ux * (pSide * (gateW * 0.24));
            const gz = midZ + uz * (pSide * (gateW * 0.24));
            const leafH = gateVariant === 0 ? wallHeight * 0.88 : gateVariant === 1 ? wallHeight * 0.74 : wallHeight * 0.96;
            const leaf = new THREE.BoxGeometry(leafW, leafH, 0.09);
            leaf.rotateY(yaw);
            leaf.translate(gx, midY + leafH * 0.5, gz);
            gateBucket.push(leaf);
          }
        } else {
          const midX = (ax + bx) * 0.5;
          const midZ = (az + bz) * 0.5;
          const midY = Math.max(0.08, elevation.sampleHeight(midX, midZ));
          const solidH = isPillaredGrillWall ? wallHeight * 0.55 : wallHeight;
          const seg = new THREE.BoxGeometry(edgeLen, solidH, 0.24);
          seg.rotateY(yaw);
          seg.translate(midX, midY + solidH * 0.5 - 0.15, midZ);
          wallBucket.push(seg);

          if (isPillaredGrillWall) {
            const grillTop = new THREE.BoxGeometry(edgeLen, 0.08, 0.08);
            grillTop.rotateY(yaw);
            grillTop.translate(midX, midY + wallHeight - 0.18, midZ);
            gateIronGeoms.push(grillTop);
          } else {
            const capSeg = new THREE.BoxGeometry(edgeLen + 0.06, 0.12, 0.34);
            capSeg.rotateY(yaw);
            capSeg.translate(midX, midY + wallHeight - 0.1, midZ);
            compoundCapGeoms.push(capSeg);
          }
        }
      }
    } else if (b.kind === 'mosque') {
      // Even on compact mosque lots, place an arched entrance gate facing the road so the mosque name sits on the arch, never inside the dome
      const [gx, gz] = clampCompoundPtOutsideRoads(cx + mosqueRoadDirX * (minSpan * 0.68 + 2.5), cz + mosqueRoadDirZ * (minSpan * 0.68 + 2.5));
      const gy = Math.max(0.08, elevation.sampleHeight(gx, gz));
      const ux = -mosqueRoadDirZ;
      const uz = mosqueRoadDirX;
      buildMosqueArchAtGate(gx, gz, gy, ux, uz, Math.atan2(-uz, ux), 4.2, 1.5);
    }
  }

  const meshes: THREE.Mesh[] = [];
  const textures: THREE.Texture[] = [];

  const pushMerged = (geoms: THREE.BufferGeometry[], mat: THREE.Material, name: string) => {
    const merged = mergeSimpleGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    if (!merged) return;
    applyGtaRevealShader(mat, revealUniforms);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    meshes.push(mesh);
  };

  houseWallBuckets.forEach((bucket, idx) => {
    if (bucket.length === 0) return;
    const tex = createHouseWallTexture(region.wallPalette[idx], idx);
    textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.88,
      metalness: 0.02,
    });
    pushMerged(bucket, mat, `HouseWalls_${idx}`);
  });

  if (apartmentWallGeoms.length > 0) {
    const tex = createWindowFacadeTexture('#dce2ea');
    textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.65,
      metalness: 0.12,
    });
    pushMerged(apartmentWallGeoms, mat, 'ApartmentWalls');
  }

  if (commercialWallGeoms.length > 0) {
    const tex = createShopPlasterWallTexture('#ede5d5');
    textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.78,
      metalness: 0.05,
    });
    pushMerged(commercialWallGeoms, mat, 'CommercialWalls');
  }

  if (shutterGeoms.length > 0) {
    const tex = createRollingShutterTexture();
    textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.42,
      metalness: 0.55,
    });
    pushMerged(shutterGeoms, mat, 'ShopRollingShutters');
  }

  if (institutionalWallGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.8,
      metalness: 0.04,
    });
    pushMerged(institutionalWallGeoms, mat, 'InstitutionalWalls');
  }

  if (doorGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x5b3a24,
      roughness: 0.68,
      metalness: 0.08,
    });
    pushMerged(doorGeoms, mat, 'FrontDoors');
  }

  if (windowGlassGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x2b4f6f,
      roughness: 0.25,
      metalness: 0.38,
    });
    pushMerged(windowGlassGeoms, mat, 'BuildingWindows');
  }

  if (airportGlassGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.2,
      metalness: 0.45,
    });
    pushMerged(airportGlassGeoms, mat, 'AirportGlass');
  }

  if (compoundWallCreamGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd1,
      roughness: 0.88,
      metalness: 0.02,
    });
    pushMerged(compoundWallCreamGeoms, mat, 'CompoundWallsCream');
  }

  if (compoundWallTerracottaGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xc98a70,
      roughness: 0.9,
      metalness: 0.02,
    });
    pushMerged(compoundWallTerracottaGeoms, mat, 'CompoundWallsTerracotta');
  }

  if (compoundWallStoneGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x9aa3ad,
      roughness: 0.92,
      metalness: 0.04,
    });
    pushMerged(compoundWallStoneGeoms, mat, 'CompoundWallsStone');
  }

  if (mosqueArchGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.72,
      metalness: 0.05,
    });
    pushMerged(mosqueArchGeoms, mat, 'MosqueGateArches');
  }

  if (compoundCapGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.78,
      metalness: 0.06,
    });
    pushMerged(compoundCapGeoms, mat, 'CompoundWallCaps');
  }

  if (gateIronGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.42,
      metalness: 0.68,
    });
    pushMerged(gateIronGeoms, mat, 'CompoundGatesIron');
  }

  if (gatePaintedGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x155e75,
      roughness: 0.46,
      metalness: 0.45,
    });
    pushMerged(gatePaintedGeoms, mat, 'CompoundGatesPainted');
  }

  if (yardContainerGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x0f766e,
      roughness: 0.62,
      metalness: 0.32,
    });
    pushMerged(yardContainerGeoms, mat, 'YardContainers');
  }

  if (terracottaRoofGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(region.roofPalette[0] || '#be4f36'),
      roughness: 0.82,
      metalness: 0.04,
    });
    pushMerged(terracottaRoofGeoms, mat, 'TerracottaRoofs');
  }

  if (slateRoofGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x3b4452,
      roughness: 0.78,
      metalness: 0.08,
    });
    pushMerged(slateRoofGeoms, mat, 'SlateRoofs');
  }

  if (flatRoofGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.9,
      metalness: 0.04,
    });
    pushMerged(flatRoofGeoms, mat, 'FlatRoofs');
  }

  if (industrialRoofGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.55,
      metalness: 0.4,
    });
    pushMerged(industrialRoofGeoms, mat, 'IndustrialRoofs');
  }

  if (domeAccentGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x0f9d8a,
      roughness: 0.35,
      metalness: 0.25,
    });
    pushMerged(domeAccentGeoms, mat, 'MosqueDomes');
  }

  if (goldAccentGeoms.length > 0) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.28,
      metalness: 0.82,
    });
    pushMerged(goldAccentGeoms, mat, 'GoldFinials');
  }

  return { meshes, textures, mosqueGates, gateSignAnchors };
}

function createPalmGeometry(): { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry } {
  // Curved segmented coconut palm trunk (~10m tall)
  const trunkParts: THREE.BufferGeometry[] = [];
  const segCount = 5;
  let curX = 0;
  let curY = 0;
  for (let i = 0; i < segCount; i++) {
    const t0 = i / segCount;
    const t1 = (i + 1) / segCount;
    const rBot = 0.28 * (1 - t0 * 0.45);
    const rTop = 0.28 * (1 - t1 * 0.45);
    const segH = 2.05;
    const leanX = (i + 0.5) * 0.14;
    const seg = new THREE.CylinderGeometry(rTop, rBot, segH + 0.08, 7);
    seg.rotateZ(-leanX * 0.22);
    seg.translate(curX + leanX * 0.22, curY + segH * 0.5, 0);
    trunkParts.push(seg);
    curX += leanX * 0.42;
    curY += segH * 0.96;
  }
  const trunk = mergeSimpleGeometries(trunkParts)!;
  trunkParts.forEach((g) => g.dispose());

  // Arching palm frond crown + coconuts
  const crownParts: THREE.BufferGeometry[] = [];
  const frondCount = 8;
  for (let f = 0; f < frondCount; f++) {
    const angle = (f / frondCount) * Math.PI * 2;
    const pitch = f % 2 === 0 ? 0.22 : -0.14;
    const blade = new THREE.ConeGeometry(0.65, 3.8, 4);
    blade.scale(1.0, 1.0, 0.14);
    blade.rotateZ(-(Math.PI * 0.42 + pitch));
    blade.translate(1.85, curY + 0.15 - pitch * 0.9, 0);
    blade.rotateY(angle);
    // Offset around curved trunk top
    blade.translate(curX, 0, 0);
    crownParts.push(blade);
  }
  const crown = mergeSimpleGeometries(crownParts)!;
  crownParts.forEach((g) => g.dispose());

  return { trunk, crown };
}

function createBroadleafGeometry(): { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry } {
  const trunk = new THREE.CylinderGeometry(0.24, 0.38, 3.8, 7);
  trunk.translate(0, 1.9, 0);

  const c1 = new THREE.IcosahedronGeometry(2.3, 1);
  c1.translate(0, 4.9, 0);
  const c2 = new THREE.IcosahedronGeometry(1.65, 1);
  c2.translate(1.1, 4.2, 0.6);
  const c3 = new THREE.IcosahedronGeometry(1.6, 1);
  c3.translate(-1.0, 4.3, -0.5);

  const crown = mergeSimpleGeometries([c1, c2, c3])!;
  c1.dispose();
  c2.dispose();
  c3.dispose();
  return { trunk, crown };
}

function createConiferGeometry(): { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry } {
  const trunk = new THREE.CylinderGeometry(0.22, 0.36, 3.0, 7);
  trunk.translate(0, 1.5, 0);

  const t1 = new THREE.ConeGeometry(2.3, 3.4, 8);
  t1.translate(0, 3.8, 0);
  const t2 = new THREE.ConeGeometry(1.8, 3.0, 8);
  t2.translate(0, 5.5, 0);
  const t3 = new THREE.ConeGeometry(1.2, 2.5, 8);
  t3.translate(0, 7.0, 0);

  const crown = mergeSimpleGeometries([t1, t2, t3])!;
  t1.dispose();
  t2.dispose();
  t3.dispose();
  return { trunk, crown };
}

function createBushGeometry(): THREE.BufferGeometry {
  const b1 = new THREE.IcosahedronGeometry(0.68, 1);
  b1.scale(1.15, 0.8, 1.1);
  b1.translate(0, 0.46, 0);

  const b2 = new THREE.IcosahedronGeometry(0.52, 1);
  b2.translate(0.45, 0.36, 0.22);

  const b3 = new THREE.IcosahedronGeometry(0.48, 1);
  b3.translate(-0.42, 0.34, -0.24);

  const merged = mergeSimpleGeometries([b1, b2, b3])!;
  b1.dispose();
  b2.dispose();
  b3.dispose();
  return merged;
}

function createGrassClumpGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI + (i % 2) * 0.25;
    const blade = new THREE.PlaneGeometry(0.85, 0.56, 1, 1);
    blade.translate(0, 0.28, 0);
    blade.rotateY(angle);
    blade.rotateX((i % 2 === 0 ? 1 : -1) * 0.14);
    parts.push(blade);
  }
  const merged = mergeSimpleGeometries(parts)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

function pointInsideBox(x: number, z: number, box: [number, number, number, number]): boolean {
  return x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3];
}

function pointInPoly2D(x: number, z: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToPolyline(x: number, z: number, pts: [number, number][], closed = false): number {
  let minSq = Infinity;
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const lenSq = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
    const px = x0 + t * dx;
    const pz = z0 + t * dz;
    const dSq = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

function pointNearRoad(x: number, z: number, roads: StreetRoad[], extraPad: number): boolean {
  for (const r of roads) {
    const pad = r.width * 0.5 + extraPad;
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
      const px = x0 + t * dx;
      const pz = z0 + t * dz;
      if (Math.hypot(x - px, z - pz) < pad) return true;
    }
  }
  return false;
}

function createTreesInstanced(
  data: StreetWorldData,
  elevation: ElevationField,
  region: RegionProfile,
  revealUniforms: RevealUniforms,
): {
  meshes: THREE.InstancedMesh[];
  disposables: (THREE.BufferGeometry | THREE.Material)[];
  updateRegionalStage: (stage: number) => void;
} {
  const buildingBoxes: [number, number, number, number][] = data.buildings.map((b) => {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of b.points) {
      if (x < minX) minX = x;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (z > maxZ) maxZ = z;
    }
    return [minX - 2.0, minZ - 2.0, maxX + 2.0, maxZ + 2.0];
  });

  interface WaterPolyGuard {
    box: [number, number, number, number];
    points: [number, number][];
    isWater: boolean;
  }

  const waterGuards: WaterPolyGuard[] = data.polygons
    .filter((p) => p.kind === 'water' || p.kind === 'beach')
    .map((p) => {
      let minX = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of p.points) {
        if (x < minX) minX = x;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (z > maxZ) maxZ = z;
      }
      const pad = p.kind === 'water' ? 4.5 : 1.0;
      return {
        box: [minX - pad, minZ - pad, maxX + pad, maxZ + pad],
        points: p.points,
        isWater: p.kind === 'water',
      };
    });

  // Strict water, waterway, low coastal elevation, building, and road blocker
  const isBlockedOrWater = (x: number, z: number, roadPad: number, checkBeach = false): boolean => {
    if (elevation.isCoastal) {
      // Sample center + 3.5m radius cross so shoreline surf & wet flats never sprout vegetation
      if (
        elevation.sampleRawElevation(x, z) <= 0.78 ||
        elevation.sampleRawElevation(x - 3.5, z) <= 0.55 ||
        elevation.sampleRawElevation(x + 3.5, z) <= 0.55 ||
        elevation.sampleRawElevation(x, z - 3.5) <= 0.55 ||
        elevation.sampleRawElevation(x, z + 3.5) <= 0.55 ||
        elevation.sampleHeight(x, z) <= 0.58
      ) {
        return true;
      }
    }

    for (const wg of waterGuards) {
      if (!wg.isWater && !checkBeach) continue;
      if (!pointInsideBox(x, z, wg.box)) continue;
      if (pointInPoly2D(x, z, wg.points)) return true;
      if (wg.isWater && distToPolyline(x, z, wg.points, true) < 4.2) return true;
    }

    for (const ww of data.waterways) {
      if (distToPolyline(x, z, ww.points, false) < ww.width * 0.65 + 4.2) return true;
    }

    for (const rw of data.railways || []) {
      if (distToPolyline(x, z, rw.points, false) < 4.8 + roadPad) return true;
    }

    for (const wm of data.windmills || []) {
      if (Math.hypot(x - wm.x, z - wm.z) < 8.5) return true;
    }

    for (const br of data.borders || []) {
      if (distToPolyline(x, z, br.points, false) < 2.2) return true;
    }

    if (buildingBoxes.some((box) => pointInsideBox(x, z, box))) return true;
    if (pointNearRoad(x, z, data.roads, roadPad)) return true;
    for (const a of data.aeroways) {
      if (a.isClosed && a.points.length >= 3 && pointInPoly2D(x, z, a.points)) return true;
      if (!a.isClosed && a.points.length >= 2 && distToPolyline(x, z, a.points, false) < a.width * 0.55 + roadPad) {
        return true;
      }
    }
    return false;
  };

  // Generate coordinate-locked scatter grid for trees, shade trees, bushes & grass clumps
  const scatterSpan = elevation.halfExtent - 35;
  const bandLat = Math.round(data.centerLat * 5) / 5;
  const degLatStep = 44 / 111319.49;
  const degLonStep = 44 / (111319.49 * Math.max(0.2, Math.cos((bandLat * Math.PI) / 180)));
  const minGeo = localMetersToLatLon(-scatterSpan, scatterSpan, data.centerLat, data.centerLon);
  const maxGeo = localMetersToLatLon(scatterSpan, -scatterSpan, data.centerLat, data.centerLon);

  const giMin = Math.floor(minGeo.lon / degLonStep);
  const giMax = Math.ceil(maxGeo.lon / degLonStep);
  const gjMin = Math.floor(minGeo.lat / degLatStep);
  const gjMax = Math.ceil(maxGeo.lat / degLatStep);

  const treeCandidates: [number, number][] = [...data.treePoints];
  const roadsideTreeSlots: [number, number][] = [];
  const bushCandidates: [number, number][] = [];
  const grassCandidates: [number, number][] = [];

  for (let rIdx = 0; rIdx < data.roads.length; rIdx++) {
    const r = data.roads[rIdx];
    if (r.isBridge || r.tier === 'footpath' || r.points.length < 2) continue;
    const treeOffset = r.width * 0.5 + 3.25;
    const vergeOffset = r.width * 0.5 + 1.85;
    let nextTreeDist = 6;
    let nextBushDist = 3;
    let nextGrassDist = 2;
    let accum = 0;
    let treeStepCount = 0;
    let bushStepCount = 0;
    let grassStepCount = 0;

    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 0.25) continue;
      const nx = -(z1 - z0) / segLen;
      const nz = (x1 - x0) / segLen;

      while (nextTreeDist <= accum + segLen) {
        const t = (nextTreeDist - accum) / segLen;
        const rx = x0 + (x1 - x0) * t;
        const rz = z0 + (z1 - z0) * t;
        const side = (treeStepCount + rIdx) % 2 === 0 ? 1 : -1;
        roadsideTreeSlots.push([rx + nx * treeOffset * side, rz + nz * treeOffset * side]);
        if (treeStepCount % 2 === 0) {
          roadsideTreeSlots.push([rx - nx * (treeOffset + 4.8) * side, rz - nz * (treeOffset + 4.8) * side]);
        }
        treeStepCount++;
        nextTreeDist += 15.5;
      }

      while (nextBushDist <= accum + segLen) {
        const t = (nextBushDist - accum) / segLen;
        const rx = x0 + (x1 - x0) * t;
        const rz = z0 + (z1 - z0) * t;
        const side = (bushStepCount + rIdx) % 2 === 0 ? -1 : 1;
        bushCandidates.push([rx + nx * vergeOffset * side, rz + nz * vergeOffset * side]);
        bushStepCount++;
        nextBushDist += 9.5;
      }

      while (nextGrassDist <= accum + segLen) {
        const t = (nextGrassDist - accum) / segLen;
        const rx = x0 + (x1 - x0) * t;
        const rz = z0 + (z1 - z0) * t;
        const side = grassStepCount % 2 === 0 ? 1 : -1;
        grassCandidates.push([rx + nx * (vergeOffset + 0.55) * side, rz + nz * (vergeOffset + 0.55) * side]);
        grassStepCount++;
        nextGrassDist += 5.5;
      }

      accum += segLen;
    }
  }
  treeCandidates.push(...roadsideTreeSlots);

  for (let gj = gjMin; gj <= gjMax; gj++) {
    for (let gi = giMin; gi <= giMax; gi++) {
      const h1 = Math.sin(gi * 127.1 + gj * 311.7) * 43758.5453;
      const h2 = Math.sin(gi * 269.5 + gj * 183.3) * 28461.1234;
      const f1 = h1 - Math.floor(h1);
      const f2 = h2 - Math.floor(h2);

      const tLat = (gj + 0.12 + f1 * 0.76) * degLatStep;
      const tLon = (gi + 0.12 + f2 * 0.76) * degLonStep;
      const pt = latLonToLocalMeters(tLat, tLon, data.centerLat, data.centerLon);

      if (f1 <= 0.56) {
        treeCandidates.push(pt);
      }
      if (f2 <= 0.65) {
        bushCandidates.push([pt[0] + (f1 - 0.5) * 14, pt[1] + (f2 - 0.5) * 14]);
      }
      grassCandidates.push([pt[0] + (0.5 - f2) * 18, pt[1] + (0.5 - f1) * 18]);
      grassCandidates.push([pt[0] + (f1 - 0.4) * 22, pt[1] - (f2 - 0.4) * 22]);
    }
  }

  interface PlacedProp {
    x: number;
    y: number;
    z: number;
    yaw: number;
    scale: number;
  }

  const primaryTrees: PlacedProp[] = [];
  const shadeTrees: PlacedProp[] = [];
  const bushes: PlacedProp[] = [];
  const grassClumps: PlacedProp[] = [];

  const boundLimit = elevation.halfExtent - 30;
  const MAX_PRIMARY = 240;
  const MAX_SHADE = 150;
  const MAX_BUSHES = 360;
  const MAX_GRASS = 560;

  for (let i = 0; i < treeCandidates.length && primaryTrees.length + shadeTrees.length < MAX_PRIMARY + MAX_SHADE; i++) {
    const [x, z] = treeCandidates[i];
    if (Math.abs(x) > boundLimit || Math.abs(z) > boundLimit) continue;
    if (isBlockedOrWater(x, z, 1.75, true)) continue;
    if (
      primaryTrees.some((p) => Math.hypot(p.x - x, p.z - z) < 10.5) ||
      shadeTrees.some((p) => Math.hypot(p.x - x, p.z - z) < 10.5)
    ) {
      continue;
    }

    const y = Math.max(0.1, elevation.sampleHeight(x, z));
    const hash = Math.abs(Math.sin(x * 0.37 + z * 0.71) * 43758.5453);
    const frac = hash - Math.floor(hash);

    // Always place universal green trees first so roadside foliage appears everywhere on Frame 0,
    // while region-native trees (palms/conifers) grow smoothly in right after.
    const isUniversalShade =
      region.treeType !== 'broadleaf' &&
      shadeTrees.length < MAX_SHADE &&
      (shadeTrees.length < 48 || frac > 0.56 || primaryTrees.length >= MAX_PRIMARY);

    if (isUniversalShade) {
      shadeTrees.push({ x, y, z, yaw: frac * Math.PI * 2, scale: 0.78 + frac * 0.45 });
    } else if (primaryTrees.length < MAX_PRIMARY) {
      primaryTrees.push({ x, y, z, yaw: frac * Math.PI * 2, scale: 0.85 + frac * 0.34 });
    }
  }

  for (let i = 0; i < bushCandidates.length && bushes.length < MAX_BUSHES; i++) {
    const [x, z] = bushCandidates[i];
    if (Math.abs(x) > boundLimit || Math.abs(z) > boundLimit) continue;
    if (isBlockedOrWater(x, z, 1.35, true)) continue;
    if (bushes.some((p) => Math.hypot(p.x - x, p.z - z) < 6.5)) continue;

    const y = Math.max(0.1, elevation.sampleHeight(x, z));
    const hash = Math.abs(Math.sin(x * 0.59 + z * 0.43) * 28461.913);
    const frac = hash - Math.floor(hash);
    bushes.push({ x, y, z, yaw: frac * Math.PI * 2, scale: 0.72 + frac * 0.55 });
  }

  for (let i = 0; i < grassCandidates.length && grassClumps.length < MAX_GRASS; i++) {
    const [x, z] = grassCandidates[i];
    if (Math.abs(x) > boundLimit || Math.abs(z) > boundLimit) continue;
    if (isBlockedOrWater(x, z, 0.95, true)) continue;
    if (grassClumps.some((p) => Math.hypot(p.x - x, p.z - z) < 4.2)) continue;

    const y = Math.max(0.1, elevation.sampleHeight(x, z));
    const hash = Math.abs(Math.sin(x * 0.83 + z * 0.29) * 19573.471);
    const frac = hash - Math.floor(hash);
    grassClumps.push({ x, y, z, yaw: frac * Math.PI * 2, scale: 0.8 + frac * 0.65 });
  }

  const meshes: THREE.InstancedMesh[] = [];
  const regionalMeshes: THREE.InstancedMesh[] = [];
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  const populateTreeLayer = (
    items: PlacedProp[],
    geom: { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry },
    trunkColor: number,
    crownColor: number,
    prefix: string,
    isRegionalNative: boolean,
  ) => {
    if (items.length === 0) {
      geom.trunk.dispose();
      geom.crown.dispose();
      return;
    }

    const trunkMat = new THREE.MeshStandardMaterial({
      color: trunkColor,
      roughness: 0.92,
      metalness: 0.02,
    });
    const crownMat = new THREE.MeshStandardMaterial({
      color: crownColor,
      roughness: 0.82,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    applyGtaRevealShader(trunkMat, revealUniforms);
    applyGtaRevealShader(crownMat, revealUniforms);

    const trunkInst = new THREE.InstancedMesh(geom.trunk, trunkMat, items.length);
    const crownInst = new THREE.InstancedMesh(geom.crown, crownMat, items.length);
    trunkInst.name = `${prefix}Trunks`;
    crownInst.name = `${prefix}Crowns`;
    trunkInst.castShadow = true;
    crownInst.castShadow = true;
    crownInst.receiveShadow = true;

    const initScaleMult = isRegionalNative ? 0.08 : 1.0;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      dummy.position.set(p.x, p.y - 0.1, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale * initScaleMult);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);
      crownInst.setMatrixAt(i, dummy.matrix);

      const shade = 0.86 + ((i * 37) % 100) / 380;
      tint.setRGB(shade, Math.min(1.14, shade + 0.04), shade * 0.94);
      crownInst.setColorAt(i, tint);
    }

    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    trunkInst.computeBoundingSphere();
    crownInst.computeBoundingSphere();

    meshes.push(trunkInst, crownInst);
    if (isRegionalNative) regionalMeshes.push(trunkInst, crownInst);
    disposables.push(geom.trunk, geom.crown, trunkMat, crownMat);
  };

  const primaryGeom =
    region.treeType === 'coconut-palm' || region.treeType === 'date-palm'
      ? createPalmGeometry()
      : region.treeType === 'conifer'
        ? createConiferGeometry()
        : createBroadleafGeometry();

  const isNativeVariant = region.treeType !== 'broadleaf';
  populateTreeLayer(
    primaryTrees,
    primaryGeom,
    region.treeType === 'conifer' ? 0x5c4330 : 0x7c5d43,
    region.treeType === 'conifer' ? 0x2f643e : region.treeType === 'date-palm' ? 0x4f7d3a : 0x3f8b38,
    'PrimaryTree',
    isNativeVariant,
  );

  if (shadeTrees.length > 0) {
    populateTreeLayer(shadeTrees, createBroadleafGeometry(), 0x6b4e38, 0x357a38, 'ShadeTree', false);
  }

  if (bushes.length > 0) {
    const bushGeom = createBushGeometry();
    const bushMat = new THREE.MeshStandardMaterial({
      color: 0x448f3e,
      roughness: 0.88,
      metalness: 0.01,
    });
    applyGtaRevealShader(bushMat, revealUniforms);
    const bushInst = new THREE.InstancedMesh(bushGeom, bushMat, bushes.length);
    bushInst.name = 'ProceduralBushes';
    bushInst.castShadow = false;
    bushInst.receiveShadow = true;

    for (let i = 0; i < bushes.length; i++) {
      const p = bushes[i];
      dummy.position.set(p.x, p.y - 0.06, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      bushInst.setMatrixAt(i, dummy.matrix);

      const shade = 0.84 + ((i * 53) % 100) / 360;
      tint.setRGB(shade * 0.94, Math.min(1.14, shade + 0.05), shade * 0.9);
      bushInst.setColorAt(i, tint);
    }
    bushInst.instanceMatrix.needsUpdate = true;
    if (bushInst.instanceColor) bushInst.instanceColor.needsUpdate = true;
    bushInst.computeBoundingSphere();

    meshes.push(bushInst);
    disposables.push(bushGeom, bushMat);
  }

  if (grassClumps.length > 0) {
    const grassGeom = createGrassClumpGeometry();
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0x5ea341,
      roughness: 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    applyGtaRevealShader(grassMat, revealUniforms);
    const grassInst = new THREE.InstancedMesh(grassGeom, grassMat, grassClumps.length);
    grassInst.name = 'ProceduralGrassClumps';
    grassInst.castShadow = false;
    grassInst.receiveShadow = true;

    for (let i = 0; i < grassClumps.length; i++) {
      const p = grassClumps[i];
      dummy.position.set(p.x, p.y - 0.04, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      grassInst.setMatrixAt(i, dummy.matrix);

      const shade = 0.82 + ((i * 71) % 100) / 340;
      tint.setRGB(shade * 0.96, Math.min(1.16, shade + 0.06), shade * 0.86);
      grassInst.setColorAt(i, tint);
    }
    grassInst.instanceMatrix.needsUpdate = true;
    if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
    grassInst.computeBoundingSphere();

    meshes.push(grassInst);
    disposables.push(grassGeom, grassMat);
  }

  const updateRegionalStage = (stage: number) => {
    if (!isNativeVariant || regionalMeshes.length < 2) return;
    const sMult = THREE.MathUtils.clamp(stage, 0.08, 1.0);
    for (let i = 0; i < primaryTrees.length; i++) {
      const p = primaryTrees[i];
      dummy.position.set(p.x, p.y - 0.1, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale * sMult);
      dummy.updateMatrix();
      regionalMeshes[0].setMatrixAt(i, dummy.matrix);
      regionalMeshes[1].setMatrixAt(i, dummy.matrix);
    }
    regionalMeshes[0].instanceMatrix.needsUpdate = true;
    regionalMeshes[1].instanceMatrix.needsUpdate = true;
  };

  return { meshes, disposables, updateRegionalStage };
}

function createStreetBeacon(
  title: string,
  subtitle: string | undefined,
  x: number,
  groundY: number,
  z: number,
): { group: THREE.Group; disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] } {
  const group = new THREE.Group();
  group.name = 'StreetLandmarkBeacon';
  group.position.set(x, groundY, z);

  const ringGeom = new THREE.RingGeometry(2.2, 2.8, 32);
  ringGeom.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    emissive: 0xea580c,
    emissiveIntensity: 0.65,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(ringGeom, ringMat);
  ring.position.y = 0.25;
  group.add(ring);

  const poleGeom = new THREE.CylinderGeometry(0.18, 0.25, 16, 12);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.75, roughness: 0.25 });
  const pole = new THREE.Mesh(poleGeom, poleMat);
  pole.position.y = 8;
  pole.castShadow = true;
  group.add(pole);

  const orbGeom = new THREE.SphereGeometry(0.95, 18, 18);
  const orbMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    emissive: 0xea580c,
    emissiveIntensity: 0.85,
  });
  const orb = new THREE.Mesh(orbGeom, orbMat);
  orb.position.y = 16.5;
  group.add(orb);

  // High-DPI bilingual canvas sprite label (supports Malayalam e.g. കടപ്പുറം)
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 144;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = 'rgba(10, 16, 31, 0.9)';
  ctx.strokeStyle = 'rgba(249, 115, 22, 0.75)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(16, 16, 480, 112, 22);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 40px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(title, 256, subtitle ? 64 : 84);

  if (subtitle) {
    ctx.fillStyle = '#fdba74';
    ctx.font = '600 34px "Plus Jakarta Sans", "Noto Sans Malayalam", sans-serif';
    ctx.fillText(subtitle, 256, 108);
  }

  const labelTex = new THREE.CanvasTexture(canvas);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  const spriteMat = new THREE.SpriteMaterial({
    map: labelTex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.position.set(0, 23, 0);
  sprite.scale.set(24, 6.75, 1);
  sprite.renderOrder = 40;
  group.add(sprite);

  return {
    group,
    disposables: [ringGeom, ringMat, poleGeom, poleMat, orbGeom, orbMat, labelTex, spriteMat],
  };
}

interface BuildingBoardStyle {
  bg: string;
  bgSecondary?: string;
  border: string;
  headerBg: string;
  headerBgSecondary?: string;
  headerText: string;
  bodyText: string;
  tag: string;
  isPoliceDual?: boolean;
  isRationThemed?: boolean;
}

function resolveBuildingBoardStyle(b: StreetBuilding): BuildingBoardStyle {
  const nameLower = (b.name || '').toLowerCase();
  let sub = b.subKind;

  if (!sub) {
    if (/\b(police|station|than[ae])\b|പോലീസ്/i.test(nameLower)) sub = 'police';
    else if (/\b(fire\s*station|fire\s*&\s*rescue|fire\s*force)\b|ഫയർ/i.test(nameLower)) sub = 'fire-station';
    else if (/\b(ration|ard\b|fair\s*price|civil\s*supplies|supplyco|maveli)\b|റേഷൻ|സപ്ലൈകോ|മാവേലി/i.test(nameLower)) sub = 'ration';
    else if (/\b(post\s*office|india\s*post|postal)\b|പോസ്റ്റ്\s*ഓഫീസ്/i.test(nameLower)) sub = 'post-office';
    else if (/\b(court|munsiff|magistrate|tribunal)\b|കോടതി/i.test(nameLower)) sub = 'court';
    else if (/\b(bank|co-operative|cooperative|treasury|sbi\b|canara|ksfe)\b|ബാങ്ക്/i.test(nameLower)) sub = 'bank';
    else if (
      b.kind === 'school' &&
      (/\b(govt|government|g\.?l\.?p\.?s|g\.?u\.?p\.?s|g\.?h\.?s\.?s|g\.?v\.?h\.?s\.?s|kendriya|navodaya|panchayat\s*school|municipal\s*school|anganwadi|balwadi)\b|സർക്കാർ|ഗവ\.?|അംഗൻവാടി/i.test(
        nameLower,
      ))
    ) {
      sub = 'gov-school';
    } else if (
      b.kind === 'hospital' &&
      (/\b(phc\b|chc\b|primary\s*health|govt|government|taluk\s*hospital|family\s*health|public\s*health)\b|സർക്കാർ/i.test(
        nameLower,
      ))
    ) {
      sub = 'medical-gov';
    } else if (
      b.kind === 'office' &&
      (b.isCivicCompound ||
        /\b(panchayat|municipality|municipal|corporation|town\s*hall|village\s*office|taluk|collectorate|secretariat|krishi\s*bhavan|akshaya|kseb|pwd\b|rto\b|revenue|registrar|treasury|govt|government)\b|പഞ്ചായത്ത്|മുനിസിപ്പാലിറ്റി|വില്ലേജ്\s*ഓഫീസ്|കൃഷിഭവൻ|അക്ഷയ|സർക്കാർ/i.test(
          nameLower,
        ))
    ) {
      sub = 'gov-office';
    }
  }

  switch (sub) {
    case 'gov-office':
      return {
        bg: '#facc15',
        border: '#090d16',
        headerBg: '#090d16',
        headerText: '#facc15',
        bodyText: '#090d16',
        tag: 'GOVT. OFFICE',
      };
    case 'gov-school':
      return {
        bg: '#facc15',
        border: '#090d16',
        headerBg: '#090d16',
        headerText: '#facc15',
        bodyText: '#090d16',
        tag: 'GOVT. SCHOOL',
      };
    case 'police':
      return {
        bg: '#0f2557',
        bgSecondary: '#991b1b',
        border: '#ef4444',
        headerBg: '#2563eb',
        headerBgSecondary: '#dc2626',
        headerText: '#ffffff',
        bodyText: '#ffffff',
        tag: 'POLICE STATION',
        isPoliceDual: true,
      };
    case 'ration':
      return {
        bg: '#fef3c7',
        border: '#15803d',
        headerBg: '#ea580c',
        headerBgSecondary: '#15803d',
        headerText: '#ffffff',
        bodyText: '#0f172a',
        tag: 'RATION SHOP · PDS',
        isRationThemed: true,
      };
    case 'post-office':
      return {
        bg: '#991b1b',
        border: '#fbbf24',
        headerBg: '#fbbf24',
        headerText: '#7f1d1d',
        bodyText: '#ffffff',
        tag: 'POST OFFICE',
      };
    case 'fire-station':
      return {
        bg: '#dc2626',
        border: '#fde047',
        headerBg: '#fde047',
        headerText: '#7f1d1d',
        bodyText: '#ffffff',
        tag: 'FIRE & RESCUE',
      };
    case 'bank':
      return {
        bg: '#0f3d3e',
        border: '#34d399',
        headerBg: '#10b981',
        headerText: '#052e16',
        bodyText: '#f8fafc',
        tag: 'BANK / CO-OP',
      };
    case 'court':
      return {
        bg: '#4c0519',
        border: '#eab308',
        headerBg: '#eab308',
        headerText: '#450a0a',
        bodyText: '#fef3c7',
        tag: 'JUDICIARY / COURT',
      };
    case 'medical-gov':
      return {
        bg: '#f8fafc',
        border: '#059669',
        headerBg: '#dc2626',
        headerBgSecondary: '#059669',
        headerText: '#ffffff',
        bodyText: '#0f172a',
        tag: 'GOVT. HEALTH',
      };
  }

  switch (b.kind) {
    case 'mosque':
      return {
        bg: '#064e3b',
        border: '#eab308',
        headerBg: '#10b981',
        headerText: '#052e16',
        bodyText: '#f8fafc',
        tag: 'MASJID',
      };
    case 'temple':
      return {
        bg: '#7c2d12',
        border: '#fb923c',
        headerBg: '#f97316',
        headerText: '#431407',
        bodyText: '#fff7ed',
        tag: 'TEMPLE',
      };
    case 'church':
      return {
        bg: '#0c4a6e',
        border: '#7dd3fc',
        headerBg: '#38bdf8',
        headerText: '#082f49',
        bodyText: '#f8fafc',
        tag: 'CHURCH',
      };
    case 'school':
      return {
        bg: '#f8fafc',
        border: '#0284c7',
        headerBg: '#0284c7',
        headerText: '#ffffff',
        bodyText: '#0f172a',
        tag: 'SCHOOL',
      };
    case 'hospital':
      return {
        bg: '#ffffff',
        border: '#dc2626',
        headerBg: '#dc2626',
        headerText: '#ffffff',
        bodyText: '#0f172a',
        tag: 'MEDICAL / HOSPITAL',
      };
    case 'monument':
      return {
        bg: '#1c1917',
        border: '#eab308',
        headerBg: '#eab308',
        headerText: '#1c1917',
        bodyText: '#fef3c7',
        tag: 'HERITAGE',
      };
    case 'commercial':
      return {
        bg: '#0f172a',
        border: '#3b82f6',
        headerBg: '#3b82f6',
        headerText: '#ffffff',
        bodyText: '#f8fafc',
        tag: 'SHOP',
      };
    case 'office':
      return {
        bg: '#1e1b4b',
        border: '#818cf8',
        headerBg: '#6366f1',
        headerText: '#ffffff',
        bodyText: '#f8fafc',
        tag: 'OFFICE',
      };
    case 'airport':
      return {
        bg: '#082f49',
        border: '#38bdf8',
        headerBg: '#0ea5e9',
        headerText: '#082f49',
        bodyText: '#f8fafc',
        tag: 'AIRPORT',
      };
    case 'yard':
      return {
        bg: '#1f2937',
        border: '#f59e0b',
        headerBg: '#f59e0b',
        headerText: '#111827',
        bodyText: '#f8fafc',
        tag: 'CITY YARD',
      };
    default:
      return {
        bg: '#0b1325',
        border: '#94a3b8',
        headerBg: '#94a3b8',
        headerText: '#07101f',
        bodyText: '#f8fafc',
        tag: 'BUILDING',
      };
  }
}

function buildingBoardPriority(kind: BuildingKind, subKind?: BuildingSubKind): number {
  if (
    subKind === 'police' ||
    subKind === 'gov-office' ||
    subKind === 'gov-school' ||
    subKind === 'ration' ||
    subKind === 'fire-station' ||
    subKind === 'post-office'
  ) {
    return 4;
  }
  switch (kind) {
    case 'mosque':
    case 'temple':
    case 'church':
    case 'school':
    case 'hospital':
    case 'office':
    case 'monument':
    case 'airport':
    case 'yard':
      return 3;
    case 'commercial':
      return 2;
    default:
      return 1;
  }
}

interface BuildingBoxCache {
  building: StreetBuilding;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  cx: number;
  cz: number;
}

function buildBuildingBoxCache(buildings: StreetBuilding[]): BuildingBoxCache[] {
  return buildings
    .filter((b) => b.points.length >= 3)
    .map((b) => {
      let minX = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxZ = -Infinity;
      let cx = 0;
      let cz = 0;
      for (const [x, z] of b.points) {
        if (x < minX) minX = x;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (z > maxZ) maxZ = z;
        cx += x;
        cz += z;
      }
      return {
        building: b,
        minX,
        minZ,
        maxX,
        maxZ,
        cx: cx / b.points.length,
        cz: cz / b.points.length,
      };
    });
}

function isSpotClearOfBuildings(
  x: number,
  z: number,
  clearance: number,
  cache: BuildingBoxCache[],
): boolean {
  for (const c of cache) {
    if (
      x < c.minX - clearance ||
      x > c.maxX + clearance ||
      z < c.minZ - clearance ||
      z > c.maxZ + clearance
    ) {
      continue;
    }
    if (pointInPoly2D(x, z, c.building.points)) return false;
    if (distToPolyline(x, z, c.building.points, true) < clearance) return false;
  }
  return true;
}

function maxBlockingRoofNearPoint(
  x: number,
  z: number,
  radius: number,
  cache: BuildingBoxCache[],
  elevation: ElevationField,
): number {
  let maxTopY = -Infinity;
  for (const c of cache) {
    if (
      x < c.minX - radius ||
      x > c.maxX + radius ||
      z < c.minZ - radius ||
      z > c.maxZ + radius
    ) {
      continue;
    }
    if (pointInPoly2D(x, z, c.building.points) || distToPolyline(x, z, c.building.points, true) < radius) {
      let minG = Infinity;
      for (const [bx, bz] of c.building.points) {
        const g = Math.max(0.05, elevation.sampleHeight(bx, bz));
        if (g < minG) minG = g;
      }
      const roofTop = minG + c.building.height + 2.4;
      if (roofTop > maxTopY) maxTopY = roofTop;
    }
  }
  return maxTopY;
}

function findNearestRoadEdgeForSign(
  x: number,
  z: number,
  roads: StreetRoad[],
): { rx: number; rz: number; dist: number; halfWidth: number } | null {
  let bestDist = Infinity;
  let bestRx = x;
  let bestRz = z;
  let bestHalfW = 3.2;
  for (const r of roads) {
    if (r.tier === 'footpath' || r.points.length < 2) continue;
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
      const px = x0 + t * dx;
      const pz = z0 + t * dz;
      const d = Math.hypot(x - px, z - pz);
      if (d < bestDist) {
        bestDist = d;
        bestRx = px;
        bestRz = pz;
        bestHalfW = r.width * 0.5;
      }
    }
  }
  return Number.isFinite(bestDist) ? { rx: bestRx, rz: bestRz, dist: bestDist, halfWidth: bestHalfW } : null;
}

function findRoadFacingEdge(
  ccwPts: [number, number][],
  cx: number,
  cz: number,
  dirX: number,
  dirZ: number,
): {
  cx: number;
  cz: number;
  nx: number;
  nz: number;
  tx: number;
  tz: number;
  len: number;
  yaw: number;
} | null {
  if (ccwPts.length < 3) return null;
  let bestEdge: {
    cx: number;
    cz: number;
    nx: number;
    nz: number;
    tx: number;
    tz: number;
    len: number;
    yaw: number;
  } | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < ccwPts.length; i++) {
    const [ax, az] = ccwPts[i];
    const [bx, bz] = ccwPts[(i + 1) % ccwPts.length];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1.5) continue;
    const tx = dx / len;
    const tz = dz / len;
    let nx = -tz;
    let nz = tx;
    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;
    if (nx * (mx - cx) + nz * (mz - cz) < 0) {
      nx = -nx;
      nz = -nz;
    }
    const score = nx * dirX + nz * dirZ + Math.min(len, 12) * 0.03;
    if (score > bestScore) {
      bestScore = score;
      bestEdge = {
        cx: mx,
        cz: mz,
        nx,
        nz,
        tx,
        tz,
        len,
        yaw: Math.atan2(nx, nz),
      };
    }
  }
  return bestEdge;
}

function createOverheadSymbolSpriteMaterial(
  symbol: BuildingSymbolKind | 'place',
  titleText: string,
  borderColor: string,
  bgColor: string,
  textColor: string,
): { mat: THREE.SpriteMaterial; tex: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 288;
  canvas.height = 84;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 288, 84);
  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(6, 6, 276, 72, 12);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  drawMapSymbol(ctx, symbol, 42, 42, 24);

  ctx.fillStyle = textColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  drawFittedText(ctx, titleText, 76, 43, 196, 22, 13, '800');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;

  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });
  return { mat, tex };
}

function createBuildingNameBoards(
  buildings: StreetBuilding[],
  roads: StreetRoad[],
  elevation: ElevationField,
  mosqueGates: Map<StreetBuilding, MosqueGateAnchor>,
  gateSignAnchors: Map<StreetBuilding, GateSignAnchor>,
  revealUniforms: RevealUniforms,
): { group: THREE.Group; disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] } {
  const group = new THREE.Group();
  group.name = 'BuildingNameBoards';
  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];

  const targetBuildings = buildings
    .filter((b) => b.points.length >= 3)
    .sort((a, b) => {
      const aScore = buildingBoardPriority(a.kind, a.subKind) + (a.name ? 2 : 0);
      const bScore = buildingBoardPriority(b.kind, b.subKind) + (b.name ? 2 : 0);
      if (bScore !== aScore) return bScore - aScore;
      const aDist = a.points[0] ? Math.hypot(a.points[0][0], a.points[0][1]) : 999;
      const bDist = b.points[0] ? Math.hypot(b.points[0][0], b.points[0][1]) : 999;
      return aDist - bDist;
    })
    .slice(0, 320);

  if (targetBuildings.length === 0) return { group, disposables };

  const boxCache = buildBuildingBoxCache(buildings);

  const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.35 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55, metalness: 0.3 });
  const policeBlueMat = new THREE.MeshStandardMaterial({
    color: 0x2563eb,
    emissive: 0x1d4ed8,
    emissiveIntensity: 0.55,
    roughness: 0.3,
  });
  const policeRedMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 0.55,
    roughness: 0.3,
  });
  applyGtaRevealShader(postMat, revealUniforms);
  applyGtaRevealShader(frameMat, revealUniforms);
  applyGtaRevealShader(policeBlueMat, revealUniforms);
  applyGtaRevealShader(policeRedMat, revealUniforms);
  disposables.push(postMat, frameMat, policeBlueMat, policeRedMat);

  // Share texture & materials across identical building types (e.g. unnamed House / Apartments / Shop)
  const assetCache = new Map<
    string,
    { faceMat: THREE.MeshStandardMaterial; spriteMat: THREE.SpriteMaterial }
  >();

  for (const b of targetBuildings) {
    if (b.points.length < 3) continue;

    let minGround = Infinity;
    let cx = 0;
    let cz = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const [x, z] of b.points) {
      const h = Math.max(0.05, elevation.sampleHeight(x, z));
      if (h < minGround) minGround = h;
      cx += x;
      cz += z;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    cx /= b.points.length;
    cz /= b.points.length;

    const ccwPts = ensureCounterClockwise(b.points);
    const roadNear = findNearestRoadEdgeForSign(cx, cz, roads);
    const toRoadDirX = roadNear && roadNear.dist > 0.2 ? (roadNear.rx - cx) / roadNear.dist : 0;
    const toRoadDirZ = roadNear && roadNear.dist > 0.2 ? (roadNear.rz - cz) / roadNear.dist : 1;

    const frontFacade = ccwPts.length >= 3 ? findFrontFacadeEdge(ccwPts) : null;
    const roadFacade =
      roadNear && ccwPts.length >= 3
        ? findRoadFacingEdge(ccwPts, cx, cz, toRoadDirX, toRoadDirZ)
        : null;
    const facade = roadFacade || frontFacade;
    const yaw = facade ? facade.yaw : Math.atan2(toRoadDirX, toRoadDirZ);

    const style = resolveBuildingBoardStyle(b);
    const sym: BuildingSymbolKind = b.symbolKind || 'house';
    const rawName = b.name?.trim() || '';
    const displayName = rawName || b.osmTypeLabel || style.tag;
    const isUnnamedResidential = !rawName && (b.kind === 'house' || b.kind === 'apartments');

    const mosqueGate = b.kind === 'mosque' ? mosqueGates.get(b) : undefined;
    const gateAnchor = !mosqueGate ? gateSignAnchors.get(b) : undefined;
    const isInstitutionKind =
      b.kind === 'school' ||
      b.kind === 'office' ||
      b.kind === 'hospital' ||
      b.kind === 'yard' ||
      b.kind === 'airport' ||
      b.subKind === 'ration' ||
      b.subKind === 'bank';
    const isRoadsideGateSign = Boolean(gateAnchor) || (isInstitutionKind && Boolean(facade));

    const span = Math.max(4.2, Math.min(9.5, Math.min(maxX - minX, maxZ - minZ) * 0.85));
    const boardW = isUnnamedResidential
      ? 2.15
      : mosqueGate
        ? Math.min(5.2, Math.max(3.6, mosqueGate.archWidth * 0.92))
        : isRoadsideGateSign
          ? 3.1
          : b.kind === 'commercial'
            ? Math.min(6.4, Math.max(3.4, facade ? facade.len * 0.72 : span))
            : Math.min(7.8, Math.max(4.2, span));
    const boardH = isUnnamedResidential
      ? 0.74
      : mosqueGate
        ? 1.15
        : isRoadsideGateSign
          ? 1.02
          : b.kind === 'commercial'
            ? 1.25
            : 1.62;

    const cacheKey = `${style.tag}|${sym}|${displayName}|${style.isPoliceDual ? 1 : 0}|${style.isRationThemed ? 1 : 0}`;
    let cached = assetCache.get(cacheKey);
    if (!cached) {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 144;
      const ctx = canvas.getContext('2d')!;

      ctx.fillStyle = style.bg;
      ctx.fillRect(0, 0, 512, 144);

      if (style.isPoliceDual) {
        ctx.fillStyle = style.headerBg;
        ctx.fillRect(10, 10, 246, 30);
        ctx.fillStyle = style.headerBgSecondary || '#dc2626';
        ctx.fillRect(256, 10, 246, 30);
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(10, 126, 246, 8);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(256, 126, 246, 8);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 4;
        ctx.strokeRect(4, 4, 504, 136);
      } else if (style.isRationThemed) {
        ctx.strokeStyle = style.border;
        ctx.lineWidth = 7;
        ctx.strokeRect(5, 5, 502, 134);
        ctx.fillStyle = style.headerBg;
        ctx.fillRect(12, 12, 332, 28);
        ctx.fillStyle = style.headerBgSecondary || '#15803d';
        ctx.fillRect(344, 12, 156, 28);
      } else {
        ctx.strokeStyle = style.border;
        ctx.lineWidth = 7;
        ctx.strokeRect(5, 5, 502, 134);
        if (style.headerBgSecondary) {
          ctx.fillStyle = style.headerBg;
          ctx.fillRect(14, 14, 242, 26);
          ctx.fillStyle = style.headerBgSecondary;
          ctx.fillRect(256, 14, 242, 26);
        } else {
          ctx.fillStyle = style.headerBg;
          ctx.fillRect(14, 14, 484, 26);
        }
      }

      ctx.fillStyle = style.headerText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '800 16px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(style.tag, 256, 27);

      // Draw crisp vector map symbol badge on left side + exact name/type on right
      drawMapSymbol(ctx, sym, 66, 88, 34);
      ctx.fillStyle = style.bodyText;
      ctx.textAlign = 'center';
      drawFittedText(ctx, displayName, 294, 88, 384, 34, 17, '700');

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const faceMat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.4,
        metalness: 0.08,
      });
      applyGtaRevealShader(faceMat, revealUniforms);

      const overhead = createOverheadSymbolSpriteMaterial(sym, displayName, style.border, style.bg, style.bodyText);
      disposables.push(tex, faceMat, overhead.tex, overhead.mat);
      cached = { faceMat, spriteMat: overhead.mat };
      assetCache.set(cacheKey, cached);
    }

    const findClearRoadsideSignSpot = (
      baseX: number,
      baseZ: number,
      outX: number,
      outZ: number,
      tanX: number,
      tanZ: number,
    ): { x: number; z: number; clear: boolean } => {
      const forwardSteps = [1.85, 2.75, 3.8, 1.25];
      const lateralSteps = [0, 1.8, -1.8, 3.2, -3.2];
      for (const f of forwardSteps) {
        for (const l of lateralSteps) {
          const tx = baseX + outX * f + tanX * l;
          const tz = baseZ + outZ * f + tanZ * l;
          if (pointNearRoad(tx, tz, roads, 0.85)) continue;
          if (isSpotClearOfBuildings(tx, tz, 1.35, boxCache)) {
            return { x: tx, z: tz, clear: true };
          }
        }
      }
      return { x: baseX + outX * 2.1, z: baseZ + outZ * 2.1, clear: false };
    };

    const holder = new THREE.Group();
    let elevatedPylon = false;

    if (isUnnamedResidential && facade) {
      const fx = facade.cx + facade.nx * 0.65;
      const fz = facade.cz + facade.nz * 0.65;
      const clearFront = isSpotClearOfBuildings(fx, fz, 0.45, boxCache);
      const mountY = clearFront
        ? minGround + Math.min(2.45, b.height * 0.72)
        : minGround + b.height + 0.95;
      holder.position.set(fx, mountY, fz);
      holder.rotation.y = facade.yaw;
    } else if (mosqueGate) {
      let mx = mosqueGate.x;
      let mz = mosqueGate.z;
      const outX = Math.sin(mosqueGate.yaw);
      const outZ = Math.cos(mosqueGate.yaw);
      if (!isSpotClearOfBuildings(mx, mz, 0.8, boxCache)) {
        mx += outX * 1.1;
        mz += outZ * 1.1;
      }
      holder.position.set(mx, mosqueGate.y, mz);
      holder.rotation.y = mosqueGate.yaw;
    } else if (gateAnchor) {
      const outX = Math.sin(gateAnchor.yaw);
      const outZ = Math.cos(gateAnchor.yaw);
      const tanX = -outZ;
      const tanZ = outX;
      const clearCheck =
        isSpotClearOfBuildings(gateAnchor.x, gateAnchor.z, 1.1, boxCache) &&
        !pointNearRoad(gateAnchor.x, gateAnchor.z, roads, 0.7);
      if (clearCheck) {
        holder.position.set(gateAnchor.x, gateAnchor.y + 1.95, gateAnchor.z);
      } else {
        const spot = findClearRoadsideSignSpot(gateAnchor.x, gateAnchor.z, outX, outZ, tanX, tanZ);
        const sy = Math.max(0.08, elevation.sampleHeight(spot.x, spot.z));
        if (spot.clear) {
          holder.position.set(spot.x, sy + 1.95, spot.z);
        } else {
          const roofClearY = Math.max(
            sy + 2.4,
            maxBlockingRoofNearPoint(spot.x, spot.z, boardW * 0.5 + 1.5, boxCache, elevation),
          );
          holder.position.set(spot.x, roofClearY, spot.z);
          elevatedPylon = true;
        }
      }
      holder.rotation.y = gateAnchor.yaw;
    } else if (isRoadsideGateSign && facade) {
      const spot = findClearRoadsideSignSpot(facade.cx, facade.cz, facade.nx, facade.nz, facade.tx, facade.tz);
      const sy = Math.max(0.08, elevation.sampleHeight(spot.x, spot.z));
      if (spot.clear) {
        holder.position.set(spot.x, sy + 1.92, spot.z);
      } else {
        const roofClearY = Math.max(
          minGround + b.height + 2.1,
          maxBlockingRoofNearPoint(
            facade.cx + facade.nx * 1.1,
            facade.cz + facade.nz * 1.1,
            boardW * 0.5 + 1.5,
            boxCache,
            elevation,
          ),
        );
        holder.position.set(facade.cx + facade.nx * 1.1, roofClearY, facade.cz + facade.nz * 1.1);
        elevatedPylon = true;
      }
      holder.rotation.y = facade.yaw;
    } else if (b.kind === 'commercial' && facade) {
      const fx = facade.cx + facade.nx * 1.35;
      const fz = facade.cz + facade.nz * 1.35;
      const clearFront = isSpotClearOfBuildings(fx, fz, 1.0, boxCache);
      const mountY = clearFront
        ? minGround + Math.min(3.65, b.height) + 0.72
        : Math.max(
            minGround + b.height + 1.95,
            maxBlockingRoofNearPoint(fx, fz, boardW * 0.5 + 1.2, boxCache, elevation),
          );
      holder.position.set(fx, mountY, fz);
      holder.rotation.y = facade.yaw;
    } else {
      const edgePt = facade || {
        cx: cx + Math.sin(yaw) * Math.max(2.5, Math.min(maxX - minX, maxZ - minZ) * 0.45),
        cz: cz + Math.cos(yaw) * Math.max(2.5, Math.min(maxX - minX, maxZ - minZ) * 0.45),
        nx: Math.sin(yaw),
        nz: Math.cos(yaw),
        tx: -Math.cos(yaw),
        tz: Math.sin(yaw),
        yaw,
      };
      const spot = findClearRoadsideSignSpot(edgePt.cx, edgePt.cz, edgePt.nx, edgePt.nz, edgePt.tx, edgePt.tz);
      if (spot.clear) {
        const sy = Math.max(0.08, elevation.sampleHeight(spot.x, spot.z));
        holder.position.set(spot.x, sy + 2.25, spot.z);
        holder.rotation.y = edgePt.yaw;
      } else {
        const px = edgePt.cx + edgePt.nx * 1.05;
        const pz = edgePt.cz + edgePt.nz * 1.05;
        const roofClearY = Math.max(
          minGround + b.height + 2.45,
          maxBlockingRoofNearPoint(px, pz, boardW * 0.5 + 1.6, boxCache, elevation),
        );
        holder.position.set(px, roofClearY, pz);
        holder.rotation.y = edgePt.yaw;
        elevatedPylon = true;
      }
    }

    if (!mosqueGate && !isUnnamedResidential) {
      const checkBlockingY = maxBlockingRoofNearPoint(
        holder.position.x,
        holder.position.z,
        boardW * 0.45 + 0.8,
        boxCache,
        elevation,
      );
      if (checkBlockingY > holder.position.y - boardH * 0.5) {
        holder.position.y = Math.max(holder.position.y, checkBlockingY + 0.35);
        elevatedPylon = true;
      }
    }

    const boardGeom = new THREE.BoxGeometry(boardW, boardH, isUnnamedResidential ? 0.12 : 0.2);
    const boardMesh = new THREE.Mesh(boardGeom, [frameMat, frameMat, frameMat, frameMat, cached.faceMat, cached.faceMat]);
    boardMesh.castShadow = !isUnnamedResidential;
    holder.add(boardMesh);
    disposables.push(boardGeom);

    if (style.isPoliceDual) {
      const beaconGeom = new THREE.BoxGeometry(0.45, 0.16, 0.22);
      disposables.push(beaconGeom);
      const leftBeacon = new THREE.Mesh(beaconGeom, policeBlueMat);
      leftBeacon.position.set(-0.26, boardH * 0.5 + 0.09, 0);
      holder.add(leftBeacon);
      const rightBeacon = new THREE.Mesh(beaconGeom, policeRedMat);
      rightBeacon.position.set(0.26, boardH * 0.5 + 0.09, 0);
      holder.add(rightBeacon);
    }

    if (!isUnnamedResidential && !mosqueGate && (isRoadsideGateSign || elevatedPylon || b.kind !== 'commercial')) {
      const baseGroundY = Math.max(0.05, elevation.sampleHeight(holder.position.x, holder.position.z));
      const legLen = Math.max(1.35, Math.min(8.5, holder.position.y - baseGroundY - boardH * 0.35));
      const legGeom = new THREE.CylinderGeometry(0.07, 0.09, legLen, 6);
      disposables.push(legGeom);
      for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(legGeom, postMat);
        leg.position.set(side * (boardW * 0.35), -boardH * 0.5 - legLen * 0.5 + 0.08, 0);
        holder.add(leg);
      }
    }

    group.add(holder);
  }

  return { group, disposables };
}

function snapPlaceToRoadShoulder(
  place: StreetPlaceSign,
  roads: StreetRoad[],
  boxCache: BuildingBoxCache[],
  elevation: ElevationField,
): { x: number; z: number; yaw: number; valid: boolean } {
  const candidates: {
    px: number;
    pz: number;
    tx: number;
    tz: number;
    width: number;
    dist: number;
  }[] = [];

  for (const r of roads) {
    if (r.tier === 'footpath' || r.isBridge || r.points.length < 2) continue;
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 9) continue;
      const baseT = Math.max(0, Math.min(1, ((place.x - x0) * dx + (place.z - z0) * dz) / lenSq));
      const len = Math.sqrt(lenSq);
      for (const shiftT of [baseT, Math.max(0.1, baseT - 0.18), Math.min(0.9, baseT + 0.18)]) {
        const px = x0 + shiftT * dx;
        const pz = z0 + shiftT * dz;
        const dist = Math.hypot(place.x - px, place.z - pz);
        candidates.push({
          px,
          pz,
          tx: dx / len,
          tz: dz / len,
          width: r.width,
          dist,
        });
      }
    }
  }

  if (candidates.length === 0) {
    const clear = isSpotClearOfBuildings(place.x, place.z, 2.5, boxCache);
    return { x: place.x, z: place.z, yaw: 0, valid: clear };
  }

  candidates.sort((a, b) => a.dist - b.dist);

  for (const cand of candidates.slice(0, 18)) {
    const nx = -cand.tz;
    const nz = cand.tx;
    const yaw = Math.atan2(cand.tx, cand.tz);
    for (const shoulderExtra of [3.2, 4.4]) {
      const shoulder = cand.width * 0.5 + shoulderExtra;
      for (const side of [1, -1]) {
        const sx = cand.px + nx * shoulder * side;
        const sz = cand.pz + nz * shoulder * side;
        if (elevation.isCoastal && elevation.sampleRawElevation(sx, sz) <= 0.15) continue;
        if (pointNearRoad(sx, sz, roads, 1.25)) continue;
        if (isSpotClearOfBuildings(sx, sz, 2.4, boxCache)) {
          return { x: sx, z: sz, yaw, valid: true };
        }
      }
    }
  }

  return { x: place.x, z: place.z, yaw: 0, valid: false };
}

function renderSignFaceCanvas(headerText: string, headerColor: string, placeName: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#065f46');
  grad.addColorStop(1, '#064e3b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.roundRect(10, 10, 492, 236, 16);
  ctx.stroke();

  drawMapSymbol(ctx, 'place', 68, 62, 28);

  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(42, 114, 428, 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = headerColor;
  drawFittedText(ctx, headerText, 276, 66, 360, 32, 18, '700');

  ctx.fillStyle = '#ffffff';
  drawFittedText(ctx, placeName, 256, 178, 454, 40, 20, '800');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPlaceWelcomeSignboards(
  places: StreetPlaceSign[],
  roads: StreetRoad[],
  buildings: StreetBuilding[],
  elevation: ElevationField,
  _region: RegionProfile,
  revealUniforms: RevealUniforms,
  startPlaceLabel?: string,
): { group: THREE.Group; disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] } {
  const group = new THREE.Group();
  group.name = 'PlaceSignboards';
  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];

  const candidatePlaces: StreetPlaceSign[] = [...places];
  const hasNearOriginPlace = candidatePlaces.some((p) => Math.hypot(p.x, p.z) < 75);
  if (!hasNearOriginPlace) {
    const firstNamedRoad = roads.find((r) => r.name && r.tier !== 'footpath' && r.points.length >= 2);
    const fallbackLabel =
      startPlaceLabel?.trim() ||
      places[0]?.name?.trim() ||
      firstNamedRoad?.name?.trim() ||
      'Main Road';
    if (fallbackLabel) {
      candidatePlaces.unshift({
        name: fallbackLabel,
        x: 0,
        z: 0,
        isPanchayat: true,
        placeKind: 'area',
      });
    }
  }
  if (candidatePlaces.length === 0) {
    for (const r of roads) {
      if (r.name && r.tier !== 'footpath' && r.points.length >= 2) {
        const mid = r.points[Math.floor(r.points.length * 0.5)];
        candidatePlaces.push({ name: r.name, x: mid[0], z: mid[1], isPanchayat: false, placeKind: 'street' });
      }
    }
  }
  if (candidatePlaces.length === 0) return { group, disposables };

  // Keep ALL named places in the area as-is in native language (only dedupe exact overlaps within 24m)
  const selected: StreetPlaceSign[] = [];
  for (const p of candidatePlaces) {
    const clean = p.name.trim();
    if (!clean) continue;
    if (selected.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < 24)) continue;
    if (selected.some((s) => s.name === clean && Math.hypot(s.x - p.x, s.z - p.z) < 110)) continue;
    selected.push(p);
  }

  if (selected.length === 0) return { group, disposables };

  const boxCache = buildBuildingBoxCache(buildings);

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.72, roughness: 0.3 });
  const footMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.25, roughness: 0.75 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.55, roughness: 0.35 });
  applyGtaRevealShader(poleMat, revealUniforms);
  applyGtaRevealShader(footMat, revealUniforms);
  applyGtaRevealShader(trimMat, revealUniforms);
  const poleGeom = new THREE.CylinderGeometry(0.11, 0.14, 4.4, 8);
  const footGeom = new THREE.BoxGeometry(0.62, 0.38, 0.62);
  const plateGeom = new THREE.BoxGeometry(6.2, 2.75, 0.2);
  disposables.push(poleMat, footMat, trimMat, poleGeom, footGeom, plateGeom);

  for (const p of selected) {
    const snapped = snapPlaceToRoadShoulder(p, roads, boxCache, elevation);
    const sx = snapped.valid ? snapped.x : p.x;
    const sz = snapped.valid ? snapped.z : p.z;
    const syaw = snapped.valid ? snapped.yaw : 0;

    if (elevation.isCoastal && elevation.sampleRawElevation(sx, sz) <= 0.15) continue;

    const rawGroundY = Math.max(0.08, elevation.sampleHeight(sx, sz));
    const blockingY = maxBlockingRoofNearPoint(sx, sz, 3.2, boxCache, elevation);
    const groundY = blockingY > rawGroundY ? blockingY : rawGroundY;

    const headerTag = p.placeKind ? p.placeKind.toUpperCase() : 'PLACE';
    const frontTex = renderSignFaceCanvas(headerTag, '#fde68a', p.name);
    const backTex = renderSignFaceCanvas(headerTag, '#bae6fd', p.name);

    const frontMat = new THREE.MeshStandardMaterial({ map: frontTex, roughness: 0.38, metalness: 0.1 });
    const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.38, metalness: 0.1 });
    applyGtaRevealShader(frontMat, revealUniforms);
    applyGtaRevealShader(backMat, revealUniforms);
    disposables.push(frontTex, backTex, frontMat, backMat);

    // Grounded Main Signboard anchored firmly on twin steel poles & concrete footings (zero sky-floating sprites)
    const signRoot = new THREE.Group();
    signRoot.position.set(sx, groundY, sz);
    signRoot.rotation.y = syaw;

    for (const side of [-1, 1]) {
      const pole = new THREE.Mesh(poleGeom, poleMat);
      pole.position.set(side * 2.15, 2.15, 0);
      pole.castShadow = true;
      signRoot.add(pole);

      const foot = new THREE.Mesh(footGeom, footMat);
      foot.position.set(side * 2.15, 0.16, 0);
      signRoot.add(foot);
    }

    const plate = new THREE.Mesh(plateGeom, [
      trimMat,
      trimMat,
      trimMat,
      trimMat,
      frontMat,
      backMat,
    ]);
    plate.position.set(0, 3.35, 0);
    plate.castShadow = true;
    signRoot.add(plate);

    group.add(signRoot);
  }

  return { group, disposables };
}

const DISTANCE_TOWNS: { name: string; lat: number; lon: number }[] = [
  ...LANDMARK_PRESETS.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon })),
  { name: 'Chavakkad', lat: 10.591, lon: 76.021 },
  { name: 'Guruvayur', lat: 10.595, lon: 76.041 },
  { name: 'Thrissur', lat: 10.5276, lon: 76.2144 },
  { name: 'Kodungallur', lat: 10.2233, lon: 76.197 },
  { name: 'Ponnani', lat: 10.7677, lon: 75.9255 },
  { name: 'Kochi', lat: 9.9312, lon: 76.2673 },
  { name: 'Triprayar', lat: 10.4225, lon: 76.1038 },
  { name: 'Kunnamkulam', lat: 10.6512, lon: 76.0715 },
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

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat * 0.5) * Math.sin(dLat * 0.5) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon * 0.5) *
      Math.sin(dLon * 0.5);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buildAerowaysBatched(
  aeroways: StreetAeroway[],
  elevation: ElevationField,
  revealUniforms: RevealUniforms,
): { meshes: THREE.Mesh[]; disposables: (THREE.BufferGeometry | THREE.Material)[] } {
  const meshes: THREE.Mesh[] = [];
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  if (aeroways.length === 0) return { meshes, disposables };

  const runwayGeoms: THREE.BufferGeometry[] = [];
  const apronGeoms: THREE.BufferGeometry[] = [];
  const markingGeoms: THREE.BufferGeometry[] = [];
  const edgeBeaconGeoms: THREE.BufferGeometry[] = [];
  const thresholdBeaconGeoms: THREE.BufferGeometry[] = [];

  for (const a of aeroways) {
    if (a.isClosed && a.points.length >= 3) {
      const shapePts = ensureCounterClockwise(a.points).map(([x, z]) => new THREE.Vector2(x, -z));
      if (shapePts.length >= 3) {
        const g = new THREE.ShapeGeometry(new THREE.Shape(shapePts));
        g.rotateX(-Math.PI / 2);
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          pos.setY(i, Math.max(0.05, elevation.sampleHeight(pos.getX(i), pos.getZ(i))) + 0.12);
        }
        pos.needsUpdate = true;
        g.computeVertexNormals();
        apronGeoms.push(g);
      }
      continue;
    }

    const ribbon = buildRibbonGeometry(a.points, a.width, elevation, 0.16, false);
    if (!ribbon) continue;
    if (a.kind === 'runway') {
      runwayGeoms.push(ribbon);
      markingGeoms.push(...buildHighwayCenterDashes(a.points, elevation, false));
      // Runway threshold piano keys & threshold beacons
      if (a.points.length >= 2) {
        for (const [endPt, nextPt] of [
          [a.points[0], a.points[1]],
          [a.points[a.points.length - 1], a.points[a.points.length - 2]],
        ]) {
          const dx = nextPt[0] - endPt[0];
          const dz = nextPt[1] - endPt[1];
          const len = Math.hypot(dx, dz) || 1;
          const yaw = Math.atan2(dx / len, dz / len);
          const nx = -dz / len;
          const nz = dx / len;
          const y = Math.max(0.1, elevation.sampleHeight(endPt[0], endPt[1])) + 0.19;
          for (let s = -3; s <= 3; s++) {
            const stripe = new THREE.BoxGeometry(0.95, 0.04, 6.2);
            stripe.translate(s * 2.1, 0, 5.2);
            stripe.rotateY(yaw);
            stripe.translate(endPt[0], y, endPt[1]);
            markingGeoms.push(stripe);
          }
          for (const side of [-1, 1]) {
            const beacon = new THREE.SphereGeometry(0.28, 7, 7);
            beacon.translate(
              endPt[0] + nx * (a.width * 0.5 + 0.6) * side,
              y + 0.25,
              endPt[1] + nz * (a.width * 0.5 + 0.6) * side,
            );
            thresholdBeaconGeoms.push(beacon);
          }
        }
      }

      // Edge lights spaced neatly along runway edges
      const edgePts = resamplePolyline(a.points, 28);
      for (let i = 0; i < edgePts.length && edgeBeaconGeoms.length < 180; i++) {
        const prev = edgePts[Math.max(0, i - 1)];
        const next = edgePts[Math.min(edgePts.length - 1, i + 1)];
        const dx = next[0] - prev[0];
        const dz = next[1] - prev[1];
        const len = Math.hypot(dx, dz) || 1;
        const nx = -dz / len;
        const nz = dx / len;
        for (const side of [-1, 1]) {
          const bx = edgePts[i][0] + nx * (a.width * 0.5 + 0.45) * side;
          const bz = edgePts[i][1] + nz * (a.width * 0.5 + 0.45) * side;
          const by = Math.max(0.1, elevation.sampleHeight(bx, bz)) + 0.34;
          const lamp = new THREE.SphereGeometry(0.22, 6, 6);
          lamp.translate(bx, by, bz);
          edgeBeaconGeoms.push(lamp);
        }
      }
    } else {
      apronGeoms.push(ribbon);
      const taxiPts = resamplePolyline(a.points, 24);
      for (let i = 0; i < taxiPts.length && edgeBeaconGeoms.length < 220; i++) {
        const prev = taxiPts[Math.max(0, i - 1)];
        const next = taxiPts[Math.min(taxiPts.length - 1, i + 1)];
        const dx = next[0] - prev[0];
        const dz = next[1] - prev[1];
        const len = Math.hypot(dx, dz) || 1;
        const nx = -dz / len;
        const nz = dx / len;
        for (const side of [-1, 1]) {
          const bx = taxiPts[i][0] + nx * (a.width * 0.5 + 0.35) * side;
          const bz = taxiPts[i][1] + nz * (a.width * 0.5 + 0.35) * side;
          const by = Math.max(0.1, elevation.sampleHeight(bx, bz)) + 0.28;
          const lamp = new THREE.SphereGeometry(0.18, 6, 6);
          lamp.translate(bx, by, bz);
          edgeBeaconGeoms.push(lamp);
        }
      }
    }
  }

  const pushAeroway = (geoms: THREE.BufferGeometry[], color: number, name: string, emissive?: number) => {
    const merged = mergeSimpleGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    if (!merged) return;
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: emissive ? 0.25 : 0.85,
      metalness: emissive ? 0.1 : 0.05,
      emissive: emissive ?? 0x000000,
      emissiveIntensity: emissive ? 1.2 : 0,
      polygonOffset: !emissive,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    applyGtaRevealShader(mat, revealUniforms);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.receiveShadow = !emissive;
    meshes.push(mesh);
    disposables.push(merged, mat);
  };

  pushAeroway(runwayGeoms, 0x1e242d, 'AerowayRunways');
  pushAeroway(apronGeoms, 0x475569, 'AerowayAprons');
  pushAeroway(markingGeoms, 0xf8fafc, 'AerowayMarkings');
  pushAeroway(edgeBeaconGeoms, 0x38bdf8, 'AerowayEdgeBeacons', 0x0284c7);
  pushAeroway(thresholdBeaconGeoms, 0xf59e0b, 'AerowayThresholdBeacons', 0xd97706);

  return { meshes, disposables };
}

function renderJunctionDirectionBoardTexture(
  junctionTitle: string,
  branches: { arrow: string; label: string; distText: string }[],
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 280;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#065f46';
  ctx.fillRect(0, 0, 512, 280);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(10, 10, 492, 260, 14);
  ctx.stroke();

  ctx.fillStyle = '#047857';
  ctx.fillRect(16, 16, 480, 56);
  ctx.fillStyle = '#fde68a';
  drawFittedText(ctx, junctionTitle, 256, 44, 456, 22, 14, '800');

  const rows = branches.slice(0, 3);
  rows.forEach((row, i) => {
    const ry = 104 + i * 58;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(24, ry - 24, 464, 44);
    ctx.fillStyle = '#fef08a';
    ctx.font = '800 28px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(row.arrow, 36, ry + 8);
    ctx.fillStyle = '#ffffff';
    drawFittedText(ctx, row.label, 84, ry + 4, 290, 23, 15, '700');
    ctx.textAlign = 'right';
    ctx.fillStyle = '#bae6fd';
    ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(row.distText, 474, ry + 6);
    ctx.textAlign = 'left';
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildRoadDetailsAndSignals(
  data: StreetWorldData,
  roads: StreetRoad[],
  elevation: ElevationField,
  revealUniforms: RevealUniforms,
): {
  meshes: THREE.Mesh[];
  disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[];
  signalStops: TrafficSignalStop[];
  updateSignals: (elapsedSec: number) => void;
} {
  const sidewalkGeoms: THREE.BufferGeometry[] = [];
  const edgeLineGeoms: THREE.BufferGeometry[] = [];
  const guardrailGeoms: THREE.BufferGeometry[] = [];
  const barricadeHazardGeoms: THREE.BufferGeometry[] = [];
  const zebraGeoms: THREE.BufferGeometry[] = [];
  const poleGeoms: THREE.BufferGeometry[] = [];
  const lampGreenAGeoms: THREE.BufferGeometry[] = [];
  const lampYellowAGeoms: THREE.BufferGeometry[] = [];
  const lampRedAGeoms: THREE.BufferGeometry[] = [];
  const lampGreenBGeoms: THREE.BufferGeometry[] = [];
  const lampYellowBGeoms: THREE.BufferGeometry[] = [];
  const lampRedBGeoms: THREE.BufferGeometry[] = [];
  const signalStops: TrafficSignalStop[] = [];

  for (const r of roads) {
    if (r.isBridge || r.points.length < 2) continue;
    if (r.tier === 'highway' || r.tier === 'secondary') {
      const pts = resamplePolyline(r.points, 6.5);
      const curbOff = r.width * 0.5 + 0.72;
      const lineOff = r.width * 0.44;
      const roadY = r.tier === 'highway' ? 0.31 : 0.26;
      for (const side of [-1, 1]) {
        const curbPts: [number, number][] = [];
        const linePts: [number, number][] = [];
        for (let i = 0; i < pts.length; i++) {
          const prev = pts[Math.max(0, i - 1)];
          const next = pts[Math.min(pts.length - 1, i + 1)];
          const dx = next[0] - prev[0];
          const dz = next[1] - prev[1];
          const len = Math.hypot(dx, dz) || 1;
          const nx = -dz / len;
          const nz = dx / len;
          curbPts.push([pts[i][0] + nx * curbOff * side, pts[i][1] + nz * curbOff * side]);
          if (r.tier === 'highway') {
            linePts.push([pts[i][0] + nx * lineOff * side, pts[i][1] + nz * lineOff * side]);
          }
        }
        // Sample sidewalk & edge line heights at road centerline `pts` so curbs stay level with the road
        const curbRib = buildRibbonGeometry(curbPts, 1.32, elevation, roadY + 0.035, false, false, pts, true);
        if (curbRib) sidewalkGeoms.push(curbRib);
        if (r.tier === 'highway' && linePts.length >= 2) {
          const lineRib = buildRibbonGeometry(linePts, 0.16, elevation, roadY + 0.022, false, false, pts);
          if (lineRib) edgeLineGeoms.push(lineRib);
        }
      }
    }

    // Roadside W-beam steel guardrails & hazard barricades along sharp turns, coastal embankments, and major bends
    if ((r.tier === 'highway' || r.tier === 'secondary') && r.points.length >= 3) {
      for (let i = 1; i < r.points.length - 1 && guardrailGeoms.length < 360; i++) {
        const [px, pz] = r.points[i - 1];
        const [cx, cz] = r.points[i];
        const [nxPt, nzPt] = r.points[i + 1];
        const v1x = cx - px;
        const v1z = cz - pz;
        const v2x = nxPt - cx;
        const v2z = nzPt - cz;
        const l1 = Math.hypot(v1x, v1z);
        const l2 = Math.hypot(v2x, v2z);
        if (l1 < 3 || l2 < 3) continue;
        const dot = (v1x * v2x + v1z * v2z) / (l1 * l2);
        const rawCoast = elevation.isCoastal ? elevation.sampleRawElevation(cx, cz) < 1.3 : false;
        const isCurve = dot < 0.93;
        if (!isCurve && !rawCoast) continue;

        const ux = v2x / l2;
        const uz = v2z / l2;
        const perpX = -uz;
        const perpZ = ux;
        const cross = v1x * v2z - v1z * v2x;
        const outerSide = cross >= 0 ? -1 : 1;
        const barX = cx + perpX * (r.width * 0.5 + 0.65) * outerSide;
        const barZ = cz + perpZ * (r.width * 0.5 + 0.65) * outerSide;
        const barY = Math.max(0.08, elevation.sampleHeight(barX, barZ));
        const yaw = Math.atan2(ux, uz);

        const railBeam = new THREE.BoxGeometry(0.14, 0.24, Math.min(7.5, l2 * 0.65));
        railBeam.rotateY(yaw);
        railBeam.translate(barX, barY + 0.68, barZ);
        guardrailGeoms.push(railBeam);

        for (const pOff of [-2.2, 0, 2.2]) {
          const post = new THREE.BoxGeometry(0.12, 0.88, 0.12);
          post.rotateY(yaw);
          post.translate(barX + ux * pOff, barY + 0.42, barZ + uz * pOff);
          poleGeoms.push(post);
        }

        if (dot < 0.82 && barricadeHazardGeoms.length < 140) {
          const haz = new THREE.BoxGeometry(0.2, 0.28, 1.35);
          haz.rotateY(yaw);
          haz.translate(barX, barY + 0.92, barZ);
          barricadeHazardGeoms.push(haz);
        }
      }
    }
  }

  // Detect road intersections -> zebra crosswalks, stop lines, dynamic Green/Yellow/Red signals, and Junction Boards
  const junctions: {
    x: number;
    z: number;
    yawA: number;
    yawB: number;
    major: boolean;
    widthA: number;
    widthB: number;
    roadA: StreetRoad;
    roadB: StreetRoad;
  }[] = [];
  const candidates = roads.filter((r) => !r.isBridge && r.tier !== 'footpath' && r.points.length >= 2);
  for (let a = 0; a < candidates.length && junctions.length < 18; a++) {
    const rA = candidates[a];
    for (let b = a + 1; b < candidates.length && junctions.length < 18; b++) {
      const rB = candidates[b];
      if (rA.tier === 'local' && rB.tier === 'local') continue;
      for (let ia = 1; ia < rA.points.length; ia++) {
        const [ax0, az0] = rA.points[ia - 1];
        const [ax1, az1] = rA.points[ia];
        const adx = ax1 - ax0;
        const adz = az1 - az0;
        const aLen = Math.hypot(adx, adz) || 1;
        if (aLen < 4) continue;
        const mx = (ax0 + ax1) * 0.5;
        const mz = (az0 + az1) * 0.5;

        for (let ib = 1; ib < rB.points.length; ib++) {
          const [bx0, bz0] = rB.points[ib - 1];
          const [bx1, bz1] = rB.points[ib];
          const bdx = bx1 - bx0;
          const bdz = bz1 - bz0;
          const bLenSq = bdx * bdx + bdz * bdz;
          if (bLenSq < 16) continue;

          const dot = Math.abs((adx * bdx + adz * bdz) / (aLen * Math.sqrt(bLenSq)));
          if (dot > 0.85) continue;

          const t = Math.max(0, Math.min(1, ((mx - bx0) * bdx + (mz - bz0) * bdz) / bLenSq));
          const px = bx0 + t * bdx;
          const pz = bz0 + t * bdz;
          const dist = Math.hypot(mx - px, mz - pz);
          if (dist < 5.2 && !junctions.some((j) => Math.hypot(j.x - px, j.z - pz) < 34)) {
            junctions.push({
              x: px,
              z: pz,
              yawA: Math.atan2(adx, adz),
              yawB: Math.atan2(bdx, bdz),
              major: rA.tier === 'highway' || rB.tier === 'highway' || (rA.tier === 'secondary' && rB.tier === 'secondary'),
              widthA: rA.width,
              widthB: rB.width,
              roadA: rA,
              roadB: rB,
            });
            break;
          }
        }
      }
    }
  }

  const placedSignalPoles: [number, number][] = [];
  const hasRoadExtension = (road: StreetRoad, jx: number, jz: number, dirX: number, dirZ: number): boolean => {
    for (const [rx, rz] of road.points) {
      const vx = rx - jx;
      const vz = rz - jz;
      const proj = vx * dirX + vz * dirZ;
      if (proj > 12) return true;
    }
    return false;
  };

  for (const j of junctions) {
    const jy = Math.max(0.08, elevation.sampleHeight(j.x, j.z)) + 0.34;

    const approaches = [
      { yaw: j.yawA, roadW: j.widthA, crossW: j.widthB, road: j.roadA, phase: 'A' as const },
      { yaw: j.yawA + Math.PI, roadW: j.widthA, crossW: j.widthB, road: j.roadA, phase: 'A' as const },
      { yaw: j.yawB, roadW: j.widthB, crossW: j.widthA, road: j.roadB, phase: 'B' as const },
      { yaw: j.yawB + Math.PI, roadW: j.widthB, crossW: j.widthA, road: j.roadB, phase: 'B' as const },
    ];

    for (const app of approaches) {
      const fx = Math.sin(app.yaw);
      const fz = Math.cos(app.yaw);
      if (!hasRoadExtension(app.road, j.x, j.z, fx, fz)) continue;

      // Crosswalk set cleanly outside cross-street width
      const crossOff = app.crossW * 0.58 + 2.3;
      const stripes = Math.max(3, Math.floor(app.roadW / 1.1));
      const startS = -(stripes - 1) * 0.45;
      for (let s = 0; s < stripes; s++) {
        const stripe = new THREE.BoxGeometry(0.45, 0.04, 2.5);
        stripe.translate(startS + s * 0.9, 0, 0);
        stripe.rotateY(app.yaw);
        stripe.translate(j.x + fx * crossOff, jy, j.z + fz * crossOff);
        zebraGeoms.push(stripe);
      }

      if (!j.major) continue;

      // White Stop Line BEFORE the zebra crossing where approaching vehicles must stop
      const stopLineDist = crossOff + 2.55;
      const stopLineX = j.x + fx * stopLineDist;
      const stopLineZ = j.z + fz * stopLineDist;
      const stopLineY = Math.max(0.08, elevation.sampleHeight(stopLineX, stopLineZ)) + 0.345;

      signalStops.push({
        x: stopLineX,
        z: stopLineZ,
        approachX: -fx,
        approachZ: -fz,
        phase: app.phase,
        intersectionX: j.x,
        intersectionZ: j.z,
        roadName: app.road.name,
      });

      const rightX = Math.cos(app.yaw);
      const rightZ = -Math.sin(app.yaw);

      const stopBar = new THREE.BoxGeometry(Math.max(2.2, app.roadW * 0.86), 0.04, 0.42);
      stopBar.rotateY(app.yaw);
      stopBar.translate(stopLineX, stopLineY, stopLineZ);
      zebraGeoms.push(stopBar);

      // Signal mast placed right before/alongside the zebra crossing stop line, facing approaching drivers
      const poleSideDist = app.roadW * 0.5 + 1.15;
      const px = j.x + fx * (stopLineDist - 0.15) + rightX * poleSideDist;
      const pz = j.z + fz * (stopLineDist - 0.15) + rightZ * poleSideDist;
      if (placedSignalPoles.some(([ox, oz]) => Math.hypot(ox - px, oz - pz) < 2.6)) continue;
      placedSignalPoles.push([px, pz]);

      const py = Math.max(0.08, elevation.sampleHeight(px, pz));

      const post = new THREE.CylinderGeometry(0.11, 0.15, 5.1, 8);
      post.translate(px, py + 2.55, pz);
      poleGeoms.push(post);

      // Horizontal cantilever arm reaching inward over approaching traffic lane
      const armReach = Math.min(3.4, app.roadW * 0.45 + 0.95);
      const arm = new THREE.BoxGeometry(armReach, 0.15, 0.15);
      arm.translate(-armReach * 0.5, 0, 0);
      arm.rotateY(app.yaw);
      arm.translate(px, py + 4.95, pz);
      poleGeoms.push(arm);

      const heads: [number, number, number][] = [
        [px - rightX * 0.25, py + 3.65, pz - rightZ * 0.25],
        [px - rightX * (armReach * 0.82), py + 4.55, pz - rightZ * (armReach * 0.82)],
      ];

      for (const [hx, hy, hz] of heads) {
        const box = new THREE.BoxGeometry(0.48, 1.32, 0.36);
        box.rotateY(app.yaw);
        box.translate(hx, hy, hz);
        poleGeoms.push(box);

        for (const hoodY of [0.44, 0.04, -0.36]) {
          const hood = new THREE.BoxGeometry(0.32, 0.07, 0.24);
          hood.translate(0, hoodY, 0.24);
          hood.rotateY(app.yaw);
          hood.translate(hx, hy, hz);
          poleGeoms.push(hood);
        }

        // All 3 signal aspect bulbs (Top Red, Middle Yellow/Amber, Bottom Green) wired to live cycling phases
        const lensRadius = 0.13;
        const gx = hx + fx * 0.2;
        const gz = hz + fz * 0.2;

        const rBulb = new THREE.SphereGeometry(lensRadius, 8, 8);
        rBulb.translate(gx, hy + 0.38, gz);
        const yBulb = new THREE.SphereGeometry(lensRadius, 8, 8);
        yBulb.translate(gx, hy, gz);
        const gBulb = new THREE.SphereGeometry(lensRadius, 8, 8);
        gBulb.translate(gx, hy - 0.38, gz);

        if (app.phase === 'A') {
          lampRedAGeoms.push(rBulb);
          lampYellowAGeoms.push(yBulb);
          lampGreenAGeoms.push(gBulb);
        } else {
          lampRedBGeoms.push(rBulb);
          lampYellowBGeoms.push(yBulb);
          lampGreenBGeoms.push(gBulb);
        }
      }
    }
  }

  const meshes: THREE.Mesh[] = [];
  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];

  const pushDetail = (
    geoms: THREE.BufferGeometry[],
    color: number,
    name: string,
    emissive?: number,
    metalness = 0.12,
    roughness = 0.78,
    polyFactor = -3,
  ): THREE.MeshStandardMaterial | null => {
    const merged = mergeSimpleGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    if (!merged) return null;
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: emissive ? 0.25 : roughness,
      metalness: emissive ? 0.1 : metalness,
      emissive: emissive ?? 0x000000,
      emissiveIntensity: emissive ? 1.15 : 0,
      polygonOffset: !emissive,
      polygonOffsetFactor: polyFactor,
      polygonOffsetUnits: polyFactor,
    });
    applyGtaRevealShader(mat, revealUniforms);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.receiveShadow = !emissive;
    mesh.castShadow = Boolean(emissive);
    meshes.push(mesh);
    disposables.push(merged, mat);
    return mat;
  };

  pushDetail(sidewalkGeoms, 0x9ca3af, 'RoadSidewalks', undefined, 0.08, 0.85, -2);
  pushDetail(edgeLineGeoms, 0xf1f5f9, 'HighwayEdgeMarkings', undefined, 0.05, 0.6, -6);
  pushDetail(guardrailGeoms, 0xcbd5e1, 'RoadGuardrails', undefined, 0.75, 0.35, 0);
  pushDetail(barricadeHazardGeoms, 0xfacc15, 'RoadHazardBarricades', undefined, 0.18, 0.55, 0);
  pushDetail(zebraGeoms, 0xf8fafc, 'ZebraCrossings', undefined, 0.05, 0.6, -7);
  pushDetail(poleGeoms, 0x334155, 'TrafficLightPosts', undefined, 0.25, 0.6, 0);

  const matGreenA = pushDetail(lampGreenAGeoms, 0x22c55e, 'TrafficLightsGreenA', 0x16a34a);
  const matYellowA = pushDetail(lampYellowAGeoms, 0xfacc15, 'TrafficLightsYellowA', 0xeab308);
  const matRedA = pushDetail(lampRedAGeoms, 0xef4444, 'TrafficLightsRedA', 0xdc2626);
  const matGreenB = pushDetail(lampGreenBGeoms, 0x22c55e, 'TrafficLightsGreenB', 0x16a34a);
  const matYellowB = pushDetail(lampYellowBGeoms, 0xfacc15, 'TrafficLightsYellowB', 0xeab308);
  const matRedB = pushDetail(lampRedBGeoms, 0xef4444, 'TrafficLightsRedB', 0xdc2626);

  // Build Grounded Corner Junction Name & Directional Arrow/Distance Boards where two roads intersect
  const destPool: { name: string; x: number; z: number }[] = [];
  for (const p of data.places) {
    if (p.name?.trim()) destPool.push({ name: p.name.trim(), x: p.x, z: p.z });
  }
  for (const t of DISTANCE_TOWNS) {
    const km = haversineKm(data.centerLat, data.centerLon, t.lat, t.lon);
    if (km >= 0.45 && km <= 165) {
      const [lx, lz] = latLonToLocalMeters(t.lat, t.lon, data.centerLat, data.centerLon);
      destPool.push({ name: t.name, x: lx, z: lz });
    }
  }

  const boxCache = buildBuildingBoxCache(data.buildings);
  const jPoleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.72, roughness: 0.3 });
  const jFrameMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.28 });
  applyGtaRevealShader(jPoleMat, revealUniforms);
  applyGtaRevealShader(jFrameMat, revealUniforms);
  const jPoleGeom = new THREE.CylinderGeometry(0.09, 0.12, 4.1, 8);
  const jPlateGeom = new THREE.BoxGeometry(5.0, 2.75, 0.18);
  disposables.push(jPoleMat, jFrameMat, jPoleGeom, jPlateGeom);

  const placedJuncBoards: [number, number][] = [];
  for (const j of junctions) {
    if (placedJuncBoards.length >= 6) break;
    if (!j.roadA.name && !j.roadB.name) continue;
    if (placedJuncBoards.some(([ox, oz]) => Math.hypot(ox - j.x, oz - j.z) < 75)) continue;

    const fxA = Math.sin(j.yawA);
    const fzA = Math.cos(j.yawA);
    const fxB = Math.sin(j.yawB);
    const fzB = Math.cos(j.yawB);
    const bx = j.x + (fxA + fxB) * (Math.max(j.widthA, j.widthB) * 0.6 + 4.4);
    const bz = j.z + (fzA + fzB) * (Math.max(j.widthA, j.widthB) * 0.6 + 4.4);

    if (elevation.isCoastal && elevation.sampleRawElevation(bx, bz) <= 0.18) continue;
    if (pointNearRoad(bx, bz, roads, 1.35)) continue;
    if (!isSpotClearOfBuildings(bx, bz, 2.4, boxCache)) continue;

    const pickForVec = (vx: number, vz: number, arrow: string, fallbackRoad?: string) => {
      let best: { name: string; km: number } | null = null;
      for (const d of destPool) {
        const dx = d.x - j.x;
        const dz = d.z - j.z;
        const distM = Math.hypot(dx, dz);
        if (distM < 180) continue;
        const align = (dx * vx + dz * vz) / distM;
        if (align > 0.35 && (!best || distM / 1000 < best.km)) {
          best = { name: d.name, km: distM / 1000 };
        }
      }
      if (best) {
        const distText =
          best.km < 1 ? `${Math.round(best.km * 1000)} m` : `${best.km.toFixed(best.km < 10 ? 1 : 0)} km`;
        return { arrow, label: best.name, distText };
      }
      return fallbackRoad ? { arrow, label: fallbackRoad, distText: 'Ahead' } : null;
    };

    const branches = [
      pickForVec(fxA, fzA, '↑', j.roadA.name),
      pickForVec(-fxB, -fzB, '←', j.roadB.name),
      pickForVec(fxB, fzB, '→', j.roadB.name),
    ].filter((row): row is { arrow: string; label: string; distText: string } => Boolean(row));

    if (branches.length === 0) continue;
    placedJuncBoards.push([j.x, j.z]);

    const nameA = j.roadA.name || 'Main Road';
    const nameB = j.roadB.name || 'Cross Road';
    const jTitle = `${nameA} × ${nameB}`;
    const tex = renderJunctionDirectionBoardTexture(jTitle, branches);
    const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.38, metalness: 0.1 });
    applyGtaRevealShader(faceMat, revealUniforms);
    disposables.push(tex, faceMat);

    const by = Math.max(0.08, elevation.sampleHeight(bx, bz));
    const signMesh = new THREE.Mesh(jPlateGeom, [jFrameMat, jFrameMat, jFrameMat, jFrameMat, faceMat, faceMat]);
    signMesh.position.set(bx, by + 3.05, bz);
    signMesh.rotation.y = j.yawA;
    signMesh.castShadow = true;
    meshes.push(signMesh);

    for (const side of [-1.75, 1.75]) {
      const pMesh = new THREE.Mesh(jPoleGeom, jPoleMat);
      pMesh.position.set(
        bx + Math.cos(j.yawA) * side,
        by + 2.05,
        bz - Math.sin(j.yawA) * side,
      );
      pMesh.castShadow = true;
      meshes.push(pMesh);
    }
  }

  const updateSignals = (elapsedSec: number) => {
    const stateA = getSignalStateForPhase(elapsedSec, 'A');
    const stateB = getSignalStateForPhase(elapsedSec, 'B');

    const applyPhase = (
      state: 'green' | 'yellow' | 'red',
      mG: THREE.MeshStandardMaterial | null,
      mY: THREE.MeshStandardMaterial | null,
      mR: THREE.MeshStandardMaterial | null,
    ) => {
      if (mG) {
        mG.emissiveIntensity = state === 'green' ? 2.1 : 0.05;
        mG.color.setHex(state === 'green' ? 0x22c55e : 0x14532d);
      }
      if (mY) {
        mY.emissiveIntensity = state === 'yellow' ? 2.2 : 0.05;
        mY.color.setHex(state === 'yellow' ? 0xfacc15 : 0x713f12);
      }
      if (mR) {
        mR.emissiveIntensity = state === 'red' ? 2.1 : 0.05;
        mR.color.setHex(state === 'red' ? 0xef4444 : 0x7f1d1d);
      }
    };

    applyPhase(stateA, matGreenA, matYellowA, matRedA);
    applyPhase(stateB, matGreenB, matYellowB, matRedB);
  };

  updateSignals(0);
  return { meshes, disposables, signalStops, updateSignals };
}

interface DirectionalDest {
  name: string;
  x: number;
  z: number;
}

function renderDirectionalDistanceFace(
  rows: { name: string; km: number }[],
  fallbackHint: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#1e40af';
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.roundRect(10, 10, 492, 236, 14);
  ctx.stroke();

  ctx.fillStyle = '#93c5fd';
  ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('AHEAD ON THIS ROUTE', 28, 44);

  if (rows.length === 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(26, 98, 460, 68);
    ctx.fillStyle = '#f8fafc';
    drawFittedText(ctx, fallbackHint, 256, 132, 430, 26, 17, '700');
  } else {
    rows.forEach((row, idx) => {
      const y = 96 + idx * 54;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(26, y - 30, 460, 42);
      ctx.fillStyle = '#ffffff';
      drawFittedText(ctx, row.name, 38, y - 4, 310, 26, 16, '700');
      const distStr = row.km < 1 ? `${Math.round(row.km * 1000)} m` : `${row.km.toFixed(row.km < 10 ? 1 : 0)} km`;
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fde68a';
      ctx.font = '800 26px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(distStr, 472, y - 4);
      ctx.textAlign = 'left';
    });
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDistanceSignboards(
  data: StreetWorldData,
  roads: StreetRoad[],
  elevation: ElevationField,
  revealUniforms: RevealUniforms,
): { group: THREE.Group; disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] } {
  const group = new THREE.Group();
  group.name = 'DistanceSignboards';
  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];

  const majorRoads = roads.filter((r) => !r.isBridge && (r.tier === 'highway' || r.tier === 'secondary') && r.points.length >= 2);
  if (majorRoads.length === 0) return { group, disposables };

  // Build candidate destination coordinates in local chunk meters so each face filters strictly by forward cone
  const destCandidates: DirectionalDest[] = [];
  const seen = new Set<string>();

  for (const p of data.places) {
    const clean = p.name.trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    destCandidates.push({ name: clean, x: p.x, z: p.z });
  }

  for (const t of DISTANCE_TOWNS) {
    if (seen.has(t.name.toLowerCase())) continue;
    const km = haversineKm(data.centerLat, data.centerLon, t.lat, t.lon);
    if (km >= 0.45 && km <= 165) {
      seen.add(t.name.toLowerCase());
      const [lx, lz] = latLonToLocalMeters(t.lat, t.lon, data.centerLat, data.centerLon);
      destCandidates.push({ name: t.name, x: lx, z: lz });
    }
  }

  if (destCandidates.length === 0) return { group, disposables };

  const postMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.72, roughness: 0.3 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.25 });
  applyGtaRevealShader(postMat, revealUniforms);
  applyGtaRevealShader(frameMat, revealUniforms);
  const postGeom = new THREE.CylinderGeometry(0.1, 0.12, 4.4, 8);
  const plateGeom = new THREE.BoxGeometry(5.2, 2.55, 0.18);
  disposables.push(postMat, frameMat, postGeom, plateGeom);

  const boxCache = buildBuildingBoxCache(data.buildings);
  const placedCoords: [number, number][] = [];
  const signSpots: { sx: number; sz: number; yaw: number; dx: number; dz: number }[] = [];

  for (const road of majorRoads) {
    if (signSpots.length >= 3) break;
    const frac = signSpots.length === 0 ? 0.5 : 0.28;
    const idx = Math.max(1, Math.min(road.points.length - 1, Math.floor(road.points.length * frac)));
    const p0 = road.points[idx - 1];
    const p1 = road.points[idx];
    const dx = p1[0] - p0[0];
    const dz = p1[1] - p0[1];
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    const nx = -uz;
    const nz = ux;
    const mx = (p0[0] + p1[0]) * 0.5;
    const mz = (p0[1] + p1[1]) * 0.5;

    let chosenX: number | null = null;
    let chosenZ: number | null = null;
    for (const side of [1, -1]) {
      const candX = mx + nx * (road.width * 0.5 + 3.4) * side;
      const candZ = mz + nz * (road.width * 0.5 + 3.4) * side;
      if (elevation.isCoastal && elevation.sampleRawElevation(candX, candZ) <= 0.18) continue;
      if (pointNearRoad(candX, candZ, roads, 1.2)) continue;
      if (isSpotClearOfBuildings(candX, candZ, 2.3, boxCache)) {
        chosenX = candX;
        chosenZ = candZ;
        break;
      }
    }
    if (chosenX === null || chosenZ === null) continue;
    if (placedCoords.some(([px, pz]) => Math.hypot(px - chosenX!, pz - chosenZ!) < 185)) continue;
    placedCoords.push([chosenX, chosenZ]);
    signSpots.push({ sx: chosenX, sz: chosenZ, yaw: Math.atan2(ux, uz), dx: ux, dz: uz });
  }

  for (const spot of signSpots) {
    const { sx, sz, yaw } = spot;
    const sy = Math.max(0.08, elevation.sampleHeight(sx, sz));

    // +Z face (index 4) normal points (+sin(yaw), +cos(yaw)): seen by drivers heading in (-sin(yaw), -cos(yaw))
    // -Z face (index 5) normal points (-sin(yaw), -cos(yaw)): seen by drivers heading in (+sin(yaw), +cos(yaw))
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);

    const pickUpcoming = (travelX: number, travelZ: number): { name: string; km: number }[] => {
      const list: { name: string; km: number; score: number }[] = [];
      for (const d of destCandidates) {
        const vx = d.x - sx;
        const vz = d.z - sz;
        const distM = Math.hypot(vx, vz);
        if (distM < 220) continue; // skip passed or right-at-sign places
        const align = (vx * travelX + vz * travelZ) / distM;
        if (align > 0.22) {
          list.push({ name: d.name, km: distM / 1000, score: distM / Math.max(0.35, align) });
        }
      }
      list.sort((a, b) => a.km - b.km);
      return list.slice(0, 3).map(({ name, km }) => ({ name, km }));
    };

    const plusRows = pickUpcoming(-sinY, -cosY);
    const minusRows = pickUpcoming(sinY, cosY);
    if (plusRows.length === 0 && minusRows.length === 0) continue;

    const plusTex = renderDirectionalDistanceFace(
      plusRows,
      elevation.isCoastal ? 'Coastal Highway Ahead' : 'Continue Ahead',
    );
    const minusTex = renderDirectionalDistanceFace(
      minusRows,
      elevation.isCoastal ? 'Coastal Highway Ahead' : 'Continue Ahead',
    );

    const plusMat = new THREE.MeshStandardMaterial({ map: plusTex, roughness: 0.38, metalness: 0.1 });
    const minusMat = new THREE.MeshStandardMaterial({ map: minusTex, roughness: 0.38, metalness: 0.1 });
    applyGtaRevealShader(plusMat, revealUniforms);
    applyGtaRevealShader(minusMat, revealUniforms);
    disposables.push(plusTex, minusTex, plusMat, minusMat);

    const boardRoot = new THREE.Group();
    boardRoot.position.set(sx, sy, sz);
    boardRoot.rotation.y = yaw;
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(postGeom, postMat);
      post.position.set(side * 1.9, 2.2, 0);
      post.castShadow = true;
      boardRoot.add(post);
    }
    const plate = new THREE.Mesh(plateGeom, [frameMat, frameMat, frameMat, frameMat, plusMat, minusMat]);
    plate.position.set(0, 3.35, 0);
    plate.castShadow = true;
    boardRoot.add(plate);
    group.add(boardRoot);
  }

  return { group, disposables };
}

function buildCoastalSeawallsAndVessels(
  data: StreetWorldData,
  elevation: ElevationField,
  region: RegionProfile,
  revealUniforms: RevealUniforms,
): { meshes: THREE.Mesh[]; disposables: (THREE.BufferGeometry | THREE.Material)[] } {
  const meshes: THREE.Mesh[] = [];
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  const seawallStoneGeoms: THREE.BufferGeometry[] = [];
  const seawallCapGeoms: THREE.BufferGeometry[] = [];
  const canoeHullGeoms: THREE.BufferGeometry[] = [];
  const canoeCanopyGeoms: THREE.BufferGeometry[] = [];
  const seaBoatHullGeoms: THREE.BufferGeometry[] = [];
  const seaCabinGeoms: THREE.BufferGeometry[] = [];
  const shipHullGeoms: THREE.BufferGeometry[] = [];
  const shipDeckGeoms: THREE.BufferGeometry[] = [];
  const shipFunnelGeoms: THREE.BufferGeometry[] = [];

  const waterPolys = data.polygons.filter((p) => p.kind === 'water' && p.points.length >= 3);
  const inWaterPoly = (x: number, z: number) => waterPolys.some((p) => pointInPoly2D(x, z, p.points));

  const span = Math.min(430, elevation.halfExtent - 35);

  // 1. Stone Seawalls slightly inland along the coast
  if (elevation.isCoastal) {
    const wallCoords: [number, number][] = [];
    for (let x = -span; x <= span && wallCoords.length < 150; x += 9) {
      for (let z = -span; z <= span && wallCoords.length < 150; z += 9) {
        const raw = elevation.sampleRawElevation(x, z);
        if (raw < 0.34 || raw > 1.32) continue;

        // Seaward elevation gradient
        const ex = elevation.sampleRawElevation(x + 8, z) - elevation.sampleRawElevation(x - 8, z);
        const ez = elevation.sampleRawElevation(x, z + 8) - elevation.sampleRawElevation(x, z - 8);
        const gradLen = Math.hypot(ex, ez);
        if (gradLen < 0.22) continue;

        // Verify adjacent water within 14m in descending direction
        const seaProbeX = x - (ex / gradLen) * 12;
        const seaProbeZ = z - (ez / gradLen) * 12;
        if (elevation.sampleRawElevation(seaProbeX, seaProbeZ) > 0.14) continue;

        if (pointNearRoad(x, z, data.roads, 3.6) || inWaterPoly(x, z)) continue;
        if (wallCoords.some(([wx, wz]) => Math.hypot(wx - x, wz - z) < 3.6)) continue;

        wallCoords.push([x, z]);
        const yaw = Math.atan2(ex, ez); // +Z faces inland, tangent runs perpendicular
        const y = Math.max(0.25, elevation.sampleHeight(x, z));

        const block = new THREE.BoxGeometry(3.8, 1.15, 0.95);
        block.rotateY(yaw);
        block.translate(x, y + 0.52, z);
        seawallStoneGeoms.push(block);

        const cap = new THREE.BoxGeometry(3.85, 0.2, 1.08);
        cap.rotateY(yaw);
        cap.translate(x, y + 1.16, z);
        seawallCapGeoms.push(cap);
      }
    }
  }

  // 2. Backwater Canoes & Traditional Houseboats STRICTLY on sizable rivers, wide canals, and large lagoons (never small ponds!)
  const backwaterCoords: [number, number][] = [];
  const addCanoeAt = (x: number, z: number, yaw: number, withCanopy: boolean) => {
    if (backwaterCoords.some(([bx, bz]) => Math.hypot(bx - x, bz - z) < 62)) return;
    if (pointNearRoad(x, z, data.roads, 3.2)) return;
    backwaterCoords.push([x, z]);

    const waterY = Math.max(0.06, elevation.sampleHeight(x, z)) + 0.08;
    const len = withCanopy ? 7.4 : 4.8;
    const wid = withCanopy ? 1.85 : 0.95;

    const hull = new THREE.BoxGeometry(wid, 0.42, len * 0.72);
    hull.rotateY(yaw);
    hull.translate(x, waterY + 0.14, z);
    canoeHullGeoms.push(hull);

    // Tapered bow & stern cones
    for (const end of [-1, 1]) {
      const tip = new THREE.ConeGeometry(wid * 0.5, len * 0.24, 4);
      tip.rotateY(Math.PI / 4);
      tip.rotateX(end > 0 ? Math.PI / 2 : -Math.PI / 2);
      tip.translate(0, 0, end * (len * 0.44));
      tip.rotateY(yaw);
      tip.translate(x, waterY + 0.16, z);
      canoeHullGeoms.push(tip);
    }

    if (withCanopy) {
      const arch = new THREE.CylinderGeometry(wid * 0.52, wid * 0.54, len * 0.5, 8, 1, false, 0, Math.PI);
      arch.rotateZ(Math.PI / 2);
      arch.rotateY(Math.PI / 2);
      arch.rotateY(yaw);
      arch.translate(x, waterY + 0.55, z);
      canoeCanopyGeoms.push(arch);
    }
  };

  // Only major rivers / wide navigable canals (width >= 8.5m and length >= 48m)
  for (const w of data.waterways) {
    if (w.points.length < 2 || w.width < 8.5 || backwaterCoords.length >= 12) continue;
    let totalLen = 0;
    for (let i = 1; i < w.points.length; i++) {
      totalLen += Math.hypot(w.points[i][0] - w.points[i - 1][0], w.points[i][1] - w.points[i - 1][1]);
    }
    if (totalLen < 48) continue;

    for (let i = 1; i < w.points.length && backwaterCoords.length < 12; i++) {
      const [x0, z0] = w.points[i - 1];
      const [x1, z1] = w.points[i];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 18) continue;
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const yaw = Math.atan2(x1 - x0, z1 - z0);
      addCanoeAt(mx, mz, yaw, w.width >= 12 && backwaterCoords.length % 3 === 0);
    }
  }

  // Only large water bodies (area >= 2,200 m², width/span >= 28m, and >= 9m clear open water around spawn point)
  for (const wp of waterPolys) {
    if (backwaterCoords.length >= 16) break;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let area2 = 0;
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < wp.points.length; i++) {
      const [px, pz] = wp.points[i];
      const [qx, qz] = wp.points[(i + 1) % wp.points.length];
      area2 += px * qz - qx * pz;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
      cx += px;
      cz += pz;
    }
    const areaSqM = Math.abs(area2) * 0.5;
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;
    const minSpan = Math.min(spanX, spanZ);
    const maxSpan = Math.max(spanX, spanZ);
    if (areaSqM < 2200 || minSpan < 28 || maxSpan < 44) continue;

    cx /= wp.points.length;
    cz /= wp.points.length;
    if (
      pointInPoly2D(cx, cz, wp.points) &&
      pointInPoly2D(cx + 8, cz, wp.points) &&
      pointInPoly2D(cx - 8, cz, wp.points) &&
      pointInPoly2D(cx, cz + 8, wp.points) &&
      pointInPoly2D(cx, cz - 8, wp.points)
    ) {
      const yaw = (((Math.round(cx) * 37 + Math.round(cz) * 19) % 360) * Math.PI) / 180;
      const allowHouseboat = areaSqM >= 4800 && minSpan >= 40 && backwaterCoords.length % 2 === 0;
      addCanoeAt(cx, cz, yaw, allowHouseboat);
    }
  }

  // 3. Offshore Fishing Boats & Ships at Sea
  if (elevation.isCoastal) {
    const vesselCoords: [number, number][] = [];
    for (let x = -span; x <= span && vesselCoords.length < 14; x += 38) {
      for (let z = -span; z <= span && vesselCoords.length < 14; z += 38) {
        const raw = elevation.sampleRawElevation(x, z);
        if (raw > -0.18) continue;
        // Require surrounding open sea water so vessels never ground on sandbars
        if (
          elevation.sampleRawElevation(x + 14, z) > -0.12 ||
          elevation.sampleRawElevation(x - 14, z) > -0.12 ||
          elevation.sampleRawElevation(x, z + 14) > -0.12 ||
          elevation.sampleRawElevation(x, z - 14) > -0.12
        ) {
          continue;
        }
        if (vesselCoords.some(([vx, vz]) => Math.hypot(vx - x, vz - z) < 92)) continue;
        vesselCoords.push([x, z]);

        const seaY = Math.max(-0.2, elevation.sampleHeight(x, z)) + 0.08;
        const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
        const yaw = hash * Math.PI * 2;
        const isShip = raw < -0.58 || vesselCoords.length % 3 === 0;

        if (isShip) {
          // Coastal Cargo / Passenger Ship
          const hull = new THREE.BoxGeometry(5.6, 2.3, 22);
          hull.rotateY(yaw);
          hull.translate(x, seaY + 0.9, z);
          shipHullGeoms.push(hull);

          const bow = new THREE.ConeGeometry(2.8, 5.2, 4);
          bow.rotateY(Math.PI / 4);
          bow.rotateX(Math.PI / 2);
          bow.translate(0, 0, 13.2);
          bow.rotateY(yaw);
          bow.translate(x, seaY + 0.9, z);
          shipHullGeoms.push(bow);

          const bridge = new THREE.BoxGeometry(4.4, 2.6, 5.2);
          bridge.translate(0, 2.9, -5.6);
          bridge.rotateY(yaw);
          bridge.translate(x, seaY, z);
          shipDeckGeoms.push(bridge);

          const funnel = new THREE.CylinderGeometry(0.62, 0.72, 2.2, 8);
          funnel.translate(0, 4.9, -6.2);
          funnel.rotateY(yaw);
          funnel.translate(x, seaY, z);
          shipFunnelGeoms.push(funnel);
        } else {
          // Fishing Boat / Trawler
          const hull = new THREE.BoxGeometry(2.4, 1.0, 7.6);
          hull.rotateY(yaw);
          hull.translate(x, seaY + 0.38, z);
          seaBoatHullGeoms.push(hull);

          const bow = new THREE.ConeGeometry(1.2, 2.1, 4);
          bow.rotateY(Math.PI / 4);
          bow.rotateX(Math.PI / 2);
          bow.translate(0, 0, 4.7);
          bow.rotateY(yaw);
          bow.translate(x, seaY + 0.42, z);
          seaBoatHullGeoms.push(bow);

          const cabin = new THREE.BoxGeometry(1.75, 1.35, 2.2);
          cabin.translate(0, 1.35, -1.1);
          cabin.rotateY(yaw);
          cabin.translate(x, seaY, z);
          seaCabinGeoms.push(cabin);
        }
      }
    }
  }

  const pushBatch = (geoms: THREE.BufferGeometry[], color: number, roughness: number, name: string) => {
    const merged = mergeSimpleGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    if (!merged) return;
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: 0.08,
    });
    applyGtaRevealShader(mat, revealUniforms);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    meshes.push(mesh);
    disposables.push(merged, mat);
  };

  pushBatch(seawallStoneGeoms, region.climate === 'tropical-kerala' ? 0x57534e : 0x64748b, 0.92, 'StoneSeawalls');
  pushBatch(seawallCapGeoms, 0x94a3b8, 0.85, 'StoneSeawallCaps');
  pushBatch(canoeHullGeoms, 0x5c3a21, 0.84, 'BackwaterCanoes');
  pushBatch(canoeCanopyGeoms, 0xc49a6c, 0.9, 'BackwaterHouseboatCanopies');
  pushBatch(seaBoatHullGeoms, 0x1d4ed8, 0.6, 'SeaFishingBoats');
  pushBatch(seaCabinGeoms, 0xf8fafc, 0.55, 'SeaFishingCabins');
  pushBatch(shipHullGeoms, 0x1e293b, 0.65, 'SeaShips');
  pushBatch(shipDeckGeoms, 0xf8fafc, 0.52, 'SeaShipDecks');
  pushBatch(shipFunnelGeoms, 0xd97706, 0.55, 'SeaShipFunnels');

  return { meshes, disposables };
}

function offsetPolylineLateral(points: [number, number][], offsetMeters: number): [number, number][] {
  if (points.length < 2) return points;
  const out: [number, number][] = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    out.push([points[i][0] + nx * offsetMeters, points[i][1] + nz * offsetMeters]);
  }
  return out;
}

interface PolylineSampler {
  pts: [number, number][];
  cumDist: number[];
  totalLen: number;
  isBridge: boolean;
}

function samplePolylineDist(
  sampler: PolylineSampler,
  dist: number,
  elevation: ElevationField,
): { x: number; y: number; z: number; yaw: number } {
  const d = Math.max(0, Math.min(sampler.totalLen, dist));
  const { pts, cumDist, isBridge } = sampler;
  for (let i = 1; i < pts.length; i++) {
    if (cumDist[i] >= d || i === pts.length - 1) {
      const segLen = Math.max(0.001, cumDist[i] - cumDist[i - 1]);
      const t = Math.max(0, Math.min(1, (d - cumDist[i - 1]) / segLen));
      const x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
      const z = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
      const yaw = Math.atan2(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const bridgeLift = isBridge ? 1.3 + Math.sin((d / Math.max(1, sampler.totalLen)) * Math.PI) * 2.1 : 0;
      const y = Math.max(0.05, elevation.sampleHeight(x, z)) + 0.24 + bridgeLift;
      return { x, y, z, yaw };
    }
  }
  const x = pts[0][0];
  const z = pts[0][1];
  return { x, y: Math.max(0.05, elevation.sampleHeight(x, z)) + 0.24, z, yaw: 0 };
}

function buildRailwaysAndTrains(
  railways: StreetRailway[],
  elevation: ElevationField,
  revealUniforms: RevealUniforms,
): {
  group: THREE.Group;
  disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[];
  updateTrains: (delta: number, elapsed: number) => void;
} {
  const group = new THREE.Group();
  group.name = 'MapRailwaysAndTrains';
  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const trainTrackStates: {
    sampler: PolylineSampler;
    train: ReturnType<typeof createAnimatedTrainGroup>;
    phaseOffset: number;
    speed: number;
  }[] = [];

  if (!railways || railways.length === 0) {
    return { group, disposables, updateTrains: () => {} };
  }

  const ballastGeoms: THREE.BufferGeometry[] = [];
  const railGeoms: THREE.BufferGeometry[] = [];
  const sleeperTransforms: { x: number; y: number; z: number; yaw: number }[] = [];

  for (const rw of railways.slice(0, 48)) {
    if (rw.points.length < 2) continue;
    const pts = resamplePolyline(rw.points, 10);
    const ballast = buildRibbonGeometry(pts, 3.6, elevation, 0.06, rw.isBridge, true);
    if (ballast) ballastGeoms.push(ballast);

    const leftPts = offsetPolylineLateral(pts, -0.72);
    const rightPts = offsetPolylineLateral(pts, 0.72);
    const leftRail = buildRibbonGeometry(leftPts, 0.14, elevation, 0.22, rw.isBridge, false);
    const rightRail = buildRibbonGeometry(rightPts, 0.14, elevation, 0.22, rw.isBridge, false);
    if (leftRail) railGeoms.push(leftRail);
    if (rightRail) railGeoms.push(rightRail);

    const cumDist: number[] = [0];
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      cumDist.push(totalLen);
    }

    const sampler: PolylineSampler = { pts, cumDist, totalLen, isBridge: rw.isBridge };
    if (sleeperTransforms.length < 3600) {
      for (let d = 0.6; d < totalLen && sleeperTransforms.length < 3600; d += 1.05) {
        const s = samplePolylineDist(sampler, d, elevation);
        sleeperTransforms.push(s);
      }
    }

    // Spawn an animated passenger/express train on sizable railway corridors
    if (totalLen >= 58 && trainTrackStates.length < 4) {
      const train = createAnimatedTrainGroup();
      for (const matOrGeom of train.disposables) {
        if (matOrGeom instanceof THREE.Material) applyGtaRevealShader(matOrGeom, revealUniforms);
        disposables.push(matOrGeom);
      }
      for (const car of train.cars) group.add(car.mesh);
      trainTrackStates.push({
        sampler,
        train,
        phaseOffset: trainTrackStates.length * 47,
        speed: 13.5 + (trainTrackStates.length % 2) * 3.5,
      });
    }
  }

  const ballastMerged = mergeSimpleGeometries(ballastGeoms);
  ballastGeoms.forEach((g) => g.dispose());
  if (ballastMerged) {
    const ballastMat = new THREE.MeshStandardMaterial({ color: 0x57534e, roughness: 0.94, metalness: 0.04 });
    applyGtaRevealShader(ballastMat, revealUniforms);
    const ballastMesh = new THREE.Mesh(ballastMerged, ballastMat);
    ballastMesh.receiveShadow = true;
    group.add(ballastMesh);
    disposables.push(ballastMerged, ballastMat);
  }

  const railMerged = mergeSimpleGeometries(railGeoms);
  railGeoms.forEach((g) => g.dispose());
  if (railMerged) {
    const railMat = new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.35, metalness: 0.8 });
    applyGtaRevealShader(railMat, revealUniforms);
    const railMesh = new THREE.Mesh(railMerged, railMat);
    group.add(railMesh);
    disposables.push(railMerged, railMat);
  }

  if (sleeperTransforms.length > 0) {
    const sleeperGeom = new THREE.BoxGeometry(2.15, 0.14, 0.24);
    const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.9, metalness: 0.05 });
    applyGtaRevealShader(sleeperMat, revealUniforms);
    const sleeperInst = new THREE.InstancedMesh(sleeperGeom, sleeperMat, sleeperTransforms.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < sleeperTransforms.length; i++) {
      const t = sleeperTransforms[i];
      dummy.position.set(t.x, t.y - 0.12, t.z);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.updateMatrix();
      sleeperInst.setMatrixAt(i, dummy.matrix);
    }
    sleeperInst.instanceMatrix.needsUpdate = true;
    sleeperInst.computeBoundingSphere();
    group.add(sleeperInst);
    disposables.push(sleeperGeom, sleeperMat);
  }

  const updateTrains = (_delta: number, elapsed: number) => {
    for (const st of trainTrackStates) {
      const loopSpan = st.sampler.totalLen + 48;
      const headDist = ((elapsed * st.speed + st.phaseOffset) % loopSpan) - 10;
      for (const car of st.train.cars) {
        const d = headDist + car.offsetAlongTrack;
        if (d < 0 || d > st.sampler.totalLen) {
          car.mesh.visible = false;
          continue;
        }
        car.mesh.visible = true;
        const sample = samplePolylineDist(st.sampler, d, elevation);
        car.mesh.position.set(sample.x, sample.y, sample.z);
        car.mesh.rotation.y = sample.yaw;
      }
    }
  };

  updateTrains(0, 0);
  return { group, disposables, updateTrains };
}

function buildWindmills(
  windmills: StreetWindmill[],
  elevation: ElevationField,
  revealUniforms: RevealUniforms,
): {
  group: THREE.Group;
  disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[];
  updateWindmills: (delta: number) => void;
} {
  const group = new THREE.Group();
  group.name = 'MapWindmills';
  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const rigs: { rotorGroup: THREE.Group; speed: number }[] = [];

  if (!windmills || windmills.length === 0) {
    return { group, disposables, updateWindmills: () => {} };
  }

  const revealedMats = new Set<THREE.Material>();
  let sharedSpriteMat: THREE.SpriteMaterial | null = null;

  for (let i = 0; i < Math.min(32, windmills.length); i++) {
    const wm = windmills[i];
    const gy = Math.max(0.08, elevation.sampleHeight(wm.x, wm.z));
    const rig = createWindmillRig(wm.height);
    rig.group.position.set(wm.x, gy, wm.z);
    rig.group.rotation.y = ((i * 53) % 360) * (Math.PI / 180);

    for (const d of rig.disposables) {
      if (d instanceof THREE.Material && !revealedMats.has(d)) {
        revealedMats.add(d);
        applyGtaRevealShader(d, revealUniforms);
      }
      disposables.push(d);
    }

    group.add(rig.group);
    rigs.push({ rotorGroup: rig.rotorGroup, speed: 1.45 + (i % 4) * 0.22 });
  }

  const updateWindmills = (delta: number) => {
    for (const r of rigs) {
      r.rotorGroup.rotation.z -= delta * r.speed;
    }
  };

  return { group, disposables, updateWindmills };
}

export function buildStreetWorld(
  data: StreetWorldData,
  elevation: ElevationField,
  region: RegionProfile,
  options: StreetBuildOptions,
): StreetWorldHandle {
  const group = new THREE.Group();
  group.name = 'StreetLevelWorld';

  const initialQuality = options.quality ?? 'medium';
  const initialDist = getQualityShaderDistances(initialQuality);
  const revealUniforms: RevealUniforms = {
    uChunkReveal: { value: 1 },
    uSwapMode: { value: 0 },
    uDrawFadeNear: { value: initialDist.near },
    uDrawFadeFar: { value: initialDist.far },
  };

  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture | { dispose: () => void })[] = [];

  const cleanRoads = deduplicateOverlappingRoads(
    clipNonBridgeRoadsOutOfWater(data.roads, data.polygons, data.waterways, elevation),
  );

  // 1. Displaced Terrain Mesh carved cleanly beneath roads so dirt/sand/grass never clips onto asphalt
  const size = elevation.halfExtent * 2;
  const segs = elevation.gridSize - 1;
  const terrainGeom = new THREE.PlaneGeometry(size, size, segs, segs);
  terrainGeom.rotateX(-Math.PI / 2);

  const nonBridgeRoads = cleanRoads.filter((r) => !r.isBridge && r.points.length >= 2);
  const posAttr = terrainGeom.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const curvDrop = (x * x + z * z) / (2 * 6371000);
    let terrainY = elevation.sampleHeight(x, z);

    // Depress terrain triangles underneath & flanking every road corridor
    if (nonBridgeRoads.length > 0) {
      let bestFactor = 0;
      let targetRoadY = terrainY;
      for (let ri = 0; ri < nonBridgeRoads.length; ri++) {
        const road = nonBridgeRoads[ri];
        const innerPad = road.width * 0.5 + 1.8;
        const outerPad = innerPad + 8.5;
        for (let si = 1; si < road.points.length; si++) {
          const [x0, z0] = road.points[si - 1];
          const [x1, z1] = road.points[si];
          if (
            x < Math.min(x0, x1) - outerPad ||
            x > Math.max(x0, x1) + outerPad ||
            z < Math.min(z0, z1) - outerPad ||
            z > Math.max(z0, z1) + outerPad
          ) {
            continue;
          }
          const dx = x1 - x0;
          const dz = z1 - z0;
          const lenSq = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
          const px = x0 + t * dx;
          const pz = z0 + t * dz;
          const dist = Math.hypot(x - px, z - pz);
          if (dist < outerPad) {
            const factor = dist <= innerPad ? 1 : 1 - (dist - innerPad) / 8.5;
            if (factor > bestFactor) {
              bestFactor = factor;
              targetRoadY = Math.max(0, elevation.sampleHeight(px, pz)) - 0.34;
            }
          }
        }
      }
      if (bestFactor > 0) {
        const carved = THREE.MathUtils.lerp(terrainY, Math.min(terrainY, targetRoadY), bestFactor);
        terrainY = carved;
      }
    }

    posAttr.setY(i, terrainY - curvDrop);
  }
  posAttr.needsUpdate = true;
  terrainGeom.computeVertexNormals();

  const underlay = createStreetTileUnderlay(
    data.centerLat,
    data.centerLon,
    elevation.halfExtent,
    options.layer,
    region,
    options.tileLookup,
    options.forceOffline,
    options.onTextureUpdate,
    options.onDetailTilesReady,
  );
  underlay.overlayVectors(data.polygons, data.waterways, elevation);

  const terrainMat = new THREE.MeshStandardMaterial({
    map: underlay.texture,
    roughness: 0.94,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });

  const terrainMesh = new THREE.Mesh(terrainGeom, terrainMat);
  terrainMesh.name = 'StreetTerrainMesh';
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);
  disposables.push(terrainGeom, terrainMat, underlay);

  // Curved Globe Horizon Skirt (extends zoomed Earth continuously into atmospheric fog with coarse map tiles)
  const skirtOuterR = 5200;
  const skirtInnerR = elevation.halfExtent * 0.992;
  const skirtGeom = new THREE.RingGeometry(skirtInnerR, skirtOuterR, 48, 12);
  skirtGeom.rotateX(-Math.PI / 2);
  const skirtPos = skirtGeom.getAttribute('position') as THREE.BufferAttribute;
  const skirtUv = skirtGeom.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < skirtPos.count; i++) {
    const x = skirtPos.getX(i);
    const z = skirtPos.getZ(i);
    const r = Math.hypot(x, z);
    const clampX = Math.max(-elevation.halfExtent, Math.min(elevation.halfExtent, x));
    const clampZ = Math.max(-elevation.halfExtent, Math.min(elevation.halfExtent, z));
    const edgeH = elevation.sampleHeight(clampX, clampZ);
    const outerFrac = Math.max(0, (r - skirtInnerR) / (skirtOuterR - skirtInnerR));
    const curvDrop = (x * x + z * z) / (2 * 6371000) + outerFrac * outerFrac * 16;
    const baseY = THREE.MathUtils.lerp(edgeH - 0.12, 0.25, Math.min(1, outerFrac * 1.4));
    skirtPos.setY(i, baseY - curvDrop);
    skirtUv.setXY(
      i,
      x / (skirtOuterR * 2) + 0.5,
      1.0 - (z / (skirtOuterR * 2) + 0.5),
    );
  }
  skirtPos.needsUpdate = true;
  skirtUv.needsUpdate = true;
  skirtGeom.computeVertexNormals();

  const skirtCanvas = document.createElement('canvas');
  skirtCanvas.width = 512;
  skirtCanvas.height = 512;
  const skirtCtx = skirtCanvas.getContext('2d');
  if (skirtCtx) {
    skirtCtx.fillStyle = elevation.isCoastal ? region.waterColor : region.grassColor;
    skirtCtx.fillRect(0, 0, 512, 512);
    const coarseZ = 13;
    const coarseTiles = computeCoveringTiles(data.centerLat, data.centerLon, skirtOuterR, coarseZ);
    const drawnCoarse = new Set<string>();
    for (const ct of coarseTiles) {
      const exactImg = getLoadedStreetTileImage(options.layer, coarseZ, ct.x, ct.y, options.tileLookup);
      const anc = !exactImg ? (options.tileLookup?.getBestAncestorTile(coarseZ - 1, ct.x >> 1, ct.y >> 1) ?? null) : null;
      const drawZ = exactImg ? coarseZ : anc ? anc.z : coarseZ;
      const drawX = exactImg ? ct.x : anc ? anc.x : ct.x;
      const drawY = exactImg ? ct.y : anc ? anc.y : ct.y;
      const drawImg = exactImg || anc?.image || null;
      if (!drawImg) {
        const fbTile = latLonToTile(data.centerLat, data.centerLon, 12);
        const fbAnc = options.tileLookup?.getBestAncestorTile(12, fbTile.x, fbTile.y);
        if (fbAnc) {
          const k = `${fbAnc.z}/${fbAnc.x}/${fbAnc.y}`;
          if (!drawnCoarse.has(k)) {
            drawnCoarse.add(k);
            const b = tileBoundsLocalMeters(fbAnc.z, fbAnc.x, fbAnc.y, data.centerLat, data.centerLon);
            const px = ((b.x0 + skirtOuterR) / (skirtOuterR * 2)) * 512;
            const py = ((b.z0 + skirtOuterR) / (skirtOuterR * 2)) * 512;
            const pw = ((b.x1 - b.x0) / (skirtOuterR * 2)) * 512;
            const ph = ((b.z1 - b.z0) / (skirtOuterR * 2)) * 512;
            skirtCtx.drawImage(fbAnc.image, px - 1, py - 1, pw + 2, ph + 2);
          }
        }
        continue;
      }
      const key = `${drawZ}/${drawX}/${drawY}`;
      if (drawnCoarse.has(key)) continue;
      drawnCoarse.add(key);
      const b = tileBoundsLocalMeters(drawZ, drawX, drawY, data.centerLat, data.centerLon);
      const px = ((b.x0 + skirtOuterR) / (skirtOuterR * 2)) * 512;
      const py = ((b.z0 + skirtOuterR) / (skirtOuterR * 2)) * 512;
      const pw = ((b.x1 - b.x0) / (skirtOuterR * 2)) * 512;
      const ph = ((b.z1 - b.z0) / (skirtOuterR * 2)) * 512;
      skirtCtx.drawImage(drawImg, px - 1, py - 1, pw + 2, ph + 2);
    }
  }
  const skirtTex = new THREE.CanvasTexture(skirtCanvas);
  skirtTex.colorSpace = THREE.SRGBColorSpace;
  const skirtMat = new THREE.MeshStandardMaterial({
    map: skirtTex,
    roughness: 0.96,
    metalness: 0.0,
  });
  const skirtMesh = new THREE.Mesh(skirtGeom, skirtMat);
  skirtMesh.name = 'CurvedGlobeHorizonSkirt';
  skirtMesh.receiveShadow = true;
  group.add(skirtMesh);
  disposables.push(skirtGeom, skirtMat, skirtTex);

  // 2. Specular Water Bodies (rivers, canals, lakes, sea)
  const waterParts = buildWaterPolygonsGeometry(data, elevation);
  const waterMerged = mergeSimpleGeometries(waterParts);
  waterParts.forEach((g) => g.dispose());
  if (waterMerged) {
    const waterMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(region.waterColor),
      roughness: 0.14,
      metalness: 0.22,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const waterMesh = new THREE.Mesh(waterMerged, waterMat);
    waterMesh.name = 'StreetWaterMesh';
    waterMesh.receiveShadow = true;
    group.add(waterMesh);
    disposables.push(waterMerged, waterMat);
  }

  // 3. 3D Roads, Sidewalks, Lane Markings, Crossings, Traffic Lights & Bridges
  const highwayGeoms: THREE.BufferGeometry[] = [];
  const laneDashGeoms: THREE.BufferGeometry[] = [];
  const secondaryGeoms: THREE.BufferGeometry[] = [];
  const localGeoms: THREE.BufferGeometry[] = [];
  const footpathGeoms: THREE.BufferGeometry[] = [];
  const bridgeStructGeoms: THREE.BufferGeometry[] = [];

  for (const road of cleanRoads) {
    const yOff =
      road.tier === 'highway'
        ? 0.31
        : road.tier === 'secondary'
          ? 0.26
          : road.tier === 'local'
            ? 0.21
            : 0.16;
    // Rounded semicircular termini + horizontal deck + shoulder skirts for every road
    const ribbon = buildRibbonGeometry(road.points, road.width, elevation, yOff, road.isBridge, true, undefined, true);
    if (!ribbon) continue;

    if (road.tier === 'highway') {
      highwayGeoms.push(ribbon);
      laneDashGeoms.push(...buildHighwayCenterDashes(road.points, elevation, road.isBridge, yOff + 0.025));
    } else if (road.tier === 'secondary') {
      secondaryGeoms.push(ribbon);
      laneDashGeoms.push(...buildHighwayCenterDashes(road.points, elevation, road.isBridge, yOff + 0.025));
    } else if (road.tier === 'local') {
      localGeoms.push(ribbon);
    } else {
      footpathGeoms.push(ribbon);
    }

    if (road.isBridge) {
      bridgeStructGeoms.push(...buildBridgeStructure(road, elevation));
    }
  }

  const addRoadBatch = (
    geoms: THREE.BufferGeometry[],
    color: number,
    roughness: number,
    name: string,
    polyOffset: number,
  ) => {
    const merged = mergeSimpleGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    if (!merged) return;
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: polyOffset,
      polygonOffsetUnits: polyOffset,
    });
    applyGtaRevealShader(mat, revealUniforms);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = name === 'BridgeStructures';
    group.add(mesh);
    disposables.push(merged, mat);
  };

  addRoadBatch(footpathGeoms, 0x8d7658, 0.92, 'Footpaths', -1);
  addRoadBatch(localGeoms, 0x454e5e, 0.88, 'LocalStreets', -3);
  addRoadBatch(secondaryGeoms, 0x2f3744, 0.86, 'SecondaryRoads', -4);
  addRoadBatch(highwayGeoms, 0x1e242d, 0.84, 'HighwayRoads', -5);
  addRoadBatch(laneDashGeoms, 0xf8fafc, 0.6, 'HighwayLaneMarkings', -7);
  addRoadBatch(bridgeStructGeoms, 0xcbd5e1, 0.8, 'BridgeStructures', -2);

  const roadDetails = buildRoadDetailsAndSignals(data, cleanRoads, elevation, revealUniforms);
  for (const m of roadDetails.meshes) group.add(m);
  disposables.push(...roadDetails.disposables);

  // 3b. Railways & Animated Trains
  const railLayer = buildRailwaysAndTrains(data.railways || [], elevation, revealUniforms);
  group.add(railLayer.group);
  disposables.push(...railLayer.disposables);

  // 3c. Windmills & Map-Identified Infrastructure Props / Walls / Borders
  const windmillLayer = buildWindmills(data.windmills || [], elevation, revealUniforms);
  group.add(windmillLayer.group);
  disposables.push(...windmillLayer.disposables);

  const borderParts = buildBordersAndWallsGeometry(data.borders || [], elevation);
  const addBorderBatch = (geoms: THREE.BufferGeometry[], color: number, roughness: number, name: string) => {
    const merged = mergeSimpleGeometries(geoms);
    geoms.forEach((g) => g.dispose());
    if (!merged) return;
    const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.08 });
    applyGtaRevealShader(mat, revealUniforms);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(merged, mat);
  };
  addBorderBatch(borderParts.wallGeoms, 0xcbd5e1, 0.86, 'MapBoundaryWalls');
  addBorderBatch(borderParts.fencePostGeoms, 0x78716c, 0.72, 'MapFences');
  addBorderBatch(borderParts.hedgeGeoms, 0x15803d, 0.9, 'MapHedges');
  addBorderBatch(borderParts.pillarGeoms, 0xeab308, 0.65, 'MapAdminBorderPillars');

  const propLayer = buildMapPropsMeshes(data.props || [], elevation, (m) => applyGtaRevealShader(m, revealUniforms));
  for (const m of propLayer.meshes) group.add(m);
  disposables.push(...propLayer.disposables);

  // 4. Airports / Runways / Aprons
  const aerowayLayer = buildAerowaysBatched(data.aeroways, elevation, revealUniforms);
  for (const m of aerowayLayer.meshes) group.add(m);
  disposables.push(...aerowayLayer.disposables);

  // 5. Tagged 3D Buildings with Doors, Windows, Compound Walls & Gates (Shop & Roadside Office Wall Exclusions)
  const builtBuildings = buildBuildingsBatched(data.buildings, data.roads, elevation, region, revealUniforms);
  for (const m of builtBuildings.meshes) {
    group.add(m);
    disposables.push(m.geometry, m.material as THREE.Material);
  }
  disposables.push(...builtBuildings.textures);

  // 6. Mounted 3D Building Name & Symbol Boards (grounded/facade-mounted, zero floating sky sprites)
  const buildingBoards = createBuildingNameBoards(
    data.buildings,
    data.roads,
    elevation,
    builtBuildings.mosqueGates,
    builtBuildings.gateSignAnchors,
    revealUniforms,
  );
  group.add(buildingBoards.group);
  disposables.push(...buildingBoards.disposables);

  // 7. Grounded Double-Sided Main Place Signboards (native script as-is, plus immediate start board) & Distance Boards
  const placeSigns = createPlaceWelcomeSignboards(
    data.places,
    data.roads,
    data.buildings,
    elevation,
    region,
    revealUniforms,
    options.startPlaceLabel,
  );
  group.add(placeSigns.group);
  disposables.push(...placeSigns.disposables);

  const distSigns = createDistanceSignboards(data, data.roads, elevation, revealUniforms);
  group.add(distSigns.group);
  disposables.push(...distSigns.disposables);

  // 8. Coastal Stone Seawalls, Backwater Canoes/Houseboats & Offshore Boats/Ships
  const coastalLayer = buildCoastalSeawallsAndVessels(data, elevation, region, revealUniforms);
  for (const m of coastalLayer.meshes) group.add(m);
  disposables.push(...coastalLayer.disposables);

  // 9. Procedural Trees, Bushes & Grass Clumps (InstancedMesh, zero living creatures)
  const trees = createTreesInstanced(data, elevation, region, revealUniforms);
  const treeBaseCounts = trees.meshes.map((inst) => inst.count);
  for (let i = 0; i < trees.meshes.length; i++) {
    trees.meshes[i].count = Math.max(0, Math.round(treeBaseCounts[i] * initialDist.foliageScale));
    group.add(trees.meshes[i]);
  }
  disposables.push(...trees.disposables);

  // No floating sky map pins / beacon orbs (per user preference, grounded signboards carry all place labels)

  let worldAge = 0;
  let regionalDone = false;

  return {
    group,
    signalStops: roadDetails.signalStops,
    setRevealProgress: (progress: number, isSwap: boolean) => {
      revealUniforms.uChunkReveal.value = Math.max(0, Math.min(1, progress));
      revealUniforms.uSwapMode.value = isSwap ? 1 : 0;
    },
    setQualitySettings: (quality: GraphicsQuality) => {
      const cfg = getQualityShaderDistances(quality);
      revealUniforms.uDrawFadeNear.value = cfg.near;
      revealUniforms.uDrawFadeFar.value = cfg.far;
      for (let i = 0; i < trees.meshes.length; i++) {
        trees.meshes[i].count = Math.max(0, Math.round(treeBaseCounts[i] * cfg.foliageScale));
      }
    },
    updateAnimations: (delta: number, elapsed: number) => {
      worldAge += delta;
      if (!regionalDone) {
        const rawStage = Math.max(0, Math.min(1, (worldAge - 0.05) / 0.42));
        const smoothStage = rawStage * rawStage * (3 - 2 * rawStage);
        trees.updateRegionalStage(smoothStage);
        if (rawStage >= 1) regionalDone = true;
      }
      roadDetails.updateSignals(elapsed);
      railLayer.updateTrains(delta, elapsed);
      windmillLayer.updateWindmills(delta);
    },
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
