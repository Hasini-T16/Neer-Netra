"""Supabase Storage HTTP client helpers using httpx.

Reads SUPABASE_URL, SUPABASE_SERVICE_KEY, and SUPABASE_STORAGE_BUCKET from
application settings. Never hardcodes credentials or logs secret values.
"""

from __future__ import annotations

import logging
from pathlib import Path
from urllib.parse import quote, unquote, urlparse

import httpx

from app.core.config import Settings, get_settings

logger = logging.getLogger(__name__)

DEFAULT_TIMEOUT_SECONDS = 20.0
_PUBLIC_OBJECT_PREFIX = "/storage/v1/object/public/"


class SupabaseStorageError(RuntimeError):
    """Raised when a Supabase Storage operation cannot be completed."""


def _normalize_base_url(supabase_url: str) -> str:
    return supabase_url.strip().rstrip("/")


def _encode_object_path(object_path: str) -> str:
    cleaned = object_path.lstrip("/")
    if not cleaned:
        raise ValueError("Object path cannot be empty.")
    return "/".join(quote(segment, safe="") for segment in cleaned.split("/"))


def _get_storage_config(settings: Settings | None = None) -> tuple[str, str, str]:
    cfg = settings or get_settings()
    base_url = _normalize_base_url(cfg.supabase_url)
    service_key = cfg.supabase_service_key.strip()
    bucket = cfg.supabase_storage_bucket.strip()

    if not base_url or not service_key:
        raise SupabaseStorageError(
            "Supabase Storage is not configured. "
            "Set SUPABASE_URL and SUPABASE_SERVICE_KEY."
        )
    if not bucket:
        raise SupabaseStorageError("Supabase Storage bucket name is empty.")

    return base_url, service_key, bucket


def _auth_headers(service_key: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {service_key}",
        "apikey": service_key,
    }


def build_public_url(supabase_url: str, bucket: str, object_path: str) -> str:
    """Build the public object URL for a Supabase Storage bucket item."""
    base_url = _normalize_base_url(supabase_url)
    clean_bucket = bucket.strip().strip("/")
    encoded_path = _encode_object_path(object_path)
    return f"{base_url}{_PUBLIC_OBJECT_PREFIX}{clean_bucket}/{encoded_path}"


