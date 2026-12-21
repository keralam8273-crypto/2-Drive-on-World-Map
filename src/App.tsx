import { useCallback, useEffect, useRef, useState } from 'react';
import GlobeCanvas, { DriveCameraMode, FlyToTarget, TelemetryState } from './components/GlobeCanvas';
import GlobeOverlay from './components/GlobeOverlay';
import { OSM_LAYERS, OsmLayerConfig } from './globe/osmLayers';
import { pushAppLog } from './street/appLog';
import { getTerrariumTileRequests, processCachedElevationLocalOnly } from './street/elevationProvider';
import { downloadRawOsmChunk, precacheOsmChunk, processCachedRawOsmChunk } from './street/osmStreetData';
import {
  CacheStats,
  clearAllBrowserCache,
  clearRegionSetupFlag,
  downloadInitialRegionPack,
  exportCachedRegionBundleToFile,
  getCacheStats,
  getLocationCacheKey,
  getSavedRegionSetup,
  PackDownloadProgress,
  readCachedOsmJson,
  REGION_PACK_OPTIONS,
  RegionPackOption,
  registerCachedPlace,
  saveRegionSetup,
} from './street/offlineCache';
import { estimateRegionDownload, RegionScopeLevel } from './street/regionHierarchy';
import { classifyRegion } from './street/regionProfile';
import {
  ActiveMissionSnapshot,
  BusServiceType,
  createEmptyRadarSnapshot,
  EnvironmentSettings,
  GeoNavDestination,
  PhoneSmsKind,
  PhoneSmsMessage,
  RadarSnapshot,
} from './street/missionTypes';
import { GraphicsQuality } from './street/streetWorldBuilder';
import { DriveInputState } from './street/testCar';
import {
  loadVehicleControlSettings,
  saveVehicleControlSettings,
  VehicleControlSettings,
  VehicleId,
} from './street/vehicles/vehicleRegistry';

const QUALITY_STORAGE_KEY = 'terraosm_graphics_quality_v1';

function readInitialQuality(): GraphicsQuality {
  try {
    const saved = localStorage.getItem(QUALITY_STORAGE_KEY);
    if (saved === 'low' || saved === 'medium' || saved === 'high') return saved;
  } catch {
    // ignore storage failures
  }
  return 'medium';
}

export interface BackgroundDownloadJob {
  id: string;
  target: RegionPackOption;
  scopeLevel: RegionScopeLevel;
  estimatedFiles: number;
  packMb: number;
  progress: PackDownloadProgress | null;
  status: 'downloading' | 'done' | 'error';
  error?: string | null;
  acknowledged: boolean;
}

export type BackgroundDownloadState = BackgroundDownloadJob;

