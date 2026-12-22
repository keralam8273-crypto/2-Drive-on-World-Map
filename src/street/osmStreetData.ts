import { ElevationField, latLonToLocalMeters, localMetersToLatLon } from './elevationProvider';
import {
  readCachedOsmJson,
  readCachedRawOsm,
  registerCacheResetListener,
  writeCachedOsmJson,
  writeCachedRawOsm,
} from './offlineCache';
import { RegionProfile, ResidentialRoofStyle } from './regionProfile';

export type LandSurfaceKind =
  | 'beach'
  | 'water'
  | 'park'
  | 'grass'
  | 'farmland'
  | 'forest'
  | 'rock'
  | 'urban';

export type RoadTier = 'highway' | 'secondary' | 'local' | 'footpath';

export type BuildingKind =
  | 'house'
  | 'apartments'
  | 'commercial'
  | 'office'
  | 'airport'
  | 'yard'
  | 'mosque'
  | 'temple'
  | 'church'
  | 'school'
  | 'hospital'
  | 'warehouse'
  | 'monument';

export type RoofStyle =
  | 'sloped-terracotta'
  | 'flat'
  | 'steep-slate'
  | 'pitched-slate'
  | 'industrial';

export interface StreetPolygon {
  points: [number, number][];
  kind: LandSurfaceKind;
}

export interface StreetWaterway {
  points: [number, number][];
  width: number;
}

export interface StreetAeroway {
  kind: 'runway' | 'taxiway' | 'apron';
  points: [number, number][];
  width: number;
  isClosed: boolean;
}

export interface StreetRoad {
  points: [number, number][];
  tier: RoadTier;
  width: number;
  isBridge: boolean;
  name?: string;
  ref?: string;
}

export type BuildingSubKind =
  | 'gov-office'
  | 'gov-school'
  | 'police'
  | 'ration'
  | 'post-office'
  | 'fire-station'
  | 'bank'
  | 'court'
  | 'medical-gov';

export type BuildingSymbolKind =
  | 'mosque'
  | 'temple'
  | 'church'
  | 'hospital'
  | 'school'
  | 'police'
  | 'fire'
  | 'post'
  | 'bank'
  | 'fuel'
  | 'station'
  | 'shop'
  | 'cafe'
  | 'office'
  | 'airport'
  | 'yard'
  | 'warehouse'
  | 'monument'
  | 'windmill'
  | 'house'
  | 'apartments';

export interface StreetRailway {
  points: [number, number][];
  kind: 'rail' | 'light_rail' | 'tram' | 'subway' | 'narrow_gauge';
  name?: string;
  isBridge: boolean;
}

export interface StreetWindmill {
  x: number;
  z: number;
  name?: string;
  height: number;
}

export interface StreetBorder {
  points: [number, number][];
  kind: 'wall' | 'fence' | 'hedge' | 'admin-border';
  height: number;
  name?: string;
}

export type StreetPropKind =
  | 'power-tower'
  | 'water-tower'
  | 'lighthouse'
  | 'bus-stop'
  | 'fuel-canopy'
  | 'telecom-mast';

export interface StreetProp {
  x: number;
  z: number;
  kind: StreetPropKind;
  name?: string;
}

export interface StreetBuilding {
  points: [number, number][];
  height: number;
  levels: number;
  kind: BuildingKind;
  subKind?: BuildingSubKind;
  symbolKind?: BuildingSymbolKind;
  osmTypeLabel?: string;
  roofStyle: RoofStyle;
  colorIndex: number;
  name?: string;
  isCivicCompound?: boolean;
  nearRoadEdge?: boolean;
}

export interface StreetPlaceSign {
  name: string;
  localName?: string;
  x: number;
  z: number;
  isPanchayat: boolean;
  placeKind?: string;
}

export interface DriveAheadHint {
  localX: number;
  localZ: number;
  heading: number;
  active: boolean;
}

export interface StreetWorldData {
  centerLat: number;
  centerLon: number;
  radiusMeters: number;
  polygons: StreetPolygon[];
  waterways: StreetWaterway[];
  aeroways: StreetAeroway[];
  railways: StreetRailway[];
  windmills: StreetWindmill[];
  borders?: StreetBorder[];
  props?: StreetProp[];
  roads: StreetRoad[];
  buildings: StreetBuilding[];
  places: StreetPlaceSign[];
  treePoints: [number, number][];
  source: 'overpass' | 'map-direct' | 'procedural';
  sourceMirror?: string;
}

interface OverpassMember {
  type: 'node' | 'way' | 'relation';
  ref: number;
  role?: string;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: OverpassMember[];
  tags?: Record<string, string>;
}

