
import { useEffect, useState, type FormEvent } from "react";
import { apiClient } from "../../services/api";
import type { TrustReportItem } from "../../types/system";

interface LocationData {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

interface PhotonFeature {
  properties: {
    name?: string;
    street?: string;
    district?: string;
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    country?: string;
  };
  geometry: { coordinates: [number, number] };
}

interface PhotonResponse {
  features: PhotonFeature[];
}

interface ReportSubmissionResponse {
  message: string;
  duplicate_detected: boolean;
  duplicate_match_type: string | null;
  duplicate_of_report_id: string | null;
  perceptual_distance: number | null;
  metadata: {
    capture_date: string | null;
    gps_available: boolean;
    gps_distance_from_report_meters: number | null;
    status: string;
  };
  human_review_required: boolean;
  review_warnings: string[];
  report: {
    id: string;
    status: string;
  };
}

type ReportSource = "SELF" | "ON_BEHALF";

function formatAddress(properties: PhotonFeature["properties"]): string {
  return [
    properties.name,
    properties.street,
    properties.district,
    properties.city || properties.town || properties.village,
    properties.state,
    properties.country,
  ]
    .filter(Boolean)
    .filter((value, index, array) => array.indexOf(value) === index)
    .join(", ");
}

function metadataLabel(status: string): string {
  const labels: Record<string, string> = {
    GPS_MATCH: "Photo GPS matches the reported location.",
    GPS_MISMATCH: "Photo GPS differs from the reported location.",
    NO_EXIF: "No EXIF metadata found. This does not prove the photo is fake.",
    GPS_UNAVAILABLE: "Photo GPS information is unavailable.",
    EXIF_UNREADABLE: "Photo metadata could not be read.",
    NOT_CHECKED: "Photo metadata has not been checked.",
  };

  return labels[status] || `Metadata status: ${status}`;
}

export function CitizenReportPanel() {
  const [reportSource, setReportSource] = useState<ReportSource>("SELF");

  const [location, setLocation] = useState<LocationData | null>(null);
  const [locationName, setLocationName] = useState("");
  const [locationStatus, setLocationStatus] = useState(
    "Detect your location to continue."
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<PhotonFeature[]>([]);
  const [searching, setSearching] = useState(false);
  const [sourceDetails, setSourceDetails] = useState("");

  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [description, setDescription] = useState("");

  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [submissionResult, setSubmissionResult] =
    useState<ReportSubmissionResponse | null>(null);
  const [trustDetails, setTrustDetails] = useState<TrustReportItem | null>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  function changeReportSource(source: ReportSource) {
    setReportSource(source);
    setLocation(null);
    setLocationName("");
    setLocationStatus("Please select the flooded location.");
    setSearchQuery("");
    setSearchResults([]);
    setSourceDetails("");
    setMessage("");
    setSubmissionResult(null);
  }

  async function detectLocation() {
    if (!navigator.geolocation) {
      setLocationStatus("Your browser does not support GPS location.");
      return;
    }

    setLocating(true);
    setMessage("");
    setSubmissionResult(null);
    setLocationStatus("Detecting your GPS location...");

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;

        const gpsLocation: LocationData = {
          latitude: lat,
          longitude: lng,
          accuracy: position.coords.accuracy,
        };

        try {
          const response = await fetch(
            `https://photon.komoot.io/reverse/?lat=${lat}&lon=${lng}`
          );

          if (!response.ok) throw new Error("Address lookup failed");

          const data: PhotonResponse = await response.json();
          const place = data.features?.[0]?.properties;
          const address = place ? formatAddress(place) : "";

          if (!address) {
            setLocation(null);
            setLocationName("");
            setLocationStatus(
              "GPS detected, but readable address was not found."
            );
            return;
          }

          setLocation(gpsLocation);
          setLocationName(address);
          setLocationStatus("Your location was detected successfully.");
        } catch {
          setLocation(null);
          setLocationName("");
          setLocationStatus("Address lookup failed. Please try again.");
        } finally {
          setLocating(false);
        }
      },
      (error) => {
        setLocating(false);

        if (error.code === error.PERMISSION_DENIED) {
          setLocationStatus("Location permission denied. Please allow GPS access.");
        } else if (error.code === error.TIMEOUT) {
          setLocationStatus("GPS request timed out. Please try again.");
        } else {
          setLocationStatus("Unable to detect your location.");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 0,
      }
    );
  }

  async function searchLocation() {
    if (!searchQuery.trim()) {
      setLocationStatus("Please enter an area or landmark to search.");
      return;
    }

    setSearching(true);
    setSearchResults([]);
    setLocation(null);
    setLocationName("");
    setMessage("");
    setSubmissionResult(null);
    setLocationStatus("Searching for locations...");

    try {
      const query = encodeURIComponent(
        `${searchQuery.trim()}, Hyderabad, Telangana, India`
      );

      const response = await fetch(
        `https://photon.komoot.io/api/?q=${query}&limit=6&lang=en`
      );

      if (!response.ok) throw new Error("Location search failed");

      const data: PhotonResponse = await response.json();
      setSearchResults(data.features || []);

      if (!data.features?.length) {
        setLocationStatus("No matching locations found. Try another search.");
      } else {
        setLocationStatus("Select the correct flooded location below.");
      }
    } catch {
      setLocationStatus("Unable to search locations. Check your internet connection.");
    } finally {
      setSearching(false);
    }
  }

  function selectSearchResult(feature: PhotonFeature) {
    const [longitude, latitude] = feature.geometry.coordinates;
    const address = formatAddress(feature.properties);

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180 ||
      !address
    ) {
      setLocationStatus("This search result has invalid location details.");
      return;
    }

    setLocation({ latitude, longitude, accuracy: null });
    setLocationName(address);
    setSearchResults([]);
    setLocationStatus("Flooded location selected successfully.");
  }

