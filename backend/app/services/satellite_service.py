from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import numpy as np
from PIL import Image

AOI_BBOX = [78.20, 17.20, 78.65, 17.60]  # [west, south, east, north]
STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
PC_DATA_URL = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox"
OPEN_METEO_ELEVATION_URL = "https://api.open-meteo.com/v1/elevation"
OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

DATA_ROOT = Path(__file__).resolve().parents[2] / "data"
SAT_DIR = DATA_ROOT / "satellite"
DEM_DIR = DATA_ROOT / "dem"


def _ensure_dirs() -> None:
    SAT_DIR.mkdir(parents=True, exist_ok=True)
    DEM_DIR.mkdir(parents=True, exist_ok=True)


def _analyze_sar_png(png_path: Path) -> dict[str, Any]:
    """Inspect real cached SAR VV PNG pixels to summarize backscatter distribution."""
    with Image.open(png_path) as img:
        arr = np.asarray(img.convert("LA"))
    luminance = arr[:, :, 0]
    alpha = arr[:, :, 1]
    valid_mask = alpha > 0
    valid_count = int(np.sum(valid_mask))
    if valid_count == 0:
        return {
            "valid_coverage_pct": 0.0,
            "low_backscatter_pct": None,
            "mean_intensity_0_255": None,
            "usable_raster": False,
        }

    valid_vals = luminance[valid_mask]
    low_bs_count = int(np.sum(valid_vals <= 35))
    return {
        "valid_coverage_pct": round(valid_count / luminance.size * 100.0, 1),
        "low_backscatter_pct": round(low_bs_count / valid_count * 100.0, 1),
        "mean_intensity_0_255": round(float(np.mean(valid_vals)), 1),
        "usable_raster": valid_count / luminance.size >= 0.15,
    }