const OVERPASS_MIRRORS: { name: string; url: string }[] = [
  { name: 'overpass-api.de', url: 'https://overpass-api.de/api/interpreter' },
  { name: 'overpass.kumi.systems', url: 'https://overpass.kumi.systems/api/interpreter' },
  { name: 'lz4.overpass-api.de', url: 'https://lz4.overpass-api.de/api/interpreter' },
  { name: 'z.overpass-api.de', url: 'https://z.overpass-api.de/api/interpreter' },
  { name: 'maps.mail.ru', url: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter' },
  { name: 'overpass.private.coffee', url: 'https://overpass.private.coffee/api/interpreter' },
];

// Cache ONLY genuine live OSM responses (never cache procedural fallback under online key)
const liveOsmCache = new Map<string, StreetWorldData>();
const reversePlaceCache = new Map<string, StreetPlaceSign | null>();
const revalidatedOsmSessionKeys = new Set<string>();
const inflightRawOsmKeys = new Set<string>();

registerCacheResetListener(() => {
  liveOsmCache.clear();
  reversePlaceCache.clear();
  revalidatedOsmSessionKeys.clear();
  inflightRawOsmKeys.clear();
});

function cacheKey(lat: number, lon: number): string {
  return `${Math.round(lat * 360)}:${Math.round(lon * 360)}`;
}

export function getCachedLiveOsmSync(centerLat: number, centerLon: number): StreetWorldData | null {
  return liveOsmCache.get(cacheKey(centerLat, centerLon)) ?? null;
}

function pickDisplayName(tags?: Record<string, string>, preferLocal = false): string | undefined {
  if (!tags) return undefined;
  const candidates = preferLocal
    ? [tags['name:ml'], tags.name, tags['name:en'], tags.official_name, tags.short_name, tags.brand]
    : [tags.name, tags['name:en'], tags['name:ml'], tags.official_name, tags.short_name, tags.brand];
  for (const c of candidates) {
    const trimmed = c?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function classifyBuildingKind(tags: Record<string, string>): BuildingKind {
  const b = (tags.building || '').toLowerCase();
  const amenity = (tags.amenity || '').toLowerCase();
  const religion = (tags.religion || '').toLowerCase();
  const historic = (tags.historic || '').toLowerCase();
  const tourism = (tags.tourism || '').toLowerCase();
  const nameBlob = [
    tags.name,
    tags['name:en'],
    tags['name:ml'],
    tags.alt_name,
    tags.short_name,
    tags.official_name,
    tags.brand,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  // Explicit church tags or keywords first (to avoid misclassifying "St. Mary's Palli" as mosque)
  const hasChurchWord =
    /\b(church|chapel|cathedral|basilica|parish|st\.|saint|marthoma|jacobite|orthodox|catholic|csi)\b/i.test(
      nameBlob,
    ) || /ചർച്ച്|മാർത്തോമ്മാ|സെന്റ്/.test(nameBlob);

  if (
    b === 'church' ||
    b === 'cathedral' ||
    b === 'chapel' ||
    (amenity === 'place_of_worship' && religion === 'christian') ||
    hasChurchWord
  ) {
    return 'church';
  }

  // Mosque tags & local keywords (Masjid, Mosque, Juma, Palli, Madrassa masjid, Malayalam)
  const hasMosqueWord =
    /\b(mosque|masjid|musjid|juma|jumma|jamaat|dargah|makkam|islamic\s+cent(er|re)|palli)\b/i.test(nameBlob) ||
    /പള്ളി|മസ്ജിദ്|ജുമാ/.test(nameBlob);

  if (
    b === 'mosque' ||
    (amenity === 'place_of_worship' && religion === 'muslim') ||
    hasMosqueWord
  ) {
    return 'mosque';
  }

  // Hindu / Buddhist / regional temple tags & keywords
  const hasTempleWord =
    /\b(temple|ambalam|kshetram|kshethram|kavu|devalayam|bhagavathi|ayyappa|shiva|vishnu|krishna|ganapathi|murugan|devi|subramanya|kovil|mandir|shrine)\b/i.test(
      nameBlob,
    ) || /ക്ഷേത്രം|അമ്പലം|കാവ്|ദേവാലയം/.test(nameBlob);

  if (
    b === 'temple' ||
    b === 'shrine' ||
    (amenity === 'place_of_worship' && (religion === 'hindu' || religion === 'buddhist')) ||
    hasTempleWord
  ) {
    return 'temple';
  }

  if (amenity === 'place_of_worship' || b === 'place_of_worship') {
    return 'temple';
  }

  // Schools, madrasas, colleges, anganwadis
  const hasSchoolWord =
    /\b(school|vidyalaya|vidyalayam|madrasa|madrassa|college|academy|university|kindergarten|anganwadi|alp\s*s|aups|glps|gups|ghss|hss)\b/i.test(
      nameBlob,
    ) || /സ്കൂൾ|വിദ്യാലയം|മദ്രസ|അംഗൻവാടി|കോളേജ്/.test(nameBlob);

  if (
    b === 'school' ||
    b === 'university' ||
    b === 'college' ||
    b === 'kindergarten' ||
    amenity === 'school' ||
    amenity === 'college' ||
    amenity === 'university' ||
    amenity === 'kindergarten' ||
    hasSchoolWord
  ) {
    return 'school';
  }

  // Hospitals & clinics
  const hasHospitalWord =
    /\b(hospital|clinic|medical|dispensary|health\s*cent(er|re)|pharma|pharmacy|ayurveda|dental)\b/i.test(nameBlob) ||
    /ആശുപത്രി|ക്ലിനിക്ക്|മെഡിക്കൽ/.test(nameBlob);

  if (
    b === 'hospital' ||
    b === 'clinic' ||
    amenity === 'hospital' ||
    amenity === 'clinic' ||
    amenity === 'doctors' ||
    amenity === 'pharmacy' ||
    hasHospitalWord
  ) {
    return 'hospital';
  }

  // Airports & Terminals
  const aeroway = (tags.aeroway || '').toLowerCase();
  if (
    aeroway === 'terminal' ||
    aeroway === 'hangar' ||
    aeroway === 'tower' ||
    aeroway === 'control_tower' ||
    b === 'airport' ||
    /\b(airport|aerodrome|airfield|terminal)\b/i.test(nameBlob)
  ) {
    return 'airport';
  }

  // City yards, bus depots, municipal/transport yards
  if (
    amenity === 'bus_station' ||
    b === 'depot' ||
    b === 'transportation' ||
    tags.landuse === 'depot' ||
    /\b(depot|yard|ksrtc|municipal\s*yard|corporation\s*yard|city\s*yard|transport\s*yard|service\s*yard|container\s*yard|bus\s*stand)\b/i.test(
      nameBlob,
    ) ||
    /ഡിപ്പോ|യാർഡ്|ബസ്\s*സ്റ്റാൻഡ്/.test(nameBlob)
  ) {
    return 'yard';
  }

  if (
    b === 'warehouse' ||
    b === 'industrial' ||
    b === 'hangar' ||
    b === 'shed' ||
    /\b(warehouse|godown|factory|mill)\b/i.test(nameBlob)
  ) {
    return 'warehouse';
  }

  if (
    historic === 'monument' ||
    historic === 'memorial' ||
    historic === 'castle' ||
    tourism === 'attraction' ||
    tourism === 'museum' ||
    /\b(monument|memorial|lighthouse|fort|palace|museum)\b/i.test(nameBlob)
  ) {
    return 'monument';
  }

  const levels = parseFloat(tags['building:levels'] || '0');
  if (b === 'apartments' || b === 'dormitory' || levels >= 4) return 'apartments';

  // Offices, civic / panchayat / government buildings / emergency stations
  const hasOfficeWord =
    /\b(panchayat|municipality|corporation|townhall|secretariat|collectorate|taluk|village\s*office|post\s*office|police|fire\s*station|fire\s*&\s*rescue|court|office|akshaya|krishi\s*bhavan|kseb|treasury|registrar)\b/i.test(
      nameBlob,
    ) || /പഞ്ചായത്ത്|മുനിസിപ്പാലിറ്റി|കോർപ്പറേഷൻ|ഓഫീസ്|ഭവന|പോലീസ്|ഫയർ/.test(nameBlob);

  if (
    b === 'office' ||
    b === 'public' ||
    b === 'civic' ||
    b === 'government' ||
    !!tags.office ||
    !!tags.government ||
    amenity === 'townhall' ||
    amenity === 'courthouse' ||
    amenity === 'police' ||
    amenity === 'fire_station' ||
    amenity === 'post_office' ||
    amenity === 'public_building' ||
    amenity === 'community_centre' ||
    hasOfficeWord
  ) {
    return 'office';
  }

  const hasCommercialWord =
    /\b(shop|store|ration|ration\s*shop|fair\s*price|civil\s*supplies|supplyco|maveli|neethi|provision|grocery|hardware|medicals|electronics|bakery|tea\s*shop|supermarket|market|mall|bank|hotel|restaurant|cafe|traders|textiles|jewellers)\b/i.test(
      nameBlob,
    ) || /സ്റ്റോർ|ഷോപ്പ്|റേഷൻ|ബേക്കറി|ഹോട്ടൽ|മെഡിക്കൽ|സപ്ലൈകോ|മാവേലി/.test(nameBlob);

  if (
    b === 'commercial' ||
    b === 'retail' ||
    b === 'kiosk' ||
    b === 'supermarket' ||
    !!tags.shop ||
    amenity === 'bank' ||
    amenity === 'restaurant' ||
    amenity === 'cafe' ||
    amenity === 'fuel' ||
    hasCommercialWord
  ) {
    return 'commercial';
  }

  return 'house';
}

function classifyBuildingSubKind(
  kind: BuildingKind,
  tags?: Record<string, string>,
  name?: string,
): BuildingSubKind | undefined {
  const amenity = (tags?.amenity || '').toLowerCase();
  const shop = (tags?.shop || '').toLowerCase();
  const office = (tags?.office || '').toLowerCase();
  const opType = (tags?.['operator:type'] || tags?.ownership || '').toLowerCase();
  const bTag = (tags?.building || '').toLowerCase();
  const blob = [
    name,
    tags?.name,
    tags?.['name:en'],
    tags?.['name:ml'],
    tags?.operator,
    tags?.brand,
    tags?.government,
    office,
    amenity,
    shop,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (
    amenity === 'police' ||
    Boolean(tags?.police) ||
    /\b(police|police\s*station|than[ae]|traffic\s*police|coastal\s*police|vigilance)\b/i.test(blob) ||
    /പോലീസ്/.test(blob)
  ) {
    return 'police';
  }

  if (
    amenity === 'fire_station' ||
    /\b(fire\s*station|fire\s*&\s*rescue|fire\s*force|fire\s*brigade)\b/i.test(blob) ||
    /ഫയർ/.test(blob)
  ) {
    return 'fire-station';
  }

  if (
    shop === 'ration' ||
    /\b(ration|ration\s*shop|ard\b|fair\s*price|civil\s*supplies|supplyco|maveli|kerosene\s*depot|fps\b)\b/i.test(blob) ||
    /റേഷൻ|സപ്ലൈകോ|മാവേലി/.test(blob)
  ) {
    return 'ration';
  }

  if (
    amenity === 'post_office' ||
    /\b(post\s*office|india\s*post|postal|speed\s*post)\b/i.test(blob) ||
    /പോസ്റ്റ്\s*ഓഫീസ്/.test(blob)
  ) {
    return 'post-office';
  }

  if (
    amenity === 'courthouse' ||
    /\b(court|munsiff|magistrate|tribunal|judiciary)\b/i.test(blob) ||
    /കോടതി/.test(blob)
  ) {
    return 'court';
  }

  if (
    amenity === 'bank' ||
    office === 'bank' ||
    /\b(bank|co-operative|cooperative|treasury|sbi\b|canara|gramin|ksfe)\b/i.test(blob) ||
    /ബാങ്ക്|സഹകരണ/.test(blob)
  ) {
    return 'bank';
  }

  const isGovOperator =
    opType === 'government' ||
    opType === 'public' ||
    Boolean(tags?.government) ||
    office === 'government' ||
    bTag === 'government' ||
    bTag === 'civic' ||
    bTag === 'public';

  if (kind === 'school') {
    const isGovSchool =
      isGovOperator ||
      /\b(govt|government|g\.?l\.?p\.?s|g\.?u\.?p\.?s|g\.?h\.?s\.?s|g\.?v\.?h\.?s\.?s|kendriya|navodaya|sarvodaya|panchayat\s*school|municipal\s*school|state\s*school|anganwadi|balwadi|public\s*school)\b/i.test(
        blob,
      ) ||
      /സർക്കാർ|ഗവ\.?|ഗവൺമെന്റ്|അംഗൻവാടി/.test(blob);
    return isGovSchool ? 'gov-school' : undefined;
  }

  if (kind === 'hospital') {
    const isGovHealth =
      isGovOperator ||
      /\b(phc\b|chc\b|primary\s*health|govt|government|taluk\s*hospital|general\s*hospital|medical\s*college|family\s*health|public\s*health)\b/i.test(
        blob,
      ) ||
      /സർക്കാർ\s*ആശുപത്രി|പ്രാഥമിക\s*ആരോഗ്യ/.test(blob);
    return isGovHealth ? 'medical-gov' : undefined;
  }

  if (kind === 'office') {
    const isGovOffice =
      isGovOperator ||
      amenity === 'townhall' ||
      amenity === 'public_building' ||
      /\b(panchayat|municipality|municipal|corporation|town\s*hall|city\s*hall|village\s*office|taluk|tahsildar|collectorate|secretariat|krishi\s*bhavan|akshaya|kseb|electricity|water\s*authority|kwa\b|pwd\b|rto\b|revenue|sub\s*registrar|registrar|treasury|block\s*office|govt|government|civic|excise|forest\s*office|fisheries|ward\s*office)\b/i.test(
        blob,
      ) ||
      /പഞ്ചായത്ത്|മുനിസിപ്പാലിറ്റി|കോർപ്പറേഷൻ|വില്ലേജ്\s*ഓഫീസ്|കൃഷിഭവൻ|അക്ഷയ|സർക്കാർ/.test(blob);
    return isGovOffice ? 'gov-office' : undefined;
  }

  return undefined;
}

function isCivicCompoundTag(kind: BuildingKind, tags?: Record<string, string>, name?: string): boolean {
  if (kind === 'mosque' || kind === 'temple' || kind === 'church' || kind === 'school' || kind === 'hospital') {
    return true;
  }
  if (kind === 'office') {
    const blob = `${tags?.amenity || ''} ${tags?.building || ''} ${tags?.office || ''} ${tags?.government || ''} ${name || ''}`.toLowerCase();
    return /panchayat|municipality|corporation|townhall|civic|public|government|govt|collectorate|taluk|police|fire|court|village\s*office|പഞ്ചായത്ത്|മുനിസിപ്പാലിറ്റി|കോർപ്പറേഷൻ/.test(
      blob,
    );
  }
  return false;
}

function resolveBuildingHeight(
  kind: BuildingKind,
  tags: Record<string, string>,
  id = 0,
): { height: number; levels: number } {
  const rawHeight = parseFloat((tags.height || tags['building:height'] || '').replace(/[^0-9.]/g, ''));
  const rawLevels = parseFloat(tags['building:levels'] || '');

  if (Number.isFinite(rawHeight) && rawHeight >= 2.2) {
    return {
      height: Math.min(160, rawHeight),
      levels: Number.isFinite(rawLevels) && rawLevels > 0 ? rawLevels : Math.max(1, Math.round(rawHeight / 3.2)),
    };
  }

  if (Number.isFinite(rawLevels) && rawLevels >= 1) {
    return {
      height: Math.min(160, rawLevels * 3.15),
      levels: rawLevels,
    };
  }

  // Whenever floor count is unknown, strictly default to 1–2 floors only
  const seed = Math.abs(id);
  switch (kind) {
    case 'commercial':
    case 'office': {
      const levels = (seed % 2) + 1;
      return levels === 1 ? { height: 3.9, levels: 1 } : { height: 6.5, levels: 2 };
    }
    case 'airport':
      return { height: 7.4, levels: 2 };
    case 'yard':
    case 'warehouse':
      return { height: 5.5, levels: 1 };
    case 'apartments':
    case 'hospital':
    case 'school':
      return { height: 6.5, levels: 2 };
    case 'mosque':
      return { height: 6.6, levels: 2 };
    case 'temple':
      return { height: 6.2, levels: 2 };
    case 'church':
      return { height: 6.8, levels: 2 };
    case 'monument':
      return { height: 6.5, levels: 1 };
    default: {
      const levels = seed % 4 === 0 ? 2 : 1;
      return levels === 2 ? { height: 6.1, levels: 2 } : { height: 3.8, levels: 1 };
    }
  }
}

function resolveRoofStyle(kind: BuildingKind, residentialRoof: ResidentialRoofStyle): RoofStyle {
  switch (kind) {
    case 'house':
    case 'school':
      return residentialRoof;
    case 'commercial':
    case 'office':
      return residentialRoof === 'sloped-terracotta' ? 'sloped-terracotta' : 'flat';
    case 'warehouse':
    case 'yard':
    case 'airport':
      return 'industrial';
    case 'apartments':
    case 'hospital':
      return 'flat';
    case 'church':
      return 'steep-slate';
    default:
      return residentialRoof;
  }
}

function pointInPolygon(x: number, z: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function polygonCentroid(pts: [number, number][]): [number, number] {
  let cx = 0;
  let cz = 0;
  for (const [x, z] of pts) {
    cx += x;
    cz += z;
  }
  const n = pts.length || 1;
  return [cx / n, cz / n];
}

function nearestRoadSegmentDistance(
  x: number,
  z: number,
  roads: StreetRoad[],
): { dist: number; edgeDist: number; rx: number; rz: number } {
  let bestDist = Infinity;
  let bestEdgeDist = Infinity;
  let bestRx = x;
  let bestRz = z;
  for (const r of roads) {
    if (r.tier === 'footpath' || r.points.length < 2) continue;
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
      const px = x0 + t * dx;
      const pz = z0 + t * dz;
      const d = Math.hypot(x - px, z - pz);
      const edgeD = Math.max(0, d - r.width * 0.5);
      if (edgeD < bestEdgeDist) {
        bestDist = d;
        bestEdgeDist = edgeD;
        bestRx = px;
        bestRz = pz;
      }
    }
  }
  return { dist: bestDist, edgeDist: bestEdgeDist, rx: bestRx, rz: bestRz };
}

function closestPointOnRoadSegment(
  x: number,
  z: number,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): { px: number; pz: number; dist: number; nx: number; nz: number } {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) {
    const dist = Math.hypot(x - x0, z - z0);
    return { px: x0, pz: z0, dist, nx: 1, nz: 0 };
  }
  const len = Math.sqrt(lenSq);
  const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
  const px = x0 + t * dx;
  const pz = z0 + t * dz;
  return {
    px,
    pz,
    dist: Math.hypot(x - px, z - pz),
    nx: -dz / len,
    nz: dx / len,
  };
}

function minClearanceMarginForBuilding(pts: [number, number][], roads: StreetRoad[]): number {
  let minMargin = Infinity;
  let cx = 0;
  let cz = 0;
  for (const [px, pz] of pts) {
    cx += px;
    cz += pz;
  }
  cx /= pts.length || 1;
  cz /= pts.length || 1;

  for (const r of roads) {
    if (r.points.length < 2) continue;
    const req = r.width * 0.5 + (r.tier === 'footpath' ? 0.75 : 2.1);
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const cHit = closestPointOnRoadSegment(cx, cz, x0, z0, x1, z1);
      if (cHit.dist - req < minMargin) minMargin = cHit.dist - req;
      for (let pIdx = 0; pIdx < pts.length; pIdx++) {
        const [vx, vz] = pts[pIdx];
        const vHit = closestPointOnRoadSegment(vx, vz, x0, z0, x1, z1);
        if (vHit.dist - req < minMargin) minMargin = vHit.dist - req;
        const [nxPt, nzPt] = pts[(pIdx + 1) % pts.length];
        const mHit = closestPointOnRoadSegment((vx + nxPt) * 0.5, (vz + nzPt) * 0.5, x0, z0, x1, z1);
        if (mHit.dist - req < minMargin) minMargin = mHit.dist - req;
      }
    }
  }
  return minMargin;
}

function pushBuildingsClearOfRoads(buildings: StreetBuilding[], roads: StreetRoad[]): void {
  if (roads.length === 0 || buildings.length === 0) return;

  for (let pass = 0; pass < 4; pass++) {
    for (const b of buildings) {
      if (b.points.length < 3) continue;
      const [cx, cz] = polygonCentroid(b.points);

      let maxR = 0;
      for (const [px, pz] of b.points) {
        const rad = Math.hypot(px - cx, pz - cz);
        if (rad > maxR) maxR = rad;
      }

      if (pass === 0) {
        const nearest = nearestRoadSegmentDistance(cx, cz, roads);
        const roadEdgeClearance = nearest.edgeDist - maxR;
        b.nearRoadEdge = roadEdgeClearance < 4.2;
      }

      // Skip abnormally giant bounds (>60m radius) that represent campus/airport aprons
      if (maxR > 60) continue;

      let worstDeficit = 0;
      let worstSeg: { x0: number; z0: number; x1: number; z1: number; req: number; nx: number; nz: number } | null = null;

      for (const r of roads) {
        if (r.points.length < 2) continue;
        const reqClear = r.width * 0.5 + (r.tier === 'footpath' ? 0.9 : 2.35);

        for (let i = 1; i < r.points.length; i++) {
          const [x0, z0] = r.points[i - 1];
          const [x1, z1] = r.points[i];
          const pad = reqClear + maxR + 2;
          if (
            cx < Math.min(x0, x1) - pad ||
            cx > Math.max(x0, x1) + pad ||
            cz < Math.min(z0, z1) - pad ||
            cz > Math.max(z0, z1) + pad
          ) {
            continue;
          }

          const cHit = closestPointOnRoadSegment(cx, cz, x0, z0, x1, z1);
          const cDeficit = reqClear - cHit.dist;
          if (cDeficit > worstDeficit) {
            worstDeficit = cDeficit;
            worstSeg = { x0, z0, x1, z1, req: reqClear, nx: cHit.nx, nz: cHit.nz };
          }

          for (let pIdx = 0; pIdx < b.points.length; pIdx++) {
            const [vx, vz] = b.points[pIdx];
            const vHit = closestPointOnRoadSegment(vx, vz, x0, z0, x1, z1);
            const vDef = reqClear - vHit.dist;
            if (vDef > worstDeficit) {
              worstDeficit = vDef;
              worstSeg = { x0, z0, x1, z1, req: reqClear, nx: vHit.nx, nz: vHit.nz };
            }

            const [nxPt, nzPt] = b.points[(pIdx + 1) % b.points.length];
            const mx = (vx + nxPt) * 0.5;
            const mz = (vz + nzPt) * 0.5;
            const mHit = closestPointOnRoadSegment(mx, mz, x0, z0, x1, z1);
            const mDef = reqClear - mHit.dist;
            if (mDef > worstDeficit) {
              worstDeficit = mDef;
              worstSeg = { x0, z0, x1, z1, req: reqClear, nx: mHit.nx, nz: mHit.nz };
            }
          }
        }
      }

      if (worstDeficit > 0.04 && worstSeg) {
        const cHit = closestPointOnRoadSegment(
          cx,
          cz,
          worstSeg.x0,
          worstSeg.z0,
          worstSeg.x1,
          worstSeg.z1,
        );
        let sideSign = (cx - cHit.px) * worstSeg.nx + (cz - cHit.pz) * worstSeg.nz >= 0 ? 1 : -1;
        if (cHit.dist < 0.15) {
          sideSign = ((Math.round(cx * 3) + Math.round(cz * 5)) & 1) === 0 ? 1 : -1;
        }

        const buildCandidatePts = (ax: number, az: number): [number, number][] => {
          let pushDist = worstDeficit + 0.75;
          let minSignedDist = Infinity;
          for (const [vx, vz] of b.points) {
            const pHit = closestPointOnRoadSegment(vx, vz, worstSeg!.x0, worstSeg!.z0, worstSeg!.x1, worstSeg!.z1);
            const signed = (vx - pHit.px) * ax + (vz - pHit.pz) * az;
            if (signed < minSignedDist) minSignedDist = signed;
          }
          if (minSignedDist < worstSeg!.req + 0.55) {
            pushDist = Math.max(pushDist, worstSeg!.req + 0.55 - minSignedDist);
          }
          const clampedShift = Math.min(32, pushDist);
          return b.points.map(([px, pz]) => [px + ax * clampedShift, pz + az * clampedShift]);
        };

        const candA = buildCandidatePts(worstSeg.nx * sideSign, worstSeg.nz * sideSign);
        const candB = buildCandidatePts(-worstSeg.nx * sideSign, -worstSeg.nz * sideSign);
        let bestPts = candA;
        let bestScore = minClearanceMarginForBuilding(candA, roads);
        const scoreB = minClearanceMarginForBuilding(candB, roads);
        if (scoreB > bestScore + 0.4) {
          bestPts = candB;
          bestScore = scoreB;
        }

        // If perpendicular sides near a junction still pinch another cross road, try 8 radial escapes
        if (bestScore < -0.25) {
          const escapeStep = Math.min(26, worstDeficit + maxR * 0.7 + 3.5);
          for (let aIdx = 0; aIdx < 8; aIdx++) {
            const ang = (aIdx * Math.PI) / 4;
            const dx = Math.cos(ang) * escapeStep;
            const dz = Math.sin(ang) * escapeStep;
            const cand = b.points.map(([px, pz]): [number, number] => [px + dx, pz + dz]);
            const sc = minClearanceMarginForBuilding(cand, roads);
            if (sc > bestScore) {
              bestScore = sc;
              bestPts = cand;
            }
          }
        }
        b.points = bestPts;
      }
    }
  }

  // Final hard guard: remove any small/medium building that still intrudes onto asphalt after 4 passes
  const filtered: StreetBuilding[] = [];
  for (const b of buildings) {
    if (b.points.length < 3) continue;
    const [cx, cz] = polygonCentroid(b.points);
    let maxR = 0;
    for (const [px, pz] of b.points) {
      const rad = Math.hypot(px - cx, pz - cz);
      if (rad > maxR) maxR = rad;
    }
    if (maxR <= 60 && minClearanceMarginForBuilding(b.points, roads) < -0.35) {
      continue;
    }
    filtered.push(b);
  }
  if (filtered.length !== buildings.length) {
    buildings.splice(0, buildings.length, ...filtered);
  }
}

function formatTagWords(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toLowerCase();
  if (!clean || clean === 'yes' || clean === 'true' || clean === 'building') return undefined;
  return clean
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function resolveBuildingSymbolAndType(
  tags: Record<string, string>,
  kind: BuildingKind,
  subKind?: BuildingSubKind,
): { symbolKind: BuildingSymbolKind; typeLabel: string } {
  const railway = (tags.railway || '').toLowerCase();
  const amenity = (tags.amenity || '').toLowerCase();
  const shop = (tags.shop || '').toLowerCase();
  const office = (tags.office || '').toLowerCase();
  const manMade = (tags.man_made || '').toLowerCase();
  const bTag = (tags.building || '').toLowerCase();

  if (railway === 'station' || railway === 'halt' || railway === 'tram_stop' || bTag === 'train_station') {
    return { symbolKind: 'station', typeLabel: 'Railway Station' };
  }
  if (manMade === 'windmill' || bTag === 'windmill' || tags['generator:source'] === 'wind') {
    return { symbolKind: 'windmill', typeLabel: 'Windmill' };
  }
  if (amenity === 'fuel' || amenity === 'charging_station') {
    return { symbolKind: 'fuel', typeLabel: amenity === 'charging_station' ? 'EV Charging' : 'Fuel Station' };
  }
  if (subKind === 'police') return { symbolKind: 'police', typeLabel: 'Police Station' };
  if (subKind === 'fire-station') return { symbolKind: 'fire', typeLabel: 'Fire Station' };
  if (subKind === 'post-office') return { symbolKind: 'post', typeLabel: 'Post Office' };
  if (subKind === 'bank') return { symbolKind: 'bank', typeLabel: 'Bank' };
  if (subKind === 'medical-gov' || kind === 'hospital') {
    return { symbolKind: 'hospital', typeLabel: formatTagWords(amenity) || 'Hospital' };
  }
  if (kind === 'mosque') return { symbolKind: 'mosque', typeLabel: 'Masjid' };
  if (kind === 'temple') return { symbolKind: 'temple', typeLabel: 'Temple' };
  if (kind === 'church') return { symbolKind: 'church', typeLabel: 'Church' };
  if (kind === 'school' || subKind === 'gov-school') {
    return { symbolKind: 'school', typeLabel: formatTagWords(amenity || bTag) || 'School' };
  }
  if (kind === 'airport') return { symbolKind: 'airport', typeLabel: 'Airport' };
  if (kind === 'yard') return { symbolKind: 'yard', typeLabel: formatTagWords(amenity) || 'Depot / Yard' };
  if (kind === 'warehouse') return { symbolKind: 'warehouse', typeLabel: formatTagWords(bTag) || 'Warehouse' };
  if (kind === 'monument') return { symbolKind: 'monument', typeLabel: formatTagWords(tags.tourism || tags.historic) || 'Landmark' };
  if (['restaurant', 'cafe', 'fast_food', 'bakery', 'tea_house'].includes(amenity) || shop === 'bakery') {
    return { symbolKind: 'cafe', typeLabel: formatTagWords(amenity || shop) || 'Restaurant / Cafe' };
  }
  if (kind === 'commercial' || !!shop) {
    return { symbolKind: 'shop', typeLabel: formatTagWords(shop || amenity || bTag) || 'Shop' };
  }
  if (kind === 'office' || !!office || subKind === 'gov-office' || subKind === 'court') {
    return { symbolKind: 'office', typeLabel: formatTagWords(office || amenity || bTag) || 'Office' };
  }
  if (kind === 'apartments') return { symbolKind: 'apartments', typeLabel: 'Apartments' };
  return { symbolKind: 'house', typeLabel: formatTagWords(bTag) || 'House' };
}

function pushWayFeatures(
  pts: [number, number][],
  tags: Record<string, string>,
  id: number,
  region: RegionProfile,
  polygons: StreetPolygon[],
  waterways: StreetWaterway[],
  aeroways: StreetAeroway[],
  railways: StreetRailway[],
  windmills: StreetWindmill[],
  borders: StreetBorder[],
  props: StreetProp[],
  roads: StreetRoad[],
  buildings: StreetBuilding[],
  places: StreetPlaceSign[],
) {
  const isClosed =
    pts.length >= 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 4;

  // Windmill / Wind turbine way footprint
  if (
    tags['generator:source'] === 'wind' ||
    tags.man_made === 'windmill' ||
    tags.building === 'windmill'
  ) {
    const [wx, wz] = polygonCentroid(pts);
    const parsedH = parseFloat(tags.height || '0');
    windmills.push({
      x: wx,
      z: wz,
      name: pickDisplayName(tags, false),
      height: Number.isFinite(parsedH) && parsedH >= 8 ? Math.min(85, parsedH) : 28,
    });
    return;
  }

  // Distinct man-made towers/lighthouses/water towers
  if (
    tags.man_made === 'water_tower' ||
    tags.man_made === 'lighthouse' ||
    tags.man_made === 'mast' ||
    tags.power === 'tower'
  ) {
    const [px, pz] = polygonCentroid(pts);
    props.push({
      x: px,
      z: pz,
      kind:
        tags.man_made === 'lighthouse'
          ? 'lighthouse'
          : tags.man_made === 'water_tower'
            ? 'water-tower'
            : tags.power === 'tower'
              ? 'power-tower'
              : 'telecom-mast',
      name: pickDisplayName(tags, false),
    });
    return;
  }

  // Walls, fences, hedges, and administrative borders
  if (
    (tags.barrier && ['wall', 'fence', 'hedge', 'retaining_wall', 'city_wall'].includes(tags.barrier.toLowerCase())) ||
    (tags.boundary && ['administrative', 'national_park', 'protected_area'].includes(tags.boundary.toLowerCase()))
  ) {
    const bKind: StreetBorder['kind'] = tags.boundary
      ? 'admin-border'
      : tags.barrier === 'hedge'
        ? 'hedge'
        : tags.barrier === 'fence'
          ? 'fence'
          : 'wall';
    const parsedH = parseFloat(tags.height || '0');
    borders.push({
      points: pts,
      kind: bKind,
      height: Number.isFinite(parsedH) && parsedH > 0.4 ? Math.min(4.0, parsedH) : bKind === 'wall' ? 1.65 : bKind === 'admin-border' ? 1.2 : 1.3,
      name: pickDisplayName(tags, false),
    });
    if (!tags.building && !tags.landuse && !tags.place) return;
  }

  // Railway tracks (rail, light_rail, tram, subway, narrow_gauge)
  if (tags.railway) {
    const rw = tags.railway.toLowerCase();
    if (['rail', 'light_rail', 'tram', 'subway', 'narrow_gauge', 'monorail', 'preserved'].includes(rw)) {
      const kind: StreetRailway['kind'] =
        rw === 'light_rail'
          ? 'light_rail'
          : rw === 'tram'
            ? 'tram'
            : rw === 'subway'
              ? 'subway'
              : rw === 'narrow_gauge'
                ? 'narrow_gauge'
                : 'rail';
      railways.push({
        points: pts,
        kind,
        name: pickDisplayName(tags, false) || tags.ref?.trim() || undefined,
        isBridge: !!tags.bridge && tags.bridge !== 'no',
      });
      return;
    }
  }

  // Airport runways, taxiways, aprons
  if (tags.aeroway === 'runway' || tags.aeroway === 'taxiway' || tags.aeroway === 'apron') {
    aeroways.push({
      kind: tags.aeroway as 'runway' | 'taxiway' | 'apron',
      points: pts,
      width: tags.aeroway === 'runway' ? 32 : tags.aeroway === 'taxiway' ? 14 : 24,
      isClosed: isClosed || tags.aeroway === 'apron',
    });
    return;
  }

  if (
    tags.building ||
    (isClosed &&
      (tags.amenity === 'place_of_worship' ||
        tags.amenity === 'school' ||
        tags.amenity === 'college' ||
        tags.amenity === 'hospital' ||
        tags.amenity === 'clinic' ||
        tags.amenity === 'bus_station' ||
        tags.amenity === 'fuel' ||
        tags.railway === 'station' ||
        tags.aeroway === 'terminal' ||
        tags.aeroway === 'hangar' ||
        tags.historic === 'monument' ||
        !!tags.shop ||
        !!tags.office))
  ) {
    if (pts.length >= 3) {
      const kind = classifyBuildingKind(tags);
      const { height, levels } = resolveBuildingHeight(kind, tags, id);
      const name = pickDisplayName(tags, false);
      const subKind = classifyBuildingSubKind(kind, tags, name);
      const { symbolKind, typeLabel } = resolveBuildingSymbolAndType(tags, kind, subKind);
      buildings.push({
        points: pts,
        height,
        levels,
        kind,
        subKind,
        symbolKind,
        osmTypeLabel: typeLabel,
        roofStyle: resolveRoofStyle(kind, region.residentialRoof),
        colorIndex: Math.abs(id) % region.wallPalette.length,
        name,
        isCivicCompound: isCivicCompoundTag(kind, tags, name),
      });
    }
    return;
  }

  if (tags.place && pts.length >= 1) {
    const placeName = pickDisplayName(tags, false);
    if (placeName) {
      const [cx, cz] = polygonCentroid(pts);
      places.push({
        name: placeName,
        localName: tags['name:ml'] || undefined,
        x: cx,
        z: cz,
        isPanchayat: /panchayat|municipality|പഞ്ചായത്ത്/i.test(placeName) || tags.place === 'village',
      });
    }
  }

  if (tags.highway) {
    const hw = tags.highway.toLowerCase();
    let tier: RoadTier = 'local';
    let width = 4.6;
    if (['motorway', 'trunk', 'primary', 'motorway_link', 'trunk_link', 'primary_link'].includes(hw)) {
      tier = 'highway';
      width = 10.5;
    } else if (['secondary', 'tertiary', 'secondary_link', 'tertiary_link'].includes(hw)) {
      tier = 'secondary';
      width = 7.0;
    } else if (['footway', 'path', 'pedestrian', 'cycleway', 'track', 'steps', 'service'].includes(hw)) {
      tier = 'footpath';
      width = hw === 'service' ? 3.2 : 2.1;
    }
    const isBridge = !!tags.bridge && tags.bridge !== 'no';
    const roadRef = tags.ref?.trim() || undefined;
    const roadName = pickDisplayName(tags, false) || roadRef || undefined;
    roads.push({ points: pts, tier, width, isBridge, name: roadName, ref: roadRef });
    return;
  }

  if (
    (tags.waterway && ['river', 'canal', 'stream', 'drain'].includes(tags.waterway)) ||
    tags.natural === 'coastline'
  ) {
    const w = tags.natural === 'coastline' ? 28 : tags.waterway === 'river' ? 18 : tags.waterway === 'canal' ? 10 : 4.5;
    waterways.push({ points: pts, width: w });
    return;
  }

  if (pts.length >= 3) {
    let kind: LandSurfaceKind | null = null;
    if (tags.natural === 'beach' || tags.natural === 'sand' || tags.surface === 'sand') kind = 'beach';
    else if (
      tags.natural === 'water' ||
      tags.natural === 'wetland' ||
      tags.waterway === 'riverbank' ||
      tags.landuse === 'reservoir' ||
      tags.landuse === 'basin' ||
      !!tags.water
    ) kind = 'water';
    else if (tags.leisure === 'park' || tags.leisure === 'garden' || tags.leisure === 'playground') kind = 'park';
    else if (tags.landuse === 'grass' || tags.landuse === 'meadow' || tags.natural === 'grassland' || tags.leisure === 'pitch') kind = 'grass';
    else if (tags.landuse === 'farmland' || tags.landuse === 'orchard' || tags.landuse === 'plantation') kind = 'farmland';
    else if (tags.landuse === 'forest' || tags.natural === 'wood') kind = 'forest';
    else if (tags.natural === 'rock' || tags.natural === 'bare_rock') kind = 'rock';
    else if (['residential', 'commercial', 'retail', 'industrial', 'depot', 'railway'].includes(tags.landuse || '')) {
      if (tags.landuse === 'depot') {
        buildings.push({
          points: pts,
          height: 5.5,
          levels: 1,
          kind: 'yard',
          roofStyle: 'industrial',
          colorIndex: Math.abs(id) % region.wallPalette.length,
          name: pickDisplayName(tags, false) || 'City Yard',
          isCivicCompound: true,
        });
      } else {
        kind = 'urban';
      }
    }

    if (kind) {
      polygons.push({ points: pts, kind });
    }
  }
}

function parseOverpassJson(
  elements: OverpassElement[],
  centerLat: number,
  centerLon: number,
  radiusMeters: number,
  region: RegionProfile,
  sourceMirror: string,
): StreetWorldData {
  const nodes = new Map<number, [number, number]>();
  const wayNodeMap = new Map<number, number[]>();

  for (const el of elements) {
    if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) {
      nodes.set(el.id, latLonToLocalMeters(el.lat, el.lon, centerLat, centerLon));
    } else if (el.type === 'way' && el.nodes) {
      wayNodeMap.set(el.id, el.nodes);
    }
  }

  const polygons: StreetPolygon[] = [];
  const waterways: StreetWaterway[] = [];
  const aeroways: StreetAeroway[] = [];
  const railways: StreetRailway[] = [];
  const windmills: StreetWindmill[] = [];
  const borders: StreetBorder[] = [];
  const props: StreetProp[] = [];
  const roads: StreetRoad[] = [];
  const buildings: StreetBuilding[] = [];
  const places: StreetPlaceSign[] = [];
  const treePoints: [number, number][] = [];
  const landmarkNodes: { x: number; z: number; tags: Record<string, string>; id: number }[] = [];

  for (const el of elements) {
    if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined && el.tags) {
      const [nx, nz] = latLonToLocalMeters(el.lat, el.lon, centerLat, centerLon);
      if (el.tags.natural === 'tree') {
        treePoints.push([nx, nz]);
        continue;
      }

      if (
        el.tags['generator:source'] === 'wind' ||
        el.tags.man_made === 'windmill' ||
        el.tags.building === 'windmill'
      ) {
        const parsedH = parseFloat(el.tags.height || '0');
        windmills.push({
          x: nx,
          z: nz,
          name: pickDisplayName(el.tags, false),
          height: Number.isFinite(parsedH) && parsedH >= 8 ? Math.min(85, parsedH) : 28,
        });
        continue;
      }

      if (
        el.tags.power === 'tower' ||
        el.tags.man_made === 'water_tower' ||
        el.tags.man_made === 'lighthouse' ||
        el.tags.man_made === 'mast' ||
        el.tags.highway === 'bus_stop' ||
        el.tags.amenity === 'fuel'
      ) {
        props.push({
          x: nx,
          z: nz,
          kind:
            el.tags.power === 'tower'
              ? 'power-tower'
              : el.tags.man_made === 'water_tower'
                ? 'water-tower'
                : el.tags.man_made === 'lighthouse'
                  ? 'lighthouse'
                  : el.tags.man_made === 'mast'
                    ? 'telecom-mast'
                    : el.tags.amenity === 'fuel'
                      ? 'fuel-canopy'
                      : 'bus-stop',
          name: pickDisplayName(el.tags, false),
        });
        if (el.tags.amenity !== 'fuel') continue;
      }

      if (el.tags.place) {
        const placeName = pickDisplayName(el.tags, false);
        if (placeName) {
          places.push({
            name: placeName,
            localName: el.tags['name:ml'] || undefined,
            x: nx,
            z: nz,
            isPanchayat:
              el.tags.place === 'village' ||
              el.tags.place === 'town' ||
              /panchayat|municipality|പഞ്ചായത്ത്/i.test(placeName),
          });
        }
        continue;
      }

      if (
        el.tags.amenity ||
        el.tags.shop ||
        el.tags.office ||
        el.tags.aeroway ||
        el.tags.historic ||
        el.tags.tourism ||
        el.tags.railway === 'station' ||
        el.tags.railway === 'halt' ||
        el.tags.railway === 'tram_stop' ||
        el.tags.name
      ) {
        const kind = classifyBuildingKind(el.tags);
        if (
          kind !== 'house' ||
          !!el.tags.shop ||
          !!el.tags.office ||
          !!el.tags.amenity ||
          !!el.tags.aeroway ||
          !!el.tags.historic ||
          el.tags.railway === 'station' ||
          el.tags.railway === 'halt' ||
          el.tags.railway === 'tram_stop' ||
          !!el.tags.name
        ) {
          landmarkNodes.push({ x: nx, z: nz, tags: el.tags, id: el.id });
        }
      }
      continue;
    }

    if (el.type === 'way' && el.nodes && el.tags && el.nodes.length >= 2) {
      const pts: [number, number][] = [];
      for (const nid of el.nodes) {
        const pt = nodes.get(nid);
        if (pt) pts.push(pt);
      }
      if (pts.length >= 2) {
        pushWayFeatures(pts, el.tags, el.id, region, polygons, waterways, aeroways, railways, windmills, borders, props, roads, buildings, places);
      }
      continue;
    }

    if (el.type === 'relation' && el.members && el.tags) {
      for (const m of el.members) {
        if (m.type !== 'way' || (m.role && m.role !== 'outer')) continue;
        const wNodes = wayNodeMap.get(m.ref);
        if (!wNodes || wNodes.length < 3) continue;
        const pts: [number, number][] = [];
        for (const nid of wNodes) {
          const pt = nodes.get(nid);
          if (pt) pts.push(pt);
        }
        if (pts.length >= 3) {
          pushWayFeatures(pts, el.tags, el.id, region, polygons, waterways, aeroways, railways, windmills, borders, props, roads, buildings, places);
        }
      }
    }
  }

  const buildingCentroids = buildings.map((b) => polygonCentroid(b.points));

  for (const ln of landmarkNodes) {
    const nodeKind = classifyBuildingKind(ln.tags);
    const nodeName = pickDisplayName(ln.tags, false);
    const nodeSubKind = classifyBuildingSubKind(nodeKind, ln.tags, nodeName);
    const { symbolKind, typeLabel } = resolveBuildingSymbolAndType(ln.tags, nodeKind, nodeSubKind);
    const { height: nodeH, levels: nodeLevels } = resolveBuildingHeight(nodeKind, ln.tags, ln.id);
    const civic = isCivicCompoundTag(nodeKind, ln.tags, nodeName);

    let matchedIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (pointInPolygon(ln.x, ln.z, b.points)) {
        matchedIdx = i;
        break;
      }
      const [cx, cz] = buildingCentroids[i];
      const d = Math.hypot(ln.x - cx, ln.z - cz);
      if (d < 8.5 && d < bestDist) {
        bestDist = d;
        matchedIdx = i;
      }
    }

    if (matchedIdx >= 0) {
      const target = buildings[matchedIdx];
      if (target.kind === 'house' && nodeKind !== 'house') {
        target.kind = nodeKind;
        target.roofStyle = resolveRoofStyle(nodeKind, region.residentialRoof);
        target.isCivicCompound = target.isCivicCompound || civic;
        if (nodeH > target.height) {
          target.height = nodeH;
          target.levels = nodeLevels;
        }
      }
      if (!target.subKind && nodeSubKind) {
        target.subKind = nodeSubKind;
      }
      if (!target.symbolKind || target.symbolKind === 'house') {
        target.symbolKind = symbolKind;
      }
      if (!target.osmTypeLabel || target.osmTypeLabel === 'House') {
        target.osmTypeLabel = typeLabel;
      }
      if (!target.name && nodeName) {
        target.name = nodeName;
      }
    } else if (nodeKind !== 'house' || nodeName || symbolKind === 'station') {
      const w =
        nodeKind === 'airport'
          ? 28
          : nodeKind === 'yard' || nodeKind === 'school' || symbolKind === 'station'
            ? 20
            : nodeKind === 'mosque' || nodeKind === 'temple' || nodeKind === 'church' || nodeKind === 'hospital'
              ? 15
              : 10;
      const d =
        nodeKind === 'airport'
          ? 18
          : nodeKind === 'school' || nodeKind === 'hospital' || nodeKind === 'yard' || symbolKind === 'station'
            ? 14
            : nodeKind === 'mosque' || nodeKind === 'temple' || nodeKind === 'church'
              ? 13
              : 9;
      buildings.push({
        points: makeRectPoly(ln.x, ln.z, w, d, 0.05),
        height: nodeH,
        levels: nodeLevels,
        kind: nodeKind,
        subKind: nodeSubKind,
        symbolKind,
        osmTypeLabel: typeLabel,
        roofStyle: resolveRoofStyle(nodeKind, region.residentialRoof),
        colorIndex: Math.abs(ln.id) % region.wallPalette.length,
        name: nodeName,
        isCivicCompound: civic,
      });
      buildingCentroids.push([ln.x, ln.z]);
    }
  }

  const cleanedRoads = deduplicateOverlappingRoads(
    clipNonBridgeRoadsOutOfWater(roads, polygons, waterways),
  );
  pushBuildingsClearOfRoads(buildings, cleanedRoads);
  const cleanedBorders = clipBordersOutOfRoads(borders, cleanedRoads);

  return {
    centerLat,
    centerLon,
    radiusMeters,
    polygons,
    waterways,
    aeroways,
    railways,
    windmills,
    borders: cleanedBorders,
    props,
    roads: cleanedRoads,
    buildings,
    places,
    treePoints,
    source: 'overpass',
    sourceMirror,
  };
}

// ============================================================================
// Infinite Coordinate-Seeded Procedural World (Zero Repeating Square Box)
// ============================================================================

const CELL_SIZE_M = 300;
const METERS_PER_DEG_LAT = 111319.49;

function hashInt2D(ix: number, iz: number, salt = 0): number {
  let h = (ix * 374761393 + iz * 668265263 + salt * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function createRng(seedInput: number) {
  let s = (seedInput >>> 0) || 1337;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function unitFloat2D(ix: number, iz: number, salt = 0): number {
  return hashInt2D(ix, iz, salt) / 4294967296;
}

function makeRectPoly(cx: number, cz: number, w: number, d: number, angle = 0): [number, number][] {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return corners.map(([lx, lz]) => [cx + lx * cos - lz * sin, cz + lx * sin + lz * cos]);
}

function makeLPoly(cx: number, cz: number, w: number, d: number, angle = 0): [number, number][] {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const raw: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, 0],
    [0, 0],
    [0, hd],
    [-hw, hd],
  ];
  return raw.map(([lx, lz]) => [cx + lx * cos - lz * sin, cz + lx * sin + lz * cos]);
}

function makeTPoly(cx: number, cz: number, w: number, d: number, angle = 0): [number, number][] {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const sw = w * 0.24;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const raw: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, 0],
    [sw, 0],
    [sw, hd],
    [-sw, hd],
    [-sw, 0],
    [-hw, 0],
  ];
  return raw.map(([lx, lz]) => [cx + lx * cos - lz * sin, cz + lx * sin + lz * cos]);
}

