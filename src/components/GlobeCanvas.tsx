import { MutableRefObject, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OsmLayerConfig } from '../globe/osmLayers';
import {
  EARTH_RADIUS_KM,
  GLOBE_RADIUS,
  latLonToTile,
  latLonToVector3,
  TileCoord,
  vector3ToLatLon,
} from '../globe/projection';
import {
  createAtmosphereMesh,
  createGlobeCore,
  createGraticuleGroup,
  createLocationMarker,
  createOrbitalOceanFleet,
  createStarfield,
} from '../globe/sceneParts';
import { OsmTileManager, TileStats } from '../globe/tileManager';
import { getEquirectangularWorldTexture } from '../globe/worldMapTexture';
import {
  actuatorCommandToDriveInput,
  AutoDriveController,
  buildTerraOsmPerceptionFrame,
} from '../autodrive';
import { installGlobalErrorCapture, pushAppLog } from '../street/appLog';
import { latLonToLocalMeters, localMetersToLatLon } from '../street/elevationProvider';
import { LiveMapOverlays } from '../street/liveMapOverlays';
import { LiveMapSurface } from '../street/liveMapSurface';
import { KNOWN_MAP_PLACES } from '../street/mapDirectBuilder';
import {
  ActiveMissionSnapshot,
  BUS_VEHICLE_IDS,
  BusServiceType,
  EnvironmentSettings,
  GeoNavDestination,
  PhoneSmsKind,
  RadarSnapshot,
  TAXI_VEHICLE_IDS,
} from '../street/missionTypes';
import { registerCachedPlace } from '../street/offlineCache';
import { GraphicsQuality } from '../street/streetWorldBuilder';
import { createTestCar, DriveInputState } from '../street/testCar';
import { SignalLightColor } from '../street/trafficSignals';
import { createVehicleAudioController } from '../street/vehicleAudio';
import {
  createVehicleDispatchManager,
  VehicleDispatchSnapshot,
} from '../street/vehicleDispatch';
import {
  DrivingSide,
  getVehicleSpec,
  HornToneProfile,
  VehicleCategory,
  VehicleId,
} from '../street/vehicles/vehicleRegistry';

export interface FlyToTarget {
  lat: number;
  lon: number;
  altitudeRatio: number;
  showMarker?: boolean;
  label?: string;
  localLabel?: string;
  autoDrive?: boolean;
  nonce: number;
}

export interface TelemetryState {
  cursorLat: number | null;
  cursorLon: number | null;
  cursorTile: TileCoord | null;
  centerLat: number;
  centerLon: number;
  altitudeKm: number;
  activeZoom: number;
  loadedTiles: number;
  loadingTiles: number;
  loadingPercent: number;
  loadingLabel: string | null;
  viewMode: 'orbital' | 'street';
  streetStatus: 'idle' | 'loading' | 'map-direct' | 'overpass' | 'procedural';
  streetStatusDetail: string | null;
  elevationSource: 'terrarium' | 'procedural' | null;
  regionLabel: string | null;
  buildingCount: number;
  carSpeedKmh: number;
  carInWater?: boolean;
  carHeadingDeg?: number;
  currentRoadName?: string | null;
  currentLocalityName?: string | null;
  stateName?: string | null;
  countryName?: string | null;
  sensorAlert?: string | null;
  playerMode: 'driving' | 'on-foot';
  altitudeAboveGroundM: number;
  activeVehicleCategory: VehicleCategory;
  dispatchState: VehicleDispatchSnapshot;
  nearBoardableVehicle: {
    source: 'parked' | 'dispatched';
    vehicleId: VehicleId;
    name: string;
    distanceM: number;
  } | null;
  approachingSignal: {
    color: SignalLightColor;
    distanceM: number;
    roadName?: string;
  } | null;
}

export type DriveCameraMode = 'chase' | 'wide' | 'hood';

interface GlobeCanvasProps {
  layer: OsmLayerConfig;
  showGraticule: boolean;
  showAtmosphere: boolean;
  solarLighting: boolean;
  environment?: EnvironmentSettings;
  autoSpin: boolean;
  forceOffline: boolean;
  driveMode: boolean;
  autoDriveEnabled?: boolean;
  followCar: boolean;
  driveCameraMode: DriveCameraMode;
  activeVehicleId: VehicleId;
  quality: GraphicsQuality;
  audioMuted: boolean;
  hornTone?: HornToneProfile;
  drivingSide?: DrivingSide;
  vehicleColor?: string;
  hornNonce: number;
  driveInputRef: MutableRefObject<DriveInputState>;
  driveWakeNonce: number;
  recenterCarNonce: number;
  craneNonce: number;
  exitVehicleNonce?: number;
  enterVehicleNonce: number;
  dispatchRequest: { vehicleId: VehicleId; nonce: number } | null;
  onVehicleBoarded: (vehicleId: VehicleId) => void;
  onExitDriveMode: () => void;
  flyTo: FlyToTarget | null;
  zoomCommand: { delta: number; nonce: number } | null;
  resetNonce: number;
  cacheClearNonce: number;
  refreshSpotNonce?: number;
  gamePaused?: boolean;
  busServiceType?: BusServiceType;
  radarRef?: MutableRefObject<RadarSnapshot>;
  pinCommand?: { action: 'pin'; wx: number; wz: number; nonce: number } | { action: 'clear'; nonce: number } | null;
  geoNavDestination?: GeoNavDestination | null;
  onArriveGeoNav?: () => void;
  globePickMode?: boolean;
  onGlobePickLocation?: (lat: number, lon: number) => void;
  onPhoneMessage?: (msg: { sender: string; title: string; body: string; kind: PhoneSmsKind }) => void;
  onMissionUpdate?: (mission: ActiveMissionSnapshot | null) => void;
  onTelemetry: (telemetry: TelemetryState) => void;
}

const MIN_ORBITAL_ALTITUDE = GLOBE_RADIUS * 0.00018; // ~1.15 km deep globe zoom handoff threshold
const MAX_ORBITAL_ALTITUDE = GLOBE_RADIUS * 4.2; // ~26,750 km orbital view
const STREET_HANDOFF_KM = 2.0;
const STREET_EXIT_METERS = 2150;
const STREET_MIN_DIST = 5;
const STREET_MAX_DIST = 3400;
const ORIGIN_REBASE_METERS = 3500;
const DEFAULT_LAT = 10.5424302;
const DEFAULT_LON = 76.027758;

const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _globeSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), GLOBE_RADIUS);
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();
const _targetDir = new THREE.Vector3();
const _currentDir = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _prevCamPos = new THREE.Vector3();
const _spaceColor = new THREE.Color(0x060913);
const _orbitalHorizonColor = new THREE.Color(0x0e1a2b);
const _mapHorizonColor = new THREE.Color(0xd9ecfb);
const _bgColorWork = new THREE.Color();
const _skyTopWork = new THREE.Color();
const _skyHorizonWork = new THREE.Color();
const _skyGroundWork = new THREE.Color();
const _upUnit = new THREE.Vector3(0, 1, 0);
const _geoUnit = new THREE.Vector3();
const DEFAULT_ENVIRONMENT: EnvironmentSettings = { weather: 'clear', timeOfDay: 'day' };
const HIGH_ALT_GLOBE_R = 160000;
const RAIN_DROP_COUNT = 360;

function findNearestKnownPlace(lat: number, lon: number): string | null {
  let bestName: string | null = null;
  let bestDistDeg = 0.09; // ~10 km
  for (const p of KNOWN_MAP_PLACES) {
    const d = Math.hypot(p.lat - lat, p.lon - lon);
    if (d < bestDistDeg) {
      bestDistDeg = d;
      bestName = p.name;
    }
  }
  return bestName;
}

