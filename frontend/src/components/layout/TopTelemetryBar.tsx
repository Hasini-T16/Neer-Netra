import { useEffect, useState } from "react";
import { Activity, Database, RefreshCw, Satellite } from "lucide-react";
import type { HealthResponse } from "../../types/system";

interface TopTelemetryBarProps {
  health: HealthResponse | null;
  loading: boolean;
  apiError: string | null;
  onRefresh: () => void;
}

export function TopTelemetryBar({
  health,
  loading,
  apiError,
  onRefresh,
}: TopTelemetryBarProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const istTime = now.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  const dbConnected = health?.database.status === "connected" && health.database.postgis_enabled;
  const dbPending = health?.database.status === "not_configured";

  return (
    <header className="z-30 flex h-14 shrink-0 items-center justify-between border-b border-cyan-500/15 bg-[#081020]/95 px-4 backdrop-blur-md">
      {/* Left Identity */}
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-400/35 bg-cyan-500/10 shadow-[0_0_20px_rgba(34,211,238,0.16)]">
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5 text-cyan-300"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
          >
            <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
            <circle cx="12" cy="12" r="2.75" className="fill-cyan-400/30" />
            <path d="M12 2v2M12 20v2" strokeLinecap="round" opacity="0.55" />
          </svg>
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold tracking-wide text-slate-100 sm:text-base">
              NEER NETRA
            </span>
            <span className="hidden rounded border border-cyan-400/25 bg-cyan-500/10 px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-cyan-300 sm:inline-block">
              GNITS–NRSC 2026
            </span>
          </div>
          <p className="hidden text-[11px] text-slate-400 md:block">
            Multi-Source Flood Intelligence · Digital Twin · Safe Route Command
          </p>
        </div>
      </div>

      {/* Center AOI Coordinates */}
      <div className="hidden items-center gap-2 rounded-md border border-slate-700/70 bg-slate-900/70 px-3 py-1 lg:flex">
        <Satellite className="h-3.5 w-3.5 text-cyan-400" />
        <span className="text-[11px] font-medium text-slate-400">AOI:</span>
        <span className="text-xs font-medium text-slate-200">Hyderabad Basin</span>
        <span className="text-slate-600">|</span>
        <span className="font-mono-tabular text-[11px] text-cyan-300">
          17.3850° N, 78.4867° E
        </span>
      </div>

      {/* Right Live Telemetry Status */}
      <div className="flex items-center gap-2.5">
        {/* API Status Pill */}
        <div
          className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
            apiError
              ? "border-rose-500/35 bg-rose-500/10 text-rose-300"
              : health
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-slate-700 bg-slate-800/70 text-slate-400"
          }`}
        >
          <Activity className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">
            {apiError ? "API OFFLINE" : health ? "API ONLINE" : "CHECKING..."}
          </span>
        </div>

        {/* PostGIS Status Pill */}
        <div
          title={health?.database.message ?? "Checking PostGIS"}
          className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
            dbConnected
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : dbPending
                ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                : "border-rose-500/35 bg-rose-500/10 text-rose-300"
          }`}
        >
          <Database className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">
            {dbConnected
              ? `PostGIS ${health?.database.postgis_version ?? ""}`
              : dbPending
                ? "DB Setup Pending"
                : "DB Offline"}
          </span>
        </div>

        {/* IST Clock */}
        <div className="hidden rounded-md border border-slate-700/70 bg-slate-900/70 px-2.5 py-1 font-mono-tabular text-[11px] text-slate-300 md:block">
          {istTime} <span className="text-slate-500">IST</span>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          title="Refresh system telemetry"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-700/80 bg-slate-900/80 text-slate-300 transition hover:border-cyan-400/40 hover:text-cyan-300 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>
    </header>
  );
}
