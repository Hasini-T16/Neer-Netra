from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from PIL import Image, UnidentifiedImageError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.report import CitizenReport
from app.models.trust import ReportTrustReview

# Hyderabad Metropolitan Region monitoring envelope (generous buffer around AOI).
HYDERABAD_AOI_BOUNDS = {
    "south": 17.15,
    "north": 17.65,
    "west": 78.15,
    "east": 78.70,
}

CORROBORATION_RADIUS_METERS = 1500.0
CORROBORATION_WINDOW_HOURS = 24.0
EXIF_TIME_FORMATS = (
    "%Y:%m:%d %H:%M:%S",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%dT%H:%M:%S",
)


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_radius = 6371000.0
    r_lat1 = math.radians(lat1)
    r_lat2 = math.radians(lat2)
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(r_lat1) * math.cos(r_lat2) * math.sin(d_lon / 2) ** 2
    )
    return earth_radius * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _parse_capture_date(raw_date: str | None) -> datetime | None:
    if not raw_date:
        return None
    cleaned = raw_date.strip()
    for fmt in EXIF_TIME_FORMATS:
        try:
            dt = datetime.strptime(cleaned[:19], fmt)
            return dt.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    try:
        dt = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _inspect_uploaded_image(photo_url: str, upload_dir: Path) -> dict[str, Any]:
    if not photo_url:
        return {"file_exists": False, "readable": False, "width": None, "height": None}
    filename = Path(photo_url).name
    path = upload_dir / filename
    if not path.is_file():
        return {"file_exists": False, "readable": False, "width": None, "height": None}
    try:
        with Image.open(path) as img:
            width, height = img.size
            fmt = img.format
        return {
            "file_exists": True,
            "readable": True,
            "width": width,
            "height": height,
            "format": fmt,
        }
    except (OSError, UnidentifiedImageError, ValueError):
        return {"file_exists": True, "readable": False, "width": None, "height": None}


def build_image_signature_cache(
    reports: list[CitizenReport],
    upload_dir: Path,
) -> dict[str, dict[str, Any]]:
    """Pre-compute SHA-256, pHash, and crop hash once per report to avoid O(N^2) hashing."""
    from io import BytesIO
    import imagehash
    from PIL import ImageOps
    from app.api.routes.reports import (
        calculate_phash,
        calculate_sha256,
    )

    cache: dict[str, dict[str, Any]] = {}
    for r in reports:
        if not r.photo_url:
            continue
        path = upload_dir / Path(r.photo_url).name
        if not path.is_file():
            continue
        try:
            raw = path.read_bytes()
            with Image.open(BytesIO(raw)) as original:
                img = ImageOps.exif_transpose(original).convert("RGB")
                img.thumbnail((640, 640), Image.Resampling.LANCZOS)
                crop_h = imagehash.crop_resistant_hash(img)
            cache[r.id] = {
                "sha256": calculate_sha256(raw),
                "phash": calculate_phash(raw),
                "crop_hash": crop_h,
            }
        except Exception:
            continue
    return cache


