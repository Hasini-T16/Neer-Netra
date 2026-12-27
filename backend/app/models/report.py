
import uuid
from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class CitizenReport(Base):
    __tablename__ = "citizen_reports"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4())
    )

    location_name: Mapped[str] = mapped_column(
        String(255),
        nullable=False
    )

    description: Mapped[str] = mapped_column(
        Text,
        nullable=False
    )

    latitude: Mapped[float] = mapped_column(
        Float,
        nullable=False
    )

    longitude: Mapped[float] = mapped_column(
        Float,
        nullable=False
    )

    photo_url: Mapped[str] = mapped_column(
        String(500),
        nullable=False
    )

    depth_cm: Mapped[float | None] = mapped_column(
        Float,
        nullable=True
    )

    report_source: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="SELF"
    )

    source_details: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True
    )

    # Photo metadata extracted from EXIF.
    photo_capture_date: Mapped[str | None] = mapped_column(
        String(50),
        nullable=True
    )

    photo_latitude: Mapped[float | None] = mapped_column(
        Float,
        nullable=True
    )

    photo_longitude: Mapped[float | None] = mapped_column(
        Float,
        nullable=True
    )

    photo_metadata_status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="NOT_CHECKED"
    )

    status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="PENDING"
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False
    )
