import * as THREE from 'three';
import { ElevationField } from './elevationProvider';
import { BuildingSymbolKind, StreetBorder, StreetProp } from './osmStreetData';

export type DisposableAsset = THREE.BufferGeometry | THREE.Material | THREE.Texture;

/**
 * Draws crisp vector map symbols onto a 2D canvas badge centered at (cx, cy).
 * Used on every building signboard & 360-degree overhead badge so symbols render
 * reliably across all platforms without relying on system emoji fonts.
 */
export function drawMapSymbol(
  ctx: CanvasRenderingContext2D,
  symbol: BuildingSymbolKind | 'place',
  cx: number,
  cy: number,
  r: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);

  const badgeBg: Record<string, string> = {
    mosque: '#059669',
    temple: '#ea580c',
    church: '#0284c7',
    hospital: '#ffffff',
    school: '#2563eb',
    police: '#1d4ed8',
    fire: '#dc2626',
    post: '#b91c1c',
    bank: '#0f766e',
    fuel: '#d97706',
    station: '#4338ca',
    shop: '#0369a1',
    cafe: '#78350f',
    office: '#4f46e5',
    airport: '#0ea5e9',
    yard: '#ca8a04',
    warehouse: '#475569',
    monument: '#a16207',
    windmill: '#0284c7',
    house: '#334155',
    apartments: '#334155',
    place: '#047857',
  };

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = badgeBg[symbol] || '#334155';
  ctx.fill();
  ctx.lineWidth = Math.max(2, r * 0.12);
  ctx.strokeStyle = symbol === 'hospital' ? '#dc2626' : '#f8fafc';
  ctx.stroke();

  const s = r * 0.58;
  ctx.fillStyle = symbol === 'hospital' ? '#dc2626' : '#ffffff';
  ctx.strokeStyle = symbol === 'hospital' ? '#dc2626' : '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (symbol) {
    case 'mosque': {
      // Crescent moon + star
      ctx.beginPath();
      ctx.arc(-s * 0.12, 0, s * 0.72, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(s * 0.18, -s * 0.08, s * 0.58, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(s * 0.48, -s * 0.22, s * 0.18, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'temple': {
      // Stepped gopuram pyramid + kalasam spire
      ctx.beginPath();
      ctx.moveTo(-s * 0.85, s * 0.68);
      ctx.lineTo(s * 0.85, s * 0.68);
      ctx.lineTo(s * 0.55, s * 0.15);
      ctx.lineTo(-s * 0.55, s * 0.15);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-s * 0.45, s * 0.15);
      ctx.lineTo(s * 0.45, s * 0.15);
      ctx.lineTo(0, -s * 0.78);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(0, -s * 0.82, s * 0.14, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'church': {
      const bw = s * 0.26;
      ctx.fillRect(-bw * 0.5, -s * 0.82, bw, s * 1.64);
      ctx.fillRect(-s * 0.58, -s * 0.34, s * 1.16, bw);
      break;
    }
    case 'hospital': {
      const bw = s * 0.36;
      ctx.fillRect(-bw * 0.5, -s * 0.76, bw, s * 1.52);
      ctx.fillRect(-s * 0.76, -bw * 0.5, s * 1.52, bw);
      break;
    }
    case 'school': {
      // Open book / roofed schoolhouse
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.65);
      ctx.lineTo(s * 0.85, -s * 0.18);
      ctx.lineTo(0, s * 0.28);
      ctx.lineTo(-s * 0.85, -s * 0.18);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(-s * 0.45, s * 0.25, s * 0.9, s * 0.38);
      break;
    }
    case 'police': {
      // Shield + star dot
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.82);
      ctx.lineTo(s * 0.72, -s * 0.48);
      ctx.lineTo(s * 0.55, s * 0.35);
      ctx.lineTo(0, s * 0.85);
      ctx.lineTo(-s * 0.55, s * 0.35);
      ctx.lineTo(-s * 0.72, -s * 0.48);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.26, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'fire': {
      // Flame
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.85);
      ctx.quadraticCurveTo(s * 0.75, -s * 0.1, s * 0.45, s * 0.68);
      ctx.quadraticCurveTo(0, s * 0.95, -s * 0.48, s * 0.68);
      ctx.quadraticCurveTo(-s * 0.75, -s * 0.05, 0, -s * 0.85);
      ctx.fill();
      break;
    }
    case 'post': {
      // Envelope
      ctx.lineWidth = Math.max(2, s * 0.16);
      ctx.strokeRect(-s * 0.78, -s * 0.5, s * 1.56, s * 1.0);
      ctx.beginPath();
      ctx.moveTo(-s * 0.76, -s * 0.48);
      ctx.lineTo(0, s * 0.12);
      ctx.lineTo(s * 0.76, -s * 0.48);
      ctx.stroke();
      break;
    }
    case 'fuel': {
      // Fuel pump
      ctx.fillRect(-s * 0.52, -s * 0.68, s * 0.82, s * 1.38);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-s * 0.36, -s * 0.5, s * 0.5, s * 0.38);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, s * 0.16);
      ctx.beginPath();
      ctx.moveTo(s * 0.3, -s * 0.3);
      ctx.lineTo(s * 0.65, -s * 0.1);
      ctx.lineTo(s * 0.65, s * 0.5);
      ctx.stroke();
      break;
    }
    case 'station': {
      // Front of locomotive
      ctx.fillRect(-s * 0.58, -s * 0.68, s * 1.16, s * 1.12);
      ctx.fillStyle = '#1e1b4b';
      ctx.fillRect(-s * 0.42, -s * 0.48, s * 0.84, s * 0.42);
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(-s * 0.32, s * 0.18, s * 0.13, 0, Math.PI * 2);
      ctx.arc(s * 0.32, s * 0.18, s * 0.13, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, s * 0.14);
      ctx.beginPath();
      ctx.moveTo(-s * 0.38, s * 0.46);
      ctx.lineTo(-s * 0.62, s * 0.82);
      ctx.moveTo(s * 0.38, s * 0.46);
      ctx.lineTo(s * 0.62, s * 0.82);
      ctx.stroke();
      break;
    }
    case 'windmill': {
      // Hub + 3 rotor blades
      ctx.lineWidth = Math.max(2, s * 0.18);
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3 - Math.PI * 0.5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * s * 0.85, Math.sin(a) * s * 0.85);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'airport': {
      // Airplane top silhouette
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.86);
      ctx.lineTo(s * 0.16, -s * 0.24);
      ctx.lineTo(s * 0.88, s * 0.16);
      ctx.lineTo(s * 0.88, s * 0.36);
      ctx.lineTo(s * 0.16, s * 0.16);
      ctx.lineTo(s * 0.14, s * 0.62);
      ctx.lineTo(s * 0.4, s * 0.82);
      ctx.lineTo(-s * 0.4, s * 0.82);
      ctx.lineTo(-s * 0.14, s * 0.62);
      ctx.lineTo(-s * 0.16, s * 0.16);
      ctx.lineTo(-s * 0.88, s * 0.36);
      ctx.lineTo(-s * 0.88, s * 0.16);
      ctx.lineTo(-s * 0.16, -s * 0.24);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'bank': {
      // Classical bank pediment + columns
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.78);
      ctx.lineTo(s * 0.82, -s * 0.28);
      ctx.lineTo(-s * 0.82, -s * 0.28);
      ctx.closePath();
      ctx.fill();
      for (const col of [-0.48, 0, 0.48]) {
        ctx.fillRect(s * col - s * 0.1, -s * 0.22, s * 0.2, s * 0.72);
      }
      ctx.fillRect(-s * 0.78, s * 0.54, s * 1.56, s * 0.2);
      break;
    }
    case 'shop':
    case 'cafe': {
      // Storefront / shopping bag
      ctx.fillRect(-s * 0.64, -s * 0.24, s * 1.28, s * 0.92);
      ctx.lineWidth = Math.max(2, s * 0.16);
      ctx.beginPath();
      ctx.arc(0, -s * 0.24, s * 0.38, Math.PI, 0);
      ctx.stroke();
      break;
    }
    case 'apartments':
    case 'office':
    case 'warehouse': {
      ctx.fillRect(-s * 0.56, -s * 0.72, s * 1.12, s * 1.44);
      ctx.fillStyle = '#0f172a';
      for (let ry = -0.5; ry <= 0.35; ry += 0.38) {
        ctx.fillRect(-s * 0.36, s * ry, s * 0.24, s * 0.22);
        ctx.fillRect(s * 0.12, s * ry, s * 0.24, s * 0.22);
      }
      break;
    }
    case 'place': {
      // Map pin
      ctx.beginPath();
      ctx.arc(0, -s * 0.2, s * 0.52, Math.PI, 0);
      ctx.lineTo(0, s * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#047857';
      ctx.beginPath();
      ctx.arc(0, -s * 0.2, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    default: {
      // House icon
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.76);
      ctx.lineTo(s * 0.82, -s * 0.08);
      ctx.lineTo(s * 0.62, -s * 0.08);
      ctx.lineTo(s * 0.62, s * 0.68);
      ctx.lineTo(-s * 0.62, s * 0.68);
      ctx.lineTo(-s * 0.62, -s * 0.08);
      ctx.lineTo(-s * 0.82, -s * 0.08);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-s * 0.18, s * 0.12, s * 0.36, s * 0.56);
      break;
    }
  }

  ctx.restore();
}

