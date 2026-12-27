from datetime import datetime, timezone
from fastapi.testclient import TestClient

from app.main import app
from app.services.trust_engine import _haversine_meters, _parse_capture_date


def test_haversine_distance_sanity() -> None:
    # ~0 m for identical points, ~1.5-2 km for nearby points in Hyderabad
    assert _haversine_meters(17.385, 78.4867, 17.385, 78.4867) == 0.0
    dist = _haversine_meters(17.385, 78.4867, 17.395, 78.4867)
    assert 1000 < dist < 1200


def test_parse_capture_date_exif_formats() -> None:
    dt = _parse_capture_date("2026:12:20 14:30:00")
    assert dt is not None
    assert dt.year == 2026 and dt.tzinfo == timezone.utc
    assert _parse_capture_date("invalid-date") is None


def test_trust_queue_endpoint_runs() -> None:
    client = TestClient(app)
    res = client.get("/api/v1/trust/reports")
    assert res.status_code == 200
    body = res.json()
    assert "summary" in body
    assert "items" in body
    assert body["summary"]["total_reports"] == len(body["items"])
    if body["items"]:
        first = body["items"][0]
        assert "automated_assessment" in first
        assert "human_verification" in first
        assert 0.0 <= first["automated_assessment"]["trust_score"] <= 100.0
        assert first["automated_assessment"]["trust_band"] in {"HIGH", "MEDIUM", "LOW"}
