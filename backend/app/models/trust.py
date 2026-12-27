import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class ReportTrustReview(Base):
    """Additive trust-scoring and human-verification table linked to citizen_reports."""

    __tablename__ = "report_trust_reviews"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )

    report_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("citizen_reports.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )

    trust_score: Mapped[float] = mapped_column(Float, nullable=False)
    trust_band: Mapped[str] = mapped_column(String(20), nullable=False)
    requires_human_review: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )

    score_breakdown: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    automated_checks: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    reasons: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    warnings: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    corroborating_report_ids: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list
    )

    # Human moderator verification — kept strictly separate from automated trust checks.
    human_decision: Mapped[str] = mapped_column(
        String(30), nullable=False, default="PENDING_REVIEW"
    )
    reviewer_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    reviewer_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    computed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
