import { useCallback, useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { AlertCircle, Layers, Play, Waves } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiClient } from "../../services/api";
import { ProvenanceBadge } from "../common/ProvenanceBadge";
import type {
  DigitalTwinRunSummary,
  DigitalTwinSimulationResponse,
} from "../../types/system";

const RISK_COLORS: Record<string, string> = {
  LOW: "#10b981",
  MODERATE: "#f59e0b",
  HIGH: "#f97316",
  CRITICAL: "#ef4444",
};

interface DigitalTwinPanelProps {
  onOpenCommandMap?: () => void;
}

export function DigitalTwinPanel({ onOpenCommandMap }: DigitalTwinPanelProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const simLayerRef = useRef<L.GeoJSON | null>(null);

  const [scenarioName, setScenarioName] = useState("Hyderabad Heavy Monsoon Stress");
  const [rainfallMmHr, setRainfallMmHr] = useState(65);
  const [durationHours, setDurationHours] = useState(3);
  const [drainagePct, setDrainagePct] = useState(60);

  const [simulation, setSimulation] = useState<DigitalTwinSimulationResponse | null>(null);
  const [history, setHistory] = useState<DigitalTwinRunSummary[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");

  const loadInitial = useCallback(async () => {
    try {
      const [latestRes, runsRes] = await Promise.all([
        apiClient.get<DigitalTwinSimulationResponse>("/twin/latest"),
        apiClient.get<DigitalTwinRunSummary[]>("/twin/runs"),
      ]);
      if (latestRes.data?.geojson?.features?.length) {
        setSimulation(latestRes.data);
      }
      setHistory(Array.isArray(runsRes.data) ? runsRes.data : []);
    } catch {
      // Non-fatal on initial load
    }
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [17.385, 78.4867],
      zoom: 11,
      minZoom: 10,
      maxZoom: 16,
    });

    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
      attribution: "&copy; OpenStreetMap &copy; CARTO",
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(mapContainerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      simLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (simLayerRef.current) {
      map.removeLayer(simLayerRef.current);
      simLayerRef.current = null;
    }

    if (!simulation?.geojson?.features?.length) return;

    const layer = L.geoJSON(simulation.geojson, {
      style: (feature) => {
        const risk = String(feature?.properties?.risk_level ?? "LOW");
        const color = RISK_COLORS[risk] ?? "#64748b";
        return {
          color,
          weight: 0.9,
          opacity: 0.75,
          fillColor: color,
          fillOpacity: risk === "LOW" ? 0.12 : risk === "MODERATE" ? 0.28 : 0.45,
        };
      },
      onEachFeature: (feature, leafletLayer) => {
        const p = feature.properties ?? {};
        leafletLayer.bindPopup(
          `<div style="font-family:Inter,sans-serif;font-size:12px;color:#0f172a;">
            <strong style="color:#6d28d9;">SIMULATED RISK: ${p.risk_level}</strong><br/>
            <span>DEM Elevation: ${p.elevation_m} m</span><br/>
            <span>Local Depression: ${p.depression_m} m</span><br/>
            <span>Musi Corridor Dist: ${p.musi_distance_km} km</span><br/>
            <span>Excess Runoff: ${p.excess_runoff_mm} mm</span><br/>
            <span>Accumulation Index: ${p.accumulation_index}</span>
          </div>`
        );
      },
    }).addTo(map);

    simLayerRef.current = layer;
  }, [simulation]);

  async function handleRunSimulation() {
    setRunning(true);
    setError("");
    try {
      const { data } = await apiClient.post<DigitalTwinSimulationResponse>(
        "/twin/simulate",
        {
          scenario_name: scenarioName.trim() || "Rainfall Scenario",
          rainfall_mm_hr: rainfallMmHr,
          duration_hours: durationHours,
          drainage_efficiency_pct: drainagePct,
        },
        { timeout: 25000 }
      );
      setSimulation(data);
      const runsRes = await apiClient.get<DigitalTwinRunSummary[]>("/twin/runs");
      setHistory(Array.isArray(runsRes.data) ? runsRes.data : []);
    } catch {
      setError("Failed to run Digital Twin simulation. Check backend and DEM availability.");
    } finally {
      setRunning(false);
    }
  }

  const chartData = simulation?.summary
    ? (["LOW", "MODERATE", "HIGH", "CRITICAL"] as const).map((tier) => ({
        tier,
        cells: simulation.summary!.risk_counts[tier] ?? 0,
        color: RISK_COLORS[tier],
      }))
    : [];

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-[#070D1A] p-5 text-slate-100 md:p-7">
      <div className="mx-auto w-full max-w-6xl space-y-5">
        {/* Persistent Simulation Warning Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/40 bg-violet-500/12 px-4 py-3">
          <div className="flex items-center gap-2.5 text-xs text-violet-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-violet-300" />
            <span>
              <strong>SIMULATED SCENARIO ONLY:</strong> Outputs below are screening-level
              terrain &amp; drainage estimates, NOT live flood observations or a calibrated
              2D hydrodynamic model.
            </span>
          </div>
          <ProvenanceBadge origin="SIMULATED" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-widest text-cyan-400 uppercase">
              <Waves className="h-3.5 w-3.5" />
              M7 · Physics-Informed Terrain &amp; Drainage Digital Twin
            </div>
            <h1 className="mt-1 text-2xl font-bold text-white">
              Hyderabad Rainfall Runoff Scenario Simulator
            </h1>
          </div>
          {onOpenCommandMap && (
            <button
              type="button"
              onClick={onOpenCommandMap}
              className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-cyan-400/50 hover:text-cyan-200"
            >
              <Layers className="h-3.5 w-3.5 text-cyan-400" />
              Overlay on Command Map
            </button>
          )}
        </div>

        <div className="grid gap-5 lg:grid-cols-12">
          {/* Controls Column */}
          <div className="space-y-4 rounded-xl border border-slate-700/80 bg-[#0B1426] p-5 lg:col-span-4">
            <h2 className="text-sm font-semibold text-white">Scenario Parameters</h2>

            <div>
              <label className="mb-1 block text-xs text-slate-400">Scenario Name</label>
              <input
                type="text"
                value={scenarioName}
                onChange={(e) => setScenarioName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#070D1A] px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { label: "Moderate (30mm/h)", r: 30, d: 2, e: 75 },
                { label: "Heavy (65mm/h)", r: 65, d: 3, e: 60 },
                { label: "Cloudburst (115mm/h)", r: 115, d: 4, e: 45 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setRainfallMmHr(preset.r);
                    setDurationHours(preset.d);
                    setDrainagePct(preset.e);
                  }}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-cyan-400/50 hover:text-cyan-200"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-400">Rainfall Intensity</span>
                <span className="font-mono-tabular font-semibold text-cyan-300">
                  {rainfallMmHr} mm/hr
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={150}
                step={5}
                value={rainfallMmHr}
                onChange={(e) => setRainfallMmHr(Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-400">Storm Duration</span>
                <span className="font-mono-tabular font-semibold text-cyan-300">
                  {durationHours} hrs
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                step={0.5}
                value={durationHours}
                onChange={(e) => setDurationHours(Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs">
                <span className="text-slate-400">Storm Drain Efficiency</span>
                <span className="font-mono-tabular font-semibold text-amber-300">
                  {drainagePct}%
                </span>
              </div>
              <input
                type="range"
                min={15}
                max={100}
                step={5}
                value={drainagePct}
                onChange={(e) => setDrainagePct(Number(e.target.value))}
                className="w-full accent-amber-400"
              />
            </div>

            <button
              type="button"
              onClick={() => void handleRunSimulation()}
              disabled={running}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {running ? "Running Terrain Simulation..." : "Run Rainfall Simulation"}
            </button>

            {error && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
                {error}
              </div>
            )}

            {simulation?.summary && (
              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">Total Rainfall Volume</span>
                  <span className="font-mono-tabular text-slate-200">
                    {simulation.summary.total_rainfall_mm} mm
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Effective Drainage</span>
                  <span className="font-mono-tabular text-emerald-300">
                    {simulation.summary.effective_drainage_mm} mm
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Net Excess Runoff</span>
                  <span className="font-mono-tabular text-amber-300">
                    {simulation.summary.excess_runoff_mm} mm
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Peak Accumulation Index</span>
                  <span className="font-mono-tabular text-rose-300">
                    {simulation.summary.max_accumulation_index}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Map & Analytics Column */}
          <div className="space-y-5 lg:col-span-8">
            <div className="overflow-hidden rounded-xl border border-slate-700/80 bg-[#0B1426]">
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5 text-xs">
                <span className="font-semibold text-slate-200">
                  Simulated Terrain Runoff Zones (Click any grid cell for DEM details)
                </span>
                <div className="flex items-center gap-2 text-[10px]">
                  {Object.entries(RISK_COLORS).map(([tier, col]) => (
                    <span key={tier} className="flex items-center gap-1 text-slate-300">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-sm"
                        style={{ backgroundColor: col }}
                      />
                      {tier}
                    </span>
                  ))}
                </div>
              </div>
              <div ref={mapContainerRef} className="h-80 w-full" />
            </div>

            {simulation?.summary && (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-4">
                  <div className="mb-2 text-xs font-semibold text-slate-200">
                    Zone Risk Distribution ({simulation.summary.total_cells} DEM cells)
                  </div>
                  <div className="h-44">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                        <XAxis dataKey="tier" tick={{ fill: "#94a3b8", fontSize: 10 }} />
                        <YAxis tick={{ fill: "#94a3b8", fontSize: 10 }} width={35} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "#091224",
                            borderColor: "#1e293b",
                            fontSize: "11px",
                          }}
                        />
                        <Bar dataKey="cells" radius={[4, 4, 0, 0]}>
                          {chartData.map((entry) => (
                            <Cell key={entry.tier} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-4 text-xs">
                  <div className="mb-2 font-semibold text-amber-300">
                    Model Assumptions &amp; Scientific Limitations
                  </div>
                  <ul className="list-disc space-y-1.5 pl-4 text-[11px] leading-relaxed text-slate-400">
                    {simulation.assumptions_and_limitations?.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {history.length > 0 && (
              <div className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-4 text-xs">
                <div className="mb-2 font-semibold text-slate-200">
                  Saved Scenario Runs (Simulated)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="py-1.5 pr-3">Scenario</th>
                        <th className="py-1.5 pr-3">Rain</th>
                        <th className="py-1.5 pr-3">Duration</th>
                        <th className="py-1.5 pr-3">Drainage</th>
                        <th className="py-1.5 pr-3">High+Crit Cells</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {history.slice(0, 6).map((run) => (
                        <tr key={run.id}>
                          <td className="py-1.5 pr-3 text-slate-200">{run.scenario_name}</td>
                          <td className="py-1.5 pr-3 font-mono-tabular text-cyan-300">
                            {run.rainfall_mm_hr} mm/h
                          </td>
                          <td className="py-1.5 pr-3 font-mono-tabular">
                            {run.duration_hours} h
                          </td>
                          <td className="py-1.5 pr-3 font-mono-tabular">
                            {run.drainage_efficiency_pct}%
                          </td>
                          <td className="py-1.5 pr-3 font-mono-tabular text-amber-300">
                            {(run.summary_metrics?.risk_counts?.HIGH ?? 0) +
                              (run.summary_metrics?.risk_counts?.CRITICAL ?? 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
