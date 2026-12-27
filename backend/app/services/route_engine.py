from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import networkx as nx
from sqlalchemy.orm import Session

from app.models.report import CitizenReport
from app.models.trust import ReportTrustReview
from app.services.digital_twin import get_latest_simulation

ROADS_CACHE_PATH = (
    Path(__file__).resolve().parents[2] / "data" / "roads" / "hyderabad_osm_roads.json"
)
ROAD_BBOX = (17.28, 78.34, 17.52, 78.60)  # south, west, north, east
OVERPASS_ENDPOINTS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]
HAZARD_RADIUS_METERS = 180.0

_GRAPH_CACHE: dict[str, Any] = {
    "graph": None,
    "metadata": None,
}


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_radius = 6371000.0
    r_lat1 = math.radians(lat1)
    r_lat2 = math.radians(lat2)
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(r_lat1) * math.cos(r_lat2) * math.sin(d_lon / 2) ** 2
    )
    return earth_radius * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def fetch_or_load_osm_roads(refresh: bool = False) -> dict[str, Any]:
    """Load cached Hyderabad OpenStreetMap roads or fetch from Overpass API."""
    ROADS_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)

    if not refresh and ROADS_CACHE_PATH.is_file():
        try:
            data = json.loads(ROADS_CACHE_PATH.read_text(encoding="utf-8"))
            if data.get("elements"):
                return {"status": "AVAILABLE", "data": data}
        except Exception:
            pass

    south, west, north, east = ROAD_BBOX
    query = (
        "[out:json][timeout:45];"
        f'(way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"]({south},{west},{north},{east}););'
        "out body;>;out skel qt;"
    )

    last_err = "Unknown error"
    for endpoint in OVERPASS_ENDPOINTS:
        try:
            resp = httpx.post(
                endpoint,
                data={"data": query},
                headers={
                    "User-Agent": "NeerNetra-FloodRouting/1.0",
                    "Accept": "application/json",
                },
                timeout=50.0,
            )
            resp.raise_for_status()
            payload = resp.json()
            if payload.get("elements"):
                payload["neer_netra_meta"] = {
                    "source": f"OpenStreetMap via Overpass ({endpoint})",
                    "retrieved_at_utc": datetime.now(timezone.utc).isoformat(),
                    "bbox": [west, south, east, north],
                    "highway_classes": [
                        "motorway",
                        "trunk",
                        "primary",
                        "secondary",
                        "tertiary",
                    ],
                }
                ROADS_CACHE_PATH.write_text(json.dumps(payload), encoding="utf-8")
                _GRAPH_CACHE["graph"] = None
                return {"status": "AVAILABLE", "data": payload}
        except Exception as exc:
            last_err = f"{endpoint}: {type(exc).__name__}"
            continue

    return {
        "status": "UNAVAILABLE",
        "message": f"Unable to fetch OpenStreetMap road network ({last_err}).",
    }


