import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Globe2,
  MapPin,
  Navigation,
  Search,
  X,
} from 'lucide-react';
import type { RegionPackOption } from '../street/offlineCache';
import {
  estimateRegionDownload,
  GLOBAL_REGION_HIERARCHY,
  HierarchyCountryNode,
  HierarchyDistrictNode,
  HierarchyStateNode,
  RegionScopeLevel,
  searchAdminSubdivisions,
  SubdivisionSearchResult,
} from '../street/regionHierarchy';

interface SelectedSpot {
  id: string;
  name: string;
  localLabel?: string;
  country: string;
  lat: number;
  lon: number;
  scopeLevel: RegionScopeLevel;
  defaultPackMb: number;
}

interface LocationPickerModalProps {
  isAir: boolean;
  onSelectAndDrive: (spot: {
    lat: number;
    lon: number;
    label: string;
    localLabel?: string;
    scopeLevel: RegionScopeLevel;
  }) => void;
  onDownloadAndDrive: (
    location: RegionPackOption,
    packMb: number,
    scopeLevel: RegionScopeLevel,
  ) => void;
  onOpenWorldMap: () => void;
  onClose: () => void;
}

function buildPackOption(spot: SelectedSpot): RegionPackOption {
  return {
    id: `pick-${spot.id}`,
    name: spot.name,
    localLabel: spot.localLabel,
    country: spot.country,
    lat: spot.lat,
    lon: spot.lon,
    altitudeRatio:
      spot.scopeLevel === 'country'
        ? 0.00018
        : spot.scopeLevel === 'state'
          ? 0.00009
          : 0.000016,
  };
}

