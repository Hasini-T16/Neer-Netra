from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.models.simulation import SimulationRun
from app.services.digital_twin import get_latest_simulation, run_rainfall_simulation

router = APIRouter(prefix="/twin", tags=["Flood Digital Twin"])


class SimulationRequest(BaseModel):
    scenario_name: str = Field(
        default="Hyderabad Monsoon Stress Scenario", min_length=2, max_length=120
    )
    rainfall_mm_hr: float = Field(..., ge=1.0, le=300.0)
    duration_hours: float = Field(..., ge=0.5, le=48.0)
    drainage_efficiency_pct: float = Field(default=65.0, ge=5.0, le=100.0)


@router.post("/simulate")
def simulate_flood_scenario(
    payload: SimulationRequest, db: Session = Depends(get_db)
):
    """Run a simplified, transparent terrain-runoff Digital Twin scenario."""
    result = run_rainfall_simulation(
        db,
        scenario_name=payload.scenario_name,
        rainfall_mm_hr=payload.rainfall_mm_hr,
        duration_hours=payload.duration_hours,
        drainage_efficiency_pct=payload.drainage_efficiency_pct,
    )
    if result.get("status") == "UNAVAILABLE":
        raise HTTPException(status_code=503, detail=result["message"])
    return result


@router.get("/latest")
def fetch_latest_simulation():
    return get_latest_simulation()


@router.get("/runs")
def list_simulation_runs(db: Session = Depends(get_db)):
    runs = (
        db.query(SimulationRun)
        .order_by(SimulationRun.created_at.desc())
        .limit(20)
        .all()
    )
    return [
        {
            "id": r.id,
            "scenario_name": r.scenario_name,
            "rainfall_mm_hr": r.rainfall_mm_hr,
            "duration_hours": r.duration_hours,
            "drainage_efficiency_pct": r.drainage_efficiency_pct,
            "data_origin": r.data_origin,
            "summary_metrics": r.summary_metrics,
            "created_at": r.created_at,
        }
        for r in runs
    ]
