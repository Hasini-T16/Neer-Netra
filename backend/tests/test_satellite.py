from fastapi.testclient import TestClient

from app.main import app


def test_satellite_overview_structure() -> None:
    client = TestClient(app)
    res = client.get("/api/v1/satellite/overview")
    assert res.status_code == 200
    body = res.json()
    assert "sar" in body and "dem" in body and "rainfall" in body
    assert body["sar"]["data_origin"] == "REAL"
    assert body["dem"]["data_origin"] == "REAL"
    assert body["rainfall"]["data_origin"] == "REAL"
    assert body["sar"]["status"] in {"AVAILABLE", "UNAVAILABLE"}
    assert body["dem"]["status"] in {"AVAILABLE", "UNAVAILABLE"}


def test_dem_layer_returns_geojson_when_available() -> None:
    client = TestClient(app)
    res = client.get("/api/v1/satellite/dem/layer")
    assert res.status_code == 200
    body = res.json()
    assert "geojson" in body
    if body["status"] == "AVAILABLE":
        assert len(body["geojson"]["features"]) > 0
        assert "elevation_m" in body["geojson"]["features"][0]["properties"]
