import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Car,
  CheckCircle2,
  Download,
  Flame,
  Globe2,
  Info,
  LocateFixed,
  Minus,
  Pause,
  Plane,
  Play,
  Plus,
  Power,
  ShieldAlert,
  Smartphone,
  Volume2,
  X,
} from 'lucide-react';
import type { BackgroundDownloadJob } from '../App';
import { OsmLayerConfig } from '../globe/osmLayers';
import { formatCoord } from '../globe/projection';
import {
  ActivitySnapshot,
  formatByteSize,
  formatTransferSpeed,
  getActivitySnapshot,
  subscribeActivityTracker,
} from '../street/activityTracker';
import { getAppErrorCount, subscribeAppLogs } from '../street/appLog';
import {
  ActiveMissionSnapshot,
  BUS_VEHICLE_IDS,
  BusServiceType,
  EnvironmentSettings,
  FIXED_WING_IDS,
  GeoNavDestination,
  PhoneSmsKind,
  PhoneSmsMessage,
  RadarSnapshot,
} from '../street/missionTypes';
import { CacheStats, RegionPackOption } from '../street/offlineCache';
import { RegionScopeLevel } from '../street/regionHierarchy';
import { GraphicsQuality } from '../street/streetWorldBuilder';
import { DriveInputState } from '../street/testCar';
import {
  getSteeringModeForVehicle,
  getWheelStyleForVehicle,
  VehicleControlSettings,
  VehicleId,
} from '../street/vehicles/vehicleRegistry';
import { DriveCameraMode, TelemetryState } from './GlobeCanvas';
import InGamePhone, { PhoneAppId } from './InGamePhone';
import LocationPickerModal from './LocationPickerModal';
import MiniMapRadar from './MiniMapRadar';
import SteeringWheel from './SteeringWheel';
import WorldNavModal from './WorldNavModal';

interface GlobeOverlayProps {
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
  forceOffline: boolean;
  onToggleForceOffline: () => void;
  driveMode: boolean;
  autoDriveEnabled: boolean;
  onToggleAutoDrive: () => void;
  onToggleDriveMode: () => void;
  followCar: boolean;
  onToggleFollowCar: () => void;
  driveCameraMode: DriveCameraMode;
  onCycleDriveCamera: () => void;
  onRecenterCar: () => void;
  onCraneRelocate: () => void;
  onEnterVehicle: () => void;
  onSetDriveInput: (key: keyof DriveInputState, active: boolean) => void;
  onSetSteerAnalog: (val: number) => void;
  onResetDriveInputs: () => void;
  onFlyTo: (
    lat: number,
    lon: number,
    altitudeRatio: number,
    showMarker?: boolean,
    label?: string,
    localLabel?: string,
    preserveDrive?: boolean,
    autoDrive?: boolean,
  ) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onRefreshCurrentSpot: () => void;
  activeVehicleId: VehicleId;
  onQuickSwitchVehicle: () => void;
  onSelectVehicleDirect: (id: VehicleId) => void;
  onRequestDispatchVehicle: (id: VehicleId) => void;
  vehicleControlSettings: VehicleControlSettings;
  onUpdateVehicleControlSettings: (next: VehicleControlSettings) => void;
  quality: GraphicsQuality;
  onChangeQuality: (q: GraphicsQuality) => void;
  audioMuted: boolean;
  onToggleAudioMuted: () => void;
  onHorn: () => void;
  phoneOpen: boolean;
  onSetPhoneOpen: (open: boolean) => void;
  cacheStats: CacheStats | null;
  onClearCache: () => void;
  selectedRegionId: string;
  packSizeMb: number;
  bgDownloads: BackgroundDownloadJob[];
  bgDownload: BackgroundDownloadJob | null;
  onDownloadRegionPack: (regionId: string, packMb: number) => void;
  onStartLocationPackDownload: (
    location: RegionPackOption,
    packMb: number,
    scopeLevel?: RegionScopeLevel,
  ) => Promise<boolean>;
  onCancelDownloadJob: (jobId?: string) => void;
  onAcknowledgeDownloadJob: (jobId: string) => void;
  onDismissDownloadJob: (jobId?: string) => void;
  onExportRegionBundle: (regionName: string, lat?: number, lon?: number) => Promise<{ exportedChunks: number; bytes: number }>;
  telemetry: TelemetryState;
  pinnedLabel: string | null;
  radarRef: MutableRefObject<RadarSnapshot>;
  busServiceType: BusServiceType;
  onChangeBusServiceType: (t: BusServiceType) => void;
  activeMission: ActiveMissionSnapshot | null;
  onPinDestination: (wx: number, wz: number) => void;
  onClearDestination: () => void;
  phoneMessages: PhoneSmsMessage[];
  unreadSmsCount: number;
  onPhoneMessage: (msg: { sender: string; title: string; body: string; kind: PhoneSmsKind }) => void;
  onClearPhoneMessages: () => void;
  onMarkMessagesRead: () => void;
  gamePaused: boolean;
  onTogglePause: () => void;
  onQuitGame: () => void;
  geoNavDestination: GeoNavDestination | null;
  worldNavOpen: boolean;
  onSetWorldNavOpen: (open: boolean) => void;
  globePickMode: boolean;
  onStartGlobePick: () => void;
  onCancelGlobePick: () => void;
  onNavigateToGeo: (dest: GeoNavDestination) => void;
  planeGearOverride?: boolean | null;
  onTogglePlaneGear?: () => void;
}

function SteerSliderControl({ onSteerChange }: { onSteerChange: (val: number) => void }) {
  const [sliderVal, setSliderVal] = useState(0);
  useEffect(() => () => onSteerChange(0), [onSteerChange]);

  return (
    <div className="w-[152px] sm:w-[180px] rounded-2xl border border-white/15 bg-[#0a101f]/85 px-3 py-2.5 shadow-xl space-y-1">
      <div className="flex justify-between text-[10px] font-semibold text-slate-300">
        <span>L</span>
        <span className="text-sky-300">Steer</span>
        <span>R</span>
      </div>
      <input
        type="range"
        min={-100}
        max={100}
        step={2}
        value={sliderVal}
        aria-label="Steering slider"
        onChange={(e) => {
          const v = Number(e.target.value);
          setSliderVal(v);
          // Positive steerAnalog turns left (+1), negative turns right (-1)
          onSteerChange(-v / 100);
        }}
        onPointerUp={() => {
          setSliderVal(0);
          onSteerChange(0);
        }}
        onPointerCancel={() => {
          setSliderVal(0);
          onSteerChange(0);
        }}
        className="w-full touch-none accent-sky-400 cursor-pointer"
      />
    </div>
  );
}

function VirtualJoystickControl({
  onSteerChange,
  onSetDriveInput,
}: {
  onSteerChange: (val: number) => void;
  onSetDriveInput: (key: keyof DriveInputState, active: boolean) => void;
}) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const activeRef = useRef(false);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const el = padRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = rect.width * 0.36;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR && d > 0) {
        dx = (dx / d) * maxR;
        dy = (dy / d) * maxR;
      }
      setKnob({ x: dx, y: dy });
      const nx = dx / maxR;
      const ny = dy / maxR;
      onSteerChange(Math.abs(nx) < 0.08 ? 0 : -nx);
      onSetDriveInput('forward', ny < -0.34);
      onSetDriveInput('backward', ny > 0.34);
    },
    [onSetDriveInput, onSteerChange],
  );

  const release = useCallback(() => {
    activeRef.current = false;
    setKnob({ x: 0, y: 0 });
    onSteerChange(0);
    onSetDriveInput('forward', false);
    onSetDriveInput('backward', false);
  }, [onSetDriveInput, onSteerChange]);

  useEffect(() => () => release(), [release]);

  return (
    <div
      ref={padRef}
      role="slider"
      aria-label="Steering joystick"
      aria-valuemin={-100}
      aria-valuemax={100}
      aria-valuenow={Math.round(-knob.x * 2)}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        activeRef.current = true;
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (!activeRef.current) return;
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      className="touch-none select-none relative h-[106px] w-[106px] rounded-full border-2 border-white/25 bg-[#0a101f]/65 shadow-xl flex items-center justify-center cursor-grab active:cursor-grabbing"
    >
      <div className="pointer-events-none absolute inset-4 rounded-full border border-white/10" />
      <div
        className="pointer-events-none h-11 w-11 rounded-full border-2 border-sky-300 bg-sky-500/80 shadow-lg"
        style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
      />
    </div>
  );
}