export default function LocationPickerModal({
  isAir,
  onSelectAndDrive,
  onDownloadAndDrive,
  onOpenWorldMap,
  onClose,
}: LocationPickerModalProps) {
  const [selectedCountry, setSelectedCountry] = useState<HierarchyCountryNode | null>(null);
  const [selectedState, setSelectedState] = useState<HierarchyStateNode | null>(null);
  const [selectedDistrict, setSelectedDistrict] = useState<HierarchyDistrictNode | null>(null);
  const [customSpot, setCustomSpot] = useState<SelectedSpot | null>(null);

  const [query, setQuery] = useState('');
  const [remoteResults, setRemoteResults] = useState<SubdivisionSearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const stepLevel: 'country' | 'state' | 'district' | 'place' = !selectedCountry
    ? 'country'
    : !selectedState
      ? 'state'
      : !selectedDistrict
        ? 'district'
        : 'place';

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      const searchStr =
        selectedState && selectedCountry
          ? `${q}, ${selectedState.name}`
          : q;
      void searchAdminSubdivisions(searchStr, selectedCountry?.code)
        .then((items) => {
          if (!cancelled) {
            setRemoteResults(items);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRemoteResults([]);
            setSearching(false);
          }
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, selectedCountry, selectedState]);

  const activeSpot = useMemo<SelectedSpot | null>(() => {
    if (customSpot) return customSpot;
    if (selectedDistrict && selectedState && selectedCountry) {
      return {
        id: selectedDistrict.id,
        name: selectedDistrict.name,
        country: selectedCountry.name,
        lat: selectedDistrict.lat,
        lon: selectedDistrict.lon,
        scopeLevel: 'district',
        defaultPackMb: 8,
      };
    }
    if (selectedState && selectedCountry) {
      return {
        id: selectedState.id,
        name: selectedState.name,
        country: selectedCountry.name,
        lat: selectedState.lat,
        lon: selectedState.lon,
        scopeLevel: 'state',
        defaultPackMb: 10,
      };
    }
    if (selectedCountry) {
      return {
        id: selectedCountry.id,
        name: selectedCountry.name,
        country: selectedCountry.name,
        lat: selectedCountry.lat,
        lon: selectedCountry.lon,
        scopeLevel: 'country',
        defaultPackMb: selectedCountry.defaultPackMb,
      };
    }
    return null;
  }, [customSpot, selectedCountry, selectedState, selectedDistrict]);

  const downloadEst = activeSpot
    ? estimateRegionDownload(activeSpot.scopeLevel, activeSpot.defaultPackMb)
    : null;

  const filteredCountries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return GLOBAL_REGION_HIERARCHY;
    return GLOBAL_REGION_HIERARCHY.filter((c) => c.name.toLowerCase().includes(q));
  }, [query]);

  const filteredStates = useMemo(() => {
    if (!selectedCountry) return [];
    const q = query.trim().toLowerCase();
    if (!q) return selectedCountry.states;
    return selectedCountry.states.filter((s) => s.name.toLowerCase().includes(q));
  }, [selectedCountry, query]);

  const filteredDistricts = useMemo(() => {
    if (!selectedState) return [];
    const q = query.trim().toLowerCase();
    if (!q) return selectedState.districts;
    return selectedState.districts.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.wards.some((w) => w.name.toLowerCase().includes(q)),
    );
  }, [selectedState, query]);

  const filteredWards = useMemo(() => {
    if (!selectedDistrict) return [];
    const q = query.trim().toLowerCase();
    if (!q) return selectedDistrict.wards;
    return selectedDistrict.wards.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        (w.localLabel && w.localLabel.toLowerCase().includes(q)),
    );
  }, [selectedDistrict, query]);

  const handleBack = () => {
    setQuery('');
    setCustomSpot(null);
    if (selectedDistrict) {
      setSelectedDistrict(null);
    } else if (selectedState) {
      setSelectedState(null);
    } else if (selectedCountry) {
      setSelectedCountry(null);
    } else {
      onClose();
    }
  };

  const handleGoDrive = (spot: SelectedSpot) => {
    onSelectAndDrive({
      lat: spot.lat,
      lon: spot.lon,
      label: spot.name,
      localLabel: spot.localLabel,
      scopeLevel: spot.scopeLevel,
    });
    onClose();
  };

  const handleDownloadClick = (spot: SelectedSpot) => {
    const est = estimateRegionDownload(spot.scopeLevel, spot.defaultPackMb);
    onDownloadAndDrive(buildPackOption(spot), est.packMb, spot.scopeLevel);
    onClose();
  };

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#060913]/85 p-2 sm:p-4">
      <div className="relative flex flex-col w-full max-w-md max-h-[90dvh] rounded-2xl border border-white/15 bg-[#0a101f] shadow-2xl overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-3.5 py-3 border-b border-white/10 bg-[#0d1527] space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {selectedCountry && (
                <button
                  type="button"
                  onClick={handleBack}
                  aria-label="Go back"
                  className="h-8 w-8 rounded-lg border border-white/10 bg-[#060913] text-slate-300 hover:text-white flex items-center justify-center shrink-0"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                  <MapPin className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">Choose Your Location</span>
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  {stepLevel === 'country'
                    ? 'Step 1: Select Country'
                    : stepLevel === 'state'
                      ? `Step 2: Select State / Region in ${selectedCountry?.name}`
                      : stepLevel === 'district'
                        ? `Step 3: Select District / City in ${selectedState?.name}`
                        : `Step 4: Select Specific Place in ${selectedDistrict?.name}`}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close location picker"
              className="h-8 w-8 rounded-lg border border-white/10 bg-[#060913] text-slate-300 hover:text-white flex items-center justify-center shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Search box */}
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCustomSpot(null);
              }}
              placeholder={
                stepLevel === 'country'
                  ? 'Search country or any place...'
                  : stepLevel === 'state'
                    ? `Search state or town in ${selectedCountry?.name}...`
                    : `Search town, village or street...`
              }
              className="h-10 w-full rounded-xl border border-white/15 bg-[#060913] pl-9 pr-8 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Step List */}
        <div className="flex-1 overflow-y-auto thin-scroll p-2.5 space-y-1.5 min-h-[160px]">
          {stepLevel === 'country' &&
            filteredCountries.map((country) => (
              <button
                key={country.id}
                type="button"
                onClick={() => {
                  setSelectedCountry(country);
                  setSelectedState(null);
                  setSelectedDistrict(null);
                  setCustomSpot(null);
                  setQuery('');
                }}
                className="w-full rounded-xl border border-white/10 bg-[#0d1527]/80 hover:border-emerald-400/55 hover:bg-[#13203b] px-3 py-2.5 flex items-center justify-between gap-2 text-left transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">{country.name}</div>
                  <div className="text-[10px] text-slate-400">
                    {country.states.length} preset region{country.states.length === 1 ? '' : 's'} · search any town
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>
            ))}

          {stepLevel === 'state' &&
            filteredStates.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setSelectedState(st);
                  setSelectedDistrict(null);
                  setCustomSpot(null);
                  setQuery('');
                }}
                className="w-full rounded-xl border border-white/10 bg-[#0d1527]/80 hover:border-emerald-400/55 hover:bg-[#13203b] px-3 py-2.5 flex items-center justify-between gap-2 text-left transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">{st.name}</div>
                  <div className="text-[10px] text-slate-400">
                    {st.districts.length} district{st.districts.length === 1 ? '' : 's'} / cities
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>
            ))}

          {stepLevel === 'district' &&
            filteredDistricts.map((dist) => (
              <button
                key={dist.id}
                type="button"
                onClick={() => {
                  setSelectedDistrict(dist);
                  setCustomSpot(null);
                  setQuery('');
                }}
                className="w-full rounded-xl border border-white/10 bg-[#0d1527]/80 hover:border-emerald-400/55 hover:bg-[#13203b] px-3 py-2.5 flex items-center justify-between gap-2 text-left transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">{dist.name}</div>
                  <div className="text-[10px] text-slate-400">
                    {dist.wards.length} local place{dist.wards.length === 1 ? '' : 's'}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
              </button>
            ))}

          {stepLevel === 'place' &&
            filteredWards.map((ward) => {
              const spot: SelectedSpot = {
                id: ward.id,
                name: ward.name,
                localLabel: ward.localLabel,
                country: selectedCountry?.name || 'Earth',
                lat: ward.lat,
                lon: ward.lon,
                scopeLevel: 'ward',
                defaultPackMb: 6,
              };
              const isSelected = customSpot?.id === ward.id;
              return (
                <button
                  key={ward.id}
                  type="button"
                  onClick={() => setCustomSpot(spot)}
                  className={`w-full rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-left transition-colors ${
                    isSelected
                      ? 'border-emerald-400 bg-emerald-500/15'
                      : 'border-white/10 bg-[#0d1527]/80 hover:border-emerald-400/55 hover:bg-[#13203b]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">
                      {ward.name}
                      {ward.localLabel ? ` · ${ward.localLabel}` : ''}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {selectedDistrict?.name}, {selectedState?.name}
                    </div>
                  </div>
                  <Navigation className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                </button>
              );
            })}

          {/* Live OpenStreetMap Search Results (works at ANY step for specific towns/villages worldwide) */}
          {query.trim().length >= 2 && (
            <div className="pt-1.5 space-y-1">
              <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                {searching ? 'Searching OpenStreetMap...' : 'Search Results (Exact Place)'}
              </div>
              {remoteResults.map((item) => {
                const spot: SelectedSpot = {
                  id: item.id,
                  name: item.name,
                  country: selectedCountry?.name || 'Earth',
                  lat: item.lat,
                  lon: item.lon,
                  scopeLevel: item.scopeLevel,
                  defaultPackMb: item.scopeLevel === 'country' ? 12 : item.scopeLevel === 'state' ? 10 : 6,
                };
                const isSelected = customSpot?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCustomSpot(spot)}
                    className={`w-full rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                      isSelected
                        ? 'border-sky-400 bg-sky-500/20'
                        : 'border-white/10 bg-[#060913] hover:border-sky-400/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">{item.subtitle}</div>
                    </div>
                    <span className="text-[9px] font-bold uppercase text-sky-300 shrink-0">
                      Select
                    </span>
                  </button>
                );
              })}
              {!searching && remoteResults.length === 0 && (
                <div className="px-2 py-2 text-[11px] text-slate-400 text-center">
                  No extra online matches found.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer: Drive Now OR Optional Download for Faster Loading */}
        <div className="p-3 border-t border-white/10 bg-[#0d1527] space-y-2 shrink-0">
          {activeSpot && downloadEst ? (
            <>
              <div className="rounded-xl border border-sky-400/30 bg-sky-500/10 px-2.5 py-2 space-y-0.5">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-white">
                  <span className="truncate">{activeSpot.name}</span>
                  <span className="text-[10px] font-mono-tabular text-sky-300 shrink-0">
                    ~{downloadEst.sizeLabel}
                  </span>
                </div>
                <p className="text-[10px] leading-snug text-slate-300">
                  Optional: download this area pack so maps, roads &amp; trees load much faster.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadClick(activeSpot)}
                  className="flex-1 h-10 rounded-xl border border-sky-400/55 bg-[#060913] px-2.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/20 flex items-center justify-center gap-1.5"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Download &amp; {isAir ? 'Fly' : 'Drive'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleGoDrive(activeSpot)}
                  className="flex-1 h-10 rounded-xl bg-emerald-500 px-3 text-xs font-bold text-slate-950 hover:bg-emerald-400 flex items-center justify-center gap-1.5"
                >
                  <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{isAir ? 'Fly Here' : 'Drive Here'}</span>
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenWorldMap();
              }}
              className="w-full h-10 rounded-xl border border-white/15 bg-[#060913] text-xs font-semibold text-slate-200 hover:text-white flex items-center justify-center gap-1.5"
            >
              <Globe2 className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
              <span>Or pick directly on World Map</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
