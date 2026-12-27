from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.models.report import CitizenReport
from app.models.trust import ReportTrustReview
from app.services.trust_engine import (
    apply_human_review,
    build_image_signature_cache,
    evaluate_report_trust,
    serialize_trust_review,
)

router = APIRouter(prefix="/trust", tags=["Trust Engine"])


class ModeratorReviewRequest(BaseModel):
    decision: str = Field(..., pattern="^(VERIFIED|REJECTED|NEEDS_INFO|PENDING_REVIEW)$")
    reviewer_name: str = Field(..., min_length=2, max_length=120)
    reviewer_notes: str | None = Field(default=None, max_length=1000)


def _serialize_report_with_trust(report: CitizenReport, review: ReportTrustReview) -> dict:
    trust_payload = serialize_trust_review(review)
    return {
        "report": {
            "id": report.id,
            "location_name": report.location_name,
            "description": report.description,
            "latitude": report.latitude,
            "longitude": report.longitude,
            "photo_url": report.photo_url,
            "depth_cm": report.depth_cm,
            "report_source": report.report_source,
            "source_details": report.source_details,
            "photo_capture_date": report.photo_capture_date,
            "photo_latitude": report.photo_latitude,
            "photo_longitude": report.photo_longitude,
            "photo_metadata_status": report.photo_metadata_status,
            "status": report.status,
            "created_at": report.created_at,
        },
        **trust_payload,
    }


@router.get("/reports")
def list_trust_queue(
    band: str | None = Query(default=None, description="Filter by HIGH, MEDIUM, LOW"),
    decision: str | None = Query(
        default=None, description="Filter by PENDING_REVIEW, VERIFIED, REJECTED, NEEDS_INFO"
    ),
    db: Session = Depends(get_db),
):
    """List citizen reports with explainable automated trust scores and human review status."""
    reports = (
        db.query(CitizenReport)
        .order_by(CitizenReport.created_at.desc())
        .all()
    )
    existing_reviews = {
        r.report_id: r for r in db.query(ReportTrustReview).all()
    }
    missing_exist = any(r.id not in existing_reviews for r in reports)
    sig_cache = (
        build_image_signature_cache(reports, Path(get_settings().upload_dir))
        if missing_exist
        else None
    )

    items = []
    for report in reports:
        review = existing_reviews.get(report.id)
        if review is None:
            review = evaluate_report_trust(
                db,
                report,
                detect_duplicates_if_missing=True,
                signature_cache=sig_cache,
                all_reports=reports,
            )
            existing_reviews[report.id] = review

        if band and review.trust_band != band.strip().upper():
            continue
        if decision and review.human_decision != decision.strip().upper():
            continue

        items.append(_serialize_report_with_trust(report, review))

    all_reviews = list(existing_reviews.values())
    summary = {
        "total_reports": len(reports),
        "pending_human_review": sum(
            1 for r in all_reviews if r.human_decision in {"PENDING_REVIEW", "NEEDS_INFO"}
        ),
        "human_verified": sum(1 for r in all_reviews if r.human_decision == "VERIFIED"),
        "human_rejected": sum(1 for r in all_reviews if r.human_decision == "REJECTED"),
        "high_trust": sum(1 for r in all_reviews if r.trust_band == "HIGH"),
        "medium_trust": sum(1 for r in all_reviews if r.trust_band == "MEDIUM"),
        "low_trust": sum(1 for r in all_reviews if r.trust_band == "LOW"),
    }

    return {"summary": summary, "items": items}


@router.get("/reports/{report_id}")
def get_report_trust(report_id: str, db: Session = Depends(get_db)):
    report = db.query(CitizenReport).filter(CitizenReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found.")

    review = (
        db.query(ReportTrustReview)
        .filter(ReportTrustReview.report_id == report.id)
        .first()
    )
    if review is None:
        review = evaluate_report_trust(db, report, detect_duplicates_if_missing=True)

    return _serialize_report_with_trust(report, review)


@router.post("/reports/{report_id}/recompute")
def recompute_report_trust(report_id: str, db: Session = Depends(get_db)):
    """Re-run automated trust scoring (e.g., after new corroborating reports arrive)."""
    report = db.query(CitizenReport).filter(CitizenReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found.")

    review = evaluate_report_trust(db, report, detect_duplicates_if_missing=True)
    return _serialize_report_with_trust(report, review)


@router.post("/reports/{report_id}/review")
def submit_human_review(
    report_id: str,
    payload: ModeratorReviewRequest,
    db: Session = Depends(get_db),
):
    """Record a moderator's human verification decision for a report."""
    report = db.query(CitizenReport).filter(CitizenReport.id == report_id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found.")

    try:
        review = apply_human_review(
            db,
            report,
            decision=payload.decision,
            reviewer_name=payload.reviewer_name,
            reviewer_notes=payload.reviewer_notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return {
        "message": f"Moderator decision '{review.human_decision}' recorded.",
        **_serialize_report_with_trust(report, review),
    }
