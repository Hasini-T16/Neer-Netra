# NEER NETRA — AI-Powered Multi-Source Flood Monitoring, Prediction & Safe Route System

GNITS–NRSC Hackathon 2026 | Theme 10 – Disaster Management

## Architecture Overview
- **Frontend:** React + TypeScript + Vite + Tailwind CSS + Leaflet + Recharts
- **Backend:** Python + FastAPI + SQLAlchemy / GeoAlchemy2
- **Database:** PostgreSQL + PostGIS (Supabase-hosted)
- **Core Modules:**
  1. Photo-to-Depth AI (YOLOv8 + OpenCV + calibrated heuristic depth / experimental Depth Anything)
  2. Satellite & Terrain Intelligence (Sentinel-1 SAR, DEM, Rainfall)
  3. Physics-Informed Flood Digital Twin (terrain & drainage scenario simulation)
  4. Explainable Trust Engine (timestamp, GPS, image evidence, duplicates, corroboration)
  5. Flood-Aware Safe Route Recommendation (A* / Dijkstra over OSM road network)

## Data Provenance Policy
Every dataset, map layer, and metric explicitly declares its origin:
- `REAL`: Verified observations or user submissions
- `SAMPLE`: Labelled demonstration/test records
- `SIMULATED`: Digital Twin scenario projections
- `EXPERIMENTAL`: Relative depth / uncalibrated research previews
