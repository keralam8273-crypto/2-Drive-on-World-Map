import * as THREE from 'three';
import { GLOBE_RADIUS, latLonToVector3 } from './projection';
import { getEquirectangularWorldTexture } from './worldMapTexture';

export interface GlobeCoreHandle {
  group: THREE.Group;
  coreMaterial: THREE.MeshStandardMaterial;
}

export function createGlobeCore(_initialPolarColor: string): GlobeCoreHandle {
  const group = new THREE.Group();
  group.name = 'GlobeCore';

  // Always-visible equirectangular world map base texture so the globe NEVER flashes blank blue or yellow!
  // OSM tiles load and layer smoothly on top of this world map.
  const worldMapTex = getEquirectangularWorldTexture(4);
  const coreGeom = new THREE.SphereGeometry(GLOBE_RADIUS * 0.999, 72, 54);
  const coreMaterial = new THREE.MeshStandardMaterial({
    map: worldMapTex,
    color: new THREE.Color(0xffffff),
    roughness: 0.92,
    metalness: 0.04,
  });

  const coreMesh = new THREE.Mesh(coreGeom, coreMaterial);
  coreMesh.name = 'GlobeInnerSphere';
  // Align SphereGeometry UV lon=0° directly to latLonToVector3 lon=0° (+Z axis)
  coreMesh.rotation.y = -Math.PI / 2;
  coreMesh.renderOrder = 0;
  group.add(coreMesh);

  return { group, coreMaterial };
}

export interface AtmosphereHandle {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  setColor: (hex: string) => void;
}

export function createAtmosphereMesh(initialColor: string): AtmosphereHandle {
  const geometry = new THREE.SphereGeometry(GLOBE_RADIUS * 1.045, 64, 48);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      glowColor: { value: new THREE.Color(initialColor) },
      intensity: { value: 0.72 },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vNormalView = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 glowColor;
      uniform float intensity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 viewDir = normalize(vViewPos);
        float facing = max(0.0, dot(-vNormalView, viewDir));
        float outerFade = smoothstep(0.0, 0.34, facing);
        float alpha = pow(outerFade, 1.8) * intensity;
        gl_FragColor = vec4(glowColor, alpha);
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'AtmosphereRim';
  mesh.renderOrder = 30;

  return {
    mesh,
    setColor: (hex: string) => {
      material.uniforms.glowColor.value.set(hex);
    },
  };
}

export interface GraticuleHandle {
  group: THREE.Group;
  updateOpacity: (altitudeRatio: number) => void;
  dispose: () => void;
}

export function createGraticuleGroup(): GraticuleHandle {
  const group = new THREE.Group();
  group.name = 'CartographicGraticule';
  const r = GLOBE_RADIUS * 1.0008;

  const gridMaterial = new THREE.LineBasicMaterial({
    color: 0x94a3b8,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });

  const majorMaterial = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });

  for (let lat = -75; lat <= 75; lat += 15) {
    const pts: THREE.Vector3[] = [];
    for (let lon = -180; lon <= 180; lon += 4) {
      pts.push(latLonToVector3(lat, lon, r));
    }
    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geom, lat === 0 ? majorMaterial : gridMaterial);
    line.renderOrder = 22;
    group.add(line);
  }

  for (let lon = -180; lon < 180; lon += 15) {
    const pts: THREE.Vector3[] = [];
    for (let lat = -85; lat <= 85; lat += 3) {
      pts.push(latLonToVector3(lat, lon, r));
    }
    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geom, lon === 0 ? majorMaterial : gridMaterial);
    line.renderOrder = 22;
    group.add(line);
  }

  return {
    group,
    updateOpacity: (altitudeRatio: number) => {
      const fade = THREE.MathUtils.smoothstep(altitudeRatio, 0.0025, 0.025);
      gridMaterial.opacity = 0.2 * fade;
      majorMaterial.opacity = 0.42 * fade;
    },
    dispose: () => {
      group.traverse((obj) => {
        if (obj instanceof THREE.Line) obj.geometry.dispose();
      });
      gridMaterial.dispose();
      majorMaterial.dispose();
    },
  };
}

export interface OrbitalOceanFleetHandle {
  group: THREE.Group;
  update: (dt: number, cameraDistance: number) => void;
  dispose: () => void;
}

