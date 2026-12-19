import * as THREE from 'three';
import { OsmLayerConfig, resolveTileUrl } from '../globe/osmLayers';
import { latDegToMercatorY, mercatorYToLatRad } from '../globe/projection';
import { ElevationField, latLonToLocalMeters, localMetersToLatLon } from './elevationProvider';
import { LandSurfaceKind, StreetPolygon, StreetWaterway } from './osmStreetData';
import { RegionProfile } from './regionProfile';

import {
  fetchAndCacheTileBlob,
  readCachedTileBlob,
  registerCacheResetListener,
  writeCachedTileBlob,
} from './offlineCache';
import {
  completeNetworkTask,
  failNetworkTask,
  readResponseBlobTracked,
  startNetworkTask,
} from './activityTracker';

export interface TileImageLookup {
  getCachedTileImage: (z: number, x: number, y: number) => HTMLImageElement | null;
  getBestAncestorTile: (
    z: number,
    x: number,
    y: number,
  ) => { z: number; x: number; y: number; image: HTMLImageElement } | null;
}

export interface StreetUnderlayHandle {
  texture: THREE.CanvasTexture;
  overlayVectors: (
    polygons: StreetPolygon[],
    waterways: StreetWaterway[],
    elevation: ElevationField,
  ) => void;
  dispose: () => void;
}

const MAX_STREET_TILE_CACHE = 240;
const streetTileImageCache = new Map<string, HTMLImageElement>();
const inFlightTileLoads = new Map<string, Promise<HTMLImageElement | null>>();
const revalidatedStreetKeys = new Set<string>();

registerCacheResetListener(() => {
  streetTileImageCache.clear();
  revalidatedStreetKeys.clear();
});

export function getLoadedStreetTileImage(
  layer: OsmLayerConfig,
  z: number,
  x: number,
  y: number,
  globeLookup?: TileImageLookup | null,
): HTMLImageElement | null {
  const key = `${layer.id}/${z}/${x}/${y}`;
  const cached = streetTileImageCache.get(key);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    // Refresh LRU order
    streetTileImageCache.delete(key);
    streetTileImageCache.set(key, cached);
    return cached;
  }
  const globeImg = globeLookup?.getCachedTileImage(z, x, y) ?? null;
  if (globeImg) {
    cacheTileImage(key, globeImg);
    return globeImg;
  }
  return null;
}

function cacheTileImage(key: string, img: HTMLImageElement): void {
  streetTileImageCache.set(key, img);
  if (streetTileImageCache.size > MAX_STREET_TILE_CACHE) {
    const oldest = streetTileImageCache.keys().next().value;
    if (oldest) streetTileImageCache.delete(oldest);
  }
}

function imageFromBlob(blob: Blob): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      resolve(img.naturalWidth > 0 ? img : null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(null);
    };
    img.src = objUrl;
  });
}

