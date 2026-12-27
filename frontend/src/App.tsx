
import { useCallback, useEffect, useState } from "react";
import { TopTelemetryBar } from "./components/layout/TopTelemetryBar";
import { ModuleRail, NAV_MODULES } from "./components/layout/ModuleRail";
import { HyderabadMap } from "./components/map/HyderabadMap";
import { SystemReadinessDrawer } from "./components/telemetry/SystemReadinessDrawer";
import { CitizenReportPanel } from "./components/report/CitizenReportPanel";
import { PhotoDepthPanel } from "./components/report/PhotoDepthPanel";
import { TrustReviewPanel } from "./components/trust/TrustReviewPanel";
import { SatelliteIntelPanel } from "./components/satellite/SatelliteIntelPanel";
import { DigitalTwinPanel } from "./components/twin/DigitalTwinPanel";
import { SafeRoutingPanel } from "./components/routing/SafeRoutingPanel";
import { fetchSystemHealth } from "./services/api";
import type { HealthResponse, ModuleKey } from "./types/system";

export function App() {
  const [activeModule, setActiveModule] = useState<ModuleKey>("command");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchSystemHealth();
      setHealth(data);
      setApiError(null);
    } catch {
      setApiError("Cannot reach FastAPI backend at http://localhost:8000.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    const interval = window.setInterval(() => void loadHealth(), 15000);
    return () => window.clearInterval(interval);
  }, [loadHealth]);

  const activeInfo = NAV_MODULES.find((m) => m.key === activeModule);

  return (
    <div className="flex h-screen w-screen flex-col bg-[#070D1A] text-slate-100">
      <TopTelemetryBar
        health={health}
        loading={loading}
        apiError={apiError}
        onRefresh={() => void loadHealth()}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <ModuleRail activeModule={activeModule} onSelect={setActiveModule} />

        <main className="relative flex min-h-0 flex-1 flex-col md:flex-row">
          {activeModule === "command" ? (
            <>
              <div className="relative min-h-0 flex-1">
                <HyderabadMap />
              </div>

              <SystemReadinessDrawer
                health={health}
                apiError={apiError}
                open={drawerOpen}
                onToggle={() => setDrawerOpen((prev) => !prev)}
              />
            </>
          ) : activeModule === "report" ? (
            <CitizenReportPanel />
          ) : activeModule === "ai-lab" ? (
            <PhotoDepthPanel />
          ) : activeModule === "trust" ? (
            <TrustReviewPanel />
          ) : activeModule === "satellite" ? (
            <SatelliteIntelPanel
              onOpenMapLayers={() => setActiveModule("command")}
            />
          ) : activeModule === "digital-twin" ? (
            <DigitalTwinPanel onOpenCommandMap={() => setActiveModule("command")} />
          ) : activeModule === "safe-route" ? (
            <SafeRoutingPanel />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="max-w-lg rounded-2xl border border-cyan-500/20 bg-[#0B1426] p-8 text-center shadow-2xl">
                <div className="mx-auto mb-3 inline-flex rounded-full border border-cyan-400/30 bg-cyan-500/10 px-3 py-1 font-mono-tabular text-xs text-cyan-300">
                  Scheduled for {activeInfo?.milestone}
                </div>

                <h1 className="mb-2 text-xl font-semibold text-slate-100">
                  {activeInfo?.label}
                </h1>

                <p className="text-sm leading-relaxed text-slate-400">
                  This module is under development. Only verified data and
                  working processing engines will be displayed here.
                </p>

                <button
                  type="button"
                  onClick={() => setActiveModule("command")}
                  className="mt-6 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                >
                  Return to Live Command Centre Map
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;

