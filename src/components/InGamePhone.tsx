import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BatteryCharging,
  BatteryMedium,
  Bot,
  Camera,
  Car,
  CheckCircle2,
  ChevronLeft,
  Cloud,
  CloudFog,
  CloudRain,
  Compass,
  Construction,
  Copy,
  Crosshair,
  Download,
  FileDown,
  FileText,
  Gauge,
  Globe2,
  Grid,
  Info,
  Layers,
  LocateFixed,
  MapPin,
  MessageSquare,
  Minus,
  Moon,
  Navigation,
  Palette,
  PhoneCall,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  Settings,
  ShieldAlert,
  Signal,
  Sliders,
  Smartphone,
  Sun,
  Sunrise,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import type { BackgroundDownloadJob } from '../App';
import { LANDMARK_PRESETS, OSM_LAYERS, OsmLayerConfig, resolveTileUrl } from '../globe/osmLayers';
import { formatCoord, latDegToMercatorY } from '../globe/projection';
import {
  AppLogEntry,
  clearAppLogs,
  getAppErrorCount,
  getAppLogs,
  subscribeAppLogs,
} from '../street/appLog';
import {
  CachedPlaceRecord,
  CacheStats,
  getAvailableCachedPlaces,
  getLocationCacheKey,
  readCachedTileBlob,
  RegionPackOption,
} from '../street/offlineCache';
import {
  estimateRegionDownload,
  GLOBAL_REGION_HIERARCHY,
  RegionScopeLevel,
  searchAdminSubdivisions,
  SubdivisionSearchResult,
} from '../street/regionHierarchy';
import { COUNTRY_ZONE_LABELS } from '../street/regionProfile';
import type {
  EnvironmentSettings,
  GeoNavDestination,
  PhoneSmsKind,
  PhoneSmsMessage,
  TimeOfDayMode,
  WeatherMode,
} from '../street/missionTypes';
import { GraphicsQuality } from '../street/streetWorldBuilder';
import { VehicleDispatchSnapshot } from '../street/vehicleDispatch';
import {
  DrivingSide,
  getSteeringModeForVehicle,
  getVehiclesForLocation,
  getVehicleSpec,
  getWheelStyleForVehicle,
  HeliControlMode,
  HornToneProfile,
  SteeringControlMode,
  SteeringSide,
  SteeringWheelStyle,
  VehicleControlSettings,
  VehicleId,
} from '../street/vehicles/vehicleRegistry';
import type { DriveCameraMode } from './GlobeCanvas';

export type PhoneAppId =
  | 'home'
  | 'other-apps'
  | 'crane'
  | 'call'
  | 'messages'
  | 'contacts'
  | 'drive'
  | 'vehicles'
  | 'whereami'
  | 'gps'
  | 'downloads'
  | 'weather'
  | 'mapstyle'
  | 'settings'
  | 'about';

interface InGamePhoneProps {
  onClose: () => void;
  initialApp?: PhoneAppId;
  activeLayer: OsmLayerConfig;
  onSelectLayer: (layer: OsmLayerConfig) => void;
  showGraticule: boolean;
  onToggleGraticule: () => void;
  showAtmosphere: boolean;
  onToggleAtmosphere: () => void;
  solarLighting: boolean;
  onToggleSolarLighting: () => void;
  environment: EnvironmentSettings;
  onChangeEnvironment: (next: EnvironmentSettings) => void;
  autoSpin: boolean;
  onToggleAutoSpin: () => void;
  driveMode: boolean;
  autoDriveEnabled?: boolean;
  onToggleAutoDrive?: () => void;
  onToggleDriveMode: () => void;
  driveCameraMode: DriveCameraMode;
  onCycleDriveCamera: () => void;
  followCar: boolean;
  onToggleFollowCar: () => void;
  onRecenterCar: () => void;
  onCraneRelocate: () => void;
  onHorn: () => void;
  onEnterVehicle: () => void;
  activeVehicleId: VehicleId;
  onSelectVehicleDirect?: (id: VehicleId) => void;
  onRequestDispatchVehicle: (id: VehicleId) => void;
  dispatchState: VehicleDispatchSnapshot;
  vehicleControlSettings: VehicleControlSettings;
  onUpdateVehicleControlSettings: (next: VehicleControlSettings) => void;
  onJumpToLocation: (
    lat: number,
    lon: number,
    altitudeRatio: number,
    showMarker: boolean,
    label: string,
    localLabel?: string,
  ) => void;
  bgDownloads: BackgroundDownloadJob[];
  onStartLocationPackDownload: (
    location: RegionPackOption,
    packMb: number,
    scopeLevel?: RegionScopeLevel,
  ) => Promise<boolean>;
  onCancelDownloadJob: (jobId?: string) => void;
  onAcknowledgeDownloadJob: (jobId: string) => void;
  onDismissDownloadJob: (jobId?: string) => void;
  onExportRegionBundle: (regionName: string, lat?: number, lon?: number) => Promise<{ exportedChunks: number; bytes: number }>;
  quality: GraphicsQuality;
  onChangeQuality: (q: GraphicsQuality) => void;
  audioMuted: boolean;
  onToggleAudioMuted: () => void;
  forceOffline: boolean;
  onToggleForceOffline: () => void;
  cacheStats: CacheStats | null;
  onClearCache: () => void;
  onRefreshCurrentSpot: () => void;
  onResetView: () => void;
  currentLat: number;
  currentLon: number;
  carHeadingDeg: number;
  carSpeedKmh: number;
  currentRoadName: string | null;
  currentLocalityName: string | null;
  currentRegionLabel: string | null;
  stateName?: string | null;
  countryName?: string | null;
  elevationSource?: 'terrarium' | 'procedural' | null;
  sensorAlert?: string | null;
  isCurrentStreetLoaded: boolean;
  viewMode: 'orbital' | 'street';
  phoneMessages?: PhoneSmsMessage[];
  onPhoneMessage?: (msg: { sender: string; title: string; body: string; kind: PhoneSmsKind }) => void;
  onClearPhoneMessages?: () => void;
  onMarkMessagesRead?: () => void;
  gamePaused?: boolean;
  onTogglePause?: () => void;
  onQuitGame?: () => void;
  onNavigateToGeo?: (dest: GeoNavDestination) => void;
}

interface LiveWeatherState {
  tempC: number;
  windKmh: number;
  label: string;
  kind: 'sun' | 'cloud' | 'rain';
}

const WEATHER_CELL_CACHE = new Map<string, LiveWeatherState>();

function decodeWmoCode(code: number): { label: string; kind: 'sun' | 'cloud' | 'rain' } {
  if (code === 0) return { label: 'Clear Sky', kind: 'sun' };
  if (code <= 3) return { label: 'Partly Cloudy', kind: 'cloud' };
  if (code <= 48) return { label: 'Misty / Fog', kind: 'cloud' };
  if (code <= 67) return { label: 'Rain', kind: 'rain' };
  if (code <= 77) return { label: 'Snow', kind: 'cloud' };
  if (code <= 82) return { label: 'Showers', kind: 'rain' };
  return { label: 'Thunderstorm', kind: 'rain' };
}

function getVehicleEmoji(id: VehicleId): string {
  switch (id) {
    case 'helicopter':
      return '🚁';
    case 'airplane':
      return '✈️';
    case 'fighter-jet':
      return '🛩️';
    case 'supersonic-jet':
      return '⚡';
    case 'rocket':
      return '🚀';
    case 'ship':
      return '🚢';
    case 'train':
      return '🚂';
    case 'car':
      return '🚗';
    case 'suv-jeep':
      return '🚙';
    case 'supercar':
      return '🏎️';
    case 'motorbike':
      return '🏍️';
    case 'ksrtc-bus':
    case 'local-bus':
    case 'double-decker':
      return '🚌';
    case 'autorickshaw':
    case 'tuk-tuk':
      return '🛺';
    case 'tanker':
    case 'lorry':
      return '🚛';
    case 'tractor':
      return '🚜';
    case 'jcb':
      return '🏗️';
    case 'pickup':
    case 'kei-van':
      return '🛻';
    case 'london-cab':
    case 'nyc-taxi':
    case 'jdm-taxi':
      return '🚕';
    default:
      return '🚘';
  }
}

const CONTACT_NAMES = [
  'Arjun Nair',
  'Meera Menon',
  'Rafi K.',
  'Suresh Babu',
  'Ananya S.',
  'Faisal V.',
  'Kiran Dev',
  'Neha Rao',
  'Devika P.',
  'Haris M.',
  'Samir K.',
  'Lakshmi N.',
];

function getCountryDialPrefix(zone: string): string {
  switch (zone) {
    case 'india':
      return '+91';
    case 'uk':
      return '+44';
    case 'usa':
      return '+1';
    case 'japan':
      return '+81';
    case 'thailand':
      return '+66';
    default:
      return '+49';
  }
}

function buildRandomPhone(zone: string, seed: number): string {
  const prefix = getCountryDialPrefix(zone);
  const a = 91000 + ((seed * 4827) % 8999);
  const b = 10000 + ((seed * 7919 + 1234) % 89999);
  return `${prefix} ${a} ${b}`;
}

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

const PAINT_SWATCHES = [
  { label: 'Default', hex: '' },
  { label: 'Crimson', hex: '#dc2626' },
  { label: 'Ocean', hex: '#0284c7' },
  { label: 'Emerald', hex: '#059669' },
  { label: 'Gold', hex: '#eab308' },
  { label: 'Obsidian', hex: '#1e293b' },
  { label: 'Pearl', hex: '#f1f5f9' },
  { label: 'Sunset', hex: '#f97316' },
];

const STEERING_MODE_OPTIONS: { id: SteeringControlMode; label: string }[] = [
  { id: 'wheel', label: 'Wheel' },
  { id: 'buttons', label: 'Buttons' },
  { id: 'slider', label: 'Slider' },
  { id: 'tilt', label: 'Phone Tilt' },
  { id: 'joystick', label: 'Joystick' },
];

