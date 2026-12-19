import { LANDMARK_PRESETS, OsmLayerConfig, resolveTileUrl } from '../globe/osmLayers';
import { latDegToMercatorY } from '../globe/projection';

const DB_NAME = 'terraosm-world-cache';
const DB_VERSION = 2;
const STORE_OSM = 'osmChunks';
const STORE_RAW_OSM = 'rawOsmPayloads';
const STORE_ELEV = 'elevChunks';
const STORE_TILES = 'mapTiles';
const CACHE_API_NAME = 'terraosm-tiles-v1';

const DEFAULT_CACHE_LIMIT_BYTES = 18 * 1024 * 1024; // ~18 MB safe ceiling
const LS_SETUP_KEY = 'terraosm_region_setup_v1';
const LS_CACHED_PLACES_KEY = 'terraosm_cached_places_v1';

export interface CachedPlaceRecord {
  id: string;
  name: string;
  localLabel?: string;
  country: string;
  lat: number;
  lon: number;
  altitudeRatio: number;
  cachedAt: number;
}

export interface RegionPackOption {
  id: string;
  country: string;
  name: string;
  localLabel?: string;
  lat: number;
  lon: number;
  altitudeRatio: number;
}

export const REGION_PACK_OPTIONS: RegionPackOption[] = LANDMARK_PRESETS.map((p) => ({
  id: p.id,
  country: p.country,
  name: p.name,
  localLabel: p.localLabel,
  lat: p.lat,
  lon: p.lon,
  altitudeRatio: p.altitudeRatio,
}));

export interface CachedElevationRecord {
  gridSize: number;
  halfExtent: number;
  minRawElev: number;
  maxRawElev: number;
  meanRawElev: number;
  source: 'terrarium' | 'procedural';
  rawGrid: number[];
}

export interface RawOsmRecord {
  text: string;
  centerLat: number;
  centerLon: number;
  radiusMeters: number;
  mirrorName: string;
}

export interface CacheStats {
  totalBytes: number;
  osmCount: number;
  elevCount: number;
  tileCount: number;
  quotaBytes: number;
}

export interface PackDownloadProgress {
  downloadedBytes: number;
  targetBytes: number;
  completedItems: number;
  totalItems: number;
  statusText: string;
  phase?: 'downloading' | 'processing' | 'done';
}

export interface RegionPackTwoPhaseHandlers {
  getTerrariumTilesForCenter: (lat: number, lon: number) => { cacheBlobKey: string; url: string }[];
  fetchRawOsmSector: (lat: number, lon: number, signal?: AbortSignal) => Promise<number>;
  processLocalElevSector: (lat: number, lon: number) => Promise<void>;
  processLocalOsmSector: (lat: number, lon: number) => Promise<void>;
}

interface StoredEntry<T> {
  key: string;
  value: T;
  bytes: number;
  updatedAt: number;
}