function makeChamferedPoly(cx: number, cz: number, w: number, d: number, angle = 0): [number, number][] {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const c = Math.min(w, d) * 0.22;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const raw: [number, number][] = [
    [-hw + c, -hd],
    [hw - c, -hd],
    [hw, -hd + c],
    [hw, hd - c],
    [hw - c, hd],
    [-hw + c, hd],
    [-hw, hd - c],
    [-hw, -hd + c],
  ];
  return raw.map(([lx, lz]) => [cx + lx * cos - lz * sin, cz + lx * sin + lz * cos]);
}

/**
 * Continuous geographic river curve evaluated directly in lat/lon space
 * so canals & rivers cross cell borders seamlessly when panning anywhere.
 */
function sampleRiverSouthDeg(lon: number, baseLatBand: number): number {
  const phase = Math.sin(baseLatBand * 17.3) * 0.0022;
  return baseLatBand + phase + Math.sin(lon * 380.0) * 0.00055 + Math.cos(lon * 155.0) * 0.00032;
}

function proceduralLandmarkName(kind: BuildingKind, region: RegionProfile, hashVal: number): string | undefined {
  const kerala = region.climate === 'tropical-kerala';
  switch (kind) {
    case 'mosque':
      return kerala ? ['Juma Masjid', 'Kadappuram Masjid', 'Darussalam Palli'][hashVal % 3] : 'Central Mosque';
    case 'temple':
      return kerala ? ['Sree Bhagavathi Kshetram', 'Subramanya Temple', 'Mahadeva Ambalam'][hashVal % 3] : 'Heritage Temple';
    case 'church':
      return kerala ? ["St. Joseph's Church", "St. Mary's Parish", 'Holy Cross Chapel'][hashVal % 3] : 'Parish Church';
    case 'school':
      return kerala ? ['Govt. High School', 'A.L.P. School', 'Hidayathul Islam Madrasa'][hashVal % 3] : 'Public High School';
    case 'hospital':
      return kerala ? ['Primary Health Centre', 'Coastal Medical Clinic'][hashVal % 2] : 'City Medical Clinic';
    case 'office':
      return kerala
        ? ['Grama Panchayat Office', 'Village Office', 'Akshaya Kendra', 'Krishi Bhavan'][hashVal % 4]
        : ['Municipal Office', 'Civic Annex', 'Service Office'][hashVal % 3];
    case 'yard':
      return kerala ? ['Municipal City Yard', 'KSRTC Transport Yard', 'Port Cargo Yard'][hashVal % 3] : 'City Transport Yard';
    case 'airport':
      return kerala ? 'Coastal Airstrip & Terminal' : 'Regional Airport Terminal';
    case 'commercial': {
      const keralaShops = [
        'Ration Shop',
        'Provision & Tea',
        'Maveli Store',
        'Bakery & Coolbar',
        'Janatha Medicals',
        'Hardware Mart',
        undefined,
      ];
      return kerala ? keralaShops[hashVal % keralaShops.length] : hashVal % 3 === 0 ? 'Corner Mart' : undefined;
    }
    case 'monument':
      return 'Town Heritage Memorial';
    default:
      return undefined;
  }
}

