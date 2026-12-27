from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api.routes.health import router as health_router
from app.api.routes.reports import router as reports_router
from app.api.routes.photo_depth import router as photo_depth_router
from app.api.routes.trust import router as trust_router
from app.api.routes.satellite import router as satellite_router
from app.api.routes.digital_twin import router as digital_twin_router
from app.api.routes.routing import router as routing_router
from app.core.config import get_settings
from app.core.database import Base, engine
import app.models  # Registers database models


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title=settings.app_name,
        description="NEER NETRA — Multi-Source Flood Monitoring, Prediction & Safe Route System",
        version="0.1.0",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    upload_path = Path(settings.upload_dir)
    upload_path.mkdir(parents=True, exist_ok=True)
    app.mount("/uploads", StaticFiles(directory=str(upload_path)), name="uploads")

    @app.on_event("startup")
    def create_database_tables():
        if engine is not None:
            Base.metadata.create_all(bind=engine)

    app.include_router(health_router, prefix=settings.api_prefix)
    app.include_router(reports_router, prefix=settings.api_prefix)
    app.include_router(photo_depth_router, prefix=settings.api_prefix)
    app.include_router(trust_router, prefix=settings.api_prefix)
    app.include_router(satellite_router, prefix=settings.api_prefix)
    app.include_router(digital_twin_router, prefix=settings.api_prefix)
    app.include_router(routing_router, prefix=settings.api_prefix)

    @app.get("/", tags=["Root"])
    def root() -> dict:
        return {
            "system": "NEER NETRA",
            "docs": "/docs",
            "health": f"{settings.api_prefix}/health",
        }

    return app


app = create_app()
