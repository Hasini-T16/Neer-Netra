from __future__ import annotations

import sys
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.api.routes import reports as reports_route
from app.core.config import Settings
from app.core.database import get_db
from app.main import app
from app.models.report import CitizenReport
from app.services import supabase_storage

# Allow importing the standalone migration script in tests.
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from scripts.migrate_uploads_to_supabase import migrate_local_photos  # noqa: E402

TEST_SUPABASE_URL = "https://mock-project.supabase.co"
TEST_SERVICE_KEY = "mock-service-key-not-real"
TEST_BUCKET = "neer-netra-reports"


def _make_settings(upload_dir: Path, **overrides) -> Settings:
    data = {
        "supabase_url": TEST_SUPABASE_URL,
        "supabase_service_key": TEST_SERVICE_KEY,
        "supabase_storage_bucket": TEST_BUCKET,
        "upload_dir": str(upload_dir),
        "max_upload_mb": 10,
    }
    data.update(overrides)
    return Settings(_env_file=None, **data)


def _make_patterned_image(
    *,
    fmt: str = "PNG",
    size: tuple[int, int] = (160, 160),
    crop_box: tuple[int, int, int, int] | None = None,
    tint: tuple[int, int, int] = (20, 90, 180),
) -> bytes:
    """Create a deterministic patterned image for hash/crop tests."""
    img = Image.new("RGB", size, (235, 240, 245))
    draw = ImageDraw.Draw(img)
    draw.rectangle([10, 10, 70, 70], fill=tint)
    draw.ellipse([80, 15, 145, 80], fill=(220, 80, 40))
    draw.polygon([(20, 145), (80, 85), (140, 145)], fill=(40, 150, 70))
    draw.line([(0, 80), (160, 80)], fill=(15, 15, 15), width=4)
    draw.line([(80, 0), (80, 160)], fill=(15, 15, 15), width=3)

    if crop_box is not None:
        img = img.crop(crop_box)

    buf = BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


class _FakeQuery:
    def __init__(self, items: list[CitizenReport]):
        self._items = items

    def all(self) -> list[CitizenReport]:
        return list(self._items)

    def order_by(self, *_args, **_kwargs) -> "_FakeQuery":
        return self

    def filter(self, *_args, **_kwargs) -> "_FakeQuery":
        return _FakeQuery([])

    def first(self):
        return self._items[0] if self._items else None


class _FakeDB:
    def __init__(
        self,
        existing: list[CitizenReport] | None = None,
        *,
        fail_commit: bool = False,
    ):
        self.reports: list[CitizenReport] = list(existing or [])
        self.added: list[CitizenReport] = []
        self.committed = False
        self.commit_count = 0
        self.rolled_back = False
        self.refreshed = False
        self.fail_commit = fail_commit

    def query(self, model):
        assert model is CitizenReport
        return _FakeQuery(self.reports)

    def add(self, obj: CitizenReport) -> None:
        self.added.append(obj)

    def commit(self) -> None:
        if self.fail_commit:
            raise RuntimeError("Simulated database commit failure")
        self.committed = True
        self.commit_count += 1
        for obj in self.added:
            if not obj.id:
                obj.id = "generated-report-id"
            if not obj.created_at:
                obj.created_at = datetime.now(timezone.utc)
            if obj not in self.reports:
                self.reports.append(obj)
        self.added.clear()

    def refresh(self, obj: CitizenReport) -> None:
        self.refreshed = True

    def rollback(self) -> None:
        self.rolled_back = True
        self.added.clear()


def _make_report(report_id: str, photo_url: str) -> CitizenReport:
    return CitizenReport(
        id=report_id,
        location_name="Old Location",
        description="Existing flood report",
        latitude=17.385,
        longitude=78.4867,
        photo_url=photo_url,
        photo_metadata_status="NO_EXIF",
        status="PENDING_METADATA_REVIEW",
        created_at=datetime.now(timezone.utc),
    )


