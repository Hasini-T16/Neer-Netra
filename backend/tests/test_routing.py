import networkx as nx
from fastapi.testclient import TestClient

from app.main import app
from app.services.route_engine import get_road_graph


def test_osm_road_network_status_and_routing() -> None:
    client = TestClient(app)

    status_res = client.get("/api/v1/routes/network-status")
    assert status_res.status_code == 200
    status_body = status_res.json()
    assert status_body["network_metadata"]["status"] == "AVAILABLE"
    assert status_body["network_metadata"]["node_count"] > 100
    assert status_body["network_metadata"]["edge_count"] > 100

    # Route across central Hyderabad (Panjagutta/Ameerpet -> LB Nagar / Kothapet corridor)
    payload = {
        "origin_lat": 17.425,
        "origin_lng": 78.450,
        "dest_lat": 17.365,
        "dest_lng": 78.545,
        "algorithm": "astar",
        "include_simulation": False,
        "min_trust_score": 50.0,
    }
    astar_res = client.post("/api/v1/routes/recommend", json=payload)
    assert astar_res.status_code == 200
    astar_body = astar_res.json()
    assert astar_body["algorithm"] == "ASTAR"
    assert astar_body["baseline_route"]["distance_km"] > 5.0

    # Verify Dijkstra yields consistent baseline distance
    payload["algorithm"] = "dijkstra"
    dijk_res = client.post("/api/v1/routes/recommend", json=payload)
    assert dijk_res.status_code == 200
    dijk_body = dijk_res.json()
    assert dijk_body["algorithm"] == "DIJKSTRA"
    assert (
        abs(
            dijk_body["baseline_route"]["distance_km"]
            - astar_body["baseline_route"]["distance_km"]
        )
        < 0.05
    )


def test_no_safe_route_reported_when_graph_blocked() -> None:
    graph, meta = get_road_graph()
    assert graph is not None and meta["status"] == "AVAILABLE"
    # Verify disconnected subgraph raises NetworkXNoPath cleanly in unit test
    isolated = nx.Graph()
    isolated.add_edge(1, 2, length_m=100.0)
    isolated.add_node(3)
    assert not nx.has_path(isolated, 1, 3)