export function loadStreetTileImage(
  layer: OsmLayerConfig,
  z: number,
  x: number,
  y: number,
  forceOffline = false,
  onBackgroundRefresh?: () => void,
  placeLabel?: string,
): Promise<HTMLImageElement | null> {
  const key = `${layer.id}/${z}/${x}/${y}`;
  const existing = streetTileImageCache.get(key);
  if (existing && existing.complete && existing.naturalWidth > 0) {
    return Promise.resolve(existing);
  }

  const inflight = inFlightTileLoads.get(key);
  if (inflight) return inflight;

  const promise = (async (): Promise<HTMLImageElement | null> => {
    const url = resolveTileUrl(layer, z, x, y);

    // 1. Check persistent IndexedDB / Cache API first -> display cached 2D tile immediately!
    const cachedBlob = await readCachedTileBlob(key);
    if (cachedBlob) {
      const img = await imageFromBlob(cachedBlob);
      if (img) {
        cacheTileImage(key, img);
        inFlightTileLoads.delete(key);

        // Silently check for newer online tile in background without blocking or clearing current display
        if (!forceOffline && navigator.onLine && !revalidatedStreetKeys.has(key)) {
          revalidatedStreetKeys.add(key);
          void (async () => {
            const ctrl = new AbortController();
            const timer = window.setTimeout(() => ctrl.abort(), 5000);
            try {
              const res = await fetch(url, { mode: 'cors', signal: ctrl.signal });
              clearTimeout(timer);
              if (!res.ok) return;
              const freshBlob = await res.blob();
              if (freshBlob.size > 64 && freshBlob.size !== cachedBlob.size) {
                await writeCachedTileBlob(key, freshBlob);
                const freshImg = await imageFromBlob(freshBlob);
                if (freshImg) {
                  cacheTileImage(key, freshImg);
                  onBackgroundRefresh?.();
                }
              }
            } catch {
              clearTimeout(timer);
            }
          })();
        }
        return img;
      }
    }

    if (forceOffline || !navigator.onLine) {
      inFlightTileLoads.delete(key);
      return null;
    }

    const label = placeLabel ? `${placeLabel} · Z${z}` : `${layer.shortName} · Z${z} (${x},${y})`;
    const taskId = startNetworkTask(url, 'tiles', label);

    // 2. Fetch and persist blob to browser storage with tracked byte progress
    try {
      const ctrl = new AbortController();
      const fetchTimer = window.setTimeout(() => ctrl.abort(), 6500);
      const res = await fetch(url, { mode: 'cors', signal: ctrl.signal });
      window.clearTimeout(fetchTimer);
      if (res.ok) {
        const fetchedBlob = await readResponseBlobTracked(res, taskId, label);
        if (fetchedBlob.size > 64) {
          void writeCachedTileBlob(key, fetchedBlob);
          revalidatedStreetKeys.add(key);
          const img = await imageFromBlob(fetchedBlob);
          if (img) {
            cacheTileImage(key, img);
            inFlightTileLoads.delete(key);
            return img;
          }
        }
      }
    } catch {
      // Fallback to direct image / fetchAndCacheTileBlob below
    }

    const fetchedBlob = await fetchAndCacheTileBlob(url, key, 5200);
    if (fetchedBlob) {
      completeNetworkTask(taskId, fetchedBlob.size, label);
      revalidatedStreetKeys.add(key);
      const img = await imageFromBlob(fetchedBlob);
      if (img) {
        cacheTileImage(key, img);
        inFlightTileLoads.delete(key);
        return img;
      }
    }

    // 3. Direct image load fallback for tile servers without fetch CORS headers
    return new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';

      const timer = window.setTimeout(() => {
        failNetworkTask(taskId, 'Tile load timed out');
        inFlightTileLoads.delete(key);
        resolve(null);
      }, 6000);

      img.onload = () => {
        clearTimeout(timer);
        inFlightTileLoads.delete(key);
        if (img.naturalWidth > 0) {
          completeNetworkTask(taskId, 0, label);
          cacheTileImage(key, img);
          resolve(img);
        } else {
          failNetworkTask(taskId, 'Empty tile image');
          resolve(null);
        }
      };

      img.onerror = () => {
        clearTimeout(timer);
        failNetworkTask(taskId, 'Tile network error');
        inFlightTileLoads.delete(key);
        resolve(null);
      };

      img.src = url;
    });
  })();

  inFlightTileLoads.set(key, promise);
  return promise;
}

const loadTileImage = loadStreetTileImage;

export function tileBoundsLocalMeters(
  z: number,
  x: number,
  y: number,
  centerLat: number,
  centerLon: number,
): { x0: number; z0: number; x1: number; z1: number } {
  const n = Math.pow(2, z);
  const lonLeft = (x / n) * 360 - 180;
  const lonRight = ((x + 1) / n) * 360 - 180;
  const latTop = THREE.MathUtils.radToDeg(mercatorYToLatRad(y / n));
  const latBottom = THREE.MathUtils.radToDeg(mercatorYToLatRad((y + 1) / n));

  const [x0, z0] = latLonToLocalMeters(latTop, lonLeft, centerLat, centerLon);
  const [x1, z1] = latLonToLocalMeters(latBottom, lonRight, centerLat, centerLon);
  return { x0, z0, x1, z1 };
}

export function computeCoveringTiles(
  centerLat: number,
  centerLon: number,
  halfExtent: number,
  z: number,
): { x: number; y: number }[] {
  const n = Math.pow(2, z);
  const sw = localMetersToLatLon(-halfExtent, halfExtent, centerLat, centerLon);
  const ne = localMetersToLatLon(halfExtent, -halfExtent, centerLat, centerLon);

  const txMin = Math.floor(((sw.lon + 180) / 360) * n);
  const txMax = Math.floor(((ne.lon + 180) / 360) * n);
  const tyMin = Math.floor(latDegToMercatorY(ne.lat) * n);
  const tyMax = Math.floor(latDegToMercatorY(sw.lat) * n);

  const out: { x: number; y: number }[] = [];
  for (let tx = txMin; tx <= txMax; tx++) {
    for (let ty = tyMin; ty <= tyMax; ty++) {
      const wx = ((tx % n) + n) % n;
      const cy = Math.max(0, Math.min(n - 1, ty));
      out.push({ x: wx, y: cy });
    }
  }
  return out;
}

/**
 * Prefetches Z16/Z17 2D OSM map tiles for an upcoming chunk ahead of the car
 * so the 2D base map is cached in memory & browser storage before the car arrives.
 */
