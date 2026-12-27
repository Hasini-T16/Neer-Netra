
import hashlib
import math
import uuid
from io import BytesIO
from pathlib import Path

import httpx
import imagehash
from PIL import Image, ImageOps, ExifTags, UnidentifiedImageError
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.models.report import CitizenReport
from app.services.supabase_storage import (
    DEFAULT_TIMEOUT_SECONDS,
    SupabaseStorageError,
    delete_photo,
    load_photo_bytes,
    upload_photo,
)


router = APIRouter(prefix="/reports", tags=["Citizen Reports"])


ALLOWED_TYPES = {
    "image/jpeg": (".jpg", "JPEG"),
    "image/png": (".png", "PNG"),
    "image/webp": (".webp", "WEBP"),
}

PHASH_THRESHOLD = 6

# Crop-resistant matching settings.
CROP_HASH_BIT_ERROR_RATE = 0.10
CROP_MIN_MATCHING_SEGMENTS = 1

# GPS differences greater than this distance are flagged for review.
GPS_MISMATCH_THRESHOLD_METERS = 1000


def calculate_sha256(content: bytes) -> str:
    """Identify byte-for-byte identical files."""
    return hashlib.sha256(content).hexdigest()


def calculate_phash(content: bytes) -> int:
    """Calculate a perceptual hash to detect visually similar images."""
    with Image.open(BytesIO(content)) as original:
        image = ImageOps.exif_transpose(original).convert("L")
        image = image.resize((32, 32), Image.Resampling.LANCZOS)

    pixels = list(image.getdata())
    coefficients = []

    for u in range(8):
        for v in range(8):
            total = 0.0

            for x in range(32):
                for y in range(32):
                    total += (
                        pixels[x * 32 + y]
                        * math.cos((2 * x + 1) * u * math.pi / 64)
                        * math.cos((2 * y + 1) * v * math.pi / 64)
                    )

            coefficients.append(total)

    median_values = sorted(coefficients[1:])
    median = median_values[len(median_values) // 2]

    result = 0

    for coefficient in coefficients:
        result = (result << 1) | int(coefficient > median)

    return result


def calculate_crop_hash(content: bytes):
    """Calculate a crop-resistant hash for similarity review."""
    with Image.open(BytesIO(content)) as original:
        image = ImageOps.exif_transpose(original).convert("RGB")
        return imagehash.crop_resistant_hash(image)


def validate_image(content: bytes, expected_format: str) -> None:
    """Check that the uploaded file is a readable image of the claimed type."""
    try:
        with Image.open(BytesIO(content)) as image:
            if image.format != expected_format:
                raise HTTPException(
                    400,
                    "Image content does not match the uploaded file type.",
                )
            image.verify()

        with Image.open(BytesIO(content)) as image:
            image.load()

    except HTTPException:
        raise
    except (
        UnidentifiedImageError,
        OSError,
        ValueError,
        Image.DecompressionBombError,
    ):
        raise HTTPException(
            400,
            "Invalid or corrupted image. Please upload a valid photograph.",
        )


def rational_to_float(value) -> float:
    """Convert an EXIF rational number into a float."""
    return float(value)


def gps_coordinate_to_decimal(values, reference) -> float:
    """Convert EXIF degrees, minutes and seconds into decimal coordinates."""
    degrees = rational_to_float(values[0])
    minutes = rational_to_float(values[1])
    seconds = rational_to_float(values[2])

    coordinate = degrees + minutes / 60 + seconds / 3600

    if isinstance(reference, bytes):
        reference = reference.decode("ascii", errors="ignore")

    reference = str(reference).upper()

    if reference in {"S", "W"}:
        coordinate = -coordinate

    return coordinate


def extract_photo_metadata(content: bytes) -> dict:
    """
    Extract the photo capture date and embedded GPS coordinates.

    Missing or unreadable metadata is not treated as proof of fraud.
    """
    result = {
        "photo_capture_date": None,
        "photo_latitude": None,
        "photo_longitude": None,
        "photo_metadata_status": "NO_EXIF",
    }

    try:
        with Image.open(BytesIO(content)) as image:
            exif = image.getexif()

            if not exif:
                return result

            capture_date = (
                exif.get(36867)
                or exif.get(36868)
                or exif.get(306)
            )

            if capture_date:
                if isinstance(capture_date, bytes):
                    capture_date = capture_date.decode(
                        "utf-8", errors="replace"
                    )

                result["photo_capture_date"] = str(capture_date)

            gps_data = exif.get_ifd(ExifTags.IFD.GPSInfo)

            if not gps_data:
                result["photo_metadata_status"] = "GPS_UNAVAILABLE"
                return result

            latitude_values = gps_data.get(2)
            latitude_reference = gps_data.get(1)

            longitude_values = gps_data.get(4)
            longitude_reference = gps_data.get(3)

            if (
                latitude_values is None
                or latitude_reference is None
                or longitude_values is None
                or longitude_reference is None
            ):
                result["photo_metadata_status"] = "GPS_UNAVAILABLE"
                return result

            photo_latitude = gps_coordinate_to_decimal(
                latitude_values,
                latitude_reference,
            )

            photo_longitude = gps_coordinate_to_decimal(
                longitude_values,
                longitude_reference,
            )

            if not -90 <= photo_latitude <= 90:
                result["photo_metadata_status"] = "EXIF_UNREADABLE"
                return result

            if not -180 <= photo_longitude <= 180:
                result["photo_metadata_status"] = "EXIF_UNREADABLE"
                return result

            result["photo_latitude"] = photo_latitude
            result["photo_longitude"] = photo_longitude
            result["photo_metadata_status"] = "GPS_AVAILABLE"

    except Exception:
        result["photo_metadata_status"] = "EXIF_UNREADABLE"

    return result


def calculate_distance_meters(
    latitude1: float,
    longitude1: float,
    latitude2: float,
    longitude2: float,
) -> float:
    """Calculate approximate distance between two GPS coordinates."""
    earth_radius = 6371000

    lat1 = math.radians(latitude1)
    lat2 = math.radians(latitude2)

    delta_lat = math.radians(latitude2 - latitude1)
    delta_lon = math.radians(longitude2 - longitude1)

    a = (
        math.sin(delta_lat / 2) ** 2
        + math.cos(lat1)
        * math.cos(lat2)
        * math.sin(delta_lon / 2) ** 2
    )

    return earth_radius * 2 * math.atan2(
        math.sqrt(a),
        math.sqrt(1 - a),
    )


def check_photo_location(
    metadata: dict,
    report_latitude: float,
    report_longitude: float,
) -> tuple[str, float | None]:
    """
    Compare embedded photo GPS with the citizen-submitted GPS.

    A mismatch is a review warning, not proof of fraud.
    """
    photo_latitude = metadata["photo_latitude"]
    photo_longitude = metadata["photo_longitude"]

    if photo_latitude is None or photo_longitude is None:
        return metadata["photo_metadata_status"], None

    distance = calculate_distance_meters(
        photo_latitude,
        photo_longitude,
        report_latitude,
        report_longitude,
    )

    if distance > GPS_MISMATCH_THRESHOLD_METERS:
        return "GPS_MISMATCH", distance

    return "GPS_MATCH", distance


def _get_existing_photo_bytes(
    photo_url: str,
    upload_dir: Path,
    *,
    settings: Settings | None = None,
    photo_cache: dict[str, bytes | None] | None = None,
    http_client: httpx.Client | None = None,
) -> bytes | None:
    """Retrieve a historical report photo from Supabase Storage or local /uploads/."""
    if photo_cache is not None and photo_url in photo_cache:
        return photo_cache[photo_url]

    content = load_photo_bytes(
        photo_url,
        upload_dir,
        settings=settings,
        client=http_client,
    )

    if photo_cache is not None:
        photo_cache[photo_url] = content

    return content


def find_duplicate_report(
    content_hash: str,
    perceptual_hash: int,
    db: Session,
    upload_dir: Path,
    *,
    settings: Settings | None = None,
    photo_cache: dict[str, bytes | None] | None = None,
    http_client: httpx.Client | None = None,
) -> tuple[str, str, int | None] | None:
    """
    Detect exact and perceptual duplicates.

    EXACT: identical file contents.
    PERCEPTUAL: visually similar image.
    """
    reports = db.query(CitizenReport).all()

    closest_match = None
    closest_distance = PHASH_THRESHOLD + 1

    for report in reports:
        if not report.photo_url:
            continue

        try:
            existing_content = _get_existing_photo_bytes(
                report.photo_url,
                upload_dir,
                settings=settings,
                photo_cache=photo_cache,
                http_client=http_client,
            )

            if existing_content is None:
                continue

            existing_hash = calculate_sha256(existing_content)

            if existing_hash == content_hash:
                return report.id, "EXACT", 0

            existing_phash = calculate_phash(existing_content)
            distance = (perceptual_hash ^ existing_phash).bit_count()

            if distance < closest_distance:
                closest_distance = distance
                closest_match = report.id

        except (
            OSError,
            UnidentifiedImageError,
            ValueError,
            Image.DecompressionBombError,
        ):
            continue

    if closest_match is not None and closest_distance <= PHASH_THRESHOLD:
        return closest_match, "PERCEPTUAL", closest_distance

    return None


def find_crop_similarity_candidate(
    incoming_crop_hash,
    db: Session,
    upload_dir: Path,
    *,
    settings: Settings | None = None,
    photo_cache: dict[str, bytes | None] | None = None,
    http_client: httpx.Client | None = None,
) -> tuple[str, int, int] | None:
    """
    Find possible cropped or modified copies.

    This is a review-only signal. It does not establish that
    two photographs show the same real-world scene.

    Returns:
        (existing report ID, matching segment count, summed hash distance)
    """
    reports = db.query(CitizenReport).all()

    best_candidate = None
    best_matches = 0
    best_distance = float("inf")

    for report in reports:
        if not report.photo_url:
            continue

        try:
            existing_content = _get_existing_photo_bytes(
                report.photo_url,
                upload_dir,
                settings=settings,
                photo_cache=photo_cache,
                http_client=http_client,
            )

            if existing_content is None:
                continue

            existing_crop_hash = calculate_crop_hash(existing_content)

            matches, distance = incoming_crop_hash.hash_diff(
                existing_crop_hash,
                bit_error_rate=CROP_HASH_BIT_ERROR_RATE,
            )

            if matches < CROP_MIN_MATCHING_SEGMENTS:
                continue

            if (
                matches > best_matches
                or (
                    matches == best_matches
                    and distance < best_distance
                )
            ):
                best_matches = matches
                best_distance = distance
                best_candidate = (
                    report.id,
                    matches,
                    distance,
                )

        except Exception:
            # An unreadable historical image must not stop a new report.
            continue

    return best_candidate


@router.post("/")
async def create_report(
    location_name: str = Form(...),
    description: str = Form(...),
    latitude: float = Form(...),
    longitude: float = Form(...),
    depth_cm: float | None = Form(None),
    report_source: str = Form("SELF"),
    source_details: str | None = Form(None),
    photo: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    settings = get_settings()

    if not -90 <= latitude <= 90:
        raise HTTPException(400, "Invalid latitude.")

    if not -180 <= longitude <= 180:
        raise HTTPException(400, "Invalid longitude.")

    if not location_name.strip() or not description.strip():
        raise HTTPException(400, "Location and description are required.")

    if depth_cm is not None and depth_cm < 0:
        raise HTTPException(400, "Water depth cannot be negative.")

    report_source = report_source.strip().upper()

    if report_source not in {"SELF", "ON_BEHALF"}:
        raise HTTPException(400, "Invalid report source.")

    if source_details and len(source_details) > 255:
        raise HTTPException(400, "Source details must be under 255 characters.")

    if report_source == "SELF":
        source_details = None

    file_details = ALLOWED_TYPES.get(photo.content_type or "")

    if not file_details:
        raise HTTPException(
            400,
            "Only JPEG, PNG and WebP images are allowed.",
        )

    extension, expected_format = file_details

    content = await photo.read(settings.max_upload_mb * 1024 * 1024 + 1)

    if not content:
        raise HTTPException(400, "Uploaded photo is empty.")

    if len(content) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, "Photo exceeds the configured upload limit.")

    validate_image(content, expected_format)

    # Existing exact and perceptual duplicate detection.
    content_hash = calculate_sha256(content)
    perceptual_hash = calculate_phash(content)

    metadata = extract_photo_metadata(content)

    metadata_status, gps_distance = check_photo_location(
        metadata,
        latitude,
        longitude,
    )

    upload_dir = Path(settings.upload_dir)
    photo_cache: dict[str, bytes | None] = {}

    with httpx.Client(timeout=DEFAULT_TIMEOUT_SECONDS) as http_client:
        duplicate = find_duplicate_report(
            content_hash=content_hash,
            perceptual_hash=perceptual_hash,
            db=db,
            upload_dir=upload_dir,
            settings=settings,
            photo_cache=photo_cache,
            http_client=http_client,
        )

        # Crop-resistant matching runs only when the existing duplicate
        # checks did not already find a match.
        crop_candidate = None

        if duplicate is None:
            incoming_crop_hash = calculate_crop_hash(content)

            crop_candidate = find_crop_similarity_candidate(
                incoming_crop_hash=incoming_crop_hash,
                db=db,
                upload_dir=upload_dir,
                settings=settings,
                photo_cache=photo_cache,
                http_client=http_client,
            )

    is_duplicate = duplicate is not None

    duplicate_report_id = duplicate[0] if duplicate else None
    duplicate_match_type = duplicate[1] if duplicate else None
    perceptual_distance = duplicate[2] if duplicate else None

    crop_similarity_review = crop_candidate is not None

    similarity_review_report_id = (
        crop_candidate[0] if crop_candidate else None
    )
    crop_matching_segments = (
        crop_candidate[1] if crop_candidate else 0
    )
    crop_hash_distance = (
        crop_candidate[2] if crop_candidate else None
    )

    metadata_requires_review = metadata_status in (
        "GPS_MISMATCH",
        "NO_EXIF",
        "GPS_UNAVAILABLE",
        "EXIF_UNREADABLE",
    )

    needs_review = (
        is_duplicate
        or metadata_requires_review
        or crop_similarity_review
    )

    if is_duplicate:
        report_status = "PENDING_DUPLICATE_REVIEW"
    elif crop_similarity_review:
        report_status = "PENDING_CROP_REVIEW"
    elif metadata_requires_review:
        report_status = "PENDING_METADATA_REVIEW"
    else:
        report_status = "PENDING"

    filename = f"{uuid.uuid4()}{extension}"
    object_path = filename

    try:
        photo_url = upload_photo(
            content=content,
            object_path=object_path,
            content_type=photo.content_type or "application/octet-stream",
            settings=settings,
        )
    except SupabaseStorageError:
        raise HTTPException(
            502,
            "Unable to upload the photograph to cloud storage.",
        )

    try:
        report = CitizenReport(
            location_name=location_name.strip(),
            description=description.strip(),
            latitude=latitude,
            longitude=longitude,
            photo_url=photo_url,
            depth_cm=depth_cm,
            report_source=report_source,
            source_details=source_details.strip() if source_details else None,
            photo_capture_date=metadata["photo_capture_date"],
            photo_latitude=metadata["photo_latitude"],
            photo_longitude=metadata["photo_longitude"],
            photo_metadata_status=metadata_status,
            status=report_status,
        )

        db.add(report)
        db.commit()
        db.refresh(report)

    except Exception:
        db.rollback()
        delete_photo(object_path, settings=settings)
        raise HTTPException(500, "Unable to save the flood report.")

    warnings = []

    if duplicate_match_type == "EXACT":
        warnings.append(
            "This photograph exactly matches an earlier submission."
        )

    elif duplicate_match_type == "PERCEPTUAL":
        warnings.append(
            "This photograph looks similar to an earlier submission."
        )

    if crop_similarity_review:
        warnings.append(
            "This photograph may be a cropped or modified version "
            "of an earlier submission. Human review is required. "
            "This similarity result does not prove that the photographs "
            "show the same scene."
        )

    if metadata_status == "GPS_MISMATCH":
        warnings.append(
            "The photograph's embedded GPS location differs from "
            "the submitted report location. Human review is required."
        )

    elif metadata_status == "GPS_UNAVAILABLE":
        warnings.append(
            "The photograph does not contain usable GPS metadata. "
            "Its location could not be checked using EXIF."
        )

    elif metadata_status == "NO_EXIF":
        warnings.append(
            "No EXIF metadata was found. This does not prove the "
            "photograph is fake."
        )

    elif metadata_status == "EXIF_UNREADABLE":
        warnings.append(
            "The photograph's metadata could not be read."
        )

    return {
        "message": "Flood report submitted successfully.",
        "duplicate_detected": is_duplicate,
        "duplicate_match_type": duplicate_match_type,
        "duplicate_of_report_id": duplicate_report_id,
        "perceptual_distance": perceptual_distance,
        "crop_similarity_review": crop_similarity_review,
        "similarity_review_of_report_id": similarity_review_report_id,
        "crop_matching_segments": crop_matching_segments,
        "crop_hash_distance": crop_hash_distance,
        "metadata": {
            "capture_date": report.photo_capture_date,
            "gps_available": report.photo_latitude is not None,
            "gps_distance_from_report_meters": (
                round(gps_distance, 2)
                if gps_distance is not None
                else None
            ),
            "status": report.photo_metadata_status,
        },
        "human_review_required": needs_review,
        "review_warnings": warnings,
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
    }


@router.get("/")
def get_reports(db: Session = Depends(get_db)):
    reports = (
        db.query(CitizenReport)
        .order_by(CitizenReport.created_at.desc())
        .all()
    )

    return [
        {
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
        }
        for report in reports
    ]
