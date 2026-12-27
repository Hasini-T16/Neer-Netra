from collections.abc import Generator
from typing import Any

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    """Base SQLAlchemy ORM model."""
    pass


def _build_engine() -> Engine | None:
    settings = get_settings()
    db_url = settings.normalized_database_url
    if not db_url:
        return None
    return create_engine(
        db_url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=10,
    )


engine = _build_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine) if engine else None


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a SQLAlchemy session."""
    if SessionLocal is None:
        raise RuntimeError("Database is not configured. Set DATABASE_URL in backend/.env.")
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database_status() -> dict[str, Any]:
    """Verify PostgreSQL and PostGIS availability without exposing credentials."""
    if engine is None:
        return {
            "status": "not_configured",
            "postgis_enabled": False,
            "postgis_version": None,
            "message": "DATABASE_URL is not set in backend/.env yet.",
        }

    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
            postgis_ver = conn.execute(
                text("SELECT extversion FROM pg_extension WHERE extname = 'postgis'")
            ).scalar()
            return {
                "status": "connected",
                "postgis_enabled": bool(postgis_ver),
                "postgis_version": postgis_ver,
                "message": (
                    f"PostgreSQL + PostGIS {postgis_ver} online."
                    if postgis_ver
                    else "PostgreSQL connected, but PostGIS extension is not enabled yet."
                ),
            }
    except Exception as exc:
        return {
            "status": "error",
            "postgis_enabled": False,
            "postgis_version": None,
            "message": f"Database connection failed: {type(exc).__name__}",
        }
