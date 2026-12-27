from fastapi.testclient import TestClient

from app.core.database import Base, engine
import app.models  # noqa: F401
from app.main import app


def test_digital_twin_simulation_and_sensitivity() -> None:
    Base.metadata.create_all(bind=engine)
    client = TestClient(app)

    low_res = client.post(
        "/api/v1/twin/simulate",
        json={
            "scenario_name": "Pytest Light Shower",
            "rainfall_mm_hr": 15.0,
            "duration_hours": 1.0,
            "drainage_efficiency_pct": 85.0,
        },
    )
    assert low_res.status_code == 200
    low_body = low_res.json()
    assert low_body["data_origin"] == "SIMULATED"
    assert len(low_body["assumptions_and_limitations"]) >= 3

    high_res = client.post(
        "/api/v1/twin/simulate",
        json={
            "scenario_name": "Pytest Cloudburst Stress",
            "rainfall_mm_hr": 110.0,
            "duration_hours": 4.0,
            "drainage_efficiency_pct": 40.0,
        },
    )
    assert high_res.status_code == 200
    high_body = high_res.json()
    assert high_body["data_origin"] == "SIMULATED"
    assert (
        high_body["summary"]["max_accumulation_index"]
        > low_body["summary"]["max_accumulation_index"]
    )
    assert len(high_body["geojson"]["features"]) > 0
