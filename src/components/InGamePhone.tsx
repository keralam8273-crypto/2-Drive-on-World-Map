import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Car,
  CheckCircle2,
  Compass,
  Crosshair,
  Download,
  Gauge,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Plus,
  RotateCcw,
  Route,
  Search,
  Settings,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { LANDMARK_PRESETS, OsmLayerConfig, resolveTileUrl } from '../globe/osmLayers';
import { formatCoord, latDegToMercatorY } from '../globe/projection';
import {
  CachedPlaceRecord,
  CacheStats,
  getAvailableCachedPlaces,
  getLocationCacheKey,
  PackDownloadProgress,
  readCachedTileBlob,
  RegionPackOption,
} from '../street/offlineCache';
import { GraphicsQuality } from '../street/streetWorldBuilder';
import { VEHICLE_LIST, VehicleId } from '../street/vehicles/vehicleRegistry';

interface InGamePhoneProps {
  onClose: () => void;
  activeLayer: OsmLayerConfig;
  activeVehicleId: VehicleId;
  onSelectVehicle: (id: VehicleId) => void;
  onJumpToLocation: (
    lat: number,
    lon: number,
    altitudeRatio: number,
    showMarker: boolean,
    label: string,
    localLabel?: string,
  ) => void;
  onDownloadLocationPack: (
    location: RegionPackOption,
    packMb: number,
    onProgress: (prog: PackDownloadProgress) => void,
    signal?: AbortSignal,
  ) => Promise<boolean>;
  quality: GraphicsQuality;
  onChangeQuality: (q: GraphicsQuality) => void;
  audioMuted: boolean;
  onToggleAudioMuted: () => void;
  forceOffline: boolean;
  onToggleForceOffline: () => void;
  cacheStats: CacheStats | null;
  onOpenRegionSetup: () => void;
  onClearCache: () => void;
  onResetView: () => void;
  currentLat: number;
  currentLon: number;
  carHeadingDeg: number;
  carSpeedKmh: number;
  currentRoadName: string | null;
  currentLocalityName: string | null;
  currentRegionLabel: string | null;
  isCurrentStreetLoaded: boolean;
}

type PhoneTab = 'whereami' | 'garage' | 'gps' | 'settings';

interface SearchSuggestion {
  id: string;
  name: string;
  localLabel?: string;
  country: string;
  lat: number;
  lon: number;
  altitudeRatio: number;
  isCached: boolean;
}

