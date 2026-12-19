import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Globe2, LocateFixed, MapPin, Minus, Navigation, Plus, Search, Trash2, X } from 'lucide-react';
import { LANDMARK_PRESETS, OsmLayerConfig, resolveTileUrl } from '../globe/osmLayers';
import { latDegToMercatorY } from '../globe/projection';
import type { GeoNavDestination } from '../street/missionTypes';

interface WorldNavModalProps {
  activeLayer: OsmLayerConfig;
  playerLat: number;
  playerLon: number;
  isAir: boolean;
  activeDestination: GeoNavDestination | null;
  onNavigateTo: (dest: GeoNavDestination) => void;
  onClearDestination: () => void;
  onPickOnGlobe: () => void;
  onClose: () => void;
}

interface SearchPlaceItem {
  id: string;
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
}

function mercatorYToLatDeg(yNorm: number): number {
  const n = Math.PI - 2 * Math.PI * yNorm;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat * 0.5) * Math.sin(dLat * 0.5) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon * 0.5) *
      Math.sin(dLon * 0.5);
  return r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDist(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 10) return `${km.toFixed(2)} km`;
  return `${Math.round(km)} km`;
}

export default function WorldNavModal({
  activeLayer,
  playerLat,
  playerLon,
  isAir,
  activeDestination,
  onNavigateTo,
  onClearDestination,
  onPickOnGlobe,
  onClose,
}: WorldNavModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tileCacheRef = useRef<Map<string, HTMLImageElement | 'loading' | 'err'>>(new Map());
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, lastX: 0, lastY: 0 });

  const [viewCenter, setViewCenter] = useState<{ lat: number; lon: number }>({
    lat: activeDestination?.lat ?? playerLat,
    lon: activeDestination?.lon ?? playerLon,
  });
  const [zoom, setZoom] = useState<number>(activeDestination ? 10 : 12);
  const [draftPin, setDraftPin] = useState<GeoNavDestination | null>(activeDestination);
  const [routePreview, setRoutePreview] = useState<[number, number][]>([]);
  const [query, setQuery] = useState('');
  const [remoteResults, setRemoteResults] = useState<SearchPlaceItem[]>([]);
  const [searching, setSearching] = useState(false);

  const viewRef = useRef({ lat: viewCenter.lat, lon: viewCenter.lon, zoom, draftPin, routePreview });
  viewRef.current = { lat: viewCenter.lat, lon: viewCenter.lon, zoom, draftPin, routePreview };

  useEffect(() => {
    tileCacheRef.current.clear();
  }, [activeLayer.id]);

  // Real Nominatim place search (debounced)
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(q)}`,
          { signal: ctrl.signal, headers: { Accept: 'application/json' } },
        );
        if (!res.ok) throw new Error('search failed');
        const json = (await res.json()) as {
          place_id: number;
          display_name: string;
          lat: string;
          lon: string;
        }[];
        setRemoteResults(
          json.map((it) => {
            const parts = it.display_name.split(',');
            return {
              id: `nom-${it.place_id}`,
              name: parts[0]?.trim() || it.display_name,
              subtitle: parts.slice(1, 3).join(',').trim() || 'World Map',
              lat: Number(it.lat),
              lon: Number(it.lon),
            };
          }),
        );
      } catch {
        // ignore abort / offline
      } finally {
        setSearching(false);
      }
    }, 340);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  // Fetch preview route polyline (OSRM for ground, straight direct line for air)
  useEffect(() => {
    if (!draftPin) {
      setRoutePreview([]);
      return;
    }
    if (isAir) {
      setRoutePreview([
        [playerLat, playerLon],
        [draftPin.lat, draftPin.lon],
      ]);
      return;
    }
    const ctrl = new AbortController();
    void (async () => {
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${playerLon},${playerLat};${draftPin.lon},${draftPin.lat}?overview=simplified&geometries=geojson`;
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) throw new Error('osrm error');
        const data = (await res.json()) as {
          routes?: { geometry?: { coordinates?: [number, number][] } }[];
        };
        const coords = data.routes?.[0]?.geometry?.coordinates;
        if (coords && coords.length >= 2) {
          setRoutePreview(coords.map(([lon, lat]) => [lat, lon]));
        } else {
          setRoutePreview([
            [playerLat, playerLon],
            [draftPin.lat, draftPin.lon],
          ]);
        }
      } catch {
        setRoutePreview([
          [playerLat, playerLon],
          [draftPin.lat, draftPin.lon],
        ]);
      }
    })();
    return () => ctrl.abort();
  }, [draftPin, isAir, playerLat, playerLon]);

  const combinedResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    const localMatches: SearchPlaceItem[] = LANDMARK_PRESETS.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.country.toLowerCase().includes(q) ||
        (p.localLabel && p.localLabel.toLowerCase().includes(q)),
    )
      .slice(0, 4)
      .map((p) => ({
        id: `preset-${p.id}`,
        name: p.localLabel ? `${p.name} · ${p.localLabel}` : p.name,
        subtitle: p.country,
        lat: p.lat,
        lon: p.lon,
      }));
    const seen = new Set(localMatches.map((m) => `${m.lat.toFixed(2)},${m.lon.toFixed(2)}`));
    const merged = [...localMatches];
    for (const r of remoteResults) {
      const k = `${r.lat.toFixed(2)},${r.lon.toFixed(2)}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(r);
      }
    }
    return merged.slice(0, 7);
  }, [query, remoteResults]);

  const renderMap = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth || 360;
    const h = canvas.clientHeight || 360;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const { lat, lon, zoom: z, draftPin: pin, routePreview: route } = viewRef.current;
    const tilePx = 256;
    const worldPx = tilePx * Math.pow(2, z);
    const cX = ((lon + 180) / 360) * worldPx;
    const cY = latDegToMercatorY(lat) * worldPx;

    const latLonToPx = (la: number, lo: number) => ({
      x: w * 0.5 + (((lo + 180) / 360) * worldPx - cX),
      y: h * 0.5 + (latDegToMercatorY(la) * worldPx - cY),
    });

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = activeLayer.oceanFallbackColor || '#0e1a2b';
    ctx.fillRect(0, 0, w, h);

    const maxTile = (1 << z) - 1;
    const x0 = Math.floor((cX - w * 0.5) / tilePx);
    const x1 = Math.floor((cX + w * 0.5) / tilePx);
    const y0 = Math.max(0, Math.floor((cY - h * 0.5) / tilePx));
    const y1 = Math.min(maxTile, Math.floor((cY + h * 0.5) / tilePx));

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const wrapX = ((tx % (1 << z)) + (1 << z)) % (1 << z);
        const key = `${activeLayer.id}/${z}/${wrapX}/${ty}`;
        const drawX = w * 0.5 + tx * tilePx - cX;
        const drawY = h * 0.5 + ty * tilePx - cY;
        const cached = tileCacheRef.current.get(key);
        if (cached instanceof HTMLImageElement) {
          ctx.drawImage(cached, drawX, drawY, tilePx + 0.5, tilePx + 0.5);
        } else if (!cached) {
          tileCacheRef.current.set(key, 'loading');
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            tileCacheRef.current.set(key, img);
            requestAnimationFrame(renderMap);
          };
          img.onerror = () => {
            tileCacheRef.current.set(key, 'err');
          };
          img.src = resolveTileUrl(activeLayer, z, wrapX, ty);
        }
      }
    }

    // Blue route preview line (OSRM road route in ground mode, dashed direct line in air mode)
    if (route.length >= 2) {
      ctx.save();
      ctx.strokeStyle = isAir ? '#0284c7' : '#2563eb';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (isAir) ctx.setLineDash([8, 6]);
      ctx.beginPath();
      route.forEach(([la, lo], idx) => {
        const p = latLonToPx(la, lo);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Player live marker (blue dot with white border)
    const me = latLonToPx(playerLat, playerLon);
    ctx.fillStyle = '#0ea5e9';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(me.x, me.y, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Hot-pink GTA destination pin
    if (pin) {
      const tp = latLonToPx(pin.lat, pin.lon);
      ctx.fillStyle = '#ff2ea6';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tp.x, tp.y - 11, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(tp.x - 5.5, tp.y - 6);
      ctx.lineTo(tp.x + 5.5, tp.y - 6);
      ctx.lineTo(tp.x, tp.y + 1);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }, [activeLayer, playerLat, playerLon, isAir]);

  useEffect(() => {
    renderMap();
  }, [renderMap, viewCenter, zoom, draftPin, routePreview]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    if (Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY) > 6) {
      dragRef.current.moved = true;
    }

    const worldPx = 256 * Math.pow(2, viewRef.current.zoom);
    setViewCenter((prev) => {
      const nextLon = (((prev.lon - (dx / worldPx) * 360) + 540) % 360) - 180;
      const nextY = Math.max(0.01, Math.min(0.99, latDegToMercatorY(prev.lat) - dy / worldPx));
      return { lat: mercatorYToLatDeg(nextY), lon: nextLon };
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleCanvasClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (dragRef.current.moved) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dx = e.clientX - rect.left - rect.width * 0.5;
    const dy = e.clientY - rect.top - rect.height * 0.5;
    const worldPx = 256 * Math.pow(2, viewRef.current.zoom);
    const cX = ((viewRef.current.lon + 180) / 360) * worldPx;
    const cY = latDegToMercatorY(viewRef.current.lat) * worldPx;
    const clickLon = ((((cX + dx) / worldPx) * 360 - 180) + 540) % 360 - 180;
    const clickY = Math.max(0.01, Math.min(0.99, (cY + dy) / worldPx));
    const clickLat = mercatorYToLatDeg(clickY);
    setDraftPin({
      lat: clickLat,
      lon: clickLon,
      label: `${clickLat.toFixed(4)}, ${clickLon.toFixed(4)}`,
    });
  };

  const previewDistKm = draftPin ? haversineKm(playerLat, playerLon, draftPin.lat, draftPin.lon) : null;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#060913]/85 p-2 sm:p-4">
      <div className="relative flex flex-col w-full max-w-2xl h-[90dvh] max-h-[680px] rounded-2xl border border-white/15 bg-[#0a101f] shadow-2xl overflow-hidden">
        {/* Top Header + Search Bar */}
        <div className="p-3 border-b border-white/10 space-y-2 shrink-0 bg-[#0d1527]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Navigation className="h-4 w-4 text-[#ff2ea6]" aria-hidden="true" />
              <span>World Map &amp; GPS Navigation</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300">
                {isAir ? 'Direct Air' : 'Road Route'}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close world navigation map"
              className="h-8 w-8 rounded-lg border border-white/10 bg-[#060913] text-slate-300 hover:text-white flex items-center justify-center"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any city, town, road or place..."
              className="h-10 w-full rounded-xl border border-white/15 bg-[#060913] pl-9 pr-8 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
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

          {/* Search Results Dropdown with instant "Navigate" button */}
          {query.trim().length >= 2 && (
            <div className="max-h-44 overflow-y-auto thin-scroll rounded-xl border border-white/10 bg-[#060913] divide-y divide-white/5">
              {searching && combinedResults.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-400">Searching world places...</div>
              ) : combinedResults.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-400">No matching places found.</div>
              ) : (
                combinedResults.map((item) => {
                  const dKm = haversineKm(playerLat, playerLon, item.lat, item.lon);
                  return (
                    <div key={item.id} className="p-2 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDraftPin({ lat: item.lat, lon: item.lon, label: item.name });
                          setViewCenter({ lat: item.lat, lon: item.lon });
                          setZoom(13);
                          setQuery('');
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {item.subtitle} · {formatDist(dKm)}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const dest = { lat: item.lat, lon: item.lon, label: item.name };
                          onNavigateTo(dest);
                          onClose();
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[#ff2ea6] text-[10px] font-bold text-white hover:bg-pink-500 flex items-center gap-1 shrink-0"
                      >
                        <Navigation className="h-3 w-3" aria-hidden="true" />
                        <span>Navigate</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Interactive Drag-Pan / Tap-to-Pin World Map */}
        <div className="relative flex-1 min-h-0 bg-[#0e1a2b]">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onClick={handleCanvasClick}
            className="w-full h-full block touch-none cursor-crosshair"
          />

          {/* Right Map Zoom Controls */}
          <div className="absolute right-2.5 top-2.5 flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(18, z + 1))}
              aria-label="Zoom in map"
              className="h-9 w-9 rounded-lg border border-white/20 bg-[#0a101f]/90 text-white flex items-center justify-center shadow"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(2, z - 1))}
              aria-label="Zoom out map"
              className="h-9 w-9 rounded-lg border border-white/20 bg-[#0a101f]/90 text-white flex items-center justify-center shadow"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                setViewCenter({ lat: playerLat, lon: playerLon });
                setZoom(13);
              }}
              aria-label="Center on my vehicle"
              title="Center on me"
              className="h-9 w-9 rounded-lg border border-emerald-400/50 bg-[#0a101f]/90 text-emerald-300 flex items-center justify-center shadow"
            >
              <LocateFixed className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="pointer-events-none absolute left-2.5 top-2.5 rounded-lg border border-white/15 bg-[#0a101f]/88 px-2.5 py-1 text-[10px] text-slate-200 shadow">
            Tap anywhere to drop a pin
          </div>
        </div>

        {/* Bottom Action Footer */}
        <div className="p-3 border-t border-white/10 bg-[#0d1527] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex-1">
            {draftPin ? (
              <div className="flex items-center gap-1.5 text-xs">
                <MapPin className="h-3.5 w-3.5 text-[#ff2ea6] shrink-0" aria-hidden="true" />
                <span className="font-semibold text-white truncate">{draftPin.label}</span>
                {previewDistKm !== null && (
                  <span className="font-mono-tabular text-[11px] text-sky-300 shrink-0">
                    {formatDist(previewDistKm)}
                  </span>
                )}
              </div>
            ) : (
              <span className="text-[11px] text-slate-400">Search a place or tap on the map</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                onPickOnGlobe();
                onClose();
              }}
              className="h-9 px-2.5 rounded-xl border border-sky-400/45 bg-sky-500/15 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25 flex items-center gap-1"
            >
              <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>3D Globe</span>
            </button>
            {(draftPin || activeDestination) && (
              <button
                type="button"
                onClick={() => {
                  setDraftPin(null);
                  onClearDestination();
                }}
                aria-label="Clear destination"
                className="h-9 w-9 rounded-xl border border-white/15 bg-[#060913] text-slate-300 hover:text-white flex items-center justify-center"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              disabled={!draftPin}
              onClick={() => {
                if (!draftPin) return;
                onNavigateTo(draftPin);
                onClose();
              }}
              className="h-9 px-3.5 rounded-xl bg-[#ff2ea6] text-xs font-bold text-white hover:bg-pink-500 disabled:opacity-40 flex items-center gap-1.5"
            >
              <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Navigate</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
