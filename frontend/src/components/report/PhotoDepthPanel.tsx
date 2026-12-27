

import { useEffect, useRef, useState } from "react";
import { apiClient } from "../../services/api";

interface Point {
  x: number;
  y: number;
}

interface AnalysisResult {
  status: string;
  method: string;
  provenance: string;
  image: {
    width: number;
    height: number;
    format: string;
  };
  calibration: {
    reference_height_cm: number;
    reference_height_pixels: number;
    cm_per_pixel: number;
  };
  estimate: {
    water_depth_cm: number;
    water_depth_m: number;
    confidence: string;
  };
  limitations: string[];
}

const pointLabels = [
  "Reference top",
  "Reference bottom",
  "Water surface",
  "Ground level",
];

export function PhotoDepthPanel() {
  const [file, setFile] = useState<File | null>(null);
  const [referenceCm, setReferenceCm] = useState("100");
  const [points, setPoints] = useState<Point[]>([]);
  const [imageSize, setImageSize] = useState({
    width: 0,
    height: 0,
  });

  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");

  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }

    const url = URL.createObjectURL(file);
    setPreview(url);

    return () => URL.revokeObjectURL(url);
  }, [file]);

  const handleImageClick = (
    event: React.MouseEvent<HTMLImageElement>
  ) => {
    if (points.length >= 4) return;

    const image = event.currentTarget;
    const rect = image.getBoundingClientRect();

    const x = (event.clientX - rect.left) *
      (image.naturalWidth / rect.width);

    const y = (event.clientY - rect.top) *
      (image.naturalHeight / rect.height);

    setPoints((previous) => [
      ...previous,
      { x, y },
    ]);

    setResult(null);
    setError("");
  };

  const resetPoints = () => {
    setPoints([]);
    setResult(null);
    setError("");
  };

  async function handleAnalyze() {
    setError("");
    setResult(null);

    if (!file) {
      setError("Please upload a photograph first.");
      return;
    }

    if (points.length !== 4) {
      setError("Please mark all four measurement points on the image.");
      return;
    }

    const referencePixels = Math.abs(points[1].y - points[0].y);
    const waterPixels = Math.abs(points[3].y - points[2].y);

    if (Number(referenceCm) <= 0 || !referenceCm) {
      setError("Enter a valid known reference height.");
      return;
    }

    if (referencePixels < 1 || waterPixels < 1) {
      setError("The selected measurement points are too close together.");
      return;
    }

    const formData = new FormData();
    formData.append("image", file);
    formData.append("reference_height_cm", referenceCm);
    formData.append("reference_height_pixels", String(referencePixels));
    formData.append("water_depth_pixels", String(waterPixels));

    try {
      setLoading(true);

      const response = await apiClient.post<AnalysisResult>(
        "/photo-depth/analyze",
        formData,
        {
          headers: {
            "Content-Type": "multipart/form-data",
          },
          timeout: 30000,
        }
      );

      setResult(response.data);
    } catch (err: unknown) {
      const message =
        typeof err === "object" &&
        err !== null &&
        "response" in err &&
        typeof err.response === "object" &&
        err.response !== null &&
        "data" in err.response &&
        typeof err.response.data === "object" &&
        err.response.data !== null &&
        "detail" in err.response.data
          ? String(err.response.data.detail)
          : "Unable to analyse the photograph. Check your backend connection.";

      setError(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto bg-[#070D1A] p-5 md:p-8">
      <div className="mx-auto max-w-5xl space-y-6">

        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-400">
            M4 · Computer Vision
          </div>

          <h1 className="mt-2 text-2xl font-bold text-white">
            AI Photo Lab
          </h1>

          <p className="mt-2 text-sm text-slate-400">
            Upload a flood photograph and mark measurement points
            directly on the image to estimate water depth.
          </p>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-200">
          <strong>Experimental estimation:</strong> This version
          calculates pixel distances from your selected points.
          It does not automatically detect water or independently
          validate actual flood depth.
        </div>

        <section className="rounded-xl border border-slate-700 bg-[#0B1426] p-5">
          <h2 className="mb-4 text-sm font-semibold text-white">
            01 · Upload photograph
          </h2>

          <label className="block cursor-pointer rounded-xl border border-dashed border-cyan-500/40 bg-slate-900/50 p-6 text-center">
            <div className="text-sm font-medium text-cyan-200">
              Choose flood photograph
            </div>

            <p className="mt-2 text-xs text-slate-500">
              JPEG, PNG or WEBP · Maximum 10 MB
            </p>

            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="mt-4 block w-full text-xs text-slate-400"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setPoints([]);
                setResult(null);
                setError("");
              }}
            />
          </label>
        </section>

        {preview && (
          <section className="rounded-xl border border-slate-700 bg-[#0B1426] p-5">
            <h2 className="mb-2 text-sm font-semibold text-white">
              02 · Select measurement points
            </h2>

            <p className="mb-4 text-xs text-slate-400">
              Click the image in this exact order:
            </p>

            <div className="mb-4 space-y-2">
              {pointLabels.map((label, index) => (
                <div
                  key={label}
                  className={`text-xs ${
                    points.length > index
                      ? "text-emerald-300"
                      : "text-slate-400"
                  }`}
                >
                  {points.length > index ? "✓" : `${index + 1}.`} {label}
                </div>
              ))}
            </div>

            <div className="overflow-auto rounded-lg border border-slate-700 bg-black p-2 text-center">
              <div className="relative inline-block max-w-full">
                <img
                  ref={imageRef}
                  src={preview}
                  alt="Uploaded flood photograph. Click to mark measurement points."
                  onLoad={(event) => {
                    setImageSize({
                      width: event.currentTarget.naturalWidth,
                      height: event.currentTarget.naturalHeight,
                    });
                  }}
                  onClick={handleImageClick}
                  className="block max-h-[420px] max-w-full w-auto h-auto cursor-crosshair"
                />

                {points.map((point, index) => (
                  <div
                    key={index}
                    className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-cyan-500 text-[10px] font-bold text-white"
                    style={{
                      left: `${(point.x / imageSize.width) * 100}%`,
                      top: `${(point.y / imageSize.height) * 100}%`,
                      width: "23px",
                      height: "23px",
                    }}
                  >
                    {index + 1}
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-400">
                {points.length}/4 points selected
              </p>

              <button
                type="button"
                onClick={resetPoints}
                className="rounded-lg border border-slate-600 px-4 py-2 text-xs text-white hover:bg-slate-800"
              >
                Reset points
              </button>
            </div>
          </section>
        )}

        <section className="rounded-xl border border-slate-700 bg-[#0B1426] p-5">
          <h2 className="mb-4 text-sm font-semibold text-white">
            03 · Reference calibration
          </h2>

          <label className="mb-2 block text-xs text-slate-400">
            Known reference object height (cm)
          </label>

          <input
            type="number"
            min="0.01"
            step="any"
            value={referenceCm}
            onChange={(event) => setReferenceCm(event.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-[#070D1A] px-3 py-3 text-sm text-white outline-none focus:border-cyan-400"
            placeholder="Example: 100"
          />

          <p className="mt-2 text-xs text-slate-500">
            Use the actual known height of the reference object
            visible in the photograph.
          </p>

          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loading || !file || points.length !== 4}
            className="mt-5 w-full rounded-lg bg-cyan-500 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Analysing..." : "Calculate Water Depth"}
          </button>
        </section>

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {error}
          </div>
        )}

        {result && (
          <section className="rounded-xl border border-cyan-500/30 bg-[#0B1426] p-5">
            <div className="text-xs font-semibold uppercase tracking-widest text-cyan-400">
              Analysis result
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <div className="rounded-lg bg-slate-900 p-4">
                <p className="text-xs text-slate-400">Estimated depth</p>
                <p className="mt-2 text-3xl font-bold text-cyan-300">
                  {result.estimate.water_depth_cm} cm
                </p>
              </div>

              <div className="rounded-lg bg-slate-900 p-4">
                <p className="text-xs text-slate-400">Depth in metres</p>
                <p className="mt-2 text-3xl font-bold text-white">
                  {result.estimate.water_depth_m} m
                </p>
              </div>

              <div className="rounded-lg bg-slate-900 p-4">
                <p className="text-xs text-slate-400">Image resolution</p>
                <p className="mt-2 text-lg font-bold text-white">
                  {result.image.width} × {result.image.height}
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
              <p className="text-sm font-semibold text-amber-300">
                Validation status: {result.estimate.confidence}
              </p>

              <p className="mt-1 text-xs text-slate-400">
                Method: {result.method}
              </p>

              <p className="mt-1 text-xs text-slate-400">
                Provenance: {result.provenance}
              </p>
            </div>

            <h3 className="mt-5 text-sm font-semibold text-white">
              Measurement limitations
            </h3>

            <ul className="mt-2 list-disc space-y-2 pl-5 text-xs text-slate-400">
              {result.limitations.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </section>
        )}

      </div>
    </div>
  );
}

