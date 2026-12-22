import * as THREE from 'three';
import { OsmLayerConfig } from '../globe/osmLayers';
import { drawWorldMapRegionCrop } from '../globe/worldMapTexture';
import { localMetersToLatLon } from './elevationProvider';
import {
  computeCoveringTiles,
  getLoadedStreetTileImage,
  loadStreetTileImage,
  tileBoundsLocalMeters,
  TileImageLookup,
} from './streetTileUnderlay';

export interface LiveMapSurfaceProgress {
  loaded: number;
  total: number;
  loading: number;
  percent: number;
  activeLabel: string;
}

interface ActiveSurfaceTile {
  key: string;
  z: number;
  x: number;
  y: number;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  texture: THREE.Texture | null;
  hasOwnImage: boolean;
  lastUsedFrame: number;
  loading: boolean;
}

interface RingSpec {
  z: number;
  halfExtentM: number;
  y: number;
  renderOrder: number;
  polygonOffsetFactor: number;
  label: string;
}

const MAX_SURFACE_TILES = 96;

/**
 * Continuous, multi-resolution live OSM tile map plane in local floating-origin meters.
 * Lets the user drive directly on the real map road lines across the globe without
 * switching to a separate circular procedural world, blank square patch, or jumping position.
 */
export class LiveMapSurface {
  public readonly group = new THREE.Group();
  private layer: OsmLayerConfig;
  private maxAnisotropy: number;
  private tileLookup: TileImageLookup | null;
  private onUpdate: () => void;
  private forceOffline = false;
  private anchorLat = 10.5424;
  private anchorLon = 76.0278;
  private placeName = 'Map';

  private tiles = new Map<string, ActiveSurfaceTile>();
  private frameCounter = 0;
  private disposed = false;
  private layerGen = 0;
  private lastProgress: LiveMapSurfaceProgress = {
    loaded: 0,
    total: 0,
    loading: 0,
    percent: 100,
    activeLabel: 'Map ready',
  };

  private baseMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private baseCanvas: HTMLCanvasElement;
  private baseTex: THREE.CanvasTexture;
  private lastBaseLat = NaN;
  private lastBaseLon = NaN;
  private readonly sharedUnitPlane: THREE.PlaneGeometry;

  constructor(
    initialLayer: OsmLayerConfig,
    maxAnisotropy: number,
    tileLookup: TileImageLookup | null,
    onUpdate: () => void,
  ) {
    this.layer = initialLayer;
    this.maxAnisotropy = maxAnisotropy;
    this.tileLookup = tileLookup;
    this.onUpdate = onUpdate;
    this.group.name = 'LiveGlobeMapSurface';

    this.sharedUnitPlane = new THREE.PlaneGeometry(1, 1, 1, 1);
    this.sharedUnitPlane.rotateX(-Math.PI / 2);

    // Wide seamless world-map-backed horizon backing plane (NEVER solid blue or yellow!)
    this.baseCanvas = document.createElement('canvas');
    this.baseCanvas.width = 512;
    this.baseCanvas.height = 512;
    drawWorldMapRegionCrop(this.baseCanvas, this.anchorLat, this.anchorLon, 1.8);
    this.baseTex = new THREE.CanvasTexture(this.baseCanvas);
    this.baseTex.colorSpace = THREE.SRGBColorSpace;
    this.baseTex.wrapS = THREE.ClampToEdgeWrapping;
    this.baseTex.wrapT = THREE.ClampToEdgeWrapping;
    this.lastBaseLat = this.anchorLat;
    this.lastBaseLon = this.anchorLon;

    const baseGeom = new THREE.PlaneGeometry(64000, 64000, 1, 1);
    baseGeom.rotateX(-Math.PI / 2);
    const baseMat = new THREE.MeshStandardMaterial({
      map: this.baseTex,
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.02,
      depthWrite: true,
    });
    this.baseMesh = new THREE.Mesh(baseGeom, baseMat);
    this.baseMesh.position.y = -0.35;
    this.baseMesh.renderOrder = 0;
    this.baseMesh.receiveShadow = true;
    this.group.add(this.baseMesh);
  }