interface NominatimSuggestion {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

function parseCoordinatePair(raw: string): { lat: number; lon: number } | null {
  const parts = raw
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -85 || lat > 85 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

function formatCompassDir(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

function mercatorYToLatDeg(yNorm: number): number {
  const n = Math.PI - 2 * Math.PI * yNorm;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

interface LivePhoneMapProps {
  activeLayer: OsmLayerConfig;
  playerLat: number;
  playerLon: number;
  headingDeg: number;
  forceOffline: boolean;
  cachedPlaces: CachedPlaceRecord[];
}

function LivePhoneMap({
  activeLayer,
  playerLat,
  playerLon,
  headingDeg,
  forceOffline,
  cachedPlaces,
}: LivePhoneMapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mapZoom, setMapZoom] = useState(16);
  const [followMe, setFollowMe] = useState(true);

  const playerRef = useRef({ lat: playerLat, lon: playerLon, heading: headingDeg });
  playerRef.current = { lat: playerLat, lon: playerLon, heading: headingDeg };

  const viewRef = useRef({ lat: playerLat, lon: playerLon, zoom: mapZoom, follow: followMe });
  viewRef.current.zoom = mapZoom;
  viewRef.current.follow = followMe;

  const smoothPlayerRef = useRef({ lat: playerLat, lon: playerLon, heading: headingDeg });
  const tileCacheRef = useRef<Map<string, HTMLImageElement | 'loading' | 'none'>>(new Map());
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const cachedPlacesRef = useRef(cachedPlaces);
  cachedPlacesRef.current = cachedPlaces;

  // Reset tile cache when base map style changes
  useEffect(() => {
    tileCacheRef.current.clear();
  }, [activeLayer.id]);

  const handleCenterOnMe = () => {
    setFollowMe(true);
    viewRef.current.follow = true;
    viewRef.current.lat = playerRef.current.lat;
    viewRef.current.lon = playerRef.current.lon;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let rafId = 0;
    let alive = true;

    const loadTile = (z: number, x: number, y: number) => {
      const key = `${activeLayer.id}/${z}/${x}/${y}`;
      const cache = tileCacheRef.current;
      if (cache.has(key)) return cache.get(key)!;
      cache.set(key, 'loading');

      void (async () => {
        try {
          const blob = await readCachedTileBlob(key);
          if (!alive) return;
          if (blob) {
            const url = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => {
              URL.revokeObjectURL(url);
              if (alive) cache.set(key, img);
            };
            img.onerror = () => {
              URL.revokeObjectURL(url);
              if (alive) cache.set(key, 'none');
            };
            img.src = url;
            return;
          }

          if (forceOffline || !navigator.onLine) {
            cache.set(key, 'none');
            return;
          }

          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            if (alive) cache.set(key, img);
          };
          img.onerror = () => {
            if (alive) cache.set(key, 'none');
          };
          img.src = resolveTileUrl(activeLayer, z, x, y);
        } catch {
          if (alive) cache.set(key, 'none');
        }
      })();

      return 'loading';
    };

    let prevTime = performance.now();

    const draw = (now: number) => {
      if (!alive) return;
      const dt = Math.min(0.08, Math.max(0.008, (now - prevTime) / 1000));
      prevTime = now;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 310;
      const cssH = canvas.clientHeight || 200;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      // Smoothly interpolate live vehicle position & heading
      const target = playerRef.current;
      const cur = smoothPlayerRef.current;
      const lerpAlpha = 1 - Math.exp(-12 * dt);
      cur.lat += (target.lat - cur.lat) * lerpAlpha;
      cur.lon += (target.lon - cur.lon) * lerpAlpha;
      const angleDiff = ((((target.heading - cur.heading) % 360) + 540) % 360) - 180;
      cur.heading = (cur.heading + angleDiff * lerpAlpha + 360) % 360;

      if (viewRef.current.follow) {
        viewRef.current.lat = cur.lat;
        viewRef.current.lon = cur.lon;
      }

      const z = viewRef.current.zoom;
      const n = Math.pow(2, z);
      const tilePx = 256;
      const centerWorldX = ((viewRef.current.lon + 180) / 360) * n * tilePx;
      const centerWorldY = latDegToMercatorY(viewRef.current.lat) * n * tilePx;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Clean dark cartographic grid background (never a plain blue placeholder box)
      ctx.fillStyle = '#0e1726';
      ctx.fillRect(0, 0, cssW, cssH);

      const minWorldX = centerWorldX - cssW * 0.5;
      const minWorldY = centerWorldY - cssH * 0.5;

      const minTx = Math.floor(minWorldX / tilePx);
      const maxTx = Math.floor((centerWorldX + cssW * 0.5) / tilePx);
      const minTy = Math.floor(minWorldY / tilePx);
      const maxTy = Math.floor((centerWorldY + cssH * 0.5) / tilePx);

      // Subtle reference grid underneath uncached tiles
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      for (let tx = minTx; tx <= maxTx + 1; tx++) {
        const sx = tx * tilePx - minWorldX;
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, cssH);
        ctx.stroke();
      }
      for (let ty = minTy; ty <= maxTy + 1; ty++) {
        const sy = ty * tilePx - minWorldY;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(cssW, sy);
        ctx.stroke();
      }

      for (let tx = minTx; tx <= maxTx; tx++) {
        for (let ty = minTy; ty <= maxTy; ty++) {
          if (ty < 0 || ty >= n) continue;
          const wrappedX = ((tx % n) + n) % n;
          const entry = loadTile(z, wrappedX, ty);
          if (entry && entry !== 'loading' && entry !== 'none') {
            const dx = Math.round(tx * tilePx - minWorldX);
            const dy = Math.round(ty * tilePx - minWorldY);
            ctx.drawImage(entry, dx, dy, tilePx, tilePx);
          }
        }
      }

      // Subtle dark vignette for crisp HUD contrast over bright cartography
      const vignette = ctx.createRadialGradient(
        cssW * 0.5,
        cssH * 0.5,
        Math.min(cssW, cssH) * 0.25,
        cssW * 0.5,
        cssH * 0.5,
        Math.max(cssW, cssH) * 0.72,
      );
      vignette.addColorStop(0, 'rgba(6, 9, 19, 0)');
      vignette.addColorStop(1, 'rgba(6, 9, 19, 0.36)');
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, cssW, cssH);

      // Nearby cached place pins
      for (const place of cachedPlacesRef.current) {
        const px = ((place.lon + 180) / 360) * n * tilePx - minWorldX;
        const py = latDegToMercatorY(place.lat) * n * tilePx - minWorldY;
        if (px < -20 || px > cssW + 20 || py < -20 || py > cssH + 20) continue;

        ctx.beginPath();
        ctx.arc(px, py, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#fbbf24';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#090e1a';
        ctx.stroke();

        ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(9, 14, 26, 0.85)';
        const tw = ctx.measureText(place.name).width;
        ctx.fillRect(px - tw * 0.5 - 4, py - 19, tw + 8, 13);
        ctx.fillStyle = '#fde68a';
        ctx.fillText(place.name, px, py - 9.5);
      }

      // Live Player Marker & Direction Arrow
      const playerPx = ((cur.lon + 180) / 360) * n * tilePx - minWorldX;
      const playerPy = latDegToMercatorY(cur.lat) * n * tilePx - minWorldY;
      const headingRad = (cur.heading * Math.PI) / 180;

      // Accuracy & position halo
      ctx.beginPath();
      ctx.arc(playerPx, playerPy, 15, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.fill();

      // Forward direction cone
      ctx.save();
      ctx.translate(playerPx, playerPy);
      ctx.rotate(headingRad);

      const coneGrad = ctx.createLinearGradient(0, 0, 0, -40);
      coneGrad.addColorStop(0, 'rgba(56, 189, 248, 0.55)');
      coneGrad.addColorStop(1, 'rgba(56, 189, 248, 0.0)');
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-15, -38);
      ctx.lineTo(15, -38);
      ctx.closePath();
      ctx.fillStyle = coneGrad;
      ctx.fill();

      // Crisp directional navigation arrow
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(8.5, 8);
      ctx.lineTo(0, 4);
      ctx.lineTo(-8.5, 8);
      ctx.closePath();
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.restore();
      ctx.restore();

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
    };
  }, [activeLayer, forceOffline]);

