"""Migrate existing local /uploads/ citizen report photos to Supabase Storage.

Dry-run by default: prints planned uploads and DB updates without uploading
files or modifying any database rows. Pass ``--apply`` to execute the migration.

Local files in ``upload_dir`` are NEVER deleted.

Usage (from backend/):
    python scripts/migrate_uploads_to_supabase.py
    python scripts/migrate_uploads_to_supabase.py --apply
"""

from __future__ import annotations

import argparse
import mimetypes
import sys
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

# Ensure `app` package is importable when executed directly as a script.
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import Settings, get_settings  # noqa: E402
from app.models.report import CitizenReport  # noqa: E402
from app.services.supabase_storage import (  # noqa: E402
    DEFAULT_TIMEOUT_SECONDS,
    SupabaseStorageError,
    build_public_url,
    delete_photo,
    extract_local_filename,
    is_legacy_local_url,
    is_supabase_storage_url,
    upload_photo,
)

_EXT_CONTENT_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def guess_content_type(file_path: Path) -> str:
    ext = file_path.suffix.lower()
    if ext in _EXT_CONTENT_TYPES:
        return _EXT_CONTENT_TYPES[ext]
    guessed, _ = mimetypes.guess_type(file_path.name)
    return guessed or "application/octet-stream"


def migrate_local_photos(
    db: Session,
    upload_dir: Path,
    settings: Settings,
    *,
    apply: bool = False,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    http_client: httpx.Client | None = None,
) -> dict[str, int]:
    """Inspect (and optionally migrate) legacy local report photos."""
    if apply and not settings.supabase_storage_configured:
        raise SupabaseStorageError(
            "SUPABASE_URL and SUPABASE_SERVICE_KEY must be set when using --apply."
        )

    reports = (
        db.query(CitizenReport)
        .order_by(CitizenReport.created_at.asc())
        .all()
    )

    stats = {
        "total_reports": len(reports),
        "already_migrated": 0,
        "planned": 0,
        "migrated": 0,
        "missing_local_file": 0,
        "skipped_unknown": 0,
        "failed": 0,
    }

    supabase_url = settings.supabase_url.strip()
    bucket = settings.supabase_storage_bucket.strip()

    for report in reports:
        photo_url = report.photo_url or ""

        if is_supabase_storage_url(
            photo_url,
            supabase_url=supabase_url or None,
            bucket=bucket or None,
        ):
            stats["already_migrated"] += 1
            continue

        if not is_legacy_local_url(photo_url):
            stats["skipped_unknown"] += 1
            print(f"[SKIP] report={report.id} unrecognized photo_url={photo_url!r}")
            continue

        filename = extract_local_filename(photo_url)
        if not filename:
            stats["skipped_unknown"] += 1
            print(f"[SKIP] report={report.id} invalid local photo_url={photo_url!r}")
            continue

        local_path = upload_dir / filename
        if not local_path.is_file():
            stats["missing_local_file"] += 1
            print(f"[MISSING] report={report.id} file not found: {local_path}")
            continue

        target_url = (
            build_public_url(supabase_url, bucket, filename)
            if supabase_url and bucket
            else f"<SUPABASE_URL>/storage/v1/object/public/{bucket or 'neer-netra-reports'}/{filename}"
        )

        if not apply:
            stats["planned"] += 1
            print(
                f"[DRY-RUN] report={report.id} would upload {local_path.name} "
                f"-> {target_url}"
            )
            continue

        try:
            content = local_path.read_bytes()
            content_type = guess_content_type(local_path)
            uploaded_url = upload_photo(
                content=content,
                object_path=filename,
                content_type=content_type,
                settings=settings,
                upsert=False,
                timeout=timeout,
                client=http_client,
            )
        except (OSError, SupabaseStorageError) as exc:
            stats["failed"] += 1
            print(f"[ERROR] report={report.id} upload failed for {filename}: {exc}")
            continue

        try:
            report.photo_url = uploaded_url
            db.commit()
            stats["migrated"] += 1
            print(f"[MIGRATED] report={report.id} -> {uploaded_url}")
        except Exception as exc:
            db.rollback()
            stats["failed"] += 1
            print(f"[ERROR] report={report.id} DB update failed: {type(exc).__name__}")
            # Avoid deleting an object still referenced by another report.
            try:
                still_referenced = (
                    db.query(CitizenReport)
                    .filter(CitizenReport.photo_url == uploaded_url)
                    .first()
                    is not None
                )
            except Exception:
                still_referenced = False
            if not still_referenced:
                delete_photo(
                    filename,
                    settings=settings,
                    timeout=timeout,
                    client=http_client,
                )

    return stats


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Migrate local /uploads/ citizen report photos to Supabase Storage."
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Perform uploads and update CitizenReport.photo_url. Defaults to dry-run.",
    )
    parser.add_argument(
        "--upload-dir",
        type=Path,
        default=None,
        help="Override local upload directory (defaults to settings.upload_dir).",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT_SECONDS,
        help="HTTP timeout in seconds per storage request.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    settings = get_settings()

    if not settings.normalized_database_url:
        print("ERROR: DATABASE_URL is not configured.", file=sys.stderr)
        return 1

    if args.apply and not settings.supabase_storage_configured:
        print(
            "ERROR: SUPABASE_URL and SUPABASE_SERVICE_KEY must be set for --apply.",
            file=sys.stderr,
        )
        return 1

    upload_dir = args.upload_dir or Path(settings.upload_dir)
    mode = "APPLY" if args.apply else "DRY-RUN"
    print(f"Starting photo migration ({mode}) from {upload_dir} ...")

    from app.core.database import SessionLocal

    if SessionLocal is None:
        print("ERROR: Database session factory is unavailable.", file=sys.stderr)
        return 1

    db = SessionLocal()
    try:
        with httpx.Client(timeout=args.timeout) as http_client:
            stats = migrate_local_photos(
                db=db,
                upload_dir=upload_dir,
                settings=settings,
                apply=args.apply,
                timeout=args.timeout,
                http_client=http_client,
            )
    finally:
        db.close()

    print("\nMigration summary:")
    for key, value in stats.items():
        print(f"  {key}: {value}")

    return 1 if stats["failed"] > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