export interface WindmillRigHandle {
  group: THREE.Group;
  rotorGroup: THREE.Group;
  disposables: DisposableAsset[];
}

export function createWindmillRig(height = 28): WindmillRigHandle {
  const disposables: DisposableAsset[] = [];
  const group = new THREE.Group();
  group.name = 'MapWindmill';

  const padMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85, metalness: 0.08 });
  const towerMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.38, metalness: 0.24 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.45, metalness: 0.15 });
  disposables.push(padMat, towerMat, accentMat);

  const padGeom = new THREE.CylinderGeometry(2.4, 2.8, 0.75, 12);
  const pad = new THREE.Mesh(padGeom, padMat);
  pad.position.y = 0.35;
  pad.receiveShadow = true;
  group.add(pad);

  const towerGeom = new THREE.CylinderGeometry(0.42, 1.02, height, 12);
  const tower = new THREE.Mesh(towerGeom, towerMat);
  tower.position.y = height * 0.5;
  tower.castShadow = true;
  group.add(tower);

  const nacelleGeom = new THREE.BoxGeometry(1.45, 1.4, 3.2);
  const nacelle = new THREE.Mesh(nacelleGeom, towerMat);
  nacelle.position.set(0, height + 0.35, -0.3);
  nacelle.castShadow = true;
  group.add(nacelle);

  const rotorGroup = new THREE.Group();
  rotorGroup.position.set(0, height + 0.35, 1.45);
  group.add(rotorGroup);

  const spinnerGeom = new THREE.ConeGeometry(0.68, 1.5, 12);
  spinnerGeom.rotateX(Math.PI * 0.5);
  const spinner = new THREE.Mesh(spinnerGeom, towerMat);
  spinner.position.z = 0.55;
  rotorGroup.add(spinner);

  const bladeLen = Math.max(8, height * 0.44);
  const bladeGeom = new THREE.BoxGeometry(0.48, bladeLen, 0.12);
  bladeGeom.translate(0, bladeLen * 0.5 + 0.3, 0);
  const tipGeom = new THREE.BoxGeometry(0.32, bladeLen * 0.18, 0.13);
  tipGeom.translate(0, bladeLen * 0.91 + 0.3, 0);

  for (let i = 0; i < 3; i++) {
    const bladeHolder = new THREE.Group();
    bladeHolder.rotation.z = (i * Math.PI * 2) / 3;
    const blade = new THREE.Mesh(bladeGeom, towerMat);
    blade.rotation.y = 0.22;
    blade.castShadow = true;
    const tip = new THREE.Mesh(tipGeom, accentMat);
    tip.rotation.y = 0.22;
    bladeHolder.add(blade, tip);
    rotorGroup.add(bladeHolder);
  }

  disposables.push(padGeom, towerGeom, nacelleGeom, spinnerGeom, bladeGeom, tipGeom);
  return { group, rotorGroup, disposables };
}