const memoryResetListeners = new Set<() => void>();
export function registerCacheResetListener(fn: () => void): () => void {
  memoryResetListeners.add(fn);
  return () => {
    memoryResetListeners.delete(fn);
  };
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let trimScheduled = false;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_OSM)) {
          db.createObjectStore(STORE_OSM, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_RAW_OSM)) {
          db.createObjectStore(STORE_RAW_OSM, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_ELEV)) {
          db.createObjectStore(STORE_ELEV, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_TILES)) {
          db.createObjectStore(STORE_TILES, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => {
        const rec = req.result as StoredEntry<T> | undefined;
        resolve(rec ? rec.value : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut<T>(storeName: string, key: string, value: T, bytes: number): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const entry: StoredEntry<T> = { key, value, bytes, updatedAt: Date.now() };
      tx.objectStore(storeName).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbPutBatch<T>(
  storeName: string,
  items: { key: string; value: T; bytes: number }[],
): Promise<void> {
  if (items.length === 0) return;
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const now = Date.now();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const entry: StoredEntry<T> = {
          key: item.key,
          value: item.value,
          bytes: item.bytes,
          updatedAt: now,
        };
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function computeStoreMetrics(
  db: IDBDatabase,
  storeName: string,
): Promise<{ count: number; bytes: number; oldestKeys: { key: string; bytes: number; updatedAt: number }[] }> {
  if (!db.objectStoreNames.contains(storeName)) {
    return { count: 0, bytes: 0, oldestKeys: [] };
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredEntry<unknown>[]) || [];
        let bytes = 0;
        const oldestKeys = rows.map((r) => {
          bytes += r.bytes || 0;
          return { key: r.key, bytes: r.bytes || 0, updatedAt: r.updatedAt || 0 };
        });
        oldestKeys.sort((a, b) => a.updatedAt - b.updatedAt);
        resolve({ count: rows.length, bytes, oldestKeys });
      };
      req.onerror = () => resolve({ count: 0, bytes: 0, oldestKeys: [] });
    } catch {
      resolve({ count: 0, bytes: 0, oldestKeys: [] });
    }
  });
}

export async function trimCacheIfOverBudget(limitBytes = DEFAULT_CACHE_LIMIT_BYTES): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  const [osm, rawOsm, elev, tiles] = await Promise.all([
    computeStoreMetrics(db, STORE_OSM),
    computeStoreMetrics(db, STORE_RAW_OSM),
    computeStoreMetrics(db, STORE_ELEV),
    computeStoreMetrics(db, STORE_TILES),
  ]);

  let total = osm.bytes + rawOsm.bytes + elev.bytes + tiles.bytes;
  if (total <= limitBytes) return;

  const target = limitBytes * 0.85;
  const victims: { store: string; key: string; bytes: number; updatedAt: number }[] = [
    ...tiles.oldestKeys.map((k) => ({ store: STORE_TILES, ...k })),
    ...rawOsm.oldestKeys.map((k) => ({ store: STORE_RAW_OSM, ...k })),
    ...elev.oldestKeys.map((k) => ({ store: STORE_ELEV, ...k })),
    ...osm.oldestKeys.map((k) => ({ store: STORE_OSM, ...k })),
  ].sort((a, b) => a.updatedAt - b.updatedAt);

  for (const v of victims) {
    if (total <= target) break;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(v.store, 'readwrite');
        tx.objectStore(v.store).delete(v.key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    total -= v.bytes;
  }
}

function scheduleDeferredTrim(): void {
  if (trimScheduled) return;
  trimScheduled = true;
  window.setTimeout(() => {
    trimScheduled = false;
    void trimCacheIfOverBudget();
  }, 4000);
}

export async function getSafeMaxPackBytes(requestedMaxBytes = 10 * 1024 * 1024): Promise<number> {
  const clampedReq = Math.max(1024 * 1024, Math.min(12 * 1024 * 1024, requestedMaxBytes));
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (est.quota && est.usage !== undefined) {
        const remaining = Math.max(0, est.quota - est.usage);
        return Math.max(1024 * 1024, Math.min(clampedReq, Math.floor(remaining * 0.4)));
      }
    }
  } catch {
    // Fallback to requested cap
  }
  return clampedReq;
}

export async function getCacheStats(): Promise<CacheStats> {
  let quotaBytes = DEFAULT_CACHE_LIMIT_BYTES;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (est.quota) quotaBytes = est.quota;
    }
  } catch {
    // Ignore estimate failure
  }

  const db = await openCacheDb();
  if (!db) {
    return { totalBytes: 0, osmCount: 0, elevCount: 0, tileCount: 0, quotaBytes };
  }

  const [osm, rawOsm, elev, tiles] = await Promise.all([
    computeStoreMetrics(db, STORE_OSM),
    computeStoreMetrics(db, STORE_RAW_OSM),
    computeStoreMetrics(db, STORE_ELEV),
    computeStoreMetrics(db, STORE_TILES),
  ]);

  return {
    totalBytes: osm.bytes + rawOsm.bytes + elev.bytes + tiles.bytes,
    osmCount: osm.count + rawOsm.count,
    elevCount: elev.count,
    tileCount: tiles.count,
    quotaBytes,
  };
}

