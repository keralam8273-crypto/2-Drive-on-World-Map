import * as THREE from 'three';

type LonLat = [number, number];

// Compact high-accuracy equirectangular continent & major island rings [lon, lat]
// Guarantees the Earth globe and map underlay ALWAYS show real geography (never solid blue/yellow).
const WORLD_POLYGONS: { pts: LonLat[]; biome: 'temperate' | 'desert' | 'tropical' | 'ice' }[] = [
  // North America
  {
    biome: 'temperate',
    pts: [
      [-168, 66], [-162, 70], [-141, 70], [-126, 70], [-110, 68], [-94, 68], [-82, 62],
      [-78, 56], [-65, 60], [-56, 52], [-66, 45], [-70, 42], [-75, 36], [-80, 32],
      [-81, 25], [-83, 29], [-89, 29], [-97, 26], [-96, 19], [-87, 21], [-83, 15],
      [-80, 9], [-78, 8], [-84, 9], [-87, 13], [-92, 15], [-105, 20], [-110, 24],
      [-114, 31], [-117, 32], [-122, 37], [-125, 48], [-131, 55], [-139, 59], [-152, 60],
      [-161, 55], [-166, 60],
    ],
  },
  // Greenland
  {
    biome: 'ice',
    pts: [
      [-44, 60], [-36, 66], [-21, 70], [-18, 76], [-22, 82], [-38, 83], [-56, 81],
      [-68, 77], [-58, 73], [-53, 66], [-48, 61],
    ],
  },
  // South America
  {
    biome: 'tropical',
    pts: [
      [-78, 9], [-75, 11], [-68, 11], [-60, 8], [-50, 2], [-41, -3], [-35, -6], [-38, -14],
      [-41, -22], [-48, -26], [-53, -34], [-60, -38], [-65, -42], [-68, -51], [-73, -55],
      [-75, -46], [-72, -35], [-71, -24], [-71, -18], [-81, -5], [-80, 2],
    ],
  },
  // Europe (continental)
  {
    biome: 'temperate',
    pts: [
      [-9, 37], [-9, 43], [-2, 43], [-4, 48], [2, 51], [8, 54], [9, 57], [12, 54],
      [20, 55], [24, 60], [30, 60], [32, 66], [28, 70], [18, 70], [10, 64], [5, 61],
      [11, 59], [16, 60], [20, 63], [22, 65], [26, 66], [30, 52], [28, 46], [29, 41],
      [23, 38], [20, 40], [18, 45], [13, 45], [16, 38], [11, 43], [6, 43], [2, 41],
      [-5, 36],
    ],
  },
  // UK & Ireland
  {
    biome: 'temperate',
    pts: [[-6, 50], [-5, 55], [-4, 58], [-1, 57], [1, 53], [1, 51], [-3, 50]],
  },
  {
    biome: 'temperate',
    pts: [[-10, 52], [-9, 55], [-6, 55], [-6, 52]],
  },
  // Iceland
  {
    biome: 'ice',
    pts: [[-24, 64], [-18, 66], [-14, 65], [-19, 63]],
  },
  // Africa
  {
    biome: 'desert',
    pts: [
      [-17, 15], [-16, 22], [-10, 31], [-5, 35], [3, 37], [11, 37], [11, 33], [20, 32],
      [32, 31], [34, 27], [38, 21], [43, 12], [51, 11], [48, 4], [41, -2], [40, -11],
      [35, -20], [32, -26], [26, -34], [18, -34], [15, -26], [12, -17], [12, -6], [9, 3],
      [3, 6], [-4, 5], [-11, 6], [-16, 11],
    ],
  },
  // Madagascar
  {
    biome: 'tropical',
    pts: [[44, -25], [47, -14], [50, -13], [49, -18], [46, -25]],
  },
  // Asia + Middle East + India + SE Asia (main landmass)
  {
    biome: 'temperate',
    pts: [
      [28, 41], [36, 42], [42, 42], [49, 46], [42, 50], [30, 52], [28, 60], [34, 68],
      [50, 70], [72, 72], [104, 76], [132, 73], [160, 70], [178, 66], [168, 60], [158, 52],
      [142, 54], [136, 45], [129, 36], [126, 38], [122, 40], [120, 35], [122, 30], [119, 24],
      [113, 22], [108, 20], [109, 13], [105, 9], [101, 13], [100, 6], [103, 1], [100, 3],
      [98, 9], [97, 16], [92, 22], [88, 22], [85, 19], [80, 14], [79, 10], [77.5, 8.1],
      [76.0, 10.5], [74.8, 12.9], [73.4, 16.5], [72.6, 20.5], [69.0, 22.8], [67.0, 24.8],
      [62.0, 25.1], [56.5, 27.1], [50.0, 29.8], [52.0, 24.5], [59.8, 22.5], [53.0, 16.5],
      [44.5, 12.6], [39.2, 21.5], [34.8, 29.5], [35.8, 34.0], [36.0, 36.8], [30.0, 36.5],
      [26.5, 38.5],
    ],
  },
  // Sri Lanka
  {
    biome: 'tropical',
    pts: [[80.0, 9.8], [81.8, 7.6], [80.7, 5.9], [79.8, 7.2]],
  },
  // Japan (Honshu/Hokkaido/Kyushu silhouette)
  {
    biome: 'temperate',
    pts: [[130, 31], [132, 34], [136, 34], [140, 35], [142, 40], [144, 44], [141, 45], [139, 39], [133, 35], [129, 33]],
  },
  // Sumatra / Java / Borneo / Philippines
  {
    biome: 'tropical',
    pts: [[95, 5], [99, 1], [105, -5], [103, -6], [96, 2]],
  },
  {
    biome: 'tropical',
    pts: [[105, -6], [114, -8], [115, -7], [106, -5]],
  },
  {
    biome: 'tropical',
    pts: [[109, 2], [114, 5], [119, 2], [116, -3], [111, -3]],
  },
  {
    biome: 'tropical',
    pts: [[120, 18], [124, 17], [126, 7], [122, 7], [121, 13]],
  },
  // New Guinea
  {
    biome: 'tropical',
    pts: [[131, -2], [138, -2], [146, -6], [150, -10], [142, -9], [134, -4]],
  },
  // Australia
  {
    biome: 'desert',
    pts: [
      [114, -22], [122, -17], [131, -12], [136, -12], [142, -11], [146, -18], [153, -27],
      [150, -37], [141, -38], [133, -32], [124, -34], [115, -34], [113, -26],
    ],
  },
  // Tasmania
  {
    biome: 'temperate',
    pts: [[145, -41], [148, -41], [147, -43.5], [145, -43]],
  },
  // New Zealand
  {
    biome: 'temperate',
    pts: [[173, -35], [178, -38], [174, -41], [172, -39]],
  },
  {
    biome: 'temperate',
    pts: [[172, -41], [174, -44], [169, -46], [167, -45]],
  },
  // Antarctica
  {
    biome: 'ice',
    pts: [
      [-180, -72], [-140, -74], [-100, -72], [-62, -64], [-55, -70], [-20, -71],
      [20, -69], [60, -68], [100, -67], [140, -67], [170, -72], [180, -72],
      [180, -90], [-180, -90],
    ],
  },
];

