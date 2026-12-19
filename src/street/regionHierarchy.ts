export type RegionScopeLevel = 'ward' | 'district' | 'state' | 'country';

export interface HierarchyWardNode {
  id: string;
  name: string;
  localLabel?: string;
  lat: number;
  lon: number;
}

export interface HierarchyDistrictNode {
  id: string;
  name: string;
  lat: number;
  lon: number;
  wards: HierarchyWardNode[];
}

export interface HierarchyStateNode {
  id: string;
  name: string;
  lat: number;
  lon: number;
  districts: HierarchyDistrictNode[];
}

export interface HierarchyCountryNode {
  id: string;
  code: string;
  name: string;
  lat: number;
  lon: number;
  defaultPackMb: number;
  states: HierarchyStateNode[];
}

export interface DownloadEstimate {
  scopeLevel: RegionScopeLevel;
  estimatedFiles: number;
  packMb: number;
  sizeLabel: string;
  backgroundEtaLabel: string;
  liveEtaLabel: string;
}

export const GLOBAL_REGION_HIERARCHY: HierarchyCountryNode[] = [
  {
    id: 'country-in',
    code: 'in',
    name: 'India',
    lat: 10.85,
    lon: 76.27,
    defaultPackMb: 12,
    states: [
      {
        id: 'state-in-kl',
        name: 'Kerala',
        lat: 10.5276,
        lon: 76.2144,
        districts: [
          {
            id: 'dist-kl-tsr',
            name: 'Thrissur / Chavakkad Taluk',
            lat: 10.556,
            lon: 76.08,
            wards: [
              { id: 'ward-chavakkad', name: 'Chavakkad', localLabel: 'ചാവക്കാട്', lat: 10.591, lon: 76.021 },
              { id: 'ward-guruvayur', name: 'Guruvayur', localLabel: 'ഗുരുവായൂർ', lat: 10.595, lon: 76.041 },
              { id: 'ward-kadappuram', name: 'Kadappuram', localLabel: 'കടപ്പുറം', lat: 10.5424, lon: 76.0278 },
              { id: 'ward-vatanappally', name: 'Vatanappally', localLabel: 'വാടാനപ്പള്ളി', lat: 10.456, lon: 76.058 },
              { id: 'ward-thrissur', name: 'Thrissur Round', localLabel: 'തൃശ്ശൂർ', lat: 10.5276, lon: 76.2144 },
              { id: 'ward-kodungallur', name: 'Kodungallur', localLabel: 'കൊടുങ്ങല്ലൂർ', lat: 10.2233, lon: 76.197 },
            ],
          },
          {
            id: 'dist-kl-ekm',
            name: 'Ernakulam / Kochi Taluk',
            lat: 9.967,
            lon: 76.283,
            wards: [
              { id: 'ward-fort-kochi', name: 'Fort Kochi', localLabel: 'ഫോർട്ട് കൊച്ചി', lat: 9.9658, lon: 76.2421 },
              { id: 'ward-mg-road-kochi', name: 'Ernakulam MG Road', localLabel: 'എറണാകുളം', lat: 9.9746, lon: 76.282 },
              { id: 'ward-edappally', name: 'Edappally', localLabel: 'ഇടപ്പള്ളി', lat: 10.0261, lon: 76.3125 },
              { id: 'ward-aluva', name: 'Aluva', localLabel: 'ആലുവ', lat: 10.1004, lon: 76.357 },
            ],
          },
          {
            id: 'dist-kl-kkd',
            name: 'Kozhikode / Calicut',
            lat: 11.2588,
            lon: 75.7804,
            wards: [
              { id: 'ward-kkd-beach', name: 'Kozhikode Beach', localLabel: 'കോഴിക്കോട്', lat: 11.2588, lon: 75.768 },
              { id: 'ward-kappad', name: 'Kappad Coast', localLabel: 'കാപ്പാട്', lat: 11.387, lon: 75.718 },
              { id: 'ward-vatakara', name: 'Vatakara', localLabel: 'വടകര', lat: 11.598, lon: 75.591 },
            ],
          },
          {
            id: 'dist-kl-tvm',
            name: 'Thiruvananthapuram',
            lat: 8.5241,
            lon: 76.9366,
            wards: [
              { id: 'ward-tvm-eastfort', name: 'East Fort', localLabel: 'കിഴക്കേക്കോട്ട', lat: 8.4832, lon: 76.9436 },
              { id: 'ward-kovalam', name: 'Kovalam', localLabel: 'കോവളം', lat: 8.3988, lon: 76.9782 },
              { id: 'ward-technopark', name: 'Kazhakkoottam', localLabel: 'കഴക്കൂട്ടം', lat: 8.5639, lon: 76.8726 },
            ],
          },
        ],
      },
      {
        id: 'state-in-tn',
        name: 'Tamil Nadu',
        lat: 13.0827,
        lon: 80.2707,
        districts: [
          {
            id: 'dist-tn-chennai',
            name: 'Chennai Metro',
            lat: 13.0827,
            lon: 80.2707,
            wards: [
              { id: 'ward-tnagar', name: 'T. Nagar', lat: 13.0418, lon: 80.2341 },
              { id: 'ward-marina', name: 'Marina Beach', lat: 13.05, lon: 80.2824 },
            ],
          },
          {
            id: 'dist-tn-cbe',
            name: 'Coimbatore',
            lat: 11.0168,
            lon: 76.9558,
            wards: [
              { id: 'ward-rs-puram', name: 'R.S. Puram', lat: 11.0086, lon: 76.9516 },
              { id: 'ward-gandhipuram', name: 'Gandhipuram', lat: 11.0176, lon: 76.9674 },
            ],
          },
        ],
      },
      {
        id: 'state-in-ka',
        name: 'Karnataka',
        lat: 12.9716,
        lon: 77.5946,
        districts: [
          {
            id: 'dist-ka-blr',
            name: 'Bengaluru Urban',
            lat: 12.9716,
            lon: 77.5946,
            wards: [
              { id: 'ward-mg-blr', name: 'MG Road & Cubbon', lat: 12.9756, lon: 77.6066 },
              { id: 'ward-indiranagar', name: 'Indiranagar', lat: 12.9784, lon: 77.6408 },
            ],
          },
        ],
      },
      {
        id: 'state-in-mh',
        name: 'Maharashtra',
        lat: 19.076,
        lon: 72.8777,
        districts: [
          {
            id: 'dist-mh-bom',
            name: 'Mumbai City & Suburbs',
            lat: 19.076,
            lon: 72.8777,
            wards: [
              { id: 'ward-colaba', name: 'Colaba / Gateway', lat: 18.922, lon: 72.8347 },
              { id: 'ward-bandra', name: 'Bandra West', lat: 19.0596, lon: 72.8295 },
            ],
          },
        ],
      },
      {
        id: 'state-in-dl',
        name: 'Delhi NCR',
        lat: 28.6139,
        lon: 77.209,
        districts: [
          {
            id: 'dist-dl-new',
            name: 'New Delhi District',
            lat: 28.6139,
            lon: 77.209,
            wards: [
              { id: 'ward-cp-delhi', name: 'Connaught Place', lat: 28.6315, lon: 77.2167 },
              { id: 'ward-indiagate', name: 'India Gate', lat: 28.6129, lon: 77.2295 },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'country-us',
    code: 'us',
    name: 'United States',
    lat: 40.7128,
    lon: -74.006,
    defaultPackMb: 12,
    states: [
      {
        id: 'state-us-ny',
        name: 'New York',
        lat: 40.7128,
        lon: -74.006,
        districts: [
          {
            id: 'dist-us-nyc',
            name: 'New York City',
            lat: 40.758,
            lon: -73.9855,
            wards: [
              { id: 'ward-midtown-ny', name: 'Midtown Manhattan', lat: 40.7549, lon: -73.984 },
              { id: 'ward-brooklyn', name: 'Brooklyn Downtown', lat: 40.6928, lon: -73.9857 },
            ],
          },
        ],
      },
      {
        id: 'state-us-ca',
        name: 'California',
        lat: 34.0522,
        lon: -118.2437,
        districts: [
          {
            id: 'dist-us-la',
            name: 'Los Angeles County',
            lat: 34.0522,
            lon: -118.2437,
            wards: [
              { id: 'ward-santamonica', name: 'Santa Monica', lat: 34.0195, lon: -118.4912 },
              { id: 'ward-sf-embarcadero', name: 'San Francisco Bay', lat: 37.7955, lon: -122.3937 },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'country-gb',
    code: 'gb',
    name: 'United Kingdom',
    lat: 51.5074,
    lon: -0.1278,
    defaultPackMb: 10,
    states: [
      {
        id: 'state-gb-eng',
        name: 'England',
        lat: 51.5074,
        lon: -0.1278,
        districts: [
          {
            id: 'dist-gb-london',
            name: 'Greater London',
            lat: 51.5074,
            lon: -0.1278,
            wards: [
              { id: 'ward-westminster', name: 'Westminster', lat: 51.4975, lon: -0.1357 },
              { id: 'ward-greenwich', name: 'Greenwich', lat: 51.4826, lon: 0.0077 },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'country-jp',
    code: 'jp',
    name: 'Japan',
    lat: 35.6762,
    lon: 139.6503,
    defaultPackMb: 12,
    states: [
      {
        id: 'state-jp-tyo',
        name: 'Tokyo Prefecture',
        lat: 35.6895,
        lon: 139.6917,
        districts: [
          {
            id: 'dist-jp-shinjuku',
            name: 'Central Tokyo Wards',
            lat: 35.6938,
            lon: 139.7034,
            wards: [
              { id: 'ward-shinjuku', name: 'Shinjuku', lat: 35.6938, lon: 139.7034 },
              { id: 'ward-shibuya', name: 'Shibuya', lat: 35.6595, lon: 139.7004 },
            ],
          },
        ],
      },
      {
        id: 'state-jp-kn',
        name: 'Kanagawa',
        lat: 35.4437,
        lon: 139.638,
        districts: [
          {
            id: 'dist-jp-yokohama',
            name: 'Yokohama',
            lat: 35.4437,
            lon: 139.638,
            wards: [
              { id: 'ward-minatomirai', name: 'Minato Mirai', lat: 35.4563, lon: 139.6326 },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'country-ae',
    code: 'ae',
    name: 'United Arab Emirates',
    lat: 25.2048,
    lon: 55.2708,
    defaultPackMb: 10,
    states: [
      {
        id: 'state-ae-dxb',
        name: 'Dubai',
        lat: 25.2048,
        lon: 55.2708,
        districts: [
          {
            id: 'dist-ae-dxb-cent',
            name: 'Dubai Urban Core',
            lat: 25.1972,
            lon: 55.2744,
            wards: [
              { id: 'ward-dxb-downtown', name: 'Downtown Dubai', lat: 25.1972, lon: 55.2744 },
              { id: 'ward-dxb-marina', name: 'Dubai Marina', lat: 25.0805, lon: 55.1403 },
            ],
          },
        ],
      },
      {
        id: 'state-ae-auh',
        name: 'Abu Dhabi',
        lat: 24.4539,
        lon: 54.3773,
        districts: [
          {
            id: 'dist-ae-auh-c',
            name: 'Abu Dhabi Capital',
            lat: 24.4764,
            lon: 54.3705,
            wards: [
              { id: 'ward-auh-corniche', name: 'Corniche', lat: 24.4764, lon: 54.3422 },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'country-fr',
    code: 'fr',
    name: 'France',
    lat: 48.8566,
    lon: 2.3522,
    defaultPackMb: 10,
    states: [
      {
        id: 'state-fr-idf',
        name: 'Île-de-France',
        lat: 48.8566,
        lon: 2.3522,
        districts: [
          {
            id: 'dist-fr-paris',
            name: 'Paris',
            lat: 48.8566,
            lon: 2.3522,
            wards: [
              { id: 'ward-paris-champs', name: 'Champs-Élysées', lat: 48.8698, lon: 2.3078 },
              { id: 'ward-ladefense', name: 'La Défense', lat: 48.8918, lon: 2.2384 },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'country-th',
    code: 'th',
    name: 'Thailand',
    lat: 13.7563,
    lon: 100.5018,
    defaultPackMb: 10,
    states: [
      {
        id: 'state-th-bkk',
        name: 'Bangkok',
        lat: 13.7563,
        lon: 100.5018,
        districts: [
          {
            id: 'dist-th-siam',
            name: 'Pathum Wan / Siam',
            lat: 13.746,
            lon: 100.534,
            wards: [
              { id: 'ward-siam', name: 'Siam Square', lat: 13.7445, lon: 100.533 },
              { id: 'ward-silom', name: 'Silom', lat: 13.7262, lon: 100.5236 },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'country-au',
    code: 'au',
    name: 'Australia',
    lat: -33.8688,
    lon: 151.2093,
    defaultPackMb: 10,
    states: [
      {
        id: 'state-au-nsw',
        name: 'New South Wales',
        lat: -33.8688,
        lon: 151.2093,
        districts: [
          {
            id: 'dist-au-syd',
            name: 'Sydney',
            lat: -33.8688,
            lon: 151.2093,
            wards: [
              { id: 'ward-syd-cbd', name: 'Sydney Harbour / CBD', lat: -33.8587, lon: 151.214 },
              { id: 'ward-bondi', name: 'Bondi Beach', lat: -33.8915, lon: 151.2767 },
            ],
          },
        ],
      },
    ],
  },
];

export function estimateRegionDownload(scopeLevel: RegionScopeLevel, packMb: number): DownloadEstimate {
  const effectiveMb =
    scopeLevel === 'country'
      ? Math.max(packMb, 12)
      : scopeLevel === 'state'
        ? Math.max(packMb, 10)
        : scopeLevel === 'district'
          ? Math.max(packMb, 6)
          : packMb;

  // Approximate count of map tiles + Terrarium DEM tiles + Overpass JSON sectors
  const estimatedFiles =
    scopeLevel === 'country'
      ? 145
      : scopeLevel === 'state'
        ? 110
        : scopeLevel === 'district'
          ? 76
          : Math.max(38, Math.round(effectiveMb * 9.5));

  const sizeLabel = `${effectiveMb} MB`;
  const backgroundEtaLabel =
    effectiveMb >= 10 ? '~28–55 sec (throttled background)' : '~15–30 sec (throttled background)';
  const liveEtaLabel = '~3–6 sec (fast live stream on zoom)';

  return {
    scopeLevel,
    estimatedFiles,
    packMb: effectiveMb,
    sizeLabel,
    backgroundEtaLabel,
    liveEtaLabel,
  };
}

export interface SubdivisionSearchResult {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  scopeLevel: RegionScopeLevel;
}

export async function searchAdminSubdivisions(
  query: string,
  countryCode?: string,
): Promise<SubdivisionSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const params = new URLSearchParams({
    format: 'jsonv2',
    q,
    limit: '8',
    addressdetails: '1',
  });
  if (countryCode) {
    params.set('countrycodes', countryCode.toLowerCase());
  }
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return [];
  const items = (await res.json()) as {
    place_id: number;
    display_name: string;
    lat: string;
    lon: string;
    type?: string;
    addresstype?: string;
  }[];
  return items.map((item) => {
    const parts = item.display_name.split(',');
    const shortTitle = parts[0]?.trim() || item.display_name;
    const sub = parts.slice(1, 4).join(', ').trim();
    const t = (item.addresstype || item.type || '').toLowerCase();
    const scopeLevel: RegionScopeLevel =
      t === 'country'
        ? 'country'
        : t === 'state' || t === 'province'
          ? 'state'
          : t === 'county' || t === 'state_district' || t === 'city'
            ? 'district'
            : 'ward';
    return {
      id: `nom-${item.place_id}`,
      name: shortTitle,
      subtitle: sub || 'OpenStreetMap Place',
      lat: Number(item.lat),
      lon: Number(item.lon),
      scopeLevel,
    };
  });
}
