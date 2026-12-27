import { useCallback, useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Navigation,
  Route,
  ShieldAlert,
} from "lucide-react";
import { apiClient } from "../../services/api";
import { ProvenanceBadge } from "../common/ProvenanceBadge";
import type { RouteRecommendResponse } from "../../types/system";

interface CoordPair {
  lat: number;
  lng: number;
  label: string;
}

const CORRIDOR_PRESETS: Array<{
  name: string;
  origin: CoordPair;
  dest: CoordPair;
}> = [
  {
    name: "Ameerpet → LB Nagar",
    origin: { lat: 17.4375, lng: 78.4483, label: "Ameerpet" },
    dest: { lat: 17.3457, lng: 78.5522, label: "LB Nagar" },
  },
  {
    name: "Begumpet → Uppal",
    origin: { lat: 17.4447, lng: 78.4664, label: "Begumpet" },
    dest: { lat: 17.4058, lng: 78.5591, label: "Uppal" },
  },
  {
    name: "Mehdipatnam → Meerpet",
    origin: { lat: 17.3958, lng: 78.4312, label: "Mehdipatnam" },
    dest: { lat: 17.3215, lng: 78.5285, label: "Meerpet" },
  },
];

export function SafeRoutingPanel() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);

  const [pickMode, setPickMode] = useState<"origin" | "dest">("origin");
  const [origin, setOrigin] = useState<CoordPair>(CORRIDOR_PRESETS[0].origin);
  const [dest, setDest] = useState<CoordPair>(CORRIDOR_PRESETS[0].dest);
  const [algorithm, setAlgorithm] = useState<"astar" | "dijkstra">("astar");
  const [includeSimulation, setIncludeSimulation] = useState(false);
  const [minTrustScore, setMinTrustScore] = useState(50);

  const [result, setResult] = useState<RouteRecommendResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const pickModeRef = useRef(pickMode);
  pickModeRef.current = pickMode;

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [17.385, 78.4867],
      zoom: 12,
      minZoom: 10,
      maxZoom: 17,
    });

    const cartoApiKey = import.meta.env.VITE_CARTO_API_KEY?.toString().trim();
    const cartoTileUrl = cartoApiKey
      ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cartoApiKey)}`
      : "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";

    L.tileLayer(cartoTileUrl, {
      attribution: "&copy; OpenStreetMap &copy; CARTO",
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    overlayGroupRef.current = group;

    map.on("click", (evt: L.LeafletMouseEvent) => {
      const point: CoordPair = {
        lat: Number(evt.latlng.lat.toFixed(5)),
        lng: Number(evt.latlng.lng.toFixed(5)),
        label: `${evt.latlng.lat.toFixed(4)}°N, ${evt.latlng.lng.toFixed(4)}°E`,
      };
      if (pickModeRef.current === "origin") {
        setOrigin(point);
        setPickMode("dest");
      } else {
        setDest(point);
      }
    });

    mapRef.current = map;

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(mapContainerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      overlayGroupRef.current = null;
    };
  }, []);

  const calculateRoute = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await apiClient.post<RouteRecommendResponse>(
        "/routes/recommend",
        {
          origin_lat: origin.lat,
          origin_lng: origin.lng,
          dest_lat: dest.lat,
          dest_lng: dest.lng,
          algorithm,
          include_simulation: includeSimulation,
          min_trust_score: minTrustScore,
        },
        { timeout: 25000 }
      );
      setResult(data);
    } catch {
      setError("Failed to compute route from OpenStreetMap graph.");
    } finally {
      setLoading(false);
    }
  }, [origin, dest, algorithm, includeSimulation, minTrustScore]);

  useEffect(() => {
    void calculateRoute();
  }, [calculateRoute]);

  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Affected / flood-penalized road segments
    if (result?.hazard_summary?.affected_roads_geojson?.features?.length) {
      L.geoJSON(result.hazard_summary.affected_roads_geojson, {
        style: (feat) => {
          const impassable = Boolean(feat?.properties?.impassable);
          return {
            color: impassable ? "#ef4444" : "#f59e0b",
            weight: impassable ? 6 : 4,
            opacity: 0.9,
          };
        },
        onEachFeature: (feat, layer) => {
          const p = feat.properties ?? {};
          layer.bindPopup(
            `<div style="font-size:12px;color:#0f172a;">
              <strong>${p.road_name}</strong> (${p.highway})<br/>
              Status: <strong>${p.risk_tier}</strong><br/>
              Penalty Multiplier: ×${p.penalty_multiplier}
            </div>`
          );
        },
      }).addTo(group);
    }

    // Baseline shortest route (dashed amber/rose)
    if (result?.baseline_route?.geojson) {
      L.geoJSON(result.baseline_route.geojson, {
        style: {
          color: "#f97316",
          weight: 4,
          dashArray: "8 6",
          opacity: 0.85,
        },
      })
        .bindTooltip(
          `Baseline Shortest: ${result.baseline_route.distance_km} km (${result.baseline_route.exposure_segment_count} hazard segs)`
        )
        .addTo(group);
    }

    // Safe route (solid bright cyan)
    if (result?.safe_route_found && result.safe_route?.geojson) {
      L.geoJSON(result.safe_route.geojson, {
        style: {
          color: "#22d3ee",
          weight: 5,
          opacity: 0.95,
        },
      })
        .bindTooltip(`Safe Route: ${result.safe_route.distance_km} km`)
        .addTo(group);
    }

    // Origin & Destination markers
    L.circleMarker([origin.lat, origin.lng], {
      radius: 8,
      color: "#ffffff",
      weight: 2,
      fillColor: "#10b981",
      fillOpacity: 1,
    })
      .bindTooltip(`Origin: ${origin.label}`, { permanent: false })
      .addTo(group);

    L.circleMarker([dest.lat, dest.lng], {
      radius: 8,
      color: "#ffffff",
      weight: 2,
      fillColor: "#ec4899",
      fillOpacity: 1,
    })
      .bindTooltip(`Destination: ${dest.label}`, { permanent: false })
      .addTo(group);

    const bounds = L.latLngBounds([
      [origin.lat, origin.lng],
      [dest.lat, dest.lng],
    ]);
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
    }
  }, [result, origin, dest]);

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-[#070D1A] p-5 text-slate-100 md:p-7">
      <div className="mx-auto w-full max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-widest text-cyan-400 uppercase">
              <Navigation className="h-3.5 w-3.5" />
              M8 · Flood-Aware Safe Route Recommendation (OSM Graph)
            </div>
            <h1 className="mt-1 text-2xl font-bold text-white">
              Hyderabad Shortest vs. Flood-Safe Corridor Router
            </h1>
          </div>
          <ProvenanceBadge origin="REAL" />
        </div>

        <div className="grid gap-5 lg:grid-cols-12">
          {/* Controls Column */}
          <div className="space-y-4 rounded-xl border border-slate-700/80 bg-[#0B1426] p-4 lg:col-span-4">
            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-200">
                Quick Hyderabad Corridors
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CORRIDOR_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => {
                      setOrigin(preset.origin);
                      setDest(preset.dest);
                    }}
                    className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200"
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-xs">
              <div className="text-[11px] text-slate-400">
                Click the map to place{" "}
                <span className="font-semibold text-cyan-300">
                  {pickMode === "origin" ? "Origin" : "Destination"}
                </span>
                :
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPickMode("origin")}
                  className={`rounded-lg border px-2.5 py-2 text-left text-[11px] ${
                    pickMode === "origin"
                      ? "border-emerald-400/60 bg-emerald-500/12 text-emerald-200"
                      : "border-slate-700 bg-slate-950/60 text-slate-300"
                  }`}
                >
                  <div className="flex items-center gap-1 font-semibold">
                    <MapPin className="h-3 w-3 text-emerald-400" /> Origin
                  </div>
                  <div className="mt-0.5 truncate font-mono-tabular text-[10px]">
                    {origin.label}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setPickMode("dest")}
                  className={`rounded-lg border px-2.5 py-2 text-left text-[11px] ${
                    pickMode === "dest"
                      ? "border-pink-400/60 bg-pink-500/12 text-pink-200"
                      : "border-slate-700 bg-slate-950/60 text-slate-300"
                  }`}
                >
                  <div className="flex items-center gap-1 font-semibold">
                    <MapPin className="h-3 w-3 text-pink-400" /> Destination
                  </div>
                  <div className="mt-0.5 truncate font-mono-tabular text-[10px]">
                    {dest.label}
                  </div>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Algorithm</label>
                <select
                  value={algorithm}
                  onChange={(e) => setAlgorithm(e.target.value as "astar" | "dijkstra")}
                  className="w-full rounded-lg border border-slate-700 bg-[#070D1A] px-2.5 py-2 text-xs text-white outline-none focus:border-cyan-400"
                >
                  <option value="astar">A* (A-Star)</option>
                  <option value="dijkstra">Dijkstra</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  Min Trust ({minTrustScore})
                </label>
                <input
                  type="range"
                  min={0}
                  max={90}
                  step={10}
                  value={minTrustScore}
                  onChange={(e) => setMinTrustScore(Number(e.target.value))}
                  className="mt-2 w-full accent-cyan-400"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/8 px-3 py-2 text-xs text-violet-200">
              <input
                type="checkbox"
                checked={includeSimulation}
                onChange={(e) => setIncludeSimulation(e.target.checked)}
                className="accent-violet-400"
              />
              <span>Include Digital Twin Simulated Risk Advisory</span>
            </label>

            <button
              type="button"
              onClick={() => void calculateRoute()}
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              <Route className="h-4 w-4" />
              {loading ? "Computing Paths..." : "Compute Safe Route"}
            </button>

            {error && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
                {error}
              </div>
            )}

            {result?.network_metadata?.status === "AVAILABLE" && (
              <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-[11px] text-slate-400">
                <div className="font-semibold text-slate-300">OpenStreetMap Graph</div>
                <div>{result.network_metadata.source}</div>
                <div className="mt-1 font-mono-tabular text-cyan-300">
                  {result.network_metadata.node_count?.toLocaleString()} nodes ·{" "}
                  {result.network_metadata.edge_count?.toLocaleString()} road segments
                </div>
              </div>
            )}
          </div>

          {/* Map & Comparison Column */}
          <div className="space-y-4 lg:col-span-8">
            <div className="overflow-hidden rounded-xl border border-slate-700/80 bg-[#0B1426]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-2.5 text-[11px]">
                <span className="font-semibold text-slate-200">
                  Interactive Route &amp; Flood-Hazard Map
                </span>
                <div className="flex flex-wrap items-center gap-3 text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-1 w-4 bg-cyan-400" /> Safe Route
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-1 w-4 border-t-2 border-dashed border-orange-500" />{" "}
                    Shortest Baseline
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-2 w-2 rounded-full bg-rose-500" />{" "}
                    Impassable / Flooded Road
                  </span>
                </div>
              </div>
              <div ref={mapContainerRef} className="h-80 w-full" />
            </div>

            {result && (
              <>
                <div
                  className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-xs ${
                    result.safe_route_found
                      ? "border-cyan-500/35 bg-cyan-500/10 text-cyan-100"
                      : "border-rose-500/45 bg-rose-500/12 text-rose-200"
                  }`}
                >
                  {result.safe_route_found ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  )}
                  <div>
                    <div className="font-semibold">
                      {result.safe_route_found
                        ? `Route Comparison (${result.algorithm})`
                        : "NO SAFE ROUTE FOUND"}
                    </div>
                    <p className="mt-0.5 opacity-90">
                      {result.route_explanation || result.message}
                    </p>
                  </div>
                </div>

                {result.baseline_route && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-xl border border-orange-500/30 bg-[#0B1426] p-4 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-orange-300">
                          Baseline Shortest Path
                        </span>
                        <span className="font-mono-tabular text-[10px] text-slate-400">
                          No Flood Avoidance
                        </span>
                      </div>
                      <div className="mt-2 flex items-baseline gap-3">
                        <span className="font-mono-tabular text-2xl font-bold text-white">
                          {result.baseline_route.distance_km} km
                        </span>
                        <span className="font-mono-tabular text-slate-400">
                          ~{result.baseline_route.estimated_freeflow_minutes} min free-flow
                        </span>
                      </div>
                      <div className="mt-2 text-[11px] text-amber-300">
                        Hazard segments crossed:{" "}
                        {result.baseline_route.exposure_segment_count} (Impassable:{" "}
                        {result.baseline_route.impassable_segment_count})
                      </div>
                    </div>

                    <div className="rounded-xl border border-cyan-500/35 bg-[#0B1426] p-4 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-cyan-300">
                          NEER NETRA Safe Route
                        </span>
                        <span className="font-mono-tabular text-[10px] text-cyan-400">
                          {result.algorithm}
                        </span>
                      </div>
                      {result.safe_route_found && result.safe_route ? (
                        <>
                          <div className="mt-2 flex items-baseline gap-3">
                            <span className="font-mono-tabular text-2xl font-bold text-cyan-200">
                              {result.safe_route.distance_km} km
                            </span>
                            <span className="font-mono-tabular text-slate-400">
                              ~{result.safe_route.estimated_freeflow_minutes} min free-flow
                            </span>
                          </div>
                          <div className="mt-2 text-[11px] text-emerald-300">
                            Remaining hazard segments:{" "}
                            {result.safe_route.exposure_segment_count} · Via:{" "}
                            {result.safe_route.major_roads.slice(0, 4).join(" → ")}
                          </div>
                        </>
                      ) : (
                        <div className="mt-3 flex items-center gap-2 text-rose-300">
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                          <span>No passable flood-safe path available.</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {result.limitations && (
                  <div className="rounded-xl border border-slate-800 bg-[#0B1426] p-3.5 text-[11px] text-slate-400">
                    <div className="mb-1 font-semibold text-slate-300">
                      Routing Scope &amp; Limitations
                    </div>
                    <ul className="list-disc space-y-1 pl-4">
                      {result.limitations.map((lim, idx) => (
                        <li key={idx}>{lim}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
