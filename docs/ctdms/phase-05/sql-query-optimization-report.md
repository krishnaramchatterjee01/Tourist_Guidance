# CTDMS Phase 5 — SQL Query & Schema Capability Optimization Report (`REC-03`)

**Isolated Test DB:** `explore_india_phase5_test` (MySQL `8.0.46`)

## 1. Process-Scoped Schema Capability Detection (`backend/src/config/schemaCapabilities.js`)

- Replaced repeated per-request `SHOW COLUMNS FROM tourist_places LIKE 'publication_status'` and `SHOW TABLES LIKE ...` checks in `DistrictModel` and `PlaceModel` with `getSchemaCapabilities()`.
- Runs a single `information_schema` `UNION ALL` check once per process lifecycle, coalesces concurrent boot callers onto a single shared promise, tracks DB target key, and **never caches failures**.
- Exports `resetSchemaCapabilityCache()` and `withSchemaRetry()` so schema rollback tests (such as `puruliaPilotStageA.test.js` Migration `005` rollback) automatically recover on `ER_BAD_FIELD_ERROR` / `ER_NO_SUCH_TABLE`.

## 2. Controller & Model SQL Optimizations

1. **Lightweight State Validation (`StateModel.getIdentityBySlug`):**
   - `districtController.js` (`getDistrictsByState`, `getDistrictDetails`, `getDistrictPlaces`, `getDistrictPlaceDetail`) switched from full 3-role CIMS `StateModel.getBySlug` to `SELECT id, name, slug, capital, region_type, total_districts FROM states WHERE slug = ? LIMIT 1`.
   - `EXPLAIN`: `type=const`, `key=slug`, `rows=1`, removing repeated `entity_images`/`images` joins during district navigation.
2. **Duplicate Search Query Elimination (`DistrictModel.countPublishedAttractions`):**
   - `districtController.getDistrictPlaces` with `?search=` previously executed the full `SELECT p.*, ... LEFT JOIN entity_images ...` twice (`sql=6`).
   - Replaced the second scan with covering index lookup `SELECT COUNT(*) AS cnt FROM tourist_places p WHERE p.district_id = ? ...`.
   - `EXPLAIN`: `key=idx_places_pub_status`, `rows=78`, `Extra="Using where; Using index"`.
3. **Batched CIMS State Image Resolution (`StateModel.getAll` & `getBySlug`):**
   - Replaced the 6-table `LEFT JOIN entity_images x3 / images x3` cartesian plan with a primary scan on `states` (`cost=4.6`, `rows=36`) plus one `idx_ei_state_lookup` range query (`cost=8.52`, `rows=11.7`).
   - Verified `EXPLAIN ANALYZE` cost drop: **`82,682` (`369,440` est. rows) -> `~13.12` (`~47.7` est. rows)**.

## 3. SQL Queries Per Request (Uncached Baseline vs Optimized SQL Checkpoint)

| Endpoint | SQL Queries Baseline | SQL Queries Phase 5 SQL | Reduction |
|---|---:|---:|---:|
| `/api/states/west-bengal/districts/purulia/places` | 4 | 3 | -1 (`SHOW COLUMNS` eliminated) |
| `/api/states/west-bengal/districts/darjeeling/places` | 4 | 3 | -1 (`SHOW COLUMNS` eliminated) |
| `/api/states/west-bengal/districts/darjeeling/places?search=Tiger` | 6 | 4 | -2 (duplicate join & `SHOW COLUMNS` eliminated) |
| `/api/states/west-bengal/districts/darjeeling/places/batasia-loop-war-memorial` | 18 | 6 | **-12 queries (-66.7%)** (`SHOW COLUMNS`/`SHOW TABLES` & multi-join state eliminated) |