def get_road_graph(refresh: bool = False) -> tuple[nx.Graph | None, dict[str, Any]]:
    """Build or return cached NetworkX road graph from real OSM data."""
    if not refresh and _GRAPH_CACHE["graph"] is not None:
        return _GRAPH_CACHE["graph"], _GRAPH_CACHE["metadata"]

    loaded = fetch_or_load_osm_roads(refresh=refresh)
    if loaded["status"] != "AVAILABLE":
        return None, {
            "status": "UNAVAILABLE",
            "message": loaded.get("message", "Road network unavailable."),
        }

    raw = loaded["data"]
    elements = raw.get("elements", [])
    node_coords: dict[int, tuple[float, float]] = {}
    ways: list[dict[str, Any]] = []

    for el in elements:
        if el.get("type") == "node":
            node_coords[int(el["id"])] = (float(el["lat"]), float(el["lon"]))
        elif el.get("type") == "way":
            ways.append(el)

    graph = nx.Graph()
    for way in ways:
        tags = way.get("tags", {})
        highway = str(tags.get("highway", "road"))
        name = str(tags.get("name") or f"Unnamed {highway} road")
        way_id = int(way["id"])
        nds = [int(n) for n in way.get("nodes", []) if int(n) in node_coords]
        for i in range(len(nds) - 1):
            u, v = nds[i], nds[i + 1]
            if u == v:
                continue
            lat1, lon1 = node_coords[u]
            lat2, lon2 = node_coords[v]
            length_m = _haversine_meters(lat1, lon1, lat2, lon2)
            if length_m <= 0.1:
                continue

            graph.add_node(u, lat=lat1, lng=lon1)
            graph.add_node(v, lat=lat2, lng=lon2)
            # Keep shortest if parallel way edge occurs
            if graph.has_edge(u, v) and graph[u][v]["length_m"] <= length_m:
                continue
            graph.add_edge(
                u,
                v,
                way_id=way_id,
                name=name,
                highway=highway,
                length_m=length_m,
                mid_lat=(lat1 + lat2) / 2.0,
                mid_lng=(lon1 + lon2) / 2.0,
            )

    if graph.number_of_nodes() == 0:
        return None, {
            "status": "UNAVAILABLE",
            "message": "OSM road dataset contained zero routable road edges.",
        }

    # Retain the largest connected road component so snapped nodes can always attempt routing.
    largest_nodes = max(nx.connected_components(graph), key=len)
    connected_graph = graph.subgraph(largest_nodes).copy()

    meta_src = raw.get("neer_netra_meta", {})
    metadata = {
        "status": "AVAILABLE",
        "data_origin": "REAL",
        "source": meta_src.get("source", "OpenStreetMap Overpass API"),
        "retrieved_at_utc": meta_src.get("retrieved_at_utc"),
        "bbox": meta_src.get("bbox", list(ROAD_BBOX)),
        "highway_classes": meta_src.get("highway_classes", []),
        "node_count": connected_graph.number_of_nodes(),
        "edge_count": connected_graph.number_of_edges(),
    }

    _GRAPH_CACHE["graph"] = connected_graph
    _GRAPH_CACHE["metadata"] = metadata
    return connected_graph, metadata


def _find_nearest_node(graph: nx.Graph, lat: float, lng: float) -> tuple[int, float]:
    best_node = None
    best_dist = float("inf")
    for nid, attrs in graph.nodes(data=True):
        d = _haversine_meters(lat, lng, attrs["lat"], attrs["lng"])
        if d < best_dist:
            best_dist = d
            best_node = nid
    return int(best_node), round(best_dist, 1)