def fetch_sentinel1_sar(refresh: bool = False) -> dict[str, Any]:
    """
    Query Microsoft Planetary Computer STAC for real Sentinel-1 RTC scenes over Hyderabad
    and fetch a real VV backscatter PNG crop when available.
    """
    _ensure_dirs()
    cache_file = SAT_DIR / "sentinel1_cache.json"

    if not refresh and cache_file.is_file():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if cached.get("scenes"):
                return cached
        except Exception:
            pass

    now_utc = datetime.now(timezone.utc).isoformat()
    try:
        resp = httpx.post(
            STAC_URL,
            json={
                "collections": ["sentinel-1-rtc"],
                "bbox": AOI_BBOX,
                "limit": 5,
            },
            timeout=15.0,
        )
        resp.raise_for_status()
        features = resp.json().get("features", [])
    except Exception as exc:
        if cache_file.is_file():
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            cached["processing_status"] = "CACHED_FALLBACK"
            cached["status_note"] = f"Live STAC unreachable ({type(exc).__name__}); showing last verified cached metadata."
            return cached
        return {
            "status": "UNAVAILABLE",
            "processing_status": "UNAVAILABLE",
            "data_origin": "REAL",
            "source": "Copernicus Sentinel-1 RTC (Microsoft Planetary Computer STAC)",
            "resolution_m": 10,
            "retrieved_at_utc": now_utc,
            "overlay_available": False,
            "scenes": [],
            "active_scene": None,
            "status_note": f"Unable to retrieve live Sentinel-1 metadata ({type(exc).__name__}). No fabricated imagery substituted.",
        }

    if not features:
        return {
            "status": "UNAVAILABLE",
            "processing_status": "NO_SCENES_FOUND",
            "data_origin": "REAL",
            "source": "Copernicus Sentinel-1 RTC (Microsoft Planetary Computer STAC)",
            "resolution_m": 10,
            "retrieved_at_utc": now_utc,
            "overlay_available": False,
            "scenes": [],
            "active_scene": None,
            "status_note": "STAC returned 0 Sentinel-1 scenes for the Hyderabad AOI.",
        }

    scenes: list[dict[str, Any]] = []
    active_scene_summary: dict[str, Any] | None = None

    for feat in features:
        props = feat.get("properties", {})
        scene_id = feat.get("id", "")
        scene_entry = {
            "scene_id": scene_id,
            "acquisition_date": props.get("datetime"),
            "platform": props.get("platform") or "Sentinel-1",
            "orbit_state": props.get("sat:orbit_state"),
            "relative_orbit": props.get("sat:relative_orbit"),
            "polarizations": props.get("sar:polarizations") or list(feat.get("assets", {}).keys()),
            "resolution_m": 10,
            "bbox": feat.get("bbox"),
            "footprint_geojson": {
                "type": "Feature",
                "properties": {
                    "scene_id": scene_id,
                    "acquisition_date": props.get("datetime"),
                    "platform": props.get("platform") or "Sentinel-1",
                },
                "geometry": feat.get("geometry"),
            },
        }
        scenes.append(scene_entry)

    # Fetch real VV backscatter PNG crop for the latest scene with usable AOI coverage.
    overlay_available = False
    processing_status = "METADATA_ONLY"
    status_note = "Scene footprint retrieved, but VV raster preview could not be processed."

    for candidate in scenes[:3]:
        sid = candidate["scene_id"]
        png_path = SAT_DIR / f"sar_{sid}.png"
        if not png_path.is_file() or refresh:
            crop_url = (
                f"{PC_DATA_URL}/{AOI_BBOX[0]},{AOI_BBOX[1]},{AOI_BBOX[2]},{AOI_BBOX[3]}/512x512.png"
                f"?collection=sentinel-1-rtc&item={sid}&assets=vv&rescale=0,0.35"
            )
            try:
                img_resp = httpx.get(crop_url, timeout=25.0)
                if img_resp.status_code == 200 and "image/png" in img_resp.headers.get("content-type", ""):
                    png_path.write_bytes(img_resp.content)
            except Exception:
                continue

        if png_path.is_file():
            stats = _analyze_sar_png(png_path)
            candidate["raster_stats"] = stats
            if stats["usable_raster"]:
                overlay_available = True
                processing_status = "PROCESSED_VV_BACKSCATTER"
                candidate["preview_url"] = f"/api/v1/satellite/sar/preview/{sid}"
                candidate["overlay_bounds"] = [
                    [AOI_BBOX[1], AOI_BBOX[0]],
                    [AOI_BBOX[3], AOI_BBOX[2]],
                ]
                active_scene_summary = candidate
                status_note = (
                    "Real Sentinel-1 VV backscatter raster retrieved for Hyderabad AOI. "
                    "Low backscatter pixels indicate smooth surfaces (water bodies, calm flooded zones, or smooth tarmac); "
                    "not a calibrated flood-depth product."
                )
                break

    if active_scene_summary is None:
        active_scene_summary = scenes[0]

    payload = {
        "status": "AVAILABLE",
        "processing_status": processing_status,
        "data_origin": "REAL",
        "source": "Copernicus Sentinel-1 RTC (Microsoft Planetary Computer STAC)",
        "resolution_m": 10,
        "retrieved_at_utc": now_utc,
        "overlay_available": overlay_available,
        "active_scene": active_scene_summary,
        "scenes": scenes,
        "status_note": status_note,
        "limitations": [
            "Radar backscatter (VV) detects surface smoothness; calm water, wet asphalt, and radar shadows can look similar.",
            "Acquisition cadence depends on Sentinel-1 orbital revisit (~6-12 days).",
            "Do not treat uncalibrated SAR backscatter alone as street-level flood depth.",
        ],
    }

    try:
        cache_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    except Exception:
        pass

    return payload


def get_sar_preview_path(scene_id: str) -> Path | None:
    safe_id = "".join(ch for ch in scene_id if ch.isalnum() or ch in {"_", "-"})
    path = SAT_DIR / f"sar_{safe_id}.png"
    return path if path.is_file() else None


