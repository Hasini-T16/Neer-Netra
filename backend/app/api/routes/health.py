from datetime import datetime, timezone
from fastapi import APIRouter

from app.core.config import get_settings
from app.core.database import check_database_status

router = APIRouter(tags=["System"])


@router.get("/health")
def health_check() -> dict:
    """Return live backend, database, PostGIS, and module readiness status."""
    settings = get_settings()
    db_info = check_database_status()

    return {
        "service": settings.app_name,
        "status": "ok",
        "environment": settings.app_env,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "database": db_info,
        "aoi": {
            "name": "Hyderabad Metropolitan Region",
            "center": {"lat": 17.3850, "lng": 78.4867},
            "bounds": {
                "south": 17.20,
                "west": 78.20,
                "north": 17.60,
                "east": 78.65,
            },
        },
        "modules": {
            "photo_depth_ai": "planned_milestone_4",
            "satellite_terrain": "active",
            "digital_twin": "active",
            "trust_engine": "active",
            "safe_routing": "active",
            "depth_anything_experimental": settings.enable_depth_anything,
        },
    }