function PhoneTiltControl({ onSteerChange }: { onSteerChange: (val: number) => void }) {
  const [permissionState, setPermissionState] = useState<'ready' | 'needs-tap' | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return 'unsupported';
    }
    const devEvt = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    return typeof devEvt.requestPermission === 'function' ? 'needs-tap' : 'ready';
  });
  const [tiltNormalized, setTiltNormalized] = useState(0);
  const zeroOffsetRef = useRef<number | null>(null);

  useEffect(() => {
    if (permissionState !== 'ready') return;

    const handler = (ev: DeviceOrientationEvent) => {
      // Handle portrait (gamma) and landscape orientation naturally
      const isLandscape = window.innerWidth > window.innerHeight;
      const rawDeg = isLandscape ? (ev.beta ?? 0) : (ev.gamma ?? 0);
      if (zeroOffsetRef.current === null) {
        zeroOffsetRef.current = rawDeg;
      }
      const deltaDeg = rawDeg - zeroOffsetRef.current;
      const clamped = Math.max(-36, Math.min(36, deltaDeg));
      const norm = Math.abs(clamped) < 3.5 ? 0 : -clamped / 36;
      setTiltNormalized(clamped / 36);
      onSteerChange(norm);
    };

    window.addEventListener('deviceorientation', handler);
    return () => {
      window.removeEventListener('deviceorientation', handler);
      onSteerChange(0);
    };
  }, [onSteerChange, permissionState]);

  const requestIosPermission = async () => {
    const devEvt = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devEvt.requestPermission === 'function') {
      try {
        const res = await devEvt.requestPermission();
        if (res === 'granted') {
          zeroOffsetRef.current = null;
          setPermissionState('ready');
        } else {
          setPermissionState('unsupported');
        }
      } catch {
        setPermissionState('unsupported');
      }
    }
  };

  if (permissionState === 'needs-tap') {
    return (
      <button
        type="button"
        onClick={() => void requestIosPermission()}
        className="h-12 px-3.5 rounded-2xl border border-sky-400/60 bg-[#0a101f]/90 text-xs font-semibold text-sky-200 shadow-xl"
      >
        Enable Tilt Steer
      </button>
    );
  }

  return (
    <div className="rounded-2xl border border-white/15 bg-[#0a101f]/85 px-3 py-2 shadow-xl space-y-1.5 min-w-[136px]">
      <div className="flex items-center justify-between gap-2 text-[10px]">
        <span className="font-semibold text-sky-300">Tilt Steer</span>
        <button
          type="button"
          onClick={() => {
            zeroOffsetRef.current = null;
          }}
          className="text-slate-300 hover:text-white underline"
        >
          Zero
        </button>
      </div>
      <div className="relative h-2 w-full rounded-full bg-slate-800 overflow-hidden">
        <div
          className="absolute top-0 bottom-0 w-3 rounded-full bg-sky-400 transition-transform duration-75"
          style={{ left: `calc(${50 + tiltNormalized * 42}% - 6px)` }}
        />
      </div>
    </div>
  );
}

