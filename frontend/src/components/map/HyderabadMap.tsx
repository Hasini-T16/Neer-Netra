
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Compass, Layers, LocateFixed, Search, X } from "lucide-react";
import { ProvenanceBadge } from "../common/ProvenanceBadge";
import { apiClient } from "../../services/api";
import type { DataOrigin } from "../../types/system";

type BasemapMode = "dark" | "osm";

interface LayerToggleState {
  aoiBoundary: boolean;
  citizenReports: boolean;
  sentinelSar: boolean;
  demTerrain: boolean;
  digitalTwin: boolean;
  roadRisk: boolean;
}

interface CitizenReport {
  id: string;
  location_name: string;
  description: string;
  latitude: number;
  longitude: number;
  photo_url: string;
  depth_cm: number | null;
  report_source: "SELF" | "ON_BEHALF";
  source_details: string | null;
  status: string;
  created_at: string;
}

interface SearchResult {
  name: string;
  address: string;
  lat: number;
  lon: number;
}

const HYDERABAD_CENTER: [number, number] = [17.385, 78.4867];

const UPCOMING_LAYERS: Array<{
  key: keyof LayerToggleState;
  label: string;
  milestone: string;
  origin: DataOrigin;
  availableNow?: boolean;
}> = [
  {
    key: "aoiBoundary",
    label: "Phase 1 Ward Boundaries (4 ULBs)",
    milestone: "Active",
    origin: "REAL",
    availableNow: true,
  },
  {
    key: "citizenReports",
    label: "Citizen Flood Reports",
    milestone: "Active",
    origin: "REAL",
    availableNow: true,
  },
  {
    key: "sentinelSar",
    label: "Sentinel-1 SAR (VV Backscatter)",
    milestone: "M6 Live",
    origin: "REAL",
    availableNow: true,
  },
  {
    key: "demTerrain",
    label: "Copernicus DEM Elevation Grid",
    milestone: "M6 Live",
    origin: "REAL",
    availableNow: true,
  },
  {
    key: "digitalTwin",
    label: "Digital Twin Runoff Zones",
    milestone: "M7 Live",
    origin: "SIMULATED",
    availableNow: true,
  },
  {
    key: "roadRisk",
    label: "Flood-Penalized Road Segments",
    milestone: "M8 Live",
    origin: "REAL",
    availableNow: true,
  },
];

function createReportPopup(
  report: CitizenReport,
  apiOrigin: string
): HTMLDivElement {
  const container = L.DomUtil.create("div") as HTMLDivElement;
  container.style.width = "250px";
  container.style.color = "#172033";
  container.style.fontFamily = "Arial, sans-serif";

  const title = L.DomUtil.create("strong", "", container);
  title.textContent = report.location_name;
  title.style.display = "block";
  title.style.fontSize = "13px";
  title.style.marginBottom = "8px";

  const status = L.DomUtil.create("p", "", container);
  const isVerified = report.status.toUpperCase() === "VERIFIED";

  status.textContent = isVerified
    ? "VERIFIED REPORT"
    : `${report.status.toUpperCase()} — NOT YET VERIFIED`;

  status.style.fontWeight = "bold";
  status.style.fontSize = "11px";
  status.style.color = isVerified ? "#15803d" : "#b45309";
  status.style.margin = "0 0 8px";

  const description = L.DomUtil.create("p", "", container);
  description.textContent = report.description;
  description.style.fontSize = "12px";
  description.style.margin = "0 0 8px";

  if (report.photo_url) {
    const photo = L.DomUtil.create("img", "", container);
    photo.src = new URL(report.photo_url, apiOrigin).toString();
    photo.alt = "Citizen-submitted flood report photograph";
    photo.style.width = "100%";
    photo.style.maxHeight = "150px";
    photo.style.objectFit = "cover";
    photo.style.borderRadius = "6px";
    photo.style.marginBottom = "8px";
    photo.onerror = () => photo.remove();
  }

  const source = L.DomUtil.create("p", "", container);
  source.textContent =
    report.report_source === "SELF"
      ? "Submitted by: Person at reported location"
      : `Submitted on behalf of someone${
          report.source_details ? ` (${report.source_details})` : ""
        }`;

  source.style.fontSize = "11px";
  source.style.margin = "0 0 5px";

  const date = L.DomUtil.create("p", "", container);
  const parsedDate = new Date(report.created_at);

  date.textContent = `Submitted: ${
    Number.isNaN(parsedDate.getTime())
      ? "Date unavailable"
      : parsedDate.toLocaleString()
  }`;

  date.style.fontSize = "10px";
  date.style.color = "#475569";
  date.style.margin = "0";

  return container;
}