  return (
    <div className="relative rounded-2xl border border-white/15 bg-[#0e1726] overflow-hidden shadow-inner">
      <canvas
        ref={canvasRef}
        className="block w-full h-[210px] touch-none cursor-grab active:cursor-grabbing"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
        }}
        onPointerMove={(e) => {
          if (!dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.lastX;
          const dy = e.clientY - dragRef.current.lastY;
          dragRef.current.lastX = e.clientX;
          dragRef.current.lastY = e.clientY;
          if (Math.abs(dx) + Math.abs(dy) > 0.5) {
            setFollowMe(false);
            viewRef.current.follow = false;
            const n = Math.pow(2, viewRef.current.zoom);
            const totalPx = n * 256;
            const curWorldX = ((viewRef.current.lon + 180) / 360) * totalPx - dx;
            const curWorldY = latDegToMercatorY(viewRef.current.lat) * totalPx - dy;
            viewRef.current.lon = (curWorldX / totalPx) * 360 - 180;
            const normY = Math.max(0.001, Math.min(0.999, curWorldY / totalPx));
            viewRef.current.lat = mercatorYToLatDeg(normY);
          }
        }}
        onPointerUp={() => {
          dragRef.current.active = false;
        }}
        onPointerCancel={() => {
          dragRef.current.active = false;
        }}
      />

      {/* Top-Left Live Follow Status + North Compass Indicator */}
      <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5">
        <span className="rounded-lg border border-white/15 bg-[#060913]/88 px-2 py-1 text-[10px] font-semibold text-slate-200">
          Z{mapZoom} · N↑
        </span>
      </div>

      {/* Top-Right Zoom Controls */}
      <div className="absolute top-2 right-2 flex flex-col rounded-lg border border-white/15 bg-[#060913]/88 overflow-hidden shadow">
        <button
          type="button"
          onClick={() => setMapZoom((z) => Math.min(18, z + 1))}
          aria-label="Zoom in mini map"
          className="h-8 w-8 flex items-center justify-center text-slate-200 hover:bg-white/10 transition-colors"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <div className="h-px w-full bg-white/10" aria-hidden="true" />
        <button
          type="button"
          onClick={() => setMapZoom((z) => Math.max(13, z - 1))}
          aria-label="Zoom out mini map"
          className="h-8 w-8 flex items-center justify-center text-slate-200 hover:bg-white/10 transition-colors"
        >
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Bottom-Right Center on Me Button */}
      <button
        type="button"
        onClick={handleCenterOnMe}
        className={`absolute bottom-2 right-2 h-8 rounded-lg border px-2.5 text-[11px] font-semibold shadow-lg transition-colors flex items-center gap-1.5 ${
          followMe
            ? 'border-emerald-400/55 bg-[#060913]/90 text-emerald-300'
            : 'border-sky-400 bg-sky-500 text-slate-950 hover:bg-sky-400'
        }`}
      >
        <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Center on Me</span>
      </button>
    </div>
  );
}

