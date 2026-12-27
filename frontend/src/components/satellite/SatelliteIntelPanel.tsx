import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CloudRain,
  Layers,
  Mountain,
  RefreshCw,
  Satellite,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiClient } from "../../services/api";
import { ProvenanceBadge } from "../common/ProvenanceBadge";
import type { SatelliteOverviewResponse } from "../../types/system";

interface SatelliteIntelPanelProps {
  onOpenMapLayers?: () => void;
}

export function SatelliteIntelPanel({ onOpenMapLayers }: SatelliteIntelPanelProps) {
  const [data, setData] = useState<SatelliteOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const apiOrigin = useMemo(() => {
    const base = apiClient.defaults.baseURL || "http://localhost:8000/api/v1";
    return new URL(base, window.location.origin).origin;
  }, []);

  const loadOverview = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError("");
    try {
      const res = await apiClient.get<SatelliteOverviewResponse>(
        `/satellite/overview?refresh=${forceRefresh}`,
        { timeout: 35000 }
      );
      setData(res.data);
    } catch {
      setError("Failed to query Satellite & Terrain Intelligence service.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  return (
    <div className="flex-1 overflow-y-auto bg-[#070D1A] p-5 text-slate-100 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-widest text-cyan-400 uppercase">
              <Satellite className="h-3.5 w-3.5" />
              M6 · Satellite, DEM &amp; Meteorological Intelligence
            </div>
            <h1 className="mt-1 text-2xl font-bold text-white">
              Hyderabad Remote Sensing &amp; Terrain Pipeline
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Genuine Sentinel-1 RTC SAR metadata/rasters, Copernicus DEM elevation, and
              Open-Meteo precipitation. Unavailable datasets are never fabricated.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            {onOpenMapLayers && (
              <button
                type="button"
                onClick={onOpenMapLayers}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-cyan-400/50 hover:text-cyan-200"
              >
                <Layers className="h-3.5 w-3.5 text-cyan-400" />
                Inspect Layers on Map
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadOverview(true)}
              disabled={loading || refreshing}
              className="flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading || refreshing ? "animate-spin" : ""}`}
              />
              {refreshing ? "Refreshing STAC & DEM..." : "Refresh Live Feeds"}
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        {loading && !data && (
          <div className="rounded-xl border border-slate-800 bg-[#0B1426] p-8 text-center text-sm text-slate-400">
            Querying Microsoft Planetary Computer STAC &amp; Open-Meteo feeds for Hyderabad...
          </div>
        )}

        {data && (
          <div className="space-y-6">
            {/* 1. Sentinel-1 SAR Section */}
            <section className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Satellite className="h-5 w-5 text-cyan-400" />
                  <h2 className="text-base font-semibold text-white">
                    Copernicus Sentinel-1 SAR (C-Band)
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <ProvenanceBadge origin={data.sar.data_origin} />
                  <span
                    className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] ${
                      data.sar.status === "AVAILABLE"
                        ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-300"
                        : "border-amber-400/35 bg-amber-500/10 text-amber-300"
                    }`}
                  >
                    {data.sar.processing_status}
                  </span>
                </div>
              </div>

              {data.sar.status === "UNAVAILABLE" || !data.sar.active_scene ? (
                <div className="mt-4 flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <div>
                    <div className="font-semibold">Live SAR Imagery Unavailable</div>
                    <p className="mt-1 text-amber-200/85">{data.sar.status_note}</p>
                  </div>
                </div>
              ) : (
                <div className="mt-4 grid gap-5 lg:grid-cols-2">
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-800 bg-slate-900/60 p-3.5">
                      <div>
                        <div className="text-[10px] text-slate-400 uppercase">Source</div>
                        <div className="mt-0.5 font-medium text-slate-200">
                          {data.sar.source}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 uppercase">
                          Acquisition Date
                        </div>
                        <div className="mt-0.5 font-mono-tabular text-cyan-300">
                          {data.sar.active_scene.acquisition_date
                            ? new Date(
                                data.sar.active_scene.acquisition_date
                              ).toLocaleString()
                            : "Unknown"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 uppercase">Scene ID</div>
                        <div className="mt-0.5 break-all font-mono-tabular text-[11px] text-slate-300">
                          {data.sar.active_scene.scene_id}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 uppercase">
                          Resolution &amp; Polarization
                        </div>
                        <div className="mt-0.5 font-mono-tabular text-slate-200">
                          {data.sar.resolution_m} m ·{" "}
                          {data.sar.active_scene.polarizations.join(" / ")}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 uppercase">
                          Platform &amp; Orbit
                        </div>
                        <div className="mt-0.5 text-slate-200">
                          {data.sar.active_scene.platform} (
                          {data.sar.active_scene.orbit_state || "N/A"})
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400 uppercase">
                          AOI Valid Coverage
                        </div>
                        <div className="mt-0.5 font-mono-tabular text-emerald-300">
                          {data.sar.active_scene.raster_stats?.valid_coverage_pct ?? 0}%
                          {data.sar.active_scene.raster_stats?.low_backscatter_pct !==
                            null &&
                            ` (${data.sar.active_scene.raster_stats?.low_backscatter_pct}% low-VV)`}
                        </div>
                      </div>
                    </div>

                    <p className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-[11px] leading-relaxed text-slate-300">
                      {data.sar.status_note}
                    </p>

                    {data.sar.limitations && (
                      <ul className="list-disc space-y-1 pl-4 text-[11px] text-slate-400">
                        {data.sar.limitations.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <div className="mb-2 flex items-center justify-between text-xs text-slate-300">
                      <span>Hyderabad AOI Sentinel-1 VV Backscatter Preview</span>
                      <span className="font-mono-tabular text-[10px] text-slate-400">
                        78.20°–78.65°E, 17.20°–17.60°N
                      </span>
                    </div>
                    {data.sar.overlay_available && data.sar.active_scene.preview_url ? (
                      <div className="overflow-hidden rounded-lg border border-cyan-500/25 bg-black">
                        <img
                          src={new URL(
                            data.sar.active_scene.preview_url,
                            apiOrigin
                          ).toString()}
                          alt={`Sentinel-1 VV backscatter ${data.sar.active_scene.scene_id}`}
                          className="max-h-72 w-full object-contain"
                        />
                      </div>
                    ) : (
                      <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-slate-700 text-xs text-slate-500">
                        VV backscatter raster overlay unavailable for this scene.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* 2. Copernicus DEM & 3. Rainfall */}
            <div className="grid gap-6 lg:grid-cols-2">
              {/* DEM Card */}
              <section className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Mountain className="h-5 w-5 text-cyan-400" />
                    <h2 className="text-base font-semibold text-white">
                      Copernicus DEM Terrain
                    </h2>
                  </div>
                  <ProvenanceBadge origin={data.dem.data_origin} />
                </div>

                {data.dem.status === "UNAVAILABLE" || !data.dem.summary ? (
                  <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
                    {data.dem.status_note}
                  </div>
                ) : (
                  <div className="mt-4 space-y-4 text-xs">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">Min Elev</div>
                        <div className="mt-1 font-mono-tabular text-lg font-bold text-cyan-300">
                          {data.dem.summary.min_elevation_m} m
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">Mean Elev</div>
                        <div className="mt-1 font-mono-tabular text-lg font-bold text-white">
                          {data.dem.summary.mean_elevation_m} m
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">Max Elev</div>
                        <div className="mt-1 font-mono-tabular text-lg font-bold text-emerald-300">
                          {data.dem.summary.max_elevation_m} m
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-[11px]">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400">Source</span>
                        <span className="text-right text-slate-200">{data.dem.source}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400">Resolution</span>
                        <span className="text-right text-slate-200">{data.dem.resolution}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400">Baseline Date</span>
                        <span className="font-mono-tabular text-slate-200">
                          {data.dem.acquisition_date}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-400">Low-Basin Cells (&le;495 m)</span>
                        <span className="font-mono-tabular text-amber-300">
                          {data.dem.summary.low_basin_cell_count} /{" "}
                          {data.dem.summary.total_cells}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Rainfall Card */}
              <section className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CloudRain className="h-5 w-5 text-cyan-400" />
                    <h2 className="text-base font-semibold text-white">
                      Hyderabad Rainfall Feed
                    </h2>
                  </div>
                  <ProvenanceBadge origin={data.rainfall.data_origin} />
                </div>

                {data.rainfall.status === "UNAVAILABLE" ? (
                  <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
                    {data.rainfall.status_note}
                  </div>
                ) : (
                  <div className="mt-4 space-y-4">
                    <div className="grid grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">Current</div>
                        <div className="mt-1 font-mono-tabular text-lg font-bold text-cyan-300">
                          {data.rainfall.current_precipitation_mm_hr} mm/h
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">Past 24h</div>
                        <div className="mt-1 font-mono-tabular text-lg font-bold text-white">
                          {data.rainfall.past_24h_total_mm} mm
                        </div>
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">Next 24h</div>
                        <div className="mt-1 font-mono-tabular text-lg font-bold text-sky-300">
                          {data.rainfall.next_24h_forecast_mm} mm
                        </div>
                      </div>
                    </div>

                    <div className="h-44 w-full rounded-lg border border-slate-800 bg-slate-900/50 p-2">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={data.rainfall.hourly_series.slice(0, 24)}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                          <XAxis
                            dataKey="label"
                            tick={{ fill: "#94a3b8", fontSize: 10 }}
                            interval={3}
                          />
                          <YAxis
                            tick={{ fill: "#94a3b8", fontSize: 10 }}
                            unit="mm"
                            width={38}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#091224",
                              borderColor: "#1e293b",
                              fontSize: "11px",
                            }}
                          />
                          <Bar dataKey="precipitation_mm" fill="#22d3ee" radius={[3, 3, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>{data.rainfall.source}</span>
                      <span className="font-mono-tabular">
                        Obs: {data.rainfall.observation_time}
                      </span>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