const WHEEL_STYLE_OPTIONS: { id: SteeringWheelStyle; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'classic', label: 'Classic' },
  { id: 'sport', label: 'Sport' },
  { id: 'bus', label: 'Bus / 4-Spoke' },
  { id: 'handlebar', label: 'Handlebar' },
  { id: 'yoke', label: 'Yoke' },
];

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

      ctx.fillStyle = '#0e1726';
      ctx.fillRect(0, 0, cssW, cssH);

      const minWorldX = centerWorldX - cssW * 0.5;
      const minWorldY = centerWorldY - cssH * 0.5;

      const minTx = Math.floor(minWorldX / tilePx);
      const maxTx = Math.floor((centerWorldX + cssW * 0.5) / tilePx);
      const minTy = Math.floor(minWorldY / tilePx);
      const maxTy = Math.floor((centerWorldY + cssH * 0.5) / tilePx);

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
      }

      const playerPx = ((cur.lon + 180) / 360) * n * tilePx - minWorldX;
      const playerPy = latDegToMercatorY(cur.lat) * n * tilePx - minWorldY;
      const headingRad = (cur.heading * Math.PI) / 180;

      ctx.beginPath();
      ctx.arc(playerPx, playerPy, 15, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.fill();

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
        className="block w-full h-[200px] touch-none cursor-grab active:cursor-grabbing"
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

      <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1.5">
        <span className="rounded-lg border border-white/15 bg-[#060913]/88 px-2 py-1 text-[10px] font-semibold text-slate-200">
          Z{mapZoom} · N↑
        </span>
      </div>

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
  initialApp = 'home',
  activeLayer,
  onSelectLayer,
  showGraticule,
  onToggleGraticule,
  showAtmosphere,
  onToggleAtmosphere,
  solarLighting,
  onToggleSolarLighting,
  environment,
  onChangeEnvironment,
  autoSpin,
  onToggleAutoSpin,
  driveMode,
  autoDriveEnabled = false,
  onToggleAutoDrive,
  onToggleDriveMode,
  driveCameraMode,
  onCycleDriveCamera,
  followCar,
  onToggleFollowCar,
  onRecenterCar,
  onCraneRelocate,
  onHorn,
  onEnterVehicle,
  activeVehicleId,
  onSelectVehicleDirect,
  onRequestDispatchVehicle,
  dispatchState,
  vehicleControlSettings,
  onUpdateVehicleControlSettings,
  onJumpToLocation,
  bgDownloads,
  onStartLocationPackDownload,
  onCancelDownloadJob,
  onAcknowledgeDownloadJob,
  onDismissDownloadJob,
  onExportRegionBundle,
  quality,
  onChangeQuality,
  audioMuted,
  onToggleAudioMuted,
  forceOffline,
  onToggleForceOffline,
  cacheStats,
  onClearCache,
  onRefreshCurrentSpot,
  onResetView,
  currentLat,
  currentLon,
  carHeadingDeg,
  carSpeedKmh,
  currentRoadName,
  currentLocalityName,
  currentRegionLabel,
  stateName,
  countryName,
  elevationSource,
  sensorAlert,
  isCurrentStreetLoaded,
  viewMode,
  phoneMessages = [],
  onPhoneMessage,
  onClearPhoneMessages,
  onMarkMessagesRead,
  gamePaused = false,
  onTogglePause,
  onQuitGame,
  onNavigateToGeo,
}: InGamePhoneProps) {
  const [activeApp, setActiveApp] = useState<PhoneAppId>(initialApp);
  const [nowTime, setNowTime] = useState<Date>(() => new Date());
  const [batteryPct, setBatteryPct] = useState<number>(92);
  const [batteryCharging, setBatteryCharging] = useState<boolean>(false);
  const [liveWeather, setLiveWeather] = useState<LiveWeatherState | null>(null);
  const [weatherStatus, setWeatherStatus] = useState<'loading' | 'ready' | 'offline'>('loading');
  const [cacheJustCleared, setCacheJustCleared] = useState(false);
  const [spotRefreshedFeedback, setSpotRefreshedFeedback] = useState(false);
  const [craneFeedback, setCraneFeedback] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [logCopied, setLogCopied] = useState(false);
  const [logs, setLogs] = useState<AppLogEntry[]>(() => getAppLogs());
  const [errorCount, setErrorCount] = useState<number>(() => getAppErrorCount());
  const [dispatchSms, setDispatchSms] = useState<{
    vehicleId: VehicleId;
    vehicleName: string;
    area: string;
    road: string;
  } | null>(null);
  const [activeCall, setActiveCall] = useState<{
    vehicleId: VehicleId;
    vehicleName: string;
    phone: string;
    emoji: string;
    phase: 'ringing' | 'missed';
    seconds: number;
  } | null>(null);
  const [missedCalls, setMissedCalls] = useState<
    { id: string; vehicleName: string; phone: string; emoji: string; timeLabel: string }[]
  >([]);
  const [floatingPhoneSms, setFloatingPhoneSms] = useState<PhoneSmsMessage | null>(null);
  const [highlightedSmsId, setHighlightedSmsId] = useState<string | null>(null);
  const lastPhoneSmsIdRef = useRef<string | null>(phoneMessages[0]?.id ?? null);
  const callTimersRef = useRef<number[]>([]);

  const clearCallTimers = useCallback(() => {
    for (const id of callTimersRef.current) window.clearTimeout(id);
    callTimersRef.current = [];
  }, []);

  useEffect(() => () => clearCallTimers(), [clearCallTimers]);

  // Subtle Web Audio ring tone for outgoing vehicle call
  const playRingTone = useCallback(() => {
    if (audioMuted || typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const gain = ctx.createGain();
      oscA.type = 'sine';
      oscB.type = 'sine';
      oscA.frequency.value = 440;
      oscB.frequency.value = 480;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.055, now + 0.04);
      gain.gain.setValueAtTime(0.055, now + 0.45);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
      oscA.connect(gain);
      oscB.connect(gain);
      gain.connect(ctx.destination);
      oscA.start(now);
      oscB.start(now);
      oscA.stop(now + 0.56);
      oscB.stop(now + 0.56);
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 750);
    } catch {
      // ignore audio autoplay restrictions
    }
  }, [audioMuted]);

  // Detect any newly arrived SMS while phone is open & pop floating banner inside phone top
  useEffect(() => {
    const newest = phoneMessages[0];
    if (!newest || newest.id === lastPhoneSmsIdRef.current) return;
    lastPhoneSmsIdRef.current = newest.id;
    setFloatingPhoneSms(newest);
    const t = window.setTimeout(() => {
      setFloatingPhoneSms((cur) => (cur?.id === newest.id ? null : cur));
    }, 6200);
    return () => window.clearTimeout(t);
  }, [phoneMessages]);

  useEffect(() => {
    if (activeApp === 'messages') {
      onMarkMessagesRead?.();
    }
  }, [activeApp, onMarkMessagesRead]);

  // GPS Places search state
  const [cachedPlaces, setCachedPlaces] = useState<CachedPlaceRecord[]>([]);
  const [cachedKeys, setCachedKeys] = useState<Set<string>>(() => new Set());
  const [loadingCachedList, setLoadingCachedList] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [remoteSuggestions, setRemoteSuggestions] = useState<SearchSuggestion[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);

  // Hierarchical Downloads App state
  const [selCountryId, setSelCountryId] = useState<string>(GLOBAL_REGION_HIERARCHY[0].id);
  const [selStateId, setSelStateId] = useState<string>(GLOBAL_REGION_HIERARCHY[0].states[0].id);
  const [selDistrictId, setSelDistrictId] = useState<string>(
    GLOBAL_REGION_HIERARCHY[0].states[0].districts[0].id,
  );
  const [selWardId, setSelWardId] = useState<string>(
    GLOBAL_REGION_HIERARCHY[0].states[0].districts[0].wards[0].id,
  );
  const [dlScope, setDlScope] = useState<RegionScopeLevel>('ward');
  const [dlCustomQuery, setDlCustomQuery] = useState('');
  const [dlCustomResults, setDlCustomResults] = useState<SubdivisionSearchResult[]>([]);
  const [dlSearching, setDlSearching] = useState(false);
  const [dlCustomTarget, setDlCustomTarget] = useState<SubdivisionSearchResult | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  useEffect(() => {
    return subscribeAppLogs(() => {
      setLogs(getAppLogs());
      setErrorCount(getAppErrorCount());
    });
  }, []);

  // Real live clock updater
  useEffect(() => {
    const id = window.setInterval(() => setNowTime(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  // Read device battery status when browser exposes it
  useEffect(() => {
    const nav = navigator as unknown as {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener: (ev: string, fn: () => void) => void;
      }>;
    };
    if (typeof nav.getBattery !== 'function') return;
    let alive = true;
    void nav.getBattery().then((bat) => {
      if (!alive) return;
      const sync = () => {
        if (!alive) return;
        setBatteryPct(Math.round(bat.level * 100));
        setBatteryCharging(bat.charging);
      };
      sync();
      bat.addEventListener('levelchange', sync);
      bat.addEventListener('chargingchange', sync);
    }).catch(() => {
      // ignore unsupported battery API errors
    });
    return () => {
      alive = false;
    };
  }, []);

  // Real live Weather via Open-Meteo (free, zero API key required)
  useEffect(() => {
    const cellKey = `${Math.round(currentLat * 20)}:${Math.round(currentLon * 20)}`;
    const cached = WEATHER_CELL_CACHE.get(cellKey);
    if (cached) {
      setLiveWeather(cached);
      setWeatherStatus('ready');
      return;
    }
    if (forceOffline || !navigator.onLine) {
      setWeatherStatus('offline');
      return;
    }
    const ctrl = new AbortController();
    setWeatherStatus('loading');
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${currentLat.toFixed(3)}&longitude=${currentLon.toFixed(3)}&current=temperature_2m,weather_code,wind_speed_10m`;
    void fetch(url, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { current?: { temperature_2m: number; weather_code: number; wind_speed_10m: number } } | null) => {
        if (ctrl.signal.aborted || !json?.current) {
          if (!ctrl.signal.aborted) setWeatherStatus('offline');
          return;
        }
        const meta = decodeWmoCode(json.current.weather_code);
        const w: LiveWeatherState = {
          tempC: Math.round(json.current.temperature_2m),
          windKmh: Math.round(json.current.wind_speed_10m),
          label: meta.label,
          kind: meta.kind,
        };
        WEATHER_CELL_CACHE.set(cellKey, w);
        setLiveWeather(w);
        setWeatherStatus('ready');
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setWeatherStatus('offline');
      });
    return () => ctrl.abort();
  }, [currentLat, currentLon, forceOffline]);

  const regionalFleet = useMemo(() => getVehiclesForLocation(currentLat, currentLon), [currentLat, currentLon]);
  const vehicleContacts = useMemo(() => {
    return regionalFleet.vehicles.map((v, idx) => {
      const name = CONTACT_NAMES[idx % CONTACT_NAMES.length];
      return {
        spec: v,
        driverName: name,
        phone: buildRandomPhone(regionalFleet.zone, idx + 1 + Math.round(Math.abs(currentLat + currentLon))),
        emoji: getVehicleEmoji(v.id),
      };
    });
  }, [regionalFleet, currentLat, currentLon]);
  const cachedMbText = cacheStats ? `${(cacheStats.totalBytes / (1024 * 1024)).toFixed(1)} MB` : '0.0 MB';
  const activeJobsCount = bgDownloads.filter((j) => j.status === 'downloading').length;

  const selCountry = useMemo(
    () => GLOBAL_REGION_HIERARCHY.find((c) => c.id === selCountryId) || GLOBAL_REGION_HIERARCHY[0],
    [selCountryId],
  );
  const selState = useMemo(
    () => selCountry.states.find((s) => s.id === selStateId) || selCountry.states[0],
    [selCountry, selStateId],
  );
  const selDistrict = useMemo(
    () => selState?.districts.find((d) => d.id === selDistrictId) || selState?.districts[0],
    [selState, selDistrictId],
  );
  const selWard = useMemo(
    () => selDistrict?.wards.find((w) => w.id === selWardId) || selDistrict?.wards[0],
    [selDistrict, selWardId],
  );

  const selectedDownloadTarget = useMemo(() => {
    if (dlCustomTarget) {
      return {
        opt: {
          id: dlCustomTarget.id,
          country: selCountry.name,
          name: dlCustomTarget.name,
          lat: dlCustomTarget.lat,
          lon: dlCustomTarget.lon,
          altitudeRatio: 0.000048,
        } satisfies RegionPackOption,
        scope: dlCustomTarget.scopeLevel,
        estimate: estimateRegionDownload(dlCustomTarget.scopeLevel, 6),
      };
    }

    if (dlScope === 'country') {
      return {
        opt: {
          id: selCountry.id,
          country: selCountry.name,
          name: `${selCountry.name} (Country Pack)`,
          lat: selCountry.lat,
          lon: selCountry.lon,
          altitudeRatio: 0.00005,
        } satisfies RegionPackOption,
        scope: 'country' as RegionScopeLevel,
        estimate: estimateRegionDownload('country', selCountry.defaultPackMb),
      };
    }
    if (dlScope === 'state' && selState) {
      return {
        opt: {
          id: selState.id,
          country: selCountry.name,
          name: `${selState.name} (State Pack)`,
          lat: selState.lat,
          lon: selState.lon,
          altitudeRatio: 0.000048,
        } satisfies RegionPackOption,
        scope: 'state' as RegionScopeLevel,
        estimate: estimateRegionDownload('state', 10),
      };
    }
    if (dlScope === 'district' && selDistrict) {
      return {
        opt: {
          id: selDistrict.id,
          country: selCountry.name,
          name: `${selDistrict.name} (District)`,
          lat: selDistrict.lat,
          lon: selDistrict.lon,
          altitudeRatio: 0.000048,
        } satisfies RegionPackOption,
        scope: 'district' as RegionScopeLevel,
        estimate: estimateRegionDownload('district', 6),
      };
    }
    const wardNode = selWard ?? {
      id: selCountry.id,
      name: selCountry.name,
      lat: selCountry.lat,
      lon: selCountry.lon,
    };
    return {
      opt: {
        id: wardNode.id,
        country: selCountry.name,
        name: wardNode.name,
        localLabel: 'localLabel' in wardNode ? wardNode.localLabel : undefined,
        lat: wardNode.lat,
        lon: wardNode.lon,
        altitudeRatio: 0.000048,
      } satisfies RegionPackOption,
      scope: 'ward' as RegionScopeLevel,
      estimate: estimateRegionDownload('ward', 4),
    };
  }, [dlCustomTarget, dlScope, selCountry, selDistrict, selState, selWard]);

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
    if (activeApp === 'gps' || activeApp === 'whereami' || activeApp === 'downloads') {
      void refreshCachedPlaces();
    }
  }, [activeApp, cacheStats, bgDownloads, refreshCachedPlaces]);

  // Nominatim search for GPS app
  useEffect(() => {
    const q = searchQuery.trim();
    if (activeApp !== 'gps' || q.length < 2 || parseCoordinatePair(q) || forceOffline || !navigator.onLine) {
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
        if (!ctrl.signal.aborted) setRemoteSuggestions([]);
      } finally {
        if (!ctrl.signal.aborted) setSearchingRemote(false);
      }
    }, 300);

    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [searchQuery, activeApp, forceOffline, isPlaceCached]);

  // Nominatim search for Downloads subdivision filter
  useEffect(() => {
    const q = dlCustomQuery.trim();
    if (activeApp !== 'downloads' || q.length < 2 || forceOffline || !navigator.onLine) {
      setDlCustomResults([]);
      setDlSearching(false);
      return;
    }
    setDlSearching(true);
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchAdminSubdivisions(q, selCountry.code);
        if (!cancelled) setDlCustomResults(res);
      } catch {
        if (!cancelled) setDlCustomResults([]);
      } finally {
        if (!cancelled) setDlSearching(false);
      }
    }, 340);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [dlCustomQuery, activeApp, selCountry.code, forceOffline]);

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

  const areaDisplay = currentLocalityName || currentRegionLabel || 'Open Area';
  const roadDisplay = currentRoadName || 'Open Ground / Off-Road';

  const startVehicleCall = useCallback(
    (vehicleId: VehicleId, vehicleName: string, phoneNumber?: string) => {
      clearCallTimers();
      const dial = phoneNumber || buildRandomPhone(regionalFleet.zone, vehicleName.length + 7);
      const emoji = getVehicleEmoji(vehicleId);
      setActiveCall({ vehicleId, vehicleName, phone: dial, emoji, phase: 'ringing', seconds: 0 });
      playRingTone();

      const tTick1 = window.setTimeout(() => {
        setActiveCall((c) => (c && c.phase === 'ringing' ? { ...c, seconds: 1 } : c));
      }, 950);
      const tRing2 = window.setTimeout(() => {
        setActiveCall((c) => (c && c.phase === 'ringing' ? { ...c, seconds: 2 } : c));
        playRingTone();
      }, 1750);

      const finishAsMissed = () => {
        const now = new Date();
        const timeLabel = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setActiveCall((c) => (c ? { ...c, phase: 'missed' } : c));
        setMissedCalls((prev) => [
          { id: `${Date.now()}`, vehicleName, phone: dial, emoji, timeLabel },
          ...prev,
        ].slice(0, 8));
        setDispatchSms({
          vehicleId,
          vehicleName,
          area: areaDisplay,
          road: roadDisplay,
        });
        onRequestDispatchVehicle(vehicleId);
        onPhoneMessage?.({
          sender: vehicleName,
          title: 'മിസ്ഡ് കോൾ → വാഹനം പുറപ്പെട്ടു',
          body: `നിങ്ങൾ അഭ്യർത്ഥിച്ച ${vehicleName} നിങ്ങളുടെ അടുത്തേക്ക് പുറപ്പെട്ടിട്ടുണ്ട്! (${areaDisplay})`,
          kind: 'dispatch',
        });

        const tHide = window.setTimeout(() => {
          setActiveCall(null);
        }, 1250);
        callTimersRef.current.push(tHide);
      };

      const tMiss = window.setTimeout(finishAsMissed, 2750);
      callTimersRef.current.push(tTick1, tRing2, tMiss);
    },
    [areaDisplay, clearCallTimers, onPhoneMessage, onRequestDispatchVehicle, playRingTone, regionalFleet.zone, roadDisplay],
  );
  const compassText = `${formatCompassDir(carHeadingDeg)} · ${Math.round(carHeadingDeg)}°`;
  const activeSpec = getVehicleSpec(activeVehicleId);
  const currentSteeringMode = getSteeringModeForVehicle(vehicleControlSettings, activeVehicleId);
  const currentWheelStyle = getWheelStyleForVehicle(vehicleControlSettings, activeVehicleId);
  const currentVehicleColor = vehicleControlSettings.perVehicleColor[activeVehicleId] || '';

  const clockText = nowTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateText = nowTime.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  const locationLine = [areaDisplay, stateName, countryName].filter(Boolean).join(' · ');

  const otherAppsList: {
    id: PhoneAppId;
    label: string;
    color: string;
    badge?: string;
    icon: ReactNode;
  }[] = [
    {
      id: 'crane',
      label: 'Crane',
      color: 'from-amber-500 to-orange-600',
      icon: <Construction className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'drive',
      label: 'Drive & Cam',
      color: 'from-sky-500 to-blue-600',
      icon: <Camera className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'vehicles',
      label: 'Customize',
      color: 'from-emerald-500 to-teal-600',
      badge: dispatchState.status === 'arrived' ? 'Ready' : undefined,
      icon: <Car className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'whereami',
      label: 'Where Am I',
      color: 'from-yellow-500 to-amber-600',
      icon: <LocateFixed className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'gps',
      label: 'GPS Places',
      color: 'from-cyan-500 to-sky-600',
      icon: <Compass className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'downloads',
      label: 'Downloads',
      color: 'from-indigo-500 to-violet-600',
      badge: activeJobsCount > 0 ? `${activeJobsCount}↑` : undefined,
      icon: <Download className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'weather',
      label: 'Weather',
      color: 'from-sky-400 to-indigo-600',
      icon: <CloudRain className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'mapstyle',
      label: 'Map & Sky',
      color: 'from-rose-500 to-pink-600',
      icon: <Layers className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'settings',
      label: 'Settings',
      color: 'from-slate-600 to-slate-800',
      badge: errorCount > 0 ? `${errorCount}` : undefined,
      icon: <Settings className="h-5 w-5 text-white" aria-hidden="true" />,
    },
    {
      id: 'about',
      label: 'Map Info',
      color: 'from-teal-600 to-cyan-700',
      icon: <Info className="h-5 w-5 text-white" aria-hidden="true" />,
    },
  ];

  const appTitleMap: Record<PhoneAppId, string> = {
    home: 'TerraPhone',
    'other-apps': 'Other Apps',
    crane: 'Crane Rescue',
    call: 'Call Dispatch',
    messages: 'Messages',
    contacts: 'Contacts',
    drive: 'Drive & Camera',
    vehicles: 'Vehicle Controls',
    whereami: 'Where Am I',
    gps: 'GPS Places',
    downloads: 'Region Downloads',
    weather: 'Weather & Time',
    mapstyle: 'Map & Sky',
    settings: 'Settings & Logs',
    about: 'Map Attribution',
  };

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center sm:justify-end bg-black/45 safe-hud-insets">
      <div
        role="dialog"
        aria-label="In-Game Smartphone Menu"
        className="relative w-full max-w-[372px] h-[min(640px,calc(100dvh-1.5rem))] rounded-[32px] border-2 border-slate-700/90 bg-[#090e1a] shadow-2xl flex flex-col overflow-hidden text-slate-100"
      >
        {/* Floating SMS Notification Banner inside top of Phone (tap opens Messages!) */}
        {floatingPhoneSms && (
          <button
            type="button"
            onClick={() => {
              setHighlightedSmsId(floatingPhoneSms.id);
              setFloatingPhoneSms(null);
              setActiveCall(null);
              setActiveApp('messages');
              onMarkMessagesRead?.();
              window.setTimeout(() => setHighlightedSmsId(null), 4000);
            }}
            className="absolute top-8 left-2.5 right-2.5 z-50 rounded-2xl border border-emerald-400/75 bg-[#0b231f]/96 px-3 py-2 text-left shadow-2xl hover:bg-[#10322c] transition-colors flex items-start gap-2.5"
          >
            <span className="mt-0.5 h-7 w-7 rounded-xl bg-emerald-500/20 border border-emerald-400/45 flex items-center justify-center shrink-0">
              <MessageSquare className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 text-[9px] font-bold uppercase tracking-wider text-emerald-300">
                <span className="truncate">{floatingPhoneSms.sender}</span>
                <span className="font-mono-tabular text-slate-300 shrink-0">NOW</span>
              </div>
              <div className="text-[11px] font-bold text-white truncate">{floatingPhoneSms.title}</div>
              <div className="text-[10px] text-slate-200 leading-snug line-clamp-2">
                {floatingPhoneSms.body}
              </div>
            </div>
          </button>
        )}

        {/* Active Calling / Missed Call Overlay Screen */}
        {activeCall && (
          <div className="absolute inset-0 z-40 bg-gradient-to-b from-[#0b172c] via-[#091224] to-[#050811] flex flex-col items-center justify-between py-12 px-6 text-center">
            <div className="space-y-1">
              <div
                className={`text-[11px] font-bold uppercase tracking-[0.2em] ${
                  activeCall.phase === 'missed' ? 'text-red-400' : 'text-emerald-300'
                }`}
              >
                {activeCall.phase === 'missed' ? 'Missed Call · മിസ്ഡ് കോൾ' : 'Calling... · വിളിക്കുന്നു'}
              </div>
              <div className="text-lg font-bold text-white">{activeCall.vehicleName}</div>
              <div className="text-xs font-mono-tabular text-slate-400">{activeCall.phone}</div>
            </div>

            <div className="relative flex items-center justify-center">
              {activeCall.phase === 'ringing' && (
                <>
                  <span className="absolute h-36 w-36 rounded-full border-2 border-emerald-400/35 animate-ping" />
                  <span className="absolute h-28 w-28 rounded-full border border-emerald-300/45" />
                </>
              )}
              <div
                className={`relative h-24 w-24 rounded-full border-2 flex items-center justify-center text-5xl shadow-2xl ${
                  activeCall.phase === 'missed'
                    ? 'border-red-400/70 bg-red-950/60'
                    : 'border-emerald-400/80 bg-emerald-950/50'
                }`}
              >
                {activeCall.emoji}
              </div>
            </div>

            <div className="space-y-4 w-full">
              {activeCall.phase === 'ringing' ? (
                <div className="flex items-center justify-center gap-1 h-5">
                  <span className="w-1 h-3 rounded-full bg-emerald-400 animate-bounce" />
                  <span className="w-1 h-5 rounded-full bg-emerald-300 animate-bounce [animation-delay:120ms]" />
                  <span className="w-1 h-4 rounded-full bg-emerald-400 animate-bounce [animation-delay:240ms]" />
                  <span className="w-1 h-5 rounded-full bg-emerald-300 animate-bounce [animation-delay:360ms]" />
                  <span className="w-1 h-3 rounded-full bg-emerald-400 animate-bounce [animation-delay:480ms]" />
                </div>
              ) : (
                <div className="text-xs font-semibold text-amber-200">
                  വാഹനം പുറപ്പെടുന്ന മെസ്സേജ് ഉടൻ വരും...
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  clearCallTimers();
                  setActiveCall(null);
                }}
                className="mx-auto h-12 w-12 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-xl"
                aria-label="End call"
              >
                <PhoneCall className="h-5 w-5 rotate-[135deg]" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Realistic Phone Status Bar */}
        <div className="px-4 pt-2 pb-1 bg-[#050811] flex items-center justify-between text-[11px] font-semibold text-slate-200 shrink-0 select-none">
          <span className="font-mono-tabular tracking-tight">{clockText}</span>
          <div className="h-3.5 w-16 rounded-full bg-slate-900 border border-white/10" aria-hidden="true" />
          <div className="flex items-center gap-1.5 text-[10px]">
            <Signal className="h-3 w-3 text-slate-200" aria-hidden="true" />
            {forceOffline ? (
              <WifiOff className="h-3 w-3 text-amber-400" aria-hidden="true" />
            ) : (
              <Wifi className="h-3 w-3 text-slate-200" aria-hidden="true" />
            )}
            <span className="font-mono-tabular flex items-center gap-0.5 text-slate-100">
              {batteryCharging ? (
                <BatteryCharging className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <BatteryMedium className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
              )}
              <span>{batteryPct}%</span>
            </span>
          </div>
        </div>

        {/* App Navigation Header */}
        <div className="px-4 py-2 border-b border-white/10 bg-[#060913] flex items-center justify-between gap-2 shrink-0">
          {activeApp !== 'home' ? (
            <button
              type="button"
              onClick={() => setActiveApp('home')}
              aria-label="Back to Phone Home"
              className="h-8 px-2.5 rounded-lg bg-white/8 hover:bg-white/15 flex items-center gap-1 text-xs font-semibold text-sky-300"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>Home</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0">
              <Smartphone className="h-3.5 w-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold tracking-wide text-slate-200 truncate">
                {dateText}
              </span>
            </div>
          )}

          <span className="text-xs font-semibold text-slate-200 truncate">
            {activeApp === 'home' ? areaDisplay : appTitleMap[activeApp]}
          </span>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close smartphone menu"
            className="h-8 w-8 rounded-lg bg-white/8 hover:bg-white/15 flex items-center justify-center text-slate-300 hover:text-white transition-colors shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* App Body */}
        <div className="flex-1 overflow-y-auto thin-scroll p-3.5 space-y-3">
          {/* REDESIGNED HOME SCREEN */}
          {activeApp === 'home' && (
            <>
              {/* Hero Time, Date, Location & Live Weather Widget */}
              <div className="rounded-3xl border border-white/12 bg-gradient-to-br from-[#0f2242] via-[#0c1a33] to-[#081020] p-4 shadow-xl space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono-tabular text-4xl font-bold tracking-tight text-white leading-none">
                      {clockText}
                    </div>
                    <div className="text-xs font-medium text-sky-200 mt-1">{dateText}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveApp('weather')}
                    className="text-right rounded-2xl px-2.5 py-1.5 -mr-1.5 hover:bg-white/10 transition-colors"
                    title="Adjust weather & time of day"
                  >
                    {liveWeather && weatherStatus === 'ready' ? (
                      <div className="flex flex-col items-end">
                        <div className="flex items-center gap-1.5 text-white">
                          {environment.weather === 'storm' ? (
                            <Zap className="h-5 w-5 text-amber-300" aria-hidden="true" />
                          ) : environment.weather === 'rain' || liveWeather.kind === 'rain' ? (
                            <CloudRain className="h-5 w-5 text-sky-300" aria-hidden="true" />
                          ) : environment.weather === 'fog' ? (
                            <CloudFog className="h-5 w-5 text-slate-300" aria-hidden="true" />
                          ) : environment.timeOfDay === 'night' ? (
                            <Moon className="h-5 w-5 text-indigo-200" aria-hidden="true" />
                          ) : environment.weather === 'cloudy' || liveWeather.kind === 'cloud' ? (
                            <Cloud className="h-5 w-5 text-slate-200" aria-hidden="true" />
                          ) : (
                            <Sun className="h-5 w-5 text-amber-300" aria-hidden="true" />
                          )}
                          <span className="font-mono-tabular text-2xl font-bold leading-none">
                            {liveWeather.tempC}°C
                          </span>
                        </div>
                        <div className="text-[10px] text-sky-200 mt-1 capitalize">
                          {environment.weather} · {environment.timeOfDay}
                        </div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-1">
                          <Wind className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>{liveWeather.windKmh} km/h</span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col items-end">
                        <div className="flex items-center gap-1 text-sky-200 text-xs font-semibold capitalize">
                          {environment.timeOfDay === 'night' ? (
                            <Moon className="h-4 w-4 text-indigo-200" aria-hidden="true" />
                          ) : environment.weather === 'rain' || environment.weather === 'storm' ? (
                            <CloudRain className="h-4 w-4 text-sky-300" aria-hidden="true" />
                          ) : (
                            <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" />
                          )}
                          <span>{environment.weather}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 capitalize">
                          {environment.timeOfDay} · Tap to edit
                        </div>
                      </div>
                    )}
                  </button>
                </div>

                <div className="h-px bg-white/10" />

                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <MapPin className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span className="truncate">{locationLine}</span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular text-slate-300 pl-5">
                    <span>
                      {formatCoord(currentLat, 'N', 'S')}, {formatCoord(currentLon, 'E', 'W')}
                    </span>
                    <span>{compassText}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 pl-5 truncate">
                    {roadDisplay} · {carSpeedKmh} km/h
                  </div>
                </div>
              </div>

              {/* Arrive Alert Banner */}
              {dispatchState.status === 'arrived' && (
                <button
                  type="button"
                  onClick={() => {
                    onEnterVehicle();
                    onClose();
                  }}
                  className="w-full h-11 rounded-2xl bg-emerald-500 text-xs font-bold text-slate-950 hover:bg-emerald-400 flex items-center justify-center gap-2 shadow-lg"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Switch to {dispatchState.vehicleName}</span>
                </button>
              )}

              {/* Auto-Drive & Proximity Sensor Toggle Card */}
              <button
                type="button"
                onClick={() => {
                  onToggleAutoDrive?.();
                }}
                className={`w-full rounded-2xl border p-3.5 flex items-center justify-between gap-3 text-left transition-colors ${
                  autoDriveEnabled
                    ? 'border-emerald-400/75 bg-emerald-500/18'
                    : 'border-white/12 bg-[#0d1527] hover:bg-[#13203b]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                      autoDriveEnabled ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-sky-300'
                    }`}
                  >
                    <Bot className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">
                      Auto-Drive {autoDriveEnabled ? 'Active' : 'Off'}
                    </div>
                    <div className="text-[10px] text-slate-300 truncate">
                      Follows roads, stops at red lights &amp; traffic
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                    autoDriveEnabled ? 'bg-emerald-400 text-slate-950' : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {autoDriveEnabled ? 'ON' : 'OFF'}
                </span>
              </button>

              {/* Current Vehicle Status + Other Apps Button */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveApp('contacts')}
                  className="rounded-2xl border border-white/10 bg-[#0d1527] hover:border-sky-400/45 p-3 text-left space-y-1 transition-colors"
                >
                  <div className="text-xl leading-none">{getVehicleEmoji(activeVehicleId)}</div>
                  <div className="text-xs font-semibold text-white truncate">{activeSpec.shortName}</div>
                  <div className="text-[10px] text-sky-300">Switch Vehicle</div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveApp('other-apps')}
                  className="rounded-2xl border border-sky-400/40 bg-gradient-to-br from-sky-500/20 to-indigo-500/20 hover:border-sky-300 p-3 text-left space-y-1 transition-colors"
                >
                  <Grid className="h-5 w-5 text-sky-300" aria-hidden="true" />
                  <div className="text-xs font-bold text-white">Other Apps</div>
                  <div className="text-[10px] text-slate-300">Crane, GPS, Settings</div>
                </button>
              </div>
            </>
          )}

          {/* OTHER APPS FOLDER */}
          {activeApp === 'other-apps' && (
            <div className="grid grid-cols-3 gap-2.5 pt-1">
              {otherAppsList.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => setActiveApp(app.id)}
                  className="relative flex flex-col items-center gap-1.5 rounded-2xl border border-white/8 bg-[#0d1527]/85 hover:bg-[#13203b] hover:border-sky-400/45 py-3 px-1.5 transition-colors"
                >
                  <div
                    className={`h-11 w-11 rounded-2xl bg-gradient-to-br ${app.color} flex items-center justify-center shadow-lg`}
                  >
                    {app.icon}
                  </div>
                  <span className="text-[11px] font-medium text-slate-200 truncate w-full text-center">
                    {app.label}
                  </span>
                  {app.badge && (
                    <span className="absolute top-1.5 right-1.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[9px] font-bold text-slate-950 leading-none">
                      {app.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* WEATHER & TIME OF DAY APP */}
          {activeApp === 'weather' && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-sky-400/35 bg-gradient-to-br from-[#102646] to-[#0b1325] p-3.5 space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                  Weather Condition
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'clear', label: 'Clear', icon: <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" /> },
                      { id: 'cloudy', label: 'Cloudy', icon: <Cloud className="h-4 w-4 text-slate-200" aria-hidden="true" /> },
                      { id: 'rain', label: 'Rain', icon: <CloudRain className="h-4 w-4 text-sky-300" aria-hidden="true" /> },
                      { id: 'fog', label: 'Fog', icon: <CloudFog className="h-4 w-4 text-slate-300" aria-hidden="true" /> },
                      { id: 'storm', label: 'Storm', icon: <Zap className="h-4 w-4 text-yellow-300" aria-hidden="true" /> },
                    ] as { id: WeatherMode; label: string; icon: ReactNode }[]
                  ).map((opt) => {
                    const active = environment.weather === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeEnvironment({ ...environment, weather: opt.id })}
                        className={`h-16 rounded-2xl border flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                          active
                            ? 'border-sky-300 bg-sky-500/28 text-white shadow-md'
                            : 'border-white/10 bg-[#0d1527] text-slate-300 hover:bg-[#13203b]'
                        }`}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-indigo-400/35 bg-gradient-to-br from-[#1b1c3e] to-[#0b1325] p-3.5 space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
                  Time of Day
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'day', label: 'Day', icon: <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" /> },
                      { id: 'sunset', label: 'Sunset', icon: <Sunrise className="h-4 w-4 text-orange-300" aria-hidden="true" /> },
                      { id: 'night', label: 'Night', icon: <Moon className="h-4 w-4 text-indigo-200" aria-hidden="true" /> },
                    ] as { id: TimeOfDayMode; label: string; icon: ReactNode }[]
                  ).map((opt) => {
                    const active = environment.timeOfDay === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeEnvironment({ ...environment, timeOfDay: opt.id })}
                        className={`h-16 rounded-2xl border flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                          active
                            ? 'border-indigo-300 bg-indigo-500/30 text-white shadow-md'
                            : 'border-white/10 bg-[#0d1527] text-slate-300 hover:bg-[#13203b]'
                        }`}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveApp('vehicles')}
                className="w-full h-12 rounded-2xl border border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 px-3.5 flex items-center justify-between text-xs font-semibold text-emerald-200 transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Palette className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  <span>Change Vehicle Color</span>
                </span>
                <span className="text-[10px] text-emerald-300">Open &rarr;</span>
              </button>
            </div>
          )}

          {/* DEDICATED CRANE APP */}
          {activeApp === 'crane' && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-amber-400/40 bg-gradient-to-br from-amber-500/15 to-[#0d1527] p-4 text-center space-y-2">
                <Construction className="h-9 w-9 text-amber-400 mx-auto" aria-hidden="true" />
                <div className="text-sm font-bold text-white">Crane Rescue Service</div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  Lifts and resets your {activeSpec.name} completely upright and level at your current map spot if stuck.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onCraneRelocate();
                    setCraneFeedback(true);
                    window.setTimeout(() => {
                      setCraneFeedback(false);
                      onClose();
                    }, 700);
                  }}
                  className="mt-2 w-full h-11 rounded-xl bg-amber-500 text-xs font-bold text-slate-950 hover:bg-amber-400 shadow-lg"
                >
                  {craneFeedback ? 'Lifting Vehicle...' : 'Lift & Re-level Now'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  onRefreshCurrentSpot();
                  setSpotRefreshedFeedback(true);
                  window.setTimeout(() => setSpotRefreshedFeedback(false), 1600);
                }}
                className="w-full h-10 rounded-xl border border-sky-400/45 bg-sky-500/15 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{spotRefreshedFeedback ? 'Refreshing Area...' : 'Refresh Map Here'}</span>
              </button>
            </div>
          )}

          {/* CALL APP (Quick Dial & Rapid Vehicle Dispatch) */}
          {activeApp === 'call' && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-white/10 bg-[#0d1527] p-3 text-center space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Quick Dispatch Dialer
                </div>
                <div className="text-xs text-slate-300">{locationLine}</div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {regionalFleet.vehicles.map((spec, idx) => {
                  const vid = spec.id;
                  const dial = buildRandomPhone(regionalFleet.zone, idx + 1 + Math.round(Math.abs(currentLat + currentLon)));
                  return (
                    <button
                      key={vid}
                      type="button"
                      onClick={() => startVehicleCall(vid, spec.name, dial)}
                      className="h-16 rounded-2xl border border-emerald-400/35 bg-[#0d1527] hover:bg-emerald-500/15 p-2.5 flex flex-col items-center justify-center gap-1 transition-colors"
                    >
                      <span className="text-xl leading-none">{getVehicleEmoji(vid)}</span>
                      <span className="text-[11px] font-semibold text-white truncate max-w-full">
                        Call {spec.shortName}
                      </span>
                    </button>
                  );
                })}
              </div>
              {missedCalls.length > 0 && (
                <div className="rounded-2xl border border-red-400/30 bg-[#180d14] p-2.5 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-red-300">
                    Missed Calls ({missedCalls.length})
                  </div>
                  {missedCalls.map((mc) => (
                    <div key={mc.id} className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-200 truncate">
                        {mc.emoji} {mc.vehicleName}
                      </span>
                      <span className="text-[10px] font-mono-tabular text-red-300 shrink-0">
                        {mc.timeLabel}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => setActiveApp('crane')}
                className="w-full h-11 rounded-xl border border-amber-400/45 bg-amber-500/15 text-xs font-semibold text-amber-200 flex items-center justify-center gap-2"
              >
                <Construction className="h-4 w-4" aria-hidden="true" />
                <span>Call Crane Rescue</span>
              </button>
            </div>
          )}

          {/* MESSAGES APP */}
          {activeApp === 'messages' && (
            <div className="space-y-2.5">
              <div className="rounded-2xl border border-emerald-400/35 bg-[#0b1f1c] p-3 space-y-1">
                <div className="flex items-center justify-between text-[10px] text-emerald-300 font-semibold">
                  <span>Welcome Service</span>
                  <span className="font-mono-tabular">{clockText}</span>
                </div>
                <div className="text-xs font-bold text-white">Welcome to {areaDisplay}</div>
                <div className="text-[11px] text-slate-200">
                  {[stateName, countryName].filter(Boolean).join(', ') || 'Global Live Map'}
                </div>
                <div className="text-[10px] font-mono-tabular text-amber-200 pt-0.5">
                  {formatCoord(currentLat, 'N', 'S')}, {formatCoord(currentLon, 'E', 'W')}
                </div>
                <div className="text-[10px] text-slate-400">
                  Elevation: {elevationSource === 'terrarium' ? 'NASA/Terrarium DEM' : 'Level live map'}
                </div>
              </div>

              {sensorAlert && (
                <div className="rounded-2xl border border-amber-400/50 bg-amber-950/50 p-3 flex items-start gap-2">
                  <ShieldAlert className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="text-[11px] text-amber-100">
                    <div className="font-bold">Safety Sensor Alert</div>
                    <div>{sensorAlert}</div>
                  </div>
                </div>
              )}

              {(dispatchSms || dispatchState.status !== 'idle') && (
                <div className="rounded-2xl border border-sky-400/40 bg-[#0c1a2e] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] font-semibold text-sky-300">
                    <span>{dispatchState.vehicleName || dispatchSms?.vehicleName}</span>
                    <span className="font-mono-tabular">
                      {dispatchState.status === 'arrived'
                        ? 'Arrived!'
                        : dispatchState.status === 'en-route'
                          ? `${dispatchState.distanceMeters}m · ${dispatchState.etaSeconds}s`
                          : 'Sent'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-200">
                    {dispatchState.status === 'arrived'
                      ? `${dispatchState.vehicleName} is ready nearby! Tap below to switch.`
                      : `Dispatched to ${dispatchSms?.area || areaDisplay}. ${
                          dispatchState.vehicleId === 'airplane'
                            ? 'Aircraft is orbiting overhead.'
                            : 'Heading straight to your position.'
                        }`}
                  </p>
                  {dispatchState.status === 'arrived' && (
                    <button
                      type="button"
                      onClick={() => {
                        onEnterVehicle();
                        onClose();
                      }}
                      className="w-full h-8 rounded-lg bg-emerald-500 text-[11px] font-bold text-slate-950"
                    >
                      Switch to {dispatchState.vehicleName}
                    </button>
                  )}
                </div>
              )}

              {/* Live Alerts Inbox: Speed Cameras, Red Lights, Bus Stop Missed, Taxi Trips (NO fines!) */}
              {phoneMessages.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-0.5">
                    <span>Alerts &amp; Trips ({phoneMessages.length})</span>
                    {onClearPhoneMessages && (
                      <button
                        type="button"
                        onClick={onClearPhoneMessages}
                        className="text-sky-300 hover:underline flex items-center gap-1"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>Clear</span>
                      </button>
                    )}
                  </div>
                  {phoneMessages.map((msg) => {
                    const isHighlighted = highlightedSmsId === msg.id;
                    const accent =
                      msg.kind === 'dispatch'
                        ? isHighlighted
                          ? 'border-emerald-300 bg-emerald-900/55 ring-2 ring-emerald-400/60'
                          : 'border-emerald-400/60 bg-[#0b231f]'
                        : msg.kind === 'camera'
                          ? 'border-amber-400/50 bg-amber-950/40'
                          : msg.kind === 'signal'
                            ? 'border-red-400/50 bg-red-950/40'
                            : msg.kind === 'bus'
                              ? 'border-sky-400/45 bg-[#0c1a2e]'
                              : msg.kind === 'taxi'
                                ? 'border-yellow-400/45 bg-[#201b0a]'
                                : 'border-emerald-400/40 bg-[#0b1f1c]';
                    const senderCls =
                      msg.kind === 'dispatch'
                        ? 'text-emerald-300'
                        : msg.kind === 'camera'
                          ? 'text-amber-300'
                          : msg.kind === 'signal'
                            ? 'text-red-300'
                            : msg.kind === 'bus'
                              ? 'text-sky-300'
                              : msg.kind === 'taxi'
                                ? 'text-yellow-300'
                                : 'text-emerald-300';
                    const isArrivedDispatch =
                      msg.kind === 'dispatch' &&
                      dispatchState.status === 'arrived' &&
                      msg.sender === dispatchState.vehicleName;
                    return (
                      <div key={msg.id} className={`rounded-2xl border p-3 space-y-1.5 ${accent}`}>
                        <div className={`flex items-center justify-between text-[10px] font-semibold ${senderCls}`}>
                          <span>{msg.sender}</span>
                          <span className="font-mono-tabular text-slate-400">{msg.timeLabel}</span>
                        </div>
                        <div className="text-xs font-bold text-white">{msg.title}</div>
                        <div className="text-[11px] text-slate-200 leading-snug">{msg.body}</div>
                        {isArrivedDispatch && (
                          <button
                            type="button"
                            onClick={() => {
                              onEnterVehicle();
                              onClose();
                            }}
                            className="mt-1 w-full h-8 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[11px] font-bold text-slate-950"
                          >
                            വാഹനത്തിൽ കയറുക / Board {dispatchState.vehicleName}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="rounded-2xl border border-white/10 bg-[#0d1527] p-3 text-[11px] text-slate-300 space-y-1">
                <div className="font-semibold text-white">Auto-Drive Control</div>
                <p>
                  Auto-Drive is currently <strong>{autoDriveEnabled ? 'ON' : 'OFF'}</strong>. It follows roads, obeys red lights, and brakes before traffic.
                </p>
              </div>
            </div>
          )}

          {/* CONTACTS APP (Regional Vehicles Styled as Random Phone Contacts with Emoji Avatars) */}
          {activeApp === 'contacts' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
                <span>Region: {COUNTRY_ZONE_LABELS[regionalFleet.zone]}</span>
                <span>{vehicleContacts.length} contacts</span>
              </div>
              <div className="space-y-2">
                {vehicleContacts.map((c) => {
                  const isCurrent = c.spec.id === activeVehicleId;
                  const isDispatched =
                    dispatchState.status !== 'idle' && dispatchState.vehicleId === c.spec.id;
                  return (
                    <div
                      key={c.spec.id}
                      className={`rounded-2xl border p-2.5 flex items-center gap-2.5 ${
                        isCurrent
                          ? 'border-sky-400/65 bg-sky-500/12'
                          : isDispatched
                            ? 'border-emerald-400/65 bg-emerald-500/12'
                            : 'border-white/10 bg-[#0d1527]'
                      }`}
                    >
                      <div className="h-11 w-11 rounded-full bg-slate-800 border border-white/15 flex items-center justify-center text-2xl shrink-0">
                        {c.emoji}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white truncate">
                          {c.spec.name || c.spec.shortName}
                        </div>
                        <div className="text-[10px] font-mono-tabular text-slate-400 truncate">
                          {c.phone}
                        </div>
                        <div className="text-[9px] text-slate-400 truncate">
                          {c.spec.category === 'air'
                            ? c.spec.id === 'airplane'
                              ? 'Orbits overhead on call'
                              : 'Hovers & lands on call'
                            : `${Math.round(c.spec.maxForwardSpeed * 3.6)} km/h`}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (onSelectVehicleDirect) {
                              onSelectVehicleDirect(c.spec.id);
                              onClose();
                            }
                          }}
                          className={`h-7 px-2.5 rounded-lg text-[10px] font-bold ${
                            isCurrent
                              ? 'bg-sky-500 text-slate-950'
                              : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                          }`}
                        >
                          {isCurrent ? 'Active' : 'Use'}
                        </button>
                        <button
                          type="button"
                          onClick={() => startVehicleCall(c.spec.id, c.spec.name, c.phone)}
                          className="h-6 px-2 rounded-lg border border-sky-400/45 bg-sky-500/15 text-[9px] font-semibold text-sky-200 hover:bg-sky-500/25"
                        >
                          {isDispatched ? 'En Route' : 'Call'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* DRIVE & CAMERA APP */}
          {activeApp === 'drive' && (
            <div className="space-y-3">
              {viewMode === 'street' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleDriveMode();
                      onClose();
                    }}
                    className={`w-full h-11 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 ${
                      driveMode
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                        : 'border-emerald-400/60 bg-emerald-500 text-slate-950'
                    }`}
                  >
                    <Car className="h-4 w-4" aria-hidden="true" />
                    <span>{driveMode ? 'Exit Drive Mode' : 'Start Driving Here'}</span>
                  </button>

                  <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      360° Free-Look Camera
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['chase', 'wide', 'hood'] as DriveCameraMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            if (driveCameraMode !== mode) onCycleDriveCamera();
                          }}
                          className={`h-9 rounded-lg border text-xs font-semibold capitalize ${
                            driveCameraMode === mode
                              ? 'border-sky-400 bg-sky-500/25 text-white'
                              : 'border-white/10 bg-[#060913] text-slate-300'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={onCycleDriveCamera}
                      className="w-full h-9 rounded-lg border border-white/15 bg-[#060913] text-xs font-medium text-sky-200 hover:bg-white/5"
                    >
                      Cycle Camera ({driveCameraMode})
                    </button>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={onToggleFollowCar}
                        className={`h-9 rounded-lg border text-xs font-medium ${
                          followCar
                            ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                            : 'border-white/10 bg-[#060913] text-slate-300'
                        }`}
                      >
                        {followCar ? 'Follow: On' : 'Follow: Free'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onRecenterCar();
                          onClose();
                        }}
                        className="h-9 rounded-lg border border-white/15 bg-[#060913] text-xs font-medium text-slate-200 hover:bg-white/10"
                      >
                        Recenter View
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Vehicle Actions
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onCraneRelocate();
                          onClose();
                        }}
                        className="h-10 rounded-lg border border-emerald-400/50 bg-emerald-500/15 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
                      >
                        Crane Lift to Road
                      </button>
                      <button
                        type="button"
                        onClick={onHorn}
                        className="h-10 rounded-lg border border-sky-400/45 bg-sky-500/15 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
                      >
                        Honk Horn
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-white/10 bg-[#0d1527] p-4 text-center space-y-2">
                  <Globe2 className="h-6 w-6 text-sky-400 mx-auto" aria-hidden="true" />
                  <p className="text-xs font-semibold text-white">Currently in Globe View</p>
                  <p className="text-[11px] text-slate-400">
                    Zoom down anywhere or tap Drive to drive directly on the live map roads. Zoom out anytime to return to the globe.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleDriveMode();
                      onClose();
                    }}
                    className="mt-1 h-9 px-4 rounded-lg bg-emerald-500 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                  >
                    Drive Here Now
                  </button>
                </div>
              )}
            </div>
          )}

          {/* VEHICLES & CUSTOMIZATION APP */}
          {activeApp === 'vehicles' && (
            <div className="space-y-3">
              {/* Active Dispatch Status */}
              {(dispatchSms || dispatchState.status !== 'idle') && (
                <div className="rounded-xl border border-emerald-400/45 bg-[#0c1829] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-emerald-300">
                    <span className="flex items-center gap-1.5">
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{dispatchState.vehicleName || dispatchSms?.vehicleName}</span>
                    </span>
                    <span className="font-mono-tabular text-sky-300">
                      {dispatchState.status === 'arrived'
                        ? 'Ready!'
                        : dispatchState.status !== 'idle'
                          ? `${dispatchState.distanceMeters}m · ~${dispatchState.etaSeconds}s`
                          : 'Dispatched'}
                    </span>
                  </div>
                  {dispatchState.status === 'arrived' && (
                    <button
                      type="button"
                      onClick={() => {
                        onEnterVehicle();
                        onClose();
                      }}
                      className="w-full h-9 rounded-lg bg-emerald-500 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                    >
                      Switch to {dispatchState.vehicleName} Now
                    </button>
                  )}
                </div>
              )}

              {/* Paint Color & Controls Customization for Current Vehicle */}
              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Palette className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>{activeSpec.shortName} Paint Color</span>
                  </span>
                  {currentVehicleColor && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextColors = { ...vehicleControlSettings.perVehicleColor };
                        delete nextColors[activeVehicleId];
                        onUpdateVehicleControlSettings({
                          ...vehicleControlSettings,
                          perVehicleColor: nextColors,
                        });
                      }}
                      className="text-[10px] text-sky-300 hover:underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PAINT_SWATCHES.map((sw) => {
                    const isSelected = currentVehicleColor === sw.hex;
                    return (
                      <button
                        key={sw.label}
                        type="button"
                        title={sw.label}
                        onClick={() => {
                          const nextColors = { ...vehicleControlSettings.perVehicleColor };
                          if (!sw.hex) delete nextColors[activeVehicleId];
                          else nextColors[activeVehicleId] = sw.hex;
                          onUpdateVehicleControlSettings({
                            ...vehicleControlSettings,
                            perVehicleColor: nextColors,
                          });
                        }}
                        className={`h-7 px-2 rounded-lg border text-[10px] font-medium flex items-center gap-1.5 ${
                          isSelected
                            ? 'border-sky-400 bg-sky-500/20 text-white'
                            : 'border-white/10 bg-[#060913] text-slate-300'
                        }`}
                      >
                        {sw.hex && (
                          <span
                            className="h-3 w-3 rounded-full border border-white/25 shrink-0"
                            style={{ backgroundColor: sw.hex }}
                          />
                        )}
                        <span>{sw.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="h-px bg-white/8" />

                {/* Steering Control Mode (5 options) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-200 flex items-center gap-1.5">
                      <Sliders className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span>Steering Input</span>
                    </span>
                    <span className="text-[10px] text-slate-400">{activeSpec.shortName}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {STEERING_MODE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onUpdateVehicleControlSettings({
                            ...vehicleControlSettings,
                            groundSteering: opt.id,
                            perVehicleSteering: {
                              ...vehicleControlSettings.perVehicleSteering,
                              [activeVehicleId]: opt.id,
                            },
                          })
                        }
                        className={`h-8 rounded-lg border text-[11px] font-medium ${
                          currentSteeringMode === opt.id
                            ? 'border-sky-400 bg-sky-500/25 text-white'
                            : 'border-white/10 bg-[#060913] text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Steering Wheel Style, Size & Thickness */}
                {currentSteeringMode === 'wheel' && (
                  <div className="space-y-2.5 pt-1">
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-slate-300">
                        Steering Wheel Type
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {WHEEL_STYLE_OPTIONS.map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() =>
                              onUpdateVehicleControlSettings({
                                ...vehicleControlSettings,
                                perVehicleWheelStyle: {
                                  ...vehicleControlSettings.perVehicleWheelStyle,
                                  [activeVehicleId]: st.id,
                                },
                              })
                            }
                            className={`h-7 rounded-md border text-[10px] font-medium ${
                              currentWheelStyle === st.id
                                ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                                : 'border-white/10 bg-[#060913] text-slate-400'
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-300">
                        <span>Wheel Size</span>
                        <span className="font-mono-tabular text-sky-300">
                          {Math.round(vehicleControlSettings.steeringScale * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.7}
                        max={1.65}
                        step={0.05}
                        value={vehicleControlSettings.steeringScale}
                        onChange={(e) =>
                          onUpdateVehicleControlSettings({
                            ...vehicleControlSettings,
                            steeringScale: Number(e.target.value),
                          })
                        }
                        className="w-full accent-sky-400"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-300">
                        <span>Wheel Grip Thickness</span>
                        <span className="font-mono-tabular text-sky-300">
                          {vehicleControlSettings.steeringRimWidth}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={15}
                        step={1}
                        value={vehicleControlSettings.steeringRimWidth}
                        onChange={(e) =>
                          onUpdateVehicleControlSettings({
                            ...vehicleControlSettings,
                            steeringRimWidth: Number(e.target.value),
                          })
                        }
                        className="w-full accent-sky-400"
                      />
                    </div>
                  </div>
                )}

                <div className="h-px bg-white/8" />

                {/* Steering HUD Side & Road Driving Side */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-slate-400">Steer Control Side</div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['left', 'right'] as SteeringSide[]).map((side) => (
                        <button
                          key={side}
                          type="button"
                          onClick={() =>
                            onUpdateVehicleControlSettings({
                              ...vehicleControlSettings,
                              steeringSide: side,
                            })
                          }
                          className={`h-7 rounded-md border text-[10px] font-semibold capitalize ${
                            vehicleControlSettings.steeringSide === side
                              ? 'border-sky-400 bg-sky-500/20 text-white'
                              : 'border-white/10 bg-[#060913] text-slate-400'
                          }`}
                        >
                          {side}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-slate-400">Road Driving Side</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(['auto', 'left', 'right'] as DrivingSide[]).map((ds) => (
                        <button
                          key={ds}
                          type="button"
                          onClick={() =>
                            onUpdateVehicleControlSettings({
                              ...vehicleControlSettings,
                              drivingSide: ds,
                            })
                          }
                          className={`h-7 rounded-md border text-[10px] font-semibold capitalize ${
                            vehicleControlSettings.drivingSide === ds
                              ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                              : 'border-white/10 bg-[#060913] text-slate-400'
                          }`}
                        >
                          {ds === 'auto' ? 'Auto' : ds === 'left' ? 'L' : 'R'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Horn Tone & Heli Mode */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-slate-400">Horn Sound</div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['auto', 'twin', 'air', 'city'] as HornToneProfile[]).map((tone) => (
                        <button
                          key={tone}
                          type="button"
                          onClick={() =>
                            onUpdateVehicleControlSettings({
                              ...vehicleControlSettings,
                              hornTone: tone,
                            })
                          }
                          className={`h-7 rounded-md border text-[10px] font-medium capitalize ${
                            vehicleControlSettings.hornTone === tone
                              ? 'border-sky-400 bg-sky-500/20 text-white'
                              : 'border-white/10 bg-[#060913] text-slate-400'
                          }`}
                        >
                          {tone}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-slate-400">Heli Controls</div>
                    <div className="grid grid-cols-1 gap-1">
                      {(['dual', 'simple'] as HeliControlMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            onUpdateVehicleControlSettings({
                              ...vehicleControlSettings,
                              airControl: mode,
                            })
                          }
                          className={`h-7 rounded-md border text-[10px] font-medium ${
                            vehicleControlSettings.airControl === mode
                              ? 'border-sky-400 bg-sky-500/20 text-white'
                              : 'border-white/10 bg-[#060913] text-slate-400'
                          }`}
                        >
                          {mode === 'dual' ? 'Full Lift' : 'Simple'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Regional Fleet Dispatch List */}
              <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
                <span>Regional Fleet ({COUNTRY_ZONE_LABELS[regionalFleet.zone]})</span>
              </div>
              <div className="space-y-2">
                {regionalFleet.vehicles.map((v) => {
                  const isCurrent = v.id === activeVehicleId;
                  const isDispatched = dispatchState.status !== 'idle' && dispatchState.vehicleId === v.id;
                  const topKmh = Math.round(v.maxForwardSpeed * 3.6);
                  return (
                    <div
                      key={v.id}
                      className={`rounded-xl border p-2.5 flex items-center gap-2.5 ${
                        isDispatched
                          ? 'border-emerald-400/75 bg-emerald-500/12'
                          : isCurrent
                            ? 'border-sky-400/65 bg-sky-500/12'
                            : 'border-white/10 bg-[#0d1527]'
                      }`}
                    >
                      <div
                        className="h-9 w-9 rounded-lg shrink-0 flex items-center justify-center text-[10px] font-bold text-slate-950"
                        style={{ backgroundColor: v.badgeColor }}
                      >
                        {v.shortName.slice(0, 5)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white truncate">{v.name}</span>
                          <span className="text-[10px] font-mono-tabular text-slate-300 shrink-0">
                            {v.category === 'air' ? `Fly · ${topKmh}` : `${topKmh} km/h`}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400 truncate mt-0.5">{v.tagline}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDispatchSms({
                            vehicleId: v.id,
                            vehicleName: v.name,
                            area: areaDisplay,
                            road: roadDisplay,
                          });
                          onRequestDispatchVehicle(v.id);
                        }}
                        className={`h-8 px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 ${
                          isDispatched
                            ? 'bg-emerald-500 text-slate-950'
                            : 'border border-sky-400/45 bg-sky-500/15 text-sky-200 hover:bg-sky-500/30'
                        }`}
                      >
                        <PhoneCall className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{isDispatched ? 'En Route' : isCurrent ? 'Recall' : 'Call'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* WHERE AM I APP */}
          {activeApp === 'whereami' && (
            <div className="space-y-2.5">
              <LivePhoneMap
                activeLayer={activeLayer}
                playerLat={currentLat}
                playerLon={currentLon}
                headingDeg={carHeadingDeg}
                forceOffline={forceOffline}
                cachedPlaces={cachedPlaces}
              />

              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <MapPin className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Current Locality
                    </div>
                    <div className="text-xs font-semibold text-white truncate mt-0.5">{areaDisplay}</div>
                  </div>
                </div>
                <div className="h-px bg-white/8" />
                <div className="flex items-start gap-2.5">
                  <Route className="h-4 w-4 text-sky-400 mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Nearby Road
                    </div>
                    <div className="text-xs font-medium text-slate-100 truncate mt-0.5">{roadDisplay}</div>
                  </div>
                </div>
                <div className="h-px bg-white/8" />
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono-tabular text-emerald-300">
                    {formatCoord(currentLat, 'N', 'S')}, {formatCoord(currentLon, 'E', 'W')}
                  </span>
                  <span className="font-mono-tabular text-sky-300">{compassText}</span>
                </div>
              </div>
            </div>
          )}

          {/* GPS PLACES APP */}
          {activeApp === 'gps' && (
            <div className="space-y-2.5">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search place or Lat, Lon..."
                  className="h-10 w-full rounded-xl border border-white/15 bg-[#0d1527] pl-8 pr-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setRemoteSuggestions([]);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {searchQuery.trim().length > 0 ? (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] text-slate-400">
                    <span>Search Results</span>
                    {searchingRemote && <span className="text-sky-300">Searching...</span>}
                  </div>
                  {combinedSuggestions.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-[#0d1527] p-4 text-center text-xs text-slate-400">
                      {searchingRemote ? 'Finding matching places...' : 'No places found.'}
                    </div>
                  ) : (
                    combinedSuggestions.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl border border-white/10 bg-[#0d1527] p-2.5 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => jumpImmediately(item)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-xs font-semibold text-white truncate">
                            {item.localLabel ? `${item.name} · ${item.localLabel}` : item.name}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">{item.country}</div>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {!item.isCached && (
                            <button
                              type="button"
                              onClick={() => {
                                void onStartLocationPackDownload(
                                  {
                                    id: item.id,
                                    name: item.name,
                                    localLabel: item.localLabel,
                                    country: item.country,
                                    lat: item.lat,
                                    lon: item.lon,
                                    altitudeRatio: item.altitudeRatio,
                                  },
                                  4,
                                  'ward',
                                );
                              }}
                              title="Download in background without leaving current road"
                              className="h-8 px-2 rounded-lg border border-sky-400/45 bg-sky-500/15 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/25"
                            >
                              Save
                            </button>
                          )}
                          {onNavigateToGeo && (
                            <button
                              type="button"
                              onClick={() => {
                                onNavigateToGeo({
                                  lat: item.lat,
                                  lon: item.lon,
                                  label: item.localLabel ? `${item.name} · ${item.localLabel}` : item.name,
                                });
                                onClose();
                              }}
                              title="Set as active GPS navigation destination"
                              className="h-8 px-2 rounded-lg bg-[#ff2ea6] text-[10px] font-bold text-white hover:bg-pink-500 flex items-center gap-1"
                            >
                              <Navigation className="h-3 w-3" aria-hidden="true" />
                              <span>Navigate</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => jumpImmediately(item)}
                            className="h-8 px-2.5 rounded-lg bg-emerald-500 text-[10px] font-bold text-slate-950 hover:bg-emerald-400"
                          >
                            Go
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] text-slate-400">
                    <span>Downloaded &amp; Cached Places</span>
                    <span className="font-mono-tabular">{cachedPlaces.length}</span>
                  </div>
                  {loadingCachedList ? (
                    <div className="rounded-xl border border-white/10 bg-[#0d1527] p-4 text-center text-xs text-slate-400">
                      Checking cached maps...
                    </div>
                  ) : cachedPlaces.length === 0 ? (
                    <div className="rounded-xl border border-white/10 bg-[#0d1527] p-4 text-center space-y-1.5">
                      <Navigation className="h-4 w-4 text-sky-400 mx-auto" aria-hidden="true" />
                      <p className="text-xs text-slate-300">No saved offline places yet.</p>
                      <button
                        type="button"
                        onClick={() => setActiveApp('downloads')}
                        className="text-xs font-semibold text-sky-300 hover:underline"
                      >
                        Open Downloads App
                      </button>
                    </div>
                  ) : (
                    cachedPlaces.map((city) => (
                      <button
                        key={city.id}
                        type="button"
                        onClick={() => jumpImmediately(city)}
                        className="w-full text-left rounded-xl border border-white/10 bg-[#0d1527] hover:border-sky-400/50 p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {city.localLabel ? `${city.name} · ${city.localLabel}` : city.name}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">{city.country}</div>
                        </div>
                        <span className="text-[10px] font-semibold text-emerald-300 shrink-0">Go</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* HIERARCHICAL MULTI-REGION DOWNLOADS APP */}
          {activeApp === 'downloads' && (
            <div className="space-y-3">
              {/* Quick search any state / district / ward / village */}
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={dlCustomQuery}
                  onChange={(e) => setDlCustomQuery(e.target.value)}
                  placeholder="Search state, district, town or ward..."
                  className="h-9 w-full rounded-xl border border-white/15 bg-[#0d1527] pl-8 pr-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
                {dlCustomQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setDlCustomQuery('');
                      setDlCustomResults([]);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {dlCustomResults.length > 0 && (
                <div className="rounded-xl border border-sky-400/35 bg-[#0d1527] p-1.5 space-y-1 max-h-40 overflow-y-auto thin-scroll">
                  {dlCustomResults.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setDlCustomTarget(r);
                        setDlCustomQuery('');
                        setDlCustomResults([]);
                      }}
                      className="w-full text-left rounded-lg px-2.5 py-1.5 hover:bg-white/8"
                    >
                      <div className="text-xs font-semibold text-white truncate">{r.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {r.scopeLevel.toUpperCase()} · {r.subtitle}
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {dlSearching && (
                <div className="text-[11px] text-sky-300 px-1">Searching places in {selCountry.name}...</div>
              )}

              {/* Hierarchical Picker */}
              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Select Region Hierarchy
                  </span>
                  {dlCustomTarget && (
                    <button
                      type="button"
                      onClick={() => setDlCustomTarget(null)}
                      className="text-[10px] text-sky-300 hover:underline"
                    >
                      Clear search pick
                    </button>
                  )}
                </div>

                {/* Scope selector pills */}
                <div className="grid grid-cols-4 gap-1">
                  {(['country', 'state', 'district', 'ward'] as RegionScopeLevel[]).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => {
                        setDlCustomTarget(null);
                        setDlScope(sc);
                      }}
                      className={`h-7 rounded-md border text-[10px] font-semibold capitalize ${
                        !dlCustomTarget && dlScope === sc
                          ? 'border-sky-400 bg-sky-500/25 text-white'
                          : 'border-white/10 bg-[#060913] text-slate-400'
                      }`}
                    >
                      {sc === 'ward' ? 'Area' : sc}
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5 text-xs">
                  <select
                    value={selCountry.id}
                    onChange={(e) => {
                      const nextC =
                        GLOBAL_REGION_HIERARCHY.find((c) => c.id === e.target.value) ||
                        GLOBAL_REGION_HIERARCHY[0];
                      setDlCustomTarget(null);
                      setSelCountryId(nextC.id);
                      const firstS = nextC.states[0];
                      if (firstS) {
                        setSelStateId(firstS.id);
                        const firstD = firstS.districts[0];
                        if (firstD) {
                          setSelDistrictId(firstD.id);
                          if (firstD.wards[0]) setSelWardId(firstD.wards[0].id);
                        }
                      }
                    }}
                    className="h-9 w-full rounded-lg border border-white/15 bg-[#060913] px-2.5 text-xs text-slate-100"
                  >
                    {GLOBAL_REGION_HIERARCHY.map((c) => (
                      <option key={c.id} value={c.id}>
                        Country: {c.name}
                      </option>
                    ))}
                  </select>

                  {dlScope !== 'country' && selCountry.states.length > 0 && (
                    <select
                      value={selState?.id || ''}
                      onChange={(e) => {
                        const nextS = selCountry.states.find((s) => s.id === e.target.value);
                        setDlCustomTarget(null);
                        if (nextS) {
                          setSelStateId(nextS.id);
                          const firstD = nextS.districts[0];
                          if (firstD) {
                            setSelDistrictId(firstD.id);
                            if (firstD.wards[0]) setSelWardId(firstD.wards[0].id);
                          }
                        }
                      }}
                      className="h-9 w-full rounded-lg border border-white/15 bg-[#060913] px-2.5 text-xs text-slate-100"
                    >
                      {selCountry.states.map((s) => (
                        <option key={s.id} value={s.id}>
                          State: {s.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {(dlScope === 'district' || dlScope === 'ward') && selState && selState.districts.length > 0 && (
                    <select
                      value={selDistrict?.id || ''}
                      onChange={(e) => {
                        const nextD = selState.districts.find((d) => d.id === e.target.value);
                        setDlCustomTarget(null);
                        if (nextD) {
                          setSelDistrictId(nextD.id);
                          if (nextD.wards[0]) setSelWardId(nextD.wards[0].id);
                        }
                      }}
                      className="h-9 w-full rounded-lg border border-white/15 bg-[#060913] px-2.5 text-xs text-slate-100"
                    >
                      {selState.districts.map((d) => (
                        <option key={d.id} value={d.id}>
                          District: {d.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {dlScope === 'ward' && selDistrict && selDistrict.wards.length > 0 && (
                    <select
                      value={selWard?.id || ''}
                      onChange={(e) => {
                        setDlCustomTarget(null);
                        setSelWardId(e.target.value);
                      }}
                      className="h-9 w-full rounded-lg border border-white/15 bg-[#060913] px-2.5 text-xs text-slate-100"
                    >
                      {selDistrict.wards.map((w) => (
                        <option key={w.id} value={w.id}>
                          Area: {w.name}
                          {w.localLabel ? ` (${w.localLabel})` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* File count, MB, and Background vs Live Speed Notice */}
                <div className="rounded-lg border border-white/8 bg-[#060913] p-2.5 space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-300 font-semibold truncate">
                      {selectedDownloadTarget.opt.name}
                    </span>
                    <span className="font-mono-tabular text-sky-300 shrink-0">
                      ~{selectedDownloadTarget.estimate.estimatedFiles} files · {selectedDownloadTarget.estimate.sizeLabel}
                    </span>
                  </div>
                  <p className="text-[10px] leading-snug text-slate-400">
                    {selectedDownloadTarget.estimate.backgroundEtaLabel}. Live driving zoom loads roads in{' '}
                    {selectedDownloadTarget.estimate.liveEtaLabel}. Your car stays right where you are!
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={activeJobsCount >= 3 || forceOffline}
                    onClick={() => {
                      void onStartLocationPackDownload(
                        selectedDownloadTarget.opt,
                        selectedDownloadTarget.estimate.packMb,
                        selectedDownloadTarget.scope,
                      );
                    }}
                    className="h-9 rounded-lg bg-sky-500 text-xs font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{activeJobsCount > 0 ? 'Add Download' : 'Download'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void onExportRegionBundle(
                        selectedDownloadTarget.opt.name,
                        selectedDownloadTarget.opt.lat,
                        selectedDownloadTarget.opt.lon,
                      ).then((res) => {
                        setExportStatus(`Saved ${res.exportedChunks} chunks (.json)`);
                        window.setTimeout(() => setExportStatus(null), 2400);
                      });
                    }}
                    className="h-9 rounded-lg border border-white/15 bg-[#060913] text-xs font-medium text-slate-200 hover:bg-white/10 flex items-center justify-center gap-1.5"
                  >
                    <FileDown className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>{exportStatus || 'Save .json'}</span>
                  </button>
                </div>
              </div>

              {/* Concurrent Background Jobs List (Never Interrupts Active Driving) */}
              {bgDownloads.length > 0 && (
                <div className="space-y-2">
                  <div className="flex justify-between text-[11px] text-slate-400 px-0.5">
                    <span>Download Library ({bgDownloads.length})</span>
                    <span>Max 3 simultaneous</span>
                  </div>
                  {bgDownloads.map((job) => {
                    const pct = job.progress
                      ? Math.min(
                          100,
                          Math.round(
                            (job.progress.completedItems / Math.max(1, job.progress.totalItems)) * 100,
                          ),
                        )
                      : job.status === 'done'
                        ? 100
                        : 0;
                    return (
                      <div
                        key={job.id}
                        className="rounded-xl border border-white/10 bg-[#0d1527] p-2.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-white truncate">{job.target.name}</span>
                          <span className="font-mono-tabular text-sky-300 shrink-0">
                            {job.status === 'done' ? 'Ready' : `${pct}%`}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full transition-all duration-150 ${
                              job.status === 'done'
                                ? 'bg-emerald-400'
                                : job.status === 'error'
                                  ? 'bg-red-400'
                                  : 'bg-sky-400'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="text-slate-400 truncate">
                            {job.status === 'done'
                              ? 'Saved offline — tap Show to drive here'
                              : job.error || job.progress?.statusText}
                          </span>
                          {job.status === 'downloading' ? (
                            <button
                              type="button"
                              onClick={() => onCancelDownloadJob(job.id)}
                              className="text-amber-300 font-semibold shrink-0"
                            >
                              Cancel
                            </button>
                          ) : job.status === 'done' ? (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  onAcknowledgeDownloadJob(job.id);
                                  jumpImmediately(job.target);
                                }}
                                className="rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-slate-950"
                              >
                                Show in Game
                              </button>
                              <button
                                type="button"
                                onClick={() => onDismissDownloadJob(job.id)}
                                className="text-slate-400 hover:text-white"
                              >
                                Hide
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onDismissDownloadJob(job.id)}
                              className="text-slate-400 hover:text-white shrink-0"
                            >
                              Dismiss
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* MAP & SKY APP */}
          {activeApp === 'mapstyle' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Map Style
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {OSM_LAYERS.map((layer) => (
                    <button
                      key={layer.id}
                      type="button"
                      onClick={() => onSelectLayer(layer)}
                      className={`h-8 px-2.5 rounded-lg border text-xs font-medium ${
                        layer.id === activeLayer.id
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-[#060913] text-slate-300'
                      }`}
                    >
                      {layer.shortName}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onToggleGraticule}
                  className={`h-10 rounded-xl border text-xs font-medium ${
                    showGraticule
                      ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                      : 'border-white/10 bg-[#0d1527] text-slate-300'
                  }`}
                >
                  Grid: {showGraticule ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={onToggleAtmosphere}
                  className={`h-10 rounded-xl border text-xs font-medium ${
                    showAtmosphere
                      ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                      : 'border-white/10 bg-[#0d1527] text-slate-300'
                  }`}
                >
                  Sky: {showAtmosphere ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={onToggleSolarLighting}
                  className={`h-10 rounded-xl border text-xs font-medium ${
                    solarLighting
                      ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                      : 'border-white/10 bg-[#0d1527] text-slate-300'
                  }`}
                >
                  Solar Light: {solarLighting ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={onToggleAutoSpin}
                  className={`h-10 rounded-xl border text-xs font-medium ${
                    autoSpin
                      ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                      : 'border-white/10 bg-[#0d1527] text-slate-300'
                  }`}
                >
                  Globe Spin: {autoSpin ? 'On' : 'Off'}
                </button>
              </div>
            </div>
          )}

          {/* SETTINGS & DIAGNOSTIC LOGS APP */}
          {activeApp === 'settings' && (
            <div className="space-y-3">
              {/* Game Session Control: Pause / Resume / Continue / Quit Game */}
              {driveMode && (onTogglePause || onQuitGame) && (
                <div className="rounded-xl border border-sky-400/35 bg-[#0c1a2e] p-3 space-y-2">
                  <div className="text-xs font-semibold text-white">Game Menu</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {onTogglePause && (
                      <button
                        type="button"
                        onClick={() => {
                          onTogglePause();
                          if (gamePaused) onClose();
                        }}
                        className="h-9 rounded-lg bg-emerald-500 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                      >
                        {gamePaused ? 'Resume' : 'Pause'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (gamePaused && onTogglePause) onTogglePause();
                        onClose();
                      }}
                      className="h-9 rounded-lg border border-sky-400/45 bg-sky-500/20 text-xs font-semibold text-sky-200 hover:bg-sky-500/30"
                    >
                      Continue
                    </button>
                  </div>
                  {onQuitGame && (
                    <button
                      type="button"
                      onClick={onQuitGame}
                      className="w-full h-9 rounded-lg border border-red-400/50 bg-red-950/60 text-xs font-semibold text-red-200 hover:bg-red-900/70"
                    >
                      Quit Game (Stop Sound &amp; Exit)
                    </button>
                  )}
                </div>
              )}

              {/* Quality */}
              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2">
                <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Gauge className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                  <span>Graphics Quality</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['low', 'medium', 'high'] as GraphicsQuality[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onChangeQuality(preset)}
                      className={`h-9 rounded-lg border text-xs font-semibold capitalize ${
                        quality === preset
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-white/10 bg-[#060913] text-slate-300'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Audio & Network Mode */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onToggleAudioMuted}
                  className={`h-10 rounded-xl border px-3 text-xs font-medium flex items-center justify-center gap-1.5 ${
                    !audioMuted
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/10 bg-[#0d1527] text-slate-300'
                  }`}
                >
                  {audioMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                  <span>{audioMuted ? 'Muted' : 'Audio On'}</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleForceOffline}
                  className={`h-10 rounded-xl border px-3 text-xs font-medium flex items-center justify-center gap-1.5 ${
                    forceOffline
                      ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                      : 'border-white/10 bg-[#0d1527] text-slate-300'
                  }`}
                >
                  {forceOffline ? <WifiOff className="h-4 w-4" /> : <Wifi className="h-4 w-4 text-sky-400" />}
                  <span>{forceOffline ? 'Offline 3D' : 'Online OSM'}</span>
                </button>
              </div>

              {/* Refresh Current Spot + Cache + Full Reset */}
              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-medium">Stored Map Cache</span>
                  <span className="font-mono-tabular text-sky-300">{cachedMbText}</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onRefreshCurrentSpot();
                    setSpotRefreshedFeedback(true);
                    window.setTimeout(() => setSpotRefreshedFeedback(false), 1800);
                  }}
                  className="w-full h-10 rounded-lg border border-sky-400/45 bg-sky-500/15 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{spotRefreshedFeedback ? 'Refreshing Area...' : 'Refresh Current Location'}</span>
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
                    className="h-9 rounded-lg border border-amber-400/35 bg-[#060913] text-xs font-medium text-amber-200 hover:bg-amber-500/15 flex items-center justify-center gap-1.5"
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
                    className="h-9 rounded-lg border border-rose-400/40 bg-[#060913] text-xs font-medium text-rose-200 hover:bg-rose-500/15 flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Full Reset</span>
                  </button>
                </div>
              </div>

              {/* Diagnostic & Error Log Drawer */}
              <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3 space-y-2">
                <button
                  type="button"
                  onClick={() => setLogOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-semibold text-white"
                >
                  <span className="flex items-center gap-1.5">
                    {errorCount > 0 ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    )}
                    <span>System &amp; Error Log ({logs.length})</span>
                  </span>
                  <span className="text-[11px] text-sky-300">{logOpen ? 'Hide' : 'Open'}</span>
                </button>

                {logOpen && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const text = logs
                            .map((l) => `[${l.time}] [${l.level.toUpperCase()}] ${l.message}${l.detail ? ` — ${l.detail}` : ''}`)
                            .join('\n');
                          void navigator.clipboard?.writeText(text);
                          setLogCopied(true);
                          window.setTimeout(() => setLogCopied(false), 1500);
                        }}
                        className="h-7 px-2 rounded border border-white/15 bg-[#060913] text-[10px] text-slate-200 flex items-center gap-1"
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>{logCopied ? 'Copied' : 'Copy Log'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => clearAppLogs()}
                        className="h-7 px-2 rounded border border-white/15 bg-[#060913] text-[10px] text-slate-300"
                      >
                        Clear
                      </button>
                    </div>

                    <div className="max-h-44 overflow-y-auto thin-scroll space-y-1 rounded-lg border border-white/10 bg-[#060913] p-2">
                      {logs.length === 0 ? (
                        <div className="text-[10px] text-slate-500 text-center py-2">
                          No issues or events logged yet.
                        </div>
                      ) : (
                        logs.map((item) => (
                          <div key={item.id} className="text-[10px] leading-snug border-b border-white/5 pb-1 last:border-b-0">
                            <span className="font-mono-tabular text-slate-500 mr-1.5">{item.time}</span>
                            <span
                              className={`font-bold uppercase mr-1.5 ${
                                item.level === 'error'
                                  ? 'text-red-400'
                                  : item.level === 'warn'
                                    ? 'text-amber-300'
                                    : 'text-sky-300'
                              }`}
                            >
                              {item.level}
                            </span>
                            <span className="text-slate-200">{item.message}</span>
                            {item.detail && <div className="text-slate-400 truncate">{item.detail}</div>}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ATTRIBUTION APP */}
          {activeApp === 'about' && (
            <div className="rounded-xl border border-white/10 bg-[#0d1527] p-3.5 space-y-2.5 text-xs text-slate-300">
              <div className="flex items-center gap-2 font-semibold text-white">
                <ArrowLeft className="h-4 w-4 text-sky-400 hidden" aria-hidden="true" />
                <Globe2 className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <span>TerraOSM · Data &amp; Attribution</span>
              </div>
              <p className="text-[11px] leading-relaxed">
                Streets, roads, waterbodies, and building footprints come from{' '}
                <a
                  href="https://www.openstreetmap.org/copyright"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 underline"
                >
                  OpenStreetMap contributors
                </a>{' '}
                (ODbL).
              </p>
              <p className="text-[11px] leading-relaxed">
                Terrain elevations come from AWS Open Data / Mapzen Terrarium elevation tiles.
              </p>
            </div>
          )}
        </div>

        {/* Fixed Smartphone Bottom Dock: Call · Messages · Contacts */}
        <div className="px-5 py-2.5 border-t border-white/10 bg-[#050811] flex items-center justify-around shrink-0">
          <button
            type="button"
            onClick={() => setActiveApp('call')}
            aria-label="Open Call app"
            className={`flex flex-col items-center gap-1 px-4 py-1.5 rounded-2xl transition-colors ${
              activeApp === 'call'
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <div className="h-9 w-9 rounded-2xl bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center shadow-lg">
              <PhoneCall className="h-4.5 w-4.5 text-white" aria-hidden="true" />
            </div>
            <span className="text-[10px] font-semibold">Call</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveApp('messages')}
            aria-label="Open Messages app"
            className={`relative flex flex-col items-center gap-1 px-4 py-1.5 rounded-2xl transition-colors ${
              activeApp === 'messages'
                ? 'bg-sky-500/20 text-sky-300'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <div className="h-9 w-9 rounded-2xl bg-gradient-to-br from-sky-500 to-blue-600 flex items-center justify-center shadow-lg">
              <MessageSquare className="h-4.5 w-4.5 text-white" aria-hidden="true" />
            </div>
            <span className="text-[10px] font-semibold">Messages</span>
            {(dispatchState.status === 'arrived' || Boolean(sensorAlert)) && (
              <span className="absolute top-1 right-3 h-2.5 w-2.5 rounded-full bg-red-500 border border-[#050811]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveApp('contacts')}
            aria-label="Open Contacts app"
            className={`flex flex-col items-center gap-1 px-4 py-1.5 rounded-2xl transition-colors ${
              activeApp === 'contacts'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <div className="h-9 w-9 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center shadow-lg">
              <Users className="h-4.5 w-4.5 text-white" aria-hidden="true" />
            </div>
            <span className="text-[10px] font-semibold">Contacts</span>
          </button>
        </div>
      </div>
    </div>
  );
}