export default function App() {
  const savedSetup = getSavedRegionSetup();
  const [activeLayer, setActiveLayer] = useState<OsmLayerConfig>(OSM_LAYERS[0]);
  const [showGraticule, setShowGraticule] = useState(true);
  const [showAtmosphere, setShowAtmosphere] = useState(true);
  const [solarLighting, setSolarLighting] = useState(false);
  const [environment, setEnvironment] = useState<EnvironmentSettings>({
    weather: 'clear',
    timeOfDay: 'day',
  });
  const [autoSpin, setAutoSpin] = useState(false);
  const [forceOffline, setForceOffline] = useState(false);

  const [driveMode, setDriveMode] = useState(false);
  const [autoDriveEnabled, setAutoDriveEnabled] = useState(false);
  const [followCar, setFollowCar] = useState(true);
  const [driveCameraMode, setDriveCameraMode] = useState<DriveCameraMode>('chase');
  const [activeVehicleId, setActiveVehicleId] = useState<VehicleId>('helicopter');
  const [vehicleControlSettings, setVehicleControlSettings] = useState<VehicleControlSettings>(
    loadVehicleControlSettings,
  );
  const [quality, setQuality] = useState<GraphicsQuality>(readInitialQuality);
  const [audioMuted, setAudioMuted] = useState(false);
  const [hornNonce, setHornNonce] = useState(0);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [driveWakeNonce, setDriveWakeNonce] = useState(0);
  const [recenterCarNonce, setRecenterCarNonce] = useState(0);
  const [craneNonce, setCraneNonce] = useState(0);
  const [enterVehicleNonce, setEnterVehicleNonce] = useState(0);
  const [dispatchRequest, setDispatchRequest] = useState<{ vehicleId: VehicleId; nonce: number } | null>(null);
  const [gamePaused, setGamePaused] = useState(false);
  const [busServiceType, setBusServiceType] = useState<BusServiceType>('ordinary');
  const [activeMission, setActiveMission] = useState<ActiveMissionSnapshot | null>(null);
  const [phoneMessages, setPhoneMessages] = useState<PhoneSmsMessage[]>([]);
  const [unreadSmsCount, setUnreadSmsCount] = useState(0);
  const [pinCommand, setPinCommand] = useState<
    { action: 'pin'; wx: number; wz: number; nonce: number } | { action: 'clear'; nonce: number } | null
  >(null);
  const [geoNavDestination, setGeoNavDestination] = useState<GeoNavDestination | null>(null);
  const [worldNavOpen, setWorldNavOpen] = useState(false);
  const [globePickMode, setGlobePickMode] = useState(false);
  const [planeGearOverride, setPlaneGearOverride] = useState<boolean | null>(null);
  const radarRef = useRef<RadarSnapshot>(createEmptyRadarSnapshot());
  const driveInputRef = useRef<DriveInputState>({
    forward: false,
    backward: false,
    left: false,
    right: false,
    brake: false,
    steerAnalog: 0,
    climb: false,
    descend: false,
    strafeLeft: false,
    strafeRight: false,
    gearDownOverride: null,
  });

  const [flyTo, setFlyTo] = useState<FlyToTarget | null>(null);
  const [pinnedLabel, setPinnedLabel] = useState<string | null>(null);
  const [zoomCommand, setZoomCommand] = useState<{ delta: number; nonce: number } | null>(null);
  const [resetNonce, setResetNonce] = useState(0);
  const [cacheClearNonce, setCacheClearNonce] = useState(0);
  const [refreshSpotNonce, setRefreshSpotNonce] = useState(0);

  const [selectedRegionId, setSelectedRegionId] = useState(() => savedSetup?.regionId || 'kadappuram');
  const [packSizeMb, setPackSizeMb] = useState<number>(() => (savedSetup && savedSetup.packMb > 0 ? savedSetup.packMb : 6));
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [bgDownloads, setBgDownloads] = useState<BackgroundDownloadJob[]>([]);
  const downloadAbortsRef = useRef<Map<string, AbortController>>(new Map());

  const [telemetry, setTelemetry] = useState<TelemetryState>({
    cursorLat: null,
    cursorLon: null,
    cursorTile: null,
    centerLat: 14,
    centerLon: 72,
    altitudeKm: 10512,
    activeZoom: 2,
    loadedTiles: 0,
    loadingTiles: 0,
    loadingPercent: 100,
    loadingLabel: null,
    viewMode: 'orbital',
    streetStatus: 'idle',
    streetStatusDetail: null,
    elevationSource: null,
    regionLabel: null,
    buildingCount: 0,
    carSpeedKmh: 0,
    carInWater: false,
    carHeadingDeg: 0,
    currentRoadName: null,
    currentLocalityName: null,
    stateName: null,
    countryName: null,
    sensorAlert: null,
    playerMode: 'driving',
    altitudeAboveGroundM: 0,
    activeVehicleCategory: 'air',
    dispatchState: {
      status: 'idle',
      vehicleId: null,
      vehicleName: null,
      distanceMeters: 0,
      etaSeconds: 0,
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
    },
    nearBoardableVehicle: null,
    approachingSignal: null,
  });

  const refreshCacheStats = useCallback(async () => {
    const stats = await getCacheStats();
    setCacheStats(stats);
  }, []);

  useEffect(() => {
    void refreshCacheStats();
    const id = window.setInterval(() => {
      void refreshCacheStats();
    }, 4500);
    return () => window.clearInterval(id);
  }, [refreshCacheStats]);

  const handleChangeQuality = useCallback((next: GraphicsQuality) => {
    setQuality(next);
    try {
      localStorage.setItem(QUALITY_STORAGE_KEY, next);
    } catch {
      // ignore storage failures
    }
  }, []);

  const handleUpdateVehicleControlSettings = useCallback((next: VehicleControlSettings) => {
    setVehicleControlSettings(next);
    saveVehicleControlSettings(next);
  }, []);

  const resetDriveInputs = useCallback(() => {
    driveInputRef.current.forward = false;
    driveInputRef.current.backward = false;
    driveInputRef.current.left = false;
    driveInputRef.current.right = false;
    driveInputRef.current.brake = false;
    driveInputRef.current.steerAnalog = 0;
    driveInputRef.current.climb = false;
    driveInputRef.current.descend = false;
    driveInputRef.current.strafeLeft = false;
    driveInputRef.current.strafeRight = false;
  }, []);

  const handlePhoneMessage = useCallback(
    (msg: { sender: string; title: string; body: string; kind: PhoneSmsKind }) => {
      const now = new Date();
      const timeLabel = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const entry: PhoneSmsMessage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        sender: msg.sender,
        title: msg.title,
        body: msg.body,
        kind: msg.kind,
        timeLabel,
      };
      setPhoneMessages((prev) => [entry, ...prev].slice(0, 28));
      setUnreadSmsCount((c) => Math.min(99, c + 1));
    },
    [],
  );

  const handleClearPhoneMessages = useCallback(() => {
    setPhoneMessages([]);
    setUnreadSmsCount(0);
  }, []);

  const handleMarkMessagesRead = useCallback(() => {
    setUnreadSmsCount(0);
  }, []);

  const handlePinDestination = useCallback((wx: number, wz: number) => {
    setGeoNavDestination(null);
    setPinCommand((prev) => ({ action: 'pin', wx, wz, nonce: (prev?.nonce ?? 0) + 1 }));
    setDriveWakeNonce((n) => n + 1);
  }, []);

  const handleClearDestination = useCallback(() => {
    setGeoNavDestination(null);
    setPinCommand((prev) => ({ action: 'clear', nonce: (prev?.nonce ?? 0) + 1 }));
    setDriveWakeNonce((n) => n + 1);
  }, []);

  const handleNavigateToGeo = useCallback(
    (dest: GeoNavDestination) => {
      setGeoNavDestination(dest);
      setGlobePickMode(false);
      setWorldNavOpen(false);
      setPhoneOpen(false);
      setPinnedLabel(dest.label);
      setDriveMode(true);
      setDriveWakeNonce((n) => n + 1);
    },
    [],
  );

  const handleArriveGeoNav = useCallback(() => {
    setGeoNavDestination(null);
    setPinnedLabel(null);
  }, []);

  const handleStartGlobePick = useCallback(() => {
    resetDriveInputs();
    setWorldNavOpen(false);
    setPhoneOpen(false);
    setGlobePickMode(true);
    setDriveMode(false);
    setZoomCommand((prev) => ({ delta: 3.6, nonce: (prev?.nonce ?? 0) + 1 }));
  }, [resetDriveInputs]);

  const handleCancelGlobePick = useCallback(() => {
    setGlobePickMode(false);
  }, []);

  const handleGlobePickLocation = useCallback(
    (lat: number, lon: number) => {
      const label = `Pin ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
      setGeoNavDestination({ lat, lon, label });
      setPinnedLabel(label);
      setGlobePickMode(false);
      setDriveMode(true);
      setDriveWakeNonce((n) => n + 1);
    },
    [],
  );

  const handleTogglePause = useCallback(() => {
    resetDriveInputs();
    setGamePaused((p) => !p);
  }, [resetDriveInputs]);

  const handleQuitGame = useCallback(() => {
    resetDriveInputs();
    setAutoDriveEnabled(false);
    setGamePaused(false);
    setPhoneOpen(false);
    setWorldNavOpen(false);
    setGlobePickMode(false);
    setGeoNavDestination(null);
    setActiveMission(null);
    setPinCommand((prev) => ({ action: 'clear', nonce: (prev?.nonce ?? 0) + 1 }));
    setDriveMode(false);
    setZoomCommand((prev) => ({ delta: 4.2, nonce: (prev?.nonce ?? 0) + 1 }));
  }, [resetDriveInputs]);

  const handleTogglePlaneGear = useCallback(() => {
    setPlaneGearOverride((prev) => {
      const next = prev === null ? true : !prev;
      driveInputRef.current.gearDownOverride = next;
      setDriveWakeNonce((n) => n + 1);
      return next;
    });
  }, []);

  const handleSetDriveInput = useCallback((key: keyof DriveInputState, active: boolean) => {
    if (key === 'steerAnalog' || key === 'gearDownOverride') return;
    if (driveInputRef.current[key] !== active) {
      driveInputRef.current[key] = active;
      if (active) {
        setDriveWakeNonce((n) => n + 1);
      }
    }
  }, []);

  const handleSetSteerAnalog = useCallback((val: number) => {
    driveInputRef.current.steerAnalog = val;
    if (Math.abs(val) > 0.04) {
      setDriveWakeNonce((n) => n + 1);
    }
  }, []);

  const handleRequestDispatchVehicle = useCallback((vehicleId: VehicleId) => {
    setDispatchRequest((prev) => ({ vehicleId, nonce: (prev?.nonce ?? 0) + 1 }));
    setDriveMode(true);
    setDriveWakeNonce((n) => n + 1);
  }, []);

  const handleVehicleBoarded = useCallback((vehicleId: VehicleId) => {
    setActiveVehicleId(vehicleId);
  }, []);

  const handleSelectVehicleDirect = useCallback(
    (vehicleId: VehicleId) => {
      resetDriveInputs();
      setPlaneGearOverride(null);
      driveInputRef.current.gearDownOverride = null;
      setActiveVehicleId(vehicleId);
      setDriveMode(true);
      if (
        vehicleId === 'helicopter' ||
        vehicleId === 'airplane' ||
        vehicleId === 'fighter-jet' ||
        vehicleId === 'supersonic-jet' ||
        vehicleId === 'rocket'
      ) {
        setAutoDriveEnabled(false);
      }
      setDriveWakeNonce((n) => n + 1);
    },
    [resetDriveInputs],
  );

  const handleQuickSwitchVehicle = useCallback(() => {
    resetDriveInputs();
    setActiveVehicleId((prev) => (prev === 'helicopter' ? 'car' : 'helicopter'));
    setDriveMode(true);
    setDriveWakeNonce((n) => n + 1);
  }, [resetDriveInputs]);

  const handleToggleAutoDrive = useCallback(() => {
    setAutoDriveEnabled((prev) => {
      const next = !prev;
      if (next) {
        setDriveMode(true);
        setActiveVehicleId((curr) =>
          curr === 'helicopter' ||
          curr === 'airplane' ||
          curr === 'fighter-jet' ||
          curr === 'supersonic-jet' ||
          curr === 'rocket'
            ? 'car'
            : curr,
        );
        setDriveWakeNonce((n) => n + 1);
      }
      return next;
    });
  }, []);

  const handleToggleDriveMode = useCallback(() => {
    resetDriveInputs();
    setPhoneOpen(false);
    setDriveMode((prev) => {
      if (prev) setAutoDriveEnabled(false);
      return !prev;
    });
  }, [resetDriveInputs]);

  const handleCycleDriveCamera = useCallback(() => {
    setDriveCameraMode((prev) => (prev === 'chase' ? 'wide' : prev === 'wide' ? 'hood' : 'chase'));
  }, []);

  const handleExitDriveMode = useCallback(() => {
    resetDriveInputs();
    setAutoDriveEnabled(false);
    setGamePaused(false);
    setPhoneOpen(false);
    setDriveMode(false);
  }, [resetDriveInputs]);

  const handleSetPhoneOpen = useCallback(
    (open: boolean) => {
      if (open) {
        resetDriveInputs();
      }
      setPhoneOpen(open);
    },
    [resetDriveInputs],
  );

  const handleFlyTo = useCallback(
    (
      lat: number,
      lon: number,
      altitudeRatio: number,
      showMarker = true,
      label?: string,
      localLabel?: string,
      preserveDrive = false,
      autoDrive = false,
    ) => {
      setAutoSpin(false);
      resetDriveInputs();
      if (autoDrive) {
        setGamePaused(false);
        setDriveMode(true);
      } else if (!preserveDrive) {
        setDriveMode(false);
      }
      setPinnedLabel(showMarker && label ? label : null);
      setFlyTo((prev) => ({
        lat,
        lon,
        altitudeRatio,
        showMarker,
        label,
        localLabel,
        autoDrive,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    },
    [resetDriveInputs],
  );

  const handleZoomIn = useCallback(() => {
    setZoomCommand((prev) => ({ delta: 0.52, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoomCommand((prev) => ({ delta: 1.85, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const handleResetView = useCallback(() => {
    downloadAbortsRef.current.forEach((ctrl) => ctrl.abort());
    downloadAbortsRef.current.clear();
    setBgDownloads([]);
    resetDriveInputs();
    setPhoneOpen(false);
    setDriveMode(false);
    setAutoDriveEnabled(false);
    setFollowCar(true);
    setDriveCameraMode('chase');
    setForceOffline(false);
    setAutoSpin(false);
    setSolarLighting(false);
    setShowGraticule(true);
    setShowAtmosphere(true);
    setActiveLayer(OSM_LAYERS[0]);
    clearRegionSetupFlag();
    setPinnedLabel(null);
    setResetNonce((n) => n + 1);
    pushAppLog('info', 'system', 'Full game & world reset triggered');
  }, [resetDriveInputs]);

  const handleRefreshCurrentSpot = useCallback(() => {
    setRefreshSpotNonce((n) => n + 1);
  }, []);

  const handleClearCache = useCallback(async () => {
    downloadAbortsRef.current.forEach((ctrl) => ctrl.abort());
    downloadAbortsRef.current.clear();
    setBgDownloads([]);
    await clearAllBrowserCache();
    await refreshCacheStats();
    setCacheClearNonce((n) => n + 1);
    pushAppLog('info', 'cache', 'Cleared all offline browser map cache');
  }, [refreshCacheStats]);

  const handleCancelDownloadJob = useCallback((jobId?: string) => {
    if (!jobId) {
      downloadAbortsRef.current.forEach((ctrl) => ctrl.abort());
      downloadAbortsRef.current.clear();
      setBgDownloads((prev) => prev.filter((j) => j.status !== 'downloading'));
      return;
    }
    const ctrl = downloadAbortsRef.current.get(jobId);
    ctrl?.abort();
    downloadAbortsRef.current.delete(jobId);
    setBgDownloads((prev) => prev.filter((j) => j.id !== jobId));
  }, []);

  const handleAcknowledgeDownloadJob = useCallback((jobId: string) => {
    setBgDownloads((prev) => prev.map((j) => (j.id === jobId ? { ...j, acknowledged: true } : j)));
  }, []);

  const handleDismissDownloadJob = useCallback((jobId?: string) => {
    if (!jobId) {
      setBgDownloads((prev) => prev.filter((j) => j.status === 'downloading'));
      return;
    }
    setBgDownloads((prev) => prev.filter((j) => j.id !== jobId));
  }, []);

  const runPackDownload = useCallback(
    async (
      target: RegionPackOption,
      mb: number,
      scopeLevel: RegionScopeLevel = 'ward',
    ): Promise<boolean> => {
      const est = estimateRegionDownload(scopeLevel, mb);
      const jobId = `dl-${target.id}-${Date.now()}`;

      // Enforce max 3 active concurrent background downloads
      const activeCount = Array.from(downloadAbortsRef.current.keys()).length;
      if (activeCount >= 3) {
        pushAppLog('warn', 'network', `Max 3 active downloads allowed (${target.name} skipped)`);
        return false;
      }

      const ctrl = new AbortController();
      downloadAbortsRef.current.set(jobId, ctrl);

      const initialJob: BackgroundDownloadJob = {
        id: jobId,
        target,
        scopeLevel,
        estimatedFiles: est.estimatedFiles,
        packMb: est.packMb,
        progress: {
          downloadedBytes: 0,
          targetBytes: est.packMb * 1024 * 1024,
          completedItems: 0,
          totalItems: est.estimatedFiles,
          statusText: `Downloading ${target.name}...`,
          phase: 'downloading',
        },
        status: 'downloading',
        error: null,
        acknowledged: false,
      };

      setBgDownloads((prev) => [initialJob, ...prev.filter((j) => j.target.id !== target.id || j.status === 'downloading')].slice(0, 6));
      pushAppLog('info', 'network', `Background download started: ${target.name} (~${est.packMb} MB)`);

      try {
        await downloadInitialRegionPack(
          target,
          activeLayer,
          est.packMb * 1024 * 1024,
          {
            getTerrariumTilesForCenter: (lat, lon) => getTerrariumTileRequests(lat, lon, 680),
            fetchRawOsmSector: (lat, lon, signal) => downloadRawOsmChunk(lat, lon, 680, signal),
            processLocalElevSector: async (lat, lon) => {
              await processCachedElevationLocalOnly(lat, lon, 680, 76);
            },
            processLocalOsmSector: async (lat, lon) => {
              const elev = await processCachedElevationLocalOnly(lat, lon, 680, 76);
              const prof = classifyRegion(lat, lon, elev.meanRawElev);
              await processCachedRawOsmChunk(lat, lon, prof);
            },
          },
          (prog) => {
            if (!ctrl.signal.aborted) {
              setBgDownloads((prev) =>
                prev.map((j) => (j.id === jobId ? { ...j, progress: prog } : j)),
              );
            }
          },
          ctrl.signal,
          30,
        );

        if (ctrl.signal.aborted) return false;

        const key = getLocationCacheKey(target.lat, target.lon);
        const existingOsm = await readCachedOsmJson(key);
        if (!existingOsm) {
          const elev = await processCachedElevationLocalOnly(target.lat, target.lon, 680, 76);
          const prof = classifyRegion(target.lat, target.lon, elev.meanRawElev);
          await precacheOsmChunk(target.lat, target.lon, prof, elev);
        }

        registerCachedPlace(target);
        await refreshCacheStats();

        if (!ctrl.signal.aborted) {
          // Never auto-teleport or interrupt driving! Keep in background queue until user explicitly picks Show in [i] or Phone
          setBgDownloads((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    status: 'done',
                    acknowledged: false,
                    progress: {
                      downloadedBytes: j.progress?.downloadedBytes ?? est.packMb * 1024 * 1024,
                      targetBytes: j.progress?.targetBytes ?? est.packMb * 1024 * 1024,
                      completedItems: 1,
                      totalItems: 1,
                      statusText: `${target.name} ready in cache`,
                      phase: 'done',
                    },
                  }
                : j,
            ),
          );
          pushAppLog('info', 'network', `Download finished (saved locally): ${target.name}`);
          setRefreshSpotNonce((n) => n + 1);
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Download interrupted';
        if (!ctrl.signal.aborted) {
          pushAppLog('error', 'network', `Download failed: ${target.name}`, msg);
          setBgDownloads((prev) =>
            prev.map((j) =>
              j.id === jobId
                ? {
                    ...j,
                    status: 'error',
                    error: 'Could not finish downloading map data. Check your connection and retry.',
                  }
                : j,
            ),
          );
        }
        return false;
      } finally {
        downloadAbortsRef.current.delete(jobId);
      }
    },
    [activeLayer, refreshCacheStats],
  );

  const handleDownloadRegionPack = useCallback(
    async (regionId: string, mb: number) => {
      const regionOpt = REGION_PACK_OPTIONS.find((r) => r.id === regionId) || REGION_PACK_OPTIONS[0];
      setSelectedRegionId(regionOpt.id);
      setPackSizeMb(mb);
      saveRegionSetup(regionOpt.id, mb);
      await runPackDownload(regionOpt, mb, 'ward');
    },
    [runPackDownload],
  );

  const handleStartLocationPackDownload = useCallback(
    async (
      location: RegionPackOption,
      mb: number,
      scopeLevel: RegionScopeLevel = 'ward',
    ): Promise<boolean> => {
      return runPackDownload(location, mb, scopeLevel);
    },
    [runPackDownload],
  );

  const handleExportRegionBundle = useCallback(async (regionName: string, lat?: number, lon?: number) => {
    const res = await exportCachedRegionBundleToFile(regionName, lat, lon);
    pushAppLog('info', 'cache', `Exported ${regionName} bundle (${res.exportedChunks} chunks)`);
    return res;
  }, []);

  const primaryBgDownload =
    bgDownloads.find((j) => j.status === 'downloading') ?? bgDownloads[0] ?? null;

  return (
    <main className="fixed inset-0 w-full h-[100dvh] overflow-hidden bg-[#060913]">
      <GlobeCanvas
        layer={activeLayer}
        showGraticule={showGraticule}
        showAtmosphere={showAtmosphere}
        solarLighting={solarLighting}
        environment={environment}
        autoSpin={autoSpin}
        forceOffline={forceOffline}
        driveMode={driveMode}
        autoDriveEnabled={autoDriveEnabled}
        followCar={followCar}
        driveCameraMode={driveCameraMode}
        activeVehicleId={activeVehicleId}
        quality={quality}
        audioMuted={audioMuted}
        hornTone={vehicleControlSettings.hornTone}
        drivingSide={vehicleControlSettings.drivingSide}
        vehicleColor={vehicleControlSettings.perVehicleColor[activeVehicleId]}
        hornNonce={hornNonce}
        driveInputRef={driveInputRef}
        driveWakeNonce={driveWakeNonce}
        recenterCarNonce={recenterCarNonce}
        craneNonce={craneNonce}
        enterVehicleNonce={enterVehicleNonce}
        dispatchRequest={dispatchRequest}
        onVehicleBoarded={handleVehicleBoarded}
        onExitDriveMode={handleExitDriveMode}
        flyTo={flyTo}
        zoomCommand={zoomCommand}
        resetNonce={resetNonce}
        cacheClearNonce={cacheClearNonce}
        refreshSpotNonce={refreshSpotNonce}
        gamePaused={gamePaused}
        busServiceType={busServiceType}
        radarRef={radarRef}
        pinCommand={pinCommand}
        geoNavDestination={geoNavDestination}
        onArriveGeoNav={handleArriveGeoNav}
        globePickMode={globePickMode}
        onGlobePickLocation={handleGlobePickLocation}
        onPhoneMessage={handlePhoneMessage}
        onMissionUpdate={setActiveMission}
        onTelemetry={setTelemetry}
      />

      <GlobeOverlay
        activeLayer={activeLayer}
        onSelectLayer={setActiveLayer}
        showGraticule={showGraticule}
        onToggleGraticule={() => setShowGraticule((v) => !v)}
        showAtmosphere={showAtmosphere}
        onToggleAtmosphere={() => setShowAtmosphere((v) => !v)}
        solarLighting={solarLighting}
        onToggleSolarLighting={() => setSolarLighting((v) => !v)}
        environment={environment}
        onChangeEnvironment={setEnvironment}
        autoSpin={autoSpin}
        onToggleAutoSpin={() => setAutoSpin((v) => !v)}
        forceOffline={forceOffline}
        onToggleForceOffline={() => setForceOffline((v) => !v)}
        driveMode={driveMode}
        autoDriveEnabled={autoDriveEnabled}
        onToggleAutoDrive={handleToggleAutoDrive}
        onToggleDriveMode={handleToggleDriveMode}
        followCar={followCar}
        onToggleFollowCar={() => setFollowCar((v) => !v)}
        driveCameraMode={driveCameraMode}
        onCycleDriveCamera={handleCycleDriveCamera}
        onRecenterCar={() => setRecenterCarNonce((n) => n + 1)}
        onCraneRelocate={() => setCraneNonce((n) => n + 1)}
        onEnterVehicle={() => setEnterVehicleNonce((n) => n + 1)}
        onSetDriveInput={handleSetDriveInput}
        onSetSteerAnalog={handleSetSteerAnalog}
        onResetDriveInputs={resetDriveInputs}
        onFlyTo={handleFlyTo}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onResetView={handleResetView}
        onRefreshCurrentSpot={handleRefreshCurrentSpot}
        activeVehicleId={activeVehicleId}
        onQuickSwitchVehicle={handleQuickSwitchVehicle}
        onSelectVehicleDirect={handleSelectVehicleDirect}
        onRequestDispatchVehicle={handleRequestDispatchVehicle}
        vehicleControlSettings={vehicleControlSettings}
        onUpdateVehicleControlSettings={handleUpdateVehicleControlSettings}
        quality={quality}
        onChangeQuality={handleChangeQuality}
        audioMuted={audioMuted}
        onToggleAudioMuted={() => setAudioMuted((m) => !m)}
        onHorn={() => setHornNonce((n) => n + 1)}
        phoneOpen={phoneOpen}
        onSetPhoneOpen={handleSetPhoneOpen}
        cacheStats={cacheStats}
        onClearCache={() => void handleClearCache()}
        selectedRegionId={selectedRegionId}
        packSizeMb={packSizeMb}
        bgDownloads={bgDownloads}
        bgDownload={primaryBgDownload}
        onDownloadRegionPack={(regionId, mb) => void handleDownloadRegionPack(regionId, mb)}
        onStartLocationPackDownload={handleStartLocationPackDownload}
        onCancelDownloadJob={handleCancelDownloadJob}
        onAcknowledgeDownloadJob={handleAcknowledgeDownloadJob}
        onDismissDownloadJob={handleDismissDownloadJob}
        onExportRegionBundle={handleExportRegionBundle}
        telemetry={telemetry}
        pinnedLabel={pinnedLabel}
        radarRef={radarRef}
        busServiceType={busServiceType}
        onChangeBusServiceType={setBusServiceType}
        activeMission={activeMission}
        onPinDestination={handlePinDestination}
        onClearDestination={handleClearDestination}
        phoneMessages={phoneMessages}
        unreadSmsCount={unreadSmsCount}
        onPhoneMessage={handlePhoneMessage}
        onClearPhoneMessages={handleClearPhoneMessages}
        onMarkMessagesRead={handleMarkMessagesRead}
        gamePaused={gamePaused}
        onTogglePause={handleTogglePause}
        onQuitGame={handleQuitGame}
        geoNavDestination={geoNavDestination}
        worldNavOpen={worldNavOpen}
        onSetWorldNavOpen={setWorldNavOpen}
        globePickMode={globePickMode}
        onStartGlobePick={handleStartGlobePick}
        onCancelGlobePick={handleCancelGlobePick}
        onNavigateToGeo={handleNavigateToGeo}
        planeGearOverride={planeGearOverride}
        onTogglePlaneGear={handleTogglePlaneGear}
      />
    </main>
  );
}