export interface TrainCarEntry {
  mesh: THREE.Group;
  offsetAlongTrack: number;
}

export interface AnimatedTrainHandle {
  cars: TrainCarEntry[];
  disposables: DisposableAsset[];
}

export function createAnimatedTrainGroup(): AnimatedTrainHandle {
  const disposables: DisposableAsset[] = [];
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.38, metalness: 0.28 });
  const locoMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.3 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5, metalness: 0.2 });
  const windowMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.65 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4, metalness: 0.15 });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xfef08a,
    emissiveIntensity: 1.25,
  });
  disposables.push(bodyMat, locoMat, roofMat, windowMat, stripeMat, headlightMat);

  const carBodyGeom = new THREE.BoxGeometry(2.45, 2.55, 11.4);
  const roofGeom = new THREE.BoxGeometry(2.25, 0.35, 11.1);
  const windowStripGeom = new THREE.BoxGeometry(2.5, 0.72, 9.8);
  const stripeGeom = new THREE.BoxGeometry(2.49, 0.28, 11.2);
  const bogieGeom = new THREE.BoxGeometry(1.9, 0.48, 2.4);
  const noseGeom = new THREE.BoxGeometry(2.35, 1.9, 1.3);
  const lampGeom = new THREE.SphereGeometry(0.22, 8, 8);
  disposables.push(carBodyGeom, roofGeom, windowStripGeom, stripeGeom, bogieGeom, noseGeom, lampGeom);

  const cars: TrainCarEntry[] = [];
  const carCount = 3; // 1 locomotive + 2 coaches

  for (let c = 0; c < carCount; c++) {
    const car = new THREE.Group();
    const isLoco = c === 0;
    const body = new THREE.Mesh(carBodyGeom, isLoco ? locoMat : bodyMat);
    body.position.y = 1.75;
    body.castShadow = true;
    car.add(body);

    const roof = new THREE.Mesh(roofGeom, roofMat);
    roof.position.y = 3.16;
    car.add(roof);

    const win = new THREE.Mesh(windowStripGeom, windowMat);
    win.position.y = 2.05;
    car.add(win);

    const stripe = new THREE.Mesh(stripeGeom, stripeMat);
    stripe.position.y = 1.28;
    car.add(stripe);

    for (const bz of [-3.6, 3.6]) {
      const bogie = new THREE.Mesh(bogieGeom, windowMat);
      bogie.position.set(0, 0.32, bz);
      car.add(bogie);
    }

    if (isLoco) {
      const nose = new THREE.Mesh(noseGeom, locoMat);
      nose.position.set(0, 1.45, 5.9);
      car.add(nose);
      const lamp = new THREE.Mesh(lampGeom, headlightMat);
      lamp.position.set(0, 1.65, 6.56);
      car.add(lamp);
    }

    cars.push({ mesh: car, offsetAlongTrack: -c * 12.6 });
  }

  return { cars, disposables };
}