export default function InGamePhone({
  onClose,
  activeLayer,
  activeVehicleId,
  onSelectVehicle,
  onJumpToLocation,
  onDownloadLocationPack,
  quality,
  onChangeQuality,
  audioMuted,
  onToggleAudioMuted,
  forceOffline,
  onToggleForceOffline,
  cacheStats,
  onOpenRegionSetup,
  onClearCache,
  onResetView,
  currentLat,
  currentLon,
  carHeadingDeg,
  carSpeedKmh,
  currentRoadName,
  currentLocalityName,
  currentRegionLabel,
  isCurrentStreetLoaded,
}: InGamePhoneProps) {
  const [tab, setTab] = useState<PhoneTab>('whereami');
  const [cacheJustCleared, setCacheJustCleared] = useState(false);

  // GPS state: cached-only list, live search suggestions, and download-before-open flow
  const [cachedPlaces, setCachedPlaces] = useState<CachedPlaceRecord[]>([]);
  const [cachedKeys, setCachedKeys] = useState<Set<string>>(() => new Set());
  const [loadingCachedList, setLoadingCachedList] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [remoteSuggestions, setRemoteSuggestions] = useState<SearchSuggestion[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);

  const [pendingDownload, setPendingDownload] = useState<SearchSuggestion | null>(null);
  const [downloadPackMb, setDownloadPackMb] = useState<number>(4);
  const [downloadingPlace, setDownloadingPlace] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<PackDownloadProgress | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);

  const cachedMbText = cacheStats
    ? `${(cacheStats.totalBytes / (1024 * 1024)).toFixed(1)} MB`
    : '0.0 MB';

  const isPlaceCached = useCallback(
    (lat: number, lon: number, keys: Set<string> = cachedKeys): boolean => {
      if (keys.has(getLocationCacheKey(lat, lon))) return true;
      if (isCurrentStreetLoaded && Math.hypot(lat - currentLat, lon - currentLon) < 0.0022) {
        return true;
      }
      return false;
    },
    [cachedKeys, currentLat, currentLon, isCurrentStreetLoaded],
  );

  const refreshCachedPlaces = useCallback(async () => {
    setLoadingCachedList(true);
    try {
      const { places, cachedKeys: keys } = await getAvailableCachedPlaces(
        currentLat,
        currentLon,
        currentRegionLabel,
        isCurrentStreetLoaded,
      );
      setCachedPlaces(places);
      setCachedKeys(keys);
    } finally {
      setLoadingCachedList(false);
    }
  }, [currentLat, currentLon, currentRegionLabel, isCurrentStreetLoaded]);

  useEffect(() => {
    if (tab === 'gps' || tab === 'whereami') {
      void refreshCachedPlaces();
    }
  }, [tab, cacheStats, refreshCachedPlaces]);

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
    };
  }, []);

  // Debounced OSM Nominatim live suggestions when typing a place name
  useEffect(() => {
    const q = searchQuery.trim();
    if (tab !== 'gps' || q.length < 2 || parseCoordinatePair(q) || forceOffline || !navigator.onLine) {
      setRemoteSuggestions([]);
      setSearchingRemote(false);
      return;
    }

    const ctrl = new AbortController();
    setSearchingRemote(true);
    const timer = window.setTimeout(async () => {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(q)}`;
        const res = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: ctrl.signal,
        });
        if (!res.ok) {
          setRemoteSuggestions([]);
          return;
        }
        const rows: NominatimSuggestion[] = await res.json();
        if (ctrl.signal.aborted) return;
        const mapped: SearchSuggestion[] = [];
        for (const item of rows) {
          const lat = parseFloat(item.lat);
          const lon = parseFloat(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const parts = item.display_name.split(',').map((s) => s.trim()).filter(Boolean);
          const name = parts[0] || item.display_name;
          const country = parts.slice(1, 3).join(', ') || 'OpenStreetMap';
          mapped.push({
            id: `osm-${item.place_id}`,
            name,
            country,
            lat,
            lon,
            altitudeRatio: 0.000048,
            isCached: isPlaceCached(lat, lon),
          });
        }
        setRemoteSuggestions(mapped);
      } catch {
        if (!ctrl.signal.aborted) {
          setRemoteSuggestions([]);
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setSearchingRemote(false);
        }
      }
    }, 300);

    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [searchQuery, tab, forceOffline, isPlaceCached]);

  const combinedSuggestions = useMemo<SearchSuggestion[]>(() => {
    const q = searchQuery.trim();
    if (!q) return [];

    const list: SearchSuggestion[] = [];
    const seen = new Set<string>();
    const addUnique = (entry: SearchSuggestion) => {
      const coordDup = list.some(
        (x) => Math.abs(x.lat - entry.lat) < 0.002 && Math.abs(x.lon - entry.lon) < 0.002,
      );
      if (seen.has(entry.id) || coordDup) return;
      seen.add(entry.id);
      list.push(entry);
    };

    const parsedCoords = parseCoordinatePair(q);
    if (parsedCoords) {
      addUnique({
        id: `coord-${parsedCoords.lat.toFixed(4)}-${parsedCoords.lon.toFixed(4)}`,
        name: `${parsedCoords.lat.toFixed(4)}, ${parsedCoords.lon.toFixed(4)}`,
        country: 'Direct Coordinates',
        lat: parsedCoords.lat,
        lon: parsedCoords.lon,
        altitudeRatio: 0.000048,
        isCached: isPlaceCached(parsedCoords.lat, parsedCoords.lon),
      });
    }

    const ql = q.toLowerCase();
    for (const c of cachedPlaces) {
      const hay = `${c.name} ${c.localLabel || ''} ${c.country}`.toLowerCase();
      if (hay.includes(ql)) {
        addUnique({
          id: c.id,
          name: c.name,
          localLabel: c.localLabel,
          country: c.country,
          lat: c.lat,
          lon: c.lon,
          altitudeRatio: c.altitudeRatio,
          isCached: true,
        });
      }
    }

    for (const preset of LANDMARK_PRESETS) {
      const hay = `${preset.name} ${preset.localLabel || ''} ${preset.country}`.toLowerCase();
      if (hay.includes(ql)) {
        addUnique({
          id: preset.id,
          name: preset.name,
          localLabel: preset.localLabel,
          country: preset.country,
          lat: preset.lat,
          lon: preset.lon,
          altitudeRatio: preset.altitudeRatio,
          isCached: isPlaceCached(preset.lat, preset.lon),
        });
      }
    }

    for (const rem of remoteSuggestions) {
      addUnique({
        ...rem,
        isCached: isPlaceCached(rem.lat, rem.lon),
      });
    }

    return list;
  }, [searchQuery, cachedPlaces, remoteSuggestions, isPlaceCached]);

  const jumpImmediately = (place: {
    name: string;
    localLabel?: string;
    country: string;
    lat: number;
    lon: number;
    altitudeRatio: number;
  }) => {
    const label = place.localLabel
      ? `${place.name} (${place.localLabel})`
      : `${place.name}, ${place.country}`;
    onJumpToLocation(place.lat, place.lon, place.altitudeRatio, true, label, place.localLabel);
    onClose();
  };

  const handleSelectSuggestion = (place: SearchSuggestion) => {
    if (isPlaceCached(place.lat, place.lon)) {
      jumpImmediately(place);
      return;
    }
    setDownloadError(null);
    setDownloadProgress(null);
    setPendingDownload(place);
  };

  const handleStartLocationDownload = async () => {
    if (!pendingDownload || downloadingPlace) return;
    if (forceOffline || !navigator.onLine) {
      setDownloadError('You are currently offline. Switch to Online OSM and connect to download this location first.');
      return;
    }

    downloadAbortRef.current?.abort();
    const ctrl = new AbortController();
    downloadAbortRef.current = ctrl;
    setDownloadingPlace(true);
    setDownloadError(null);

    const targetPlace = pendingDownload;
    const regionOpt: RegionPackOption = {
      id: targetPlace.id,
      country: targetPlace.country,
      name: targetPlace.name,
      localLabel: targetPlace.localLabel,
      lat: targetPlace.lat,
      lon: targetPlace.lon,
      altitudeRatio: targetPlace.altitudeRatio,
    };

    const ok = await onDownloadLocationPack(
      regionOpt,
      downloadPackMb,
      (prog) => {
        if (!ctrl.signal.aborted) {
          setDownloadProgress(prog);
        }
      },
      ctrl.signal,
    );

    if (ctrl.signal.aborted) {
      setDownloadingPlace(false);
      return;
    }

    setDownloadingPlace(false);
    if (ok) {
      await refreshCachedPlaces();
      setPendingDownload(null);
      setSearchQuery('');
      setRemoteSuggestions([]);
      jumpImmediately(targetPlace);
    } else {
      setDownloadError('Could not finish downloading map data. Please check your connection and try again.');
    }
  };

  const handleCancelDownloadPrompt = () => {
    downloadAbortRef.current?.abort();
    setDownloadingPlace(false);
    setDownloadProgress(null);
    setDownloadError(null);
    setPendingDownload(null);
  };

  const areaDisplay = currentLocalityName || currentRegionLabel || 'Open Area';
  const roadDisplay = currentRoadName || 'Open Ground / Off-Road';
  const compassText = `${formatCompassDir(carHeadingDeg)} · ${Math.round(carHeadingDeg)}°`;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center sm:justify-end bg-black/45 safe-hud-insets">
      <div
        role="dialog"
        aria-label="In-Game Smartphone Menu"
        className="w-full max-w-[360px] h-[min(590px,calc(100dvh-1.5rem))] rounded-[28px] border-2 border-slate-700/90 bg-[#090e1a] shadow-2xl flex flex-col overflow-hidden text-slate-100"
      >
        {/* Top Phone Speaker Notch & Status Header */}
        <div className="px-4 pt-3 pb-2.5 border-b border-white/10 bg-[#060913] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Smartphone className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold tracking-wide text-slate-100 truncate">
              TerraPhone
            </span>
          </div>
          <div className="h-1.5 w-14 rounded-full bg-slate-800 shrink-0" aria-hidden="true" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close smartphone menu"
            className="h-7 w-7 rounded-lg bg-white/8 hover:bg-white/15 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* App Body */}
        <div className="flex-1 overflow-y-auto thin-scroll p-3.5 space-y-2.5">
          {tab === 'whereami' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Where Am I · Live Map
                </h2>
                <span className="text-[11px] font-mono-tabular text-sky-300">
                  {compassText}
                </span>
              </div>

              <LivePhoneMap
                activeLayer={activeLayer}
                playerLat={currentLat}
                playerLon={currentLon}
                headingDeg={carHeadingDeg}
                forceOffline={forceOffline}
                cachedPlaces={cachedPlaces}
              />

              {/* Current Area, Road & Coordinates Readout */}
              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <MapPin className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Current Locality / Area
                    </div>
                    <div className="text-xs font-semibold text-white truncate mt-0.5">
                      {areaDisplay}
                    </div>
                  </div>
                </div>

                <div className="h-px bg-white/8" />

                <div className="flex items-start gap-2.5">
                  <Route className="h-4 w-4 text-sky-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Nearby Road
                    </div>
                    <div className="text-xs font-medium text-slate-100 truncate mt-0.5">
                      {roadDisplay}
                    </div>
                  </div>
                </div>

                <div className="h-px bg-white/8" />

                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Coordinates
                    </div>
                    <div className="text-xs font-mono-tabular text-emerald-300 mt-0.5">
                      {formatCoord(currentLat, 'N', 'S')}, {formatCoord(currentLon, 'E', 'W')}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Speed
                    </div>
                    <div className="text-xs font-mono-tabular text-slate-100 mt-0.5">
                      {carSpeedKmh} km/h
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'garage' && (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Garage · Switch Vehicle
                </h2>
                <span className="text-[11px] text-emerald-300 font-medium">Instant Swap</span>
              </div>
              <div className="space-y-2">
                {VEHICLE_LIST.map((v) => {
                  const selected = v.id === activeVehicleId;
                  const topKmh = Math.round(v.maxForwardSpeed * 3.6);
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        onSelectVehicle(v.id);
                      }}
                      className={`w-full text-left rounded-xl border p-2.5 transition-colors flex items-center gap-3 ${
                        selected
                          ? 'border-sky-400/75 bg-sky-500/15'
                          : 'border-white/10 bg-[#0d1527] hover:border-white/25 hover:bg-[#131d36]'
                      }`}
                    >
                      <div
                        className="h-10 w-10 rounded-lg shrink-0 flex items-center justify-center text-[11px] font-bold text-slate-950 shadow-inner"
                        style={{ backgroundColor: v.badgeColor }}
                      >
                        {v.shortName.slice(0, 5)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white truncate">{v.name}</span>
                          <span className="text-[10px] font-mono-tabular text-slate-300 shrink-0">
                            {topKmh} km/h
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">{v.tagline}</p>
                      </div>
                      {selected && (
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-sky-300 shrink-0">
                          Active
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {tab === 'gps' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  GPS · Locations
                </h2>
                <button
                  type="button"
                  onClick={() => setTab('whereami')}
                  className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 flex items-center gap-1"
                >
                  <LocateFixed className="h-3 w-3" aria-hidden="true" />
                  <span>Where Am I</span>
                </button>
              </div>

              {/* Compact Current Position Summary Bar */}
              <button
                type="button"
                onClick={() => setTab('whereami')}
                className="w-full text-left rounded-xl border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/15 px-3 py-2 transition-colors flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-sky-200 truncate">
                    {areaDisplay} · {roadDisplay}
                  </div>
                  <div className="text-[10px] font-mono-tabular text-slate-300 truncate">
                    {formatCoord(currentLat, 'N', 'S')}, {formatCoord(currentLon, 'E', 'W')} · {compassText}
                  </div>
                </div>
                <span className="text-[10px] font-semibold text-sky-300 shrink-0">Live Map</span>
              </button>

              {/* Search Input with Live Autocomplete Suggestions */}
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="phone-gps-search"
                  type="text"
                  disabled={downloadingPlace}
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (pendingDownload && !downloadingPlace) {
                      setPendingDownload(null);
                      setDownloadError(null);
                    }
                  }}
                  placeholder="Search town, landmark, or Lat, Lon..."
                  aria-label="Search places or coordinates"
                  className="h-10 w-full rounded-xl border border-white/15 bg-[#0d1527] pl-8 pr-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none disabled:opacity-60"
                />
                {searchQuery && !downloadingPlace && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setRemoteSuggestions([]);
                    }}
                    aria-label="Clear location search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {/* Download-First Prompt for Unloaded / Uncached Location */}
              {pendingDownload ? (
                <div className="rounded-xl border border-sky-400/45 bg-[#0d1527] p-3.5 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <Download className="h-4 w-4 text-sky-400 mt-0.5 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-white truncate">
                        {pendingDownload.localLabel
                          ? `${pendingDownload.name} · ${pendingDownload.localLabel}`
                          : pendingDownload.name}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {pendingDownload.country} ·{' '}
                        <span className="font-mono-tabular">
                          {pendingDownload.lat.toFixed(4)}, {pendingDownload.lon.toFixed(4)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] leading-relaxed text-slate-300">
                    This area is not cached locally yet. Download its map tiles, terrain &amp; 3D roads first so it opens cleanly without blank tiles.
                  </p>

                  {!downloadingPlace && (
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
                        <span>Area Pack Size</span>
                        <span className="font-mono-tabular text-sky-300">Up to {downloadPackMb} MB</span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[2, 4, 6].map((mb) => (
                          <button
                            key={mb}
                            type="button"
                            onClick={() => setDownloadPackMb(mb)}
                            className={`h-8 rounded-lg border text-xs font-medium transition-colors ${
                              downloadPackMb === mb
                                ? 'border-sky-400 bg-sky-500/20 text-white'
                                : 'border-white/10 bg-[#060913] text-slate-300 hover:border-white/25'
                            }`}
                          >
                            {mb} MB
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {downloadProgress && (
                    <div className="rounded-lg border border-white/10 bg-[#060913] p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        <span>
                          {downloadProgress.phase === 'processing'
                            ? 'Phase 2 · Local Processing'
                            : downloadProgress.phase === 'done'
                              ? 'Stored Locally'
                              : 'Phase 1 · Downloading'}
                        </span>
                        <span className="font-mono-tabular text-sky-300">
                          {(downloadProgress.downloadedBytes / (1024 * 1024)).toFixed(1)} MB
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-200 truncate">{downloadProgress.statusText}</div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full transition-all duration-150 ${
                            downloadProgress.phase === 'processing' ? 'bg-emerald-400' : 'bg-sky-400'
                          }`}
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round(
                                (downloadProgress.completedItems / Math.max(1, downloadProgress.totalItems)) *
                                  100,
                              ),
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {downloadError && (
                    <p className="text-[11px] leading-snug text-amber-300">{downloadError}</p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={handleCancelDownloadPrompt}
                      className="h-9 rounded-lg border border-white/15 bg-[#060913] px-3 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={downloadingPlace}
                      onClick={() => void handleStartLocationDownload()}
                      className="h-9 flex-1 rounded-lg bg-sky-500 px-3 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60 transition-colors flex items-center justify-center gap-1.5"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {downloadingPlace
                          ? downloadProgress?.phase === 'processing'
                            ? 'Processing...'
                            : 'Downloading...'
                          : `Download (~${downloadPackMb} MB) & Open`}
                      </span>
                    </button>
                  </div>
                </div>
              ) : searchQuery.trim().length > 0 ? (
                /* Autocomplete Suggestions List */
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
                    <span>Suggestions</span>
                    {searchingRemote && <span className="text-sky-300">Searching OSM...</span>}
                  </div>
                  {combinedSuggestions.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-[#0d1527] px-3 py-4 text-center text-xs text-slate-400">
                      {searchingRemote
                        ? 'Finding matching places...'
                        : 'No matching places found. Try another town or Lat, Lon.'}
                    </div>
                  ) : (
                    combinedSuggestions.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectSuggestion(item)}
                        className="w-full text-left rounded-xl border border-white/10 bg-[#0d1527] hover:border-sky-400/50 hover:bg-[#131d36] px-3 py-2.5 transition-colors flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {item.isCached ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                          ) : (
                            <Download className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-100 truncate">
                              {item.localLabel ? `${item.name} · ${item.localLabel}` : item.name}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">{item.country}</div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`text-[10px] font-semibold ${
                              item.isCached ? 'text-emerald-300' : 'text-sky-300'
                            }`}
                          >
                            {item.isCached ? 'Cached' : 'Download'}
                          </div>
                          <div className="text-[10px] font-mono-tabular text-slate-400">
                            {item.lat.toFixed(2)}, {item.lon.toFixed(2)}
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              ) : (
                /* Upfront List: Strictly Loaded / Browser-Cached Places Only */
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
                    <span>Loaded &amp; Cached Places</span>
                    <span className="font-mono-tabular">{cachedPlaces.length} saved</span>
                  </div>
                  {loadingCachedList ? (
                    <div className="rounded-xl border border-white/10 bg-[#0d1527] px-3 py-4 text-center text-xs text-slate-400">
                      Checking cached places...
                    </div>
                  ) : cachedPlaces.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-[#0d1527] px-3.5 py-4 space-y-1.5 text-center">
                      <Navigation className="h-4 w-4 text-sky-400 mx-auto" aria-hidden="true" />
                      <p className="text-xs font-medium text-slate-200">No cached locations yet</p>
                      <p className="text-[11px] leading-relaxed text-slate-400">
                        Search a place name above (such as Kadappuram or Arangadi) to download and save its map before driving there.
                      </p>
                    </div>
                  ) : (
                    cachedPlaces.map((city) => {
                      const isNearCurrent =
                        isCurrentStreetLoaded &&
                        Math.hypot(city.lat - currentLat, city.lon - currentLon) < 0.003;
                      return (
                        <button
                          key={city.id}
                          type="button"
                          onClick={() => jumpImmediately(city)}
                          className={`w-full text-left rounded-xl border px-3 py-2.5 transition-colors flex items-center justify-between gap-2 ${
                            isNearCurrent
                              ? 'border-emerald-400/50 bg-emerald-500/12 hover:bg-emerald-500/20'
                              : 'border-white/10 bg-[#0d1527] hover:border-sky-400/45 hover:bg-[#131d36]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <MapPin
                              className={`h-4 w-4 shrink-0 ${
                                isNearCurrent ? 'text-emerald-400' : 'text-sky-400'
                              }`}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-100 truncate">
                                {city.localLabel ? `${city.name} · ${city.localLabel}` : city.name}
                              </div>
                              <div className="text-[11px] text-slate-400 truncate">
                                {isNearCurrent ? 'Loaded now' : city.country}
                              </div>
                            </div>
                          </div>
                          <span className="text-[10px] font-mono-tabular text-slate-400 shrink-0">
                            {city.lat.toFixed(2)}, {city.lon.toFixed(2)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </>
          )}

          {tab === 'settings' && (
            <>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Graphics &amp; System
              </h2>

              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                    <Gauge className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>Quality &amp; Draw Distance</span>
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['low', 'medium', 'high'] as GraphicsQuality[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onChangeQuality(preset)}
                      className={`h-9 rounded-lg border text-xs font-semibold capitalize transition-colors ${
                        quality === preset
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-[#060913] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400">
                  {quality === 'low'
                    ? 'Mobile Zero-Lag: reduced foliage, lighter draw range, shadows off.'
                    : quality === 'high'
                      ? 'Maximum draw distance, crisp shadows, dense trees & AI traffic.'
                      : 'Balanced draw distance, shadows & traffic for smooth 60fps.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onToggleAudioMuted}
                  className={`h-11 rounded-xl border px-3 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    !audioMuted
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/10 bg-[#0d1527] text-slate-300 hover:text-white'
                  }`}
                >
                  {audioMuted ? (
                    <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  )}
                  <span>{audioMuted ? 'Sound Muted' : 'Audio On'}</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleForceOffline}
                  className={`h-11 rounded-xl border px-3 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    forceOffline
                      ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                      : 'border-white/10 bg-[#0d1527] text-slate-300 hover:text-white'
                  }`}
                >
                  {forceOffline ? (
                    <WifiOff className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  ) : (
                    <Wifi className="h-4 w-4 text-sky-400" aria-hidden="true" />
                  )}
                  <span>{forceOffline ? 'Offline 3D' : 'Online OSM'}</span>
                </button>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-medium">Stored Map Cache</span>
                  <span className="font-mono-tabular text-sky-300">{cachedMbText}</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenRegionSetup();
                  }}
                  className="w-full h-10 rounded-lg border border-sky-400/40 bg-sky-500/15 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 transition-colors flex items-center justify-center gap-1.5"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pre-Download Region Pack</span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClearCache();
                      setCachedPlaces([]);
                      setCachedKeys(new Set());
                      setCacheJustCleared(true);
                      window.setTimeout(() => setCacheJustCleared(false), 1600);
                    }}
                    className="h-10 rounded-lg border border-amber-400/35 bg-[#060913] text-xs font-medium text-amber-200 hover:bg-amber-500/15 transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{cacheJustCleared ? 'Cleared!' : 'Clear Cache'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onResetView();
                    }}
                    className="h-10 rounded-lg border border-white/15 bg-[#060913] text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reset World</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Bottom Phone App Dock */}
        <div className="grid grid-cols-4 border-t border-white/10 bg-[#060913] p-1.5 gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setTab('whereami')}
            className={`h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
              tab === 'whereami' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <LocateFixed className="h-4 w-4" aria-hidden="true" />
            <span>Where Am I</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('garage')}
            className={`h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
              tab === 'garage' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Car className="h-4 w-4" aria-hidden="true" />
            <span>Garage</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('gps')}
            className={`h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
              tab === 'gps' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Compass className="h-4 w-4" aria-hidden="true" />
            <span>GPS</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
              tab === 'settings' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
            <span>Settings</span>
          </button>
        </div>
      </div>
    </div>
  );
}