def fetch_dem_terrain(refresh: bool = False) -> dict[str, Any]:
    """
    Retrieve real terrain elevation across Hyderabad AOI using Copernicus/SRTM DEM via
    Open-Meteo Elevation API + Copernicus DEM GLO-30 STAC metadata, and cache locally.
    """
    _ensure_dirs()
    cache_file = DEM_DIR / "hyderabad_dem_grid.json"

    if not refresh and cache_file.is_file():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if cached.get("status") == "AVAILABLE" and cached.get("geojson", {}).get("features"):
                return cached
        except Exception:
            pass

    now_utc = datetime.now(timezone.utc).isoformat()

    # Check Copernicus DEM GLO-30 STAC metadata (non-fatal if STAC times out)
    stac_tile_ids: list[str] = []
    stac_date: str | None = None
    try:
        stac_resp = httpx.post(
            STAC_URL,
            json={"collections": ["cop-dem-glo-30"], "bbox": AOI_BBOX, "limit": 4},
            timeout=10.0,
        )
        if stac_resp.status_code == 200:
            feats = stac_resp.json().get("features", [])
            stac_tile_ids = [f.get("id") for f in feats if f.get("id")]
            if feats:
                stac_date = feats[0].get("properties", {}).get("datetime")
    except Exception:
        pass

    rows, cols = 14, 14
    west, south, east, north = AOI_BBOX
    d_lon = (east - west) / cols
    d_lat = (north - south) / rows

    sample_lats: list[float] = []
    sample_lons: list[float] = []
    cell_boxes: list[tuple[int, int, float, float, float, float]] = []

    for r in range(rows):
        lat0 = south + r * d_lat
        lat1 = lat0 + d_lat
        c_lat = (lat0 + lat1) / 2.0
        for c in range(cols):
            lon0 = west + c * d_lon
            lon1 = lon0 + d_lon
            c_lon = (lon0 + lon1) / 2.0
            sample_lats.append(round(c_lat, 5))
            sample_lons.append(round(c_lon, 5))
            cell_boxes.append((r, c, lon0, lat0, lon1, lat1))

    elevations: list[float] = []
    try:
        # Open-Meteo Elevation accepts up to 100 coords per GET request cleanly.
        batch_size = 98
        for i in range(0, len(sample_lats), batch_size):
            lats_str = ",".join(str(x) for x in sample_lats[i : i + batch_size])
            lons_str = ",".join(str(x) for x in sample_lons[i : i + batch_size])
            resp = httpx.get(
                f"{OPEN_METEO_ELEVATION_URL}?latitude={lats_str}&longitude={lons_str}",
                timeout=12.0,
            )
            resp.raise_for_status()
            batch_vals = resp.json().get("elevation", [])
            elevations.extend(float(v) for v in batch_vals)
    except Exception as exc:
        return {
            "status": "UNAVAILABLE",
            "processing_status": "UNAVAILABLE",
            "data_origin": "REAL",
            "source": "Copernicus DEM (Open-Meteo Elevation API & Planetary Computer GLO-30)",
            "resolution": "~30m-90m DEM sampled on 14x14 Hyderabad grid",
            "acquisition_date": stac_date or "2021-04-22T00:00:00Z (Copernicus DEM release)",
            "retrieved_at_utc": now_utc,
            "overlay_available": False,
            "status_note": f"Unable to fetch DEM elevation values ({type(exc).__name__}).",
            "geojson": {"type": "FeatureCollection", "features": []},
        }

    if len(elevations) != len(cell_boxes):
        return {
            "status": "UNAVAILABLE",
            "processing_status": "INCOMPLETE_DEM_RESPONSE",
            "data_origin": "REAL",
            "source": "Copernicus DEM",
            "retrieved_at_utc": now_utc,
            "overlay_available": False,
            "status_note": "Elevation service returned incomplete grid samples.",
            "geojson": {"type": "FeatureCollection", "features": []},
        }

    elev_array = np.array(elevations, dtype=float)
    min_m = float(np.min(elev_array))
    max_m = float(np.max(elev_array))
    mean_m = float(np.mean(elev_array))
    p25_m = float(np.percentile(elev_array, 25))

    features: list[dict[str, Any]] = []
    low_basin_count = 0

    for idx, (r, c, lon0, lat0, lon1, lat1) in enumerate(cell_boxes):
        elev_m = round(elevations[idx], 1)
        if elev_m <= 495.0:
            band = "LOW_BASIN"
            low_basin_count += 1
        elif elev_m <= 525.0:
            band = "LOWER_PLAIN"
        elif elev_m <= 555.0:
            band = "MID_PLATEAU"
        else:
            band = "HIGHLAND"

        features.append(
            {
                "type": "Feature",
                "properties": {
                    "row": r,
                    "col": c,
                    "center_lat": sample_lats[idx],
                    "center_lng": sample_lons[idx],
                    "elevation_m": elev_m,
                    "terrain_band": band,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        [
                            [round(lon0, 5), round(lat0, 5)],
                            [round(lon1, 5), round(lat0, 5)],
                            [round(lon1, 5), round(lat1, 5)],
                            [round(lon0, 5), round(lat1, 5)],
                            [round(lon0, 5), round(lat0, 5)],
                        ]
                    ],
                },
            }
        )

    payload = {
        "status": "AVAILABLE",
        "processing_status": "PROCESSED_DEM_GRID",
        "data_origin": "REAL",
        "source": "Copernicus DEM (Open-Meteo Elevation + PC cop-dem-glo-30)",
        "stac_tile_ids": stac_tile_ids,
        "acquisition_date": stac_date or "Copernicus DEM GLO-30 (Static Terrain Baseline)",
        "resolution": "90m Open-Meteo Copernicus DEM sampled across 14x14 Hyderabad cells (~3.2 km spacing)",
        "retrieved_at_utc": now_utc,
        "overlay_available": True,
        "summary": {
            "min_elevation_m": round(min_m, 1),
            "max_elevation_m": round(max_m, 1),
            "mean_elevation_m": round(mean_m, 1),
            "low_quartile_threshold_m": round(p25_m, 1),
            "low_basin_cell_count": low_basin_count,
            "total_cells": len(features),
        },
        "status_note": "Real terrain elevation grid sampled for Hyderabad AOI.",
        "geojson": {
            "type": "FeatureCollection",
            "features": features,
        },
    }

    try:
        cache_file.write_text(json.dumps(payload), encoding="utf-8")
    except Exception:
        pass

    return payload