  private refreshBaseMapUnderlay(lat: number, lon: number, force = false): void {
    if (!force && !Number.isNaN(this.lastBaseLat)) {
      if (Math.abs(lat - this.lastBaseLat) < 0.08 && Math.abs(lon - this.lastBaseLon) < 0.08) {
        return;
      }
    }
    this.lastBaseLat = lat;
    this.lastBaseLon = lon;
    drawWorldMapRegionCrop(this.baseCanvas, lat, lon, 1.8);
    this.baseTex.needsUpdate = true;
  }

  public setAnchor(lat: number, lon: number, placeName?: string): void {
    this.anchorLat = lat;
    this.anchorLon = lon;
    if (placeName) this.placeName = placeName;
    this.refreshBaseMapUnderlay(lat, lon, true);
    this.repositionAllMeshes();
  }

  public setPlaceName(name: string): void {
    if (name && name.trim()) {
      this.placeName = name.trim();
    }
  }

  public setForceOffline(offline: boolean): void {
    this.forceOffline = offline;
  }

  public setLayer(next: OsmLayerConfig): void {
    if (this.layer.id === next.id) return;
    this.layer = next;
    this.layerGen += 1;
    this.refreshBaseMapUnderlay(this.anchorLat, this.anchorLon, true);
    this.clearTiles();
    this.onUpdate();
  }

  public getProgress(): LiveMapSurfaceProgress {
    return this.lastProgress;
  }

  private getRingsForDist(camDistMeters: number): RingSpec[] {
    const maxZ = this.layer.maxZoom;
    // Innermost crisp ring loads FIRST so roads under the vehicle appear immediately
    // without getting starved behind outer horizon tiles.
    const rings: RingSpec[] = [];

    if (camDistMeters <= 260 && maxZ >= 18) {
      rings.push({
        z: Math.min(18, maxZ),
        halfExtentM: 220,
        y: 0.0,
        renderOrder: 5,
        polygonOffsetFactor: -5,
        label: 'Street Detail',
      });
    }

    if (camDistMeters <= 950 && maxZ >= 17) {
      rings.push({
        z: Math.min(17, maxZ),
        halfExtentM: 480,
        y: -0.015,
        renderOrder: 4,
        polygonOffsetFactor: -4,
        label: 'Streets',
      });
    }

    if (camDistMeters <= 2400) {
      rings.push({
        z: Math.min(16, maxZ),
        halfExtentM: 950,
        y: -0.04,
        renderOrder: 3,
        polygonOffsetFactor: -3,
        label: 'Roads',
      });
    }

    rings.push(
      {
        z: Math.min(15, maxZ),
        halfExtentM: 2200,
        y: -0.08,
        renderOrder: 2,
        polygonOffsetFactor: -2,
        label: 'Town',
      },
      {
        z: Math.min(13, maxZ),
        halfExtentM: 9000,
        y: -0.14,
        renderOrder: 1,
        polygonOffsetFactor: -1,
        label: 'Region',
      },
      {
        z: Math.min(10, maxZ),
        halfExtentM: 26000,
        y: -0.22,
        renderOrder: 0,
        polygonOffsetFactor: 0,
        label: 'World',
      },
    );

    return rings;
  }