function createHorizonSkyDome(): {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  dispose: () => void;
} {
  const geom = new THREE.SphereGeometry(28000, 32, 20);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      topColor: { value: new THREE.Color(0x63a4e5) },
      horizonColor: { value: new THREE.Color(0xd9ecfb) },
      groundColor: { value: new THREE.Color(0xcbddec) },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 groundColor;
      varying vec3 vLocalPos;
      void main() {
        float h = normalize(vLocalPos).y;
        vec3 col = h >= 0.0
          ? mix(horizonColor, topColor, pow(clamp(h, 0.0, 1.0), 0.52))
          : mix(horizonColor, groundColor, clamp(-h * 2.5, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'HorizonSkyDome';
  mesh.renderOrder = -10;
  return {
    mesh,
    dispose: () => {
      geom.dispose();
      mat.dispose();
    },
  };
}

export default function GlobeCanvas({
  layer,
  showGraticule,
  showAtmosphere,
  solarLighting,
  environment = DEFAULT_ENVIRONMENT,
  autoSpin,
  forceOffline,
  driveMode,
  autoDriveEnabled = false,
  followCar,
  driveCameraMode,
  activeVehicleId,
  quality,
  audioMuted,
  hornTone = 'auto',
  drivingSide = 'auto',
  vehicleColor,
  hornNonce,
  driveInputRef,
  driveWakeNonce,
  recenterCarNonce,
  craneNonce,
  exitVehicleNonce = 0,
  enterVehicleNonce,
  dispatchRequest,
  onVehicleBoarded,
  onExitDriveMode,
  flyTo,
  zoomCommand,
  resetNonce,
  cacheClearNonce,
  refreshSpotNonce = 0,
  gamePaused = false,
  busServiceType = 'ordinary',
  radarRef,
  pinCommand = null,
  geoNavDestination = null,
  onArriveGeoNav,
  globePickMode = false,
  onGlobePickLocation,
  onPhoneMessage,
  onMissionUpdate,
  onTelemetry,
}: GlobeCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const layerRef = useRef(layer);
  const showGraticuleRef = useRef(showGraticule);
  const showAtmosphereRef = useRef(showAtmosphere);
  const solarLightingRef = useRef(solarLighting);
  const environmentRef = useRef<EnvironmentSettings>(environment);
  const autoSpinRef = useRef(autoSpin);
  const forceOfflineRef = useRef(forceOffline);
  const driveModeRef = useRef(driveMode);
  const autoDriveEnabledRef = useRef(autoDriveEnabled);
  const followCarRef = useRef(followCar);
  const driveCameraModeRef = useRef(driveCameraMode);
  const activeVehicleIdRef = useRef(activeVehicleId);
  const qualityRef = useRef(quality);
  const audioMutedRef = useRef(audioMuted);
  const hornToneRef = useRef(hornTone);
  const drivingSideRef = useRef(drivingSide);
  const vehicleColorRef = useRef(vehicleColor);
  const onVehicleBoardedRef = useRef(onVehicleBoarded);
  const onExitDriveModeRef = useRef(onExitDriveMode);
  const onTelemetryRef = useRef(onTelemetry);
  const busServiceTypeRef = useRef(busServiceType);
  const onPhoneMessageRef = useRef(onPhoneMessage);
  const onMissionUpdateRef = useRef(onMissionUpdate);
  const gamePausedRef = useRef(gamePaused);
  const geoNavDestinationRef = useRef(geoNavDestination);
  const onArriveGeoNavRef = useRef(onArriveGeoNav);
  const globePickModeRef = useRef(globePickMode);
  const onGlobePickLocationRef = useRef(onGlobePickLocation);

  layerRef.current = layer;
  showGraticuleRef.current = showGraticule;
  showAtmosphereRef.current = showAtmosphere;
  solarLightingRef.current = solarLighting;
  environmentRef.current = environment;
  autoSpinRef.current = autoSpin;
  forceOfflineRef.current = forceOffline;
  driveModeRef.current = driveMode;
  autoDriveEnabledRef.current = autoDriveEnabled;
  followCarRef.current = followCar;
  driveCameraModeRef.current = driveCameraMode;
  activeVehicleIdRef.current = activeVehicleId;
  qualityRef.current = quality;
  audioMutedRef.current = audioMuted;
  hornToneRef.current = hornTone;
  drivingSideRef.current = drivingSide;
  vehicleColorRef.current = vehicleColor;
  onVehicleBoardedRef.current = onVehicleBoarded;
  onExitDriveModeRef.current = onExitDriveMode;
  onTelemetryRef.current = onTelemetry;
  busServiceTypeRef.current = busServiceType;
  onPhoneMessageRef.current = onPhoneMessage;
  onMissionUpdateRef.current = onMissionUpdate;
  gamePausedRef.current = gamePaused;
  geoNavDestinationRef.current = geoNavDestination;
  onArriveGeoNavRef.current = onArriveGeoNav;
  globePickModeRef.current = globePickMode;
  onGlobePickLocationRef.current = onGlobePickLocation;

  const engineRef = useRef<{
    setLayer: (next: OsmLayerConfig) => void;
    setGraticule: (v: boolean) => void;
    setAtmosphere: (v: boolean) => void;
    setSolarLighting: (v: boolean) => void;
    setEnvironment: (env: EnvironmentSettings) => void;
    setAutoSpin: (v: boolean) => void;
    setForceOffline: (v: boolean) => void;
    setDriveMode: (v: boolean) => void;
    setDriveCameraMode: (mode: DriveCameraMode) => void;
    setVehicle: (id: VehicleId) => void;
    setVehicleColor: (hex?: string) => void;
    setDrivingSide: (side: DrivingSide) => void;
    setQuality: (q: GraphicsQuality) => void;
    setAudioMuted: (m: boolean) => void;
    setGamePaused: (p: boolean) => void;
    honkHorn: () => void;
    recenterCar: () => void;
    craneRelocate: () => void;
    enterNearbyVehicle: () => void;
    requestDispatchVehicle: (id: VehicleId) => void;
    wakeLoop: () => void;
    refreshCurrentSpot: () => void;
    setPinnedDestination: (wx: number, wz: number) => void;
    clearPinnedDestination: () => void;
    startFlyTo: (target: FlyToTarget) => void;
    nudgeZoom: (factor: number) => void;
    resetView: () => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    installGlobalErrorCapture();

    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebGL is disabled or unavailable in this browser.';
      pushAppLog('error', 'render', `WebGL init failed: ${msg}`);
      setWebglError(msg);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.25));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = _spaceColor.clone();

    const mapFog = new THREE.Fog(0xd9ecfb, 520, 3800);
    const updateMapFogForDist = (distMeters: number, altMeters = 0) => {
      const altBoost = Math.max(0, altMeters);
      const baseNear = Math.max(420, distMeters * 1.1 + 260 + altBoost * 1.45);
      const baseFar = Math.max(1950, Math.min(16000, distMeters * 3.8 + 1650 + altBoost * 5.2));
      mapFog.near = Math.max(90, baseNear * activeFogNearScale);
      mapFog.far = Math.max(mapFog.near + 260, baseFar * activeFogFarScale);
    };

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    scene.environmentIntensity = 0.35;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(44, width / height, 1.0, 32000);
    latLonToVector3(14, 72, GLOBE_RADIUS * 2.65, camera.position);
    camera.lookAt(0, 0, 0);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = GLOBE_RADIUS + MIN_ORBITAL_ALTITUDE;
    controls.maxDistance = GLOBE_RADIUS + MAX_ORBITAL_ALTITUDE;
    controls.rotateSpeed = 0.6;
    controls.zoomSpeed = 0.28;
    controls.autoRotate = !isSoftwareGl && autoSpinRef.current;
    controls.autoRotateSpeed = 0.35;
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3b483d, 2.25);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4dc, 0.72);
    keyLight.position.set(3200, 1600, 3600);
    const isMobileDevice =
      typeof navigator !== 'undefined' &&
      /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent);
    const shadowSize = isSoftwareGl || isMobileDevice ? 1024 : 2048;
    keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    keyLight.shadow.camera.near = 10;
    keyLight.shadow.camera.far = 960;
    keyLight.shadow.camera.left = -160;
    keyLight.shadow.camera.right = 160;
    keyLight.shadow.camera.top = 160;
    keyLight.shadow.camera.bottom = -160;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.06;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.32);
    rimLight.position.set(-2800, -1200, -2400);
    scene.add(rimLight);

    // Orbital Globe Root
    const starfield = createStarfield();
    scene.add(starfield.points);

    const globeGroup = new THREE.Group();
    globeGroup.name = 'EarthGlobeRoot';
    scene.add(globeGroup);

    const core = createGlobeCore(layerRef.current.polarColor);
    globeGroup.add(core.group);

    const atmosphere = createAtmosphereMesh(layerRef.current.atmosphereColor);
    atmosphere.mesh.visible = showAtmosphereRef.current;
    globeGroup.add(atmosphere.mesh);

    const graticule = createGraticuleGroup();
    graticule.group.visible = showGraticuleRef.current;
    globeGroup.add(graticule.group);

    const oceanFleet = createOrbitalOceanFleet();
    globeGroup.add(oceanFleet.group);

    const locationPin = createLocationMarker();
    globeGroup.add(locationPin.group);

    // Continuous Globe Map-Direct Street Root (same OSM tiles across the whole horizon, no circle swap!)
    const streetRoot = new THREE.Group();
    streetRoot.name = 'ContinuousMapDriveRoot';
    streetRoot.visible = false;
    scene.add(streetRoot);

    const skyDome = createHorizonSkyDome();
    streetRoot.add(skyDome.mesh);

    // High-altitude curved Earth globe reveal (seamless transition above ~1.2 km up to 150 km rocket orbit!)
    const highAltGlobePivot = new THREE.Group();
    highAltGlobePivot.name = 'HighAltitudeEarthGlobe';
    highAltGlobePivot.visible = false;
    streetRoot.add(highAltGlobePivot);

    const highAltGlobeTex = getEquirectangularWorldTexture(4);
    const highAltGlobeGeo = new THREE.SphereGeometry(HIGH_ALT_GLOBE_R, 48, 32);
    const highAltGlobeMat = new THREE.MeshBasicMaterial({
      map: highAltGlobeTex,
      fog: false,
    });
    const highAltGlobeMesh = new THREE.Mesh(highAltGlobeGeo, highAltGlobeMat);
    highAltGlobeMesh.rotation.y = -Math.PI / 2;
    highAltGlobeMesh.renderOrder = -6;
    highAltGlobePivot.add(highAltGlobeMesh);

    const highAltAtmoGeo = new THREE.SphereGeometry(HIGH_ALT_GLOBE_R * 1.032, 48, 32);
    const highAltAtmoMat = new THREE.ShaderMaterial({
      uniforms: {
        glowColor: { value: new THREE.Color(0x52b7ff) },
      },
      vertexShader: `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 glowColor;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          float rim = pow(clamp(0.72 - dot(normalize(vNormalView), normalize(vViewPos)), 0.0, 1.0), 2.4);
          gl_FragColor = vec4(glowColor, rim * 0.72);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const highAltAtmoMesh = new THREE.Mesh(highAltAtmoGeo, highAltAtmoMat);
    highAltAtmoMesh.renderOrder = -5;
    highAltGlobePivot.add(highAltAtmoMesh);

    // 3D Rain streaks (active when weather is 'rain' or 'storm')
    const rainPositions = new Float32Array(RAIN_DROP_COUNT * 2 * 3);
    const rainOffsets = new Float32Array(RAIN_DROP_COUNT * 4); // ox, oy, oz, speed
    for (let i = 0; i < RAIN_DROP_COUNT; i++) {
      rainOffsets[i * 4 + 0] = (Math.random() - 0.5) * 84;
      rainOffsets[i * 4 + 1] = Math.random() * 48;
      rainOffsets[i * 4 + 2] = (Math.random() - 0.5) * 84;
      rainOffsets[i * 4 + 3] = 28 + Math.random() * 22;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xcfe8ff,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      fog: false,
    });
    const rainLines = new THREE.LineSegments(rainGeo, rainMat);
    rainLines.name = 'StreetRainStreaks';
    rainLines.frustumCulled = false;
    rainLines.visible = false;
    rainLines.renderOrder = 20;
    streetRoot.add(rainLines);

    let lightningFlashUntilMs = 0;
    let nextLightningAtMs = performance.now() + 4500;
    let activeBaseHemi = 1.65;
    let activeBaseKey = 1.55;
    let activeFogNearScale = 1.0;
    let activeFogFarScale = 1.0;
    let activeSkyTopHex = 0x63a4e5;
    let activeSkyHorizonHex = 0xd9ecfb;
    let activeSkyGroundHex = 0xcbddec;

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const maxAnisotropy = Math.min(isMobileDevice ? 2 : 4, renderer.capabilities.getMaxAnisotropy());
    const tileManager = new OsmTileManager(layerRef.current, maxAnisotropy, () => {
      requestRender();
    });
    tileManager.setForceOffline(forceOfflineRef.current);
    globeGroup.add(tileManager.group);

    const mapSurface = new LiveMapSurface(layerRef.current, maxAnisotropy, tileManager, () => {
      requestRender();
    });
    mapSurface.setForceOffline(forceOfflineRef.current);
    streetRoot.add(mapSurface.group);

    const mapOverlays = new LiveMapOverlays(() => {
      requestRender();
    });
    mapOverlays.setDrivingSide(drivingSideRef.current);
    mapOverlays.setExternalWaterCheck((wx, wz) => mapSurface.isWorldPointBlueWater(wx, wz));
    streetRoot.add(mapOverlays.group);

    const testCar = createTestCar(activeVehicleIdRef.current);
    if (vehicleColorRef.current) {
      testCar.setVehicleColor(vehicleColorRef.current);
    }
    testCar.group.visible = false;
    streetRoot.add(testCar.group);

    const vehicleDispatch = createVehicleDispatchManager();
    streetRoot.add(vehicleDispatch.group);

    const vehicleAudio = createVehicleAudioController();
    vehicleAudio.setMuted(audioMutedRef.current);

    const autoDriveCtrl = new AutoDriveController('GAME_ARCADE');
    let autoDriveFrameId = 0;

    let viewMode: 'orbital' | 'street' = 'orbital';
    let streetAnchorLat = DEFAULT_LAT;
    let streetAnchorLon = DEFAULT_LON;
    let carPlacedInStreet = false;
    let carSpeedKmh = 0;
    let lastDispatchStatus: string = 'idle';
    let activeLocalityName: string | null = findNearestKnownPlace(DEFAULT_LAT, DEFAULT_LON);
    let activeLocalScriptName: string | undefined;
    let activeStateName: string | null = null;
    let activeCountryName: string | null = null;
    let currentSensorAlert: string | null = null;
    let activeStreetMarker: { title: string; subtitle?: string; lat: number; lon: number } | null = null;
    let userOrbiting = false;
    let lastOrbitDragMs = 0;
    let lastMapUpdateMs = 0;
    let lastReverseGeoKey = '';
    const reverseGeoCache = new Map<
      string,
      { place: string; state: string; country: string; local?: string }
    >();

    const lookupPlaceNameAsync = (lat: number, lon: number, updateBoard = true) => {
      const localMatch = findNearestKnownPlace(lat, lon);
      if (localMatch && !activeLocalityName) {
        activeLocalityName = localMatch;
        mapSurface.setPlaceName(localMatch);
      }
      if (forceOfflineRef.current || !navigator.onLine) return;
      const cellKey = `${Math.round(lat * 80)}:${Math.round(lon * 80)}`;
      const cached = reverseGeoCache.get(cellKey);
      if (cached) {
        activeLocalityName = cached.place;
        activeStateName = cached.state;
        activeCountryName = cached.country;
        activeLocalScriptName = cached.local;
        mapSurface.setPlaceName(cached.place);
        if (updateBoard && viewMode === 'street') {
          mapOverlays.setWelcomeBoard(
            {
              placeName: cached.place,
              localName: cached.local,
              stateName: cached.state,
              countryName: cached.country,
              lat,
              lon,
            },
            testCar.state.x,
            testCar.state.z,
            testCar.state.heading,
          );
        }
        return;
      }
      if (cellKey === lastReverseGeoKey) return;
      lastReverseGeoKey = cellKey;

      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`;
      void fetch(url, { headers: { Accept: 'application/json' } })
        .then((r) => (r.ok ? r.json() : null))
        .then((json: { name?: string; address?: Record<string, string> } | null) => {
          if (!json || disposed) return;
          const a = json.address || {};
          const place =
            a.village ||
            a.suburb ||
            a.town ||
            a.city_district ||
            a.city ||
            json.name ||
            localMatch ||
            `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
          const state = a.state || a.region || a.province || a.county || 'Region';
          const country = a.country || 'Earth';
          const local = activeStreetMarker?.subtitle;
          reverseGeoCache.set(cellKey, { place, state, country, local });
          activeLocalityName = place;
          activeStateName = state;
          activeCountryName = country;
          activeLocalScriptName = local;
          mapSurface.setPlaceName(place);
          if (viewMode === 'street') {
            mapOverlays.setWelcomeBoard(
              {
                placeName: place,
                localName: local,
                stateName: state,
                countryName: country,
                lat,
                lon,
              },
              testCar.state.x,
              testCar.state.z,
              testCar.state.heading,
            );
            pushTelemetry(true);
          }
        })
        .catch(() => {
          // silently ignore geocode errors
        });
    };

    const applyQualityConfig = (q: GraphicsQuality) => {
      const dpr = window.devicePixelRatio || 1;
      const maxDpr = isSoftwareGl ? 1 : q === 'low' ? 1 : q === 'high' ? Math.min(dpr, 1.5) : Math.min(dpr, 1.25);
      renderer.setPixelRatio(maxDpr);
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      renderer.setSize(w, h);
      renderer.shadowMap.enabled = !isSoftwareGl && q !== 'low';
      keyLight.castShadow = viewMode === 'street' && !isSoftwareGl && q !== 'low';
    };

    const applyLightingForMode = (mode: 'orbital' | 'street', solar: boolean, altKm: number) => {
      if (mode === 'street') {
        const env = environmentRef.current;
        const { weather, timeOfDay } = env;

        // Time of day base palette
        if (timeOfDay === 'night') {
          activeSkyTopHex = 0x050b1c;
          activeSkyHorizonHex = 0x13203b;
          activeSkyGroundHex = 0x0d1526;
          hemiLight.color.setHex(0x6c8cc4);
          hemiLight.groundColor.setHex(0x161f30);
          activeBaseHemi = 0.68;
          keyLight.color.setHex(0x9fbef0);
          activeBaseKey = 0.58;
          rimLight.intensity = 0.28;
          scene.environmentIntensity = 0.14;
        } else if (timeOfDay === 'sunset') {
          activeSkyTopHex = 0x3b4d8c;
          activeSkyHorizonHex = 0xf59e62;
          activeSkyGroundHex = 0x805445;
          hemiLight.color.setHex(0xffd7b0);
          hemiLight.groundColor.setHex(0x524040);
          activeBaseHemi = 1.15;
          keyLight.color.setHex(0xffb36b);
          activeBaseKey = 1.38;
          rimLight.intensity = 0.24;
          scene.environmentIntensity = 0.22;
        } else {
          activeSkyTopHex = 0x63a4e5;
          activeSkyHorizonHex = 0xd9ecfb;
          activeSkyGroundHex = 0xcbddec;
          hemiLight.color.setHex(0xeaf5ff);
          hemiLight.groundColor.setHex(0x8899a6);
          activeBaseHemi = 1.65;
          keyLight.color.setHex(0xfff7e6);
          activeBaseKey = 1.55;
          rimLight.intensity = 0.2;
          scene.environmentIntensity = 0.28;
        }

        // Weather adjustments on top of time of day
        activeFogNearScale = 1.0;
        activeFogFarScale = 1.0;
        if (weather === 'cloudy') {
          activeSkyTopHex = timeOfDay === 'night' ? 0x0c1322 : timeOfDay === 'sunset' ? 0x615d75 : 0x8b9eb2;
          activeSkyHorizonHex = timeOfDay === 'night' ? 0x1d283a : timeOfDay === 'sunset' ? 0xaa8478 : 0xc2ccd6;
          activeBaseHemi *= 0.88;
          activeBaseKey *= 0.62;
          activeFogNearScale = 0.72;
          activeFogFarScale = 0.78;
        } else if (weather === 'rain') {
          activeSkyTopHex = timeOfDay === 'night' ? 0x09101c : timeOfDay === 'sunset' ? 0x3b4257 : 0x56697d;
          activeSkyHorizonHex = timeOfDay === 'night' ? 0x162133 : timeOfDay === 'sunset' ? 0x665e68 : 0x8e9fae;
          activeBaseHemi *= 0.78;
          activeBaseKey *= 0.48;
          activeFogNearScale = 0.48;
          activeFogFarScale = 0.56;
        } else if (weather === 'fog') {
          activeSkyTopHex = timeOfDay === 'night' ? 0x192334 : timeOfDay === 'sunset' ? 0x9b8984 : 0xc6d3dc;
          activeSkyHorizonHex = timeOfDay === 'night' ? 0x263245 : timeOfDay === 'sunset' ? 0xc0aa9e : 0xdde6ec;
          activeBaseHemi *= 0.94;
          activeBaseKey *= 0.52;
          activeFogNearScale = 0.22;
          activeFogFarScale = 0.26;
        } else if (weather === 'storm') {
          activeSkyTopHex = timeOfDay === 'night' ? 0x04070e : 0x2b3647;
          activeSkyHorizonHex = timeOfDay === 'night' ? 0x111a2b : 0x526072;
          activeBaseHemi *= 0.62;
          activeBaseKey *= 0.34;
          activeFogNearScale = 0.38;
          activeFogFarScale = 0.44;
        }

        hemiLight.intensity = activeBaseHemi;
        keyLight.intensity = activeBaseKey;
        keyLight.castShadow = !isSoftwareGl && qualityRef.current !== 'low' && weather !== 'storm' && weather !== 'rain';

        const uniforms = skyDome.mesh.material.uniforms;
        uniforms.topColor.value.setHex(activeSkyTopHex);
        uniforms.horizonColor.value.setHex(activeSkyHorizonHex);
        uniforms.groundColor.value.setHex(activeSkyGroundHex);
        mapFog.color.setHex(activeSkyHorizonHex);
        _mapHorizonColor.setHex(activeSkyHorizonHex);
        scene.background = _mapHorizonColor;
        scene.fog = mapFog;
        rainLines.visible = weather === 'rain' || weather === 'storm';
        rainMat.opacity = weather === 'storm' ? 0.68 : 0.48;
        starfield.points.visible = timeOfDay === 'night' || altKm > 7;
        return;
      }

      rainLines.visible = false;
      highAltGlobePivot.visible = false;
      mapSurface.group.visible = true;
      mapOverlays.group.visible = true;
      skyDome.mesh.scale.setScalar(1);
      starfield.points.position.set(0, 0, 0);
      starfield.points.scale.setScalar(1);

      keyLight.castShadow = false;
      keyLight.position.set(3200, 1600, 3600);
      keyLight.target.position.set(0, 0, 0);
      scene.fog = null;
      starfield.points.visible = altKm > 2.2;

      const skyBlend = THREE.MathUtils.clamp((3.4 - altKm) / 1.6, 0, 1);
      _bgColorWork.copy(_spaceColor).lerp(_orbitalHorizonColor, skyBlend);
      scene.background = _bgColorWork;

      if (solar) {
        hemiLight.color.setHex(0xdbeafe);
        hemiLight.groundColor.setHex(0x1e293b);
        hemiLight.intensity = 0.45;
        keyLight.intensity = 2.6;
        rimLight.intensity = 0.45;
        scene.environmentIntensity = 0.15;
      } else {
        hemiLight.color.setHex(0xdbeafe);
        hemiLight.groundColor.setHex(0x1e293b);
        hemiLight.intensity = 2.35;
        keyLight.intensity = 0.65;
        rimLight.intensity = 0.25;
        scene.environmentIntensity = 0.35;
      }
    };
    applyLightingForMode('orbital', solarLightingRef.current, 10500);

    const flyState = {
      active: false,
      targetDir: new THREE.Vector3(),
      targetDist: GLOBE_RADIUS * 2.65,
      pendingStreetAltMeters: null as number | null,
      pendingStreetLat: null as number | null,
      pendingStreetLon: null as number | null,
      pendingStreetTilt: false,
      pendingAutoDrive: false,
    };

    const zoomState = {
      active: false,
      targetDist: camera.position.length(),
    };

    let cursorLat: number | null = null;
    let cursorLon: number | null = null;
    let lastTelemetryPush = 0;

    const cleanChaseOffset = new THREE.Vector3(0, 9, 22);
    let hasCleanChaseOffset = false;

    const focusChaseCameraOnCar = (smoothResetDist = true) => {
      const { x, y, z, heading } = testCar.state;
      const spec = testCar.getVehicleSpec();
      const camMode = driveCameraModeRef.current;
      const fwdX = -Math.sin(heading);
      const fwdZ = -Math.cos(heading);
      const rearX = Math.sin(heading);
      const rearZ = Math.cos(heading);

      controls.enableRotate = true;
      controls.enableZoom = true;
      controls.maxDistance = STREET_MAX_DIST;

      if (camMode === 'hood') {
        const hoodY = y + Math.max(1.6, spec.halfWidth * 1.45);
        const hoodForward = Math.max(0.25, spec.halfLength * 0.25);
        controls.minDistance = 0.65;
        controls.target.set(x + fwdX * hoodForward, hoodY, z + fwdZ * hoodForward);
        if (smoothResetDist || !hasCleanChaseOffset) {
          camera.position.set(x + rearX * 2.2, hoodY + 0.55, z + rearZ * 2.2);
          cleanChaseOffset.subVectors(camera.position, controls.target);
          hasCleanChaseOffset = true;
        } else {
          camera.position.copy(controls.target).add(cleanChaseOffset);
        }
        controls.update();
        zoomState.active = false;
        zoomState.targetDist = camera.position.distanceTo(controls.target);
        return;
      }

      controls.minDistance = STREET_MIN_DIST;
      const isLandscape = camera.aspect > 1.25;
      const targetY = y + (isLandscape ? 0.55 : 1.35);
      const lookAhead = camMode === 'wide' ? 3.2 : 0;
      controls.target.set(x + fwdX * lookAhead, targetY, z + fwdZ * lookAhead);

      if (smoothResetDist) {
        const distMult = (camMode === 'wide' ? 1.85 : 1.15) * (isLandscape ? 1.24 : 1.0);
        const heightVal =
          (camMode === 'wide' ? Math.max(14, spec.cameraHeight * 2.2) : Math.max(7.2, spec.cameraHeight * 1.15)) *
          (isLandscape ? 1.18 : 1.0);
        const camDistVal = Math.max(16, spec.cameraDist * distMult);
        camera.position.set(x + rearX * camDistVal, y + heightVal, z + rearZ * camDistVal);
        cleanChaseOffset.subVectors(camera.position, controls.target);
        hasCleanChaseOffset = true;
      } else if (hasCleanChaseOffset) {
        camera.position.copy(controls.target).add(cleanChaseOffset);
      }

      controls.update();
      cleanChaseOffset.subVectors(camera.position, controls.target);
      hasCleanChaseOffset = true;
      zoomState.active = false;
      zoomState.targetDist = camera.position.distanceTo(controls.target);
    };

    /**
     * Atomically shifts floating-origin coordinates back near (0,0) when the user travels >3.5km,
     * keeping float32 razor-sharp across the entire Earth with ZERO visual jump.
     */
    // Live mission, speed camera, red-light SMS & radar pin state
    let pinnedTarget: { x: number; z: number; label: string } | null = null;
    const redLightCooldowns = new Map<string, number>();
    const speedCamCooldowns = new Map<string, number>();
    const busApproachedStops = new Set<string>();
    const busMissedStops = new Set<string>();
    let lastBusService: BusServiceType = busServiceTypeRef.current;
    let activeBusStopId: string | null = null;
    let busCompletedStops = 0;
    let taxiPhase: 'pickup' | 'dropoff' = 'pickup';
    let taxiTarget: { x: number; z: number; label: string } | null = null;
    let taxiCompletedTrips = 0;
    let lastMissionEmitMs = 0;
    let lastMissionKey = '';
    let lastMissionCheckMs = 0;
    let cachedBusStopsWorld: ReturnType<typeof mapOverlays.getBusStopsWorld> = [];
    let cachedSpeedCamsWorld: ReturnType<typeof mapOverlays.getSpeedCamerasWorld> = [];
    let cachedRadarBusStops: RadarSnapshot['busStops'] = [];
    let cachedRadarSpeedCams: RadarSnapshot['speedCameras'] = [];
    let cachedRoadCountForLists = -1;
    let cachedPlaceLabel = 'Main Road';
    let lastActiveRadarTarget: RadarSnapshot['activeTarget'] = null;
    let osrmRouteLatLon: [number, number][] = [];
    let osrmRouteWorldPts: [number, number][] = [];
    let osrmRouteAnchorLat = NaN;
    let osrmRouteAnchorLon = NaN;
    let osrmRouteDestKey = '';
    let osrmFetchInFlight = false;
    let osrmLastFetchMs = 0;
    let osrmOffRouteSince: number | null = null;
    let osrmAbortCtrl: AbortController | null = null;
    let lastGeoNavMarkerKey = '';

    const fetchOsrmRouteAsync = (
      fromLat: number,
      fromLon: number,
      dest: GeoNavDestination,
      destKey: string,
      nowMs: number,
    ) => {
      if (osrmFetchInFlight || forceOfflineRef.current) return;
      osrmFetchInFlight = true;
      osrmLastFetchMs = nowMs;
      osrmAbortCtrl?.abort();
      const ctrl = new AbortController();
      osrmAbortCtrl = ctrl;
      const url = `https://router.project-osrm.org/route/v1/driving/${fromLon},${fromLat};${dest.lon},${dest.lat}?overview=simplified&geometries=geojson`;
      void fetch(url, { signal: ctrl.signal })
        .then((res) => {
          if (!res.ok) throw new Error('osrm');
          return res.json() as Promise<{
            routes?: { geometry?: { coordinates?: [number, number][] } }[];
          }>;
        })
        .then((data) => {
          if (ctrl.signal.aborted || osrmRouteDestKey !== destKey) return;
          const coords = data.routes?.[0]?.geometry?.coordinates;
          if (coords && coords.length >= 2) {
            osrmRouteLatLon = coords.map(([lo, la]) => [la, lo]);
            osrmRouteAnchorLat = NaN;
            osrmRouteAnchorLon = NaN;
          }
        })
        .catch(() => {
          // Offline / timeout — radar falls back gracefully to local A* or straight line
        })
        .finally(() => {
          if (osrmAbortCtrl === ctrl) {
            osrmFetchInFlight = false;
          }
        });
    };

    const pickRoadAnchorTarget = (fromX: number, fromZ: number, minDist: number, maxDist: number, label: string) => {
      const roads = mapOverlays.getRoads();
      const off = mapOverlays.getChunkOffset();
      let best: { x: number; z: number; d: number } | null = null;
      const startIdx = Math.floor(Math.random() * Math.max(1, roads.length));
      for (let k = 0; k < roads.length; k++) {
        const r = roads[(startIdx + k) % roads.length];
        if (r.tier === 'footpath' || r.points.length === 0) continue;
        const p = r.points[Math.floor(r.points.length * 0.5)];
        const wx = p[0] + off.x;
        const wz = p[1] + off.z;
        const d = Math.hypot(wx - fromX, wz - fromZ);
        if (d >= minDist && d <= maxDist) {
          return { x: wx, z: wz, label };
        }
        if (d >= 60 && (!best || Math.abs(d - (minDist + maxDist) * 0.5) < Math.abs(best.d - (minDist + maxDist) * 0.5))) {
          best = { x: wx, z: wz, d };
        }
      }
      if (best) return { x: best.x, z: best.z, label };
      const ang = Math.random() * Math.PI * 2;
      const dist = 160 + Math.random() * 120;
      return { x: fromX + Math.cos(ang) * dist, z: fromZ + Math.sin(ang) * dist, label };
    };

    const emitMissionIfChanged = (next: ActiveMissionSnapshot | null, force = false) => {
      const now = performance.now();
      const key = next
        ? `${next.kind}:${next.serviceType ?? ''}:${next.phase}:${next.targetName}:${Math.round(next.distanceM / 5)}:${next.completedStops}`
        : 'none';
      if (!force && key === lastMissionKey && now - lastMissionEmitMs < 400) return;
      if (!force && now - lastMissionEmitMs < 180) return;
      lastMissionKey = key;
      lastMissionEmitMs = now;
      onMissionUpdateRef.current?.(next);
    };

    const recenterFloatingOriginIfNeeded = (focusX: number, focusZ: number) => {
      if (Math.hypot(focusX, focusZ) < ORIGIN_REBASE_METERS) return;
      const newGeo = localMetersToLatLon(focusX, focusZ, streetAnchorLat, streetAnchorLon);
      streetAnchorLat = newGeo.lat;
      streetAnchorLon = newGeo.lon;

      testCar.shiftOrigin(focusX, focusZ);
      vehicleDispatch.shiftOrigin(focusX, focusZ);
      mapOverlays.shiftOrigin(focusX, focusZ);
      autoDriveCtrl.shiftOrigin(focusX, focusZ);
      if (pinnedTarget) {
        pinnedTarget.x -= focusX;
        pinnedTarget.z -= focusZ;
      }
      if (taxiTarget) {
        taxiTarget.x -= focusX;
        taxiTarget.z -= focusZ;
      }
      controls.target.x -= focusX;
      controls.target.z -= focusZ;
      camera.position.x -= focusX;
      camera.position.z -= focusZ;
      mapSurface.setAnchor(streetAnchorLat, streetAnchorLon, activeLocalityName || undefined);
      mapOverlays.setAnchor(streetAnchorLat, streetAnchorLon);
      lookupPlaceNameAsync(streetAnchorLat, streetAnchorLon, false);
    };

    const getBoardableVehicleInfo = () => {
      const disp = vehicleDispatch.getSnapshot();
      if (disp.status === 'arrived' && disp.vehicleId && disp.vehicleName) {
        const dDisp = Math.hypot(testCar.state.x - disp.x, testCar.state.z - disp.z);
        return {
          source: 'dispatched' as const,
          vehicleId: disp.vehicleId,
          name: disp.vehicleName,
          distanceM: Math.round(dDisp),
        };
      }
      return null;
    };

    const enterStreetMode = (lat: number, lon: number, targetAltMeters: number, tilted = false, autoDrive = false) => {
      let preservedCamEast = 0;
      let preservedCamUp = 0;
      let preservedCamSouth = 0;
      let hasOrbitalOffset = false;

      if (viewMode === 'orbital') {
        const latRad = THREE.MathUtils.degToRad(lat);
        const lonRad = THREE.MathUtils.degToRad(lon);
        const cosLat = Math.cos(latRad);
        const sinLat = Math.sin(latRad);
        const cosLon = Math.cos(lonRad);
        const sinLon = Math.sin(lonRad);

        const surfX = GLOBE_RADIUS * cosLat * sinLon;
        const surfY = GLOBE_RADIUS * sinLat;
        const surfZ = GLOBE_RADIUS * cosLat * cosLon;

        const dx = camera.position.x - surfX;
        const dy = camera.position.y - surfY;
        const dz = camera.position.z - surfZ;

        const eastDot = dx * cosLon - dz * sinLon;
        const upDot = dx * (cosLat * sinLon) + dy * sinLat + dz * (cosLat * cosLon);
        const southDot = dx * (sinLat * sinLon) - dy * cosLat + dz * (sinLat * cosLon);

        const metersPerUnit = (EARTH_RADIUS_KM * 1000) / GLOBE_RADIUS;
        preservedCamEast = eastDot * metersPerUnit;
        preservedCamUp = upDot * metersPerUnit;
        preservedCamSouth = southDot * metersPerUnit;
        hasOrbitalOffset = preservedCamUp > 80;
      }

      viewMode = 'street';
      streetAnchorLat = lat;
      streetAnchorLon = lon;

      const labelHint =
        activeStreetMarker?.title ||
        findNearestKnownPlace(lat, lon) ||
        `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
      activeLocalityName = labelHint.split('(')[0].trim();

      // Never teleport to a different road or replace the map! Stay EXACTLY on the user's coordinate.
      testCar.placeAt(0, 0, testCar.state.heading || 0, 0.2);
      carPlacedInStreet = true;
      carSpeedKmh = 0;

      globeGroup.visible = false;
      streetRoot.visible = true;
      mapSurface.setAnchor(lat, lon, activeLocalityName);
      mapSurface.setLayer(layerRef.current);
      mapSurface.setForceOffline(forceOfflineRef.current);
      mapOverlays.setAnchor(lat, lon);
      mapOverlays.setDrivingSide(drivingSideRef.current);
      mapOverlays.setWelcomeBoard(
        {
          placeName: activeLocalityName,
          localName: activeStreetMarker?.subtitle || activeLocalScriptName,
          stateName: activeStateName || 'Region',
          countryName: activeCountryName || 'Earth',
          lat,
          lon,
        },
        testCar.state.x,
        testCar.state.z,
        testCar.state.heading,
      );
      mapOverlays.ensureAreaLoaded(lat, lon, forceOfflineRef.current, testCar.state.x, testCar.state.z);
      lookupPlaceNameAsync(lat, lon, true);

      controls.enablePan = true;
      controls.screenSpacePanning = false;
      controls.autoRotate = false;
      controls.minDistance = STREET_MIN_DIST;
      controls.maxDistance = STREET_MAX_DIST;
      controls.minPolarAngle = 0.04;
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.rotateSpeed = 0.55;
      controls.zoomSpeed = 0.72;
      controls.panSpeed = 0.9;

      const dist = THREE.MathUtils.clamp(targetAltMeters, STREET_MIN_DIST, STREET_EXIT_METERS - 120);
      controls.target.set(0, 0.5, 0);

      if (autoDrive || driveModeRef.current) {
        testCar.group.visible = true;
        vehicleAudio.setDriveActive(true);
        focusChaseCameraOnCar(true);
      } else if (tilted) {
        testCar.group.visible = false;
        vehicleAudio.setDriveActive(false);
        camera.position.set(dist * 0.22, dist * 0.72, dist * 0.62);
      } else if (hasOrbitalOffset) {
        testCar.group.visible = false;
        vehicleAudio.setDriveActive(false);
        const curLen = Math.hypot(preservedCamEast, preservedCamUp, preservedCamSouth) || 1;
        const scale = dist / curLen;
        let cx = preservedCamEast * scale;
        let cy = Math.max(dist * 0.35, preservedCamUp * scale);
        let cz = preservedCamSouth * scale;
        if (Math.hypot(cx, cz) < cy * 0.05) cz += cy * 0.08;
        camera.position.set(cx, cy, cz);
      } else {
        testCar.group.visible = false;
        vehicleAudio.setDriveActive(false);
        camera.position.set(0, dist, dist * 0.16);
      }

      camera.near = 1.0;
      camera.far = 32000;
      camera.updateProjectionMatrix();
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = !isSoftwareGl;

      zoomState.active = false;
      zoomState.targetDist = camera.position.distanceTo(controls.target);

      updateMapFogForDist(dist);
      applyLightingForMode('street', solarLightingRef.current, dist / 1000);

      mapSurface.update(lat, lon, 0, 0, dist, testCar.state.heading, testCar.state.speedMps);

      // Register visited spot lightly for Phone Places list without blocking
      if (activeStreetMarker?.title) {
        registerCachedPlace({
          id: `explored-${Math.round(lat * 360)}-${Math.round(lon * 360)}`,
          name: activeLocalityName,
          localLabel: activeStreetMarker.subtitle,
          country: 'Explored Map',
          lat,
          lon,
          altitudeRatio: 0.000048,
        });
      }

      pushTelemetry(true);
      requestRender();
    };

    const exitStreetMode = (exitAltKm = 2.4) => {
      if (viewMode === 'orbital') return;
      const focusX = driveModeRef.current ? testCar.state.x : controls.target.x;
      const focusZ = driveModeRef.current ? testCar.state.z : controls.target.z;
      const centerGeo = localMetersToLatLon(focusX, focusZ, streetAnchorLat, streetAnchorLon);

      const sDx = camera.position.x - controls.target.x;
      const sDy = Math.max(10, camera.position.y - controls.target.y);
      const sDz = camera.position.z - controls.target.z;
      const sLen = Math.hypot(sDx, sDy, sDz) || 1;
      const dirEast = sDx / sLen;
      const dirSouth = sDz / sLen;

      viewMode = 'orbital';
      streetRoot.visible = false;
      highAltGlobePivot.visible = false;
      rainLines.visible = false;
      mapSurface.group.visible = true;
      mapOverlays.group.visible = true;
      skyDome.mesh.scale.setScalar(1);
      starfield.points.position.set(0, 0, 0);
      starfield.points.scale.setScalar(1);
      if (Math.abs(camera.fov - 44) > 0.1) {
        camera.fov = 44;
        camera.updateProjectionMatrix();
      }
      globeGroup.visible = true;
      testCar.group.visible = false;
      vehicleDispatch.cancel();
      vehicleAudio.setDriveActive(false);
      carSpeedKmh = 0;

      // Keep driveMode off when back in orbital view so steering wheel hides cleanly
      if (driveModeRef.current) {
        onExitDriveModeRef.current();
      }

      controls.enablePan = false;
      controls.minDistance = GLOBE_RADIUS + MIN_ORBITAL_ALTITUDE;
      controls.maxDistance = GLOBE_RADIUS + MAX_ORBITAL_ALTITUDE;
      controls.minPolarAngle = 0;
      controls.maxPolarAngle = Math.PI;
      controls.target.set(0, 0, 0);
      controls.autoRotate = !isSoftwareGl && autoSpinRef.current;

      const safeExitAltKm = Math.max(2.35, exitAltKm);
      const radialUnits = (safeExitAltKm / EARTH_RADIUS_KM) * GLOBE_RADIUS;
      const latRad = THREE.MathUtils.degToRad(centerGeo.lat);
      const lonRad = THREE.MathUtils.degToRad(centerGeo.lon);
      const cosLat = Math.cos(latRad);
      const sinLat = Math.sin(latRad);
      const cosLon = Math.cos(lonRad);
      const sinLon = Math.sin(lonRad);

      const surfX = GLOBE_RADIUS * cosLat * sinLon;
      const surfY = GLOBE_RADIUS * sinLat;
      const surfZ = GLOBE_RADIUS * cosLat * cosLon;

      const eastX = cosLon;
      const eastZ = -sinLon;
      const upX = cosLat * sinLon;
      const upY = sinLat;
      const upZ = cosLat * cosLon;
      const southX = sinLat * sinLon;
      const southY = -cosLat;
      const southZ = sinLat * cosLon;

      const tangentScale = safeExitAltKm > 50 ? 0 : radialUnits * 0.35;
      camera.position.set(
        surfX + upX * radialUnits + (eastX * dirEast + southX * dirSouth) * tangentScale,
        surfY + upY * radialUnits + southY * dirSouth * tangentScale,
        surfZ + upZ * radialUnits + (eastZ * dirEast + southZ * dirSouth) * tangentScale,
      );
      camera.lookAt(0, 0, 0);
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = !isSoftwareGl;

      zoomState.active = false;
      zoomState.targetDist = camera.position.length();
      applyLightingForMode('orbital', solarLightingRef.current, safeExitAltKm);
      requestRender();
      pushTelemetry(true);
    };

    const pushTelemetry = (force = false) => {
      const now = performance.now();
      if (!force && now - lastTelemetryPush < 75) return;
      lastTelemetryPush = now;

      if (viewMode === 'street') {
        const dist = camera.position.distanceTo(controls.target);
        const altitudeKm = dist / 1000;
        const focusPlayerX = driveModeRef.current ? testCar.state.x : controls.target.x;
        const focusPlayerZ = driveModeRef.current ? testCar.state.z : controls.target.z;
        const centerGeo = localMetersToLatLon(focusPlayerX, focusPlayerZ, streetAnchorLat, streetAnchorLon);
        const approxZoom = THREE.MathUtils.clamp(
          Math.round(Math.log2(140000 / Math.max(10, dist)) + 8.5),
          14,
          layerRef.current.maxZoom,
        );
        const cursorTile =
          cursorLat !== null && cursorLon !== null
            ? latLonToTile(cursorLat, cursorLon, approxZoom)
            : null;
        const prog = mapSurface.getProgress();
        const headingDeg = (((-testCar.state.heading * 180) / Math.PI) % 360 + 360) % 360;
        const activeSpec = testCar.getVehicleSpec();

        const nearestRoadName = mapOverlays.findNearestRoadName(focusPlayerX, focusPlayerZ);
        const approachingSig =
          driveModeRef.current && testCar.group.visible && activeSpec.category !== 'air'
            ? mapOverlays.getApproachingSignal(testCar.state.x, testCar.state.z, testCar.state.heading)
            : null;

        onTelemetryRef.current({
          cursorLat,
          cursorLon,
          cursorTile,
          centerLat: centerGeo.lat,
          centerLon: centerGeo.lon,
          altitudeKm,
          activeZoom: approxZoom,
          loadedTiles: prog.loaded,
          loadingTiles: prog.loading,
          loadingPercent: prog.percent,
          loadingLabel: prog.loading > 0 ? prog.activeLabel : null,
          viewMode: 'street',
          streetStatus: prog.loading > 0 ? 'loading' : 'map-direct',
          streetStatusDetail:
            prog.loading > 0
              ? `Loading ${prog.activeLabel} (${prog.loaded}/${prog.total})`
              : `${mapOverlays.getStageLabel()} · Z${approxZoom}`,
          elevationSource: mapOverlays.getElevationSource(),
          regionLabel: activeLocalityName,
          buildingCount: mapOverlays.getBuildingCount(),
          carSpeedKmh,
          carInWater: false,
          carHeadingDeg: headingDeg,
          currentRoadName: nearestRoadName,
          currentLocalityName: activeLocalityName,
          stateName: activeStateName,
          countryName: activeCountryName,
          sensorAlert: currentSensorAlert,
          playerMode: 'driving',
          altitudeAboveGroundM: Math.round(testCar.state.altitudeAboveGround),
          activeVehicleCategory: activeSpec.category,
          dispatchState: vehicleDispatch.getSnapshot(),
          nearBoardableVehicle: getBoardableVehicleInfo(),
          approachingSignal: approachingSig,
        });
        return;
      }

      const camDist = camera.position.length();
      const altitudeKm = Math.max(0, ((camDist - GLOBE_RADIUS) / GLOBE_RADIUS) * EARTH_RADIUS_KM);
      const centerGeo = vector3ToLatLon(camera.position);
      const stats: TileStats = tileManager.getStats();
      const cursorTile =
        cursorLat !== null && cursorLon !== null
          ? latLonToTile(cursorLat, cursorLon, stats.activeZoom)
          : null;
      const nearbyName = findNearestKnownPlace(centerGeo.lat, centerGeo.lon);

      onTelemetryRef.current({
        cursorLat,
        cursorLon,
        cursorTile,
        centerLat: centerGeo.lat,
        centerLon: centerGeo.lon,
        altitudeKm,
        activeZoom: stats.activeZoom,
        loadedTiles: stats.loadedTiles,
        loadingTiles: stats.loadingTiles,
        loadingPercent: stats.loadingPercent,
        loadingLabel:
          stats.loadingTiles > 0
            ? `${nearbyName ? `${nearbyName} · ` : 'Globe '}Z${stats.activeZoom} (${stats.loadingTiles} left)`
            : null,
        viewMode: 'orbital',
        streetStatus: 'idle',
        streetStatusDetail: null,
        elevationSource: null,
        regionLabel: nearbyName,
        buildingCount: 0,
        carSpeedKmh: 0,
        carInWater: false,
        currentRoadName: null,
        currentLocalityName: nearbyName,
        stateName: null,
        countryName: null,
        sensorAlert: null,
        playerMode: 'driving',
        altitudeAboveGroundM: 0,
        activeVehicleCategory: getVehicleSpec(activeVehicleIdRef.current).category,
        dispatchState: vehicleDispatch.getSnapshot(),
        nearBoardableVehicle: null,
        approachingSignal: null,
      });
    };

    const clock = new THREE.Clock();
    let lastOrbitalPrefetchMs = 0;

    const maybeEarlyHighAltPrefetch = (lat: number, lon: number, altKm: number) => {
      if (forceOfflineRef.current || !navigator.onLine || altKm > 380) return;
      const now = performance.now();
      if (now - lastOrbitalPrefetchMs < 900) return;
      lastOrbitalPrefetchMs = now;
      tileManager.prefetchAreaTiles(lat, lon, [13, 14, 15, 16]);
    };

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const delta = Math.min(clock.getDelta(), 0.1);
        _prevCamPos.copy(camera.position);

        if (viewMode === 'street') {
          let drivingActive = false;

          const curPlayerX = driveModeRef.current ? testCar.state.x : controls.target.x;
          const curPlayerZ = driveModeRef.current ? testCar.state.z : controls.target.z;

          const simDelta = gamePausedRef.current ? 0 : delta;
          // Update live 3D overlays: traffic, signals, windmills, lighthouses, airports, sky aircraft
          mapOverlays.update(simDelta, curPlayerX, curPlayerZ);
          const trafficColliders = mapOverlays.getTrafficColliders();
          const overlayRoads = mapOverlays.getRoads();
          const overlayOff = mapOverlays.getChunkOffset();

          const dispSnap = vehicleDispatch.update(
            simDelta,
            null,
            overlayRoads,
            overlayOff.x,
            overlayOff.z,
            curPlayerX,
            curPlayerZ,
            null,
            trafficColliders,
          );
          if (dispSnap.status === 'arrived' && lastDispatchStatus !== 'arrived' && dispSnap.vehicleName) {
            onPhoneMessageRef.current?.({
              sender: dispSnap.vehicleName,
              title: `${dispSnap.vehicleName} എത്തിയിട്ടുണ്ട്!`,
              body: `നിങ്ങൾ അഭ്യർത്ഥിച്ച ${dispSnap.vehicleName} അടുത്തെത്തിയിട്ടുണ്ട്. വാഹനത്തിൽ കയറാൻ ഇവിടെ ടാപ്പ് ചെയ്യുക.`,
              kind: 'dispatch',
            });
            pushTelemetry(true);
          }
          lastDispatchStatus = dispSnap.status;
          if (dispSnap.status !== 'idle') drivingActive = true;
          // Keep animation loop alive for smooth ambient traffic, windmills, beacons, and sky planes
          if (!isSoftwareGl) drivingActive = true;

          currentSensorAlert = null;
          if (driveModeRef.current && testCar.group.visible) {
            const rawInp = driveInputRef.current;
            const spec = testCar.getVehicleSpec();
            let effectiveInp: DriveInputState = rawInp;

            // Forward collision/proximity sensor + red-light detection (ground vehicles)
            if (spec.category !== 'air') {
              const fwdX = -Math.sin(testCar.state.heading);
              const fwdZ = -Math.cos(testCar.state.heading);
              let obstacleAhead = false;
              let minObsDist = 15;
              for (let c = 0; c < trafficColliders.length; c++) {
                const col = trafficColliders[c];
                const dx = col.cx - testCar.state.x;
                const dz = col.cz - testCar.state.z;
                if (dx * dx + dz * dz > 400) continue;
                const along = dx * fwdX + dz * fwdZ;
                const lat = Math.abs(-dx * fwdZ + dz * fwdX);
                const clearance = Math.max(col.halfW, col.halfD) + spec.halfLength + 3.8;
                if (along > 0 && along < Math.max(10.5, clearance + 3.5) && lat < spec.halfWidth + 2.1) {
                  obstacleAhead = true;
                  if (along < minObsDist) minObsDist = along;
                }
              }

              const sigAhead = mapOverlays.getApproachingSignal(
                testCar.state.x,
                testCar.state.z,
                testCar.state.heading,
              );
              const redAhead =
                sigAhead !== null &&
                (sigAhead.color === 'red' || sigAhead.color === 'yellow') &&
                sigAhead.distanceM <= 26;

              if (obstacleAhead) {
                currentSensorAlert = `Sensor Brake (${Math.max(1, Math.round(minObsDist))}m ahead)`;
              } else if (redAhead && sigAhead) {
                currentSensorAlert =
                  sigAhead.color === 'red'
                    ? `RED LIGHT — STOP (${sigAhead.distanceM}m)`
                    : `YELLOW — SLOW (${sigAhead.distanceM}m)`;
              }

              const manualSteer =
                rawInp.left ||
                rawInp.right ||
                (typeof rawInp.steerAnalog === 'number' && Math.abs(rawInp.steerAnalog) > 0.12);

              if (autoDriveEnabledRef.current) {
                const nowSec = performance.now() / 1000;
                autoDriveCtrl.heartbeat(nowSec);
                const envW = environmentRef.current.weather;
                const vis =
                  envW === 'fog' ? 0.42 : envW === 'storm' ? 0.55 : envW === 'rain' ? 0.72 : 1.0;
                const frame = buildTerraOsmPerceptionFrame({
                  frameId: ++autoDriveFrameId,
                  nowSec,
                  x: testCar.state.x,
                  y: testCar.state.y,
                  z: testCar.state.z,
                  heading: testCar.state.heading,
                  speedMps: testCar.state.speedMps,
                  steerAngleRad: testCar.state.steerAngle,
                  roads: overlayRoads,
                  offsetX: overlayOff.x,
                  offsetZ: overlayOff.z,
                  colliders: trafficColliders,
                  signal: sigAhead ? { color: sigAhead.color, distanceM: sigAhead.distanceM } : null,
                  navTarget: lastActiveRadarTarget ? { wx: lastActiveRadarTarget.x, wz: lastActiveRadarTarget.z } : null,
                  visibility: vis,
                });
                const adRes = autoDriveCtrl.step(frame, Math.max(0.016, simDelta || 0.016));
                effectiveInp = actuatorCommandToDriveInput(adRes.command, rawInp, manualSteer);
                if (adRes.command.recoveryState !== 'L0_NORMAL' || adRes.command.mode === 'emergency_brake') {
                  currentSensorAlert = adRes.command.reason;
                }
              } else if (obstacleAhead && !rawInp.backward && testCar.state.speedMps > 2.0) {
                // Active forward collision prevention braking even in manual mode
                effectiveInp = {
                  ...rawInp,
                  forward: false,
                  brake: true,
                };
              }
            }

            // Keep elevation = null so road driving physics stay strictly flat & level (zero tilt!)
            const stepInp: DriveInputState = gamePausedRef.current
              ? { forward: false, backward: false, left: false, right: false, brake: false, steerAnalog: 0 }
              : effectiveInp;
            const move = testCar.step(
              gamePausedRef.current ? 0 : delta,
              stepInp,
              null,
              overlayRoads,
              overlayOff.x,
              overlayOff.z,
              null,
              trafficColliders,
              mapOverlays.getRailways(),
              mapOverlays.getWaterPolygons(),
            );
            carSpeedKmh = move.speedKmh;
            const nowMs = performance.now();

            // Throttle mission / camera / red-light checks to ~8 Hz instead of 60fps allocations (fixes lag!)
            if (nowMs - lastMissionCheckMs >= 120) {
              lastMissionCheckMs = nowMs;
              const activeVehId = activeVehicleIdRef.current;
              const isBus = BUS_VEHICLE_IDS.has(activeVehId);
              const isTaxi = TAXI_VEHICLE_IDS.has(activeVehId);

              if (cachedRoadCountForLists !== overlayRoads.length) {
                cachedRoadCountForLists = overlayRoads.length;
                cachedBusStopsWorld = mapOverlays.getBusStopsWorld();
                cachedSpeedCamsWorld = mapOverlays.getSpeedCamerasWorld();
                cachedRadarBusStops = cachedBusStopsWorld.map((b) => ({
                  id: b.id,
                  name: b.name,
                  wx: b.x,
                  wz: b.z,
                  isMajor: b.isMajor,
                }));
                cachedRadarSpeedCams = cachedSpeedCamsWorld.map((c) => ({
                  id: c.id,
                  wx: c.x,
                  wz: c.z,
                  limitKmh: c.limitKmh,
                }));
              }
              cachedPlaceLabel =
                mapOverlays.findNearestRoadName(testCar.state.x, testCar.state.z) ||
                activeLocalityName ||
                'Main Road';

              // 1. Red-Light Crossing SMS Alert (friendly info SMS — NO fine!)
              if (spec.category !== 'air' && carSpeedKmh > 6) {
                const signalStopsWorld = mapOverlays.getSignalStopsWorld();
                const fwdX = -Math.sin(testCar.state.heading);
                const fwdZ = -Math.cos(testCar.state.heading);
                for (let i = 0; i < signalStopsWorld.length; i++) {
                  const sig = signalStopsWorld[i];
                  if (sig.color !== 'red') continue;
                  const d = Math.hypot(testCar.state.x - sig.wx, testCar.state.z - sig.wz);
                  if (d < 8.5) {
                    const sigKey = `${Math.round(sig.wx / 10)}_${Math.round(sig.wz / 10)}`;
                    const lastT = redLightCooldowns.get(sigKey) ?? 0;
                    if (nowMs - lastT > 18000) {
                      const dot = sig.approachX * fwdX + sig.approachZ * fwdZ;
                      if (dot > 0.25) {
                        redLightCooldowns.set(sigKey, nowMs);
                        onPhoneMessageRef.current?.({
                          sender: 'Traffic Info',
                          title: 'Red Light Passed',
                          body: `You crossed a red signal at ${sig.roadName || cachedPlaceLabel} (${Math.round(carSpeedKmh)} km/h). Drive safely — no fine applied.`,
                          kind: 'signal',
                        });
                      }
                    }
                  }
                }
              }

              // 2. Speed Camera SMS Alert (NO fine, NO speed limiter!)
              if (spec.category !== 'air') {
                for (let i = 0; i < cachedSpeedCamsWorld.length; i++) {
                  const cam = cachedSpeedCamsWorld[i];
                  const d = Math.hypot(testCar.state.x - cam.x, testCar.state.z - cam.z);
                  if (d < 14 && carSpeedKmh > cam.limitKmh + 2) {
                    const lastT = speedCamCooldowns.get(cam.id) ?? 0;
                    if (nowMs - lastT > 20000) {
                      speedCamCooldowns.set(cam.id, nowMs);
                      onPhoneMessageRef.current?.({
                        sender: 'Speed Camera',
                        title: `${cam.limitKmh} km/h Camera Alert`,
                        body: `Camera near ${cam.roadName || cachedPlaceLabel} recorded ${Math.round(carSpeedKmh)} km/h (limit ${cam.limitKmh} km/h). No fine / no speed limiter.`,
                        kind: 'camera',
                      });
                    }
                  }
                }
              }

              // 3. Determine active mission target (Pin > Bus > Taxi)
              let activeRadarTarget: RadarSnapshot['activeTarget'] = null;

              const geoDest = geoNavDestinationRef.current;
              if (geoDest) {
                const isAirNav = spec.category === 'air';
                const curGeoNow = localMetersToLatLon(
                  testCar.state.x,
                  testCar.state.z,
                  streetAnchorLat,
                  streetAnchorLon,
                );
                const [gx, gz] = latLonToLocalMeters(geoDest.lat, geoDest.lon, streetAnchorLat, streetAnchorLon);
                const dGeo = Math.hypot(testCar.state.x - gx, testCar.state.z - gz);
                const destKey = `${geoDest.lat.toFixed(5)},${geoDest.lon.toFixed(5)}`;

                if (destKey !== lastGeoNavMarkerKey) {
                  lastGeoNavMarkerKey = destKey;
                  locationPin.setLatLon(geoDest.lat, geoDest.lon);
                }

                if (dGeo < (isAirNav ? 35 : 18)) {
                  onPhoneMessageRef.current?.({
                    sender: 'GPS Navigator',
                    title: 'Destination Reached',
                    body: `You arrived at ${geoDest.label}.`,
                    kind: 'info',
                  });
                  osrmAbortCtrl?.abort();
                  osrmRouteLatLon = [];
                  osrmRouteWorldPts = [];
                  osrmRouteDestKey = '';
                  lastGeoNavMarkerKey = '';
                  onArriveGeoNavRef.current?.();
                  emitMissionIfChanged(null, true);
                } else {
                  if (isAirNav) {
                    // Air vehicles always get a clean straight direct flight line
                    osrmRouteWorldPts = [];
                    osrmOffRouteSince = null;
                  } else {
                    if (osrmRouteDestKey !== destKey) {
                      osrmRouteDestKey = destKey;
                      osrmRouteLatLon = [];
                      osrmRouteWorldPts = [];
                      osrmOffRouteSince = null;
                      fetchOsrmRouteAsync(curGeoNow.lat, curGeoNow.lon, geoDest, destKey, nowMs);
                    } else if (osrmRouteLatLon.length >= 2) {
                      // Recompute cached local-meter polyline only when floating origin shifts
                      if (
                        osrmRouteAnchorLat !== streetAnchorLat ||
                        osrmRouteAnchorLon !== streetAnchorLon ||
                        osrmRouteWorldPts.length !== osrmRouteLatLon.length
                      ) {
                        osrmRouteWorldPts = osrmRouteLatLon.map(([la, lo]) =>
                          latLonToLocalMeters(la, lo, streetAnchorLat, streetAnchorLon),
                        );
                        osrmRouteAnchorLat = streetAnchorLat;
                        osrmRouteAnchorLon = streetAnchorLon;
                      }
                      // Anti-jitter off-route detection (>85m sustained for >2.6s)
                      let minOff = Infinity;
                      for (let k = 0; k < osrmRouteWorldPts.length; k += Math.max(1, Math.floor(osrmRouteWorldPts.length / 80))) {
                        const dd = Math.hypot(testCar.state.x - osrmRouteWorldPts[k][0], testCar.state.z - osrmRouteWorldPts[k][1]);
                        if (dd < minOff) minOff = dd;
                      }
                      if (minOff > 85) {
                        if (osrmOffRouteSince === null) {
                          osrmOffRouteSince = nowMs;
                        } else if (nowMs - osrmOffRouteSince > 2600 && nowMs - osrmLastFetchMs > 6000) {
                          osrmOffRouteSince = null;
                          fetchOsrmRouteAsync(curGeoNow.lat, curGeoNow.lon, geoDest, destKey, nowMs);
                        }
                      } else {
                        osrmOffRouteSince = null;
                      }
                    } else if (nowMs - osrmLastFetchMs > 8000) {
                      fetchOsrmRouteAsync(curGeoNow.lat, curGeoNow.lon, geoDest, destKey, nowMs);
                    }
                  }

                  activeRadarTarget = {
                    x: gx,
                    z: gz,
                    label: geoDest.label,
                    kind: 'pin',
                  };
                  emitMissionIfChanged({
                    kind: 'pin',
                    targetName: geoDest.label,
                    distanceM: Math.round(dGeo),
                    phase: 'pinned',
                    completedStops: 0,
                    totalStops: 1,
                  });
                }
              } else if (pinnedTarget) {
                osrmRouteWorldPts = [];
                if (osrmRouteDestKey) {
                  osrmAbortCtrl?.abort();
                  osrmRouteDestKey = '';
                  osrmRouteLatLon = [];
                  lastGeoNavMarkerKey = '';
                }
                const dPin = Math.hypot(testCar.state.x - pinnedTarget.x, testCar.state.z - pinnedTarget.z);
                if (dPin < (spec.category === 'air' ? 28 : 16)) {
                  onPhoneMessageRef.current?.({
                    sender: 'GPS Navigator',
                    title: 'Destination Reached',
                    body: `You arrived at ${pinnedTarget.label}.`,
                    kind: 'info',
                  });
                  pinnedTarget = null;
                  emitMissionIfChanged(null, true);
                } else {
                  activeRadarTarget = {
                    x: pinnedTarget.x,
                    z: pinnedTarget.z,
                    label: pinnedTarget.label,
                    kind: 'pin',
                  };
                  emitMissionIfChanged({
                    kind: 'pin',
                    targetName: pinnedTarget.label,
                    distanceM: Math.round(dPin),
                    phase: 'pinned',
                    completedStops: 0,
                    totalStops: 1,
                  });
                }
              } else if (isBus && cachedBusStopsWorld.length > 0) {
                osrmRouteWorldPts = [];
                if (osrmRouteDestKey) {
                  osrmAbortCtrl?.abort();
                  osrmRouteDestKey = '';
                  osrmRouteLatLon = [];
                  lastGeoNavMarkerKey = '';
                }
                if (lastBusService !== busServiceTypeRef.current) {
                  lastBusService = busServiceTypeRef.current;
                  activeBusStopId = null;
                  busApproachedStops.clear();
                  busMissedStops.clear();
                }
                const eligible = cachedBusStopsWorld.filter((st, idx) => {
                  if (lastBusService === 'ordinary') return true;
                  if (lastBusService === 'limited') return st.isMajor || idx % 2 === 0;
                  return idx % 3 === 0 || idx === cachedBusStopsWorld.length - 1;
                });
                const stops = eligible.length > 0 ? eligible : cachedBusStopsWorld;
                let targetStop = stops.find((st) => st.id === activeBusStopId) ?? null;
                if (!targetStop) {
                  let bestD = Infinity;
                  for (const st of stops) {
                    if (busMissedStops.has(st.id)) continue;
                    const d = Math.hypot(testCar.state.x - st.x, testCar.state.z - st.z);
                    if (d > 24 && d < bestD) {
                      bestD = d;
                      targetStop = st;
                    }
                  }
                  if (!targetStop) {
                    busMissedStops.clear();
                    targetStop = stops[0];
                  }
                  activeBusStopId = targetStop.id;
                }

                const dStop = Math.hypot(testCar.state.x - targetStop.x, testCar.state.z - targetStop.z);
                if (dStop < 26) busApproachedStops.add(targetStop.id);
                if (dStop < 16 && carSpeedKmh < 4.5) {
                  busCompletedStops += 1;
                  busApproachedStops.delete(targetStop.id);
                  const curIdx = stops.findIndex((st) => st.id === targetStop!.id);
                  const nextStop = stops[(curIdx + 1) % stops.length];
                  onPhoneMessageRef.current?.({
                    sender: 'Bus Service',
                    title: 'Stop Completed',
                    body: `Stopped at ${targetStop.name} (${lastBusService.toUpperCase()}). Next stop: ${nextStop.name}.`,
                    kind: 'bus',
                  });
                  activeBusStopId = nextStop.id;
                  targetStop = nextStop;
                } else if (busApproachedStops.has(targetStop.id) && dStop > 40) {
                  busApproachedStops.delete(targetStop.id);
                  busMissedStops.add(targetStop.id);
                  const curIdx = stops.findIndex((st) => st.id === targetStop!.id);
                  const nextStop = stops[(curIdx + 1) % stops.length];
                  onPhoneMessageRef.current?.({
                    sender: 'Bus Control',
                    title: 'Stop Missed',
                    body: `You passed ${targetStop.name} without stopping! Next stop: ${nextStop.name}.`,
                    kind: 'bus',
                  });
                  activeBusStopId = nextStop.id;
                  targetStop = nextStop;
                }

                activeRadarTarget = {
                  x: targetStop.x,
                  z: targetStop.z,
                  label: targetStop.name,
                  kind: 'bus',
                };
                emitMissionIfChanged({
                  kind: 'bus',
                  serviceType: lastBusService,
                  targetName: targetStop.name,
                  distanceM: Math.round(Math.hypot(testCar.state.x - targetStop.x, testCar.state.z - targetStop.z)),
                  phase: 'stop',
                  completedStops: busCompletedStops,
                  totalStops: stops.length,
                });
              } else if (isTaxi) {
                if (!taxiTarget) {
                  taxiPhase = 'pickup';
                  taxiTarget = pickRoadAnchorTarget(
                    testCar.state.x,
                    testCar.state.z,
                    110,
                    290,
                    'Pickup Point',
                  );
                }
                const dTaxi = Math.hypot(testCar.state.x - taxiTarget.x, testCar.state.z - taxiTarget.z);
                if (dTaxi < 16 && carSpeedKmh < 4.5) {
                  if (taxiPhase === 'pickup') {
                    taxiPhase = 'dropoff';
                    taxiTarget = pickRoadAnchorTarget(
                      testCar.state.x,
                      testCar.state.z,
                      140,
                      340,
                      'Drop-off Point',
                    );
                    onPhoneMessageRef.current?.({
                      sender: 'Taxi Dispatch',
                      title: 'Pickup Confirmed',
                      body: `Proceed to the marked Drop-off Point (${Math.round(Math.hypot(taxiTarget.x - testCar.state.x, taxiTarget.z - testCar.state.z))}m).`,
                      kind: 'taxi',
                    });
                  } else {
                    taxiCompletedTrips += 1;
                    taxiPhase = 'pickup';
                    taxiTarget = pickRoadAnchorTarget(
                      testCar.state.x,
                      testCar.state.z,
                      110,
                      290,
                      'Pickup Point',
                    );
                    onPhoneMessageRef.current?.({
                      sender: 'Taxi Dispatch',
                      title: 'Trip Complete',
                      body: `Trip #${taxiCompletedTrips} done! Next Pickup Point marked on radar.`,
                      kind: 'taxi',
                    });
                  }
                }
                activeRadarTarget = {
                  x: taxiTarget.x,
                  z: taxiTarget.z,
                  label: taxiTarget.label,
                  kind: 'taxi',
                };
                emitMissionIfChanged({
                  kind: 'taxi',
                  targetName: taxiTarget.label,
                  distanceM: Math.round(Math.hypot(testCar.state.x - taxiTarget.x, testCar.state.z - taxiTarget.z)),
                  phase: taxiPhase,
                  completedStops: taxiCompletedTrips,
                  totalStops: 0,
                });
              } else {
                emitMissionIfChanged(null);
              }

              lastActiveRadarTarget = activeRadarTarget;
              if (activeRadarTarget) {
                mapOverlays.setPinkArrowTarget({
                  x: activeRadarTarget.x,
                  z: activeRadarTarget.z,
                  label: activeRadarTarget.label,
                });
              } else {
                mapOverlays.setPinkArrowTarget(null);
              }
            }

            // Lightweight live circular radar snapshot update (zero per-frame array allocations!)
            if (radarRef) {
              const snap = radarRef.current;
              snap.active = true;
              snap.playerX = testCar.state.x;
              snap.playerZ = testCar.state.z;
              snap.heading = testCar.state.heading;
              snap.speedMps = testCar.state.speedMps;
              snap.speedKmh = carSpeedKmh;
              snap.isAir = spec.category === 'air';
              snap.altitudeM = Math.round(testCar.state.altitudeAboveGround);
              snap.roads = overlayRoads;
              snap.offsetX = overlayOff.x;
              snap.offsetZ = overlayOff.z;
              snap.busStops = cachedRadarBusStops;
              snap.speedCameras = cachedRadarSpeedCams;
              snap.activeTarget = lastActiveRadarTarget;
              snap.routeWorldPts = osrmRouteWorldPts.length >= 2 && !snap.isAir ? osrmRouteWorldPts : undefined;
            }

            const throttling =
              !gamePausedRef.current &&
              (effectiveInp.forward || effectiveInp.backward || Boolean(effectiveInp.climb));
            vehicleAudio.updateEngine(
              gamePausedRef.current
                ? 0
                : spec.category === 'air'
                  ? Math.max(Math.abs(testCar.state.speedMps), testCar.state.altitudeAboveGround > 0.5 ? 12 : 0)
                  : testCar.state.speedMps,
              spec.maxForwardSpeed,
              spec.engineBaseHz,
              throttling,
            );

            drivingActive =
              drivingActive ||
              effectiveInp.forward ||
              effectiveInp.backward ||
              effectiveInp.left ||
              effectiveInp.right ||
              effectiveInp.brake ||
              Boolean(effectiveInp.climb) ||
              Boolean(effectiveInp.descend) ||
              (typeof effectiveInp.steerAnalog === 'number' && Math.abs(effectiveInp.steerAnalog) > 0.04) ||
              testCar.state.altitudeAboveGround > 0.1 ||
              Math.abs(testCar.state.speedMps) > 0.08;

            if (followCarRef.current) {
              const camMode = driveCameraModeRef.current;
              const fwdX = -Math.sin(testCar.state.heading);
              const fwdZ = -Math.cos(testCar.state.heading);

              controls.enableRotate = true;
              controls.enableZoom = true;
              controls.maxDistance = STREET_MAX_DIST;

              let nextTargetX: number;
              let nextTargetY: number;
              let nextTargetZ: number;
              if (camMode === 'hood') {
                controls.minDistance = 0.65;
                const hoodY = testCar.state.y + Math.max(1.6, spec.halfWidth * 1.45);
                const hoodForward = Math.max(0.25, spec.halfLength * 0.25);
                nextTargetX = testCar.state.x + fwdX * hoodForward;
                nextTargetY = hoodY;
                nextTargetZ = testCar.state.z + fwdZ * hoodForward;
              } else {
                controls.minDistance = STREET_MIN_DIST;
                const lookAhead = camMode === 'wide' ? 3.2 : 0;
                const targetLift = camera.aspect > 1.25 ? 0.55 : 1.35;
                nextTargetX = testCar.state.x + fwdX * lookAhead;
                nextTargetY = testCar.state.y + targetLift;
                nextTargetZ = testCar.state.z + fwdZ * lookAhead;
              }

              const tDx = nextTargetX - controls.target.x;
              const tDy = nextTargetY - controls.target.y;
              const tDz = nextTargetZ - controls.target.z;
              controls.target.set(nextTargetX, nextTargetY, nextTargetZ);
              camera.position.x += tDx;
              camera.position.y += tDy;
              camera.position.z += tDz;

              // Gently glide behind moving car after 5s of no manual 360° look
              if (
                camMode !== 'hood' &&
                !userOrbiting &&
                performance.now() - lastOrbitDragMs > 5000 &&
                testCar.state.speedMps > 5.0
              ) {
                const ox = camera.position.x - controls.target.x;
                const oz = camera.position.z - controls.target.z;
                const curYaw = Math.atan2(ox, oz);
                let diff = ((testCar.state.heading - curYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
                if (diff < -Math.PI) diff += Math.PI * 2;
                const rotStep = diff * (1 - Math.exp(-1.5 * delta));
                const cosR = Math.cos(rotStep);
                const sinR = Math.sin(rotStep);
                camera.position.x = controls.target.x + ox * cosR + oz * sinR;
                camera.position.z = controls.target.z - ox * sinR + oz * cosR;
              }

              controls.update();

              if (zoomState.active) {
                const curDist = camera.position.distanceTo(controls.target);
                const nextDist = THREE.MathUtils.damp(curDist, zoomState.targetDist, 10.0, delta);
                _currentDir.subVectors(camera.position, controls.target).normalize();
                camera.position.copy(controls.target).addScaledVector(_currentDir, nextDist);

                if (Math.abs(nextDist - zoomState.targetDist) < Math.max(0.4, zoomState.targetDist * 0.004)) {
                  camera.position.copy(controls.target).addScaledVector(_currentDir, zoomState.targetDist);
                  zoomState.active = false;
                }
              }

              cleanChaseOffset.subVectors(camera.position, controls.target);
              hasCleanChaseOffset = true;
            } else {
              controls.enableRotate = true;
              controls.enableZoom = true;
              controls.update();
            }
          } else {
            vehicleAudio.setDriveActive(false);
            controls.enableRotate = true;
            controls.enableZoom = true;
            controls.update();

            if (zoomState.active) {
              const curDist = camera.position.distanceTo(controls.target);
              const nextDist = THREE.MathUtils.damp(curDist, zoomState.targetDist, 10.0, delta);
              _currentDir.subVectors(camera.position, controls.target).normalize();
              camera.position.copy(controls.target).addScaledVector(_currentDir, nextDist);

              if (Math.abs(nextDist - zoomState.targetDist) < Math.max(0.4, zoomState.targetDist * 0.004)) {
                camera.position.copy(controls.target).addScaledVector(_currentDir, zoomState.targetDist);
                zoomState.active = false;
              }
            }
          }

          const focusX = driveModeRef.current ? testCar.state.x : controls.target.x;
          const focusZ = driveModeRef.current ? testCar.state.z : controls.target.z;
          recenterFloatingOriginIfNeeded(focusX, focusZ);

          const curStreetDist = camera.position.distanceTo(controls.target);
          const airAltM = Math.max(0, testCar.state.altitudeAboveGround);
          updateMapFogForDist(curStreetDist, airAltM);

          // Seamlessly exit back up to full 3D globe whenever user zooms out past STREET_EXIT_METERS on the ground
          // (never kick airborne jets/rockets out of flight mode while climbing to 12–150 km!)
          if (curStreetDist > STREET_EXIT_METERS && airAltM < 150) {
            exitStreetMode(Math.max(2.35, curStreetDist / 1000));
            const done = () => {
              renderBusy = false;
              requestRender();
            };
            if (isSoftwareGl) afterDraw(done);
            else done();
            return;
          }

          // Dynamic FOV speed rush (subtle, cinematic punch at jet / supersonic / rocket speeds!)
          const speedRatio = driveModeRef.current
            ? THREE.MathUtils.clamp((carSpeedKmh - 90) / 1600, 0, 1)
            : 0;
          const targetFov = 44 + speedRatio * 16;
          if (Math.abs(camera.fov - targetFov) > 0.18) {
            camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 6.0, delta);
            camera.updateProjectionMatrix();
          }

          const nowMs = performance.now();
          const liveFocusX = driveModeRef.current ? testCar.state.x : controls.target.x;
          const liveFocusZ = driveModeRef.current ? testCar.state.z : controls.target.z;
          const liveGeo = localMetersToLatLon(liveFocusX, liveFocusZ, streetAnchorLat, streetAnchorLon);

          if (nowMs - lastMapUpdateMs > 180 || drivingActive) {
            lastMapUpdateMs = nowMs;
            if (airAltM < 28000) {
              mapSurface.update(
                liveGeo.lat,
                liveGeo.lon,
                liveFocusX,
                liveFocusZ,
                curStreetDist,
                testCar.state.heading,
                testCar.state.speedMps,
              );
              mapOverlays.ensureAreaLoaded(liveGeo.lat, liveGeo.lon, forceOfflineRef.current, liveFocusX, liveFocusZ);
              if (!findNearestKnownPlace(liveGeo.lat, liveGeo.lon) && nowMs % 3000 < 200) {
                lookupPlaceNameAsync(liveGeo.lat, liveGeo.lon, false);
              }
            }
          }

          // High-altitude curved 3D Earth globe reveal + space sky fade
          const showCurvedEarth = airAltM > 1200;
          highAltGlobePivot.visible = showCurvedEarth;
          if (showCurvedEarth) {
            latLonToVector3(liveGeo.lat, liveGeo.lon, 1, _geoUnit).normalize();
            highAltGlobePivot.quaternion.setFromUnitVectors(_geoUnit, _upUnit);
            highAltGlobePivot.position.set(
              liveFocusX,
              -HIGH_ALT_GLOBE_R - 450 - Math.max(0, airAltM - 1500) * 0.12,
              liveFocusZ,
            );
            const desiredFar = Math.max(32000, airAltM * 4.5 + 380000);
            if (Math.abs(camera.far - desiredFar) > 2000) {
              camera.far = desiredFar;
              camera.updateProjectionMatrix();
            }
            const spaceBlend = THREE.MathUtils.clamp((airAltM - 6000) / 18000, 0, 1);
            _skyTopWork.setHex(activeSkyTopHex).lerp(_spaceColor, spaceBlend);
            _skyHorizonWork.setHex(activeSkyHorizonHex).lerp(_spaceColor, spaceBlend * 0.96);
            _skyGroundWork.setHex(activeSkyGroundHex).lerp(_spaceColor, spaceBlend);
            skyDome.mesh.material.uniforms.topColor.value.copy(_skyTopWork);
            skyDome.mesh.material.uniforms.horizonColor.value.copy(_skyHorizonWork);
            skyDome.mesh.material.uniforms.groundColor.value.copy(_skyGroundWork);
            scene.background = _skyHorizonWork;
            scene.fog = spaceBlend > 0.65 ? null : mapFog;
            skyDome.mesh.scale.setScalar(Math.max(1, (airAltM * 2.8 + 32000) / 28000));
            mapSurface.group.visible = airAltM < 28000;
            mapOverlays.group.visible = airAltM < 18000;
          } else {
            if (camera.far > 36000) {
              camera.far = 32000;
              camera.updateProjectionMatrix();
            }
            skyDome.mesh.scale.setScalar(1);
            mapSurface.group.visible = true;
            mapOverlays.group.visible = true;
            skyDome.mesh.material.uniforms.topColor.value.setHex(activeSkyTopHex);
            skyDome.mesh.material.uniforms.horizonColor.value.setHex(activeSkyHorizonHex);
            skyDome.mesh.material.uniforms.groundColor.value.setHex(activeSkyGroundHex);
            scene.background = _mapHorizonColor;
            scene.fog = mapFog;
          }

          // Keep starfield centered on camera at night or high altitude
          const showStars = environmentRef.current.timeOfDay === 'night' || airAltM > 7000;
          starfield.points.visible = showStars;
          if (showStars) {
            starfield.points.position.copy(camera.position);
            starfield.points.scale.setScalar(Math.max(1, (airAltM * 0.55 + 14000) / 5200));
          }

          // Animate 3D rain streaks & subtle storm lightning flash
          const activeWeather = environmentRef.current.weather;
          const raining = (activeWeather === 'rain' || activeWeather === 'storm') && airAltM < 8500;
          rainLines.visible = raining;
          if (raining) {
            const posAttr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
            const arr = posAttr.array as Float32Array;
            const cx = camera.position.x;
            const cy = camera.position.y;
            const cz = camera.position.z;
            const windX = activeWeather === 'storm' ? 0.55 : 0.18;
            const windZ = activeWeather === 'storm' ? 0.25 : 0.08;
            const streakLen = activeWeather === 'storm' ? 2.4 : 1.5;
            for (let i = 0; i < RAIN_DROP_COUNT; i++) {
              const base = i * 4;
              const spd = rainOffsets[base + 3] * (activeWeather === 'storm' ? 1.35 : 1.0);
              let oy = rainOffsets[base + 1] - spd * delta;
              if (oy < -18) oy += 48;
              rainOffsets[base + 1] = oy;
              const x = cx + rainOffsets[base + 0];
              const y = cy + oy - 14;
              const z = cz + rainOffsets[base + 2];
              const p = i * 6;
              arr[p] = x;
              arr[p + 1] = y;
              arr[p + 2] = z;
              arr[p + 3] = x + windX * streakLen;
              arr[p + 4] = y + streakLen;
              arr[p + 5] = z + windZ * streakLen;
            }
            posAttr.needsUpdate = true;

            if (activeWeather === 'storm') {
              if (nowMs > nextLightningAtMs) {
                lightningFlashUntilMs = nowMs + 130;
                nextLightningAtMs = nowMs + 4200 + Math.random() * 5500;
              }
              const flashing = nowMs < lightningFlashUntilMs;
              hemiLight.intensity = flashing ? activeBaseHemi + 2.8 : activeBaseHemi;
              keyLight.intensity = flashing ? activeBaseKey + 2.2 : activeBaseKey;
            } else {
              hemiLight.intensity = activeBaseHemi;
              keyLight.intensity = activeBaseKey;
            }
          }

          skyDome.mesh.position.copy(camera.position);
          keyLight.target.position.copy(controls.target);
          keyLight.position.set(
            controls.target.x + 180,
            controls.target.y + 320,
            controls.target.z + 140,
          );

          renderer.render(scene, camera);
          pushTelemetry(false);

          const camMoved = _prevCamPos.distanceToSquared(camera.position) > 1e-4;
          const needsNext =
            zoomState.active ||
            camMoved ||
            drivingActive ||
            raining ||
            mapSurface.getProgress().loading > 0;
          const done = () => {
            renderBusy = false;
            if (renderDirty || needsNext) requestRender();
          };
          if (isSoftwareGl) afterDraw(done);
          else done();
          return;
        }

        // Orbital Globe Mode
        if (flyState.active) {
          const curDist = camera.position.length();
          _currentDir.copy(camera.position).normalize();
          const t = 1 - Math.exp(-5.8 * delta);

          const angle = _currentDir.angleTo(flyState.targetDir);
          if (angle > 1e-6) {
            _quat.setFromUnitVectors(_currentDir, flyState.targetDir);
            const stepQuat = new THREE.Quaternion().slerp(_quat, t);
            _currentDir.applyQuaternion(stepQuat).normalize();
          } else {
            _currentDir.copy(flyState.targetDir);
          }

          const curAlt = Math.max(MIN_ORBITAL_ALTITUDE, curDist - GLOBE_RADIUS);
          const targetAlt = Math.max(MIN_ORBITAL_ALTITUDE, flyState.targetDist - GLOBE_RADIUS);
          const nextLogAlt = THREE.MathUtils.damp(Math.log(curAlt), Math.log(targetAlt), 5.2, delta);
          const nextDist = GLOBE_RADIUS + Math.exp(nextLogAlt);

          camera.position.copy(_currentDir).multiplyScalar(nextDist);
          camera.lookAt(0, 0, 0);

          const angleTol = Math.min(0.002, Math.max(0.00012, (targetAlt / GLOBE_RADIUS) * 0.08));
          if (angle < angleTol && Math.abs(nextLogAlt - Math.log(targetAlt)) < 0.06) {
            camera.position.copy(flyState.targetDir).multiplyScalar(flyState.targetDist);
            camera.lookAt(0, 0, 0);
            flyState.active = false;
            zoomState.targetDist = flyState.targetDist;

            if (flyState.pendingStreetAltMeters !== null) {
              const targetGeo =
                flyState.pendingStreetLat !== null && flyState.pendingStreetLon !== null
                  ? { lat: flyState.pendingStreetLat, lon: flyState.pendingStreetLon }
                  : vector3ToLatLon(flyState.targetDir);
              const altM = flyState.pendingStreetAltMeters;
              const tilted = flyState.pendingStreetTilt;
              const autoDrive = flyState.pendingAutoDrive;
              flyState.pendingStreetAltMeters = null;
              flyState.pendingStreetLat = null;
              flyState.pendingStreetLon = null;
              flyState.pendingAutoDrive = false;
              enterStreetMode(targetGeo.lat, targetGeo.lon, altM, tilted, autoDrive);
            }
          }
        } else {
          controls.update();

          if (zoomState.active) {
            const curDist = camera.position.length();
            const curAlt = Math.max(MIN_ORBITAL_ALTITUDE, curDist - GLOBE_RADIUS);
            const targetAlt = Math.max(MIN_ORBITAL_ALTITUDE, zoomState.targetDist - GLOBE_RADIUS);
            const nextLogAlt = THREE.MathUtils.damp(Math.log(curAlt), Math.log(targetAlt), 10.5, delta);
            const nextDist = GLOBE_RADIUS + Math.exp(nextLogAlt);

            camera.position.normalize().multiplyScalar(nextDist);
            camera.lookAt(0, 0, 0);

            if (Math.abs(nextLogAlt - Math.log(targetAlt)) < 0.004) {
              camera.position.normalize().multiplyScalar(zoomState.targetDist);
              camera.lookAt(0, 0, 0);
              zoomState.active = false;
            }
          }
        }

        const camDist = camera.position.length();
        const h = Math.max(MIN_ORBITAL_ALTITUDE * 0.5, camDist - GLOBE_RADIUS);
        const altRatio = h / GLOBE_RADIUS;
        const altKm = altRatio * EARTH_RADIUS_KM;

        if (viewMode === 'orbital' && !flyState.active && altKm <= STREET_HANDOFF_KM) {
          const geo = vector3ToLatLon(camera.position);
          enterStreetMode(geo.lat, geo.lon, Math.max(380, altKm * 1000 * 0.85), false, false);
          const done = () => {
            renderBusy = false;
            requestRender();
          };
          if (isSoftwareGl) afterDraw(done);
          else done();
          return;
        }

        const desiredNear = Math.max(0.01, h * 0.06);
        const desiredFar = Math.max(8500, camDist + 8000);
        if (
          Math.abs(camera.near - desiredNear) / camera.near > 0.12 ||
          Math.abs(camera.far - desiredFar) > 50
        ) {
          camera.near = desiredNear;
          camera.far = desiredFar;
          camera.updateProjectionMatrix();
        }

        controls.rotateSpeed = THREE.MathUtils.clamp(altRatio * 0.38, 0.00012, 0.75);
        controls.zoomSpeed = THREE.MathUtils.clamp(altRatio * 2.5, 0.001, 0.8);

        applyLightingForMode('orbital', solarLightingRef.current, altKm);
        graticule.updateOpacity(altRatio);
        oceanFleet.update(delta, camDist);
        locationPin.updateScale(camDist);

        if (altKm <= 380) {
          const focusGeo = flyState.active
            ? vector3ToLatLon(flyState.targetDir)
            : vector3ToLatLon(camera.position);
          maybeEarlyHighAltPrefetch(focusGeo.lat, focusGeo.lon, altKm);
        }

        const vpHeight = container?.clientHeight || window.innerHeight;
        tileManager.update(camera, vpHeight);

        renderer.render(scene, camera);
        pushTelemetry(false);

        const camMoved = _prevCamPos.distanceToSquared(camera.position) > 1e-8;
        const keepSpinning = !isSoftwareGl && autoSpinRef.current;
        const oceanAlive = !isSoftwareGl;
        const needsNext = flyState.active || zoomState.active || camMoved || keepSpinning || oceanAlive;

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsNext) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    const onControlStart = () => {
      userOrbiting = true;
      flyState.active = false;
      flyState.pendingStreetAltMeters = null;
      flyState.pendingStreetLat = null;
      flyState.pendingStreetLon = null;
      flyState.pendingAutoDrive = false;
      requestRender();
    };
    const onControlEnd = () => {
      userOrbiting = false;
      lastOrbitDragMs = performance.now();
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);
    controls.addEventListener('change', onControlChange);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      flyState.active = false;
      flyState.pendingStreetAltMeters = null;
      flyState.pendingAutoDrive = false;

      const deltaY = THREE.MathUtils.clamp(e.deltaY, -180, 180);
      const factor = Math.exp(deltaY * 0.002);

      if (viewMode === 'street') {
        const baseDist = zoomState.active
          ? zoomState.targetDist
          : camera.position.distanceTo(controls.target);
        const nextDist = baseDist * factor;
        if (nextDist > STREET_EXIT_METERS) {
          exitStreetMode(2.4);
          return;
        }
        zoomState.targetDist = THREE.MathUtils.clamp(nextDist, STREET_MIN_DIST, STREET_MAX_DIST);
        zoomState.active = true;
        requestRender();
        return;
      }

      const baseDist = zoomState.active ? zoomState.targetDist : camera.position.length();
      const baseAlt = Math.max(MIN_ORBITAL_ALTITUDE, baseDist - GLOBE_RADIUS);
      const nextAlt = baseAlt * factor;

      if ((nextAlt / GLOBE_RADIUS) * EARTH_RADIUS_KM < STREET_HANDOFF_KM) {
        const geo = vector3ToLatLon(camera.position);
        enterStreetMode(geo.lat, geo.lon, Math.max(380, (nextAlt / GLOBE_RADIUS) * EARTH_RADIUS_KM * 1000), false, false);
        return;
      }

      zoomState.targetDist = GLOBE_RADIUS + THREE.MathUtils.clamp(nextAlt, MIN_ORBITAL_ALTITUDE, MAX_ORBITAL_ALTITUDE);
      zoomState.active = true;
      requestRender();
    };
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false, capture: true });

    let lastPointerRay = 0;
    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastPointerRay < 32) return;
      lastPointerRay = now;

      const rect = renderer.domElement.getBoundingClientRect();
      _ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      _raycaster.setFromCamera(_ndc, camera);

      if (viewMode === 'street') {
        const hit = _raycaster.ray.intersectPlane(_groundPlane, _hitPoint);
        if (hit) {
          const geo = localMetersToLatLon(hit.x, hit.z, streetAnchorLat, streetAnchorLon);
          cursorLat = geo.lat;
          cursorLon = geo.lon;
        } else {
          cursorLat = null;
          cursorLon = null;
        }
        pushTelemetry(true);
        return;
      }

      const hit = _raycaster.ray.intersectSphere(_globeSphere, _hitPoint);
      if (hit) {
        const geo = vector3ToLatLon(hit);
        cursorLat = geo.lat;
        cursorLon = geo.lon;
      } else {
        cursorLat = null;
        cursorLon = null;
      }
      pushTelemetry(true);
    };

    const onPointerLeave = () => {
      cursorLat = null;
      cursorLon = null;
      pushTelemetry(true);
    };

    const onDoubleClick = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      _raycaster.setFromCamera(_ndc, camera);

      if (viewMode === 'street') {
        const hit = _raycaster.ray.intersectPlane(_groundPlane, _hitPoint);
        if (hit) {
          const offset = _currentDir.subVectors(camera.position, controls.target);
          offset.multiplyScalar(0.52);
          if (offset.length() < STREET_MIN_DIST) offset.setLength(STREET_MIN_DIST);
          controls.target.set(hit.x, 0.5, hit.z);
          camera.position.copy(controls.target).add(offset);
          zoomState.active = false;
          requestRender();
        }
        return;
      }

      const hit = _raycaster.ray.intersectSphere(_globeSphere, _hitPoint);
      if (hit) {
        const geo = vector3ToLatLon(hit);
        const curAlt = Math.max(MIN_ORBITAL_ALTITUDE, camera.position.length() - GLOBE_RADIUS);
        const nextAlt = curAlt * 0.32;
        zoomState.active = false;
        latLonToVector3(geo.lat, geo.lon, 1, flyState.targetDir).normalize();
        if ((nextAlt / GLOBE_RADIUS) * EARTH_RADIUS_KM <= STREET_HANDOFF_KM) {
          flyState.targetDist = GLOBE_RADIUS + MIN_ORBITAL_ALTITUDE;
          flyState.pendingStreetAltMeters = 420;
          flyState.pendingStreetTilt = false;
        } else {
          flyState.targetDist = GLOBE_RADIUS + nextAlt;
          flyState.pendingStreetAltMeters = null;
        }
        flyState.active = true;
        requestRender();
      }
    };

    let pickDownX = 0;
    let pickDownY = 0;
    let pickDownActive = false;
    const onPickPointerDown = (e: PointerEvent) => {
      if (!globePickModeRef.current) return;
      pickDownActive = true;
      pickDownX = e.clientX;
      pickDownY = e.clientY;
    };
    const onPickPointerUp = (e: PointerEvent) => {
      if (!pickDownActive || !globePickModeRef.current) {
        pickDownActive = false;
        return;
      }
      pickDownActive = false;
      if (Math.hypot(e.clientX - pickDownX, e.clientY - pickDownY) > 10) return;
      const rect = renderer.domElement.getBoundingClientRect();
      _ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      _raycaster.setFromCamera(_ndc, camera);
      if (viewMode === 'street') {
        const hit = _raycaster.ray.intersectPlane(_groundPlane, _hitPoint);
        if (hit) {
          const geo = localMetersToLatLon(hit.x, hit.z, streetAnchorLat, streetAnchorLon);
          onGlobePickLocationRef.current?.(geo.lat, geo.lon);
        }
        return;
      }
      const hit = _raycaster.ray.intersectSphere(_globeSphere, _hitPoint);
      if (hit) {
        const geo = vector3ToLatLon(hit);
        onGlobePickLocationRef.current?.(geo.lat, geo.lon);
      }
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointerdown', onPickPointerDown);
    renderer.domElement.addEventListener('pointerup', onPickPointerUp);
    renderer.domElement.addEventListener('dblclick', onDoubleClick);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      pushAppLog('error', 'render', 'WebGL graphics context lost');
      setContextLost(true);
    };
    const onContextRestored = () => {
      pushAppLog('info', 'render', 'WebGL graphics context restored');
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    let lastWasLandscape = (container.clientWidth || window.innerWidth) > (container.clientHeight || window.innerHeight);
    let orientationTimer = 0;
    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      if (w < 10 || h < 10) return;
      const aspect = w / h;
      const isLandscape = aspect > 1.2;
      camera.aspect = aspect;
      // Slightly wider/balanced vertical framing in short landscape viewports so vehicle is NEVER cut off!
      camera.fov = isLandscape ? 54 : 46;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      if (isLandscape !== lastWasLandscape) {
        lastWasLandscape = isLandscape;
        if (viewMode === 'street' && driveModeRef.current && followCarRef.current) {
          focusChaseCameraOnCar(true);
        }
      }
      requestRender();
    };
    const onOrientationChange = () => {
      window.clearTimeout(orientationTimer);
      onResize();
      orientationTimer = window.setTimeout(onResize, 180);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onOrientationChange);
    window.visualViewport?.addEventListener('resize', onResize);

    engineRef.current = {
      setLayer: (next: OsmLayerConfig) => {
        core.coreMaterial.color.set(next.polarColor);
        atmosphere.setColor(next.atmosphereColor);
        tileManager.setLayer(next);
        mapSurface.setLayer(next);
        requestRender();
      },
      setGraticule: (v: boolean) => {
        graticule.group.visible = v;
        requestRender();
      },
      setAtmosphere: (v: boolean) => {
        atmosphere.mesh.visible = v;
        requestRender();
      },
      setSolarLighting: (v: boolean) => {
        const altKm =
          viewMode === 'street'
            ? camera.position.distanceTo(controls.target) / 1000
            : ((camera.position.length() - GLOBE_RADIUS) / GLOBE_RADIUS) * EARTH_RADIUS_KM;
        applyLightingForMode(viewMode, v, altKm);
        requestRender();
      },
      setEnvironment: (env: EnvironmentSettings) => {
        environmentRef.current = env;
        const altKm =
          viewMode === 'street'
            ? Math.max(camera.position.distanceTo(controls.target), testCar.state.altitudeAboveGround) / 1000
            : ((camera.position.length() - GLOBE_RADIUS) / GLOBE_RADIUS) * EARTH_RADIUS_KM;
        applyLightingForMode(viewMode, solarLightingRef.current, altKm);
        updateMapFogForDist(camera.position.distanceTo(controls.target), testCar.state.altitudeAboveGround);
        requestRender();
      },
      setAutoSpin: (v: boolean) => {
        controls.autoRotate = viewMode === 'orbital' && !isSoftwareGl && v;
        requestRender();
      },
      setForceOffline: (v: boolean) => {
        tileManager.setForceOffline(v);
        mapSurface.setForceOffline(v);
        requestRender();
      },
      setDriveMode: (enabled: boolean) => {
        if (!enabled) {
          testCar.group.visible = false;
          testCar.state.speedMps = 0;
          carSpeedKmh = 0;
          controls.enableRotate = true;
          controls.enableZoom = true;
          controls.minDistance = viewMode === 'street' ? STREET_MIN_DIST : GLOBE_RADIUS + MIN_ORBITAL_ALTITUDE;
          vehicleAudio.setDriveActive(false);
          pushTelemetry(true);
          requestRender();
          return;
        }

        if (viewMode !== 'street') {
          if (flyState.active && flyState.pendingStreetAltMeters !== null) {
            // Already flying down to a requested GPS/search location — arm driving on arrival
            // instead of accidentally spawning over the previous orbital camera coordinate.
            flyState.pendingAutoDrive = true;
            requestRender();
            return;
          }
          // Smoothly descend directly to the current map coordinate on the globe & drive there!
          const geo = vector3ToLatLon(camera.position);
          enterStreetMode(geo.lat, geo.lon, 32, false, true);
          return;
        }

        vehicleAudio.setDriveActive(true);
        const targetDistFromCar = Math.hypot(
          controls.target.x - testCar.state.x,
          controls.target.z - testCar.state.z,
        );
        if (!carPlacedInStreet || (!testCar.group.visible && targetDistFromCar > 40)) {
          testCar.placeAt(controls.target.x, controls.target.z, testCar.state.heading || 0, 0.2);
          carPlacedInStreet = true;
        }
        testCar.group.visible = true;
        if (followCarRef.current) focusChaseCameraOnCar(true);
        pushTelemetry(true);
        requestRender();
      },
      setDriveCameraMode: (mode: DriveCameraMode) => {
        driveCameraModeRef.current = mode;
        if (viewMode === 'street' && driveModeRef.current && followCarRef.current) {
          focusChaseCameraOnCar(true);
        }
        requestRender();
      },
      setVehicle: (id: VehicleId) => {
        if (testCar.getVehicleId() !== id) {
          testCar.setVehicle(id);
        }
        testCar.setVehicleColor(vehicleColorRef.current);
        if (viewMode === 'street' && driveModeRef.current && followCarRef.current) {
          focusChaseCameraOnCar(true);
        }
        requestRender();
      },
      setVehicleColor: (hex?: string) => {
        testCar.setVehicleColor(hex);
        requestRender();
      },
      setDrivingSide: (side: DrivingSide) => {
        mapOverlays.setDrivingSide(side);
        requestRender();
      },
      setQuality: (q: GraphicsQuality) => {
        applyQualityConfig(q);
        requestRender();
      },
      setAudioMuted: (m: boolean) => {
        vehicleAudio.setMuted(m);
      },
      setGamePaused: (p: boolean) => {
        vehicleAudio.setPaused(p);
        if (p) {
          vehicleAudio.suspendNow();
        } else {
          requestRender();
        }
      },
      honkHorn: () => {
        if (viewMode === 'street' && driveModeRef.current) {
          vehicleAudio.playHorn(testCar.getVehicleSpec().hornKind, hornToneRef.current);
        }
      },
      recenterCar: () => {
        if (viewMode === 'street' && driveModeRef.current) {
          focusChaseCameraOnCar(true);
          requestRender();
        }
      },
      craneRelocate: () => {
        if (viewMode !== 'street' || !driveModeRef.current) return;
        // Re-center cleanly at the exact map position upright with speed 0
        testCar.placeAt(testCar.state.x, testCar.state.z, testCar.state.heading, 0.2);
        carSpeedKmh = 0;
        if (followCarRef.current) focusChaseCameraOnCar(true);
        pushTelemetry(true);
        requestRender();
      },
      enterNearbyVehicle: () => {
        if (viewMode !== 'street' || !driveModeRef.current) return;
        const claimed = vehicleDispatch.claimVehicle();
        if (!claimed) return;
        testCar.setVehicle(claimed.vehicleId);
        testCar.setVehicleColor(vehicleColorRef.current);
        testCar.placeAt(claimed.x, claimed.z, claimed.heading, 0.2);
        testCar.group.visible = true;
        carPlacedInStreet = true;
        vehicleAudio.setDriveActive(true);
        onVehicleBoardedRef.current(claimed.vehicleId);
        if (followCarRef.current) focusChaseCameraOnCar(true);
        pushTelemetry(true);
        requestRender();
      },
      requestDispatchVehicle: (id: VehicleId) => {
        if (viewMode !== 'street') return;
        const overlayRoads = mapOverlays.getRoads();
        const overlayOff = mapOverlays.getChunkOffset();
        const trafficColliders = mapOverlays.getTrafficColliders();
        vehicleDispatch.requestDispatch(
          id,
          testCar.state.x,
          testCar.state.z,
          testCar.state.heading,
          overlayRoads,
          null,
          overlayOff.x,
          overlayOff.z,
          [],
          null,
          trafficColliders,
        );
        lastDispatchStatus = 'en-route';
        pushTelemetry(true);
        requestRender();
      },
      wakeLoop: () => {
        requestRender();
      },
      refreshCurrentSpot: () => {
        if (viewMode === 'street') {
          mapSurface.clearTiles();
          const focusX = driveModeRef.current ? testCar.state.x : controls.target.x;
          const focusZ = driveModeRef.current ? testCar.state.z : controls.target.z;
          const geo = localMetersToLatLon(focusX, focusZ, streetAnchorLat, streetAnchorLon);
          mapSurface.update(
            geo.lat,
            geo.lon,
            focusX,
            focusZ,
            camera.position.distanceTo(controls.target),
            testCar.state.heading,
            testCar.state.speedMps,
          );
          mapOverlays.clearAndReload(geo.lat, geo.lon, forceOfflineRef.current, focusX, focusZ);
        }
        pushAppLog('info', 'system', 'Refreshed map tiles view');
        requestRender();
      },
      setPinnedDestination: (wx: number, wz: number) => {
        const roadName = mapOverlays.findNearestRoadName(wx, wz);
        pinnedTarget = { x: wx, z: wz, label: roadName || 'Pinned Destination' };
        mapOverlays.setPinkArrowTarget({ x: wx, z: wz, label: pinnedTarget.label });
        emitMissionIfChanged(
          {
            kind: 'pin',
            targetName: pinnedTarget.label,
            distanceM: Math.round(Math.hypot(testCar.state.x - wx, testCar.state.z - wz)),
            phase: 'pinned',
            completedStops: 0,
            totalStops: 1,
          },
          true,
        );
        requestRender();
      },
      clearPinnedDestination: () => {
        pinnedTarget = null;
        if (!BUS_VEHICLE_IDS.has(activeVehicleIdRef.current) && !TAXI_VEHICLE_IDS.has(activeVehicleIdRef.current)) {
          mapOverlays.setPinkArrowTarget(null);
          emitMissionIfChanged(null, true);
        }
        requestRender();
      },
      startFlyTo: (target: FlyToTarget) => {
        zoomState.active = false;
        if (target.showMarker) {
          activeStreetMarker = {
            title: target.label || 'Selected Location',
            subtitle: target.localLabel,
            lat: target.lat,
            lon: target.lon,
          };
          locationPin.setLatLon(target.lat, target.lon);
        } else {
          // Explicit pin-free zoom (e.g. ME / Locate Me button)
          activeStreetMarker = null;
          locationPin.group.visible = false;
        }

        const targetAltKm = target.altitudeRatio * EARTH_RADIUS_KM;
        if (targetAltKm <= STREET_HANDOFF_KM) {
          const targetMeters = Math.max(120, targetAltKm * 1000);
          if (viewMode === 'street') {
            enterStreetMode(target.lat, target.lon, targetMeters, false, Boolean(target.autoDrive));
            return;
          }
          latLonToVector3(target.lat, target.lon, 1, flyState.targetDir).normalize();
          flyState.targetDist = GLOBE_RADIUS + MIN_ORBITAL_ALTITUDE * 1.15;
          flyState.pendingStreetAltMeters = targetMeters;
          flyState.pendingStreetLat = target.lat;
          flyState.pendingStreetLon = target.lon;
          flyState.pendingStreetTilt = false;
          flyState.pendingAutoDrive = Boolean(target.autoDrive);
          flyState.active = true;
          requestRender();
          return;
        }

        if (viewMode === 'street') {
          exitStreetMode(targetAltKm);
        }
        latLonToVector3(target.lat, target.lon, 1, _targetDir).normalize();
        flyState.targetDir.copy(_targetDir);
        flyState.pendingStreetAltMeters = null;
        flyState.pendingStreetLat = null;
        flyState.pendingStreetLon = null;
        flyState.pendingAutoDrive = false;
        flyState.targetDist =
          GLOBE_RADIUS +
          THREE.MathUtils.clamp(GLOBE_RADIUS * target.altitudeRatio, MIN_ORBITAL_ALTITUDE, MAX_ORBITAL_ALTITUDE);
        flyState.active = true;
        requestRender();
      },
      nudgeZoom: (factor: number) => {
        flyState.active = false;
        flyState.pendingStreetAltMeters = null;
        flyState.pendingStreetLat = null;
        flyState.pendingStreetLon = null;
        flyState.pendingAutoDrive = false;

        if (viewMode === 'street') {
          const baseDist = zoomState.active
            ? zoomState.targetDist
            : camera.position.distanceTo(controls.target);
          const nextDist = baseDist * factor;
          if (nextDist > STREET_EXIT_METERS) {
            exitStreetMode(2.45);
            return;
          }
          zoomState.targetDist = THREE.MathUtils.clamp(nextDist, STREET_MIN_DIST, STREET_MAX_DIST);
          zoomState.active = true;
          requestRender();
          return;
        }

        const baseDist = zoomState.active ? zoomState.targetDist : camera.position.length();
        const curAlt = Math.max(MIN_ORBITAL_ALTITUDE, baseDist - GLOBE_RADIUS);
        const nextAlt = curAlt * factor;
        if ((nextAlt / GLOBE_RADIUS) * EARTH_RADIUS_KM < STREET_HANDOFF_KM) {
          const geo = vector3ToLatLon(camera.position);
          enterStreetMode(geo.lat, geo.lon, 520, false, false);
          return;
        }
        zoomState.targetDist =
          GLOBE_RADIUS + THREE.MathUtils.clamp(nextAlt, MIN_ORBITAL_ALTITUDE, MAX_ORBITAL_ALTITUDE);
        zoomState.active = true;
        requestRender();
      },
      resetView: () => {
        flyState.pendingStreetAltMeters = null;
        flyState.pendingStreetLat = null;
        flyState.pendingStreetLon = null;
        flyState.pendingAutoDrive = false;
        zoomState.active = false;
        activeStreetMarker = null;
        locationPin.group.visible = false;
        carPlacedInStreet = false;
        vehicleDispatch.cancel();
        testCar.placeAt(0, 0, 0, 0.2);
        if (viewMode === 'street') {
          exitStreetMode(10500);
        }
        latLonToVector3(14, 72, 1, flyState.targetDir).normalize();
        flyState.targetDist = GLOBE_RADIUS * 2.65;
        flyState.active = true;
        requestRender();
      },
    };

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);

      window.clearTimeout(orientationTimer);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onOrientationChange);
      window.visualViewport?.removeEventListener('resize', onResize);
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      renderer.domElement.removeEventListener('wheel', onWheel, { capture: true });
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerdown', onPickPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPickPointerUp);
      renderer.domElement.removeEventListener('dblclick', onDoubleClick);
      osrmAbortCtrl?.abort();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      mapSurface.dispose();
      mapOverlays.dispose();
      vehicleAudio.dispose();
      vehicleDispatch.dispose();
      testCar.dispose();
      skyDome.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      highAltGlobeGeo.dispose();
      highAltGlobeMat.dispose();
      highAltGlobeTex.dispose();
      highAltAtmoGeo.dispose();
      highAltAtmoMat.dispose();
      controls.dispose();
      tileManager.dispose();
      oceanFleet.dispose();
      locationPin.dispose();
      starfield.dispose();
      graticule.dispose();
      atmosphere.mesh.geometry.dispose();
      atmosphere.mesh.material.dispose();
      core.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      envTexture.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setLayer(layer);
  }, [layer]);

  useEffect(() => {
    engineRef.current?.setGraticule(showGraticule);
  }, [showGraticule]);

  useEffect(() => {
    engineRef.current?.setAtmosphere(showAtmosphere);
  }, [showAtmosphere]);

  useEffect(() => {
    engineRef.current?.setSolarLighting(solarLighting);
  }, [solarLighting]);

  useEffect(() => {
    engineRef.current?.setEnvironment(environment);
  }, [environment]);

  useEffect(() => {
    engineRef.current?.setAutoSpin(autoSpin);
  }, [autoSpin]);

  useEffect(() => {
    if (flyTo) engineRef.current?.startFlyTo(flyTo);
  }, [flyTo]);

  useEffect(() => {
    engineRef.current?.setDriveMode(driveMode);
  }, [driveMode]);

  useEffect(() => {
    if (autoDriveEnabled) engineRef.current?.wakeLoop();
  }, [autoDriveEnabled]);

  useEffect(() => {
    engineRef.current?.setDriveCameraMode(driveCameraMode);
  }, [driveCameraMode]);

  useEffect(() => {
    engineRef.current?.setVehicle(activeVehicleId);
  }, [activeVehicleId]);

  useEffect(() => {
    engineRef.current?.setVehicleColor(vehicleColor);
  }, [vehicleColor]);

  useEffect(() => {
    engineRef.current?.setDrivingSide(drivingSide);
  }, [drivingSide]);

  useEffect(() => {
    engineRef.current?.setQuality(quality);
  }, [quality]);

  useEffect(() => {
    engineRef.current?.setAudioMuted(audioMuted);
  }, [audioMuted]);

  useEffect(() => {
    engineRef.current?.setGamePaused(gamePaused);
  }, [gamePaused]);

  useEffect(() => {
    if (hornNonce > 0) engineRef.current?.honkHorn();
  }, [hornNonce]);

  useEffect(() => {
    if (driveWakeNonce > 0) engineRef.current?.wakeLoop();
  }, [driveWakeNonce]);

  useEffect(() => {
    if (recenterCarNonce > 0) engineRef.current?.recenterCar();
  }, [recenterCarNonce]);

  useEffect(() => {
    if (craneNonce > 0) engineRef.current?.craneRelocate();
  }, [craneNonce]);

  useEffect(() => {
    void exitVehicleNonce;
  }, [exitVehicleNonce]);

  useEffect(() => {
    if (enterVehicleNonce > 0) engineRef.current?.enterNearbyVehicle();
  }, [enterVehicleNonce]);

  useEffect(() => {
    if (dispatchRequest && dispatchRequest.nonce > 0) {
      engineRef.current?.requestDispatchVehicle(dispatchRequest.vehicleId);
    }
  }, [dispatchRequest]);

  useEffect(() => {
    engineRef.current?.setForceOffline(forceOffline);
  }, [forceOffline]);

  useEffect(() => {
    if (zoomCommand) engineRef.current?.nudgeZoom(zoomCommand.delta);
  }, [zoomCommand]);

  useEffect(() => {
    if (resetNonce > 0) engineRef.current?.resetView();
  }, [resetNonce]);

  useEffect(() => {
    if (cacheClearNonce > 0) engineRef.current?.refreshCurrentSpot();
  }, [cacheClearNonce]);

  useEffect(() => {
    if (refreshSpotNonce > 0) engineRef.current?.refreshCurrentSpot();
  }, [refreshSpotNonce]);

  useEffect(() => {
    if (!pinCommand) return;
    if (pinCommand.action === 'pin') {
      engineRef.current?.setPinnedDestination(pinCommand.wx, pinCommand.wz);
    } else {
      engineRef.current?.clearPinnedDestination();
    }
  }, [pinCommand]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#060913]">
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      {(contextLost || webglError) && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#060913]/95 z-30 p-4">
          <div className="max-w-sm text-center px-6 py-5 rounded-xl border border-white/10 bg-[#0d1424]">
            <p className="text-base font-semibold text-slate-100">
              {webglError ? '3D WebGL Unavailable' : 'WebGL Context Suspended'}
            </p>
            <p className="mt-1.5 text-sm text-slate-400">
              {webglError
                ? `Could not initialize 3D graphics (${webglError}). Enable hardware acceleration or WebGL in your browser settings.`
                : 'Your browser temporarily paused 3D rendering. Move or reload the page to resume the globe.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