let cachedEquirectCanvas: HTMLCanvasElement | null = null;
let cachedWorldTexture: THREE.CanvasTexture | null = null;

export function getWorldMapCanvas(): HTMLCanvasElement {
  if (cachedEquirectCanvas) return cachedEquirectCanvas;

  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const toX = (lon: number) => ((lon + 180) / 360) * w;
  const toY = (lat: number) => ((90 - lat) / 180) * h;

  // 1. Rich ocean bathymetry gradient (NEVER flat solid blue!)
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, h);
  oceanGrad.addColorStop(0, '#366080');
  oceanGrad.addColorStop(0.18, '#1b4f78');
  oceanGrad.addColorStop(0.5, '#154b76');
  oceanGrad.addColorStop(0.82, '#1b4f78');
  oceanGrad.addColorStop(1, '#3b6482');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle oceanic ridge / bathymetry mottling texture
  for (let i = 0; i < 65; i++) {
    const cx = ((i * 211) % 1980) + 34;
    const cy = ((i * 137) % 860) + 82;
    const rx = 110 + (i % 5) * 42;
    const ry = 42 + (i % 4) * 20;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(56, 148, 196, 0.16)' : 'rgba(10, 42, 74, 0.16)');
    g.addColorStop(1, 'rgba(21, 75, 118, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, (i % 7) * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }

  // Faint cartographic graticule lines over ocean
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.12)';
  ctx.lineWidth = 1;
  for (let lon = -150; lon <= 150; lon += 30) {
    const x = toX(lon);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = toY(lat);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // 2. Shallow coastal shelf halo around all landmasses
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.38)';
  ctx.lineWidth = 14;
  for (const poly of WORLD_POLYGONS) {
    if (poly.biome === 'ice') continue;
    ctx.beginPath();
    poly.pts.forEach(([lon, lat], i) => {
      if (i === 0) ctx.moveTo(toX(lon), toY(lat));
      else ctx.lineTo(toX(lon), toY(lat));
    });
    ctx.closePath();
    ctx.stroke();
  }

  // 3. Textured biome-shaded continents & crisp coastlines
  for (const poly of WORLD_POLYGONS) {
    ctx.beginPath();
    poly.pts.forEach(([lon, lat], i) => {
      if (i === 0) ctx.moveTo(toX(lon), toY(lat));
      else ctx.lineTo(toX(lon), toY(lat));
    });
    ctx.closePath();

    if (poly.biome === 'ice') {
      ctx.fillStyle = '#dce7ee';
      ctx.strokeStyle = '#94a3b8';
    } else if (poly.biome === 'tropical') {
      const g = ctx.createLinearGradient(0, toY(15), 0, toY(-45));
      g.addColorStop(0, '#4f8f54');
      g.addColorStop(0.5, '#689e52');
      g.addColorStop(1, '#8ea462');
      ctx.fillStyle = g;
      ctx.strokeStyle = '#2d5a3b';
    } else if (poly.biome === 'desert') {
      const g = ctx.createLinearGradient(0, toY(35), 0, toY(-35));
      g.addColorStop(0, '#cbb482');
      g.addColorStop(0.5, '#c7a46b');
      g.addColorStop(1, '#6b9454');
      ctx.fillStyle = g;
      ctx.strokeStyle = '#5e6b4c';
    } else {
      const g = ctx.createLinearGradient(0, toY(72), 0, toY(10));
      g.addColorStop(0, '#8ba089');
      g.addColorStop(0.45, '#6c995c');
      g.addColorStop(0.85, '#86a463');
      g.addColorStop(1, '#558b4e');
      ctx.fillStyle = g;
      ctx.strokeStyle = '#2e5838';
    }

    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Soft extra lush belt over India/Kerala & Amazon/Congo & Europe greens
  const greenPatches: [number, number, number, string][] = [
    [76.5, 11.5, 58, 'rgba(56, 134, 62, 0.52)'], // South India / Western Ghats
    [82, 22, 90, 'rgba(101, 148, 72, 0.42)'], // Central India
    [-62, -6, 160, 'rgba(42, 118, 52, 0.48)'], // Amazon
    [22, 0, 120, 'rgba(46, 122, 54, 0.45)'], // Congo
    [12, 48, 110, 'rgba(72, 128, 66, 0.35)'], // Europe
    [108, 18, 92, 'rgba(54, 128, 62, 0.44)'], // SE Asia
  ];
  for (const [lon, lat, r, col] of greenPatches) {
    const cx = toX(lon);
    const cy = toY(lat);
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(72, 128, 66, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Faint continent names for instant orientation from orbit
  ctx.fillStyle = 'rgba(248, 250, 252, 0.42)';
  ctx.font = '700 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const labels: [string, number, number][] = [
    ['NORTH AMERICA', -102, 46],
    ['SOUTH AMERICA', -60, -14],
    ['EUROPE', 15, 51],
    ['AFRICA', 22, 10],
    ['ASIA', 92, 46],
    ['INDIA', 78.5, 21.5],
    ['AUSTRALIA', 134, -25],
    ['PACIFIC OCEAN', -145, 5],
    ['ATLANTIC OCEAN', -36, 15],
    ['INDIAN OCEAN', 76, -24],
  ];
  for (const [text, lon, lat] of labels) {
    ctx.fillText(text, toX(lon), toY(lat));
  }

  cachedEquirectCanvas = canvas;
  return canvas;
}

export function getEquirectangularWorldTexture(maxAnisotropy = 4): THREE.CanvasTexture {
  if (cachedWorldTexture) return cachedWorldTexture;
  const canvas = getWorldMapCanvas();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  cachedWorldTexture = tex;
  return tex;
}

/**
 * Draws a world-map-backed geographic crop centered on (lat, lon) onto any canvas
 * so street-level ground planes never flash solid blue or yellow before OSM tiles load.
 */
export function drawWorldMapRegionCrop(
  targetCanvas: HTMLCanvasElement,
  centerLat: number,
  centerLon: number,
  spanDeg = 0.65,
): void {
  const src = getWorldMapCanvas();
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  const w = targetCanvas.width;
  const h = targetCanvas.height;

  const uCenter = (centerLon + 180) / 360;
  const vCenter = (90 - centerLat) / 180;
  const uSpan = Math.max(0.012, spanDeg / 360);
  const vSpan = Math.max(0.012, spanDeg / 180);

  const sx = THREE.MathUtils.clamp((uCenter - uSpan * 0.5) * src.width, 0, src.width - 8);
  const sy = THREE.MathUtils.clamp((vCenter - vSpan * 0.5) * src.height, 0, src.height - 8);
  const sw = Math.max(4, Math.min(src.width - sx, uSpan * src.width));
  const sh = Math.max(4, Math.min(src.height - sy, vSpan * src.height));

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);

  // Subtle cartographic road-grid parchment hint so uncached land reads clearly as map terrain
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  const step = Math.max(32, w / 8);
  for (let x = 0; x <= w; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}
