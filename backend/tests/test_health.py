from fastapi.testclient import TestClient

from app.main import app


def test_health_endpoint_returns_valid_structure() -> None:
    client = TestClient(app)
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["aoi"]["name"] == "Hyderabad Metropolitan Region"
    assert "database" in payload
    assert payload["database"]["status"] in {"not_configured", "connected", "error"}
    assert "modules" in payload