def _collect_flood_hazards(
    db: Session,
    min_trust_score: float,
    include_simulation: bool,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Gather credible citizen report hazards and optional Digital Twin risk zones."""
    reports = db.query(CitizenReport).all()
    reviews = {r.report_id: r for r in db.query(ReportTrustReview).all()}

    report_hazards: list[dict[str, Any]] = []
    for rep in reports:
        status_upper = (rep.status or "").upper()
        if status_upper == "REJECTED":
            continue
        if not (-90 <= rep.latitude <= 90 and -180 <= rep.longitude <= 180):
            continue
        # Ignore placeholder (0,0) coordinates outside Hyderabad
        if abs(rep.latitude) < 1.0 and abs(rep.longitude) < 1.0:
            continue

        rev = reviews.get(rep.id)
        trust_score = rev.trust_score if rev else 50.0
        human_verified = (rev.human_decision == "VERIFIED") if rev else (status_upper == "VERIFIED")

        if not human_verified and trust_score < min_trust_score:
            continue

        depth = rep.depth_cm
        impassable = bool(
            (depth is not None and depth >= 35.0)
            or (human_verified and depth is not None and depth >= 25.0)
        )
        report_hazards.append(
            {
                "report_id": rep.id,
                "location_name": rep.location_name,
                "lat": rep.latitude,
                "lng": rep.longitude,
                "trust_score": trust_score,
                "human_verified": human_verified,
                "depth_cm": depth,
                "impassable": impassable,
                "source_type": "CITIZEN_REPORT",
            }
        )

    sim_zones: list[dict[str, Any]] = []
    if include_simulation:
        latest_sim = get_latest_simulation()
        for feat in latest_sim.get("geojson", {}).get("features", []):
            props = feat.get("properties", {})
            risk = props.get("risk_level")
            if risk in {"HIGH", "CRITICAL"}:
                coords = feat.get("geometry", {}).get("coordinates", [[]])[0]
                if len(coords) >= 4:
                    lons = [p[0] for p in coords]
                    lats = [p[1] for p in coords]
                    sim_zones.append(
                        {
                            "min_lon": min(lons),
                            "max_lon": max(lons),
                            "min_lat": min(lats),
                            "max_lat": max(lats),
                            "risk_level": risk,
                            "accumulation_index": props.get("accumulation_index"),
                        }
                    )

    return report_hazards, sim_zones


def evaluate_road_hazards(
    graph: nx.Graph,
    db: Session,
    *,
    min_trust_score: float = 50.0,
    include_simulation: bool = False,
) -> tuple[dict[tuple[int, int], dict[str, Any]], dict[str, Any]]:
    """Evaluate flood penalties per road edge and return GeoJSON of affected segments."""
    report_hazards, sim_zones = _collect_flood_hazards(
        db, min_trust_score=min_trust_score, include_simulation=include_simulation
    )

    edge_risks: dict[tuple[int, int], dict[str, Any]] = {}
    affected_features: list[dict[str, Any]] = []

    for u, v, attrs in graph.edges(data=True):
        m_lat = attrs["mid_lat"]
        m_lng = attrs["mid_lng"]
        length_m = attrs["length_m"]

        matched_reports = []
        impassable = False
        multiplier = 1.0

        for h in report_hazards:
            # Fast bounding pre-filter (~0.0025 deg ~ 270m) before Haversine
            if abs(m_lat - h["lat"]) > 0.0025 or abs(m_lng - h["lng"]) > 0.0025:
                continue
            dist = _haversine_meters(m_lat, m_lng, h["lat"], h["lng"])
            if dist <= HAZARD_RADIUS_METERS:
                matched_reports.append(
                    {
                        "report_id": h["report_id"],
                        "location_name": h["location_name"],
                        "distance_m": round(dist, 1),
                        "trust_score": h["trust_score"],
                        "human_verified": h["human_verified"],
                        "depth_cm": h["depth_cm"],
                    }
                )
                if h["impassable"]:
                    impassable = True
                multiplier = max(multiplier, 6.0 + (h["trust_score"] / 15.0))

        sim_risk = None
        if include_simulation:
            for sz in sim_zones:
                if sz["min_lat"] <= m_lat <= sz["max_lat"] and sz["min_lon"] <= m_lng <= sz["max_lon"]:
                    sim_risk = sz["risk_level"]
                    multiplier = max(multiplier, 8.0 if sim_risk == "CRITICAL" else 3.0)
                    break

        if matched_reports or sim_risk:
            key = (min(u, v), max(u, v))
            risk_tier = (
                "IMPASSABLE"
                if impassable
                else "HIGH_RISK"
                if matched_reports or sim_risk == "CRITICAL"
                else "ADVISORY_SIMULATED"
            )
            info = {
                "impassable": impassable,
                "multiplier": multiplier,
                "safe_weight": float("inf") if impassable else length_m * multiplier,
                "risk_tier": risk_tier,
                "matched_reports": matched_reports,
                "sim_risk": sim_risk,
            }
            edge_risks[key] = info

            u_attrs = graph.nodes[u]
            v_attrs = graph.nodes[v]
            affected_features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "road_name": attrs["name"],
                        "highway": attrs["highway"],
                        "risk_tier": risk_tier,
                        "impassable": impassable,
                        "penalty_multiplier": round(multiplier, 1),
                        "matched_reports": matched_reports,
                        "sim_risk": sim_risk,
                    },
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [
                            [u_attrs["lng"], u_attrs["lat"]],
                            [v_attrs["lng"], v_attrs["lat"]],
                        ],
                    },
                }
            )

    geojson = {"type": "FeatureCollection", "features": affected_features}
    summary = {
        "active_hazard_reports_considered": len(report_hazards),
        "simulated_zones_considered": len(sim_zones),
        "affected_road_segments": len(affected_features),
        "impassable_segments": sum(1 for v in edge_risks.values() if v["impassable"]),
        "affected_roads_geojson": geojson,
    }
    return edge_risks, summary


def _run_shortest_path(
    graph: nx.Graph,
    source: int,
    target: int,
    algorithm: str,
    weight_fn,
) -> list[int]:
    if algorithm == "dijkstra":
        return nx.dijkstra_path(graph, source, target, weight=weight_fn)

    def heuristic(n1: int, n2: int) -> float:
        a1 = graph.nodes[n1]
        a2 = graph.nodes[n2]
        return _haversine_meters(a1["lat"], a1["lng"], a2["lat"], a2["lng"])

    return nx.astar_path(graph, source, target, heuristic=heuristic, weight=weight_fn)


def _summarize_path(
    graph: nx.Graph,
    path: list[int],
    edge_risks: dict[tuple[int, int], dict[str, Any]],
) -> dict[str, Any]:
    coords: list[list[float]] = []
    total_dist_m = 0.0
    exposures: list[dict[str, Any]] = []
    road_names: list[str] = []
    impassable_hits = 0

    for idx, nid in enumerate(path):
        n = graph.nodes[nid]
        coords.append([n["lng"], n["lat"]])
        if idx < len(path) - 1:
            u, v = nid, path[idx + 1]
            attrs = graph[u][v]
            total_dist_m += attrs["length_m"]
            rname = attrs["name"]
            if rname and (not road_names or road_names[-1] != rname):
                road_names.append(rname)

            risk = edge_risks.get((min(u, v), max(u, v)))
            if risk:
                if risk["impassable"]:
                    impassable_hits += 1
                exposures.append(
                    {
                        "road_name": rname,
                        "risk_tier": risk["risk_tier"],
                        "impassable": risk["impassable"],
                        "matched_reports": risk["matched_reports"],
                        "sim_risk": risk["sim_risk"],
                    }
                )

    dist_km = round(total_dist_m / 1000.0, 2)
    est_minutes = round((dist_km / 30.0) * 60.0, 1)  # 30 km/h urban free-flow baseline

    return {
        "distance_km": dist_km,
        "estimated_freeflow_minutes": est_minutes,
        "exposure_segment_count": len(exposures),
        "impassable_segment_count": impassable_hits,
        "exposures": exposures,
        "major_roads": road_names[:12],
        "geojson": {
            "type": "Feature",
            "properties": {
                "distance_km": dist_km,
                "estimated_freeflow_minutes": est_minutes,
            },
            "geometry": {
                "type": "LineString",
                "coordinates": coords,
            },
        },
    }


def compute_safe_route(
    db: Session,
    *,
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    algorithm: str = "astar",
    include_simulation: bool = False,
    min_trust_score: float = 50.0,
) -> dict[str, Any]:
    """Compare baseline shortest OSM route vs flood-penalized Safe Route."""
    algo = algorithm.strip().lower()
    if algo not in {"astar", "dijkstra"}:
        raise ValueError("Algorithm must be 'astar' or 'dijkstra'.")

    graph, metadata = get_road_graph()
    if graph is None:
        return {
            "status": "UNAVAILABLE",
            "message": metadata.get("message", "OpenStreetMap road graph is unavailable."),
        }

    src_node, src_snap_m = _find_nearest_node(graph, origin_lat, origin_lng)
    dst_node, dst_snap_m = _find_nearest_node(graph, dest_lat, dest_lng)

    if src_snap_m > 4000 or dst_snap_m > 4000:
        return {
            "status": "OUT_OF_NETWORK_BOUNDS",
            "safe_route_found": False,
            "message": "Origin or destination is more than 4 km outside the cached Hyderabad OSM road network.",
            "network_metadata": metadata,
        }

    edge_risks, hazard_summary = evaluate_road_hazards(
        graph,
        db,
        min_trust_score=min_trust_score,
        include_simulation=include_simulation,
    )

    try:
        baseline_nodes = _run_shortest_path(
            graph, src_node, dst_node, algo, lambda u, v, d: d["length_m"]
        )
    except nx.NetworkXNoPath:
        return {
            "status": "NO_PATH",
            "safe_route_found": False,
            "message": "No road path exists between the selected origin and destination in the OSM graph.",
            "network_metadata": metadata,
        }

    baseline_summary = _summarize_path(graph, baseline_nodes, edge_risks)

    # Build safe subgraph excluding IMPASSABLE edges
    safe_graph = graph.copy()
    blocked_edges = [(u, v) for (u, v), info in edge_risks.items() if info["impassable"]]
    for u, v in blocked_edges:
        if safe_graph.has_edge(u, v):
            safe_graph.remove_edge(u, v)

    safe_route_found = False
    safe_summary = None
    safe_message = ""

    if src_node not in safe_graph or dst_node not in safe_graph:
        safe_message = "No safe route found: origin or destination node is cut off by impassable flood reports."
    else:
        try:
            def safe_weight(u: int, v: int, attrs: dict[str, Any]) -> float:
                risk = edge_risks.get((min(u, v), max(u, v)))
                return risk["safe_weight"] if risk else attrs["length_m"]

            safe_nodes = _run_shortest_path(safe_graph, src_node, dst_node, algo, safe_weight)
            safe_summary = _summarize_path(graph, safe_nodes, edge_risks)
            safe_route_found = True
            if baseline_summary["exposure_segment_count"] == 0:
                safe_message = "Baseline shortest route has no detected flood hazards along its path."
            elif safe_summary["exposure_segment_count"] < baseline_summary["exposure_segment_count"]:
                safe_message = (
                    f"Safe route avoids {baseline_summary['exposure_segment_count'] - safe_summary['exposure_segment_count']} "
                    f"flood-affected road segment(s) with a {round(safe_summary['distance_km'] - baseline_summary['distance_km'], 2)} km detour."
                )
            else:
                safe_message = (
                    "Alternative route minimizes flood penalty, though some advisory risk segments remain."
                )
        except nx.NetworkXNoPath:
            safe_route_found = False
            safe_message = (
                "No safe route found: all connecting paths between origin and destination are blocked by impassable flood reports."
            )

    return {
        "status": "OK",
        "algorithm": algo.upper(),
        "data_origin": "REAL",
        "include_simulation": include_simulation,
        "min_trust_score": min_trust_score,
        "safe_route_found": safe_route_found,
        "route_explanation": safe_message,
        "snapping": {
            "origin_snap_meters": src_snap_m,
            "destination_snap_meters": dst_snap_m,
        },
        "network_metadata": metadata,
        "hazard_summary": hazard_summary,
        "baseline_route": baseline_summary,
        "safe_route": safe_summary,
        "limitations": [
            "Road graph uses cached OpenStreetMap motorable arteries (motorway/trunk/primary/secondary/tertiary) and does not include residential side-lanes.",
            "Travel times are free-flow estimates assuming 30 km/h; live traffic congestion and official police road closures are NOT included.",
            "Flood avoidance relies on submitted citizen reports meeting the trust threshold (and optional simulated scenarios if toggled).",
        ],
    }
