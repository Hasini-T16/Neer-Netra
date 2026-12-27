export type DataOrigin = "REAL" | "SAMPLE" | "SIMULATED" | "EXPERIMENTAL";

export type ModuleKey =
  | "command"
  | "report"
  | "ai-lab"
  | "satellite"
  | "trust"
  | "digital-twin"
  | "safe-route";

export interface DatabaseHealth {
  status: "connected" | "not_configured" | "error";
  postgis_enabled: boolean;
  postgis_version: string | null;
  message: string;
}

export interface HealthResponse {
  service: string;
  status: string;
  environment: string;
  timestamp_utc: string;
  database: DatabaseHealth;
  aoi: {
    name: string;
    center: { lat: number; lng: number };
    bounds: {
      south: number;
      west: number;
      north: number;
      east: number;
    };
  };
  modules: {
    photo_depth_ai: string;
    satellite_terrain: string;
    digital_twin: string;
    trust_engine: string;
    safe_routing: string;
    depth_anything_experimental: boolean;
  };
}

export interface CitizenReportRecord {
  id: string;
  location_name: string;
  description: string;
  latitude: number;
  longitude: number;
  photo_url: string;
  depth_cm: number | null;
  report_source: string;
  source_details: string | null;
  photo_capture_date: string | null;
  photo_latitude: number | null;
  photo_longitude: number | null;
  photo_metadata_status: string;
  status: string;
  created_at: string;
}

export interface TrustAssessment {
  trust_score: number;
  trust_band: "HIGH" | "MEDIUM" | "LOW";
  requires_human_review: boolean;
  score_breakdown: Record<string, number>;
  checks: Record<string, unknown>;
  reasons: string[];
  warnings: string[];
  corroborating_report_ids: string[];
  computed_at: string;
  note: string;
}

export interface HumanVerification {
  decision: "PENDING_REVIEW" | "VERIFIED" | "REJECTED" | "NEEDS_INFO";
  is_human_verified: boolean;
  reviewer_name: string | null;
  reviewer_notes: string | null;
  reviewed_at: string | null;
}

export interface TrustReportItem {
  report: CitizenReportRecord;
  automated_assessment: TrustAssessment;
  human_verification: HumanVerification;
}

export interface TrustQueueResponse {
  summary: {
    total_reports: number;
    pending_human_review: number;
    human_verified: number;
    human_rejected: number;
    high_trust: number;
    medium_trust: number;
    low_trust: number;
  };
  items: TrustReportItem[];
}

export interface SarScene {
  scene_id: string;
  acquisition_date: string | null;
  platform: string;
  orbit_state: string | null;
  relative_orbit: number | null;
  polarizations: string[];
  resolution_m: number;
  preview_url?: string;
  overlay_bounds?: [[number, number], [number, number]];
  raster_stats?: {
    valid_coverage_pct: number;
    low_backscatter_pct: number | null;
    mean_intensity_0_255: number | null;
    usable_raster: boolean;
  };
  footprint_geojson?: GeoJSON.Feature;
}

export interface SatelliteOverviewResponse {
  sar: {
    status: "AVAILABLE" | "UNAVAILABLE";
    processing_status: string;
    data_origin: DataOrigin;
    source: string;
    resolution_m: number;
    retrieved_at_utc: string;
    overlay_available: boolean;
    active_scene: SarScene | null;
    scenes: SarScene[];
    status_note: string;
    limitations?: string[];
  };
  dem: {
    status: "AVAILABLE" | "UNAVAILABLE";
    processing_status: string;
    data_origin: DataOrigin;
    source: string;
    acquisition_date?: string;
    resolution: string;
    retrieved_at_utc: string;
    overlay_available: boolean;
    stac_tile_ids?: string[];
    summary?: {
      min_elevation_m: number;
      max_elevation_m: number;
      mean_elevation_m: number;
      low_quartile_threshold_m: number;
      low_basin_cell_count: number;
      total_cells: number;
    };
    status_note: string;
  };
  rainfall: {
    status: "AVAILABLE" | "UNAVAILABLE";
    processing_status: string;
    data_origin: DataOrigin;
    source: string;
    observation_time?: string;
    retrieved_at_utc: string;
    resolution?: string;
    current_precipitation_mm_hr?: number;
    past_24h_total_mm?: number;
    next_24h_forecast_mm?: number;
    status_note?: string;
    hourly_series: Array<{
      time_ist: string;
      label: string;
      precipitation_mm: number;
    }>;
  };
}

export interface DigitalTwinSimulationResponse {
  status: string;
  data_origin: DataOrigin;
  run_id?: string;
  scenario_name?: string;
  created_at?: string;
  inputs?: {
    rainfall_mm_hr: number;
    duration_hours: number;
    drainage_efficiency_pct: number;
  };
  summary?: {
    total_rainfall_mm: number;
    effective_drainage_mm: number;
    excess_runoff_mm: number;
    max_accumulation_index: number;
    risk_counts: Record<"LOW" | "MODERATE" | "HIGH" | "CRITICAL", number>;
    total_cells: number;
    dem_source?: string;
  };
  methodology?: {
    formula: string;
    terrain_source: string;
    drainage_baseline: string;
  };
  assumptions_and_limitations?: string[];
  message?: string;
  geojson: GeoJSON.FeatureCollection;
}

export interface DigitalTwinRunSummary {
  id: string;
  scenario_name: string;
  rainfall_mm_hr: number;
  duration_hours: number;
  drainage_efficiency_pct: number;
  data_origin: DataOrigin;
  summary_metrics: {
    excess_runoff_mm: number;
    max_accumulation_index: number;
    risk_counts: Record<string, number>;
  };
  created_at: string;
}

export interface RouteHazardMatch {
  report_id: string;
  location_name: string;
  distance_m: number;
  trust_score: number;
  human_verified: boolean;
  depth_cm: number | null;
}

export interface RouteExposureItem {
  road_name: string;
  risk_tier: string;
  impassable: boolean;
  matched_reports: RouteHazardMatch[];
  sim_risk: string | null;
}

export interface ComputedRouteSummary {
  distance_km: number;
  estimated_freeflow_minutes: number;
  exposure_segment_count: number;
  impassable_segment_count: number;
  exposures: RouteExposureItem[];
  major_roads: string[];
  geojson: GeoJSON.Feature<GeoJSON.LineString>;
}

export interface RouteRecommendResponse {
  status: string;
  algorithm: string;
  data_origin: DataOrigin;
  include_simulation: boolean;
  min_trust_score: number;
  safe_route_found: boolean;
  route_explanation: string;
  message?: string;
  snapping?: {
    origin_snap_meters: number;
    destination_snap_meters: number;
  };
  network_metadata: {
    status: string;
    source?: string;
    retrieved_at_utc?: string;
    node_count?: number;
    edge_count?: number;
  };
  hazard_summary?: {
    active_hazard_reports_considered: number;
    simulated_zones_considered: number;
    affected_road_segments: number;
    impassable_segments: number;
    affected_roads_geojson: GeoJSON.FeatureCollection;
  };
  baseline_route?: ComputedRouteSummary;
  safe_route?: ComputedRouteSummary | null;
  limitations?: string[];
}