export async function readCachedOsmJson<T>(key: string): Promise<T | null> {
  return idbGet<T>(STORE_OSM, key);
}

export async function writeCachedOsmJson<T>(key: string, data: T, skipTrim = false): Promise<number> {
  try {
    const jsonSize = JSON.stringify(data).length * 1.1;
    const rounded = Math.round(jsonSize);
    await idbPut(STORE_OSM, key, data, rounded);
    if (!skipTrim) scheduleDeferredTrim();
    return rounded;
  } catch {
    return 0;
  }
}

export async function readCachedRawOsm(key: string): Promise<RawOsmRecord | null> {
  return idbGet<RawOsmRecord>(STORE_RAW_OSM, key);
}

export async function writeCachedRawOsm(key: string, record: RawOsmRecord, skipTrim = false): Promise<number> {
  try {
    const bytes = record.text.length + 128;
    await idbPut(STORE_RAW_OSM, key, record, bytes);
    if (!skipTrim) scheduleDeferredTrim();
    return bytes;
  } catch {
    return 0;
  }
}

export async function readCachedElevation(key: string): Promise<CachedElevationRecord | null> {
  return idbGet<CachedElevationRecord>(STORE_ELEV, key);
}

export async function writeCachedElevation(
  key: string,
  record: CachedElevationRecord,
  skipTrim = false,
): Promise<number> {
  try {
    const bytes = record.rawGrid.length * 4 + 128;
    await idbPut(STORE_ELEV, key, record, bytes);
    if (!skipTrim) scheduleDeferredTrim();
    return bytes;
  } catch {
    return 0;
  }
}

export async function readCachedTileBlob(key: string): Promise<Blob | null> {
  const idbBlob = await idbGet<Blob>(STORE_TILES, key);
  if (idbBlob) return idbBlob;

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_API_NAME);
      const match = await cache.match(new Request(`https://terraosm.cache/${encodeURIComponent(key)}`));
      if (match) {
        return await match.blob();
      }
    } catch {
      // Ignore Cache API read errors
    }
  }
  return null;
}

export async function writeCachedTileBlob(key: string, blob: Blob, skipTrim = false): Promise<number> {
  if (!blob || blob.size === 0) return 0;
  try {
    await idbPut(STORE_TILES, key, blob, blob.size);
    if (typeof caches !== 'undefined') {
      void caches
        .open(CACHE_API_NAME)
        .then((cache) =>
          cache.put(
            new Request(`https://terraosm.cache/${encodeURIComponent(key)}`),
            new Response(blob, { headers: { 'Content-Type': blob.type || 'image/png' } }),
          ),
        )
        .catch(() => {});
    }
    if (!skipTrim) scheduleDeferredTrim();
    return blob.size;
  } catch {
    return 0;
  }
}

export async function fetchAndCacheTileBlob(url: string, cacheKey: string, timeoutMs = 5500): Promise<Blob | null> {
  const existing = await readCachedTileBlob(cacheKey);
  if (existing) return existing;
  if (!navigator.onLine) return null;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { mode: 'cors', signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size > 64) {
      await writeCachedTileBlob(cacheKey, blob);
      return blob;
    }
    return null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function fetchTileBlobNetworkOnly(
  url: string,
  cacheKey: string,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<Blob | null> {
  const existing = await readCachedTileBlob(cacheKey);
  if (existing) return existing;
  if (!navigator.onLine || outerSignal?.aborted) return null;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
  try {
    const res = await fetch(url, { mode: 'cors', signal: controller.signal });
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
    if (!res.ok) return null;
    const blob = await res.blob();
    return blob.size > 64 ? blob : null;
  } catch {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
    return null;
  }
}

export async function clearAllBrowserCache(): Promise<void> {
  for (const listener of memoryResetListeners) {
    try {
      listener();
    } catch {
      // Continue cleanup
    }
  }

  const db = await openCacheDb();
  if (db) {
    await Promise.all(
      [STORE_OSM, STORE_RAW_OSM, STORE_ELEV, STORE_TILES].map(
        (store) =>
          new Promise<void>((resolve) => {
            try {
              if (!db.objectStoreNames.contains(store)) {
                resolve();
                return;
              }
              const tx = db.transaction(store, 'readwrite');
              tx.objectStore(store).clear();
              tx.oncomplete = () => resolve();
              tx.onerror = () => resolve();
            } catch {
              resolve();
            }
          }),
      ),
    );
  }

  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(CACHE_API_NAME);
    } catch {
      // Ignore Cache API errors
    }
  }

  try {
    localStorage.removeItem(LS_CACHED_PLACES_KEY);
  } catch {
    // Ignore storage unavailability
  }
}