export function generateProceduralStreetWorld(
  centerLat: number,
  centerLon: number,
  radiusMeters: number,
  region: RegionProfile,
  elevation: ElevationField,
): StreetWorldData {
  const polygons: StreetPolygon[] = [];
  const waterways: StreetWaterway[] = [];
  const aeroways: StreetAeroway[] = [];
  const roads: StreetRoad[] = [];
  const buildings: StreetBuilding[] = [];
  const places: StreetPlaceSign[] = [];
  const treePoints: [number, number][] = [];

  // Lock metric cell boundaries to a latitude band so panning never shifts world cells
  const bandLat = Math.round(centerLat * 5) / 5;
  const bandCosLat = Math.max(0.15, Math.cos((bandLat * Math.PI) / 180));
  const degLatPerCell = CELL_SIZE_M / METERS_PER_DEG_LAT;
  const degLonPerCell = CELL_SIZE_M / (METERS_PER_DEG_LAT * bandCosLat);

  const centerI = Math.round(centerLon / degLonPerCell);
  const centerJ = Math.round(centerLat / degLatPerCell);

  const halfRadius = Math.max(radiusMeters, elevation.halfExtent);
  const cellSpan = Math.ceil(halfRadius / CELL_SIZE_M) + 1;

  // Continuous horizontal river/canal line spanning the visible area when river passes nearby
  const riverBandCenterLat = Math.round(centerLat * 80) / 80 + 0.0014;
  const minGeoBounds = localMetersToLatLon(-halfRadius, halfRadius, centerLat, centerLon);
  const maxGeoBounds = localMetersToLatLon(halfRadius, -halfRadius, centerLat, centerLon);
  const hasRiverInView =
    riverBandCenterLat >= minGeoBounds.lat - 0.003 && riverBandCenterLat <= maxGeoBounds.lat + 0.003;

  const riverPolyline: [number, number][] = [];
  if (hasRiverInView) {
    const steps = 22;
    for (let s = 0; s <= steps; s++) {
      const lon = minGeoBounds.lon + (s / steps) * (maxGeoBounds.lon - minGeoBounds.lon);
      const rLat = sampleRiverSouthDeg(lon, riverBandCenterLat);
      const [rx, rz] = latLonToLocalMeters(rLat, lon, centerLat, centerLon);
      if (elevation.isCoastal && elevation.sampleRawElevation(rx, rz) <= 0.15) continue;
      riverPolyline.push([rx, rz]);
    }
    if (riverPolyline.length >= 2) {
      waterways.push({ points: riverPolyline, width: 15 });
    }
  }

  const riverZAtX = (xEast: number): number | null => {
    if (!hasRiverInView) return null;
    const { lon } = localMetersToLatLon(xEast, 0, centerLat, centerLon);
    const rLat = sampleRiverSouthDeg(lon, riverBandCenterLat);
    const [, rz] = latLonToLocalMeters(rLat, lon, centerLat, centerLon);
    return rz;
  };

  const addRoadWithRiverBridge = (
    p0: [number, number],
    p1: [number, number],
    tier: RoadTier,
    width: number,
  ) => {
    const mx = (p0[0] + p1[0]) * 0.5;
    const mz = (p0[1] + p1[1]) * 0.5;
    if (elevation.isCoastal && elevation.sampleRawElevation(mx, mz) <= 0.25) return;

    const rz = riverZAtX(mx);
    const isNS = Math.abs(p1[1] - p0[1]) > Math.abs(p1[0] - p0[0]);
    if (isNS && rz !== null && ((p0[1] < rz && p1[1] > rz) || (p1[1] < rz && p0[1] > rz))) {
      const zMin = Math.min(p0[1], p1[1]);
      const zMax = Math.max(p0[1], p1[1]);
      const bridgeHalf = 22;
      const b0 = Math.max(zMin, rz - bridgeHalf);
      const b1 = Math.min(zMax, rz + bridgeHalf);
      if (b0 - zMin > 6) roads.push({ points: [[mx, zMin], [mx, b0]], tier, width, isBridge: false });
      roads.push({ points: [[mx, b0], [mx, b1]], tier, width, isBridge: true });
      if (zMax - b1 > 6) roads.push({ points: [[mx, b1], [mx, zMax]], tier, width, isBridge: false });
      return;
    }

    roads.push({ points: [p0, p1], tier, width, isBridge: false });
  };

  // Generate each coordinate-locked 300m x 300m cell covering the visible region
  for (let cj = centerJ - cellSpan; cj <= centerJ + cellSpan; cj++) {
    for (let ci = centerI - cellSpan; ci <= centerI + cellSpan; ci++) {
      const cellLat = cj * degLatPerCell;
      const cellLon = ci * degLonPerCell;
      const [cx, cz] = latLonToLocalMeters(cellLat, cellLon, centerLat, centerLon);

      if (Math.abs(cx) > halfRadius + CELL_SIZE_M * 0.7 || Math.abs(cz) > halfRadius + CELL_SIZE_M * 0.7) {
        continue;
      }

      const rng = createRng(hashInt2D(ci, cj, 71));
      const halfC = CELL_SIZE_M * 0.5;
      const centerElev = elevation.sampleRawElevation(cx, cz);

      const isDeepWaterCell = elevation.isCoastal && centerElev <= 0.12;
      if (isDeepWaterCell) {
        const eastElev = elevation.sampleRawElevation(cx + 85, cz);
        if (eastElev > 0.25) {
          polygons.push({ points: makeRectPoly(cx + 55, cz, 85, CELL_SIZE_M, 0), kind: 'beach' });
        }
        continue;
      }

      if (elevation.isCoastal && centerElev <= 1.2) {
        polygons.push({ points: makeRectPoly(cx - 40, cz, 90, CELL_SIZE_M, 0), kind: 'beach' });
      }

      const hasMajorNS = ((ci % 3) + 3) % 3 === 0;
      const hasMajorEW = ((cj % 3) + 3) % 3 === 0;
      const nsOffset = (unitFloat2D(ci, 0, 11) - 0.5) * 44;
      const ewOffset = (unitFloat2D(0, cj, 23) - 0.5) * 44;
      const roadX = cx + nsOffset;
      const roadZ = cz + ewOffset;

      const nsTier: RoadTier = hasMajorNS ? 'highway' : 'secondary';
      const nsWidth = hasMajorNS ? 10.2 : 6.6;
      const ewTier: RoadTier = hasMajorEW ? 'highway' : 'secondary';
      const ewWidth = hasMajorEW ? 10.2 : 6.6;

      addRoadWithRiverBridge([roadX, cz - halfC], [roadX, cz + halfC], nsTier, nsWidth);
      addRoadWithRiverBridge([cx - halfC, roadZ], [cx + halfC, roadZ], ewTier, ewWidth);

      const subLaneOffset = (rng() - 0.5) * 70 + (rng() > 0.5 ? 72 : -72);
      if (rng() > 0.25) {
        addRoadWithRiverBridge(
          [cx - halfC + 10, cz + subLaneOffset],
          [cx + halfC - 10, cz + subLaneOffset],
          'local',
          4.4,
        );
      }
      const crossLaneX = cx + (rng() > 0.5 ? 74 : -74) + (rng() - 0.5) * 26;
      if (rng() > 0.3) {
        addRoadWithRiverBridge([crossLaneX, cz - halfC + 12], [crossLaneX, cz + halfC - 12], 'local', 4.4);
      }

      const zoneRoll = rng();
      let cellKind: LandSurfaceKind = 'urban';
      if (zoneRoll < 0.16) cellKind = 'park';
      else if (zoneRoll < 0.32) cellKind = 'farmland';
      else if (zoneRoll < 0.44) cellKind = 'forest';
      else if (zoneRoll < 0.56) cellKind = 'grass';

      if (cellKind !== 'urban') {
        polygons.push({
          points: makeRectPoly(cx + (rng() - 0.5) * 30, cz + (rng() - 0.5) * 30, 130 + rng() * 60, 120 + rng() * 60, (rng() - 0.5) * 0.2),
          kind: cellKind,
        });
      }

      if (cellKind === 'park') {
        roads.push({
          points: [
            [cx - 48, cz - 36],
            [cx, cz + 8],
            [cx + 52, cz + 42],
          ],
          tier: 'footpath',
          width: 2.1,
          isBridge: false,
        });
        for (let t = 0; t < 12; t++) {
          treePoints.push([cx + (rng() - 0.5) * 140, cz + (rng() - 0.5) * 140]);
        }
      }

      const nearRiver = (x: number, z: number): boolean => {
        const rz = riverZAtX(x);
        return rz !== null && Math.abs(z - rz) < 22;
      };

      const nearCellRoad = (x: number, z: number): boolean => {
        if (Math.abs(x - roadX) < nsWidth * 0.65 + 7) return true;
        if (Math.abs(z - roadZ) < ewWidth * 0.65 + 7) return true;
        if (Math.abs(z - (cz + subLaneOffset)) < 8) return true;
        if (Math.abs(x - crossLaneX) < 8) return true;
        return false;
      };

      const quadOffsets: [number, number][] = [
        [-68, -68],
        [68, -68],
        [-68, 68],
        [68, 68],
      ];

      const landmarkRoll = hashInt2D(ci, cj, 307) % 23;
      let cellLandmark: BuildingKind | null = null;
      if (landmarkRoll === 0) cellLandmark = 'mosque';
      else if (landmarkRoll === 2) cellLandmark = region.climate === 'tropical-kerala' ? 'temple' : 'church';
      else if (landmarkRoll === 5) cellLandmark = 'school';
      else if (landmarkRoll === 8) cellLandmark = 'hospital';
      else if (landmarkRoll === 10) cellLandmark = 'office';
      else if (landmarkRoll === 12) cellLandmark = 'yard';
      else if (landmarkRoll === 14) cellLandmark = 'monument';
      else if (landmarkRoll === 16) cellLandmark = 'warehouse';
      else if (landmarkRoll === 18) cellLandmark = region.climate === 'tropical-kerala' ? 'mosque' : 'temple';
      else if (landmarkRoll === 20 && !elevation.isCoastal) cellLandmark = 'airport';

      // Periodic flat regional airstrip + apron + control tower on inland mega-cells
      if (
        cellLandmark === 'airport' &&
        (!elevation.isCoastal || centerElev > 1.8) &&
        !nearRiver(cx, cz) &&
        Math.hypot(cx, cz) > 190
      ) {
        const rwAngle = ((hashInt2D(ci, cj, 509) % 4) * Math.PI) / 4;
        const dx = Math.cos(rwAngle) * 125;
        const dz = Math.sin(rwAngle) * 125;
        aeroways.push({
          kind: 'runway',
          points: [
            [cx - dx, cz - dz],
            [cx + dx, cz + dz],
          ],
          width: 28,
          isClosed: false,
        });
        aeroways.push({
          kind: 'apron',
          points: makeRectPoly(cx + Math.sin(rwAngle) * 32, cz - Math.cos(rwAngle) * 32, 54, 28, rwAngle),
          width: 28,
          isClosed: true,
        });
        buildings.push({
          points: makeChamferedPoly(
            cx + Math.sin(rwAngle) * 54,
            cz - Math.cos(rwAngle) * 54,
            26,
            15,
            rwAngle,
          ),
          height: 7.5,
          levels: 2,
          kind: 'airport',
          roofStyle: 'industrial',
          colorIndex: hashInt2D(ci, cj, 99) % region.wallPalette.length,
          name: proceduralLandmarkName('airport', region, hashInt2D(ci, cj, 91)),
          isCivicCompound: true,
        });
        continue;
      }

      quadOffsets.forEach(([qx, qz], qIdx) => {
        if ((cellKind === 'park' || cellKind === 'forest') && qIdx > 0 && rng() > 0.35) return;

        if (cellLandmark && cellLandmark !== 'airport' && qIdx === 0) {
          const lx = cx + qx + (rng() - 0.5) * 18;
          const lz = cz + qz + (rng() - 0.5) * 18;
          const elev = elevation.sampleRawElevation(lx, lz);
          if ((!elevation.isCoastal || elev > 1.0) && !nearRiver(lx, lz) && !nearCellRoad(lx, lz)) {
            const lw = cellLandmark === 'school' || cellLandmark === 'warehouse' || cellLandmark === 'yard' ? 28 : 17;
            const ld = cellLandmark === 'hospital' || cellLandmark === 'church' || cellLandmark === 'yard' ? 21 : 15;
            const lh = resolveBuildingHeight(cellLandmark, {}).height;
            const lmShape =
              cellLandmark === 'school'
                ? makeLPoly(lx, lz, lw, ld, 0.04)
                : cellLandmark === 'hospital' || cellLandmark === 'office'
                  ? makeTPoly(lx, lz, lw, ld, (rng() - 0.5) * 0.12)
                  : makeRectPoly(lx, lz, lw, ld, (rng() - 0.5) * 0.1);
            const lmName = proceduralLandmarkName(cellLandmark, region, hashInt2D(ci, cj, 91));
            buildings.push({
              points: lmShape,
              height: lh,
              levels: Math.max(1, Math.round(lh / 3.1)),
              kind: cellLandmark,
              roofStyle: resolveRoofStyle(cellLandmark, region.residentialRoof),
              colorIndex: Math.floor(rng() * region.wallPalette.length),
              name: lmName,
              isCivicCompound: isCivicCompoundTag(cellLandmark, undefined, lmName),
            });
            return;
          }
        }

        for (let bx = -30; bx <= 30; bx += 30) {
          for (let bz = -28; bz <= 28; bz += 28) {
            if (rng() > 0.72) continue;
            const px = cx + qx + bx + (rng() - 0.5) * 10;
            const pz = cz + qz + bz + (rng() - 0.5) * 10;

            if (elevation.isCoastal && elevation.sampleRawElevation(px, pz) <= 1.0) continue;
            if (nearRiver(px, pz) || nearCellRoad(px, pz)) continue;

            const isNearHighway = hasMajorNS && Math.abs(px - roadX) < 32;
            const roll = rng();
            const kind: BuildingKind =
              isNearHighway && roll > 0.4
                ? roll > 0.82
                  ? 'apartments'
                  : roll > 0.66
                    ? 'office'
                    : 'commercial'
                : roll > 0.88
                  ? 'apartments'
                  : 'house';

            const w = kind === 'apartments' ? 13 + rng() * 5 : 8.5 + rng() * 5.2;
            const d = kind === 'apartments' ? 11 + rng() * 4.5 : 7.5 + rng() * 4.5;
            const isTwoFloor =
              kind === 'apartments' ||
              (kind === 'commercial' || kind === 'office' ? rng() > 0.55 : rng() > 0.72);
            const levels = isTwoFloor ? 2 : 1;
            const h =
              kind === 'commercial' || kind === 'office'
                ? levels === 1
                  ? 3.7 + rng() * 0.45
                  : 6.1 + rng() * 0.5
                : levels === 2
                  ? 6.0 + rng() * 0.65
                  : 3.6 + rng() * 0.6;

            const ang = (rng() - 0.5) * 0.18;
            const shapeRoll = rng();
            const pts =
              kind === 'house' || kind === 'office'
                ? shapeRoll > 0.76
                  ? makeTPoly(px, pz, w * 1.05, d * 1.05, ang)
                  : shapeRoll > 0.48
                    ? makeLPoly(px, pz, w, d, ang)
                    : shapeRoll > 0.34
                      ? makeChamferedPoly(px, pz, w, d, ang)
                      : makeRectPoly(px, pz, w, d, ang)
                : makeRectPoly(px, pz, w, d, ang * 0.8);

            const bName =
              kind === 'commercial' || kind === 'office'
                ? proceduralLandmarkName(kind, region, hashInt2D(ci, cj, bx * 7 + bz * 13))
                : undefined;

            buildings.push({
              points: pts,
              height: h,
              levels,
              kind,
              roofStyle: resolveRoofStyle(kind, region.residentialRoof),
              colorIndex: Math.floor(rng() * region.wallPalette.length),
              name: bName,
              isCivicCompound: kind === 'office' ? rng() > 0.7 : false,
            });
          }
        }
      });

      if (cellKind === 'farmland' || cellKind === 'forest' || (elevation.isCoastal && centerElev <= 2.2)) {
        for (let t = 0; t < 10; t++) {
          treePoints.push([cx + (rng() - 0.5) * 240, cz + (rng() - 0.5) * 240]);
        }
      }
    }
  }

  pushBuildingsClearOfRoads(buildings, roads);

  const cleanedRoads = deduplicateOverlappingRoads(
    clipNonBridgeRoadsOutOfWater(roads, polygons, waterways, elevation),
  );

  // Place neutral regional marker sign only when coordinates match the region profile
  places.push({
    name: region.label,
    x: 42,
    z: -38,
    isPanchayat: false,
  });

  return {
    centerLat,
    centerLon,
    radiusMeters: halfRadius,
    polygons,
    waterways,
    aeroways,
    railways: [
      {
        points: [
          [-halfRadius * 0.92, -145],
          [-220, -135],
          [0, -128],
          [220, -138],
          [halfRadius * 0.92, -148],
        ],
        kind: 'rail',
        name: 'Regional Line',
        isBridge: false,
      },
    ],
    windmills: [],
    borders: [],
    props: [],
    roads: cleanedRoads,
    buildings,
    places,
    treePoints,
    source: 'procedural',
    sourceMirror: 'Coordinate Procedural 3D',
  };
}