export function HyderabadMap() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const wardLayerRef = useRef<L.GeoJSON | null>(null);
  const reportLayerRef = useRef<L.LayerGroup | null>(null);
  const sarLayerRef = useRef<L.ImageOverlay | null>(null);
  const demLayerRef = useRef<L.GeoJSON | null>(null);
  const twinLayerRef = useRef<L.GeoJSON | null>(null);
  const roadRiskLayerRef = useRef<L.GeoJSON | null>(null);

  const [layerNotice, setLayerNotice] = useState<string>("");

  const [basemap, setBasemap] = useState<BasemapMode>("osm");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [reportCount, setReportCount] = useState(0);

  const [layersOpen, setLayersOpen] = useState(true);

  const [cursorCoords, setCursorCoords] = useState({
    lat: HYDERABAD_CENTER[0],
    lng: HYDERABAD_CENTER[1],
  });

  const [zoomLevel, setZoomLevel] = useState(12);

  const [layerState, setLayerState] = useState<LayerToggleState>({
    aoiBoundary: true,
    citizenReports: false,
    sentinelSar: false,
    demTerrain: false,
    digitalTwin: false,
    roadRisk: false,
  });

  // Create the Leaflet map.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: HYDERABAD_CENTER,
      zoom: 12,
      minZoom: 10,
      maxZoom: 18,
      zoomControl: false,
    });

    L.control.zoom({ position: "bottomright" }).addTo(map);

    L.control
      .scale({ position: "bottomright", imperial: false })
      .addTo(map);

    map.on("mousemove", (event: L.LeafletMouseEvent) => {
      setCursorCoords({
        lat: event.latlng.lat,
        lng: event.latlng.lng,
      });
    });

    map.on("zoomend", () => {
      setZoomLevel(map.getZoom());
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });

    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();

      mapRef.current = null;
      tileLayerRef.current = null;
      wardLayerRef.current = null;
      reportLayerRef.current = null;
    };
  }, []);

  // Switch between map backgrounds.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const url =
      basemap === "dark"
        ? "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        : "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

    const attribution =
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

    tileLayerRef.current = L.tileLayer(url, {
      attribution,
      maxZoom: 19,
    }).addTo(map);
  }, [basemap]);

  // Load the existing Phase 1 ward boundaries.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    let cancelled = false;
    let wardLayer: L.GeoJSON | null = null;

    fetch("/data/urban_municipal_wards.geojson")
      .then((response) => {
        if (!response.ok) {
          throw new Error(`GeoJSON request failed: ${response.status}`);
        }

        return response.json();
      })
      .then((data: GeoJSON.FeatureCollection) => {
        if (cancelled) return;

        const municipalityColors: Record<string, string> = {
          Meerpet: "#22d3ee",
          Nizampet: "#a78bfa",
          Badangpet: "#f59e0b",
          Boduppal: "#34d399",
        };

        wardLayer = L.geoJSON(data, {
          style: (feature) => {
            const ulb = String(feature?.properties?.ULB_Name ?? "");
            const color = municipalityColors[ulb] ?? "#94a3b8";

            return {
              color,
              weight: 1.2,
              opacity: 0.9,
              fillColor: color,
              fillOpacity: 0.08,
            };
          },

          onEachFeature: (feature, layer) => {
            const properties = feature.properties ?? {};
            const ulb = String(properties.ULB_Name ?? "Unknown ULB");
            const ward = String(properties.Ward_No ?? "Unknown");

            layer.bindTooltip(`${ulb} — Ward ${ward}`, {
              sticky: true,
            });

            layer.bindPopup(
              `<strong>${ulb}</strong><br/>Ward: ${ward}<br/><small>Phase 1 ward boundary data</small>`
            );
          },
        });

        wardLayerRef.current = wardLayer;

        if (layerState.aoiBoundary) {
          wardLayer.addTo(map);
        }

        const bounds = wardLayer.getBounds();

        if (bounds.isValid()) {
          map.fitBounds(bounds, {
            padding: [35, 35],
            maxZoom: 12,
          });
        }
      })
      .catch((error: unknown) => {
        console.error("Unable to load Phase 1 ward boundaries:", error);
      });

    return () => {
      cancelled = true;

      if (wardLayer && map.hasLayer(wardLayer)) {
        map.removeLayer(wardLayer);
      }

      if (wardLayerRef.current === wardLayer) {
        wardLayerRef.current = null;
      }
    };
  }, []);

  // Fetch citizen reports and refresh them every 30 seconds.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const reportLayer = L.layerGroup();
    reportLayerRef.current = reportLayer;

    const apiBase =
      apiClient.defaults.baseURL || "http://localhost:8000/api/v1";

    const apiOrigin = new URL(apiBase, window.location.origin).origin;

    let cancelled = false;

    async function loadCitizenReports() {
      try {
        const response = await apiClient.get<CitizenReport[]>("/reports/");

        if (cancelled) return;

        const reports = Array.isArray(response.data) ? response.data : [];

        reportLayer.clearLayers();

        let validReportCount = 0;

        for (const report of reports) {
          const lat = Number(report.latitude);
          const lng = Number(report.longitude);

          if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lng) ||
            lat < -90 ||
            lat > 90 ||
            lng < -180 ||
            lng > 180
          ) {
            continue;
          }

          const isVerified = report.status.toUpperCase() === "VERIFIED";
          const markerColor = isVerified ? "#16a34a" : "#f59e0b";

          const marker = L.circleMarker([lat, lng], {
            radius: 9,
            color: "#ffffff",
            weight: 2,
            fillColor: markerColor,
            fillOpacity: 0.95,
          });

          marker.bindPopup(createReportPopup(report, apiOrigin), {
            maxWidth: 280,
          });

          marker.bindTooltip(
            isVerified ? "Verified report" : "Pending — not verified",
            { direction: "top" }
          );

          marker.addTo(reportLayer);
          validReportCount += 1;
        }

        setReportCount(validReportCount);
      } catch (error) {
        if (!cancelled) {
          console.error("Unable to load citizen flood reports:", error);
        }
      }
    }

    void loadCitizenReports();

    const interval = window.setInterval(() => {
      void loadCitizenReports();
    }, 30000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);

      if (map.hasLayer(reportLayer)) {
        map.removeLayer(reportLayer);
      }

      reportLayer.clearLayers();

      if (reportLayerRef.current === reportLayer) {
        reportLayerRef.current = null;
      }
    };
  }, []);

  // Show or hide the ward boundary layer.
  useEffect(() => {
    const map = mapRef.current;
    const wardLayer = wardLayerRef.current;

    if (!map || !wardLayer) return;

    if (layerState.aoiBoundary && !map.hasLayer(wardLayer)) {
      wardLayer.addTo(map);
    } else if (!layerState.aoiBoundary && map.hasLayer(wardLayer)) {
      map.removeLayer(wardLayer);
    }
  }, [layerState.aoiBoundary]);

  // Show or hide citizen report markers.
  useEffect(() => {
    const map = mapRef.current;
    const reportLayer = reportLayerRef.current;

    if (!map || !reportLayer) return;

    if (layerState.citizenReports && !map.hasLayer(reportLayer)) {
      reportLayer.addTo(map);
    } else if (!layerState.citizenReports && map.hasLayer(reportLayer)) {
      map.removeLayer(reportLayer);
    }
  }, [layerState.citizenReports]);

  // Toggle Sentinel-1 SAR VV Backscatter layer (only when genuine overlay is available).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!layerState.sentinelSar) {
      if (sarLayerRef.current && map.hasLayer(sarLayerRef.current)) {
        map.removeLayer(sarLayerRef.current);
      }
      return;
    }

    let cancelled = false;
    const apiBase = apiClient.defaults.baseURL || "http://localhost:8000/api/v1";
    const apiOrigin = new URL(apiBase, window.location.origin).origin;

    apiClient
      .get("/satellite/sar/scenes")
      .then((res) => {
        if (cancelled) return;
        const sar = res.data;
        if (
          sar?.overlay_available &&
          sar?.active_scene?.preview_url &&
          sar?.active_scene?.overlay_bounds
        ) {
          if (sarLayerRef.current && map.hasLayer(sarLayerRef.current)) {
            map.removeLayer(sarLayerRef.current);
          }
          const imgUrl = new URL(sar.active_scene.preview_url, apiOrigin).toString();
          const overlay = L.imageOverlay(imgUrl, sar.active_scene.overlay_bounds, {
            opacity: 0.58,
          }).addTo(map);
          sarLayerRef.current = overlay;
          const dt = sar.active_scene.acquisition_date
            ? new Date(sar.active_scene.acquisition_date).toLocaleDateString()
            : "Unknown date";
          setLayerNotice(`SAR VV active (${sar.active_scene.platform}, ${dt}).`);
        } else {
          setLayerNotice(sar?.status_note || "Live Sentinel-1 SAR overlay unavailable.");
        }
      })
      .catch(() => {
        if (!cancelled) setLayerNotice("Sentinel-1 SAR service unavailable.");
      });

    return () => {
      cancelled = true;
    };
  }, [layerState.sentinelSar]);

  // Toggle Copernicus DEM Terrain Elevation Grid layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!layerState.demTerrain) {
      if (demLayerRef.current && map.hasLayer(demLayerRef.current)) {
        map.removeLayer(demLayerRef.current);
      }
      return;
    }

    let cancelled = false;
    apiClient
      .get("/satellite/dem/layer")
      .then((res) => {
        if (cancelled) return;
        const dem = res.data;
        if (dem?.status === "AVAILABLE" && dem?.geojson?.features?.length) {
          if (demLayerRef.current && map.hasLayer(demLayerRef.current)) {
            map.removeLayer(demLayerRef.current);
          }
          const bandColor = (band: string) => {
            if (band === "LOW_BASIN") return "#0ea5e9";
            if (band === "LOWER_PLAIN") return "#10b981";
            if (band === "MID_PLATEAU") return "#f59e0b";
            return "#ef4444";
          };
          const layer = L.geoJSON(dem.geojson, {
            style: (feat) => {
              const col = bandColor(String(feat?.properties?.terrain_band ?? ""));
              return { color: col, weight: 0.7, opacity: 0.65, fillColor: col, fillOpacity: 0.22 };
            },
            onEachFeature: (feat, lyr) => {
              const p = feat.properties ?? {};
              lyr.bindPopup(
                `<strong>Copernicus DEM</strong><br/>Elevation: ${p.elevation_m} m<br/>Band: ${p.terrain_band}`
              );
            },
          }).addTo(map);
          demLayerRef.current = layer;
          setLayerNotice(
            `DEM grid active (${dem.summary?.min_elevation_m}m – ${dem.summary?.max_elevation_m}m).`
          );
        } else {
          setLayerNotice(dem?.status_note || "DEM elevation layer unavailable.");
        }
      })
      .catch(() => {
        if (!cancelled) setLayerNotice("DEM elevation service unavailable.");
      });

    return () => {
      cancelled = true;
    };
  }, [layerState.demTerrain]);

  // Toggle Digital Twin Simulated Runoff Zones layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!layerState.digitalTwin) {
      if (twinLayerRef.current && map.hasLayer(twinLayerRef.current)) {
        map.removeLayer(twinLayerRef.current);
      }
      return;
    }

    let cancelled = false;
    apiClient
      .get("/twin/latest")
      .then((res) => {
        if (cancelled) return;
        const twin = res.data;
        if (twin?.geojson?.features?.length) {
          if (twinLayerRef.current && map.hasLayer(twinLayerRef.current)) {
            map.removeLayer(twinLayerRef.current);
          }
          const riskColor = (r: string) => {
            if (r === "CRITICAL") return "#ef4444";
            if (r === "HIGH") return "#f97316";
            if (r === "MODERATE") return "#f59e0b";
            return "#10b981";
          };
          const layer = L.geoJSON(twin.geojson, {
            style: (feat) => {
              const risk = String(feat?.properties?.risk_level ?? "LOW");
              const col = riskColor(risk);
              return {
                color: col,
                weight: 1,
                opacity: 0.8,
                fillColor: col,
                fillOpacity: risk === "LOW" ? 0.1 : 0.35,
              };
            },
            onEachFeature: (feat, lyr) => {
              const p = feat.properties ?? {};
              lyr.bindPopup(
                `<strong style="color:#6d28d9;">SIMULATED: ${p.risk_level}</strong><br/>Accumulation Index: ${p.accumulation_index}<br/>DEM Elev: ${p.elevation_m} m`
              );
            },
          }).addTo(map);
          twinLayerRef.current = layer;
          setLayerNotice(`Digital Twin active: ${twin.scenario_name || "Simulated scenario"}.`);
        } else {
          setLayerNotice("No Digital Twin scenario run yet. Run one in the Digital Twin tab.");
        }
      })
      .catch(() => {
        if (!cancelled) setLayerNotice("Digital Twin layer unavailable.");
      });

    return () => {
      cancelled = true;
    };
  }, [layerState.digitalTwin]);

  // Toggle Flood-Penalized OpenStreetMap Road Segments layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!layerState.roadRisk) {
      if (roadRiskLayerRef.current && map.hasLayer(roadRiskLayerRef.current)) {
        map.removeLayer(roadRiskLayerRef.current);
      }
      return;
    }

    let cancelled = false;
    apiClient
      .get("/routes/network-status")
      .then((res) => {
        if (cancelled) return;
        const data = res.data;
        if (roadRiskLayerRef.current && map.hasLayer(roadRiskLayerRef.current)) {
          map.removeLayer(roadRiskLayerRef.current);
        }
        if (data?.affected_roads_geojson?.features?.length) {
          const layer = L.geoJSON(data.affected_roads_geojson, {
            style: (feat) => {
              const imp = Boolean(feat?.properties?.impassable);
              return { color: imp ? "#ef4444" : "#f59e0b", weight: imp ? 5 : 4, opacity: 0.9 };
            },
            onEachFeature: (feat, lyr) => {
              const p = feat.properties ?? {};
              lyr.bindPopup(
                `<strong>${p.road_name}</strong><br/>Risk: ${p.risk_tier} (×${p.penalty_multiplier})`
              );
            },
          }).addTo(map);
          roadRiskLayerRef.current = layer;
          setLayerNotice(
            `${data.affected_road_segments} flood-affected road segment(s) highlighted.`
          );
        } else {
          setLayerNotice("0 flood-affected road segments flagged on OSM graph.");
        }
      })
      .catch(() => {
        if (!cancelled) setLayerNotice("Road risk status unavailable.");
      });

    return () => {
      cancelled = true;
    };
  }, [layerState.roadRisk]);

  // Search for Hyderabad locations using Photon.
  const handleSearch = async () => {
    const query = searchQuery.trim();

    if (!query) {
      setSearchError("Enter a location to search.");
      setSearchResults([]);
      return;
    }

    setSearchLoading(true);
    setSearchError("");
    setSearchResults([]);

    try {
      const params = new URLSearchParams({
        q: `${query}, Hyderabad, Telangana, India`,
        limit: "6",
        lang: "en",
      });

      const response = await fetch(
        `https://photon.komoot.io/api/?${params.toString()}`
      );

      if (!response.ok) {
        throw new Error(`Search request failed: ${response.status}`);
      }

      const data = await response.json();

      const results: SearchResult[] = data.features.map(
        (feature: {
          properties: Record<string, string | undefined>;
          geometry: { coordinates: [number, number] };
        }) => ({
          name:
            feature.properties.name ??
            feature.properties.street ??
            "Unnamed location",
          address: [
            feature.properties.district,
            feature.properties.city,
            feature.properties.state,
          ]
            .filter(Boolean)
            .join(", "),
          lon: feature.geometry.coordinates[0],
          lat: feature.geometry.coordinates[1],
        })
      );

      setSearchResults(results);

      if (results.length === 0) {
        setSearchError("No matching locations found.");
      }
    } catch (error) {
      console.error("Location search failed:", error);
      setSearchError("Search is temporarily unavailable. Try again.");
    } finally {
      setSearchLoading(false);
    }
  };

  const handleSelectSearchResult = (lat: number, lon: number) => {
    mapRef.current?.flyTo([lat, lon], 16, { duration: 0.8 });
    setSearchResults([]);
  };

  const handleRecenter = () => {
    mapRef.current?.flyTo(HYDERABAD_CENTER, 12, { duration: 0.7 });
  };

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Primary Map Canvas */}
      <div ref={containerRef} className="h-full w-full" />

      {/* Top-Left Coordinate and Map Controls */}
      <div className="pointer-events-none absolute top-3 left-3 z-[400] flex flex-col gap-2">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg border border-cyan-500/20 bg-[#091224]/95 px-3 py-2 shadow-lg">
          <Compass className="h-3.5 w-3.5 text-cyan-400" />

          <span className="font-mono-tabular text-[11px] text-slate-200">
            {cursorCoords.lat.toFixed(4)}° N, {cursorCoords.lng.toFixed(4)}° E
          </span>

          <span className="text-slate-600">|</span>

          <span className="font-mono-tabular text-[11px] text-cyan-300">
            Z{zoomLevel}
          </span>
        </div>

        {/* Location Search */}
        <div className="pointer-events-auto relative">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void handleSearch();
            }}
            className="flex w-64 items-center gap-2 rounded-lg border border-cyan-500/20 bg-[#091224]/95 px-3 py-2 shadow-lg"
          >
            <Search className="h-4 w-4 shrink-0 text-cyan-400" />

            <input
              type="text"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setSearchError("");
              }}
              placeholder="Search any Hyderabad location..."
              aria-label="Search Hyderabad locations"
              className="min-w-0 flex-1 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-500"
            />

            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSearchResults([]);
                  setSearchError("");
                }}
                aria-label="Clear search"
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="submit"
              disabled={searchLoading}
              aria-label="Search locations"
              className="text-cyan-300 hover:text-cyan-100 disabled:opacity-50"
            >
              {searchLoading ? (
                <span className="text-[10px]">...</span>
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
            </button>
          </form>

          {(searchResults.length > 0 || searchError) && (
            <div className="absolute left-0 top-full z-[1000] mt-2 w-80 overflow-hidden rounded-lg border border-cyan-500/20 bg-[#091224] shadow-xl">
              {searchError && (
                <p className="px-3 py-2 text-xs text-amber-300">
                  {searchError}
                </p>
              )}

              {searchResults.map((result, index) => (
                <button
                  key={`${result.lat}-${result.lon}-${index}`}
                  type="button"
                  onClick={() =>
                    handleSelectSearchResult(result.lat, result.lon)
                  }
                  className="block w-full border-b border-slate-800 px-3 py-2 text-left hover:bg-cyan-500/10"
                >
                  <span className="block text-xs font-medium text-slate-200">
                    {result.name}
                  </span>

                  <span className="mt-1 block text-[10px] text-slate-400">
                    {result.address || "Hyderabad region"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Basemap Switch */}
        <div className="pointer-events-auto flex w-fit items-center rounded-lg border border-cyan-500/20 bg-[#091224]/95 p-1 shadow-lg">
          <button
            type="button"
            onClick={() => setBasemap("dark")}
            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
              basemap === "dark"
                ? "bg-cyan-500/20 text-cyan-200"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Ops Dark
          </button>

          <button
            type="button"
            onClick={() => setBasemap("osm")}
            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
              basemap === "osm"
                ? "bg-cyan-500/20 text-cyan-200"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            OSM Streets
          </button>
        </div>

        <button
          type="button"
          onClick={handleRecenter}
          title="Recenter on Hyderabad Basin"
          className="pointer-events-auto flex w-fit items-center gap-1.5 rounded-lg border border-cyan-500/20 bg-[#091224]/95 px-3 py-2 text-xs text-slate-200 shadow-lg hover:bg-cyan-500/10"
        >
          <LocateFixed className="h-3.5 w-3.5 text-cyan-400" />
          <span>Center AOI</span>
        </button>
      </div>

      {/* Top-Right Geospatial Layer Switcher */}
      <div className="absolute top-3 right-3 z-[400] w-64">
        <div className="rounded-xl border border-cyan-500/20 bg-[#091224]/95 shadow-xl">
          <button
            type="button"
            onClick={() => setLayersOpen((previous) => !previous)}
            className="flex w-full items-center justify-between px-3.5 py-3 text-xs font-semibold text-slate-100"
          >
            <span className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-cyan-400" />
              Geospatial Layers
            </span>

            <span className="font-mono-tabular text-[10px] text-cyan-300">
              {layersOpen ? "HIDE" : "SHOW"}
            </span>
          </button>

          {layersOpen && (
            <div className="space-y-1.5 border-t border-slate-800/90 px-3 py-3">
              {UPCOMING_LAYERS.map((layer) => {
                const enabled = layerState[layer.key];

                return (
                  <label
                    key={layer.key}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-2 text-[11px] ${
                      layer.availableNow
                        ? "cursor-pointer border-slate-700/70 bg-slate-900/60"
                        : "cursor-not-allowed border-slate-800/70 bg-slate-950/50 opacity-60"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={enabled}
                        disabled={!layer.availableNow}
                        onChange={() =>
                          setLayerState((previous) => ({
                            ...previous,
                            [layer.key]: !previous[layer.key],
                          }))
                        }
                        className="accent-cyan-400"
                      />

                      <span className="text-slate-200">
                        {layer.key === "citizenReports"
                          ? `${layer.label} (${reportCount})`
                          : layer.label}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <ProvenanceBadge origin={layer.origin} compact />
                    </div>
                  </label>
                );
              })}
              {layerNotice && (
                <div className="mt-2 rounded-lg border border-cyan-500/25 bg-[#070D1A] px-2.5 py-2 text-[10px] leading-relaxed text-cyan-200">
                  {layerNotice}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom-Left Provenance Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-[400]">
        <div className="pointer-events-auto rounded-xl border border-slate-700/70 bg-[#091224]/95 px-3 py-2.5 shadow-lg">
          <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-slate-300">
            Data Provenance Legend
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ProvenanceBadge origin="REAL" compact />
            <ProvenanceBadge origin="SAMPLE" compact />
            <ProvenanceBadge origin="SIMULATED" compact />
            <ProvenanceBadge origin="EXPERIMENTAL" compact />
          </div>
        </div>
      </div>
    </div>
  );
}

export default HyderabadMap;