export function buildBordersAndWallsGeometry(
  borders: StreetBorder[],
  elevation: ElevationField,
): {
  wallGeoms: THREE.BufferGeometry[];
  fencePostGeoms: THREE.BufferGeometry[];
  hedgeGeoms: THREE.BufferGeometry[];
  pillarGeoms: THREE.BufferGeometry[];
} {
  const wallGeoms: THREE.BufferGeometry[] = [];
  const fencePostGeoms: THREE.BufferGeometry[] = [];
  const hedgeGeoms: THREE.BufferGeometry[] = [];
  const pillarGeoms: THREE.BufferGeometry[] = [];

  for (const b of borders) {
    if (b.points.length < 2) continue;
    for (let i = 1; i < b.points.length; i++) {
      const [x0, z0] = b.points[i - 1];
      const [x1, z1] = b.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.8) continue;

      const y0 = Math.max(0.05, elevation.sampleHeight(x0, z0));
      const y1 = Math.max(0.05, elevation.sampleHeight(x1, z1));
      const midY = (y0 + y1) * 0.5;
      const yaw = Math.atan2(dx, dz);

      if (b.kind === 'admin-border') {
        // Admin border: spaced stone boundary pillars + low curb segments
        const steps = Math.max(1, Math.floor(segLen / 14));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const px = x0 + dx * t;
          const pz = z0 + dz * t;
          const py = Math.max(0.05, elevation.sampleHeight(px, pz));
          const pillar = new THREE.CylinderGeometry(0.24, 0.34, 1.5, 6);
          pillar.translate(px, py + 0.75, pz);
          pillarGeoms.push(pillar);
        }
        const curb = new THREE.BoxGeometry(0.32, 0.36, segLen);
        curb.rotateY(yaw);
        curb.translate((x0 + x1) * 0.5, midY + 0.18, (z0 + z1) * 0.5);
        wallGeoms.push(curb);
      } else if (b.kind === 'hedge') {
        const hedge = new THREE.BoxGeometry(0.72, Math.max(0.9, b.height), segLen + 0.15);
        hedge.rotateY(yaw);
        hedge.translate((x0 + x1) * 0.5, midY + Math.max(0.9, b.height) * 0.5, (z0 + z1) * 0.5);
        hedgeGeoms.push(hedge);
      } else if (b.kind === 'fence') {
        const rail = new THREE.BoxGeometry(0.14, 0.22, segLen);
        rail.rotateY(yaw);
        rail.translate((x0 + x1) * 0.5, midY + 0.88, (z0 + z1) * 0.5);
        fencePostGeoms.push(rail);
        const railLow = new THREE.BoxGeometry(0.12, 0.18, segLen);
        railLow.rotateY(yaw);
        railLow.translate((x0 + x1) * 0.5, midY + 0.44, (z0 + z1) * 0.5);
        fencePostGeoms.push(railLow);
        const posts = Math.max(1, Math.floor(segLen / 4));
        for (let s = 0; s <= posts; s++) {
          const t = s / posts;
          const px = x0 + dx * t;
          const pz = z0 + dz * t;
          const py = Math.max(0.05, elevation.sampleHeight(px, pz));
          const post = new THREE.BoxGeometry(0.18, b.height, 0.18);
          post.translate(px, py + b.height * 0.5, pz);
          fencePostGeoms.push(post);
        }
      } else {
        // Solid stone / concrete boundary wall
        const wall = new THREE.BoxGeometry(0.38, b.height, segLen + 0.2);
        wall.rotateY(yaw);
        wall.translate((x0 + x1) * 0.5, midY + b.height * 0.5, (z0 + z1) * 0.5);
        wallGeoms.push(wall);
      }
    }
  }

  return { wallGeoms, fencePostGeoms, hedgeGeoms, pillarGeoms };
}