def extract_object_path_from_public_url(
    photo_url: str,
    *,
    supabase_url: str | None = None,
    bucket: str | None = None,
) -> str | None:
    """Return the bucket object path if photo_url is a Supabase public URL."""
    if not photo_url:
        return None

    parsed = urlparse(photo_url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None

    if supabase_url:
        expected = urlparse(_normalize_base_url(supabase_url))
        if (
            parsed.scheme.lower() != expected.scheme.lower()
            or parsed.netloc.lower() != expected.netloc.lower()
        ):
            return None

    if not parsed.path.startswith(_PUBLIC_OBJECT_PREFIX):
        return None

    remainder = parsed.path[len(_PUBLIC_OBJECT_PREFIX):]
    parts = remainder.split("/", 1)
    if len(parts) != 2 or not parts[0] or not parts[1]:
        return None

    url_bucket, raw_object_path = unquote(parts[0]), unquote(parts[1])
    if bucket and url_bucket != bucket.strip():
        return None

    return raw_object_path


def is_supabase_storage_url(
    photo_url: str,
    *,
    supabase_url: str | None = None,
    bucket: str | None = None,
) -> bool:
    """Return True when photo_url points to a Supabase Storage public object."""
    return (
        extract_object_path_from_public_url(
            photo_url,
            supabase_url=supabase_url,
            bucket=bucket,
        )
        is not None
    )


def is_legacy_local_url(photo_url: str) -> bool:
    """Return True when photo_url refers to a legacy local /uploads/ path."""
    if not photo_url:
        return False
    parsed = urlparse(photo_url)
    if parsed.scheme or parsed.netloc:
        return False
    path = parsed.path
    return path.startswith("/uploads/") or path.startswith("uploads/")


def extract_local_filename(photo_url: str) -> str | None:
    """Extract a safe single-segment filename from a local photo URL/path."""
    if not photo_url:
        return None
    filename = Path(urlparse(photo_url).path).name
    if not filename or filename in {".", ".."}:
        return None
    return filename


def upload_photo(
    content: bytes,
    object_path: str,
    content_type: str,
    *,
    settings: Settings | None = None,
    upsert: bool = False,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    client: httpx.Client | None = None,
) -> str:
    """Upload photo bytes to Supabase Storage and return its public URL."""
    base_url, service_key, bucket = _get_storage_config(settings)
    encoded_bucket = quote(bucket, safe="")
    encoded_path = _encode_object_path(object_path)
    upload_url = f"{base_url}/storage/v1/object/{encoded_bucket}/{encoded_path}"

    headers = {
        **_auth_headers(service_key),
        "Content-Type": content_type,
        "x-upsert": "true" if upsert else "false",
    }

    try:
        if client is not None:
            response = client.post(
                upload_url,
                content=content,
                headers=headers,
                timeout=timeout,
            )
        else:
            with httpx.Client(timeout=timeout) as temp_client:
                response = temp_client.post(
                    upload_url,
                    content=content,
                    headers=headers,
                )
    except httpx.HTTPError as exc:
        logger.warning("Supabase Storage upload request failed: %s", type(exc).__name__)
        raise SupabaseStorageError(
            "Unable to upload photograph to Supabase Storage."
        ) from exc

    if response.status_code >= 400:
        logger.warning(
            "Supabase Storage upload returned HTTP %s for object %s.",
            response.status_code,
            object_path,
        )
        raise SupabaseStorageError(
            f"Supabase Storage upload failed (HTTP {response.status_code})."
        )

    return build_public_url(base_url, bucket, object_path)


def delete_photo(
    object_path: str,
    *,
    settings: Settings | None = None,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    client: httpx.Client | None = None,
) -> bool:
    """Attempt to delete an object from Supabase Storage.

    Returns True on success and False if deletion fails or is unconfigured.
    Never raises on network or HTTP errors so callers can safely use it during
    database rollback cleanup.
    """
    if not object_path:
        return False

    try:
        base_url, service_key, bucket = _get_storage_config(settings)
    except SupabaseStorageError:
        logger.warning("Skipping Supabase Storage cleanup: storage not configured.")
        return False

    encoded_bucket = quote(bucket, safe="")
    encoded_path = _encode_object_path(object_path)
    delete_url = f"{base_url}/storage/v1/object/{encoded_bucket}/{encoded_path}"
    headers = _auth_headers(service_key)

    try:
        if client is not None:
            response = client.delete(delete_url, headers=headers, timeout=timeout)
        else:
            with httpx.Client(timeout=timeout) as temp_client:
                response = temp_client.delete(delete_url, headers=headers)
    except httpx.HTTPError as exc:
        logger.warning(
            "Supabase Storage delete failed for %s: %s",
            object_path,
            type(exc).__name__,
        )
        return False

    if response.status_code >= 400:
        logger.warning(
            "Supabase Storage delete returned HTTP %s for object %s.",
            response.status_code,
            object_path,
        )
        return False

    return True


def download_photo(
    photo_url: str,
    *,
    settings: Settings | None = None,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    client: httpx.Client | None = None,
) -> bytes | None:
    """Download photo bytes from a configured Supabase Storage public URL.

    Refuses URLs outside the configured SUPABASE_URL origin/bucket to avoid
    unintended outbound requests. Does not send the service key when fetching
    public objects.
    """
    cfg = settings or get_settings()
    base_url = _normalize_base_url(cfg.supabase_url)
    bucket = cfg.supabase_storage_bucket.strip()

    if not base_url or not bucket:
        return None

    if not is_supabase_storage_url(photo_url, supabase_url=base_url, bucket=bucket):
        return None

    try:
        if client is not None:
            response = client.get(photo_url, timeout=timeout)
        else:
            with httpx.Client(timeout=timeout) as temp_client:
                response = temp_client.get(photo_url)
    except httpx.HTTPError as exc:
        logger.warning("Supabase Storage download failed: %s", type(exc).__name__)
        return None

    if response.status_code != 200 or not response.content:
        logger.warning(
            "Supabase Storage download returned HTTP %s.",
            response.status_code,
        )
        return None

    return response.content


def load_photo_bytes(
    photo_url: str,
    upload_dir: Path,
    *,
    settings: Settings | None = None,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
    client: httpx.Client | None = None,
) -> bytes | None:
    """Retrieve photo bytes from Supabase Storage or legacy local /uploads/."""
    if not photo_url:
        return None

    parsed = urlparse(photo_url)
    if parsed.scheme in {"http", "https"}:
        return download_photo(
            photo_url,
            settings=settings,
            timeout=timeout,
            client=client,
        )

    filename = extract_local_filename(photo_url)
    if not filename:
        return None

    local_path = upload_dir / filename
    try:
        if not local_path.is_file():
            return None
        return local_path.read_bytes()
    except OSError:
        return None