interface OceanVesselRoute {
  latA: number;
  lonA: number;
  latB: number;
  lonB: number;
  progress: number;
  speed: number; // progress units per second
  kind: 'ship' | 'boat';
  pivot: THREE.Group;
  vesselRoot: THREE.Group;
  wakeMesh: THREE.Mesh;
}

// Verified open-water sea & ocean shipping/fishing routes around the globe
const OCEAN_ROUTES: { latA: number; lonA: number; latB: number; lonB: number; kind: 'ship' | 'boat'; speed: number }[] = [
  // Arabian Sea off Kadappuram & Kerala coast (strictly west of 76.0E shoreline)
  { latA: 10.65, lonA: 75.55, latB: 9.85, lonB: 75.82, kind: 'boat', speed: 0.022 },
  { latA: 10.32, lonA: 75.72, latB: 10.85, lonB: 75.42, kind: 'boat', speed: 0.019 },
  { latA: 11.4, lonA: 74.2, latB: 8.6, lonB: 76.1, kind: 'ship', speed: 0.011 },
  { latA: 9.2, lonA: 73.5, latB: 13.8, lonB: 71.5, kind: 'ship', speed: 0.008 },
  // Indian Ocean & Bay of Bengal
  { latA: 4.5, lonA: 78.2, latB: 6.2, lonB: 84.5, kind: 'ship', speed: 0.008 },
  { latA: 13.0, lonA: 83.0, latB: 17.5, lonB: 86.2, kind: 'ship', speed: 0.009 },
  { latA: 11.8, lonA: 64.0, latB: 13.6, lonB: 53.5, kind: 'ship', speed: 0.007 },
  // Red Sea & Mediterranean
  { latA: 19.5, lonA: 39.0, latB: 25.0, lonB: 36.0, kind: 'ship', speed: 0.01 },
  { latA: 35.2, lonA: 17.5, latB: 36.8, lonB: 7.2, kind: 'ship', speed: 0.008 },
  // North & English Channel
  { latA: 50.2, lonA: -2.2, latB: 50.9, lonB: 1.2, kind: 'boat', speed: 0.016 },
  { latA: 54.5, lonA: 3.0, latB: 57.2, lonB: 5.5, kind: 'ship', speed: 0.011 },
  // North & South Atlantic
  { latA: 42.0, lonA: -46.0, latB: 45.5, lonB: -26.0, kind: 'ship', speed: 0.006 },
  { latA: 39.2, lonA: -69.5, latB: 36.8, lonB: -72.0, kind: 'boat', speed: 0.014 },
  { latA: -24.2, lonA: -41.5, latB: -26.5, lonB: -37.0, kind: 'ship', speed: 0.01 },
  { latA: -36.5, lonA: 19.5, latB: -34.0, lonB: 28.0, kind: 'ship', speed: 0.009 },
  // East Asia / Pacific / Tasman Sea
  { latA: 34.4, lonA: 140.8, latB: 31.8, lonB: 137.2, kind: 'ship', speed: 0.01 },
  { latA: 35.1, lonA: 139.9, latB: 34.8, lonB: 140.4, kind: 'boat', speed: 0.02 },
  { latA: 16.5, lonA: 115.0, latB: 8.5, lonB: 110.2, kind: 'ship', speed: 0.008 },
  { latA: -34.1, lonA: 152.2, latB: -36.2, lonB: 154.8, kind: 'ship', speed: 0.011 },
  { latA: 26.0, lonA: -145.0, latB: 29.0, lonB: -132.0, kind: 'ship', speed: 0.006 },
];