  private buildTileTexture(img: HTMLImageElement): THREE.Texture {
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = this.maxAnisotropy;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  private createAncestorCropTexture(z: number, x: number, y: number): THREE.CanvasTexture | null {
    const ancestor = z > 2 ? this.tileLookup?.getBestAncestorTile(z - 1, x >> 1, y >> 1) ?? null : null;
    if (!ancestor) return null;

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const dz = z - ancestor.z;
    const scale = 1 << dz;
    const localX = x % scale;
    const localY = y % scale;
    const sw = ancestor.image.naturalWidth / scale;
    const sh = ancestor.image.naturalHeight / scale;
    ctx.drawImage(ancestor.image, localX * sw, localY * sh, sw, sh, 0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  private positionMesh(tile: ActiveSurfaceTile, yLevel: number): void {
    const b = tileBoundsLocalMeters(tile.z, tile.x, tile.y, this.anchorLat, this.anchorLon);
    const w = Math.max(0.5, b.x1 - b.x0);
    const d = Math.max(0.5, b.z1 - b.z0);
    // Tiny overlap (+0.3%) prevents hairline seams between neighboring map tiles
    tile.mesh.scale.set(w * 1.003, 1, d * 1.003);
    tile.mesh.position.set((b.x0 + b.x1) * 0.5, yLevel, (b.z0 + b.z1) * 0.5);
  }

  private repositionAllMeshes(): void {
    for (const tile of this.tiles.values()) {
      this.positionMesh(tile, tile.mesh.position.y);
    }
    this.baseMesh.position.y = -0.35;
  }

  private ensureTile(ring: RingSpec, x: number, y: number, gen: number): ActiveSurfaceTile {
    const key = `${this.layer.id}/${ring.z}/${x}/${y}`;
    let entry = this.tiles.get(key);
    if (!entry) {
      const immediateImg = getLoadedStreetTileImage(this.layer, ring.z, x, y, this.tileLookup);
      let initialTex: THREE.Texture | null = null;
      let hasOwnImage = false;
      if (immediateImg) {
        initialTex = this.buildTileTexture(immediateImg);
        hasOwnImage = true;
      } else if (ring.z <= 15) {
        // Low-zoom outer/mid rings show ancestor crop instantly while fresh tiles stream in
        initialTex = this.createAncestorCropTexture(ring.z, x, y);
      }

      const mat = new THREE.MeshStandardMaterial({
        map: initialTex,
        color: initialTex ? 0xffffff : 0xdfe8df,
        roughness: 0.94,
        metalness: 0.02,
        transparent: !initialTex,
        opacity: initialTex ? 1 : 0,
        depthWrite: Boolean(initialTex),
        polygonOffset: true,
        polygonOffsetFactor: ring.polygonOffsetFactor,
        polygonOffsetUnits: ring.polygonOffsetFactor,
      });

      const mesh = new THREE.Mesh(this.sharedUnitPlane, mat);
      mesh.name = `MapTile_${ring.z}_${x}_${y}`;
      mesh.renderOrder = ring.renderOrder;
      mesh.receiveShadow = true;
      mesh.visible = Boolean(initialTex);

      entry = {
        key,
        z: ring.z,
        x,
        y,
        mesh,
        texture: initialTex,
        hasOwnImage,
        lastUsedFrame: this.frameCounter,
        loading: false,
      };
      this.positionMesh(entry, ring.y);
      this.group.add(mesh);
      this.tiles.set(key, entry);
    } else {
      entry.lastUsedFrame = this.frameCounter;
      entry.mesh.renderOrder = ring.renderOrder;
      entry.mesh.material.polygonOffsetFactor = ring.polygonOffsetFactor;
      entry.mesh.material.polygonOffsetUnits = ring.polygonOffsetFactor;
      entry.mesh.position.y = ring.y;
    }

    if (!entry.hasOwnImage && !entry.loading) {
      entry.loading = true;
      const tileRef = entry;
      const placeLabel = `${this.placeName} · ${ring.label}`;
      void loadStreetTileImage(
        this.layer,
        ring.z,
        x,
        y,
        this.forceOffline,
        () => {
          if (this.disposed || gen !== this.layerGen) return;
          const refreshed = getLoadedStreetTileImage(this.layer, ring.z, x, y, this.tileLookup);
          if (refreshed) {
            this.attachLoadedImage(tileRef, refreshed);
            this.onUpdate();
          }
        },
        placeLabel,
      ).then((img) => {
        tileRef.loading = false;
        if (this.disposed || gen !== this.layerGen || !this.tiles.has(tileRef.key)) return;
        if (img) {
          this.attachLoadedImage(tileRef, img);
          this.onUpdate();
        }
      });
    }

    return entry;
  }

  private attachLoadedImage(entry: ActiveSurfaceTile, img: HTMLImageElement): void {
    const oldTex = entry.texture;
    const nextTex = this.buildTileTexture(img);
    entry.texture = nextTex;
    entry.hasOwnImage = true;
    entry.mesh.material.map = nextTex;
    entry.mesh.material.color.setHex(0xffffff);
    entry.mesh.material.transparent = false;
    entry.mesh.material.opacity = 1;
    entry.mesh.material.depthWrite = true;
    entry.mesh.material.needsUpdate = true;
    entry.mesh.visible = true;
    oldTex?.dispose();
  }

  public update(
    focusLat: number,
    focusLon: number,
    focusX: number,
    focusZ: number,
    camDistMeters: number,
    headingRad = 0,
    speedMps = 0,
  ): LiveMapSurfaceProgress {
    if (this.disposed) return this.lastProgress;
    this.frameCounter += 1;
    this.baseMesh.position.set(focusX, -0.35, focusZ);
    this.refreshBaseMapUnderlay(focusLat, focusLon, false);

    const rings = this.getRingsForDist(camDistMeters);
    const gen = this.layerGen;
    let totalNeeded = 0;
    let loadedNeeded = 0;
    let loadingNeeded = 0;
    let activeZoomLoading = 0;
    let activeLabelLoading = '';

    const visibleKeys = new Set<string>();
    const fwdX = -Math.sin(headingRad);
    const fwdZ = -Math.cos(headingRad);

    for (const ring of rings) {
      const coords = computeCoveringTiles(focusLat, focusLon, ring.halfExtentM, ring.z);
      // Sort tiles closest to slightly-ahead point first so direction of travel fills crisply
      const leadBiasM = Math.min(ring.halfExtentM * 0.45, 95 + Math.abs(speedMps) * 14);
      const biasX = focusX + fwdX * leadBiasM;
      const biasZ = focusZ + fwdZ * leadBiasM;
      coords.sort((a, b) => {
        const ba = tileBoundsLocalMeters(ring.z, a.x, a.y, this.anchorLat, this.anchorLon);
        const bb = tileBoundsLocalMeters(ring.z, b.x, b.y, this.anchorLat, this.anchorLon);
        const da = Math.hypot((ba.x0 + ba.x1) * 0.5 - biasX, (ba.z0 + ba.z1) * 0.5 - biasZ);
        const db = Math.hypot((bb.x0 + bb.x1) * 0.5 - biasX, (bb.z0 + bb.z1) * 0.5 - biasZ);
        return da - db;
      });
      // Balanced ring caps keep browser HTTP slots & mobile GPU RAM safe while prioritizing roads under player
      const maxPerRing = ring.z <= 13 ? 6 : ring.z <= 16 ? 9 : 6;
      const slice = coords.length > maxPerRing ? coords.slice(0, maxPerRing) : coords;
      for (const c of slice) {
        const entry = this.ensureTile(ring, c.x, c.y, gen);
        visibleKeys.add(entry.key);
        totalNeeded += 1;
        if (entry.hasOwnImage) {
          loadedNeeded += 1;
        } else {
          loadingNeeded += 1;
          if (ring.z >= activeZoomLoading) {
            activeZoomLoading = ring.z;
            activeLabelLoading = `${this.placeName} · ${ring.label} (Z${ring.z})`;
          }
        }
      }
    }

    // Background directional preloading: only run once visible tiles finish loading
    // so ahead-preloading never steals bandwidth from the ground right under the vehicle.
    if (loadingNeeded === 0 && !this.forceOffline && navigator.onLine) {
      const lookAheadDist = Math.min(1800, Math.max(260, 260 + Math.abs(speedMps) * 28));
      const aheadGeo = localMetersToLatLon(
        focusX + fwdX * lookAheadDist,
        focusZ + fwdZ * lookAheadDist,
        this.anchorLat,
        this.anchorLon,
      );
      const preloadZ = Math.min(16, this.layer.maxZoom);
      const aheadTiles = computeCoveringTiles(aheadGeo.lat, aheadGeo.lon, 450, preloadZ).slice(0, 4);
      for (const at of aheadTiles) {
        const existingKey = `${this.layer.id}/${preloadZ}/${at.x}/${at.y}`;
        if (visibleKeys.has(existingKey) || this.tiles.has(existingKey)) continue;
        void loadStreetTileImage(
          this.layer,
          preloadZ,
          at.x,
          at.y,
          false,
          undefined,
          `${this.placeName} · Ahead Z${preloadZ}`,
        );
      }
    }

    for (const tile of this.tiles.values()) {
      tile.mesh.visible = visibleKeys.has(tile.key) && Boolean(tile.texture);
    }

    this.evictOldTiles();

    const percent = totalNeeded > 0 ? Math.round((loadedNeeded / totalNeeded) * 100) : 100;
    this.lastProgress = {
      loaded: loadedNeeded,
      total: totalNeeded,
      loading: loadingNeeded,
      percent,
      activeLabel: loadingNeeded > 0 ? activeLabelLoading : `${this.placeName} ready`,
    };
    return this.lastProgress;
  }

  private waterGridCache = new Map<string, Uint8Array>();

  /**
   * Samples the loaded high-resolution map tile underneath (worldX, worldZ)
   * using a cached 16x16 bitmask so trees/grass never spawn on blue seas, rivers, or backwaters.
   */
  public isWorldPointBlueWater(worldX: number, worldZ: number): boolean {
    if (this.disposed || this.tiles.size === 0) return false;
    // Pick highest-zoom loaded tile covering (worldX, worldZ)
    let bestTile: ActiveSurfaceTile | null = null;
    let bestBounds: { x0: number; z0: number; x1: number; z1: number } | null = null;
    for (const tile of this.tiles.values()) {
      if (!tile.hasOwnImage || !tile.texture?.image) continue;
      if (bestTile && tile.z < bestTile.z) continue;
      const b = tileBoundsLocalMeters(tile.z, tile.x, tile.y, this.anchorLat, this.anchorLon);
      if (worldX >= b.x0 && worldX <= b.x1 && worldZ >= b.z0 && worldZ <= b.z1) {
        bestTile = tile;
        bestBounds = b;
      }
    }
    if (!bestTile || !bestBounds) return false;

    let mask = this.waterGridCache.get(bestTile.key);
    if (!mask) {
      mask = new Uint8Array(256);
      try {
        const img = bestTile.texture!.image as HTMLImageElement;
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 16;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(img, 0, 0, 16, 16);
          const data = ctx.getImageData(0, 0, 16, 16).data;
          for (let i = 0; i < 256; i++) {
            const r = data[i * 4];
            const g = data[i * 4 + 1];
            const b = data[i * 4 + 2];
            // Matches OSM Carto, Humanitarian, Satellite ocean/river blues & teals
            const blueDom = b > r + 18 && b >= g - 8 && b > 95;
            const deepSea = b > 45 && b > r + 14 && g < 160 && r < 140;
            const osmWater = r >= 145 && r <= 198 && g >= 188 && g <= 232 && b >= 210 && b >= g + 4;
            mask[i] = blueDom || deepSea || osmWater ? 1 : 0;
          }
        }
      } catch {
        // Cross-origin fallback leaves mask clear
      }
      if (this.waterGridCache.size > 120) this.waterGridCache.clear();
      this.waterGridCache.set(bestTile.key, mask);
    }

    const u = Math.max(0, Math.min(0.999, (worldX - bestBounds.x0) / Math.max(0.01, bestBounds.x1 - bestBounds.x0)));
    const v = Math.max(0, Math.min(0.999, (worldZ - bestBounds.z0) / Math.max(0.01, bestBounds.z1 - bestBounds.z0)));
    const px = Math.floor(u * 16);
    const py = Math.floor(v * 16);
    return mask[py * 16 + px] === 1;
  }

  private evictOldTiles(): void {
    if (this.tiles.size <= MAX_SURFACE_TILES) return;
    const candidates = Array.from(this.tiles.values()).filter((t) => !t.mesh.visible && !t.loading);
    candidates.sort((a, b) => a.lastUsedFrame - b.lastUsedFrame);
    let excess = this.tiles.size - MAX_SURFACE_TILES;
    for (const t of candidates) {
      if (excess <= 0) break;
      this.group.remove(t.mesh);
      t.mesh.material.dispose();
      t.texture?.dispose();
      this.tiles.delete(t.key);
      excess -= 1;
    }
  }

  public clearTiles(): void {
    for (const t of this.tiles.values()) {
      this.group.remove(t.mesh);
      t.mesh.material.dispose();
      t.texture?.dispose();
    }
    this.tiles.clear();
    this.waterGridCache.clear();
  }

  public dispose(): void {
    this.disposed = true;
    this.clearTiles();
    this.sharedUnitPlane.dispose();
    this.baseMesh.geometry.dispose();
    this.baseMesh.material.dispose();
    this.baseTex.dispose();
  }
}