def _mock_client_factory(handler):
    """Return a factory creating httpx.Client bound to a MockTransport."""
    transport = httpx.MockTransport(handler)
    real_client = httpx.Client

    def _factory(*args, **kwargs):
        kwargs.setdefault("transport", transport)
        return real_client(*args, **kwargs)

    return _factory


# ---------------------------------------------------------------------------
# supabase_storage helper unit tests
# ---------------------------------------------------------------------------


def test_upload_photo_success_and_headers(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    seen: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["method"] = request.method
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        seen["apikey"] = request.headers.get("apikey")
        seen["content_type"] = request.headers.get("content-type")
        seen["upsert"] = request.headers.get("x-upsert")
        seen["body"] = request.content
        return httpx.Response(200, json={"Key": f"{TEST_BUCKET}/abc.png"})

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        public_url = supabase_storage.upload_photo(
            content=b"img-bytes",
            object_path="abc.png",
            content_type="image/png",
            settings=settings,
            client=client,
        )

    assert seen["method"] == "POST"
    assert seen["url"] == f"{TEST_SUPABASE_URL}/storage/v1/object/{TEST_BUCKET}/abc.png"
    assert seen["auth"] == f"Bearer {TEST_SERVICE_KEY}"
    assert seen["apikey"] == TEST_SERVICE_KEY
    assert seen["content_type"] == "image/png"
    assert seen["upsert"] == "false"
    assert seen["body"] == b"img-bytes"
    assert (
        public_url
        == f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/abc.png"
    )


def test_upload_photo_missing_credentials_raises(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path, supabase_url="", supabase_service_key="")
    with pytest.raises(supabase_storage.SupabaseStorageError):
        supabase_storage.upload_photo(b"x", "a.png", "image/png", settings=settings)


def test_upload_photo_http_error_and_network_error(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)

    def fail_500(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"message": "Internal error"})

    with httpx.Client(transport=httpx.MockTransport(fail_500)) as client:
        with pytest.raises(supabase_storage.SupabaseStorageError):
            supabase_storage.upload_photo(
                b"x", "a.png", "image/png", settings=settings, client=client
            )

    def fail_net(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("network down", request=request)

    with httpx.Client(transport=httpx.MockTransport(fail_net)) as client:
        with pytest.raises(supabase_storage.SupabaseStorageError):
            supabase_storage.upload_photo(
                b"x", "a.png", "image/png", settings=settings, client=client
            )


def test_delete_photo_success_and_graceful_failure(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    seen_urls: list[str] = []

    def ok_handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "DELETE"
        assert request.headers.get("authorization") == f"Bearer {TEST_SERVICE_KEY}"
        seen_urls.append(str(request.url))
        return httpx.Response(200, json={"message": "Successfully deleted"})

    with httpx.Client(transport=httpx.MockTransport(ok_handler)) as client:
        assert supabase_storage.delete_photo("abc.png", settings=settings, client=client)

    assert seen_urls == [
        f"{TEST_SUPABASE_URL}/storage/v1/object/{TEST_BUCKET}/abc.png"
    ]

    def fail_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500)

    with httpx.Client(transport=httpx.MockTransport(fail_handler)) as client:
        assert not supabase_storage.delete_photo(
            "abc.png", settings=settings, client=client
        )


def test_download_photo_and_origin_guards(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    valid_url = f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/ok.png"
    other_host = f"https://evil.example.com/storage/v1/object/public/{TEST_BUCKET}/ok.png"
    other_bucket = f"{TEST_SUPABASE_URL}/storage/v1/object/public/other-bucket/ok.png"
    calls: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        if str(request.url) == valid_url:
            return httpx.Response(200, content=b"public-photo-bytes")
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        data = supabase_storage.download_photo(valid_url, settings=settings, client=client)
        assert data == b"public-photo-bytes"
        # Public download must NOT leak the service key.
        assert "authorization" not in calls[0].headers
        assert "apikey" not in calls[0].headers

        assert (
            supabase_storage.download_photo(other_host, settings=settings, client=client)
            is None
        )
        assert (
            supabase_storage.download_photo(
                other_bucket, settings=settings, client=client
            )
            is None
        )
        assert len(calls) == 1


def test_load_photo_bytes_supports_supabase_and_legacy_local(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    local_file = tmp_path / "legacy.png"
    local_file.write_bytes(b"local-bytes")

    supabase_url = f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/remote.png"

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"remote-bytes")

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        assert (
            supabase_storage.load_photo_bytes(
                "/uploads/legacy.png", tmp_path, settings=settings, client=client
            )
            == b"local-bytes"
        )
        assert (
            supabase_storage.load_photo_bytes(
                supabase_url, tmp_path, settings=settings, client=client
            )
            == b"remote-bytes"
        )
        assert (
            supabase_storage.load_photo_bytes(
                "/uploads/missing.png", tmp_path, settings=settings, client=client
            )
            is None
        )


def test_url_classification_helpers() -> None:
    public_url = f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/a.jpg"
    assert supabase_storage.is_supabase_storage_url(
        public_url, supabase_url=TEST_SUPABASE_URL, bucket=TEST_BUCKET
    )
    assert not supabase_storage.is_supabase_storage_url("/uploads/a.jpg")
    assert supabase_storage.is_legacy_local_url("/uploads/a.jpg")
    assert supabase_storage.is_legacy_local_url("uploads/a.jpg")
    assert not supabase_storage.is_legacy_local_url(public_url)


# ---------------------------------------------------------------------------
# reports.py duplicate detection & crop similarity tests
# ---------------------------------------------------------------------------


def test_find_duplicate_report_from_supabase_and_local(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    img_bytes = _make_patterned_image(fmt="PNG")
    content_hash = reports_route.calculate_sha256(img_bytes)
    phash = reports_route.calculate_phash(img_bytes)

    remote_url = f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/dup.png"
    missing_url = f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/gone.png"
    db_remote = _FakeDB([_make_report("r-missing", missing_url), _make_report("r-remote", remote_url)])

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == remote_url:
            return httpx.Response(200, content=img_bytes)
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        match = reports_route.find_duplicate_report(
            content_hash,
            phash,
            db_remote,
            tmp_path,
            settings=settings,
            http_client=client,
        )
    assert match == ("r-remote", "EXACT", 0)

    # Legacy local /uploads/ exact duplicate still works.
    (tmp_path / "local_dup.png").write_bytes(img_bytes)
    db_local = _FakeDB([_make_report("r-local", "/uploads/local_dup.png")])
    match_local = reports_route.find_duplicate_report(
        content_hash, phash, db_local, tmp_path, settings=settings
    )
    assert match_local == ("r-local", "EXACT", 0)


def test_find_crop_similarity_candidate_from_supabase_and_local(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    full_img = _make_patterned_image(fmt="PNG", size=(200, 200))
    cropped_img = _make_patterned_image(
        fmt="PNG", size=(200, 200), crop_box=(10, 10, 190, 190)
    )
    incoming_crop = reports_route.calculate_crop_hash(cropped_img)

    remote_url = f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/orig.png"
    db_remote = _FakeDB([_make_report("r-orig-remote", remote_url)])

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=full_img)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        cand_remote = reports_route.find_crop_similarity_candidate(
            incoming_crop, db_remote, tmp_path, settings=settings, http_client=client
        )

    assert cand_remote is not None
    assert cand_remote[0] == "r-orig-remote"
    assert cand_remote[1] >= reports_route.CROP_MIN_MATCHING_SEGMENTS

    (tmp_path / "orig_local.png").write_bytes(full_img)
    db_local = _FakeDB([_make_report("r-orig-local", "/uploads/orig_local.png")])
    cand_local = reports_route.find_crop_similarity_candidate(
        incoming_crop, db_local, tmp_path, settings=settings
    )
    assert cand_local is not None
    assert cand_local[0] == "r-orig-local"


# ---------------------------------------------------------------------------
# POST /api/v1/reports/ route integration tests (mocked HTTP + fake DB)
# ---------------------------------------------------------------------------


def _override_db(fake_db: _FakeDB):
    def _dep():
        yield fake_db

    return _dep


def test_create_report_uploads_to_supabase_and_saves_public_url(tmp_path: Path) -> None:
    import random

    settings = _make_settings(tmp_path)
    img_bytes = _make_patterned_image(fmt="PNG")
    # Build a deterministic unrelated noise image so neither perceptual nor crop checks match.
    rng = random.Random(42)
    unrelated = Image.new("RGB", (160, 160))
    unrelated.putdata(
        [(rng.randrange(256), rng.randrange(256), rng.randrange(256)) for _ in range(160 * 160)]
    )
    buf = BytesIO()
    unrelated.save(buf, format="PNG")
    other_img = buf.getvalue()
    existing_url = f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/old.png"
    fake_db = _FakeDB([_make_report("old-1", existing_url)])

    uploaded_objects: list[str] = []
    get_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal get_count
        if request.method == "GET":
            get_count += 1
            return httpx.Response(200, content=other_img)
        if request.method == "POST":
            uploaded_objects.append(str(request.url))
            return httpx.Response(200, json={"Key": "uploaded"})
        return httpx.Response(404)

    app.dependency_overrides[get_db] = _override_db(fake_db)
    try:
        with (
            patch.object(reports_route, "get_settings", return_value=settings),
            patch.object(
                supabase_storage.httpx,
                "Client",
                side_effect=_mock_client_factory(handler),
            ),
            patch.object(
                reports_route.httpx,
                "Client",
                side_effect=_mock_client_factory(handler),
            ),
        ):
            client = TestClient(app)
            res = client.post(
                "/api/v1/reports/",
                data={
                    "location_name": "Begumpet",
                    "description": "Waterlogging on main road",
                    "latitude": "17.444",
                    "longitude": "78.466",
                    "report_source": "SELF",
                },
                files={"photo": ("flood.png", img_bytes, "image/png")},
            )
    finally:
        app.dependency_overrides.pop(get_db, None)

    assert res.status_code == 200
    body = res.json()
    assert len(uploaded_objects) == 1
    assert get_count == 1  # Shared photo_cache avoids double download.
    assert fake_db.committed is True
    photo_url = body["report"]["photo_url"]
    assert photo_url.startswith(
        f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/"
    )
    assert photo_url.endswith(".png")
    # Preserve existing metadata review status and warning when no EXIF.
    assert body["report"]["photo_metadata_status"] == "NO_EXIF"
    assert body["report"]["status"] == "PENDING_METADATA_REVIEW"
    assert body["human_review_required"] is True
    assert any("No EXIF metadata" in w for w in body["review_warnings"])
    # No new local file written.
    assert list(tmp_path.iterdir()) == []


def test_create_report_upload_failure_does_not_create_db_record(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    img_bytes = _make_patterned_image(fmt="JPEG")
    fake_db = _FakeDB([])

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            return httpx.Response(503, json={"message": "Storage unavailable"})
        return httpx.Response(404)

    app.dependency_overrides[get_db] = _override_db(fake_db)
    try:
        with (
            patch.object(reports_route, "get_settings", return_value=settings),
            patch.object(
                supabase_storage.httpx,
                "Client",
                side_effect=_mock_client_factory(handler),
            ),
            patch.object(
                reports_route.httpx,
                "Client",
                side_effect=_mock_client_factory(handler),
            ),
        ):
            client = TestClient(app)
            res = client.post(
                "/api/v1/reports/",
                data={
                    "location_name": "Secunderabad",
                    "description": "Heavy water flow",
                    "latitude": "17.439",
                    "longitude": "78.498",
                },
                files={"photo": ("flood.jpg", img_bytes, "image/jpeg")},
            )
    finally:
        app.dependency_overrides.pop(get_db, None)

    assert res.status_code == 502
    assert fake_db.added == []
    assert fake_db.committed is False
    assert fake_db.reports == []


def test_create_report_db_failure_deletes_uploaded_object(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    img_bytes = _make_patterned_image(fmt="PNG")
    fake_db = _FakeDB([], fail_commit=True)

    uploaded_paths: list[str] = []
    deleted_paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            uploaded_paths.append(request.url.path)
            return httpx.Response(200, json={"Key": "uploaded"})
        if request.method == "DELETE":
            deleted_paths.append(request.url.path)
            return httpx.Response(200, json={"message": "deleted"})
        return httpx.Response(404)

    app.dependency_overrides[get_db] = _override_db(fake_db)
    try:
        with (
            patch.object(reports_route, "get_settings", return_value=settings),
            patch.object(
                supabase_storage.httpx,
                "Client",
                side_effect=_mock_client_factory(handler),
            ),
            patch.object(
                reports_route.httpx,
                "Client",
                side_effect=_mock_client_factory(handler),
            ),
        ):
            client = TestClient(app)
            res = client.post(
                "/api/v1/reports/",
                data={
                    "location_name": "Madhapur",
                    "description": "Drain overflow",
                    "latitude": "17.448",
                    "longitude": "78.391",
                },
                files={"photo": ("flood.png", img_bytes, "image/png")},
            )
    finally:
        app.dependency_overrides.pop(get_db, None)

    assert res.status_code == 500
    assert fake_db.rolled_back is True
    assert fake_db.committed is False
    assert len(uploaded_paths) == 1
    assert deleted_paths == uploaded_paths


# ---------------------------------------------------------------------------
# Migration script tests (dry-run default + apply mode)
# ---------------------------------------------------------------------------


def test_migration_script_dry_run_and_apply(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    legacy_file = tmp_path / "photo-1.png"
    legacy_bytes = _make_patterned_image(fmt="PNG")
    legacy_file.write_bytes(legacy_bytes)

    already_url = f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/done.png"
    r_local = _make_report("r1", "/uploads/photo-1.png")
    r_missing = _make_report("r2", "/uploads/does-not-exist.png")
    r_done = _make_report("r3", already_url)
    fake_db = _FakeDB([r_local, r_missing, r_done])

    requests_seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests_seen.append(request)
        return httpx.Response(200, json={"Key": f"{TEST_BUCKET}/photo-1.png"})

    # 1. Dry-run by default: no uploads, no DB modifications, local file kept.
    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        dry_stats = migrate_local_photos(
            db=fake_db,
            upload_dir=tmp_path,
            settings=settings,
            http_client=client,
        )

    assert dry_stats["total_reports"] == 3
    assert dry_stats["already_migrated"] == 1
    assert dry_stats["planned"] == 1
    assert dry_stats["migrated"] == 0
    assert dry_stats["missing_local_file"] == 1
    assert requests_seen == []
    assert r_local.photo_url == "/uploads/photo-1.png"
    assert legacy_file.is_file()

    # 2. Apply mode: uploads photo, updates photo_url, keeps local file.
    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        apply_stats = migrate_local_photos(
            db=fake_db,
            upload_dir=tmp_path,
            settings=settings,
            apply=True,
            http_client=client,
        )

    assert apply_stats["migrated"] == 1
    assert apply_stats["already_migrated"] == 1
    assert apply_stats["missing_local_file"] == 1
    assert apply_stats["failed"] == 0
    assert len(requests_seen) == 1
    assert requests_seen[0].headers.get("x-upsert") == "false"
    assert (
        r_local.photo_url
        == f"{TEST_SUPABASE_URL}/storage/v1/object/public/{TEST_BUCKET}/photo-1.png"
    )
    assert legacy_file.is_file()