export function createOrbitalOceanFleet(): OrbitalOceanFleetHandle {
  const group = new THREE.Group();
  group.name = 'OrbitalOceanFleet';

  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  const track = <T extends THREE.BufferGeometry | THREE.Material>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const shipHullMat = track(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55, metalness: 0.25 }));
  const shipDeckMat = track(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.42, metalness: 0.1 }));
  const funnelMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.2 }));
  const boatHullMat = track(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5, metalness: 0.15 }));
  const wakeMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );

  // Shared geometries oriented facing +Z locally (aligned to travel tangent)
  const shipHullGeom = track(new THREE.BoxGeometry(5.5, 2.8, 22));
  const shipBowGeom = track(new THREE.ConeGeometry(2.9, 6.2, 4).rotateY(Math.PI / 4).rotateX(Math.PI / 2));
  const shipBridgeGeom = track(new THREE.BoxGeometry(4.4, 3.6, 7.0));
  const shipFunnelGeom = track(new THREE.CylinderGeometry(0.85, 1.0, 2.6, 8));
  const boatHullGeom = track(new THREE.BoxGeometry(3.4, 1.8, 11.5));
  const boatCabinGeom = track(new THREE.BoxGeometry(2.6, 2.0, 4.2));
  const wakeGeom = track(new THREE.PlaneGeometry(5.2, 22).rotateX(-Math.PI / 2));

  const routes: OceanVesselRoute[] = OCEAN_ROUTES.map((cfg, i) => {
    const pivot = new THREE.Group();
    const vesselRoot = new THREE.Group();
    pivot.add(vesselRoot);

    const wakeMesh = new THREE.Mesh(wakeGeom, wakeMat);
    wakeMesh.position.set(0, 0.2, cfg.kind === 'ship' ? -17 : -11);
    wakeMesh.renderOrder = 23;
    vesselRoot.add(wakeMesh);

    if (cfg.kind === 'ship') {
      const hull = new THREE.Mesh(shipHullGeom, shipHullMat);
      hull.position.y = 1.4;
      hull.renderOrder = 24;
      vesselRoot.add(hull);

      const bow = new THREE.Mesh(shipBowGeom, shipHullMat);
      bow.position.set(0, 1.4, 14);
      bow.renderOrder = 24;
      vesselRoot.add(bow);

      const bridge = new THREE.Mesh(shipBridgeGeom, shipDeckMat);
      bridge.position.set(0, 4.2, -4.5);
      bridge.renderOrder = 24;
      vesselRoot.add(bridge);

      const funnel = new THREE.Mesh(shipFunnelGeom, funnelMat);
      funnel.position.set(0, 7.0, -5.8);
      funnel.renderOrder = 24;
      vesselRoot.add(funnel);
    } else {
      const hull = new THREE.Mesh(boatHullGeom, boatHullMat);
      hull.position.y = 0.9;
      hull.renderOrder = 24;
      vesselRoot.add(hull);

      const cabin = new THREE.Mesh(boatCabinGeom, shipDeckMat);
      cabin.position.set(0, 2.6, -1.0);
      cabin.renderOrder = 24;
      vesselRoot.add(cabin);
    }

    group.add(pivot);
    return {
      ...cfg,
      progress: (i * 0.31) % 1,
      pivot,
      vesselRoot,
      wakeMesh,
    };
  });

  const posA = new THREE.Vector3();
  const posB = new THREE.Vector3();
  const posCur = new THREE.Vector3();
  const posNext = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const basisMat = new THREE.Matrix4();

  return {
    group,
    update: (dt, cameraDistance) => {
      const altitude = Math.max(0.004, cameraDistance - GLOBE_RADIUS);
      // Small realistic vessels when zoomed in near coastlines; progressively more visible as you zoom out across the globe
      const altNorm = THREE.MathUtils.clamp(altitude / 900, 0.0001, 2.2);
      const baseScale = THREE.MathUtils.clamp(Math.pow(altNorm, 1.24) * 0.32, 0.000045, 0.68);

      for (let i = 0; i < routes.length; i++) {
        const r = routes[i];
        r.progress = (r.progress + r.speed * dt) % 1;
        // Smooth ping-pong or cyclic glide along the route
        const t = r.progress < 0.5 ? r.progress * 2 : (1 - r.progress) * 2;
        const tNext = Math.min(1, Math.max(0, t + (r.progress < 0.5 ? 0.015 : -0.015)));

        latLonToVector3(r.latA, r.lonA, GLOBE_RADIUS + 0.001, posA);
        latLonToVector3(r.latB, r.lonB, GLOBE_RADIUS + 0.001, posB);

        posCur.copy(posA).lerp(posB, t).normalize().multiplyScalar(GLOBE_RADIUS + 0.0012);
        posNext.copy(posA).lerp(posB, tNext).normalize().multiplyScalar(GLOBE_RADIUS + 0.0012);

        normal.copy(posCur).normalize();
        forward.subVectors(posNext, posCur);
        if (forward.lengthSq() < 1e-10) forward.set(0, 0, 1);
        // Project tangent onto surface orthogonal to normal
        forward.addScaledVector(normal, -forward.dot(normal)).normalize();
        right.crossVectors(normal, forward).normalize();
        forward.crossVectors(right, normal).normalize();

        basisMat.makeBasis(right, normal, forward);
        r.pivot.position.copy(posCur);
        r.pivot.quaternion.setFromRotationMatrix(basisMat);

        const kindBoost = r.kind === 'ship' ? 0.9 : 0.64;
        r.vesselRoot.scale.setScalar(baseScale * kindBoost);
      }
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export interface LocationMarkerHandle {
  group: THREE.Group;
  setLatLon: (lat: number, lon: number) => void;
  updateScale: (cameraDistance: number) => void;
  dispose: () => void;
}

/**
 * Multi-part procedural 3D location pin (4 sub-components with varied PBR finishes)
 * anchored flush to the globe surface normal at the chosen coordinate.
 */
export function createLocationMarker(): LocationMarkerHandle {
  const group = new THREE.Group();
  group.name = 'LocationMarkerPin';
  group.visible = false;

  const pinPivot = new THREE.Group();
  group.add(pinPivot);

  const ringGeom = new THREE.TorusGeometry(22, 2.8, 12, 32);
  ringGeom.rotateX(Math.PI / 2);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    metalness: 0.85,
    roughness: 0.2,
  });
  const ringMesh = new THREE.Mesh(ringGeom, ringMat);
  ringMesh.position.y = 1.6;
  ringMesh.renderOrder = 25;
  pinPivot.add(ringMesh);

  const baseGeom = new THREE.CylinderGeometry(13, 15, 4, 24);
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.25,
    roughness: 0.65,
  });
  const baseMesh = new THREE.Mesh(baseGeom, baseMat);
  baseMesh.position.y = 2;
  baseMesh.renderOrder = 25;
  pinPivot.add(baseMesh);

  const stemGeom = new THREE.CylinderGeometry(2.8, 4.8, 44, 16);
  const stemMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    metalness: 0.9,
    roughness: 0.18,
  });
  const stemMesh = new THREE.Mesh(stemGeom, stemMat);
  stemMesh.position.y = 24;
  stemMesh.renderOrder = 25;
  pinPivot.add(stemMesh);

  const headGeom = new THREE.SphereGeometry(13.5, 24, 24);
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    emissive: 0xea580c,
    emissiveIntensity: 0.85,
    roughness: 0.22,
    metalness: 0.15,
  });
  const headMesh = new THREE.Mesh(headGeom, headMat);
  headMesh.position.y = 52;
  headMesh.renderOrder = 25;
  pinPivot.add(headMesh);

  const upVec = new THREE.Vector3(0, 1, 0);
  const normalVec = new THREE.Vector3();

  return {
    group,
    setLatLon: (lat: number, lon: number) => {
      latLonToVector3(lat, lon, GLOBE_RADIUS + 0.0005, group.position);
      normalVec.copy(group.position).normalize();
      group.quaternion.setFromUnitVectors(upVec, normalVec);
      group.visible = true;
    },
    updateScale: (cameraDistance: number) => {
      const altitude = Math.max(0.008, cameraDistance - GLOBE_RADIUS);
      const scale = THREE.MathUtils.clamp(altitude * 0.0008, 0.00004, 1.35);
      pinPivot.scale.setScalar(scale);
    },
    dispose: () => {
      [ringGeom, baseGeom, stemGeom, headGeom].forEach((g) => g.dispose());
      [ringMat, baseMat, stemMat, headMat].forEach((m) => m.dispose());
    },
  };
}

export function createStarfield(): {
  points: THREE.Points;
  dispose: () => void;
} {
  const starCount = 1500;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);

  const palette = [
    new THREE.Color(0xe2e8f0),
    new THREE.Color(0xbae6fd),
    new THREE.Color(0xfef3c7),
    new THREE.Color(0xcbd5e1),
  ];

  for (let i = 0; i < starCount; i++) {
    const u = Math.random();
    const v = Math.random();
    const theta = 2 * Math.PI * u;
    const phi = Math.acos(2 * v - 1);
    const r = 4800 + Math.random() * 2700;

    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const tint = palette[i % palette.length];
    const brightness = 0.45 + Math.random() * 0.55;
    colors[i * 3] = tint.r * brightness;
    colors[i * 3 + 1] = tint.g * brightness;
    colors[i * 3 + 2] = tint.b * brightness;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.7)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);

  const sprite = new THREE.CanvasTexture(canvas);
  sprite.colorSpace = THREE.SRGBColorSpace;

  const material = new THREE.PointsMaterial({
    size: 42,
    map: sprite,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'Starfield';

  return {
    points,
    dispose: () => {
      geometry.dispose();
      material.dispose();
      sprite.dispose();
    },
  };
}