def fetch_hyderabad_rainfall() -> dict[str, Any]:
    """Retrieve live and recent hourly rainfall for Hyderabad from Open-Meteo."""
    now_utc = datetime.now(timezone.utc).isoformat()
    try:
        resp = httpx.get(
            OPEN_METEO_FORECAST_URL,
            params={
                "latitude": 17.385,
                "longitude": 78.4867,
                "current": "precipitation,rain",
                "hourly": "precipitation,rain",
                "past_days": 1,
                "forecast_days": 1,
                "timezone": "Asia/Kolkata",
            },
            timeout=10.0,
        )
        resp.raise_for_status()
        data = resp.json()
        current = data.get("current", {})
        hourly = data.get("hourly", {})
        times = hourly.get("time", [])
        precip = hourly.get("precipitation", [])

        series = [
            {
                "time_ist": t,
                "label": t[11:16] if len(t) >= 16 else t,
                "precipitation_mm": float(p) if p is not None else 0.0,
            }
            for t, p in zip(times, precip)
        ]

        past_24 = round(sum(item["precipitation_mm"] for item in series[:24]), 2)
        next_24 = round(sum(item["precipitation_mm"] for item in series[24:48]), 2)

        return {
            "status": "AVAILABLE",
            "processing_status": "LIVE_API",
            "data_origin": "REAL",
            "source": "Open-Meteo Weather API (Hyderabad 17.385°N, 78.487°E)",
            "observation_time": current.get("time"),
            "retrieved_at_utc": now_utc,
            "resolution": "~11 km NWP / Reanalysis Grid",
            "current_precipitation_mm_hr": float(current.get("precipitation") or 0.0),
            "past_24h_total_mm": past_24,
            "next_24h_forecast_mm": next_24,
            "hourly_series": series,
        }
    except Exception as exc:
        return {
            "status": "UNAVAILABLE",
            "processing_status": "UNAVAILABLE",
            "data_origin": "REAL",
            "source": "Open-Meteo Weather API",
            "retrieved_at_utc": now_utc,
            "status_note": f"Rainfall feed unavailable ({type(exc).__name__}).",
            "hourly_series": [],
        }
