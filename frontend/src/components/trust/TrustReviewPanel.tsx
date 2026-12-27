import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  MapPin,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  XCircle,
} from "lucide-react";
import { apiClient } from "../../services/api";
import type { TrustQueueResponse, TrustReportItem } from "../../types/system";

type QueueFilter = "ALL" | "PENDING" | "VERIFIED" | "REJECTED" | "HIGH" | "MEDIUM" | "LOW";

const BREAKDOWN_LABELS: Record<string, { label: string; max: number }> = {
  location_aoi: { label: "Hyderabad AOI Bounds", max: 15 },
  gps_consistency: { label: "EXIF GPS Consistency", max: 20 },
  timestamp_freshness: { label: "Timestamp Freshness", max: 15 },
  image_and_evidence: { label: "Photo & Description Evidence", max: 20 },
  source_context: { label: "Source Attribution", max: 10 },
  nearby_corroboration: { label: "Nearby Report Corroboration", max: 20 },
  duplicate_penalty: { label: "Duplicate / Crop Penalty", max: 0 },
};

function trustBandClasses(band: string): string {
  if (band === "HIGH") {
    return "border-emerald-400/35 bg-emerald-500/12 text-emerald-300";
  }
  if (band === "MEDIUM") {
    return "border-amber-400/35 bg-amber-500/12 text-amber-300";
  }
  return "border-rose-400/35 bg-rose-500/12 text-rose-300";
}

function decisionClasses(decision: string): string {
  if (decision === "VERIFIED") {
    return "border-emerald-400/40 bg-emerald-500/15 text-emerald-200";
  }
  if (decision === "REJECTED") {
    return "border-rose-400/40 bg-rose-500/15 text-rose-200";
  }
  if (decision === "NEEDS_INFO") {
    return "border-amber-400/40 bg-amber-500/15 text-amber-200";
  }
  return "border-sky-400/35 bg-sky-500/10 text-sky-200";
}

