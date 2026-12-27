from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from app.models.simulation import SimulationRun
from app.services.satellite_service import fetch_dem_terrain

# Approximate Musi River urban drainage corridor waypoints across Hyderabad (lat, lng).
MUSI_CORRIDOR_WAYPOINTS: list[tuple[float, float]] = [
    (17.3755, 78.3030),  # Osmansagar / Gandipet
    (17.3742, 78.3660),  # Tipukhan Bridge
    (17.3672, 78.4290),  # Attapur
    (17.3685, 78.4770),  # Nayapul
    (17.3748, 78.4970),  # Chaderghat
    (17.3792, 78.5620),  # Nagole
    (17.3820, 78.6300),  # East Musi outflow
]

NOMINAL_DRAINAGE_CAPACITY_MM_HR = 25.0
IMPERVIOUS_RUNOFF_COEFF = 0.72

TWIN_CACHE_PATH = (
    Path(__file__).resolve().parents[2] / "data" / "dem" / "latest_twin_simulation.json"
)


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _min_distance_to_musi_km(lat: float, lng: float) -> float:
    return min(_haversine_km(lat, lng, w_lat, w_lng) for w_lat, w_lng in MUSI_CORRIDOR_WAYPOINTS)


def run_rainfall_simulation(
    db: Session,
    *,
    scenario_name: str,
    rainfall_mm_hr: float,
    duration_hours: float,
    drainage_efficiency_pct: float,
) -> dict[str, Any]:
    """
    Run a transparent, screening-level terrain & drainage flood-risk simulation
    over Hyderabad's real Copernicus DEM grid. Strictly tagged SIMULATED.
    """
    dem = fetch_dem_terrain(refresh=False)
    if dem.get("status") != "AVAILABLE" or not dem.get("geojson", {}).get("features"):
        return {
            "status": "UNAVAILABLE",
            "data_origin": "SIMULATED",
            "message": "Digital Twin simulation requires the Hyderabad DEM elevation grid, which is currently unavailable.",
        }

    features = dem["geojson"]["features"]
    elev_grid: dict[tuple[int, int], float] = {}
    for feat in features:
        props = feat["properties"]
        elev_grid[(int(props["row"]), int(props["col"]))] = float(props["elevation_m"])

    total_rainfall_mm = rainfall_mm_hr * duration_hours
    effective_drainage_mm = (
        NOMINAL_DRAINAGE_CAPACITY_MM_HR * (drainage_efficiency_pct / 100.0) * duration_hours
    )
    excess_runoff_mm = max(0.0, total_rainfall_mm * IMPERVIOUS_RUNOFF_COEFF - effective_drainage_mm)

    risk_counts = {"LOW": 0, "MODERATE": 0, "HIGH": 0, "CRITICAL": 0}
    max_index = 0.0
    sim_features: list[dict[str, Any]] = []

    for feat in features:
        props = feat["properties"]
        r = int(props["row"])
        c = int(props["col"])
        elev_m = float(props["elevation_m"])
        c_lat = float(props["center_lat"])
        c_lng = float(props["center_lng"])

        # Compare cell elevation with its 8 DEM neighbors to identify topographic sinks.
        neighbor_elevs = []
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if dr == 0 and dc == 0:
                    continue
                val = elev_grid.get((r + dr, c + dc))
                if val is not None:
                    neighbor_elevs.append(val)

        mean_neighbor = sum(neighbor_elevs) / len(neighbor_elevs) if neighbor_elevs else elev_m
        depression_m = max(0.0, round(mean_neighbor - elev_m, 2))

        musi_dist_km = round(_min_distance_to_musi_km(c_lat, c_lng), 2)
        corridor_proximity = max(0.0, 1.0 - min(musi_dist_km, 8.0) / 8.0)

        topo_factor = 1.0 + 0.12 * depression_m + 0.35 * corridor_proximity
        accumulation_index = round(excess_runoff_mm * topo_factor, 2)
        max_index = max(max_index, accumulation_index)

        if accumulation_index >= 150.0:
            risk = "CRITICAL"
        elif accumulation_index >= 75.0:
            risk = "HIGH"
        elif accumulation_index >= 25.0:
            risk = "MODERATE"
        else:
            risk = "LOW"

        risk_counts[risk] += 1

        sim_features.append(
            {
                "type": "Feature",
                "properties": {
                    "row": r,
                    "col": c,
                    "elevation_m": elev_m,
                    "depression_m": depression_m,
                    "musi_distance_km": musi_dist_km,
                    "excess_runoff_mm": round(excess_runoff_mm, 1),
                    "accumulation_index": accumulation_index,
                    "risk_level": risk,
                    "data_origin": "SIMULATED",
                },
                "geometry": feat["geometry"],
            }
        )

    summary = {
        "total_rainfall_mm": round(total_rainfall_mm, 1),
        "effective_drainage_mm": round(effective_drainage_mm, 1),
        "excess_runoff_mm": round(excess_runoff_mm, 1),
        "max_accumulation_index": round(max_index, 1),
        "risk_counts": risk_counts,
        "total_cells": len(sim_features),
        "dem_source": dem.get("source"),
    }

    run_record = SimulationRun(
        scenario_name=scenario_name.strip(),
        rainfall_mm_hr=rainfall_mm_hr,
        duration_hours=duration_hours,
        drainage_efficiency_pct=drainage_efficiency_pct,
        data_origin="SIMULATED",
        summary_metrics=summary,
    )
    db.add(run_record)
    db.commit()
    db.refresh(run_record)

    payload = {
        "status": "SIMULATED",
        "data_origin": "SIMULATED",
        "run_id": run_record.id,
        "scenario_name": run_record.scenario_name,
        "created_at": run_record.created_at.isoformat(),
        "inputs": {
            "rainfall_mm_hr": rainfall_mm_hr,
            "duration_hours": duration_hours,
            "drainage_efficiency_pct": drainage_efficiency_pct,
        },
        "summary": summary,
        "methodology": {
            "formula": "accumulation_index = max(0, rainfall*duration*0.72 - 25*(efficiency/100)*duration) * (1 + 0.12*local_depression_m + 0.35*musi_proximity)",
            "terrain_source": dem.get("source"),
            "drainage_baseline": "Approximate Musi River urban channel waypoints + nominal 25 mm/hr urban storm-drain capacity.",
        },
        "assumptions_and_limitations": [
            "SIMULATED SCENARIO ONLY — does not represent live or observed street flooding.",
            "Uses a simplified screening-level topographic accumulation index, NOT a scientifically calibrated 2D hydrodynamic model (such as HEC-RAS or EPA SWMM).",
            "Assumes spatially uniform rainfall and uniform urban imperviousness factor (0.72) across the 14x14 grid.",
            "Does not model detailed underground storm-sewer pipe networks, pump stations, or lake gate releases (Osmansagar / Himayatsagar).",
        ],
        "geojson": {
            "type": "FeatureCollection",
            "features": sim_features,
        },
    }

    try:
        TWIN_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        TWIN_CACHE_PATH.write_text(json.dumps(payload), encoding="utf-8")
    except Exception:
        pass

    return payload


def get_latest_simulation() -> dict[str, Any]:
    if TWIN_CACHE_PATH.is_file():
        try:
            return json.loads(TWIN_CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {
        "status": "NO_SIMULATION_RUN",
        "data_origin": "SIMULATED",
        "message": "No Digital Twin scenario has been executed yet. Run a rainfall scenario in the Digital Twin panel.",
        "geojson": {"type": "FeatureCollection", "features": []},
    }