  function handlePhotoChange(file: File | null) {
    setSubmissionResult(null);

    if (!file) {
      setPhoto(null);
      setPreview("");
      return;
    }

    const allowedTypes = ["image/jpeg", "image/png", "image/webp"];

    if (!allowedTypes.includes(file.type)) {
      setMessage("Please select a JPEG, PNG or WebP image.");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setMessage("The photograph must be smaller than 10 MB.");
      return;
    }

    setMessage("");
    setPhoto(file);
    setPreview(URL.createObjectURL(file));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setSubmissionResult(null);

    if (!location || !locationName.trim()) {
      setMessage("Please select the flooded location first.");
      return;
    }

    if (!photo) {
      setMessage("Please take or upload a photograph.");
      return;
    }

    if (!description.trim()) {
      setMessage("Please describe the flooding.");
      return;
    }

    setSubmitting(true);

    const formData = new FormData();
    formData.append("location_name", locationName.trim());
    formData.append("description", description.trim());
    formData.append("latitude", String(location.latitude));
    formData.append("longitude", String(location.longitude));
    formData.append("report_source", reportSource);
    formData.append("photo", photo);

    if (reportSource === "ON_BEHALF" && sourceDetails.trim()) {
      formData.append("source_details", sourceDetails.trim());
    }

    try {
      const response = await apiClient.post<ReportSubmissionResponse>(
        "/reports/",
        formData
      );

      setSubmissionResult(response.data);
      setTrustDetails(null);

      try {
        const trustResponse = await apiClient.get<TrustReportItem>(
          `/trust/reports/${response.data.report.id}`
        );
        setTrustDetails(trustResponse.data);
      } catch {
        // Keep report submission resilient even if trust fetch lags.
      }

      setLocation(null);
      setLocationName("");
      setLocationStatus("Location not selected.");
      setSearchQuery("");
      setSearchResults([]);
      setSourceDetails("");
      setPhoto(null);
      setPreview("");
      setDescription("");
    } catch (error: unknown) {
      const apiError = error as {
        response?: { data?: { detail?: string } };
      };

      setMessage(
        apiError.response?.data?.detail ||
          "Unable to submit the report. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto bg-[#070D1A] p-4 text-slate-100 md:p-8">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-cyan-400">
            Community Flood Intelligence
          </p>
          <h1 className="mt-2 text-2xl font-bold">Report Flooding</h1>
          <p className="mt-2 text-sm text-slate-400">
            Report flooding at your location or share an observation from another area.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-6 rounded-xl border border-slate-700 bg-[#0B1426] p-5"
        >
          <div>
            <label className="mb-3 block text-sm font-semibold">
              1. Where is the flooding?
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => changeReportSource("SELF")}
                className={`rounded-lg border p-4 text-left transition ${
                  reportSource === "SELF"
                    ? "border-cyan-400 bg-cyan-500/15 text-cyan-300"
                    : "border-slate-700 bg-slate-800/50 text-slate-300"
                }`}
              >
                <span className="block font-semibold">My Location</span>
                <span className="mt-1 block text-xs text-slate-400">
                  Detect my current GPS location.
                </span>
              </button>

              <button
                type="button"
                onClick={() => changeReportSource("ON_BEHALF")}
                className={`rounded-lg border p-4 text-left transition ${
                  reportSource === "ON_BEHALF"
                    ? "border-cyan-400 bg-cyan-500/15 text-cyan-300"
                    : "border-slate-700 bg-slate-800/50 text-slate-300"
                }`}
              >
                <span className="block font-semibold">Another Location</span>
                <span className="mt-1 block text-xs text-slate-400">
                  Report a flooded area elsewhere.
                </span>
              </button>
            </div>
          </div>

          {reportSource === "SELF" ? (
            <button
              type="button"
              onClick={detectLocation}
              disabled={locating}
              className="w-full rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-4 py-3 text-sm font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
            >
              {locating ? "Detecting location..." : "Detect My GPS Location"}
            </button>
          ) : (
            <div className="space-y-3">
              <label className="block text-sm font-semibold">
                Search the flooded area
              </label>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void searchLocation();
                    }
                  }}
                  placeholder="Example: Kukatpally, Hyderabad"
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-[#070D1A] p-3 text-sm text-white outline-none focus:border-cyan-400"
                />

                <button
                  type="button"
                  onClick={() => void searchLocation()}
                  disabled={searching}
                  className="rounded-lg bg-cyan-500 px-5 py-3 text-sm font-bold text-[#07111F] hover:bg-cyan-400 disabled:opacity-50"
                >
                  {searching ? "Searching..." : "Search"}
                </button>
              </div>

              {searchResults.length > 0 && (
                <div className="space-y-2 rounded-lg border border-slate-700 p-3">
                  <p className="text-xs text-slate-400">
                    Select the correct location:
                  </p>

                  {searchResults.map((feature, index) => {
                    const address = formatAddress(feature.properties);

                    return (
                      <button
                        key={`${address}-${index}`}
                        type="button"
                        onClick={() => selectSearchResult(feature)}
                        className="block w-full rounded-lg border border-slate-700 bg-slate-800/60 p-3 text-left text-sm text-slate-200 hover:border-cyan-400"
                      >
                        <span className="font-medium">{address}</span>
                        <span className="mt-1 block text-xs text-cyan-300">
                          Select this location
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div>
                <label className="mb-2 block text-sm font-semibold">
                  Who shared this report? (Optional)
                </label>
                <input
                  type="text"
                  value={sourceDetails}
                  onChange={(event) => setSourceDetails(event.target.value)}
                  maxLength={255}
                  placeholder="Example: Friend or local resident"
                  className="w-full rounded-lg border border-slate-700 bg-[#070D1A] p-3 text-sm text-white outline-none focus:border-cyan-400"
                />
              </div>
            </div>
          )}

          <p className="text-xs text-slate-400">{locationStatus}</p>

          {location && (
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3">
              <p className="text-sm font-semibold text-emerald-300">
                Selected flooded location
              </p>
              <p className="mt-1 text-sm text-slate-200">{locationName}</p>
              <p className="mt-2 text-xs text-slate-400">
                Latitude: {location.latitude.toFixed(6)}
              </p>
              <p className="text-xs text-slate-400">
                Longitude: {location.longitude.toFixed(6)}
              </p>

              {location.accuracy !== null ? (
                <p className="mt-1 text-xs text-slate-400">
                  GPS accuracy: approximately {Math.round(location.accuracy)} metres
                </p>
              ) : (
                <p className="mt-1 text-xs text-amber-300">
                  Search-based location. The photo has not been GPS-verified.
                </p>
              )}
            </div>
          )}

          <div>
            <label className="mb-2 block text-sm font-semibold">
              2. Photograph of the affected area
            </label>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              onChange={(event) =>
                handlePhotoChange(event.target.files?.[0] || null)
              }
              className="block w-full text-sm text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-cyan-500/15 file:px-4 file:py-2 file:text-cyan-300"
            />

            {preview && (
              <img
                src={preview}
                alt="Selected flood report photograph"
                className="mt-4 max-h-64 w-full rounded-lg object-contain"
              />
            )}
          </div>

          <div>
            <label className="mb-2 block text-sm font-semibold">
              3. Describe what is happening
            </label>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Describe the flooding you observed."
              rows={4}
              className="w-full rounded-lg border border-slate-700 bg-[#070D1A] p-3 text-sm text-white outline-none focus:border-cyan-400"
            />
          </div>

          {reportSource === "ON_BEHALF" && (
            <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200">
              Upload a genuine photograph shared by the person or captured at
              the reported location. A searched location does not verify the
              photograph's GPS.
            </p>
          )}

          {message && (
            <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300">
              {message}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || !location || !photo}
            className="w-full rounded-lg bg-cyan-500 px-4 py-3 font-bold text-[#07111F] hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? "Submitting Report..." : "Submit Flood Report"}
          </button>

          {submissionResult && (
            <div className="space-y-4 rounded-xl border border-cyan-500/30 bg-slate-900 p-4">
              <div>
                <p className="text-sm font-bold text-cyan-300">
                  Report submitted
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  {submissionResult.message}
                </p>
                <p className="mt-2 break-all text-xs text-slate-300">
                  Report ID: {submissionResult.report.id}
                </p>
                <p className="mt-1 text-xs text-slate-300">
                  Report status: {submissionResult.report.status}
                </p>
              </div>

              <div className="border-t border-slate-700 pt-3">
                <p className="text-sm font-bold text-white">
                  Trust Engine Checks
                </p>

                <p className="mt-2 text-sm text-slate-300">
                  {metadataLabel(submissionResult.metadata.status)}
                </p>

                {submissionResult.metadata.capture_date && (
                  <p className="mt-1 text-xs text-slate-400">
                    Photo capture date: {submissionResult.metadata.capture_date}
                  </p>
                )}

                {submissionResult.metadata.gps_distance_from_report_meters !== null && (
                  <p className="mt-1 text-xs text-slate-400">
                    Photo GPS distance from report location:{" "}
                    {Math.round(
                      submissionResult.metadata.gps_distance_from_report_meters
                    )} metres
                  </p>
                )}

                <p className="mt-2 text-sm text-slate-300">
                  Duplicate detected:{" "}
                  {submissionResult.duplicate_detected ? "Yes" : "No"}
                </p>

                {submissionResult.duplicate_match_type && (
                  <p className="text-xs text-amber-300">
                    Match type: {submissionResult.duplicate_match_type}
                  </p>
                )}

                {submissionResult.duplicate_of_report_id && (
                  <p className="break-all text-xs text-slate-400">
                    Matching report ID: {submissionResult.duplicate_of_report_id}
                  </p>
                )}

                <p
                  className={`mt-3 text-sm font-semibold ${
                    submissionResult.human_review_required
                      ? "text-amber-300"
                      : "text-slate-300"
                  }`}
                >
                  {submissionResult.human_review_required
                    ? "Manual review required"
                    : "No automatic review flag"}
                </p>

                {submissionResult.review_warnings.length > 0 && (
                  <div className="mt-2 space-y-2">
                    <p className="text-xs font-semibold text-amber-300">
                      Review warnings
                    </p>
                    {submissionResult.review_warnings.map((warning, index) => (
                      <p
                        key={index}
                        className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-200"
                      >
                        {warning}
                      </p>
                    ))}
                  </div>
                )}

                <p className="mt-3 text-xs text-slate-500">
                  These checks help identify reports needing review. They do
                  not prove that a photograph is genuine or fake.
                </p>

                {trustDetails && (
                  <div className="mt-4 rounded-lg border border-cyan-500/25 bg-[#070D1A] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cyan-300">
                        Automated Trust Score:{" "}
                        {trustDetails.automated_assessment.trust_score} / 100 (
                        {trustDetails.automated_assessment.trust_band})
                      </span>
                      <span className="rounded border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-200">
                        Human Status: {trustDetails.human_verification.decision}
                      </span>
                    </div>
                    <ul className="mt-2 space-y-1 text-[11px] text-slate-300">
                      {trustDetails.automated_assessment.reasons.map((reason, idx) => (
                        <li key={idx}>• {reason}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