export function TrustReviewPanel() {
  const [queue, setQueue] = useState<TrustQueueResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<QueueFilter>("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [recomputing, setRecomputing] = useState(false);

  const [reviewerName, setReviewerName] = useState("NRSC Duty Moderator");
  const [reviewerNotes, setReviewerNotes] = useState("");

  const apiOrigin = useMemo(() => {
    const base = apiClient.defaults.baseURL || "http://localhost:8000/api/v1";
    return new URL(base, window.location.origin).origin;
  }, []);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await apiClient.get<TrustQueueResponse>("/trust/reports");
      setQueue(data);
      setSelectedId((prev) => {
        if (prev && data.items.some((item) => item.report.id === prev)) return prev;
        return data.items[0]?.report.id ?? null;
      });
    } catch {
      setError("Failed to load Trust Engine queue from backend.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const filteredItems = useMemo(() => {
    if (!queue) return [];
    return queue.items.filter((item) => {
      if (filter === "ALL") return true;
      if (filter === "PENDING") {
        return (
          item.human_verification.decision === "PENDING_REVIEW" ||
          item.human_verification.decision === "NEEDS_INFO"
        );
      }
      if (filter === "VERIFIED") return item.human_verification.decision === "VERIFIED";
      if (filter === "REJECTED") return item.human_verification.decision === "REJECTED";
      return item.automated_assessment.trust_band === filter;
    });
  }, [queue, filter]);

  const selectedItem: TrustReportItem | null = useMemo(() => {
    return (
      filteredItems.find((i) => i.report.id === selectedId) ??
      filteredItems[0] ??
      null
    );
  }, [filteredItems, selectedId]);

  async function handleRecompute(reportId: string) {
    setRecomputing(true);
    setActionMsg("");
    try {
      await apiClient.post(`/trust/reports/${reportId}/recompute`);
      await loadQueue();
      setActionMsg("Automated trust checks recomputed with latest corroboration data.");
    } catch {
      setError("Unable to recompute trust assessment.");
    } finally {
      setRecomputing(false);
    }
  }

  async function handleModeratorDecision(
    reportId: string,
    decision: "VERIFIED" | "REJECTED" | "NEEDS_INFO"
  ) {
    if (reviewerName.trim().length < 2) {
      setError("Please enter a reviewer name (at least 2 characters).");
      return;
    }

    setSubmitting(true);
    setError("");
    setActionMsg("");

    try {
      const { data } = await apiClient.post<{ message: string }>(
        `/trust/reports/${reportId}/review`,
        {
          decision,
          reviewer_name: reviewerName.trim(),
          reviewer_notes: reviewerNotes.trim() || null,
        }
      );
      setActionMsg(data.message);
      setReviewerNotes("");
      await loadQueue();
    } catch {
      setError("Failed to save moderator decision.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-[#070D1A] text-slate-100">
      {/* Header & KPI Strip */}
      <div className="border-b border-cyan-500/15 bg-[#091224]/90 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold tracking-widest text-cyan-400 uppercase">
              <ShieldCheck className="h-3.5 w-3.5" />
              M5 · Explainable Trust Engine &amp; Human Moderation
            </div>
            <h1 className="mt-1 text-lg font-semibold text-white">
              Citizen Report Verification Console
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void loadQueue()}
            disabled={loading}
            className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh Queue
          </button>
        </div>

        {queue && (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2">
              <div className="text-[10px] text-slate-400 uppercase">Total Reports</div>
              <div className="font-mono-tabular text-base font-semibold text-white">
                {queue.summary.total_reports}
              </div>
            </div>
            <div className="rounded-lg border border-sky-500/25 bg-sky-500/8 px-3 py-2">
              <div className="text-[10px] text-sky-300 uppercase">Pending Review</div>
              <div className="font-mono-tabular text-base font-semibold text-sky-200">
                {queue.summary.pending_human_review}
              </div>
            </div>
            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/8 px-3 py-2">
              <div className="text-[10px] text-emerald-300 uppercase">Human Verified</div>
              <div className="font-mono-tabular text-base font-semibold text-emerald-200">
                {queue.summary.human_verified}
              </div>
            </div>
            <div className="rounded-lg border border-rose-500/25 bg-rose-500/8 px-3 py-2">
              <div className="text-[10px] text-rose-300 uppercase">Rejected</div>
              <div className="font-mono-tabular text-base font-semibold text-rose-200">
                {queue.summary.human_rejected}
              </div>
            </div>
            <div className="rounded-lg border border-amber-500/25 bg-amber-500/8 px-3 py-2">
              <div className="text-[10px] text-amber-300 uppercase">
                Automated High / Med / Low
              </div>
              <div className="font-mono-tabular text-sm font-semibold text-amber-200">
                {queue.summary.high_trust} / {queue.summary.medium_trust} / {queue.summary.low_trust}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main Split View */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left Queue Column */}
        <div className="flex w-full shrink-0 flex-col border-b border-slate-800 bg-[#081020] lg:w-96 lg:border-r lg:border-b-0">
          <div className="flex flex-wrap gap-1.5 border-b border-slate-800 p-3">
            {(
              [
                ["ALL", "All"],
                ["PENDING", "Needs Review"],
                ["VERIFIED", "Verified"],
                ["REJECTED", "Rejected"],
                ["HIGH", "High Score"],
                ["MEDIUM", "Med Score"],
                ["LOW", "Low Score"],
              ] as Array<[QueueFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  filter === key
                    ? "border-cyan-400/45 bg-cyan-500/15 text-cyan-200"
                    : "border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {loading && !queue && (
              <p className="p-4 text-xs text-slate-400">Evaluating trust signals...</p>
            )}
            {!loading && filteredItems.length === 0 && (
              <p className="p-4 text-xs text-slate-500">No reports match this filter.</p>
            )}

            {filteredItems.map((item) => {
              const active = selectedItem?.report.id === item.report.id;
              return (
                <button
                  key={item.report.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(item.report.id);
                    setActionMsg("");
                  }}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    active
                      ? "border-cyan-400/50 bg-cyan-500/10"
                      : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-1 text-xs font-semibold text-slate-100">
                      {item.report.location_name}
                    </span>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${trustBandClasses(
                        item.automated_assessment.trust_band
                      )}`}
                    >
                      {item.automated_assessment.trust_score}
                    </span>
                  </div>

                  <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">
                    {item.report.description}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] uppercase ${decisionClasses(
                        item.human_verification.decision
                      )}`}
                    >
                      {item.human_verification.decision.replace("_", " ")}
                    </span>
                    <span className="font-mono-tabular text-[10px] text-slate-500">
                      {new Date(item.report.created_at).toLocaleDateString()}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Detail & Moderator Decision Column */}
        <div className="flex-1 overflow-y-auto p-5">
          {error && (
            <div className="mb-4 rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}
          {actionMsg && (
            <div className="mb-4 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              {actionMsg}
            </div>
          )}

          {!selectedItem ? (
            <div className="flex h-full items-center justify-center text-sm text-slate-500">
              Select a citizen report from the queue to inspect its trust breakdown.
            </div>
          ) : (
            <div className="mx-auto max-w-4xl space-y-5">
              {/* Top Distinction Banner: Automated vs Human */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold tracking-wider text-cyan-400 uppercase">
                      Automated Triage Score
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${trustBandClasses(
                        selectedItem.automated_assessment.trust_band
                      )}`}
                    >
                      {selectedItem.automated_assessment.trust_band} TRUST
                    </span>
                  </div>

                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-mono-tabular text-3xl font-bold text-white">
                      {selectedItem.automated_assessment.trust_score}
                    </span>
                    <span className="font-mono-tabular text-xs text-slate-400">/ 100</span>
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">
                    {selectedItem.automated_assessment.note}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold tracking-wider text-slate-300 uppercase">
                      Human Moderator Status
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${decisionClasses(
                        selectedItem.human_verification.decision
                      )}`}
                    >
                      {selectedItem.human_verification.decision}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-sm font-medium text-slate-100">
                    <UserCheck className="h-4 w-4 text-cyan-400" />
                    {selectedItem.human_verification.is_human_verified
                      ? "Verified by Human Moderator"
                      : "Not Yet Human-Verified"}
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">
                    {selectedItem.human_verification.reviewer_name
                      ? `Reviewed by ${selectedItem.human_verification.reviewer_name} on ${new Date(
                          selectedItem.human_verification.reviewed_at || ""
                        ).toLocaleString()}`
                      : "Awaiting human review decision below."}
                  </p>
                  {selectedItem.human_verification.reviewer_notes && (
                    <p className="mt-1 rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-300">
                      Notes: {selectedItem.human_verification.reviewer_notes}
                    </p>
                  )}
                </div>
              </div>

              {/* Photo & Metadata Evidence */}
              <div className="grid gap-5 rounded-xl border border-slate-700/80 bg-[#0B1426] p-4 md:grid-cols-2">
                <div>
                  <div className="mb-2 text-xs font-semibold text-slate-200">
                    Submitted Citizen Photograph
                  </div>
                  <div className="overflow-hidden rounded-lg border border-slate-800 bg-black">
                    <img
                      src={new URL(selectedItem.report.photo_url, apiOrigin).toString()}
                      alt={selectedItem.report.location_name}
                      className="max-h-72 w-full object-contain"
                    />
                  </div>
                  <div className="mt-3 text-xs text-slate-300">
                    <div className="font-semibold">{selectedItem.report.location_name}</div>
                    <p className="mt-1 text-slate-400">{selectedItem.report.description}</p>
                  </div>
                </div>

                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200">
                      Forensic Metadata &amp; Checks
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRecompute(selectedItem.report.id)}
                      disabled={recomputing}
                      className="rounded border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50"
                    >
                      {recomputing ? "Recomputing..." : "Recompute Checks"}
                    </button>
                  </div>

                  <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <MapPin className="h-3.5 w-3.5 text-cyan-400" /> Submitted GPS
                      </span>
                      <span className="font-mono-tabular text-slate-200">
                        {selectedItem.report.latitude.toFixed(5)},{" "}
                        {selectedItem.report.longitude.toFixed(5)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Photo EXIF GPS</span>
                      <span className="font-mono-tabular text-slate-200">
                        {selectedItem.report.photo_latitude !== null &&
                        selectedItem.report.photo_longitude !== null
                          ? `${selectedItem.report.photo_latitude.toFixed(5)}, ${selectedItem.report.photo_longitude.toFixed(5)}`
                          : "Unavailable"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Metadata Status</span>
                      <span className="font-mono-tabular text-cyan-300">
                        {selectedItem.report.photo_metadata_status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-slate-400">
                        <Clock className="h-3.5 w-3.5 text-cyan-400" /> Photo Capture Date
                      </span>
                      <span className="font-mono-tabular text-slate-200">
                        {selectedItem.report.photo_capture_date || "Not embedded"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Corroborating Reports (1.5km)</span>
                      <span className="font-mono-tabular text-emerald-300">
                        {selectedItem.automated_assessment.corroborating_report_ids.length}
                      </span>
                    </div>
                  </div>

                  {/* Factor Breakdown */}
                  <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                    <div className="text-[11px] font-semibold text-slate-300">
                      Automated Factor Breakdown
                    </div>
                    {Object.entries(selectedItem.automated_assessment.score_breakdown).map(
                      ([key, val]) => {
                        const meta = BREAKDOWN_LABELS[key] || { label: key, max: 20 };
                        const isPenalty = val < 0;
                        const pct =
                          meta.max > 0 ? Math.min(100, Math.max(0, (val / meta.max) * 100)) : 100;
                        return (
                          <div key={key} className="space-y-1">
                            <div className="flex justify-between text-[11px]">
                              <span className="text-slate-400">{meta.label}</span>
                              <span
                                className={`font-mono-tabular ${
                                  isPenalty ? "text-rose-300" : "text-slate-200"
                                }`}
                              >
                                {isPenalty ? val : `+${val}`}
                                {meta.max > 0 ? ` / ${meta.max}` : ""}
                              </span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                              <div
                                className={`h-full rounded-full ${
                                  isPenalty ? "bg-rose-500" : "bg-cyan-400"
                                }`}
                                style={{ width: `${val === 0 && isPenalty ? 0 : pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>
              </div>

              {/* Reasons & Warnings */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-4">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                    <CheckCircle2 className="h-4 w-4" /> Explainable Scoring Reasons
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-300">
                    {selectedItem.automated_assessment.reasons.map((r, idx) => (
                      <li
                        key={idx}
                        className="rounded border border-slate-800 bg-slate-900/60 px-2.5 py-1.5"
                      >
                        {r}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl border border-slate-700/80 bg-[#0B1426] p-4">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                    <AlertTriangle className="h-4 w-4" /> Automated Review Warnings
                  </div>
                  {selectedItem.automated_assessment.warnings.length === 0 ? (
                    <p className="text-xs text-emerald-300">
                      No automated anomalies or warnings flagged.
                    </p>
                  ) : (
                    <ul className="space-y-1.5 text-xs text-amber-200">
                      {selectedItem.automated_assessment.warnings.map((w, idx) => (
                        <li
                          key={idx}
                          className="rounded border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5"
                        >
                          {w}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Moderator Human Verification Actions */}
              <div className="rounded-xl border border-cyan-500/25 bg-[#0B1426] p-4">
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wider text-cyan-300 uppercase">
                  <ShieldAlert className="h-4 w-4" />
                  Human Moderator Decision (Updates Live Map &amp; Routing Eligibility)
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      Moderator Name
                    </label>
                    <input
                      type="text"
                      value={reviewerName}
                      onChange={(e) => setReviewerName(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-[#070D1A] px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      Verification Notes (Optional)
                    </label>
                    <input
                      type="text"
                      value={reviewerNotes}
                      onChange={(e) => setReviewerNotes(e.target.value)}
                      placeholder="e.g., Confirmed against nearby GHMC drain overflow"
                      className="w-full rounded-lg border border-slate-700 bg-[#070D1A] px-3 py-2 text-xs text-white outline-none focus:border-cyan-400"
                    />
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      void handleModeratorDecision(selectedItem.report.id, "VERIFIED")
                    }
                    className="flex items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-4 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/30 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Verify Report
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      void handleModeratorDecision(selectedItem.report.id, "NEEDS_INFO")
                    }
                    className="flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                  >
                    <HelpCircle className="h-4 w-4" /> Needs Info
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      void handleModeratorDecision(selectedItem.report.id, "REJECTED")
                    }
                    className="flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" /> Reject Report
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
