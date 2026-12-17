import { useCallback, useEffect, useRef, useState } from 'react';
import GlobeCanvas, { DriveCameraMode, FlyToTarget, TelemetryState } from './components/GlobeCanvas';
import GlobeOverlay from './components/GlobeOverlay';
import { OSM_LAYERS, OsmLayerConfig } from './globe/osmLayers';
import { getTerrariumTileRequests, processCachedElevationLocalOnly } from './street/elevationProvider';
import { downloadRawOsmChunk, precacheOsmChunk, processCachedRawOsmChunk } from './street/osmStreetData';
import {
  CacheStats,
  clearAllBrowserCache,
  clearRegionSetupFlag,
  downloadInitialRegionPack,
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
import { classifyRegion, KADAPPURAM_PRESET } from './street/regionProfile';
import { GraphicsQuality } from './street/streetWorldBuilder';
import { DriveInputState } from './street/testCar';
import { VehicleId } from './street/vehicles/vehicleRegistry';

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

export default function App() {
  const savedSetup = getSavedRegionSetup();
  const [activeLayer, setActiveLayer] = useState<OsmLayerConfig>(OSM_LAYERS[0]);
  const [showGraticule, setShowGraticule] = useState(true);
  const [showAtmosphere, setShowAtmosphere] = useState(true);
  const [solarLighting, setSolarLighting] = useState(false);
  const [autoSpin, setAutoSpin] = useState(false);
  const [forceOffline, setForceOffline] = useState(false);

  const [driveMode, setDriveMode] = useState(false);
  const [followCar, setFollowCar] = useState(true);
  const [driveCameraMode, setDriveCameraMode] = useState<DriveCameraMode>('chase');
  const [activeVehicleId, setActiveVehicleId] = useState<VehicleId>('car');
  const [quality, setQuality] = useState<GraphicsQuality>(readInitialQuality);
  const [audioMuted, setAudioMuted] = useState(false);
  const [hornNonce, setHornNonce] = useState(0);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [driveWakeNonce, setDriveWakeNonce] = useState(0);
  const [recenterCarNonce, setRecenterCarNonce] = useState(0);
  const [recoverCarNonce, setRecoverCarNonce] = useState(0);
  const [replaceNearbyNonce, setReplaceNearbyNonce] = useState(0);
  const driveInputRef = useRef<DriveInputState>({
    forward: false,
    backward: false,
    left: false,
    right: false,
    brake: false,
  });

  const [flyTo, setFlyTo] = useState<FlyToTarget | null>(null);
  const [pinnedLabel, setPinnedLabel] = useState<string | null>(
    `${KADAPPURAM_PRESET.name} (${KADAPPURAM_PRESET.localLabel})`,
  );
  const [zoomCommand, setZoomCommand] = useState<{ delta: number; nonce: number } | null>(null);
  const [resetNonce, setResetNonce] = useState(0);
  const [cacheClearNonce, setCacheClearNonce] = useState(0);

  const [regionSetupOpen, setRegionSetupOpen] = useState(() => savedSetup === null);
  const [selectedRegionId, setSelectedRegionId] = useState(() => savedSetup?.regionId || 'kadappuram');
  const [packSizeMb, setPackSizeMb] = useState<number>(() => (savedSetup && savedSetup.packMb > 0 ? savedSetup.packMb : 6));
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [downloadingPack, setDownloadingPack] = useState(false);
  const [packProgress, setPackProgress] = useState<PackDownloadProgress | null>(null);
  const packAbortRef = useRef<AbortController | null>(null);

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

  const resetDriveInputs = useCallback(() => {
    driveInputRef.current.forward = false;
    driveInputRef.current.backward = false;
    driveInputRef.current.left = false;
    driveInputRef.current.right = false;
    driveInputRef.current.brake = false;
  }, []);

  const handleSetDriveInput = useCallback((key: keyof DriveInputState, active: boolean) => {
    if (driveInputRef.current[key] !== active) {
      driveInputRef.current[key] = active;
      if (active) {
        setDriveWakeNonce((n) => n + 1);
      }
    }
  }, []);

  const handleToggleDriveMode = useCallback(() => {
    resetDriveInputs();
    setPhoneOpen(false);
    setDriveMode((prev) => !prev);
  }, [resetDriveInputs]);

  const handleCycleDriveCamera = useCallback(() => {
    setDriveCameraMode((prev) => (prev === 'chase' ? 'wide' : prev === 'wide' ? 'hood' : 'chase'));
  }, []);

  const handleExitDriveMode = useCallback(() => {
    resetDriveInputs();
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
    ) => {
      setAutoSpin(false);
      resetDriveInputs();
      if (!preserveDrive) {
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
    packAbortRef.current?.abort();
    setDownloadingPack(false);
    setPackProgress(null);
    resetDriveInputs();
    setPhoneOpen(false);
    setDriveMode(false);
    setFollowCar(true);
    setDriveCameraMode('chase');
    setForceOffline(false);
    setAutoSpin(false);
    setSolarLighting(false);
    setShowGraticule(true);
    setShowAtmosphere(true);
    setActiveLayer(OSM_LAYERS[0]);
    clearRegionSetupFlag();
    setPinnedLabel(`${KADAPPURAM_PRESET.name} (${KADAPPURAM_PRESET.localLabel})`);
    setResetNonce((n) => n + 1);
  }, [resetDriveInputs]);

  const handleClearCache = useCallback(async () => {
    packAbortRef.current?.abort();
    setDownloadingPack(false);
    setPackProgress(null);
    await clearAllBrowserCache();
    await refreshCacheStats();
    setCacheClearNonce((n) => n + 1);
  }, [refreshCacheStats]);

  const handleDismissRegionSetup = useCallback(() => {
    packAbortRef.current?.abort();
    setDownloadingPack(false);
    saveRegionSetup(selectedRegionId, 0);
    setRegionSetupOpen(false);
  }, [selectedRegionId]);

  const handleDownloadRegionPack = useCallback(
    async (regionId: string, mb: number) => {
      const regionOpt = REGION_PACK_OPTIONS.find((r) => r.id === regionId) || REGION_PACK_OPTIONS[0];
      setSelectedRegionId(regionOpt.id);
      setPackSizeMb(mb);
      packAbortRef.current?.abort();
      const ctrl = new AbortController();
      packAbortRef.current = ctrl;
      setDownloadingPack(true);

      try {
        await downloadInitialRegionPack(
          regionOpt,
          activeLayer,
          mb * 1024 * 1024,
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
              setPackProgress(prog);
            }
          },
          ctrl.signal,
        );
        if (!ctrl.signal.aborted) {
          saveRegionSetup(regionOpt.id, mb);
          registerCachedPlace(regionOpt);
          await refreshCacheStats();
          setRegionSetupOpen(false);
          const label = regionOpt.localLabel
            ? `${regionOpt.name} (${regionOpt.localLabel})`
            : `${regionOpt.name}, ${regionOpt.country}`;
          handleFlyTo(regionOpt.lat, regionOpt.lon, regionOpt.altitudeRatio, true, label, regionOpt.localLabel);
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setDownloadingPack(false);
        }
      }
    },
    [activeLayer, handleFlyTo, refreshCacheStats],
  );

  const handleDownloadLocationPack = useCallback(
    async (
      location: RegionPackOption,
      mb: number,
      onProgress: (prog: PackDownloadProgress) => void,
      signal?: AbortSignal,
    ): Promise<boolean> => {
      try {
        await downloadInitialRegionPack(
          location,
          activeLayer,
          mb * 1024 * 1024,
          {
            getTerrariumTilesForCenter: (lat, lon) => getTerrariumTileRequests(lat, lon, 680),
            fetchRawOsmSector: (lat, lon, sig) => downloadRawOsmChunk(lat, lon, 680, sig),
            processLocalElevSector: async (lat, lon) => {
              await processCachedElevationLocalOnly(lat, lon, 680, 76);
            },
            processLocalOsmSector: async (lat, lon) => {
              const elev = await processCachedElevationLocalOnly(lat, lon, 680, 76);
              const prof = classifyRegion(lat, lon, elev.meanRawElev);
              await processCachedRawOsmChunk(lat, lon, prof);
            },
          },
          onProgress,
          signal,
        );
        if (signal?.aborted) return false;

        const key = getLocationCacheKey(location.lat, location.lon);
        const existingOsm = await readCachedOsmJson(key);
        if (!existingOsm) {
          const elev = await processCachedElevationLocalOnly(location.lat, location.lon, 680, 76);
          const prof = classifyRegion(location.lat, location.lon, elev.meanRawElev);
          await precacheOsmChunk(location.lat, location.lon, prof, elev);
        }

        registerCachedPlace(location);
        await refreshCacheStats();
        return true;
      } catch {
        return false;
      }
    },
    [activeLayer, refreshCacheStats],
  );

  return (
    <main className="relative w-full h-[100dvh] overflow-hidden bg-[#060913]">
      <GlobeCanvas
        layer={activeLayer}
        showGraticule={showGraticule}
        showAtmosphere={showAtmosphere}
        solarLighting={solarLighting}
        autoSpin={autoSpin}
        forceOffline={forceOffline}
        driveMode={driveMode}
        followCar={followCar}
        driveCameraMode={driveCameraMode}
        activeVehicleId={activeVehicleId}
        quality={quality}
        audioMuted={audioMuted}
        hornNonce={hornNonce}
        driveInputRef={driveInputRef}
        driveWakeNonce={driveWakeNonce}
        recenterCarNonce={recenterCarNonce}
        recoverCarNonce={recoverCarNonce}
        replaceNearbyNonce={replaceNearbyNonce}
        onExitDriveMode={handleExitDriveMode}
        flyTo={flyTo}
        zoomCommand={zoomCommand}
        resetNonce={resetNonce}
        cacheClearNonce={cacheClearNonce}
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
        autoSpin={autoSpin}
        onToggleAutoSpin={() => setAutoSpin((v) => !v)}
        forceOffline={forceOffline}
        onToggleForceOffline={() => setForceOffline((v) => !v)}
        driveMode={driveMode}
        onToggleDriveMode={handleToggleDriveMode}
        followCar={followCar}
        onToggleFollowCar={() => setFollowCar((v) => !v)}
        driveCameraMode={driveCameraMode}
        onCycleDriveCamera={handleCycleDriveCamera}
        onRecenterCar={() => setRecenterCarNonce((n) => n + 1)}
        onRecoverCar={() => setRecoverCarNonce((n) => n + 1)}
        onReplaceNearby={() => setReplaceNearbyNonce((n) => n + 1)}
        onSetDriveInput={handleSetDriveInput}
        onResetDriveInputs={resetDriveInputs}
        onFlyTo={handleFlyTo}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onResetView={handleResetView}
        activeVehicleId={activeVehicleId}
        onSelectVehicle={setActiveVehicleId}
        quality={quality}
        onChangeQuality={handleChangeQuality}
        audioMuted={audioMuted}
        onToggleAudioMuted={() => setAudioMuted((m) => !m)}
        onHorn={() => setHornNonce((n) => n + 1)}
        phoneOpen={phoneOpen}
        onSetPhoneOpen={handleSetPhoneOpen}
        cacheStats={cacheStats}
        onClearCache={() => void handleClearCache()}
        regionSetupOpen={regionSetupOpen}
        onOpenRegionSetup={() => setRegionSetupOpen(true)}
        onDismissRegionSetup={handleDismissRegionSetup}
        selectedRegionId={selectedRegionId}
        packSizeMb={packSizeMb}
        downloadingPack={downloadingPack}
        packProgress={packProgress}
        onDownloadRegionPack={(regionId, mb) => void handleDownloadRegionPack(regionId, mb)}
        onDownloadLocationPack={handleDownloadLocationPack}
        telemetry={telemetry}
        pinnedLabel={pinnedLabel}
      />
    </main>
  );
}