export function getLocationCacheKey(lat: number, lon: number): string {
  return `${Math.round(lat * 360)}:${Math.round(lon * 360)}`;
}

export async function invalidateLocationCacheKeys(lat: number, lon: number): Promise<void> {
  const key = getLocationCacheKey(lat, lon);
  const elevKey = `elev:${Math.round(lat * 260)}:${Math.round(lon * 260)}:680:76`;
  const db = await openCacheDb();
  if (!db) return;
  await Promise.all([
    ...[STORE_OSM, STORE_RAW_OSM].map(
      (store) =>
        new Promise<void>((resolve) => {
          try {
            if (!db.objectStoreNames.contains(store)) {
              resolve();
              return;
            }
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).delete(key);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        }),
    ),
    new Promise<void>((resolve) => {
      try {
        if (!db.objectStoreNames.contains(STORE_ELEV)) {
          resolve();
          return;
        }
        const tx = db.transaction(STORE_ELEV, 'readwrite');
        tx.objectStore(STORE_ELEV).delete(elevKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    }),
  ]);
}

async function getStoreKeys(db: IDBDatabase, storeName: string): Promise<string[]> {
  if (!db.objectStoreNames.contains(storeName)) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAllKeys();
      req.onsuccess = () => {
        resolve(((req.result as IDBValidKey[]) || []).map((k) => String(k)));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getCachedOsmKeySet(): Promise<Set<string>> {
  const db = await openCacheDb();
  if (!db) return new Set<string>();
  const [osmKeys, rawKeys] = await Promise.all([
    getStoreKeys(db, STORE_OSM),
    getStoreKeys(db, STORE_RAW_OSM),
  ]);
  return new Set<string>([...osmKeys, ...rawKeys]);
}

export function getRegisteredCachedPlaces(): CachedPlaceRecord[] {
  try {
    const raw = localStorage.getItem(LS_CACHED_PLACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CachedPlaceRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function registerCachedPlace(place: Omit<CachedPlaceRecord, 'cachedAt'>): void {
  try {
    const existing = getRegisteredCachedPlaces().filter(
      (item) =>
        item.id !== place.id &&
        !(Math.abs(item.lat - place.lat) < 0.0015 && Math.abs(item.lon - place.lon) < 0.0015),
    );
    const next: CachedPlaceRecord[] = [{ ...place, cachedAt: Date.now() }, ...existing].slice(0, 32);
    localStorage.setItem(LS_CACHED_PLACES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage unavailability
  }
}

export async function getAvailableCachedPlaces(
  currentLat: number,
  currentLon: number,
  currentLabel?: string | null,
  isCurrentStreetLoaded = false,
): Promise<{ places: CachedPlaceRecord[]; cachedKeys: Set<string> }> {
  const cachedKeys = await getCachedOsmKeySet();
  const registered = getRegisteredCachedPlaces();
  const result: CachedPlaceRecord[] = [];

  const isLoadedMatch = (lat: number, lon: number): boolean => {
    if (cachedKeys.has(getLocationCacheKey(lat, lon))) return true;
    if (isCurrentStreetLoaded && Math.hypot(lat - currentLat, lon - currentLon) < 0.0022) {
      return true;
    }
    return false;
  };

  const pushUnique = (rec: CachedPlaceRecord) => {
    const dup = result.some(
      (r) =>
        r.id === rec.id ||
        (Math.abs(r.lat - rec.lat) < 0.0015 && Math.abs(r.lon - rec.lon) < 0.0015),
    );
    if (!dup) result.push(rec);
  };

  for (const reg of registered) {
    if (isLoadedMatch(reg.lat, reg.lon)) {
      pushUnique(reg);
    }
  }

  for (const preset of LANDMARK_PRESETS) {
    if (isLoadedMatch(preset.lat, preset.lon)) {
      pushUnique({
        id: preset.id,
        name: preset.name,
        localLabel: preset.localLabel,
        country: preset.country,
        lat: preset.lat,
        lon: preset.lon,
        altitudeRatio: preset.altitudeRatio,
        cachedAt: 0,
      });
    }
  }

  if (
    isCurrentStreetLoaded &&
    !result.some((r) => Math.hypot(r.lat - currentLat, r.lon - currentLon) < 0.003)
  ) {
    result.unshift({
      id: `active-${getLocationCacheKey(currentLat, currentLon)}`,
      name: currentLabel?.trim() || 'Current Loaded Area',
      country: 'Currently Loaded',
      lat: currentLat,
      lon: currentLon,
      altitudeRatio: 0.000048,
      cachedAt: Date.now(),
    });
  }

  return { places: result, cachedKeys };
}

export function getSavedRegionSetup(): { regionId: string; packMb: number } | null {
  try {
    const raw = localStorage.getItem(LS_SETUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { regionId?: string; packMb?: number };
    if (!parsed.regionId) return null;
    return {
      regionId: parsed.regionId,
      packMb: typeof parsed.packMb === 'number' ? parsed.packMb : 6,
    };
  } catch {
    return null;
  }
}

export function saveRegionSetup(regionId: string, packMb: number): void {
  try {
    localStorage.setItem(LS_SETUP_KEY, JSON.stringify({ regionId, packMb, savedAt: Date.now() }));
  } catch {
    // Ignore storage unavailability
  }
}

export function clearRegionSetupFlag(): void {
  try {
    localStorage.removeItem(LS_SETUP_KEY);
  } catch {
    // Ignore
  }
}

/**
 * High-speed Two-Phase Pack Downloader:
 *   Phase 1 — Downloads raw tile blobs, Terrarium elevation PNGs, and raw Overpass JSON strings
 *             in parallel and batch-commits directly to IndexedDB with ZERO parsing/canvas work.
 *   Phase 2 — Runs elevation pixel decoding and Overpass JSON geometry parsing purely locally
 *             against saved IndexedDB payloads after the download phase finishes.
 */
export async function downloadInitialRegionPack(
  region: RegionPackOption,
  layer: OsmLayerConfig,
  maxBytes: number,
  handlers: RegionPackTwoPhaseHandlers,
  onProgress: (progress: PackDownloadProgress) => void,
  signal?: AbortSignal,
  throttleMs = 28,
): Promise<number> {
  const safeCap = await getSafeMaxPackBytes(maxBytes);
  let downloadedBytes = 0;

  // Center + surrounding adjacent sectors (~1.4km x 1.4km corridor)
  const chunkOffsetsDeg: [number, number][] = [
    [0, 0],
    [0.0042, 0],
    [-0.0042, 0],
    [0, 0.0045],
    [0, -0.0045],
    [0.0042, 0.0045],
    [-0.0042, -0.0045],
  ];

  // Collect deduplicated raw binary fetches (Z14 Terrarium DEM + Z14/Z15/Z16/Z17 map tiles)
  const rawBinaryTasks: { key: string; url: string; priority: number }[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < chunkOffsetsDeg.length; i++) {
    const [dLat, dLon] = chunkOffsetsDeg[i];
    const terrariumList = handlers.getTerrariumTilesForCenter(region.lat + dLat, region.lon + dLon);
    for (const t of terrariumList) {
      if (seenKeys.has(t.cacheBlobKey)) continue;
      seenKeys.add(t.cacheBlobKey);
      rawBinaryTasks.push({ key: t.cacheBlobKey, url: t.url, priority: 0 });
    }
  }

  const zooms = maxBytes >= 5 * 1024 * 1024 ? [14, 15, 16, 17] : [15, 16, 17];
  for (const zoom of zooms) {
    if (zoom > layer.maxZoom) continue;
    const n = Math.pow(2, zoom);
    const cx = ((Math.floor(((region.lon + 180) / 360) * n) % n) + n) % n;
    const cy = Math.max(0, Math.min(n - 1, Math.floor(latDegToMercatorY(region.lat) * n)));
    const rad = zoom === 14 ? 1 : zoom === 15 ? 2 : zoom === 16 ? 2 : 1;
    for (let dx = -rad; dx <= rad; dx++) {
      for (let dy = -rad; dy <= rad; dy++) {
        const tx = (((cx + dx) % n) + n) % n;
        const ty = Math.max(0, Math.min(n - 1, cy + dy));
        const key = `${layer.id}/${zoom}/${tx}/${ty}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        rawBinaryTasks.push({ key, url: resolveTileUrl(layer, zoom, tx, ty), priority: zoom });
      }
    }
  }

  const phase1Total = chunkOffsetsDeg.length + rawBinaryTasks.length;
  const phase2Total = chunkOffsetsDeg.length;
  let phase1Completed = 0;

  const emitProgress = (
    phase: 'downloading' | 'processing' | 'done',
    completed: number,
    total: number,
    statusText: string,
  ) => {
    onProgress({
      downloadedBytes,
      targetBytes: safeCap,
      completedItems: completed,
      totalItems: Math.max(1, total),
      statusText,
      phase,
    });
  };

  emitProgress('downloading', 0, phase1Total, `Downloading ${region.name} map pack...`);

  // PHASE 1: Cooperative Background Raw Fetching (keeps gameplay responsive)
  const pendingTileBatch: { key: string; value: Blob; bytes: number }[] = [];
  let flushingBatch = false;

  const flushBatch = async (force = false) => {
    if (pendingTileBatch.length === 0) return;
    if (!force && pendingTileBatch.length < 12) return;
    if (flushingBatch && !force) return;
    flushingBatch = true;
    const toWrite = pendingTileBatch.splice(0, pendingTileBatch.length);
    await idbPutBatch(STORE_TILES, toWrite);
    flushingBatch = false;
  };

  // Cooperative tile workers (6 concurrent when throttled so gameplay/FPS stay smooth)
  const TILE_CONCURRENCY = throttleMs > 0 ? 6 : 10;
  let binIdx = 0;
  const binaryWorkers = Promise.all(
    Array.from({ length: TILE_CONCURRENCY }, async () => {
      while (binIdx < rawBinaryTasks.length) {
        if (signal?.aborted || downloadedBytes >= safeCap) break;
        const item = rawBinaryTasks[binIdx++];
        const blob = await fetchTileBlobNetworkOnly(item.url, item.key, 4200, signal);
        if (blob) {
          downloadedBytes += blob.size;
          pendingTileBatch.push({ key: item.key, value: blob, bytes: blob.size });
          if (pendingTileBatch.length >= 12) {
            void flushBatch(false);
          }
        }
        phase1Completed += 1;
        if (phase1Completed % 2 === 0 || phase1Completed === phase1Total) {
          emitProgress(
            'downloading',
            phase1Completed,
            phase1Total,
            `Background download (${phase1Completed}/${phase1Total})...`,
          );
        }
        if (throttleMs > 0) {
          await new Promise((r) => window.setTimeout(r, throttleMs));
        }
      }
    }),
  );

  // Worker pool B: raw Overpass JSON string fetches
  const OSM_CONCURRENCY = throttleMs > 0 ? 2 : 3;
  let osmIdx = 0;
  const osmWorkers = Promise.all(
    Array.from({ length: OSM_CONCURRENCY }, async () => {
      while (osmIdx < chunkOffsetsDeg.length) {
        if (signal?.aborted || downloadedBytes >= safeCap) break;
        const idx = osmIdx++;
        const [dLat, dLon] = chunkOffsetsDeg[idx];
        const rawBytes = await handlers.fetchRawOsmSector(region.lat + dLat, region.lon + dLon, signal);
        downloadedBytes += rawBytes;
        phase1Completed += 1;
        emitProgress(
          'downloading',
          phase1Completed,
          phase1Total,
          `Downloading street sectors (${phase1Completed}/${phase1Total})...`,
        );
        if (throttleMs > 0) {
          await new Promise((r) => window.setTimeout(r, throttleMs * 2));
        }
      }
    }),
  );

  await Promise.all([binaryWorkers, osmWorkers]);
  await flushBatch(true);

  if (signal?.aborted) {
    return downloadedBytes;
  }

  // PHASE 2: Strictly Local Parsing & 3D Data Processing from IndexedDB (zero network calls)
  for (let i = 0; i < chunkOffsetsDeg.length; i++) {
    if (signal?.aborted) break;
    const [dLat, dLon] = chunkOffsetsDeg[i];
    const lat = region.lat + dLat;
    const lon = region.lon + dLon;
    emitProgress(
      'processing',
      i,
      phase2Total,
      `Saving ${region.name} locally (${i + 1}/${phase2Total})...`,
    );
    await handlers.processLocalElevSector(lat, lon);
    await handlers.processLocalOsmSector(lat, lon);
    await new Promise((r) => window.setTimeout(r, Math.max(8, throttleMs)));
  }

  await trimCacheIfOverBudget();
  emitProgress(
    'done',
    phase2Total,
    phase2Total,
    `Offline pack ready (${(downloadedBytes / (1024 * 1024)).toFixed(1)} MB)`,
  );
  return downloadedBytes;
}

/**
 * Exports cached OSM street chunks and elevation grids around a target coordinate
 * (or the full browser cache) as a portable JSON file saved directly to the computer.
 */
export async function exportCachedRegionBundleToFile(
  bundleName: string,
  centerLat?: number,
  centerLon?: number,
): Promise<{ exportedChunks: number; bytes: number }> {
  const db = await openCacheDb();
  const osmEntries: Record<string, unknown> = {};
  const elevEntries: Record<string, unknown> = {};

  if (db) {
    const readMatching = async (storeName: string, target: Record<string, unknown>) => {
      if (!db.objectStoreNames.contains(storeName)) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).getAll();
          req.onsuccess = () => {
            const rows = (req.result as StoredEntry<unknown>[]) || [];
            for (const row of rows) {
              if (centerLat !== undefined && centerLon !== undefined && row.key.includes(':')) {
                const [latBucket, lonBucket] = row.key.split(':').map(Number);
                if (
                  Number.isFinite(latBucket) &&
                  Number.isFinite(lonBucket) &&
                  Math.hypot(latBucket / 360 - centerLat, lonBucket / 360 - centerLon) > 0.25
                ) {
                  continue;
                }
              }
              target[row.key] = row.value;
            }
            resolve();
          };
          req.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    };
    await Promise.all([readMatching(STORE_OSM, osmEntries), readMatching(STORE_ELEV, elevEntries)]);
  }

  const payload = {
    app: 'TerraOSM',
    version: 1,
    exportedAt: new Date().toISOString(),
    region: bundleName,
    centerLat: centerLat ?? null,
    centerLon: centerLon ?? null,
    places: getRegisteredCachedPlaces(),
    osmChunks: osmEntries,
    elevationChunks: elevEntries,
  };

  const jsonText = JSON.stringify(payload);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const safeSlug = bundleName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'region-bundle';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `terraosm-${safeSlug}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);

  return {
    exportedChunks: Object.keys(osmEntries).length + Object.keys(elevEntries).length,
    bytes: blob.size,
  };
}