function isSamplePointInWaterBody(
  x: number,
  z: number,
  polygons: StreetPolygon[],
  waterways: StreetWaterway[],
  elevation?: ElevationField,
): boolean {
  if (elevation?.isCoastal && elevation.sampleRawElevation(x, z) <= 0.24) {
    return true;
  }
  for (let i = 0; i < polygons.length; i++) {
    const p = polygons[i];
    if (p.kind === 'water' && p.points.length >= 3 && pointInPolygon(x, z, p.points)) {
      return true;
    }
  }
  for (let wi = 0; wi < waterways.length; wi++) {
    const ww = waterways[wi];
    if (ww.width < 8.5 || ww.points.length < 2) continue;
    const halfWaterW = ww.width * 0.44;
    for (let i = 1; i < ww.points.length; i++) {
      const [x0, z0] = ww.points[i - 1];
      const [x1, z1] = ww.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
      if (Math.hypot(x - (x0 + t * dx), z - (z0 + t * dz)) <= halfWaterW) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Splits and trims non-bridge roads wherever they cross lakes, wide rivers, or coastal sea.
 * Explicit bridges (tags.bridge) are preserved untouched over water.
 */
export function clipNonBridgeRoadsOutOfWater(
  roads: StreetRoad[],
  polygons: StreetPolygon[],
  waterways: StreetWaterway[],
  elevation?: ElevationField,
): StreetRoad[] {
  const result: StreetRoad[] = [];
  const hasWaterPolys = polygons.some((p) => p.kind === 'water' && p.points.length >= 3);
  const hasWideRivers = waterways.some((w) => w.width >= 8.5 && w.points.length >= 2);
  const checkCoastal = Boolean(elevation?.isCoastal);

  if (!hasWaterPolys && !hasWideRivers && !checkCoastal) {
    return roads;
  }

  for (const road of roads) {
    if (road.points.length < 2) continue;
    if (road.isBridge) {
      result.push(road);
      continue;
    }

    let currentChain: [number, number][] = [];

    for (let i = 0; i < road.points.length - 1; i++) {
      const [x0, z0] = road.points[i];
      const [x1, z1] = road.points[i + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      const subSteps = Math.max(1, Math.min(48, Math.ceil(segLen / 5.5)));

      for (let s = 0; s <= subSteps; s++) {
        if (i > 0 && s === 0) continue;
        const frac = s / subSteps;
        const px = x0 + (x1 - x0) * frac;
        const pz = z0 + (z1 - z0) * frac;
        const wet = isSamplePointInWaterBody(px, pz, polygons, waterways, elevation);

        if (!wet) {
          if (currentChain.length === 0) {
            currentChain.push([px, pz]);
          } else {
            const last = currentChain[currentChain.length - 1];
            const distFromLast = Math.hypot(px - last[0], pz - last[1]);
            // Keep vertices & corners crisp while avoiding sub-meter noise
            if (distFromLast >= 2.2 || s === subSteps) {
              currentChain.push([px, pz]);
            }
          }
        } else {
          if (currentChain.length >= 2) {
            result.push({ ...road, points: currentChain });
          }
          currentChain = [];
        }
      }
    }

    if (currentChain.length >= 2) {
      result.push({ ...road, points: currentChain });
    }
  }

  return result;
}

const ROAD_TIER_PRIORITY: Record<RoadTier, number> = {
  highway: 4,
  secondary: 3,
  local: 2,
  footpath: 1,
};

/**
 * Removes or trims duplicate/parallel overlapping roads so highways, secondary streets,
 * map-direct ribbons, and predicted extensions never stack on top of one another.
 */
export function deduplicateOverlappingRoads(roads: StreetRoad[]): StreetRoad[] {
  if (roads.length <= 1) return roads;

  const sorted = [...roads].sort((a, b) => {
    const bridgeDiff = (b.isBridge ? 1 : 0) - (a.isBridge ? 1 : 0);
    if (bridgeDiff !== 0) return bridgeDiff;
    const tierDiff = ROAD_TIER_PRIORITY[b.tier] - ROAD_TIER_PRIORITY[a.tier];
    if (tierDiff !== 0) return tierDiff;
    return b.width - a.width;
  });

  const kept: StreetRoad[] = [];

  const isSampleOverlappingKept = (
    px: number,
    pz: number,
    dirX: number,
    dirZ: number,
    candWidth: number,
    candIsBridge: boolean,
  ): boolean => {
    for (let k = 0; k < kept.length; k++) {
      const kr = kept[k];
      if (kr.isBridge !== candIsBridge) continue;
      const threshold = Math.max(2.6, (kr.width + candWidth) * 0.42);
      for (let i = 1; i < kr.points.length; i++) {
        const [ax, az] = kr.points[i - 1];
        const [bx, bz] = kr.points[i];
        const pad = threshold + 1;
        if (
          px < Math.min(ax, bx) - pad ||
          px > Math.max(ax, bx) + pad ||
          pz < Math.min(az, bz) - pad ||
          pz > Math.max(az, bz) + pad
        ) {
          continue;
        }
        const sdx = bx - ax;
        const sdz = bz - az;
        const sLenSq = sdx * sdx + sdz * sdz;
        if (sLenSq < 0.5) continue;
        const sLen = Math.sqrt(sLenSq);
        const t = Math.max(0, Math.min(1, ((px - ax) * sdx + (pz - az) * sdz) / sLenSq));
        const cx = ax + t * sdx;
        const cz = az + t * sdz;
        if (Math.hypot(px - cx, pz - cz) <= threshold) {
          const kDirX = sdx / sLen;
          const kDirZ = sdz / sLen;
          const parallelDot = Math.abs(dirX * kDirX + dirZ * kDirZ);
          if (parallelDot >= 0.85) {
            return true;
          }
        }
      }
    }
    return false;
  };

  for (const road of sorted) {
    if (road.points.length < 2) continue;
    let currentChain: [number, number][] = [];

    for (let i = 0; i < road.points.length - 1; i++) {
      const [x0, z0] = road.points[i];
      const [x1, z1] = road.points[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.5) continue;
      const dirX = dx / segLen;
      const dirZ = dz / segLen;
      const subSteps = Math.max(1, Math.min(24, Math.ceil(segLen / 7.0)));

      for (let s = 0; s <= subSteps; s++) {
        if (i > 0 && s === 0) continue;
        const frac = s / subSteps;
        const px = x0 + dx * frac;
        const pz = z0 + dz * frac;
        const overlaps = isSampleOverlappingKept(px, pz, dirX, dirZ, road.width, road.isBridge);

        if (!overlaps) {
          if (currentChain.length === 0) {
            currentChain.push([px, pz]);
          } else {
            const last = currentChain[currentChain.length - 1];
            if (Math.hypot(px - last[0], pz - last[1]) >= 2.0 || s === subSteps) {
              currentChain.push([px, pz]);
            }
          }
        } else {
          if (currentChain.length >= 2) {
            kept.push({ ...road, points: currentChain });
          }
          currentChain = [];
        }
      }
    }

    if (currentChain.length >= 2) {
      // Drop tiny residual fragments (< 5.5m) that would just look like clutter beside another street
      let totalLen = 0;
      for (let i = 1; i < currentChain.length; i++) {
        totalLen += Math.hypot(
          currentChain[i][0] - currentChain[i - 1][0],
          currentChain[i][1] - currentChain[i - 1][1],
        );
      }
      if (totalLen >= 5.5) {
        kept.push({ ...road, points: currentChain });
      }
    }
  }

  return kept;
}

/**
 * Clips walls, fences, hedges, and borders wherever they cross drivable road corridors
 * so compound fences never stretch across an active road or trap vehicles.
 */
export function clipBordersOutOfRoads(borders: StreetBorder[], roads: StreetRoad[]): StreetBorder[] {
  if (borders.length === 0 || roads.length === 0) return borders;
  const drivableRoads = roads.filter((r) => !r.isBridge && r.points.length >= 2);
  if (drivableRoads.length === 0) return borders;

  const isInsideAnyRoadCorridor = (px: number, pz: number): boolean => {
    for (const r of drivableRoads) {
      const clearDist = r.width * 0.5 + (r.tier === 'footpath' ? 0.85 : 1.55);
      for (let i = 1; i < r.points.length; i++) {
        const [x0, z0] = r.points[i - 1];
        const [x1, z1] = r.points[i];
        if (
          px < Math.min(x0, x1) - clearDist ||
          px > Math.max(x0, x1) + clearDist ||
          pz < Math.min(z0, z1) - clearDist ||
          pz > Math.max(z0, z1) + clearDist
        ) {
          continue;
        }
        const hit = closestPointOnRoadSegment(px, pz, x0, z0, x1, z1);
        if (hit.dist < clearDist) return true;
      }
    }
    return false;
  };

  const out: StreetBorder[] = [];
  for (const border of borders) {
    if (border.points.length < 2) continue;
    let chain: [number, number][] = [];

    for (let i = 0; i < border.points.length - 1; i++) {
      const [x0, z0] = border.points[i];
      const [x1, z1] = border.points[i + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 0.4) continue;
      const steps = Math.max(1, Math.min(32, Math.ceil(segLen / 3.0)));
      for (let s = 0; s <= steps; s++) {
        if (i > 0 && s === 0) continue;
        const frac = s / steps;
        const px = x0 + (x1 - x0) * frac;
        const pz = z0 + (z1 - z0) * frac;
        if (!isInsideAnyRoadCorridor(px, pz)) {
          if (chain.length === 0) {
            chain.push([px, pz]);
          } else {
            const last = chain[chain.length - 1];
            if (Math.hypot(px - last[0], pz - last[1]) >= 1.4 || s === steps) {
              chain.push([px, pz]);
            }
          }
        } else {
          if (chain.length >= 2) {
            out.push({ ...border, points: chain });
          }
          chain = [];
        }
      }
    }
    if (chain.length >= 2) {
      out.push({ ...border, points: chain });
    }
  }
  return out;
}

/**
 * Predicts and extends road continuation ahead along the car's heading/active road,
 * adding verge grass/tree points outside water and building footprints so the path ahead never stops abruptly.
 */
function pointHitsWaterOrBuilding(
  x: number,
  z: number,
  elevation: ElevationField,
  waterways: StreetWaterway[],
  polygons: StreetPolygon[],
): boolean {
  if (elevation.isCoastal && elevation.sampleRawElevation(x, z) <= 0.45) return true;
  for (const ww of waterways) {
    for (let i = 1; i < ww.points.length; i++) {
      const [x0, z0] = ww.points[i - 1];
      const [x1, z1] = ww.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / lenSq));
      if (Math.hypot(x - (x0 + t * dx), z - (z0 + t * dz)) < ww.width * 0.65 + 3) return true;
    }
  }
  for (const p of polygons) {
    if (p.kind === 'water' && p.points.length >= 3 && pointInPolygon(x, z, p.points)) return true;
  }
  return false;
}

export function predictAndExtendAheadRoads(
  data: StreetWorldData,
  elevation: ElevationField,
  driveHint?: DriveAheadHint,
): StreetWorldData {
  const limit = elevation.halfExtent - 30;
  const newRoads: StreetRoad[] = [];
  const extraTrees: [number, number][] = [];

  // 1. Extend any Overpass highway/secondary road clipped near the ~460m query bbox out to terrain edge
  if (data.source === 'overpass') {
    let boundaryExtCount = 0;
    for (const r of data.roads) {
      if (boundaryExtCount >= 4) break;
      if (r.isBridge || (r.tier !== 'highway' && r.tier !== 'secondary') || r.points.length < 2) continue;
      for (const isEnd of [false, true]) {
        const tip = isEnd ? r.points[r.points.length - 1] : r.points[0];
        const adj = isEnd ? r.points[r.points.length - 2] : r.points[1];
        const radial = Math.hypot(tip[0], tip[1]);
        if (radial < 360 || radial > limit - 45) continue;

        const segDx = tip[0] - adj[0];
        const segDz = tip[1] - adj[1];
        const segLen = Math.hypot(segDx, segDz) || 1;
        const dirX = segDx / segLen;
        const dirZ = segDz / segLen;
        // Only extend outward away from chunk center
        if (tip[0] * dirX + tip[1] * dirZ <= 0) continue;

        const pts: [number, number][] = [tip];
        const nx = -dirZ;
        const nz = dirX;
        for (let d = 28; d <= 240; d += 28) {
          const px = tip[0] + dirX * d;
          const pz = tip[1] + dirZ * d;
          if (Math.abs(px) > limit || Math.abs(pz) > limit) break;
          if (pointHitsWaterOrBuilding(px, pz, elevation, data.waterways, data.polygons)) break;
          pts.push([px, pz]);
          const pad = r.width * 0.5 + 5.2;
          extraTrees.push([px + nx * pad, pz + nz * pad], [px - nx * pad, pz - nz * pad]);
        }
        if (pts.length >= 2) {
          newRoads.push({ points: pts, tier: r.tier, width: r.width, isBridge: false });
          boundaryExtCount += 1;
          break;
        }
      }
    }
  }

  // 2. Predictive road continuation directly ahead along current road / car heading
  if (driveHint?.active) {
    const fwdX = -Math.sin(driveHint.heading);
    const fwdZ = -Math.cos(driveHint.heading);

    let bestRoad: StreetRoad | null = null;
    let bestDist = Infinity;
    let bestTier: RoadTier = 'secondary';
    let bestWidth = 6.8;

    for (const r of data.roads) {
      if (r.tier === 'footpath' || r.points.length < 2) continue;
      for (let i = 1; i < r.points.length; i++) {
        const [x0, z0] = r.points[i - 1];
        const [x1, z1] = r.points[i];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const lenSq = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((driveHint.localX - x0) * dx + (driveHint.localZ - z0) * dz) / lenSq));
        const px = x0 + t * dx;
        const pz = z0 + t * dz;
        const d = Math.hypot(driveHint.localX - px, driveHint.localZ - pz);
        if (d < 44 && d < bestDist) {
          bestDist = d;
          bestRoad = r;
          bestTier = r.tier;
          bestWidth = r.width;
        }
      }
    }

    let extStartX = driveHint.localX + fwdX * 14;
    let extStartZ = driveHint.localZ + fwdZ * 14;
    let dirX = fwdX;
    let dirZ = fwdZ;

    if (bestRoad) {
      const first = bestRoad.points[0];
      const last = bestRoad.points[bestRoad.points.length - 1];
      const fAhead = (first[0] - driveHint.localX) * fwdX + (first[1] - driveHint.localZ) * fwdZ;
      const lAhead = (last[0] - driveHint.localX) * fwdX + (last[1] - driveHint.localZ) * fwdZ;

      if (lAhead >= fAhead && bestRoad.points.length >= 2) {
        const prev = bestRoad.points[bestRoad.points.length - 2];
        const segDx = last[0] - prev[0];
        const segDz = last[1] - prev[1];
        const segLen = Math.hypot(segDx, segDz) || 1;
        if ((segDx * fwdX + segDz * fwdZ) / segLen > 0.35) {
          extStartX = last[0];
          extStartZ = last[1];
          dirX = segDx / segLen;
          dirZ = segDz / segLen;
        }
      } else if (fAhead > lAhead && bestRoad.points.length >= 2) {
        const next = bestRoad.points[1];
        const segDx = first[0] - next[0];
        const segDz = first[1] - next[1];
        const segLen = Math.hypot(segDx, segDz) || 1;
        if ((segDx * fwdX + segDz * fwdZ) / segLen > 0.35) {
          extStartX = first[0];
          extStartZ = first[1];
          dirX = segDx / segLen;
          dirZ = segDz / segLen;
        }
      }
    }

    const distToStart = Math.hypot(extStartX - driveHint.localX, extStartZ - driveHint.localZ);
    if (Math.max(Math.abs(extStartX), Math.abs(extStartZ)) <= limit - 40 && distToStart <= 290) {
      const extPts: [number, number][] = [[extStartX, extStartZ]];
      const nx = -dirZ;
      const nz = dirX;

      for (let d = 28; d <= 280; d += 28) {
        const px = extStartX + dirX * d;
        const pz = extStartZ + dirZ * d;
        if (Math.abs(px) > limit || Math.abs(pz) > limit) break;
        if (pointHitsWaterOrBuilding(px, pz, elevation, data.waterways, data.polygons)) break;

        const distFromRoad = nearestRoadSegmentDistance(px, pz, data.roads).dist;
        if (distFromRoad < Math.max(4.5, bestWidth * 0.8)) break;

        extPts.push([px, pz]);
        const treePad = bestWidth * 0.5 + 5.2;
        extraTrees.push([px + nx * treePad, pz + nz * treePad]);
        extraTrees.push([px - nx * treePad, pz - nz * treePad]);
      }

      if (extPts.length >= 2) {
        newRoads.push({
          points: extPts,
          tier: bestTier,
          width: bestWidth,
          isBridge: false,
        });
      }
    }
  }

  const combinedRoads = deduplicateOverlappingRoads(
    clipNonBridgeRoadsOutOfWater([...data.roads, ...newRoads], data.polygons, data.waterways, elevation),
  );
  const nextBuildings = data.buildings.map((b) => ({ ...b, points: [...b.points] }));
  if (newRoads.length > 0) {
    pushBuildingsClearOfRoads(nextBuildings, combinedRoads);
  }
  const nextBorders = clipBordersOutOfRoads(data.borders ?? [], combinedRoads);

  return {
    ...data,
    roads: combinedRoads,
    buildings: nextBuildings,
    borders: nextBorders,
    treePoints: extraTrees.length > 0 ? [...data.treePoints, ...extraTrees] : data.treePoints,
  };
}

