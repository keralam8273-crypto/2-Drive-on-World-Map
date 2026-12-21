import * as THREE from 'three';
import { OsmLayerConfig, resolveTileUrl } from './osmLayers';
import {
  buildSphericalTileGeometry,
  GLOBE_RADIUS,
  latDegToMercatorY,
  latLonToVector3,
  tileCenterLatLon,
  tileKey,
} from './projection';
import {
  fetchAndCacheTileBlob,
  readCachedTileBlob,
  registerCacheResetListener,
  writeCachedTileBlob,
} from '../street/offlineCache';
import {
  completeNetworkTask,
  failNetworkTask,
  readResponseBlobTracked,
  startNetworkTask,
} from '../street/activityTracker';

const BASE_ZOOM = 2;
const MAX_ACTIVE_LEAVES = 64;
const MAX_CACHE_SIZE = 440;
const MAX_CONCURRENT_REQUESTS = 10;

type TileStatus = 'queued' | 'loading' | 'loaded' | 'error';

interface TileEntry {
  key: string;
  z: number;
  x: number;
  y: number;
  status: TileStatus;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null;
  texture: THREE.Texture | null;
  image: HTMLImageElement | null;
  lastUsedFrame: number;
  priority: number;
  retries: number;
}

export interface TileStats {
  activeZoom: number;
  loadedTiles: number;
  loadingTiles: number;
  loadingPercent: number;
}

const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const _camDir = new THREE.Vector3();
const _tileCenter = new THREE.Vector3();
const _boundingSphere = new THREE.Sphere();

export class OsmTileManager {
  public readonly group = new THREE.Group();
  private layer: OsmLayerConfig;
  private maxAnisotropy: number;
  private onTileUpdate: () => void;

  private cache = new Map<string, TileEntry>();
  private revalidatedSessionKeys = new Set<string>();
  private forceOffline = false;
  private inFlight = 0;
  private frameCounter = 0;
  private currentFocusZoom = 2;
  private visibleLeafTotal = 0;
  private visibleLeafLoaded = 0;
  private disposed = false;
  private layerGeneration = 0;
  private unregisterCacheReset: () => void;

  constructor(
    initialLayer: OsmLayerConfig,
    maxAnisotropy: number,
    onTileUpdate: () => void,
  ) {
    this.layer = initialLayer;
    this.maxAnisotropy = maxAnisotropy;
    this.onTileUpdate = onTileUpdate;
    this.group.name = 'OsmTileGroup';
    this.unregisterCacheReset = registerCacheResetListener(() => {
      this.layerGeneration += 1;
      this.revalidatedSessionKeys.clear();
      this.clearAllTiles();
      this.onTileUpdate();
    });
  }

  public setForceOffline(offline: boolean): void {
    this.forceOffline = offline;
  }

  public getCurrentLayer(): OsmLayerConfig {
    return this.layer;
  }

  public getCachedTileImage(z: number, x: number, y: number): HTMLImageElement | null {
    const entry = this.cache.get(tileKey(z, x, y));
    if (entry && entry.status === 'loaded' && entry.image && entry.image.complete && entry.image.naturalWidth > 0) {
      return entry.image;
    }
    return null;
  }

  public getBestAncestorTile(
    z: number,
    x: number,
    y: number,
  ): { z: number; x: number; y: number; image: HTMLImageElement } | null {
    let cz = z;
    let cx = x;
    let cy = y;
    while (cz >= BASE_ZOOM) {
      const img = this.getCachedTileImage(cz, cx, cy);
      if (img) {
        return { z: cz, x: cx, y: cy, image: img };
      }
      cz -= 1;
      cx >>= 1;
      cy >>= 1;
    }
    return null;
  }

  public setLayer(layer: OsmLayerConfig): void {
    if (this.layer.id === layer.id) return;
    this.layer = layer;
    this.layerGeneration += 1;
    this.revalidatedSessionKeys.clear();
    this.clearAllTiles();
  }

