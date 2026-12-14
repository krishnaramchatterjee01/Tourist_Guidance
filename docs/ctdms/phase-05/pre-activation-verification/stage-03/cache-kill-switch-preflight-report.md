# Stage 3A — Cache Kill Switch Preflight Report

**Captured At:** 2026-12-14T10:52:00+05:30
**Repository:** `C:\Desktop\coding\Tourist_guide 2.0`
**Branch / HEAD:** `mcp-and-ctdims-integration` @ `4a45de7` (clean working tree; zero background tasks)

## 1. Live Database Read-Only Baseline (`explore_india`)
Verified via `mysql-readonly` MCP (`mcp_readonly@127.0.0.1`):
- `states`: `36`, `districts`: `784`, `tourist_places`: `297` (`purulia`: `56`, `darjeeling`: `78`)
- `accommodations`: `53`, `tourist_place_accommodations`: `269`
- `images`: `2656`, `entity_images`: `3151` (`is_active=1`: `1847`), `image_jobs`: `20`
- `schema_migrations`: `9`, `cache_invalidation_outbox` present on live: `0`
- Sentinel records `3, 34, 35, 78, 79` verified intact; saved to `live-integrity-before.json`.

## 2. Isolated Test Database (`explore_india_phase5_test`)
Verified via isolated user `phase5_test_user@127.0.0.1`:
- `tourist_places`: `297` (`56` Purulia, `78` Darjeeling)
- `schema_migrations`: `001` through `010` applied (`has_outbox = 1`)
- Cross-schema read check `SELECT COUNT(*) FROM explore_india.states` rejected cleanly with `ER_TABLEACCESS_DENIED_ERROR`.

## 3. Pre-Fix `ENABLE_READ_CACHE=false` Probe Findings (Confirmed Gap)
Empirical HTTP probes against `backend/src/app.js` with `ENABLE_READ_CACHE=false` before Stage 3 changes:
- `GET /api/states`: returned `Cache-Control: public, max-age=60, stale-while-revalidate=300`, `X-Cache: BYPASS`, `ETag: W/"1670e43851db50b464d5c1da"`, and conditional `If-None-Match` returned **`304`**.
- `GET /api/states/west-bengal/districts/purulia/places`: returned `Cache-Control: public, max-age=30, stale-while-revalidate=120`, `X-Cache: BYPASS`, `ETag: W/"20f1f7e6023303005bc11ec9"`, and conditional `If-None-Match` returned **`304`**.
- `GET /api/search?q=purulia`: lacked `Cache-Control: no-store` and `X-Cache: BYPASS`; Express default `etag` emitted `ETag: W/"2042-cWKxVmTKL9qsoHoEQqEVv9wBBf0"` and conditional `If-None-Match` returned **`304`**.
- `GET /api/health`: emitted `Cache-Control: no-store` alongside an implicit Express `ETag: W/"..."`.