export default function GlobeOverlay({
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
  forceOffline,
  onToggleForceOffline,
  driveMode,
  autoDriveEnabled,
  onToggleAutoDrive,
  onToggleDriveMode,
  followCar,
  onToggleFollowCar,
  driveCameraMode,
  onCycleDriveCamera,
  onRecenterCar,
  onCraneRelocate,
  onEnterVehicle,
  onSetDriveInput,
  onSetSteerAnalog,
  onResetDriveInputs,
  onFlyTo,
  onZoomIn,
  onZoomOut,
  onResetView,
  onRefreshCurrentSpot,
  activeVehicleId,
  onQuickSwitchVehicle,
  onSelectVehicleDirect,
  onRequestDispatchVehicle,
  vehicleControlSettings,
  onUpdateVehicleControlSettings,
  quality,
  onChangeQuality,
  audioMuted,
  onToggleAudioMuted,
  onHorn,
  phoneOpen,
  onSetPhoneOpen,
  cacheStats,
  onClearCache,
  selectedRegionId,
  packSizeMb,
  bgDownloads,
  bgDownload,
  onDownloadRegionPack,
  onStartLocationPackDownload,
  onCancelDownloadJob,
  onAcknowledgeDownloadJob,
  onDismissDownloadJob,
  onExportRegionBundle,
  telemetry,
  pinnedLabel,
  radarRef,
  busServiceType,
  onChangeBusServiceType,
  activeMission,
  onPinDestination,
  onClearDestination,
  phoneMessages,
  unreadSmsCount,
  onPhoneMessage,
  onClearPhoneMessages,
  onMarkMessagesRead,
  gamePaused,
  onTogglePause,
  onQuitGame,
  geoNavDestination,
  worldNavOpen,
  onSetWorldNavOpen,
  globePickMode,
  onStartGlobePick,
  onCancelGlobePick,
  onNavigateToGeo,
  planeGearOverride = null,
  onTogglePlaneGear,
}: GlobeOverlayProps) {
  const [activityOpen, setActivityOpen] = useState(false);
  const [phoneInitialApp, setPhoneInitialApp] = useState<PhoneAppId>('home');
  const [errorCount, setErrorCount] = useState<number>(() => getAppErrorCount());
  const [activitySnap, setActivitySnap] = useState<ActivitySnapshot>(() => getActivitySnapshot());
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const [floatingHudSms, setFloatingHudSms] = useState<PhoneSmsMessage | null>(null);
  const lastSeenSmsIdRef = useRef<string | null>(phoneMessages[0]?.id ?? null);

  useEffect(() => {
    const newest = phoneMessages[0];
    if (!newest || newest.id === lastSeenSmsIdRef.current) return;
    lastSeenSmsIdRef.current = newest.id;
    if (!phoneOpen) {
      setFloatingHudSms(newest);
      const t = window.setTimeout(() => {
        setFloatingHudSms((cur) => (cur?.id === newest.id ? null : cur));
      }, 6500);
      return () => window.clearTimeout(t);
    }
  }, [phoneMessages, phoneOpen]);
  const [activeKeys, setActiveKeys] = useState<DriveInputState>({
    forward: false,
    backward: false,
    left: false,
    right: false,
    brake: false,
    climb: false,
    descend: false,
    strafeLeft: false,
    strafeRight: false,
  });

  useEffect(() => {
    return subscribeAppLogs(() => setErrorCount(getAppErrorCount()));
  }, []);

  useEffect(() => {
    return subscribeActivityTracker(() => setActivitySnap(getActivitySnapshot()));
  }, []);

  const handleLocateMe = useCallback(() => {
    setLocationPickerOpen(true);
  }, []);

  void selectedRegionId;
  void packSizeMb;
  void onDownloadRegionPack;
  void pinnedLabel;

  const setDriveControl = (key: keyof DriveInputState, active: boolean) => {
    onSetDriveInput(key, active);
    setActiveKeys((prev) => (prev[key] === active ? prev : { ...prev, [key]: active }));
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key === 'Escape') {
        if (phoneOpen) onSetPhoneOpen(false);
        setActivityOpen(false);
        return;
      }

      if (!driveMode || telemetry.viewMode !== 'street' || phoneOpen) return;

      const k = e.key.toLowerCase();
      if (k === 'h') {
        e.preventDefault();
        onHorn();
      } else if (k === 'r') {
        e.preventDefault();
        onCraneRelocate();
      } else if (k === 'f') {
        e.preventDefault();
        if (telemetry.nearBoardableVehicle) onEnterVehicle();
      } else if (k === 'c' || k === 'v') {
        e.preventDefault();
        onCycleDriveCamera();
      } else if (k === 'w' || e.key === 'ArrowUp') {
        e.preventDefault();
        setDriveControl('forward', true);
      } else if (k === 's' || e.key === 'ArrowDown') {
        e.preventDefault();
        setDriveControl('backward', true);
      } else if (k === 'a' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setDriveControl('left', true);
      } else if (k === 'd' || e.key === 'ArrowRight') {
        e.preventDefault();
        setDriveControl('right', true);
      } else if (k === 'g') {
        if (FIXED_WING_IDS.has(activeVehicleId) && onTogglePlaneGear) {
          e.preventDefault();
          onTogglePlaneGear();
        }
      } else if (k === 'q' || e.key === 'Shift') {
        setDriveControl('climb', true);
      } else if (k === 'e' || e.key === 'Control') {
        setDriveControl('descend', true);
      } else if (e.code === 'Space') {
        e.preventDefault();
        setDriveControl('brake', true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (!driveMode || telemetry.viewMode !== 'street') return;
      const k = e.key.toLowerCase();
      if (k === 'w' || e.key === 'ArrowUp') setDriveControl('forward', false);
      else if (k === 's' || e.key === 'ArrowDown') setDriveControl('backward', false);
      else if (k === 'a' || e.key === 'ArrowLeft') setDriveControl('left', false);
      else if (k === 'd' || e.key === 'ArrowRight') setDriveControl('right', false);
      else if (k === 'q' || e.key === 'Shift') setDriveControl('climb', false);
      else if (k === 'e' || e.key === 'Control') setDriveControl('descend', false);
      else if (e.code === 'Space') setDriveControl('brake', false);
    };

    const onBlur = () => {
      onResetDriveInputs();
      setActiveKeys({
        forward: false,
        backward: false,
        left: false,
        right: false,
        brake: false,
        climb: false,
        descend: false,
      });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    driveMode,
    telemetry.viewMode,
    telemetry.nearBoardableVehicle,
    activeVehicleId,
    onTogglePlaneGear,
    phoneOpen,
    onSetPhoneOpen,
    onHorn,
    onCraneRelocate,
    onEnterVehicle,
    onCycleDriveCamera,
    onSetDriveInput,
    onResetDriveInputs,
  ]);

  useEffect(() => {
    if (!driveMode) {
      setActiveKeys({
        forward: false,
        backward: false,
        left: false,
        right: false,
        brake: false,
        climb: false,
        descend: false,
      });
    }
  }, [driveMode]);

  const cachedMbText = cacheStats ? `${(cacheStats.totalBytes / (1024 * 1024)).toFixed(1)} MB` : '0.0 MB';
  const displayLat = telemetry.cursorLat ?? telemetry.centerLat;
  const displayLon = telemetry.cursorLon ?? telemetry.centerLon;
  const altitudeText =
    telemetry.altitudeKm >= 100
      ? `${Math.round(telemetry.altitudeKm).toLocaleString()} km`
      : telemetry.altitudeKm >= 1
        ? `${telemetry.altitudeKm.toFixed(1)} km`
        : `${Math.round(telemetry.altitudeKm * 1000)} m`;

  const isCleanDriveHud = driveMode && telemetry.viewMode === 'street';
  const steeringMode = getSteeringModeForVehicle(vehicleControlSettings, activeVehicleId);
  const wheelStyle = getWheelStyleForVehicle(vehicleControlSettings, activeVehicleId);
  const isFlyingPlane =
    telemetry.activeVehicleCategory === 'air' && FIXED_WING_IDS.has(activeVehicleId);
  const isFlyingRocket =
    telemetry.activeVehicleCategory === 'air' && activeVehicleId === 'rocket';
  const isFlyingHeli =
    telemetry.activeVehicleCategory === 'air' && !isFlyingPlane && !isFlyingRocket;
  const effectivePlaneGearDown =
    telemetry.altitudeAboveGroundM < 11 ? true : planeGearOverride === true;
  const formattedAirAlt =
    telemetry.altitudeAboveGroundM >= 1000
      ? `${(telemetry.altitudeAboveGroundM / 1000).toFixed(1)} km`
      : `${telemetry.altitudeAboveGroundM}m`;

  const activeDownloads = bgDownloads.filter((j) => j.status === 'downloading');
  const unackCompletedJobs = bgDownloads.filter((j) => j.status === 'done' && !j.acknowledged);
  const infoBadgeCount = unackCompletedJobs.length + (errorCount > 0 ? 1 : 0);

  const primaryPct = bgDownload?.progress
    ? Math.min(
        100,
        Math.round(
          (bgDownload.progress.completedItems / Math.max(1, bgDownload.progress.totalItems)) * 100,
        ),
      )
    : 0;
  const ringRadius = 15;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - primaryPct / 100);

  const backgroundActivities: string[] = [];
  if (telemetry.viewMode === 'street') {
    if (telemetry.loadingTiles > 0) {
      backgroundActivities.push(telemetry.streetStatusDetail || 'Loading live map tiles...');
    } else {
      backgroundActivities.push(telemetry.streetStatusDetail || 'Live OSM map ready');
    }
  } else {
    if (telemetry.loadingTiles > 0) {
      backgroundActivities.push(`Streaming ${telemetry.loadingTiles} globe tiles (${telemetry.loadingPercent}%)`);
    } else {
      backgroundActivities.push(`Globe map ready (${telemetry.loadedTiles} tiles)`);
    }
  }
  if (telemetry.dispatchState.status === 'en-route') {
    backgroundActivities.push(
      `Dispatching ${telemetry.dispatchState.vehicleName} (${telemetry.dispatchState.distanceMeters}m)`,
    );
  } else if (telemetry.dispatchState.status === 'arrived') {
    backgroundActivities.push(`${telemetry.dispatchState.vehicleName} ready nearby`);
  }

  // Dedicated external loading indicator (visible outside the [i] button during tile or pack fetches)
  const isFetchingDownload = activeDownloads.length > 0;
  const isFetchingTiles = telemetry.loadingTiles > 0;
  const showExternalLoadingBadge = isFetchingDownload || isFetchingTiles;
  const externalLoadPct = isFetchingDownload ? primaryPct : telemetry.loadingPercent;
  const externalLoadLabel = isFetchingDownload
    ? `${bgDownload?.target.name || 'Map Pack'}`
    : telemetry.loadingLabel || `Zoom ${telemetry.activeZoom} tiles`;

  const openPhoneAt = (app: PhoneAppId) => {
    setActivityOpen(false);
    setPhoneInitialApp(app);
    if (app === 'messages') onMarkMessagesRead();
    onSetPhoneOpen(true);
  };

  const steeringPadElement = (
    <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
      {steeringMode === 'wheel' ? (
        <SteeringWheel
          onSteerChange={onSetSteerAnalog}
          sizeScale={vehicleControlSettings.steeringScale}
          rimWidth={vehicleControlSettings.steeringRimWidth}
          styleVariant={isFlyingPlane && wheelStyle === 'auto' ? 'yoke' : wheelStyle}
          vehicleId={activeVehicleId}
        />
      ) : steeringMode === 'slider' ? (
        <SteerSliderControl onSteerChange={onSetSteerAnalog} />
      ) : steeringMode === 'joystick' ? (
        <VirtualJoystickControl
          onSteerChange={onSetSteerAnalog}
          onSetDriveInput={setDriveControl}
        />
      ) : steeringMode === 'tilt' ? (
        <PhoneTiltControl onSteerChange={onSetSteerAnalog} />
      ) : (
        <>
          <button
            type="button"
            aria-label="Turn left"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDriveControl('left', true);
            }}
            onPointerUp={() => setDriveControl('left', false)}
            onPointerCancel={() => setDriveControl('left', false)}
            onLostPointerCapture={() => setDriveControl('left', false)}
            className={`touch-control-pad h-13 w-13 sm:h-14 sm:w-14 rounded-2xl border flex items-center justify-center shadow-xl transition-colors ${
              activeKeys.left
                ? 'border-sky-300 bg-sky-500/40 text-white'
                : 'border-white/20 bg-[#0a101f]/85 text-slate-100 hover:bg-[#131d36]'
            }`}
          >
            <ArrowLeft className="h-6 w-6" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Turn right"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDriveControl('right', true);
            }}
            onPointerUp={() => setDriveControl('right', false)}
            onPointerCancel={() => setDriveControl('right', false)}
            onLostPointerCapture={() => setDriveControl('right', false)}
            className={`touch-control-pad h-13 w-13 sm:h-14 sm:w-14 rounded-2xl border flex items-center justify-center shadow-xl transition-colors ${
              activeKeys.right
                ? 'border-sky-300 bg-sky-500/40 text-white'
                : 'border-white/20 bg-[#0a101f]/85 text-slate-100 hover:bg-[#131d36]'
            }`}
          >
            <ArrowRight className="h-6 w-6" aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );

  const pedalsPadElement = (
    <div
      className={`pointer-events-auto flex flex-col gap-1.5 shrink-0 ${
        vehicleControlSettings.steeringSide === 'right' ? 'items-start' : 'items-end'
      }`}
    >
      {isFlyingHeli && (
        <div className="flex flex-col items-end gap-1.5">
          {/* Helicopter Side Bank / Tilt Left & Right */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Helicopter bank left"
              title="Tilt / glide left"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('strafeLeft', true);
              }}
              onPointerUp={() => setDriveControl('strafeLeft', false)}
              onPointerCancel={() => setDriveControl('strafeLeft', false)}
              onLostPointerCapture={() => setDriveControl('strafeLeft', false)}
              className={`touch-control-pad h-10 px-2.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1 shadow-xl ${
                activeKeys.strafeLeft
                  ? 'border-cyan-300 bg-cyan-500/45 text-white'
                  : 'border-cyan-400/45 bg-[#0a101f]/88 text-cyan-200'
              }`}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Tilt L</span>
            </button>
            <button
              type="button"
              aria-label="Helicopter bank right"
              title="Tilt / glide right"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('strafeRight', true);
              }}
              onPointerUp={() => setDriveControl('strafeRight', false)}
              onPointerCancel={() => setDriveControl('strafeRight', false)}
              onLostPointerCapture={() => setDriveControl('strafeRight', false)}
              className={`touch-control-pad h-10 px-2.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1 shadow-xl ${
                activeKeys.strafeRight
                  ? 'border-cyan-300 bg-cyan-500/45 text-white'
                  : 'border-cyan-400/45 bg-[#0a101f]/88 text-cyan-200'
              }`}
            >
              <span className="hidden sm:inline">Tilt R</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Helicopter descend"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('descend', true);
              }}
              onPointerUp={() => setDriveControl('descend', false)}
              onPointerCancel={() => setDriveControl('descend', false)}
              onLostPointerCapture={() => setDriveControl('descend', false)}
              className={`touch-control-pad h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1 shadow-xl ${
                activeKeys.descend
                  ? 'border-amber-300 bg-amber-500/45 text-white'
                  : 'border-amber-400/45 bg-[#0a101f]/88 text-amber-200'
              }`}
            >
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
              <span>Land</span>
            </button>
            <button
              type="button"
              aria-label="Helicopter climb"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('climb', true);
              }}
              onPointerUp={() => setDriveControl('climb', false)}
              onPointerCancel={() => setDriveControl('climb', false)}
              onLostPointerCapture={() => setDriveControl('climb', false)}
              className={`touch-control-pad h-10 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1 shadow-xl ${
                activeKeys.climb
                  ? 'border-sky-300 bg-sky-500/45 text-white'
                  : 'border-sky-400/50 bg-[#0a101f]/88 text-sky-200'
              }`}
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
              <span>Climb</span>
            </button>
          </div>
        </div>
      )}

      {isFlyingRocket ? (
        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              aria-label="Rocket retro descent"
              title="Descend / Retro burn (E / Ctrl)"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('descend', true);
              }}
              onPointerUp={() => setDriveControl('descend', false)}
              onPointerCancel={() => setDriveControl('descend', false)}
              onLostPointerCapture={() => setDriveControl('descend', false)}
              className={`touch-control-pad h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border text-[11px] font-semibold flex items-center gap-1 shadow-xl ${
                activeKeys.descend
                  ? 'border-amber-300 bg-amber-500/45 text-white'
                  : 'border-amber-400/45 bg-[#0a101f]/88 text-amber-200'
              }`}
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Descend</span>
            </button>
            <button
              type="button"
              aria-label="Rocket vertical climb boost"
              title="Launch / Climb boost (Q / Shift)"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('climb', true);
              }}
              onPointerUp={() => setDriveControl('climb', false)}
              onPointerCancel={() => setDriveControl('climb', false)}
              onLostPointerCapture={() => setDriveControl('climb', false)}
              className={`touch-control-pad h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border text-[11px] font-semibold flex items-center gap-1 shadow-xl ${
                activeKeys.climb
                  ? 'border-orange-300 bg-orange-500/50 text-white'
                  : 'border-orange-400/55 bg-[#0a101f]/88 text-orange-200'
              }`}
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Launch</span>
            </button>
          </div>

          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              aria-label="Rocket cut thrust"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('backward', true);
              }}
              onPointerUp={() => setDriveControl('backward', false)}
              onPointerCancel={() => setDriveControl('backward', false)}
              onLostPointerCapture={() => setDriveControl('backward', false)}
              className={`touch-control-pad h-11 sm:h-14 px-2.5 sm:px-3.5 rounded-2xl border text-[11px] font-bold flex items-center justify-center gap-1 shadow-xl transition-colors ${
                activeKeys.backward || activeKeys.brake
                  ? 'border-amber-300 bg-amber-500/45 text-white'
                  : 'border-amber-400/45 bg-[#0a101f]/88 text-amber-200'
              }`}
            >
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
              <span>Retro</span>
            </button>

            <button
              type="button"
              aria-label="Rocket main engine ignite"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('forward', true);
              }}
              onPointerUp={() => setDriveControl('forward', false)}
              onPointerCancel={() => setDriveControl('forward', false)}
              onLostPointerCapture={() => setDriveControl('forward', false)}
              className={`touch-control-pad h-11 sm:h-14 px-3 sm:px-4 rounded-2xl border text-[11px] font-bold flex items-center justify-center gap-1 shadow-xl transition-colors ${
                activeKeys.forward
                  ? 'border-orange-300 bg-orange-500/55 text-white'
                  : 'border-orange-400/60 bg-[#0a101f]/88 text-orange-200'
              }`}
            >
              <Flame className="h-4 w-4" aria-hidden="true" />
              <span>Ignite</span>
            </button>
          </div>
        </div>
      ) : isFlyingPlane ? (
        <div className="flex flex-col items-end gap-1">
          {/* Fixed-wing Aircraft Elevator / Pitch Trim */}
          <div className="flex items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              aria-label="Aircraft nose down / descend"
              title="Pitch nose down (E / Ctrl)"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('descend', true);
              }}
              onPointerUp={() => setDriveControl('descend', false)}
              onPointerCancel={() => setDriveControl('descend', false)}
              onLostPointerCapture={() => setDriveControl('descend', false)}
              className={`touch-control-pad h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border text-[11px] font-semibold flex items-center gap-1 shadow-xl ${
                activeKeys.descend
                  ? 'border-amber-300 bg-amber-500/45 text-white'
                  : 'border-amber-400/45 bg-[#0a101f]/88 text-amber-200'
              }`}
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Nose</span>
            </button>
            <button
              type="button"
              aria-label="Aircraft nose up / climb"
              title="Pitch nose up / takeoff rotate (Q / Shift)"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('climb', true);
              }}
              onPointerUp={() => setDriveControl('climb', false)}
              onPointerCancel={() => setDriveControl('climb', false)}
              onLostPointerCapture={() => setDriveControl('climb', false)}
              className={`touch-control-pad h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border text-[11px] font-semibold flex items-center gap-1 shadow-xl ${
                activeKeys.climb
                  ? 'border-sky-300 bg-sky-500/45 text-white'
                  : 'border-sky-400/50 bg-[#0a101f]/88 text-sky-200'
              }`}
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Nose</span>
            </button>
          </div>

          {/* Dedicated Jet Throttle, Airbrake & Retractable Landing Gear */}
          <div className="flex flex-wrap justify-end items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => onTogglePlaneGear?.()}
              title="Toggle Landing Gear (G)"
              aria-label="Toggle aircraft landing gear"
              className={`touch-control-pad h-11 px-2 sm:h-14 sm:px-3 rounded-2xl border text-[10px] font-bold flex flex-col items-center justify-center leading-tight shadow-xl ${
                effectivePlaneGearDown
                  ? 'border-emerald-400/60 bg-emerald-950/88 text-emerald-200'
                  : 'border-slate-400/40 bg-[#0a101f]/88 text-slate-300'
              }`}
            >
              <span>GEAR</span>
              <span className={effectivePlaneGearDown ? 'text-emerald-300' : 'text-sky-300'}>
                {effectivePlaneGearDown ? 'DN' : 'UP'}
              </span>
            </button>

            <button
              type="button"
              aria-label="Aircraft airbrake / reduce throttle"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('backward', true);
              }}
              onPointerUp={() => setDriveControl('backward', false)}
              onPointerCancel={() => setDriveControl('backward', false)}
              onLostPointerCapture={() => setDriveControl('backward', false)}
              className={`touch-control-pad h-11 px-2.5 sm:h-14 sm:px-3.5 rounded-2xl border text-[11px] font-bold flex items-center justify-center gap-1 shadow-xl transition-colors ${
                activeKeys.backward || activeKeys.brake
                  ? 'border-amber-300 bg-amber-500/45 text-white'
                  : 'border-amber-400/45 bg-[#0a101f]/88 text-amber-200'
              }`}
            >
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
              <span className="hidden xs:inline sm:inline">Brake</span>
            </button>

            <button
              type="button"
              aria-label="Aircraft jet thrust"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDriveControl('forward', true);
              }}
              onPointerUp={() => setDriveControl('forward', false)}
              onPointerCancel={() => setDriveControl('forward', false)}
              onLostPointerCapture={() => setDriveControl('forward', false)}
              className={`touch-control-pad h-11 px-2.5 sm:h-14 sm:px-4 rounded-2xl border text-[11px] font-bold flex items-center justify-center gap-1 shadow-xl transition-colors ${
                activeKeys.forward
                  ? 'border-sky-300 bg-sky-500/50 text-white'
                  : 'border-sky-400/55 bg-[#0a101f]/88 text-sky-200'
              }`}
            >
              <Plane className="h-4 w-4" aria-hidden="true" />
              <span>Thrust</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={onHorn}
            title="Horn (H)"
            aria-label="Honk vehicle horn"
            className="touch-control-pad h-13 w-12 sm:h-14 sm:w-auto sm:px-3.5 rounded-2xl border border-sky-400/45 bg-[#0a101f]/85 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 flex items-center justify-center gap-1.5 shadow-xl"
          >
            <Volume2 className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Horn</span>
          </button>

          <button
            type="button"
            aria-label="Reverse or brake"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDriveControl('backward', true);
            }}
            onPointerUp={() => setDriveControl('backward', false)}
            onPointerCancel={() => setDriveControl('backward', false)}
            onLostPointerCapture={() => setDriveControl('backward', false)}
            className={`touch-control-pad h-13 w-13 sm:h-14 sm:w-14 rounded-2xl border flex items-center justify-center shadow-xl transition-colors ${
              activeKeys.backward || activeKeys.brake
                ? 'border-amber-300 bg-amber-500/40 text-white'
                : 'border-amber-400/40 bg-[#0a101f]/85 text-amber-200 hover:bg-amber-500/20'
            }`}
          >
            <ArrowDown className="h-6 w-6" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="Drive forward"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDriveControl('forward', true);
            }}
            onPointerUp={() => setDriveControl('forward', false)}
            onPointerCancel={() => setDriveControl('forward', false)}
            onLostPointerCapture={() => setDriveControl('forward', false)}
            className={`touch-control-pad h-13 w-13 sm:h-14 sm:w-14 rounded-2xl border flex items-center justify-center shadow-xl transition-colors ${
              activeKeys.forward
                ? 'border-emerald-300 bg-emerald-500/45 text-white'
                : 'border-emerald-400/45 bg-[#0a101f]/85 text-emerald-200 hover:bg-emerald-500/25'
            }`}
          >
            <ArrowUp className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );

  const speedFxIntensity =
    driveMode && telemetry.carSpeedKmh > 110
      ? Math.min(1, (telemetry.carSpeedKmh - 110) / 1400)
      : 0;
  const rainFxActive =
    driveMode &&
    telemetry.altitudeAboveGroundM < 8500 &&
    (environment.weather === 'rain' || environment.weather === 'storm');

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {/* Subtle rain / storm atmospheric overlay */}
      {rainFxActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[4]"
          style={{
            background:
              environment.weather === 'storm'
                ? 'radial-gradient(circle at 50% 45%, rgba(20,32,54,0.06) 35%, rgba(8,15,28,0.42) 100%)'
                : 'radial-gradient(circle at 50% 45%, rgba(160,200,235,0.02) 40%, rgba(18,38,62,0.22) 100%)',
          }}
        />
      )}

      {/* High-speed radial speed-lines & edge vignette (scales up smoothly on jets / supersonic / rocket!) */}
      {speedFxIntensity > 0.02 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[5]"
          style={{
            opacity: Math.min(0.82, speedFxIntensity * 0.85),
            background:
              'repeating-conic-gradient(from 0deg at 50% 50%, rgba(255,255,255,0.0) 0deg 8deg, rgba(210,238,255,0.28) 8.4deg 9.1deg, rgba(255,255,255,0.0) 9.6deg 18deg)',
            maskImage: 'radial-gradient(circle at 50% 50%, transparent 42%, black 92%)',
            WebkitMaskImage: 'radial-gradient(circle at 50% 50%, transparent 42%, black 92%)',
          }}
        />
      )}
      {speedFxIntensity > 0.05 && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[5]"
          style={{
            opacity: Math.min(0.6, speedFxIntensity * 0.65),
            background:
              'radial-gradient(circle at 50% 50%, transparent 52%, rgba(4,10,24,0.72) 100%)',
          }}
        />
      )}

      {/* Ultra-Minimal Top Bar */}
      <div className="relative flex items-start justify-between w-full min-w-0 gap-2 safe-hud-insets">
        {isCleanDriveHud ? (
          <div className="pointer-events-none shrink-0 flex flex-col gap-1.5 pt-1">
            <div className="flex items-baseline gap-2 text-slate-100 drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
              <span className="font-mono-tabular text-lg font-semibold tracking-tight">
                {telemetry.carSpeedKmh}
              </span>
              <span className="text-[11px] font-medium text-slate-300">km/h</span>
              {(isFlyingHeli || isFlyingPlane || isFlyingRocket) && (
                <span className="font-mono-tabular text-xs font-semibold text-sky-300 ml-1">
                  Alt {formattedAirAlt}
                </span>
              )}
              {isFlyingPlane && (
                <span
                  className={`hidden sm:inline font-mono-tabular text-[10px] font-bold ml-1 ${
                    effectivePlaneGearDown ? 'text-emerald-300' : 'text-sky-200/80'
                  }`}
                >
                  {effectivePlaneGearDown ? 'GEAR DN' : 'GEAR UP'}
                </span>
              )}
            </div>

            {telemetry.approachingSignal && (
              <div
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 shadow-lg text-xs ${
                  telemetry.approachingSignal.color === 'red'
                    ? 'border-red-400/70 bg-red-950/92'
                    : telemetry.approachingSignal.color === 'yellow'
                      ? 'border-amber-400/70 bg-amber-950/90'
                      : 'border-white/15 bg-[#0a101f]/90'
                }`}
              >
                <span
                  className={`h-3 w-3 rounded-full shrink-0 ${
                    telemetry.approachingSignal.color === 'red'
                      ? 'bg-red-500 shadow-[0_0_8px_#ef4444]'
                      : telemetry.approachingSignal.color === 'yellow'
                        ? 'bg-amber-400 shadow-[0_0_8px_#f59e0b]'
                        : 'bg-emerald-400 shadow-[0_0_8px_#10b981]'
                  }`}
                />
                <span className="font-bold text-slate-100 uppercase text-[11px]">
                  {telemetry.approachingSignal.color === 'red'
                    ? 'RED — STOP'
                    : telemetry.approachingSignal.color === 'yellow'
                      ? 'YELLOW — SLOW'
                      : 'GREEN'}
                </span>
                <span className="font-mono-tabular text-[11px] text-slate-200">
                  {telemetry.approachingSignal.distanceM}m
                </span>
              </div>
            )}

            {telemetry.sensorAlert && !telemetry.approachingSignal && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/65 bg-amber-950/92 px-2.5 py-1 shadow-lg text-[11px] font-semibold text-amber-200">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                <span>{telemetry.sensorAlert}</span>
              </div>
            )}
            {autoDriveEnabled && (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/55 bg-[#062b22]/92 px-2.5 py-0.5 shadow text-[10px] font-bold text-emerald-300 uppercase tracking-wide w-fit">
                Auto-Drive On
              </div>
            )}

            {/* Circular Rotating Radar Minimap (car, bus, taxi, helicopter & airplane) */}
            <div className="pt-0.5 flex flex-col items-start gap-1 origin-top-left max-[920px]:[@media(max-height:480px)]:scale-[0.76]">
              <MiniMapRadar
                radarRef={radarRef}
                onPinDestination={onPinDestination}
                onClearDestination={onClearDestination}
                onOpenWorldNav={() => onSetWorldNavOpen(true)}
                hasPin={activeMission?.kind === 'pin' || Boolean(geoNavDestination)}
              />
              {activeMission && (
                <div className="pointer-events-none max-w-[168px] rounded-lg border border-[#ff2ea6]/55 bg-[#0a101f]/90 px-2 py-0.5 text-[10px] font-semibold text-white shadow flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#ff2ea6] shrink-0" />
                  <span className="truncate">{activeMission.targetName}</span>
                  <span className="font-mono-tabular text-pink-200 shrink-0">
                    {activeMission.distanceM >= 1000
                      ? `${(activeMission.distanceM / 1000).toFixed(1)} km`
                      : `${activeMission.distanceM}m`}
                  </span>
                </div>
              )}
              {BUS_VEHICLE_IDS.has(activeVehicleId) && (
                <div className="pointer-events-auto flex items-center gap-1 rounded-lg border border-white/15 bg-[#0a101f]/90 p-0.5 text-[9px] font-bold">
                  {(['ordinary', 'limited', 'private'] as BusServiceType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => onChangeBusServiceType(t)}
                      className={`px-1.5 py-0.5 rounded transition-colors ${
                        busServiceType === t
                          ? 'bg-sky-500 text-slate-950'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {t === 'ordinary' ? 'ORD' : t === 'limited' ? 'LTD' : 'PVT'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="pointer-events-auto rounded-xl border border-white/10 bg-[#0a101f]/88 px-3 py-2 shadow-lg min-w-0 max-w-[60vw] sm:max-w-xs">
            <div className="flex items-center gap-2">
              <Globe2 className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold text-slate-100 whitespace-nowrap">TerraOSM</span>
              <span className="text-[11px] text-slate-400 font-mono-tabular truncate">{altitudeText}</span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300 font-mono-tabular truncate">
              {formatCoord(displayLat, 'N', 'S')}, {formatCoord(displayLon, 'E', 'W')}
            </div>
          </div>
        )}

        {/* Top-Right: Compact Action Buttons on Row 1 + Loading Badge tucked cleanly on Row 2 */}
        <div className="pointer-events-none flex flex-col items-end gap-1.5 shrink-0 min-w-0">
          <div className="pointer-events-auto flex items-center justify-end gap-1 sm:gap-1.5 shrink-0">
            {!driveMode ? (
              <button
                type="button"
                onClick={onToggleDriveMode}
                title="Fly aircraft or drive directly on the map"
                className="h-10 sm:h-11 rounded-xl border border-emerald-400/55 bg-[#0a101f]/92 px-2.5 sm:px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 shadow-lg flex items-center gap-1.5 shrink-0"
              >
                {telemetry.activeVehicleCategory === 'air' ? (
                  <Plane className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Car className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{telemetry.activeVehicleCategory === 'air' ? 'Fly' : 'Drive'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onQuickSwitchVehicle}
                title={
                  telemetry.activeVehicleCategory === 'air'
                    ? 'Switch to Car'
                    : 'Switch to Helicopter'
                }
                aria-label="Quick switch between air vehicle and Car"
                className="h-10 sm:h-11 rounded-xl border border-sky-400/55 bg-[#0a101f]/92 px-2 sm:px-2.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/20 shadow-lg flex items-center gap-1 shrink-0"
              >
                {telemetry.activeVehicleCategory === 'air' ? (
                  <>
                    <Car className="h-4 w-4 text-emerald-300 shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline">Car</span>
                  </>
                ) : (
                  <>
                    <Plane className="h-4 w-4 text-sky-300 shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline">Heli</span>
                  </>
                )}
              </button>
            )}

            {isCleanDriveHud && telemetry.dispatchState.status === 'arrived' && telemetry.nearBoardableVehicle && (
              <button
                type="button"
                onClick={onEnterVehicle}
                className="h-10 sm:h-11 px-3 rounded-xl border-2 border-emerald-200 bg-emerald-500 text-xs font-bold text-slate-950 hover:bg-emerald-400 shadow-[0_0_20px_rgba(52,211,153,0.55)] flex items-center gap-1.5 shrink-0"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Board {telemetry.nearBoardableVehicle.name}</span>
              </button>
            )}

            {/* `[i]` Activity & Notification Count Badge */}
            <button
              type="button"
              onClick={() => setActivityOpen((v) => !v)}
              title="Live activity & notifications"
              aria-label="Live activity & notifications"
              className={`relative h-10 w-10 sm:h-11 sm:w-11 rounded-xl border flex items-center justify-center shadow-lg transition-colors shrink-0 ${
                activityOpen
                  ? 'border-sky-400 bg-sky-500/25 text-white'
                  : 'border-white/15 bg-[#0a101f]/90 text-slate-200 hover:bg-[#131d36]'
              }`}
            >
              <Info className="h-4 w-4 text-sky-300" aria-hidden="true" />
              {infoBadgeCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-emerald-400 text-[9px] font-bold text-slate-950 flex items-center justify-center shadow">
                  {infoBadgeCount}
                </span>
              )}
            </button>

            {/* Pause / Resume Button during Drive mode */}
            {driveMode && (
              <button
                type="button"
                onClick={onTogglePause}
                title={gamePaused ? 'Resume game' : 'Pause / Quit game'}
                aria-label={gamePaused ? 'Resume game' : 'Pause game'}
                className={`h-10 w-10 sm:h-11 sm:w-11 rounded-xl border flex items-center justify-center shadow-lg transition-colors shrink-0 ${
                  gamePaused
                    ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200'
                    : 'border-white/15 bg-[#0a101f]/90 text-slate-200 hover:bg-[#131d36]'
                }`}
              >
                {gamePaused ? (
                  <Play className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Pause className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            )}

            {/* `[Phone]` App Launcher (with static unread SMS badge & subtle % ring during downloads) */}
            <button
              type="button"
              onClick={() => openPhoneAt(unreadSmsCount > 0 ? 'messages' : 'home')}
              title={
                activeDownloads.length > 0
                  ? `Downloading ${bgDownload?.target.name} (${primaryPct}%) — Open Phone`
                  : 'Open TerraPhone'
              }
              aria-label="Open Phone"
              className="relative h-10 w-10 sm:h-11 sm:w-11 rounded-xl border border-sky-400/45 bg-[#0a101f]/90 text-sky-200 hover:bg-sky-500/20 shadow-lg flex items-center justify-center shrink-0"
            >
              {activeDownloads.length > 0 ? (
                <>
                  <svg viewBox="0 0 38 38" className="h-8 w-8 sm:h-9 sm:w-9 -rotate-90" aria-hidden="true">
                    <circle
                      cx="19"
                      cy="19"
                      r={ringRadius}
                      fill="none"
                      stroke="rgba(148,163,184,0.22)"
                      strokeWidth="2.8"
                    />
                    <circle
                      cx="19"
                      cy="19"
                      r={ringRadius}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringDashOffset}
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center font-mono-tabular text-[9px] font-bold text-sky-200">
                    {primaryPct}%
                  </span>
                </>
              ) : (
                <Smartphone className="h-4 w-4 text-sky-400" aria-hidden="true" />
              )}
              {unreadSmsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[#ff2ea6] text-[9px] font-bold text-white flex items-center justify-center shadow">
                  {unreadSmsCount > 9 ? '9+' : unreadSmsCount}
                </span>
              )}
            </button>
          </div>

          {/* Row 2: Live Loading Badge (never shoves Pause/Phone off-screen on 390px mobile!) */}
          {showExternalLoadingBadge && (
            <button
              type="button"
              onClick={() => setActivityOpen(true)}
              title="Tap for live loading & network details"
              className="pointer-events-auto h-9 rounded-xl border border-sky-400/50 bg-[#0a101f]/94 px-2.5 shadow-lg flex flex-col justify-center gap-0.5 min-w-[132px] max-w-[196px] sm:max-w-[220px] text-left hover:bg-[#13203b] transition-colors"
            >
              <div className="flex items-center justify-between gap-2 text-[9px] leading-none">
                <span className="truncate font-medium text-slate-200">{externalLoadLabel}</span>
                <span className="font-mono-tabular font-bold text-sky-300 shrink-0">
                  {externalLoadPct}%
                </span>
              </div>
              <div className="h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-all duration-150"
                  style={{ width: `${Math.max(4, Math.min(100, externalLoadPct))}%` }}
                />
              </div>
            </button>
          )}
        </div>

        {/* `[i]` Notification & Activity Popover */}
        {activityOpen && (
          <div className="pointer-events-auto absolute top-13 right-0 z-30 w-80 max-w-[calc(100vw-1.5rem)] max-h-[75dvh] overflow-y-auto thin-scroll rounded-2xl border border-white/15 bg-[#0a101f]/96 p-3.5 shadow-2xl text-xs text-slate-200 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-white flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span>Background Activity</span>
              </span>
              <button
                type="button"
                onClick={() => setActivityOpen(false)}
                aria-label="Close activity info"
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <ul className="space-y-1.5 text-[11px] text-slate-300">
              {backgroundActivities.map((item, idx) => (
                <li key={idx} className="rounded-lg border border-white/8 bg-[#060913]/85 px-2.5 py-1.5">
                  {item}
                </li>
              ))}
            </ul>

            {/* Live Network Speed & Active Requests Breakdown */}
            <div className="rounded-xl border border-white/10 bg-[#060913]/90 p-2.5 space-y-1.5 text-[10px]">
              <div className="flex items-center justify-between text-slate-300 font-semibold">
                <span>Live Network</span>
                <span className="font-mono-tabular text-sky-300">
                  {formatTransferSpeed(activitySnap.currentSpeedBps)} · {formatByteSize(activitySnap.totalSessionBytes)}
                </span>
              </div>
              {showExternalLoadingBadge && (
                <div className="space-y-1">
                  <div className="flex justify-between text-slate-300">
                    <span className="truncate">{externalLoadLabel}</span>
                    <span className="font-mono-tabular text-sky-300 shrink-0">{externalLoadPct}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-sky-400"
                      style={{ width: `${Math.max(4, Math.min(100, externalLoadPct))}%` }}
                    />
                  </div>
                </div>
              )}
              {activitySnap.tasks.length > 0 && (
                <div className="max-h-28 overflow-y-auto thin-scroll space-y-1 pt-0.5">
                  {activitySnap.tasks.slice(0, 5).map((task) => (
                    <div key={task.id} className="flex items-center justify-between gap-2 text-[10px] border-t border-white/5 pt-1">
                      <div className="min-w-0">
                        <div className="truncate text-slate-200">{task.detail || task.hostLabel}</div>
                        <div className="truncate text-slate-500">{task.hostLabel}</div>
                      </div>
                      <span
                        className={`font-mono-tabular shrink-0 ${
                          task.status === 'error'
                            ? 'text-red-400'
                            : task.status === 'done'
                              ? 'text-emerald-400'
                              : 'text-sky-300'
                        }`}
                      >
                        {task.status === 'error' ? 'ERR' : `${task.percent}%`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Completed Download Notifications — User Decides When to Load */}
            {unackCompletedJobs.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                  Ready Offline Packs ({unackCompletedJobs.length})
                </div>
                {unackCompletedJobs.map((job) => (
                  <div
                    key={job.id}
                    className="rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-2.5 space-y-2"
                  >
                    <div className="text-[11px] font-semibold text-white truncate">
                      {job.target.name} downloaded
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onAcknowledgeDownloadJob(job.id);
                          setActivityOpen(false);
                          const label = job.target.localLabel
                            ? `${job.target.name} (${job.target.localLabel})`
                            : `${job.target.name}, ${job.target.country}`;
                          onFlyTo(
                            job.target.lat,
                            job.target.lon,
                            job.target.altitudeRatio,
                            true,
                            label,
                            job.target.localLabel,
                            driveMode,
                          );
                        }}
                        className="flex-1 h-8 rounded-lg bg-emerald-500 text-[11px] font-bold text-slate-950 hover:bg-emerald-400"
                      >
                        Show in Game
                      </button>
                      <button
                        type="button"
                        onClick={() => onAcknowledgeDownloadJob(job.id)}
                        className="h-8 px-2.5 rounded-lg border border-white/15 bg-[#060913] text-[11px] text-slate-300 hover:text-white"
                      >
                        Keep Driving
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Active Background Downloads */}
            {activeDownloads.map((job) => {
              const pct = job.progress
                ? Math.min(
                    100,
                    Math.round((job.progress.completedItems / Math.max(1, job.progress.totalItems)) * 100),
                  )
                : 0;
              return (
                <div
                  key={job.id}
                  className="rounded-xl border border-sky-400/35 bg-[#060913] p-2.5 space-y-1.5"
                >
                  <div className="flex justify-between text-[11px]">
                    <span className="font-semibold text-white truncate">{job.target.name}</span>
                    <span className="font-mono-tabular text-sky-300">{pct}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div className="h-full bg-sky-400" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="flex justify-between text-[10px] text-slate-400">
                    <span className="truncate">{job.progress?.statusText}</span>
                    <button
                      type="button"
                      onClick={() => onCancelDownloadJob(job.id)}
                      className="text-amber-300 font-semibold shrink-0 ml-2"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              );
            })}

            <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
              <span>
                Cache: <strong className="font-mono-tabular text-sky-300">{cachedMbText}</strong>
              </span>
              <div className="flex items-center gap-2">
                {errorCount > 0 && (
                  <button
                    type="button"
                    onClick={() => openPhoneAt('settings')}
                    className="text-amber-300 font-semibold hover:underline"
                  >
                    Logs ({errorCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openPhoneAt('downloads')}
                  className="text-sky-300 font-semibold hover:underline flex items-center gap-1"
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  <span>Downloads</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Persistent Right-Edge Zoom (+ / -) & Location Picker ME Control: horizontal bar centered at top on short landscape so zero overlap with loading badge or flight controls! */}
      <div className="pointer-events-auto fixed top-2 left-1/2 -translate-x-1/2 [@media(min-height:540px)]:top-1/2 [@media(min-height:540px)]:left-auto [@media(min-height:540px)]:right-4 [@media(min-height:540px)]:translate-x-0 [@media(min-height:540px)]:-translate-y-1/2 z-20 flex flex-col items-center [@media(min-height:540px)]:items-end gap-1.5">
        <div className="flex flex-row [@media(min-height:540px)]:flex-col items-center rounded-xl border border-white/15 bg-[#0a101f]/90 overflow-hidden shadow-xl">
          <button
            type="button"
            onClick={onZoomIn}
            aria-label="Zoom in"
            title="Zoom in"
            className="h-9 w-9 [@media(min-height:540px)]:h-10 [@media(min-height:540px)]:w-10 flex items-center justify-center text-slate-100 hover:bg-white/10 active:bg-sky-500/25 transition-colors"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="h-5 w-px [@media(min-height:540px)]:h-px [@media(min-height:540px)]:w-6 bg-white/12" aria-hidden="true" />
          <button
            type="button"
            onClick={onZoomOut}
            aria-label="Zoom out"
            title="Zoom out to globe"
            className="h-9 w-9 [@media(min-height:540px)]:h-10 [@media(min-height:540px)]:w-10 flex items-center justify-center text-slate-100 hover:bg-white/10 active:bg-sky-500/25 transition-colors"
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="h-5 w-px [@media(min-height:540px)]:h-px [@media(min-height:540px)]:w-6 bg-white/12" aria-hidden="true" />
          <button
            type="button"
            onClick={handleLocateMe}
            aria-label="Choose my country, state, or place"
            title="Choose country, state & place"
            className="h-9 w-9 [@media(min-height:540px)]:h-10 [@media(min-height:540px)]:w-10 flex flex-col items-center justify-center gap-0.5 text-[8px] font-bold tracking-wider text-emerald-300 hover:bg-emerald-500/20 active:bg-emerald-500/30 transition-colors"
          >
            <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
            <span>ME</span>
          </button>
        </div>
      </div>

      {/* Bottom Area: Steer & Gas/Brake/Horn pinned safely inside visible viewport (never clipped on landscape!) */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex flex-col items-center justify-end gap-1.5 safe-hud-insets">
        {isCleanDriveHud && (
          <div className="pointer-events-none w-full max-w-full flex items-end justify-between gap-2 origin-bottom [@media(max-height:480px)]:scale-[0.84]">
            {vehicleControlSettings.steeringSide === 'right' ? (
              <>
                {pedalsPadElement}
                {steeringPadElement}
              </>
            ) : (
              <>
                {steeringPadElement}
                {pedalsPadElement}
              </>
            )}
          </div>
        )}
      </div>

      {/* Pause / Resume / Quit Game Overlay Modal */}
      {driveMode && gamePaused && !phoneOpen && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#060913]/72 p-4">
          <div className="w-full max-w-xs rounded-2xl border border-white/15 bg-[#0a101f] p-5 shadow-2xl space-y-3 text-center">
            <h2 className="text-base font-bold text-white">Game Paused</h2>
            <p className="text-xs text-slate-400">Engine audio is stopped while paused.</p>
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={onTogglePause}
                className="w-full h-11 rounded-xl bg-emerald-500 text-sm font-bold text-slate-950 hover:bg-emerald-400 flex items-center justify-center gap-2"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Resume / Continue</span>
              </button>
              <button
                type="button"
                onClick={onQuitGame}
                className="w-full h-11 rounded-xl border border-red-400/50 bg-red-950/60 text-sm font-semibold text-red-200 hover:bg-red-900/70 flex items-center justify-center gap-2"
              >
                <Power className="h-4 w-4" aria-hidden="true" />
                <span>Quit Game (Exit to Globe)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-Game Smartphone Menu Overlay */}
      {phoneOpen && (
        <InGamePhone
          onClose={() => onSetPhoneOpen(false)}
          initialApp={phoneInitialApp}
          activeLayer={activeLayer}
          onSelectLayer={onSelectLayer}
          showGraticule={showGraticule}
          onToggleGraticule={onToggleGraticule}
          showAtmosphere={showAtmosphere}
          onToggleAtmosphere={onToggleAtmosphere}
          solarLighting={solarLighting}
          onToggleSolarLighting={onToggleSolarLighting}
          environment={environment}
          onChangeEnvironment={onChangeEnvironment}
          autoSpin={autoSpin}
          onToggleAutoSpin={onToggleAutoSpin}
          driveMode={driveMode}
          autoDriveEnabled={autoDriveEnabled}
          onToggleAutoDrive={onToggleAutoDrive}
          onToggleDriveMode={onToggleDriveMode}
          driveCameraMode={driveCameraMode}
          onCycleDriveCamera={onCycleDriveCamera}
          followCar={followCar}
          onToggleFollowCar={onToggleFollowCar}
          onRecenterCar={onRecenterCar}
          onCraneRelocate={onCraneRelocate}
          onHorn={onHorn}
          onEnterVehicle={onEnterVehicle}
          activeVehicleId={activeVehicleId}
          onSelectVehicleDirect={onSelectVehicleDirect}
          onRequestDispatchVehicle={onRequestDispatchVehicle}
          dispatchState={telemetry.dispatchState}
          vehicleControlSettings={vehicleControlSettings}
          onUpdateVehicleControlSettings={onUpdateVehicleControlSettings}
          onJumpToLocation={(lat, lon, alt, showMarker, label, localLabel) =>
            onFlyTo(lat, lon, alt, showMarker, label, localLabel, true)
          }
          bgDownloads={bgDownloads}
          onStartLocationPackDownload={onStartLocationPackDownload}
          onCancelDownloadJob={onCancelDownloadJob}
          onAcknowledgeDownloadJob={onAcknowledgeDownloadJob}
          onDismissDownloadJob={onDismissDownloadJob}
          onExportRegionBundle={onExportRegionBundle}
          quality={quality}
          onChangeQuality={onChangeQuality}
          audioMuted={audioMuted}
          onToggleAudioMuted={onToggleAudioMuted}
          forceOffline={forceOffline}
          onToggleForceOffline={onToggleForceOffline}
          cacheStats={cacheStats}
          onClearCache={onClearCache}
          onRefreshCurrentSpot={onRefreshCurrentSpot}
          onResetView={onResetView}
          currentLat={telemetry.centerLat}
          currentLon={telemetry.centerLon}
          carHeadingDeg={telemetry.carHeadingDeg ?? 0}
          carSpeedKmh={telemetry.carSpeedKmh}
          currentRoadName={telemetry.currentRoadName ?? null}
          currentLocalityName={telemetry.currentLocalityName ?? telemetry.regionLabel ?? null}
          currentRegionLabel={telemetry.regionLabel}
          stateName={telemetry.stateName ?? null}
          countryName={telemetry.countryName ?? null}
          elevationSource={telemetry.elevationSource ?? null}
          sensorAlert={telemetry.sensorAlert ?? null}
          isCurrentStreetLoaded={telemetry.viewMode === 'street' && telemetry.streetStatus !== 'loading'}
          viewMode={telemetry.viewMode}
          phoneMessages={phoneMessages}
          onPhoneMessage={onPhoneMessage}
          onClearPhoneMessages={onClearPhoneMessages}
          onMarkMessagesRead={onMarkMessagesRead}
          gamePaused={gamePaused}
          onTogglePause={onTogglePause}
          onQuitGame={onQuitGame}
          onNavigateToGeo={onNavigateToGeo}
        />
      )}

      {/* Floating outside-phone SMS notification banner (tap to open message) */}
      {!phoneOpen && floatingHudSms && (
        <button
          type="button"
          onClick={() => {
            setFloatingHudSms(null);
            setPhoneInitialApp('messages');
            onMarkMessagesRead();
            onSetPhoneOpen(true);
          }}
          className="pointer-events-auto fixed top-14 left-1/2 -translate-x-1/2 z-30 w-[min(92vw,340px)] rounded-2xl border border-emerald-400/70 bg-[#0b1f1c]/95 px-3.5 py-2.5 text-left shadow-2xl hover:bg-[#0f2c27] transition-colors flex items-start gap-2.5"
        >
          <span className="mt-0.5 h-8 w-8 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
            <Smartphone className="h-4 w-4 text-emerald-300" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 truncate">
                {floatingHudSms.sender}
              </span>
              <span className="text-[9px] text-slate-400 font-mono-tabular shrink-0">
                {floatingHudSms.timeLabel}
              </span>
            </div>
            <div className="text-xs font-bold text-white truncate">{floatingHudSms.title}</div>
            <div className="text-[11px] text-slate-200 leading-snug line-clamp-2">
              {floatingHudSms.body}
            </div>
          </div>
        </button>
      )}

      {/* 3D Globe Pin-Picking Banner */}
      {globePickMode && (
        <div className="pointer-events-auto fixed top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-xl border border-[#ff2ea6]/70 bg-[#0a101f]/95 px-3 py-2 text-xs font-semibold text-white shadow-2xl">
          <Globe2 className="h-4 w-4 text-[#ff2ea6] shrink-0" aria-hidden="true" />
          <span>Tap anywhere on the globe to pin destination</span>
          <button
            type="button"
            onClick={onCancelGlobePick}
            className="ml-1 h-6 px-2 rounded-md border border-white/15 bg-[#060913] text-[10px] font-bold text-slate-200 hover:text-white"
          >
            Cancel
          </button>
        </div>
      )}

      {/* World Map & Search GPS Navigation Modal (opened by tapping circular minimap) */}
      {worldNavOpen && (
        <WorldNavModal
          activeLayer={activeLayer}
          playerLat={telemetry.centerLat}
          playerLon={telemetry.centerLon}
          isAir={telemetry.activeVehicleCategory === 'air'}
          activeDestination={geoNavDestination}
          onNavigateTo={onNavigateToGeo}
          onClearDestination={onClearDestination}
          onPickOnGlobe={onStartGlobePick}
          onClose={() => onSetWorldNavOpen(false)}
        />
      )}
      {/* Step-by-Step Country / State / Place Picker (opened by ME button — no GPS permission needed) */}
      {locationPickerOpen && (
        <LocationPickerModal
          isAir={telemetry.activeVehicleCategory === 'air'}
          onSelectAndDrive={(spot) => {
            onFlyTo(
              spot.lat,
              spot.lon,
              spot.scopeLevel === 'country' ? 0.00004 : 0.000014,
              false,
              spot.label,
              spot.localLabel,
              true,
              true,
            );
          }}
          onDownloadAndDrive={(location, packMb, scopeLevel) => {
            void onStartLocationPackDownload(location, packMb, scopeLevel);
            onFlyTo(
              location.lat,
              location.lon,
              scopeLevel === 'country' ? 0.00004 : 0.000014,
              false,
              location.name,
              location.localLabel,
              true,
              true,
            );
          }}
          onOpenWorldMap={() => onSetWorldNavOpen(true)}
          onClose={() => setLocationPickerOpen(false)}
        />
      )}
    </div>
  );
}