def _find_duplicate_signals_for_existing(
    report: CitizenReport,
    other_reports: list[CitizenReport],
    upload_dir: Path,
    signature_cache: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run duplicate & crop similarity check for an existing report without self-matching."""
    from app.api.routes.reports import (
        CROP_HASH_BIT_ERROR_RATE,
        CROP_MIN_MATCHING_SEGMENTS,
        PHASH_THRESHOLD,
    )

    sig_map = (
        signature_cache
        if signature_cache is not None
        else build_image_signature_cache(other_reports, upload_dir)
    )
    target_sig = sig_map.get(report.id)
    if not target_sig:
        return {"duplicate_type": None, "duplicate_of": None, "crop_candidate": None}

    content_hash = target_sig["sha256"]
    phash = target_sig["phash"]
    crop_hash = target_sig["crop_hash"]

    closest_phash_id = None
    closest_phash_dist = PHASH_THRESHOLD + 1
    best_crop = None
    best_crop_matches = 0
    best_crop_dist = float("inf")

    for other in other_reports:
        if other.id == report.id:
            continue
        other_sig = sig_map.get(other.id)
        if not other_sig:
            continue
        try:
            if other_sig["sha256"] == content_hash:
                return {
                    "duplicate_type": "EXACT",
                    "duplicate_of": other.id,
                    "crop_candidate": None,
                }
            dist = (phash ^ other_sig["phash"]).bit_count()
            if dist < closest_phash_dist:
                closest_phash_dist = dist
                closest_phash_id = other.id

            matches, c_dist = crop_hash.hash_diff(
                other_sig["crop_hash"], bit_error_rate=CROP_HASH_BIT_ERROR_RATE
            )
            if matches >= CROP_MIN_MATCHING_SEGMENTS and (
                matches > best_crop_matches
                or (matches == best_crop_matches and c_dist < best_crop_dist)
            ):
                best_crop_matches = matches
                best_crop_dist = c_dist
                best_crop = other.id
        except Exception:
            continue

    if closest_phash_id is not None and closest_phash_dist <= PHASH_THRESHOLD:
        return {
            "duplicate_type": "PERCEPTUAL",
            "duplicate_of": closest_phash_id,
            "crop_candidate": None,
        }

    return {
        "duplicate_type": None,
        "duplicate_of": None,
        "crop_candidate": best_crop,
    }


def evaluate_report_trust(
    db: Session,
    report: CitizenReport,
    *,
    duplicate_match_type: str | None = None,
    duplicate_of_report_id: str | None = None,
    crop_similarity_review: bool = False,
    similarity_review_of_report_id: str | None = None,
    gps_distance_meters: float | None = None,
    detect_duplicates_if_missing: bool = False,
    signature_cache: dict[str, dict[str, Any]] | None = None,
    all_reports: list[CitizenReport] | None = None,
) -> ReportTrustReview:
    """Compute explainable automated trust score and persist/update ReportTrustReview."""
    settings = get_settings()
    upload_dir = Path(settings.upload_dir)
    if all_reports is None:
        all_reports = db.query(CitizenReport).all()

    if detect_duplicates_if_missing and duplicate_match_type is None and not crop_similarity_review:
        dup_info = _find_duplicate_signals_for_existing(
            report, all_reports, upload_dir, signature_cache=signature_cache
        )
        duplicate_match_type = dup_info["duplicate_type"]
        duplicate_of_report_id = dup_info["duplicate_of"]
        if dup_info["crop_candidate"]:
            crop_similarity_review = True
            similarity_review_of_report_id = dup_info["crop_candidate"]

    reasons: list[str] = []
    warnings: list[str] = []
    breakdown: dict[str, float] = {}

    # 1. Geographic AOI & Coordinate validity (0 - 15 pts)
    in_hyderabad = (
        HYDERABAD_AOI_BOUNDS["south"] <= report.latitude <= HYDERABAD_AOI_BOUNDS["north"]
        and HYDERABAD_AOI_BOUNDS["west"] <= report.longitude <= HYDERABAD_AOI_BOUNDS["east"]
    )
    if in_hyderabad:
        breakdown["location_aoi"] = 15.0
        reasons.append("+15: Coordinates fall inside the Hyderabad monitoring AOI.")
    else:
        breakdown["location_aoi"] = 5.0
        warnings.append("Coordinates are outside the Hyderabad metropolitan AOI envelope.")
        reasons.append("+5: Coordinates valid globally, but outside Hyderabad AOI.")

    # 2. Photo EXIF & GPS consistency (0 - 20 pts)
    meta_status = (report.photo_metadata_status or "NOT_CHECKED").upper()
    if gps_distance_meters is None and report.photo_latitude is not None and report.photo_longitude is not None:
        gps_distance_meters = _haversine_meters(
            report.photo_latitude, report.photo_longitude, report.latitude, report.longitude
        )

    if meta_status == "GPS_MATCH":
        breakdown["gps_consistency"] = 20.0
        dist_txt = f"{round(gps_distance_meters)} m" if gps_distance_meters is not None else "within 1 km"
        reasons.append(f"+20: Embedded EXIF GPS matches submitted pin ({dist_txt}).")
    elif meta_status == "GPS_MISMATCH":
        breakdown["gps_consistency"] = 0.0
        dist_txt = f"{round(gps_distance_meters)} m" if gps_distance_meters is not None else ">1000 m"
        warnings.append(f"EXIF GPS differs from submitted coordinates by {dist_txt}. Needs human check.")
        reasons.append("+0: EXIF GPS mismatch detected against reported pin.")
    else:
        breakdown["gps_consistency"] = 8.0
        warnings.append("No usable EXIF GPS metadata (neutral score; stripped EXIF is common on messaging apps).")
        reasons.append(f"+8: Photo GPS metadata unavailable ({meta_status}); treated neutrally.")

    # 3. Timestamp freshness & capture consistency (0 - 15 pts)
    now_utc = datetime.now(timezone.utc)
    created_utc = _ensure_utc(report.created_at) or now_utc
    age_hours = max(0.0, (now_utc - created_utc).total_seconds() / 3600.0)
    capture_dt = _parse_capture_date(report.photo_capture_date)

    if capture_dt is not None:
        capture_delta_hours = abs((created_utc - capture_dt).total_seconds()) / 3600.0
        if capture_delta_hours <= 24.0 and age_hours <= 72.0:
            breakdown["timestamp_freshness"] = 15.0
            reasons.append("+15: EXIF capture time aligns with submission window (within 24h).")
        elif capture_delta_hours <= 72.0:
            breakdown["timestamp_freshness"] = 10.0
            reasons.append("+10: EXIF capture time is within 72h of submission.")
        else:
            breakdown["timestamp_freshness"] = 4.0
            warnings.append(
                f"EXIF capture timestamp differs from report submission by {round(capture_delta_hours)} hours."
            )
            reasons.append("+4: Photo capture timestamp is older than 72h relative to submission.")
    else:
        if age_hours <= 48.0:
            breakdown["timestamp_freshness"] = 9.0
            reasons.append("+9: Recent report submission (no EXIF capture timestamp to cross-check).")
        else:
            breakdown["timestamp_freshness"] = 6.0
            reasons.append("+6: Historical report without EXIF capture timestamp.")

    # 4. Image validity & descriptive evidence (0 - 20 pts)
    img_info = _inspect_uploaded_image(report.photo_url, upload_dir)
    evidence_pts = 0.0
    if img_info["readable"]:
        evidence_pts += 12.0
        reasons.append(
            f"+12: Readable photograph verified on server ({img_info['width']}x{img_info['height']} {img_info.get('format') or ''}).".strip()
        )
    else:
        warnings.append("Uploaded photograph file is missing or unreadable on server storage.")
        reasons.append("+0: Photograph file could not be verified on server storage.")

    desc_len = len((report.description or "").strip())
    if desc_len >= 25:
        evidence_pts += 5.0
        reasons.append("+5: Detailed citizen flood description provided.")
    elif desc_len > 0:
        evidence_pts += 2.0
        reasons.append("+2: Short description provided.")

    if report.depth_cm is not None:
        if 0 <= report.depth_cm <= 500:
            evidence_pts += 3.0
            reasons.append(f"+3: Plausible reported depth estimate ({report.depth_cm} cm).")
        else:
            warnings.append("Reported water depth exceeds 500 cm; verify units.")

    breakdown["image_and_evidence"] = evidence_pts

    # 5. Source context (0 - 10 pts)
    if (report.report_source or "SELF").upper() == "SELF":
        breakdown["source_context"] = 10.0
        reasons.append("+10: First-hand report submitted at the location.")
    elif report.source_details:
        breakdown["source_context"] = 6.0
        reasons.append("+6: Third-party report with source attribution.")
    else:
        breakdown["source_context"] = 4.0
        warnings.append("On-behalf report lacks source attribution details.")
        reasons.append("+4: On-behalf report without source attribution details.")

    # 6. Nearby corroborating reports (0 - 20 pts)
    corroborating_ids: list[str] = []
    for other in all_reports:
        if other.id == report.id:
            continue
        if other.id in {duplicate_of_report_id, similarity_review_of_report_id}:
            continue
        if (other.status or "").upper() == "REJECTED":
            continue
        other_created = _ensure_utc(other.created_at)
        if other_created and abs((created_utc - other_created).total_seconds()) > CORROBORATION_WINDOW_HOURS * 3600:
            continue
        dist = _haversine_meters(report.latitude, report.longitude, other.latitude, other.longitude)
        if dist <= CORROBORATION_RADIUS_METERS:
            corroborating_ids.append(other.id)

    corrob_pts = min(20.0, len(corroborating_ids) * 10.0)
    breakdown["nearby_corroboration"] = corrob_pts
    if corroborating_ids:
        reasons.append(
            f"+{int(corrob_pts)}: Corroborated by {len(corroborating_ids)} distinct nearby report(s) within 1.5 km & 24h."
        )
    else:
        reasons.append("+0: No corroborating reports within 1.5 km & 24h yet.")

    # 7. Duplicate / similarity penalty (0 to -40 pts)
    penalty = 0.0
    if duplicate_match_type == "EXACT":
        penalty = -40.0
        warnings.append(f"Exact SHA-256 duplicate of report {duplicate_of_report_id}.")
        reasons.append("-40: Exact file duplicate of an earlier report.")
    elif duplicate_match_type == "PERCEPTUAL":
        penalty = -25.0
        warnings.append(f"Perceptually similar to report {duplicate_of_report_id}.")
        reasons.append("-25: Visually similar (pHash) to an earlier report.")
    elif crop_similarity_review:
        penalty = -15.0
        warnings.append(f"Crop/modified similarity candidate with report {similarity_review_of_report_id}.")
        reasons.append("-15: Possible cropped/modified copy; human inspection required.")

    breakdown["duplicate_penalty"] = penalty

    raw_total = sum(breakdown.values())
    trust_score = round(max(0.0, min(100.0, raw_total)), 1)

    if trust_score >= 75.0:
        trust_band = "HIGH"
    elif trust_score >= 45.0:
        trust_band = "MEDIUM"
    else:
        trust_band = "LOW"

    requires_human_review = bool(
        duplicate_match_type is not None
        or crop_similarity_review
        or meta_status in {"GPS_MISMATCH", "NO_EXIF", "GPS_UNAVAILABLE", "EXIF_UNREADABLE"}
        or not in_hyderabad
        or trust_score < 75.0
    )

    automated_checks = {
        "assessment_type": "AUTOMATED_HEURISTIC_CHECK",
        "is_human_verified": False,
        "in_hyderabad_aoi": in_hyderabad,
        "metadata_status": meta_status,
        "gps_distance_meters": round(gps_distance_meters, 2) if gps_distance_meters is not None else None,
        "duplicate_match_type": duplicate_match_type,
        "duplicate_of_report_id": duplicate_of_report_id,
        "crop_similarity_review": crop_similarity_review,
        "similarity_review_of_report_id": similarity_review_of_report_id,
        "image_readable": img_info["readable"],
        "corroborating_count": len(corroborating_ids),
    }

    existing = (
        db.query(ReportTrustReview)
        .filter(ReportTrustReview.report_id == report.id)
        .first()
    )

    # Sync initial human_decision conservatively if report already had a status.
    current_status = (report.status or "PENDING").upper()
    default_decision = (
        current_status
        if current_status in {"VERIFIED", "REJECTED", "NEEDS_INFO"}
        else "PENDING_REVIEW"
    )

    if existing:
        existing.trust_score = trust_score
        existing.trust_band = trust_band
        existing.requires_human_review = requires_human_review
        existing.score_breakdown = breakdown
        existing.automated_checks = automated_checks
        existing.reasons = reasons
        existing.warnings = warnings
        existing.corroborating_report_ids = corroborating_ids
        existing.computed_at = now_utc
        existing.updated_at = now_utc
        record = existing
    else:
        record = ReportTrustReview(
            report_id=report.id,
            trust_score=trust_score,
            trust_band=trust_band,
            requires_human_review=requires_human_review,
            score_breakdown=breakdown,
            automated_checks=automated_checks,
            reasons=reasons,
            warnings=warnings,
            corroborating_report_ids=corroborating_ids,
            human_decision=default_decision,
            computed_at=now_utc,
            updated_at=now_utc,
        )
        db.add(record)

    db.commit()
    db.refresh(record)
    return record


def serialize_trust_review(record: ReportTrustReview) -> dict[str, Any]:
    """Return a clean JSON representation distinguishing automated vs human verification."""
    is_human_verified = record.human_decision == "VERIFIED"
    return {
        "report_id": record.report_id,
        "automated_assessment": {
            "trust_score": record.trust_score,
            "trust_band": record.trust_band,
            "requires_human_review": record.requires_human_review,
            "score_breakdown": record.score_breakdown,
            "checks": record.automated_checks,
            "reasons": record.reasons,
            "warnings": record.warnings,
            "corroborating_report_ids": record.corroborating_report_ids,
            "computed_at": record.computed_at,
            "note": "Automated checks assist triage; they do not substitute for human verification.",
        },
        "human_verification": {
            "decision": record.human_decision,
            "is_human_verified": is_human_verified,
            "reviewer_name": record.reviewer_name,
            "reviewer_notes": record.reviewer_notes,
            "reviewed_at": record.reviewed_at,
        },
    }


def apply_human_review(
    db: Session,
    report: CitizenReport,
    decision: str,
    reviewer_name: str,
    reviewer_notes: str | None = None,
) -> ReportTrustReview:
    """Persist a human moderator verification decision and sync citizen_reports.status."""
    normalized = decision.strip().upper()
    if normalized not in {"VERIFIED", "REJECTED", "NEEDS_INFO", "PENDING_REVIEW"}:
        raise ValueError("Invalid verification decision.")

    review = (
        db.query(ReportTrustReview)
        .filter(ReportTrustReview.report_id == report.id)
        .first()
    )
    if review is None:
        review = evaluate_report_trust(db, report, detect_duplicates_if_missing=True)

    now_utc = datetime.now(timezone.utc)
    review.human_decision = normalized
    review.reviewer_name = reviewer_name.strip()
    review.reviewer_notes = reviewer_notes.strip() if reviewer_notes else None
    review.reviewed_at = now_utc
    review.updated_at = now_utc

    # Sync CitizenReport.status cleanly so existing map markers reflect verification immediately.
    if normalized == "PENDING_REVIEW":
        report.status = "PENDING"
    else:
        report.status = normalized

    db.commit()
    db.refresh(review)
    db.refresh(report)
    return review