export function invalidateOsmCacheAt(centerLat: number, centerLon: number): void {
  const key = cacheKey(centerLat, centerLon);
  liveOsmCache.delete(key);
  revalidatedOsmSessionKeys.delete(key);
  const rKey = `${Math.round(centerLat * 65)}:${Math.round(centerLon * 65)}`;
  reversePlaceCache.delete(rKey);
}

async function fetchReversePanchayatSign(
  centerLat: number,
  centerLon: number,
  region: RegionProfile,
): Promise<StreetPlaceSign | null> {
  if (!navigator.onLine) return null;
  const rKey = `${Math.round(centerLat * 65)}:${Math.round(centerLon * 65)}`;
  if (reversePlaceCache.has(rKey)) {
    return reversePlaceCache.get(rKey) ?? null;
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3200);
  try {
    const langParam = region.climate === 'tropical-kerala' ? 'ml,en' : 'en';
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${centerLat.toFixed(5)}&lon=${centerLon.toFixed(5)}&zoom=14&addressdetails=1&accept-language=${langParam}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      reversePlaceCache.set(rKey, null);
      return null;
    }
    const json = (await res.json()) as {
      name?: string;
      address?: Record<string, string>;
    };
    const addr = json.address || {};
    const rawPlace =
      addr.village ||
      addr.hamlet ||
      addr.suburb ||
      addr.town ||
      addr.municipality ||
      addr.city_district ||
      addr.city ||
      addr.county ||
      json.name;
    if (!rawPlace) {
      reversePlaceCache.set(rKey, null);
      return null;
    }

    let formatted = rawPlace.trim();
    const isPanchayat =
      Boolean(addr.village || addr.municipality) || /panchayat|municipality|പഞ്ചായത്ത്/i.test(formatted);
    if (region.climate === 'tropical-kerala' && addr.village && !/പഞ്ചായത്ത്|panchayat/i.test(formatted)) {
      const hasMalayalam = /[\u0D00-\u0D7F]/.test(formatted);
      formatted = hasMalayalam ? `${formatted} ഗ്രാമപഞ്ചായത്ത്` : `${formatted} Grama Panchayat`;
    }

    const sign: StreetPlaceSign = {
      name: formatted,
      x: 34,
      z: -48,
      isPanchayat,
    };
    reversePlaceCache.set(rKey, sign);
    return sign;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

function buildOverpassQueryForCenter(centerLat: number, centerLon: number, radiusMeters: number): string {
  const queryRadius = Math.min(radiusMeters, 460);
  const sw = localMetersToLatLon(-queryRadius, queryRadius, centerLat, centerLon);
  const ne = localMetersToLatLon(queryRadius, -queryRadius, centerLat, centerLon);
  const south = sw.lat.toFixed(6);
  const west = sw.lon.toFixed(6);
  const north = ne.lat.toFixed(6);
  const east = ne.lon.toFixed(6);
  return `[out:json][timeout:10][bbox:${south},${west},${north},${east}];(way["building"];node["amenity"];way["amenity"];node["shop"];way["shop"];node["office"];way["office"];way["aeroway"];node["aeroway"];node["historic"];way["historic"];node["tourism"];node["tourism"];node["place"];way["place"];way["highway"];way["railway"];node["railway"];way["natural"];way["waterway"];way["landuse"];way["leisure"];relation["building"];relation["natural"="water"];relation["aeroway"];node["natural"="tree"];);out body;>;out skel qt;`;
}

async function fetchRawOverpassText(
  centerLat: number,
  centerLon: number,
  radiusMeters: number,
  onStatus?: (message: string) => void,
  outerSignal?: AbortSignal,
): Promise<{ text: string; mirrorName: string } | null> {
  if (!navigator.onLine || outerSignal?.aborted) return null;

  const query = buildOverpassQueryForCenter(centerLat, centerLon, radiusMeters);
  const encodedBody = `data=${encodeURIComponent(query)}`;

  const runMirrorBatch = async (
    batch: { name: string; url: string }[],
    timeoutMs: number,
  ): Promise<{ text: string; mirrorName: string } | null> => {
    if (batch.length === 0 || outerSignal?.aborted) return null;
    const controllers: AbortController[] = [];
    const onOuter = () => {
      for (const c of controllers) {
        if (!c.signal.aborted) c.abort();
      }
    };
    outerSignal?.addEventListener('abort', onOuter, { once: true });
    try {
      const winner = await Promise.any(
        batch.map(async (mirror) => {
          const controller = new AbortController();
          controllers.push(controller);
          const timer = window.setTimeout(() => controller.abort(), timeoutMs);
          try {
            const response = await fetch(mirror.url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                Accept: '*/*',
              },
              body: encodedBody,
              signal: controller.signal,
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const text = await response.text();
            if (text.length <= 48 || !text.trimStart().startsWith('{') || !text.includes('"elements"')) {
              throw new Error('Invalid Overpass JSON');
            }
            return { text, mirrorName: mirror.name };
          } finally {
            window.clearTimeout(timer);
          }
        }),
      );
      for (const c of controllers) {
        if (!c.signal.aborted) c.abort();
      }
      return winner;
    } catch {
      return null;
    } finally {
      outerSignal?.removeEventListener('abort', onOuter);
    }
  };

  onStatus?.('Racing Overpass mirrors...');
  const fastBatch = await runMirrorBatch(OVERPASS_MIRRORS.slice(0, 4), 5200);
  if (fastBatch) return fastBatch;

  if (outerSignal?.aborted) return null;
  onStatus?.('Trying backup Overpass mirrors...');
  const backupBatch = await runMirrorBatch(OVERPASS_MIRRORS.slice(4), 6000);
  if (backupBatch) return backupBatch;

  if (outerSignal?.aborted) return null;

  // Fallback to official CORS-enabled OpenStreetMap v0.6 Map JSON API (smaller ~330m bbox)
  onStatus?.('Trying official OpenStreetMap API...');
  const osmController = new AbortController();
  const osmTimer = window.setTimeout(() => osmController.abort(), 9000);
  const onOuter = () => osmController.abort();
  outerSignal?.addEventListener('abort', onOuter, { once: true });
  try {
    const osmSw = localMetersToLatLon(-330, 330, centerLat, centerLon);
    const osmNe = localMetersToLatLon(330, -330, centerLat, centerLon);
    const bboxUrl = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${osmSw.lon.toFixed(6)},${osmSw.lat.toFixed(6)},${osmNe.lon.toFixed(6)},${osmNe.lat.toFixed(6)}`;
    const res = await fetch(bboxUrl, {
      headers: { Accept: 'application/json' },
      signal: osmController.signal,
    });
    clearTimeout(osmTimer);
    outerSignal?.removeEventListener('abort', onOuter);
    if (res.ok) {
      const text = await res.text();
      if (text.length > 48 && text.trimStart().startsWith('{') && text.includes('"elements"')) {
        return { text, mirrorName: 'api.openstreetmap.org' };
      }
    }
  } catch {
    clearTimeout(osmTimer);
    outerSignal?.removeEventListener('abort', onOuter);
  }

  return null;
}

/**
 * Phase 1 helper: downloads raw Overpass JSON text and persists directly into IndexedDB
 * with ZERO JSON.parse, Nominatim lookup, or 3D geometry building.
 */
export async function downloadRawOsmChunk(
  centerLat: number,
  centerLon: number,
  radiusMeters = 680,
  signal?: AbortSignal,
): Promise<number> {
  const key = cacheKey(centerLat, centerLon);
  const existingRaw = await readCachedRawOsm(key);
  if (existingRaw?.text) return existingRaw.text.length;
  const existingParsed = await readCachedOsmJson<StreetWorldData>(key);
  if (existingParsed && existingParsed.source === 'overpass') return 16384;

  const res = await fetchRawOverpassText(centerLat, centerLon, radiusMeters, undefined, signal);
  if (!res) return 0;

  return writeCachedRawOsm(
    key,
    {
      text: res.text,
      centerLat,
      centerLon,
      radiusMeters,
      mirrorName: res.mirrorName,
    },
    true,
  );
}

/**
 * Phase 2 helper: parses an already-downloaded raw OSM JSON payload from IndexedDB
 * purely locally (zero network fetches).
 */
export async function processCachedRawOsmChunk(
  centerLat: number,
  centerLon: number,
  region: RegionProfile,
): Promise<void> {
  const key = cacheKey(centerLat, centerLon);
  if (liveOsmCache.has(key)) return;
  const existingParsed = await readCachedOsmJson<StreetWorldData>(key);
  if (existingParsed && existingParsed.source === 'overpass') {
    liveOsmCache.set(key, existingParsed);
    return;
  }

  const rawRec = await readCachedRawOsm(key);
  if (!rawRec?.text) return;

  try {
    const json = JSON.parse(rawRec.text) as { elements?: OverpassElement[] };
    const elements = json.elements || [];
    if (elements.length < 3) return;
    const parsed = parseOverpassJson(
      elements,
      rawRec.centerLat,
      rawRec.centerLon,
      rawRec.radiusMeters,
      region,
      rawRec.mirrorName,
    );
    if (parsed.roads.length + parsed.buildings.length + parsed.waterways.length + parsed.aeroways.length >= 2) {
      liveOsmCache.set(key, parsed);
      await writeCachedOsmJson(key, parsed, true);
    }
  } catch {
    // Ignore malformed raw cache
  }
}

/**
 * Early high-altitude online pre-warm: fetches raw Overpass JSON silently in background
 * when zooming toward a region from orbit without blocking UI frames.
 */
export async function precacheOsmRawIfNeeded(
  centerLat: number,
  centerLon: number,
  radiusMeters = 680,
): Promise<void> {
  if (!navigator.onLine) return;
  const key = cacheKey(centerLat, centerLon);
  if (liveOsmCache.has(key) || inflightRawOsmKeys.has(key)) return;

  inflightRawOsmKeys.add(key);
  try {
    const existingRaw = await readCachedRawOsm(key);
    const existingParsed = await readCachedOsmJson<StreetWorldData>(key);
    if (existingRaw || existingParsed?.source === 'overpass') return;
    await downloadRawOsmChunk(centerLat, centerLon, radiusMeters);
  } finally {
    inflightRawOsmKeys.delete(key);
  }
}

/**
 * Silent background online refresh for cached areas: swaps in newer OSM data
 * only if the online snapshot brings more or fresher elements.
 */
export async function revalidateOsmInBackground(
  centerLat: number,
  centerLon: number,
  radiusMeters: number,
  region: RegionProfile,
  elevation: ElevationField,
  driveHint?: DriveAheadHint,
  onUpdated?: (freshData: StreetWorldData) => void,
): Promise<void> {
  if (!navigator.onLine) return;
  const key = cacheKey(centerLat, centerLon);
  if (revalidatedOsmSessionKeys.has(key)) return;
  revalidatedOsmSessionKeys.add(key);

  const res = await fetchRawOverpassText(centerLat, centerLon, radiusMeters);
  if (!res) return;

  try {
    const json = JSON.parse(res.text) as { elements?: OverpassElement[] };
    const elements = json.elements || [];
    if (elements.length < 3) return;
    const parsed = parseOverpassJson(elements, centerLat, centerLon, radiusMeters, region, res.mirrorName);
    if (parsed.roads.length + parsed.buildings.length + parsed.waterways.length + parsed.aeroways.length < 2) {
      return;
    }

    const prev = liveOsmCache.get(key);
    const prevScore = prev ? prev.buildings.length + prev.roads.length * 2 + prev.places.length : -1;
    const nextScore = parsed.buildings.length + parsed.roads.length * 2 + parsed.places.length;

    await writeCachedRawOsm(key, {
      text: res.text,
      centerLat,
      centerLon,
      radiusMeters,
      mirrorName: res.mirrorName,
    });
    liveOsmCache.set(key, parsed);
    await writeCachedOsmJson(key, parsed);

    if (onUpdated && (!prev || prev.source !== 'overpass' || nextScore !== prevScore)) {
      onUpdated(predictAndExtendAheadRoads(parsed, elevation, driveHint));
    }
  } catch {
    // Keep existing cached data untouched
  }
}

export async function fetchOsmStreetData(
  centerLat: number,
  centerLon: number,
  radiusMeters: number,
  region: RegionProfile,
  elevation: ElevationField,
  forceOffline = false,
  onStatus?: (message: string) => void,
  driveHint?: DriveAheadHint,
  onBackgroundUpdate?: (freshData: StreetWorldData) => void,
  mapDirectSeed?: StreetWorldData,
): Promise<StreetWorldData> {
  const key = cacheKey(centerLat, centerLon);
  const memCached = liveOsmCache.get(key);
  if (memCached) {
    pushBuildingsClearOfRoads(memCached.buildings, memCached.roads);
    onStatus?.(`Loaded cached live OSM (${memCached.sourceMirror || 'Overpass'})`);
    if (!forceOffline && navigator.onLine) {
      void revalidateOsmInBackground(centerLat, centerLon, radiusMeters, region, elevation, driveHint, onBackgroundUpdate);
    }
    return predictAndExtendAheadRoads(memCached, elevation, driveHint);
  }

  // 1. Check processed IndexedDB chunk first — instant offline/revisit display
  const diskCached = await readCachedOsmJson<StreetWorldData>(key);
  if (
    diskCached &&
    diskCached.roads &&
    (diskCached.source === 'overpass' || forceOffline || !navigator.onLine)
  ) {
    if (!diskCached.aeroways) diskCached.aeroways = [];
    if (!diskCached.railways) diskCached.railways = [];
    if (!diskCached.windmills) diskCached.windmills = [];
    if (!diskCached.borders) diskCached.borders = [];
    if (!diskCached.props) diskCached.props = [];
    pushBuildingsClearOfRoads(diskCached.buildings, diskCached.roads);
    if (diskCached.source === 'overpass') {
      liveOsmCache.set(key, diskCached);
    }
    onStatus?.(`Loaded browser-cached OSM (${diskCached.sourceMirror || 'Saved'})`);
    if (!forceOffline && navigator.onLine) {
      void revalidateOsmInBackground(centerLat, centerLon, radiusMeters, region, elevation, driveHint, onBackgroundUpdate);
    }
    return predictAndExtendAheadRoads(diskCached, elevation, driveHint);
  }

  // 2. Check Phase 1 raw Overpass payload in IndexedDB (if downloaded cleanly before Phase 2 parsed it)
  const rawCached = await readCachedRawOsm(key);
  if (rawCached?.text) {
    try {
      const json = JSON.parse(rawCached.text) as { elements?: OverpassElement[] };
      const elements = json.elements || [];
      if (elements.length >= 3) {
        const parsed = parseOverpassJson(
          elements,
          rawCached.centerLat,
          rawCached.centerLon,
          rawCached.radiusMeters,
          region,
          rawCached.mirrorName,
        );
        if (parsed.roads.length + parsed.buildings.length + parsed.waterways.length + parsed.aeroways.length >= 2) {
          liveOsmCache.set(key, parsed);
          void writeCachedOsmJson(key, parsed);
          onStatus?.(`Loaded raw-cached OSM (${rawCached.mirrorName})`);
          if (!forceOffline && navigator.onLine) {
            void revalidateOsmInBackground(centerLat, centerLon, radiusMeters, region, elevation, driveHint, onBackgroundUpdate);
          }
          return predictAndExtendAheadRoads(parsed, elevation, driveHint);
        }
      }
    } catch {
      // Proceed to network or direct map fallback
    }
  }

  if (forceOffline || !navigator.onLine) {
    if (mapDirectSeed && mapDirectSeed.roads.length >= 2) {
      onStatus?.('Offline · Direct Map Roads & Foliage');
      return predictAndExtendAheadRoads(mapDirectSeed, elevation, driveHint);
    }
    onStatus?.('Generating offline coordinate 3D world...');
    const proc = generateProceduralStreetWorld(centerLat, centerLon, radiusMeters, region, elevation);
    return predictAndExtendAheadRoads(proc, elevation, driveHint);
  }

  // Kick off fast non-blocking reverse geocoding in parallel so local Grama Panchayat / village names are ready
  const reversePromise = fetchReversePanchayatSign(centerLat, centerLon, region);

  const attachReversePlace = async (parsed: StreetWorldData): Promise<StreetWorldData> => {
    const hasPanchayat = parsed.places.some((p) => p.isPanchayat);
    if (!hasPanchayat) {
      const revSign = await reversePromise;
      if (revSign && !parsed.places.some((p) => p.name.toLowerCase() === revSign.name.toLowerCase())) {
        parsed.places.unshift(revSign);
      }
    }
    if (mapDirectSeed?.places.length) {
      for (const mp of mapDirectSeed.places) {
        if (!parsed.places.some((p) => p.name.toLowerCase() === mp.name.toLowerCase())) {
          parsed.places.push(mp);
        }
      }
    }
    return parsed;
  };

  const fetched = await fetchRawOverpassText(centerLat, centerLon, radiusMeters, onStatus);
  if (fetched) {
    try {
      const json = JSON.parse(fetched.text) as { elements?: OverpassElement[] };
      const elements = json.elements || [];
      if (elements.length >= 3) {
        revalidatedOsmSessionKeys.add(key);
        const parsed = await attachReversePlace(
          parseOverpassJson(elements, centerLat, centerLon, radiusMeters, region, fetched.mirrorName),
        );
        if (parsed.roads.length + parsed.buildings.length + parsed.waterways.length + parsed.aeroways.length >= 2) {
          liveOsmCache.set(key, parsed);
          void writeCachedRawOsm(key, {
            text: fetched.text,
            centerLat,
            centerLon,
            radiusMeters,
            mirrorName: fetched.mirrorName,
          });
          void writeCachedOsmJson(key, parsed);
          return predictAndExtendAheadRoads(parsed, elevation, driveHint);
        }
      }
    } catch {
      // Fallback
    }
  }

  // Preserve already-visible map-direct roads & places if Overpass is busy
  if (mapDirectSeed && mapDirectSeed.roads.length >= 2) {
    const enriched = await attachReversePlace({
      ...mapDirectSeed,
      places: [...mapDirectSeed.places],
    });
    onStatus?.('Map-Direct 3D Roads (Live OSM busy)');
    return predictAndExtendAheadRoads(enriched, elevation, driveHint);
  }

  // Seamless coordinate-seeded procedural fallback
  onStatus?.('Live OSM busy — switched to procedural 3D world');
  const proc = generateProceduralStreetWorld(centerLat, centerLon, radiusMeters, region, elevation);
  return predictAndExtendAheadRoads(proc, elevation, driveHint);
}

export async function precacheOsmChunk(
  centerLat: number,
  centerLon: number,
  region: RegionProfile,
  elevation: ElevationField,
): Promise<number> {
  const data = await fetchOsmStreetData(centerLat, centerLon, 680, region, elevation, false);
  try {
    const bytes = JSON.stringify(data).length;
    if (data.source !== 'overpass') {
      await writeCachedOsmJson(cacheKey(centerLat, centerLon), data);
    }
    return bytes;
  } catch {
    return 0;
  }
}

export function findNearbyLocationDetails(
  localX: number,
  localZ: number,
  data: StreetWorldData | null,
): { roadName: string | null; localityName: string | null } {
  if (!data) return { roadName: null, localityName: null };

  let bestNamedDist = Infinity;
  let bestNamedRoad: string | null = null;
  let bestAnyDist = Infinity;
  let bestAnyRoad: StreetRoad | null = null;

  for (const r of data.roads) {
    if (r.points.length < 2) continue;
    for (let i = 1; i < r.points.length; i++) {
      const [x0, z0] = r.points[i - 1];
      const [x1, z1] = r.points[i];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const lenSq = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((localX - x0) * dx + (localZ - z0) * dz) / lenSq));
      const px = x0 + t * dx;
      const pz = z0 + t * dz;
      const d = Math.hypot(localX - px, localZ - pz);
      if (d < bestAnyDist) {
        bestAnyDist = d;
        bestAnyRoad = r;
      }
      if (r.name && d < 55 && d < bestNamedDist) {
        bestNamedDist = d;
        bestNamedRoad = r.name;
      }
    }
  }

  let roadName: string | null = null;
  if (bestNamedRoad && (bestNamedDist <= 34 || bestNamedDist <= bestAnyDist + 12)) {
    roadName = bestNamedRoad;
  } else if (bestAnyRoad && bestAnyDist <= 32) {
    roadName =
      bestAnyRoad.name ||
      (bestAnyRoad.tier === 'highway'
        ? 'Main Highway'
        : bestAnyRoad.tier === 'secondary'
          ? 'Secondary Road'
          : bestAnyRoad.tier === 'footpath'
            ? 'Footpath / Lane'
            : 'Local Street');
  }

  let bestPlaceDist = Infinity;
  let localityName: string | null = null;
  for (const p of data.places) {
    const d = Math.hypot(localX - p.x, localZ - p.z);
    if (d < 620 && d < bestPlaceDist) {
      bestPlaceDist = d;
      localityName = p.localName && p.localName !== p.name ? `${p.name} (${p.localName})` : p.name;
    }
  }

  return { roadName, localityName };
}

/**
 * Blazing-fast parallel road-only Overpass query (~10x smaller payload than full world query).
 * Races the top 3 mirrors concurrently so roads, zebra crossings, traffic lights, and nearby
 * traffic appear almost instantly without blocking on buildings, POIs, or elevation tiles.
 */
export async function fetchFastOsmRoads(
  centerLat: number,
  centerLon: number,
  radiusMeters: number,
  region: RegionProfile,
  forceOffline = false,
): Promise<{
  roads: StreetRoad[];
  railways: StreetRailway[];
  waterways: StreetWaterway[];
  polygons: StreetPolygon[];
  mirrorName: string;
  centerLat: number;
  centerLon: number;
} | null> {
  if (forceOffline || typeof navigator === 'undefined' || !navigator.onLine) return null;

  const memCached = liveOsmCache.get(cacheKey(centerLat, centerLon));
  if (memCached && memCached.roads.length > 0) {
    return {
      roads: memCached.roads,
      railways: memCached.railways || [],
      waterways: memCached.waterways || [],
      polygons: memCached.polygons || [],
      mirrorName: memCached.sourceMirror || 'cache',
      centerLat: Number.isFinite(memCached.centerLat) ? memCached.centerLat : centerLat,
      centerLon: Number.isFinite(memCached.centerLon) ? memCached.centerLon : centerLon,
    };
  }

  const queryRadius = Math.min(radiusMeters, 580);
  const sw = localMetersToLatLon(-queryRadius, queryRadius, centerLat, centerLon);
  const ne = localMetersToLatLon(queryRadius, -queryRadius, centerLat, centerLon);
  const query = `[out:json][timeout:6][bbox:${sw.lat.toFixed(6)},${sw.lon.toFixed(6)},${ne.lat.toFixed(6)},${ne.lon.toFixed(6)}];(way["highway"]["highway"!~"footway|path|steps|cycleway|bridleway|pedestrian"];way["railway"]["railway"~"rail|light_rail|tram|subway|narrow_gauge|monorail"];way["waterway"]["waterway"~"river|canal|stream"];way["natural"~"water|coastline"];);out body;>;out skel qt;`;
  const encodedBody = `data=${encodeURIComponent(query)}`;

  const controllers: AbortController[] = [];
  const candidates = OVERPASS_MIRRORS.slice(0, 4);

  try {
    const winner = await Promise.any(
      candidates.map(async (mirror) => {
        const ctrl = new AbortController();
        controllers.push(ctrl);
        const timer = window.setTimeout(() => ctrl.abort(), 5000);
        try {
          const res = await fetch(mirror.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
              Accept: '*/*',
            },
            body: encodedBody,
            signal: ctrl.signal,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const text = await res.text();
          if (text.length < 48 || !text.includes('"elements"')) {
            throw new Error('Empty payload');
          }
          const json = JSON.parse(text) as { elements?: OverpassElement[] };
          const els = json.elements || [];
          if (els.length < 3) throw new Error('Too few elements');
          const parsed = parseOverpassJson(els, centerLat, centerLon, radiusMeters, region, mirror.name);
          if (parsed.roads.length === 0 && parsed.railways.length === 0 && parsed.waterways.length === 0) {
            throw new Error('No roads');
          }
          return {
            roads: parsed.roads,
            railways: parsed.railways,
            waterways: parsed.waterways,
            polygons: parsed.polygons,
            mirrorName: mirror.name,
            centerLat,
            centerLon,
          };
        } finally {
          window.clearTimeout(timer);
        }
      }),
    );
    // Abort slower losing requests immediately
    for (const c of controllers) {
      if (!c.signal.aborted) c.abort();
    }
    return winner;
  } catch {
    return null;
  }
}