export function buildMapPropsMeshes(
  props: StreetProp[],
  elevation: ElevationField,
  applyReveal: (mat: THREE.Material) => void,
): { meshes: THREE.Mesh[]; disposables: DisposableAsset[] } {
  const meshes: THREE.Mesh[] = [];
  const disposables: DisposableAsset[] = [];
  if (!props || props.length === 0) return { meshes, disposables };

  const steelGeoms: THREE.BufferGeometry[] = [];
  const redAccentGeoms: THREE.BufferGeometry[] = [];
  const whitePaintGeoms: THREE.BufferGeometry[] = [];
  const glassGeoms: THREE.BufferGeometry[] = [];

  for (const p of props.slice(0, 140)) {
    const gy = Math.max(0.05, elevation.sampleHeight(p.x, p.z));
    if (p.kind === 'power-tower') {
      const base = new THREE.CylinderGeometry(0.45, 2.1, 22, 4);
      base.translate(p.x, gy + 11, p.z);
      steelGeoms.push(base);
      const arm1 = new THREE.BoxGeometry(6.8, 0.35, 0.35);
      arm1.translate(p.x, gy + 16.5, p.z);
      steelGeoms.push(arm1);
      const arm2 = new THREE.BoxGeometry(5.2, 0.35, 0.35);
      arm2.translate(p.x, gy + 20.0, p.z);
      steelGeoms.push(arm2);
    } else if (p.kind === 'water-tower') {
      const leg = new THREE.CylinderGeometry(1.1, 1.5, 11, 8);
      leg.translate(p.x, gy + 5.5, p.z);
      whitePaintGeoms.push(leg);
      const tank = new THREE.CylinderGeometry(3.2, 3.0, 4.4, 14);
      tank.translate(p.x, gy + 13.0, p.z);
      whitePaintGeoms.push(tank);
      const cap = new THREE.ConeGeometry(3.3, 1.4, 14);
      cap.translate(p.x, gy + 15.8, p.z);
      glassGeoms.push(cap);
    } else if (p.kind === 'lighthouse') {
      const base = new THREE.CylinderGeometry(1.4, 2.4, 18, 12);
      base.translate(p.x, gy + 9, p.z);
      whitePaintGeoms.push(base);
      const band = new THREE.CylinderGeometry(1.75, 1.95, 4.2, 12);
      band.translate(p.x, gy + 9.5, p.z);
      redAccentGeoms.push(band);
      const lantern = new THREE.CylinderGeometry(1.1, 1.1, 2.2, 10);
      lantern.translate(p.x, gy + 19.0, p.z);
      redAccentGeoms.push(lantern);
    } else if (p.kind === 'bus-stop') {
      const roof = new THREE.BoxGeometry(3.4, 0.16, 1.7);
      roof.translate(p.x, gy + 2.55, p.z);
      glassGeoms.push(roof);
      for (const sx of [-1.45, 1.45]) {
        const post = new THREE.CylinderGeometry(0.07, 0.08, 2.5, 6);
        post.translate(p.x + sx, gy + 1.25, p.z - 0.65);
        steelGeoms.push(post);
      }
      const bench = new THREE.BoxGeometry(2.5, 0.45, 0.55);
      bench.translate(p.x, gy + 0.45, p.z - 0.3);
      redAccentGeoms.push(bench);
    } else if (p.kind === 'fuel-canopy') {
      const canopy = new THREE.BoxGeometry(8.5, 0.55, 6.2);
      canopy.translate(p.x, gy + 4.4, p.z);
      redAccentGeoms.push(canopy);
      for (const sx of [-3.2, 3.2]) {
        const col = new THREE.BoxGeometry(0.45, 4.2, 0.45);
        col.translate(p.x + sx, gy + 2.1, p.z);
        whitePaintGeoms.push(col);
      }
      for (const sx of [-1.4, 1.4]) {
        const pump = new THREE.BoxGeometry(0.7, 1.6, 0.55);
        pump.translate(p.x + sx, gy + 0.85, p.z);
        steelGeoms.push(pump);
      }
    } else if (p.kind === 'telecom-mast') {
      const mast = new THREE.CylinderGeometry(0.18, 0.55, 24, 6);
      mast.translate(p.x, gy + 12, p.z);
      redAccentGeoms.push(mast);
    }
  }

  const pushGroup = (geoms: THREE.BufferGeometry[], color: number, name: string, rough = 0.6, metal = 0.25) => {
    if (geoms.length === 0) return;
    // Simple manual attribute merge is handled inline via Group of meshes or caller; here merge positions cleanly
    let totalVerts = 0;
    let totalIndices = 0;
    for (const g of geoms) {
      totalVerts += g.getAttribute('position').count;
      totalIndices += g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count;
    }
    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = new Float32Array(totalVerts * 2);
    const idxArr = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
    let vo = 0;
    let io = 0;
    for (const g of geoms) {
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const u = g.getAttribute('uv');
      const idx = g.getIndex();
      posArr.set(p.array as Float32Array, vo * 3);
      normArr.set(n.array as Float32Array, vo * 3);
      if (u) uvArr.set(u.array as Float32Array, vo * 2);
      if (idx) {
        for (let k = 0; k < idx.count; k++) idxArr[io + k] = idx.getX(k) + vo;
        io += idx.count;
      } else {
        for (let k = 0; k < p.count; k++) idxArr[io + k] = vo + k;
        io += p.count;
      }
      vo += p.count;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
    merged.setIndex(new THREE.BufferAttribute(idxArr, 1));
    const mat = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    applyReveal(mat);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    meshes.push(mesh);
    disposables.push(merged, mat);
  };

  pushGroup(steelGeoms, 0x64748b, 'MapPropsSteel', 0.45, 0.72);
  pushGroup(redAccentGeoms, 0xdc2626, 'MapPropsAccent', 0.48, 0.2);
  pushGroup(whitePaintGeoms, 0xf1f5f9, 'MapPropsConcrete', 0.75, 0.08);
  pushGroup(glassGeoms, 0x0284c7, 'MapPropsCanopy', 0.35, 0.35);

  return { meshes, disposables };
}
