import type { DataOrigin } from "../../types/system";

const ORIGIN_STYLES: Record<
  DataOrigin,
  { bg: string; border: string; text: string; dot: string; label: string }
> = {
  REAL: {
    bg: "bg-emerald-500/12",
    border: "border-emerald-400/35",
    text: "text-emerald-300",
    dot: "bg-emerald-400",
    label: "REAL OBSERVATION",
  },
  SAMPLE: {
    bg: "bg-sky-500/12",
    border: "border-sky-400/35",
    text: "text-sky-300",
    dot: "bg-sky-400",
    label: "SAMPLE DEMO",
  },
  SIMULATED: {
    bg: "bg-violet-500/12",
    border: "border-violet-400/35",
    text: "text-violet-300",
    dot: "bg-violet-400",
    label: "SIMULATED TWIN",
  },
  EXPERIMENTAL: {
    bg: "bg-amber-500/12",
    border: "border-amber-400/35",
    text: "text-amber-300",
    dot: "bg-amber-400",
    label: "EXPERIMENTAL AI",
  },
};

interface ProvenanceBadgeProps {
  origin: DataOrigin;
  compact?: boolean;
}

export function ProvenanceBadge({ origin, compact = false }: ProvenanceBadgeProps) {
  const style = ORIGIN_STYLES[origin];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-medium tracking-wider uppercase ${style.bg} ${style.border} ${style.text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      {compact ? origin : style.label}
    </span>
  );
}
