import { AlertTriangle, CheckCircle2, ChevronRight, Database, Server } from "lucide-react";
import type { HealthResponse } from "../../types/system";

interface SystemReadinessDrawerProps {
  health: HealthResponse | null;
  apiError: string | null;
  open: boolean;
  onToggle: () => void;
}

export function SystemReadinessDrawer({
  health,
  apiError,
  open,
  onToggle,
}: SystemReadinessDrawerProps) {
  if (!open) {
    return (
      <button
        type="button"
        onClick={onToggle}
        className="absolute right-3 bottom-16 z-[400] flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-[#091224]/95 px-3 py-2 text-xs font-medium text-cyan-200 shadow-xl backdrop-blur-md transition hover:border-cyan-400"
      >
        <Server className="h-3.5 w-3.5 text-cyan-400" />
        System Telemetry
      </button>
    );
  }

  const db = health?.database;

  return (
    <aside className="z-20 flex w-full shrink-0 flex-col border-t border-cyan-500/15 bg-[#091224]/95 md:w-80 md:border-t-0 md:border-l">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-cyan-400" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
            Milestone 1 · System Telemetry
          </h2>
        </div>
        <button
          type="button"
          onClick={onToggle}
          title="Collapse panel"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        {/* FastAPI Backend Card */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-slate-200">FastAPI Core Service</span>
            {apiError ? (
              <span className="rounded bg-rose-500/15 px-2 py-0.5 font-mono-tabular text-[10px] text-rose-300">
                OFFLINE
              </span>
            ) : (
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono-tabular text-[10px] text-emerald-300">
                ONLINE
              </span>
            )}
          </div>
          {apiError ? (
            <p className="text-[11px] leading-relaxed text-rose-300">{apiError}</p>
          ) : (
            <div className="space-y-1 text-[11px] text-slate-400">
              <div className="flex justify-between">
                <span>Environment</span>
                <span className="font-mono-tabular text-slate-200">
                  {health?.environment ?? "..."}
                </span>
              </div>
              <div className="flex justify-between">
                <span>AOI Target</span>
                <span className="font-mono-tabular text-cyan-300">Hyderabad</span>
              </div>
            </div>
          )}
        </div>

        {/* Supabase PostGIS Status Card */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-slate-200">
              <Database className="h-3.5 w-3.5 text-cyan-400" />
              Supabase PostgreSQL + PostGIS
            </span>
          </div>

          {db?.status === "connected" && db.postgis_enabled ? (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <div className="font-medium">Connected &amp; Spatial Ready</div>
                <div className="text-emerald-300/80">{db.message}</div>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>{db?.message ?? "Waiting for backend connection."}</div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#070D1A] p-2.5 text-[11px] leading-relaxed text-slate-400">
                <div className="mb-1 font-medium text-slate-200">Connect Supabase in 3 steps:</div>
                <ol className="list-inside list-decimal space-y-1">
                  <li>Create a free Supabase project &amp; enable the <code className="text-cyan-300">postgis</code> extension.</li>
                  <li>Copy <code className="text-cyan-300">backend/.env.example</code> to <code className="text-cyan-300">backend/.env</code>.</li>
                  <li>Paste your Postgres URI into <code className="text-cyan-300">DATABASE_URL</code> and restart API.</li>
                </ol>
              </div>
            </div>
          )}
        </div>

        {/* Core Modules Roadmap */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
          <div className="mb-2.5 font-semibold text-slate-200">Core Engine Pipeline</div>
          <div className="space-y-2 text-[11px]">
            {[
              ["Photo-to-Depth Calibration", health?.modules.photo_depth_ai || "active"],
              ["Trust Verification Engine", health?.modules.trust_engine || "active"],
              ["Sentinel-1 SAR & DEM", health?.modules.satellite_terrain || "active"],
              ["Physics Digital Twin", health?.modules.digital_twin || "active"],
              ["Safe Route (A* / Dijkstra)", health?.modules.safe_routing || "active"],
            ].map(([name, state]) => {
              const isActive = state === "active" || state === "planned_milestone_4";
              return (
                <div
                  key={name}
                  className="flex items-center justify-between rounded-md border border-slate-800/90 bg-slate-950/40 px-2.5 py-1.5"
                >
                  <span className="text-slate-300">{name}</span>
                  <span
                    className={`font-mono-tabular text-[10px] uppercase ${
                      isActive ? "text-emerald-300" : "text-cyan-400/80"
                    }`}
                  >
                    {state === "active" ? "ACTIVE" : state}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}