export function prefetchStreetTiles(
  centerLat: number,
  centerLon: number,
  halfExtent: number,
  layer: OsmLayerConfig,
  forceOffline: boolean,
): void {
  const zBase = Math.min(16, layer.maxZoom);
  const outerTiles = computeCoveringTiles(centerLat, centerLon, halfExtent * 0.9, zBase);
  for (const t of outerTiles) {
    void loadTileImage(layer, zBase, t.x, t.y, forceOffline);
  }
  if (!forceOffline && navigator.onLine && layer.maxZoom >= 17) {
    const innerTiles = computeCoveringTiles(centerLat, centerLon, 240, 17);
    for (const t of innerTiles) {
      void loadTileImage(layer, 17, t.x, t.y, forceOffline);
    }
  }
}

/**
 * Builds a live 768x768 2D OSM raster tile canvas texture aligned cleanly in meters
 * underneath 3D roads, trees, and buildings, with a clean green loading surface.
 */
export function createStreetTileUnderlay(
  centerLat: number,
  centerLon: number,
  halfExtent: number,
  layer: OsmLayerConfig,
  region: RegionProfile,
  globeLookup: TileImageLookup | null,
  forceOffline: boolean,
  onUpdate: () => void,
  onDetailTilesReady?: () => void,
): StreetUnderlayHandle {
  const size = 768;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;

  let disposed = false;
  let vectorPolygons: StreetPolygon[] = [];
  let vectorWaterways: StreetWaterway[] = [];
  let vectorElevation: ElevationField | null = null;
  let hasLiveRasterTiles = false;

  const toPxX = (xEast: number): number => ((xEast + halfExtent) / (halfExtent * 2)) * size;
  const toPxY = (zSouth: number): number => ((zSouth + halfExtent) / (halfExtent * 2)) * size;

  const zPrimary = Math.min(16, layer.maxZoom);
  const zDetail = layer.maxZoom >= 17 ? 17 : zPrimary;
  const primaryTiles = computeCoveringTiles(centerLat, centerLon, halfExtent, zPrimary);
  const detailTiles = zDetail > zPrimary ? computeCoveringTiles(centerLat, centerLon, 290, zDetail) : [];

  const drawTileRect = (z: number, x: number, y: number, img: HTMLImageElement): boolean => {
    const { x0, z0, x1, z1 } = tileBoundsLocalMeters(z, x, y, centerLat, centerLon);
    const px = toPxX(x0);
    const py = toPxY(z0);
    const pw = toPxX(x1) - px;
    const ph = toPxY(z1) - py;
    if (pw <= 0 || ph <= 0) return false;
    ctx.drawImage(img, px - 0.5, py - 0.5, pw + 1, ph + 1);
    return true;
  };

  const paintAll = () => {
    if (disposed) return;

    // 1. Clean natural green base while tiles & 3D data settle (never blue/white gaps)
    ctx.fillStyle = region.grassColor;
    ctx.fillRect(0, 0, size, size);

    // Subtle organic lawn texture bands while loading so ground feels natural immediately
    ctx.fillStyle = 'rgba(22, 65, 24, 0.08)';
    for (let y = 0; y < size; y += 48) {
      ctx.fillRect(0, y, size, 24);
    }

    // 2. Paint best cached globe ancestor tiles first (instant frame-0 2D map continuity!)
    let paintedAnyRaster = false;
    const drawnAncestors = new Set<string>();
    for (const t of primaryTiles) {
      const direct = getLoadedStreetTileImage(layer, zPrimary, t.x, t.y, globeLookup);
      if (direct) continue;
      const ancestor = globeLookup?.getBestAncestorTile(zPrimary - 1, t.x >> 1, t.y >> 1) ?? null;
      if (ancestor) {
        const aKey = `${ancestor.z}/${ancestor.x}/${ancestor.y}`;
        if (!drawnAncestors.has(aKey)) {
          drawnAncestors.add(aKey);
          if (drawTileRect(ancestor.z, ancestor.x, ancestor.y, ancestor.image)) {
            paintedAnyRaster = true;
          }
        }
      }
    }

    // 3. Paint loaded Z16 OSM street tiles across full patch
    for (const t of primaryTiles) {
      const img = getLoadedStreetTileImage(layer, zPrimary, t.x, t.y, globeLookup);
      if (img && drawTileRect(zPrimary, t.x, t.y, img)) {
        paintedAnyRaster = true;
      }
    }

    // 4. Paint sharp Z17 central detail tiles right around car / street focus
    for (const t of detailTiles) {
      const img = getLoadedStreetTileImage(layer, zDetail, t.x, t.y, globeLookup);
      if (img && drawTileRect(zDetail, t.x, t.y, img)) {
        paintedAnyRaster = true;
      }
    }

    hasLiveRasterTiles = paintedAnyRaster;

    // 5. Coastal & OSM land-use overlay:
    if (vectorElevation?.isCoastal && !hasLiveRasterTiles) {
      const step = 16;
      for (let py = 0; py < size; py += step) {
        for (let px = 0; px < size; px += step) {
          const x = (px / size) * (halfExtent * 2) - halfExtent;
          const z = (py / size) * (halfExtent * 2) - halfExtent;
          const raw = vectorElevation.sampleRawElevation(x, z);
          if (raw <= 0.12) {
            ctx.fillStyle = region.waterColor;
            ctx.fillRect(px, py, step + 1, step + 1);
          } else if (raw <= 1.1) {
            ctx.fillStyle = region.sandColor;
            ctx.fillRect(px, py, step + 1, step + 1);
          }
        }
      }
    }

    if (vectorPolygons.length > 0 || vectorWaterways.length > 0) {
      const colorMap: Record<LandSurfaceKind, string> = {
        farmland: region.farmlandColor,
        grass: region.grassColor,
        park: region.parkColor,
        forest: '#3d7b3a',
        urban: region.grassColor,
        rock: region.rockColor,
        beach: region.sandColor,
        water: region.waterColor,
      };
      const drawOrder: LandSurfaceKind[] = [
        'urban',
        'farmland',
        'grass',
        'park',
        'forest',
        'rock',
        'beach',
        'water',
      ];

      ctx.save();
      ctx.globalAlpha = hasLiveRasterTiles ? 0.24 : 1.0;

      for (const kind of drawOrder) {
        if (hasLiveRasterTiles && kind === 'urban') continue;
        ctx.fillStyle = colorMap[kind];
        for (const poly of vectorPolygons) {
          if (poly.kind !== kind || poly.points.length < 3) continue;
          ctx.beginPath();
          ctx.moveTo(toPxX(poly.points[0][0]), toPxY(poly.points[0][1]));
          for (let i = 1; i < poly.points.length; i++) {
            ctx.lineTo(toPxX(poly.points[i][0]), toPxY(poly.points[i][1]));
          }
          ctx.closePath();
          ctx.fill();
        }
      }

      ctx.strokeStyle = region.waterColor;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const ww of vectorWaterways) {
        if (ww.points.length < 2) continue;
        ctx.lineWidth = Math.max(4, (ww.width / (halfExtent * 2)) * size);
        ctx.beginPath();
        ctx.moveTo(toPxX(ww.points[0][0]), toPxY(ww.points[0][1]));
        for (let i = 1; i < ww.points.length; i++) {
          ctx.lineTo(toPxX(ww.points[i][0]), toPxY(ww.points[i][1]));
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    texture.needsUpdate = true;
  };

  // Paint synchronous initial frame immediately
  paintAll();

  // Stream cached IndexedDB tiles & live OSM tiles asynchronously without stalling frame rate
  let repaintQueued = false;
  let notifyDetailPending = false;
  let detailTimer: number | null = null;
  const scheduleRepaint = (isNewTile = false) => {
    if (isNewTile) notifyDetailPending = true;
    if (disposed || repaintQueued) return;
    repaintQueued = true;
    requestAnimationFrame(() => {
      repaintQueued = false;
      if (disposed) return;
      paintAll();
      onUpdate();
      if (notifyDetailPending && onDetailTilesReady) {
        if (detailTimer !== null) window.clearTimeout(detailTimer);
        detailTimer = window.setTimeout(() => {
          detailTimer = null;
          notifyDetailPending = false;
          if (!disposed) onDetailTilesReady();
        }, 280);
      }
    });
  };

  for (const t of primaryTiles) {
    if (!getLoadedStreetTileImage(layer, zPrimary, t.x, t.y, globeLookup)) {
      void loadTileImage(layer, zPrimary, t.x, t.y, forceOffline, () => scheduleRepaint(true)).then((img) => {
        if (img && !disposed) scheduleRepaint(true);
      });
    }
  }
  for (const t of detailTiles) {
    if (!getLoadedStreetTileImage(layer, zDetail, t.x, t.y, globeLookup)) {
      void loadTileImage(layer, zDetail, t.x, t.y, forceOffline, () => scheduleRepaint(true)).then((img) => {
        if (img && !disposed) scheduleRepaint(true);
      });
    }
  }

  return {
    texture,
    overlayVectors: (polygons, waterways, elevation) => {
      vectorPolygons = polygons;
      vectorWaterways = waterways;
      vectorElevation = elevation;
      paintAll();
      onUpdate();
    },
    dispose: () => {
      disposed = true;
      if (detailTimer !== null) window.clearTimeout(detailTimer);
      texture.dispose();
    },
  };
}
