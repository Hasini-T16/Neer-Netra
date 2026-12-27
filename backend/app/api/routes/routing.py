from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.services.route_engine import (
    compute_safe_route,
    evaluate_road_hazards,
    get_road_graph,
)

router = APIRouter(prefix="/routes", tags=["Safe Route Recommendation"])


class RouteRecommendRequest(BaseModel):
    origin_lat: float = Field(..., ge=-90.0, le=90.0)
    origin_lng: float = Field(..., ge=-180.0, le=180.0)
    dest_lat: float = Field(..., ge=-90.0, le=90.0)
    dest_lng: float = Field(..., ge=-180.0, le=180.0)
    algorithm: str = Field(default="astar", pattern="^(astar|dijkstra)$")
    include_simulation: bool = False
    min_trust_score: float = Field(default=50.0, ge=0.0, le=100.0)


@router.get("/network-status")
def get_network_status(
    include_simulation: bool = Query(default=False),
    min_trust_score: float = Query(default=50.0, ge=0.0, le=100.0),
    db: Session = Depends(get_db),
):
    """Return OpenStreetMap road network metadata and flood-penalized road segments."""
    graph, metadata = get_road_graph()
    if graph is None:
        return {
            "status": "UNAVAILABLE",
            "message": metadata.get("message", "Road network unavailable."),
            "affected_roads_geojson": {"type": "FeatureCollection", "features": []},
        }

    _, hazard_summary = evaluate_road_hazards(
        graph,
        db,
        min_trust_score=min_trust_score,
        include_simulation=include_simulation,
    )
    return {
        "network_metadata": metadata,
        **hazard_summary,
    }


@router.post("/recommend")
def recommend_safe_route(
    payload: RouteRecommendRequest,
    db: Session = Depends(get_db),
):
    """Compare baseline shortest route vs flood-penalized safe route using A* or Dijkstra."""
    try:
        result = compute_safe_route(
            db,
            origin_lat=payload.origin_lat,
            origin_lng=payload.origin_lng,
            dest_lat=payload.dest_lat,
            dest_lng=payload.dest_lng,
            algorithm=payload.algorithm,
            include_simulation=payload.include_simulation,
            min_trust_score=payload.min_trust_score,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if result.get("status") == "UNAVAILABLE":
        raise HTTPException(status_code=503, detail=result["message"])
    return result
