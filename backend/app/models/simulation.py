import uuid
from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, JSON, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class SimulationRun(Base):
    """Additive table storing Digital Twin rainfall scenario runs (strictly SIMULATED)."""

    __tablename__ = "simulation_runs"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )

    scenario_name: Mapped[str] = mapped_column(String(120), nullable=False)
    rainfall_mm_hr: Mapped[float] = mapped_column(Float, nullable=False)
    duration_hours: Mapped[float] = mapped_column(Float, nullable=False)
    drainage_efficiency_pct: Mapped[float] = mapped_column(Float, nullable=False)

    data_origin: Mapped[str] = mapped_column(
        String(20), nullable=False, default="SIMULATED"
    )
    summary_metrics: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