  /**
   * Pre-warms nearby Z14/Z15/Z16 tiles early while zooming down from high altitude
   * so cached tiles render immediately and newer online data is fetched silently ahead of handoff.
   */
  public prefetchAreaTiles(lat: number, lon: number, zooms: number[]): void {
    if (this.disposed || this.forceOffline || !navigator.onLine) return;
    for (const z of zooms) {
      if (z > this.layer.maxZoom || z < BASE_ZOOM) continue;
      const n = Math.pow(2, z);
      const cx = ((Math.floor(((lon + 180) / 360) * n) % n) + n) % n;
      const cy = Math.max(0, Math.min(n - 1, Math.floor(latDegToMercatorY(lat) * n)));
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const tx = (((cx + dx) % n) + n) % n;
          const ty = Math.max(0, Math.min(n - 1, cy + dy));
          this.ensureTileEntry(z, tx, ty, 300 + z);
        }
      }
    }
    this.pumpQueue();
  }

  public getStats(): TileStats {
    let loadedTiles = 0;
    let loadingTiles = 0;
    for (const entry of this.cache.values()) {
      if (entry.status === 'loaded') loadedTiles++;
      else if (entry.status === 'loading' || entry.status === 'queued') loadingTiles++;
    }
    const loadingPercent =
      loadingTiles === 0
        ? 100
        : this.visibleLeafTotal > 0
          ? Math.max(5, Math.min(99, Math.round((this.visibleLeafLoaded / this.visibleLeafTotal) * 100)))
          : Math.max(5, Math.min(99, Math.round((loadedTiles / Math.max(1, loadedTiles + loadingTiles)) * 100)));
    return {
      activeZoom: this.currentFocusZoom,
      loadedTiles,
      loadingTiles,
      loadingPercent,
    };
  }

  public update(camera: THREE.PerspectiveCamera, viewportHeight: number): number {
    if (this.disposed) return this.currentFocusZoom;
    this.frameCounter += 1;

    camera.updateMatrixWorld();
    _projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreenMatrix);

    const camDist = camera.position.length();
    _camDir.copy(camera.position).normalize();

    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const tanHalfFov = Math.tan(fovRad * 0.5);
    const horizonCos = THREE.MathUtils.clamp(GLOBE_RADIUS / Math.max(camDist, GLOBE_RADIUS + 0.001), 0, 1);
    const horizonAngle = Math.acos(horizonCos);

    const baseN = 1 << BASE_ZOOM;
    for (let x = 0; x < baseN; x++) {
      for (let y = 0; y < baseN; y++) {
        this.ensureTileEntry(BASE_ZOOM, x, y, 1000);
      }
    }

    const desiredLeaves: { z: number; x: number; y: number; priority: number }[] = [];
    let maxZoomSeen = BASE_ZOOM;

    const visitTile = (z: number, x: number, y: number) => {
      const n = Math.pow(2, z);
      const center = tileCenterLatLon(z, x, y);
      latLonToVector3(center.lat, center.lon, GLOBE_RADIUS, _tileCenter);

      const latSpanRad = Math.PI / n;
      const approxRadius =
        z <= 3
          ? GLOBE_RADIUS * 1.15
          : GLOBE_RADIUS * latSpanRad * 1.38;

      _boundingSphere.set(_tileCenter, approxRadius);

      const centerUnitDot = THREE.MathUtils.clamp(_tileCenter.dot(_camDir) / GLOBE_RADIUS, -1, 1);
      const centerAngle = Math.acos(centerUnitDot);
      const angularRadius = Math.min(Math.PI * 0.5, approxRadius / GLOBE_RADIUS + 0.15);

      const inHemisphere = centerAngle <= horizonAngle + angularRadius;
      const inFrustum = inHemisphere && _frustum.intersectsSphere(_boundingSphere);

      if (!inFrustum) {
        return;
      }

      const distToTile = Math.max(0.004, _tileCenter.distanceTo(camera.position) - approxRadius * 0.45);
      const pixelsNeeded =
        (Math.PI * GLOBE_RADIUS * viewportHeight) / (256 * distToTile * Math.max(tanHalfFov, 0.1));
      const localIdealZoom = THREE.MathUtils.clamp(
        Math.floor(Math.log2(Math.max(1, pixelsNeeded)) + 0.35),
        BASE_ZOOM,
        this.layer.maxZoom,
      );

      if (localIdealZoom > maxZoomSeen) {
        maxZoomSeen = localIdealZoom;
      }

      if (z < localIdealZoom && desiredLeaves.length + 4 <= MAX_ACTIVE_LEAVES) {
        const cx = x * 2;
        const cy = y * 2;
        visitTile(z + 1, cx, cy);
        visitTile(z + 1, cx + 1, cy);
        visitTile(z + 1, cx, cy + 1);
        visitTile(z + 1, cx + 1, cy + 1);
      } else {
        const alignScore = centerUnitDot * 100 - z * 0.4;
        desiredLeaves.push({ z, x, y, priority: alignScore });
      }
    };

    for (let x = 0; x < baseN; x++) {
      for (let y = 0; y < baseN; y++) {
        visitTile(BASE_ZOOM, x, y);
      }
    }

    this.currentFocusZoom = maxZoomSeen;

    const renderKeys = new Set<string>();

    for (let x = 0; x < baseN; x++) {
      for (let y = 0; y < baseN; y++) {
        const k = tileKey(BASE_ZOOM, x, y);
        const entry = this.cache.get(k);
        if (entry) {
          entry.lastUsedFrame = this.frameCounter;
          if (entry.status === 'loaded') {
            renderKeys.add(k);
          }
        }
      }
    }

    let leafLoaded = 0;
    for (const leaf of desiredLeaves) {
      const entry = this.ensureTileEntry(leaf.z, leaf.x, leaf.y, leaf.priority);
      entry.lastUsedFrame = this.frameCounter;

      if (entry.status === 'loaded') {
        leafLoaded += 1;
        renderKeys.add(entry.key);
      } else {
        let az = leaf.z - 1;
        let ax = leaf.x >> 1;
        let ay = leaf.y >> 1;
        while (az >= BASE_ZOOM) {
          const ak = tileKey(az, ax, ay);
          const ancestor = this.cache.get(ak);
          if (ancestor) {
            ancestor.lastUsedFrame = this.frameCounter;
            if (ancestor.status === 'loaded') {
              renderKeys.add(ak);
              break;
            }
          } else {
            this.ensureTileEntry(az, ax, ay, leaf.priority + 50);
          }
          az -= 1;
          ax >>= 1;
          ay >>= 1;
        }
      }
    }

    this.visibleLeafTotal = desiredLeaves.length;
    this.visibleLeafLoaded = leafLoaded;

    for (const entry of this.cache.values()) {
      if (entry.mesh) {
        entry.mesh.visible = entry.z === BASE_ZOOM || renderKeys.has(entry.key);
      }
    }

    this.pumpQueue();
    this.evictOldTiles();

    return this.currentFocusZoom;
  }

  private ensureTileEntry(z: number, x: number, y: number, priority: number): TileEntry {
    const key = tileKey(z, x, y);
    let entry = this.cache.get(key);
    if (!entry) {
      entry = {
        key,
        z,
        x,
        y,
        status: 'queued',
        mesh: null,
        texture: null,
        image: null,
        lastUsedFrame: this.frameCounter,
        priority: z <= BASE_ZOOM ? 500 + priority : priority,
        retries: 0,
      };
      this.cache.set(key, entry);
    } else {
      entry.lastUsedFrame = this.frameCounter;
      entry.priority = Math.max(entry.priority, priority);
    }
    return entry;
  }

  private pumpQueue(): void {
    if (this.inFlight >= MAX_CONCURRENT_REQUESTS || this.disposed) return;

    const queued: TileEntry[] = [];
    for (const entry of this.cache.values()) {
      if (entry.status === 'queued') {
        queued.push(entry);
      }
    }

    if (queued.length === 0) return;

    queued.sort((a, b) => {
      if (a.lastUsedFrame !== b.lastUsedFrame) {
        return b.lastUsedFrame - a.lastUsedFrame;
      }
      return b.priority - a.priority;
    });

    while (this.inFlight < MAX_CONCURRENT_REQUESTS && queued.length > 0) {
      const next = queued.shift()!;
      this.fetchTile(next);
    }
  }

  private buildTileTexture(img: HTMLImageElement): THREE.Texture {
    const texture = new THREE.Texture(img);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = this.maxAnisotropy;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  }

  private decodeBlobToImage(blob: Blob): Promise<HTMLImageElement | null> {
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

  private fetchTile(entry: TileEntry): void {
    entry.status = 'loading';
    this.inFlight += 1;

    const gen = this.layerGeneration;
    const url = resolveTileUrl(this.layer, entry.z, entry.x, entry.y);
    const cacheBlobKey = `${this.layer.id}/${entry.z}/${entry.x}/${entry.y}`;

    const completeWithImage = (img: HTMLImageElement, releaseSlot = true) => {
      if (releaseSlot) {
        this.inFlight = Math.max(0, this.inFlight - 1);
      }
      if (this.disposed || gen !== this.layerGeneration || !this.cache.has(entry.key)) {
        if (releaseSlot) this.pumpQueue();
        return;
      }

      const texture = this.buildTileTexture(img);
      entry.image = img;
      if (entry.mesh) {
        const oldTex = entry.texture;
        entry.texture = texture;
        entry.mesh.material.map = texture;
        entry.mesh.material.needsUpdate = true;
        oldTex?.dispose();
      } else {
        this.attachTextureToEntry(entry, texture);
      }
      this.onTileUpdate();
      if (releaseSlot) this.pumpQueue();
    };

    const handleFailure = () => {
      this.inFlight = Math.max(0, this.inFlight - 1);
      if (this.disposed || gen !== this.layerGeneration || !this.cache.has(entry.key)) {
        this.pumpQueue();
        return;
      }

      if (entry.retries < 1 && !this.forceOffline && navigator.onLine) {
        entry.retries += 1;
        entry.status = 'queued';
        setTimeout(() => {
          if (!this.disposed && gen === this.layerGeneration) {
            this.pumpQueue();
          }
        }, 350);
      } else {
        // Keep entry marked as loaded/errored without hiding the world map globe core underneath!
        const ancestor = entry.z > BASE_ZOOM ? this.getBestAncestorTile(entry.z - 1, entry.x >> 1, entry.y >> 1) : null;
        if (ancestor) {
          const fallbackTex = this.createFallbackTileTexture(entry.z, entry.x, entry.y);
          this.attachTextureToEntry(entry, fallbackTex);
        } else {
          entry.status = 'error';
        }
        this.onTileUpdate();
      }
      this.pumpQueue();
    };

    const loadDirectImage = () => {
      if (this.forceOffline || !navigator.onLine) {
        handleFailure();
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => completeWithImage(img);
      img.onerror = handleFailure;
      img.src = url;
    };

    // Silently revalidate an already-displayed cached tile against online servers
    const silentRevalidateOnline = async (cachedSize: number) => {
      if (
        this.disposed ||
        this.forceOffline ||
        !navigator.onLine ||
        this.revalidatedSessionKeys.has(cacheBlobKey)
      ) {
        return;
      }
      this.revalidatedSessionKeys.add(cacheBlobKey);

      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(url, { mode: 'cors', signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) return;
        const freshBlob = await res.blob();
        if (freshBlob.size <= 64 || freshBlob.size === cachedSize) return;
        await writeCachedTileBlob(cacheBlobKey, freshBlob);
        if (this.disposed || gen !== this.layerGeneration || !this.cache.has(entry.key)) return;
        const freshImg = await this.decodeBlobToImage(freshBlob);
        if (freshImg) {
          completeWithImage(freshImg, false);
        }
      } catch {
        clearTimeout(timer);
      }
    };

    void (async () => {
      // 1. Offline-first: check cached IndexedDB/Cache API tile immediately and render as-is
      const cachedBlob = await readCachedTileBlob(cacheBlobKey);
      if (cachedBlob) {
        const img = await this.decodeBlobToImage(cachedBlob);
        if (img) {
          completeWithImage(img, true);
          // Silently check for fresher online data in background without delaying display
          void silentRevalidateOnline(cachedBlob.size);
          return;
        }
      }

      if (this.forceOffline || !navigator.onLine) {
        handleFailure();
        return;
      }

      // 2. Otherwise fetch from network and persist to IndexedDB with live byte progress
      const tileLabel = `Globe Z${entry.z} (${entry.x},${entry.y})`;
      const taskId = startNetworkTask(url, 'tiles', tileLabel);
      try {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 5500);
        const res = await fetch(url, { mode: 'cors', signal: ctrl.signal });
        window.clearTimeout(timer);
        if (res.ok) {
          const freshBlob = await readResponseBlobTracked(res, taskId, tileLabel);
          if (freshBlob.size > 64) {
            void writeCachedTileBlob(cacheBlobKey, freshBlob);
            this.revalidatedSessionKeys.add(cacheBlobKey);
            const img = await this.decodeBlobToImage(freshBlob);
            if (img) {
              completeWithImage(img, true);
              return;
            }
          }
        }
      } catch {
        // fallback below
      }

      const fetchedBlob = await fetchAndCacheTileBlob(url, cacheBlobKey, 5000);
      if (fetchedBlob) {
        completeNetworkTask(taskId, fetchedBlob.size, tileLabel);
        this.revalidatedSessionKeys.add(cacheBlobKey);
        const img = await this.decodeBlobToImage(fetchedBlob);
        if (img) {
          completeWithImage(img, true);
          return;
        }
      }
      failNetworkTask(taskId, 'Switching to direct image load');
      loadDirectImage();
    })();
  }

  private attachTextureToEntry(entry: TileEntry, texture: THREE.Texture): void {
    const radius =
      entry.z === BASE_ZOOM
        ? GLOBE_RADIUS * 0.999975
        : entry.z <= 6
          ? GLOBE_RADIUS * 0.999994
          : GLOBE_RADIUS;

    const { geometry, center } = buildSphericalTileGeometry(entry.z, entry.x, entry.y, radius);

    const material = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.9,
      metalness: 0.03,
      depthFunc: THREE.LessEqualDepth,
      polygonOffset: true,
      polygonOffsetFactor: -entry.z * 0.5,
      polygonOffsetUnits: -entry.z * 0.5,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(center);
    mesh.name = `Tile_${entry.key}`;
    mesh.renderOrder = entry.z;
    mesh.visible = entry.z === BASE_ZOOM;
    mesh.userData = { z: entry.z, x: entry.x, y: entry.y };

    entry.texture = texture;
    entry.mesh = mesh;
    entry.status = 'loaded';
    this.group.add(mesh);
  }

  private createFallbackTileTexture(z: number, x: number, y: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    // Prefer cropping loaded ancestor tile so uncached land squares never turn solid blue
    const ancestor = z > BASE_ZOOM ? this.getBestAncestorTile(z - 1, x >> 1, y >> 1) : null;
    if (ancestor) {
      const dz = z - ancestor.z;
      const scale = 1 << dz;
      const localX = x % scale;
      const localY = y % scale;
      const sw = ancestor.image.naturalWidth / scale;
      const sh = ancestor.image.naturalHeight / scale;
      ctx.drawImage(
        ancestor.image,
        localX * sw,
        localY * sh,
        sw,
        sh,
        0,
        0,
        128,
        128,
      );
    } else {
      // Leave fully transparent so the always-visible world map globe core shows through cleanly!
      ctx.clearRect(0, 0, 128, 128);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  private evictOldTiles(): void {
    if (this.cache.size <= MAX_CACHE_SIZE) return;

    const evictable: TileEntry[] = [];
    for (const entry of this.cache.values()) {
      if (entry.z > BASE_ZOOM && entry.status !== 'loading' && (!entry.mesh || !entry.mesh.visible)) {
        evictable.push(entry);
      }
    }

    evictable.sort((a, b) => a.lastUsedFrame - b.lastUsedFrame);

    let toRemove = this.cache.size - MAX_CACHE_SIZE;
    for (const entry of evictable) {
      if (toRemove <= 0) break;
      this.disposeEntry(entry);
      this.cache.delete(entry.key);
      toRemove--;
    }
  }

  private disposeEntry(entry: TileEntry): void {
    if (entry.mesh) {
      this.group.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      entry.mesh.material.dispose();
      entry.mesh = null;
    }
    if (entry.texture) {
      entry.texture.dispose();
      entry.texture = null;
    }
    entry.image = null;
  }

  public clearAllTiles(): void {
    for (const entry of this.cache.values()) {
      this.disposeEntry(entry);
    }
    this.cache.clear();
  }

  public dispose(): void {
    this.disposed = true;
    this.unregisterCacheReset();
    this.clearAllTiles();
  }
}
