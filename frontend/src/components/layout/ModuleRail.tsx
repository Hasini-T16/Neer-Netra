import {
  Camera,
  Cpu,
  Map as MapIcon,
  Navigation,
  Satellite,
  ShieldCheck,
  Waves,
} from "lucide-react";
import type { ModuleKey } from "../../types/system";

export interface NavModuleItem {
  key: ModuleKey;
  label: string;
  shortLabel: string;
  milestone: string;
  ready: boolean;
  icon: typeof MapIcon;
}

export const NAV_MODULES: NavModuleItem[] = [
  {
    key: "command",
    label: "Command Centre",
    shortLabel: "Command",
    milestone: "M1 Live",
    ready: true,
    icon: MapIcon,
  },
  {
    key: "report",
    label: "Citizen Report",
    shortLabel: "Report",
    milestone: "M3",
    ready: false,
    icon: Camera,
  },
  {
    key: "ai-lab",
    label: "AI Photo Lab",
    shortLabel: "AI Lab",
    milestone: "M4",
    ready: false,
    icon: Cpu,
  },
  {
    key: "trust",
    label: "Trust Engine",
    shortLabel: "Trust",
    milestone: "M5 Live",
    ready: true,
    icon: ShieldCheck,
  },
  {
    key: "satellite",
    label: "Satellite & DEM",
    shortLabel: "Satellite",
    milestone: "M6 Live",
    ready: true,
    icon: Satellite,
  },
  {
    key: "digital-twin",
    label: "Digital Twin",
    shortLabel: "Twin",
    milestone: "M7 Live",
    ready: true,
    icon: Waves,
  },
  {
    key: "safe-route",
    label: "Safe Routing",
    shortLabel: "Routing",
    milestone: "M8 Live",
    ready: true,
    icon: Navigation,
  },
];

interface ModuleRailProps {
  activeModule: ModuleKey;
  onSelect: (key: ModuleKey) => void;
}

export function ModuleRail({ activeModule, onSelect }: ModuleRailProps) {
  return (
    <>
      {/* Desktop Left Navigation Rail */}
      <aside className="z-20 hidden w-56 shrink-0 flex-col justify-between border-r border-cyan-500/12 bg-[#091224]/95 p-3 md:flex">
        <div className="space-y-1.5">
          <div className="px-2 pb-1 text-[10px] font-semibold tracking-widest text-slate-500 uppercase">
            Operations Modules
          </div>
          {NAV_MODULES.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelect(item.key)}
                className={`group flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition ${
                  active
                    ? "border-cyan-400/40 bg-cyan-500/12 text-cyan-200 shadow-[inset_0_0_16px_rgba(34,211,238,0.08)]"
                    : "border-transparent text-slate-400 hover:border-slate-700/70 hover:bg-slate-800/50 hover:text-slate-200"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 ${
                      active ? "text-cyan-300" : "text-slate-500 group-hover:text-slate-300"
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono-tabular text-[9px] uppercase ${
                    item.ready
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-800 text-slate-500"
                  }`}
                >
                  {item.milestone}
                </span>
              </button>
            );
          })}
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-[11px] leading-relaxed text-slate-400">
          <div className="mb-1 font-semibold text-slate-200">Authenticity Policy</div>
          Zero fabricated observations. Every layer displays explicit provenance: Real,
          Sample, Simulated, or Experimental.
        </div>
      </aside>

      {/* Mobile Bottom Dock */}
      <nav className="z-30 flex shrink-0 items-center justify-around border-t border-cyan-500/15 bg-[#081020]/95 px-1 py-1.5 backdrop-blur-md md:hidden">
        {NAV_MODULES.map((item) => {
          const Icon = item.icon;
          const active = activeModule === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelect(item.key)}
              className={`flex flex-col items-center gap-0.5 rounded-md px-2 py-1 text-[10px] ${
                active ? "text-cyan-300" : "text-slate-400"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
