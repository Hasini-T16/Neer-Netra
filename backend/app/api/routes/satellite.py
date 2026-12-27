from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse

from app.services.satellite_service import (
    fetch_dem_terrain,
    fetch_hyderabad_rainfall,
    fetch_sentinel1_sar,
    get_sar_preview_path,
)

router = APIRouter(prefix="/satellite", tags=["Satellite & Terrain Intelligence"])


@router.get("/overview")
def get_satellite_overview(refresh: bool = Query(default=False)):
    """Return combined real Sentinel-1 SAR, Copernicus DEM, and Open-Meteo rainfall telemetry."""
    sar = fetch_sentinel1_sar(refresh=refresh)
    dem = fetch_dem_terrain(refresh=refresh)
    rainfall = fetch_hyderabad_rainfall()

    # Keep overview lightweight by stripping heavy polygon list from DEM summary call
    dem_summary = {k: v for k, v in dem.items() if k != "geojson"}
    return {
        "sar": sar,
        "dem": dem_summary,
        "rainfall": rainfall,
    }


@router.get("/sar/scenes")
def get_sar_scenes(refresh: bool = Query(default=False)):
    return fetch_sentinel1_sar(refresh=refresh)


@router.get("/sar/preview/{scene_id}")
def get_sar_preview_image(scene_id: str):
    path = get_sar_preview_path(scene_id)
    if path is None:
        raise HTTPException(
            status_code=404,
            detail="Sentinel-1 VV backscatter preview is not available for this scene.",
        )
    return FileResponse(path, media_type="image/png")


@router.get("/dem/layer")
def get_dem_layer(refresh: bool = Query(default=False)):
    return fetch_dem_terrain(refresh=refresh)


@router.get("/rainfall")
def get_rainfall():
    return fetch_hyderabad_rainfall()
