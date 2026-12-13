# CTDMS Phase 2 — Architecture Design Requirements & Decision Points

## 1. Measurable Optimization Targets (Baseline-Anchored, Non-Fabricated)
Measured Phase 1A local baseline (`http://localhost:5000`, `explore_india` with `297` places, `1,847` active CIMS rows):
- **`GET /api/states/west-bengal/districts/darjeeling/places`:** Currently **`455,967` bytes**, `51.55 ms` cold / `63.45 ms` warm avg, `query_cost: 17,603.99` (`23,690` estimated join rows), `Cache-Control: null`.
  - **Phase 2 Design Targets (to be verified by measurement after implementation):**
    1. Reduce `/places` listing response payload substantially (target **>= 60% byte reduction**, i.e., **< 180 KB** for 78 places) via listing-specific column projection + optional pagination.
    2. Eliminate the multiplicative `23,690`-row `entity_images` join scan fan-out in `EXPLAIN FORMAT=JSON` (target linear scan proportional to returned district places, eliminating `using_filesort: true` where index alignment applies).
    3. Eliminate per-request `SHOW COLUMNS` and redundant 3-way CIMS state joins on district sub-routes.
    4. Introduce explicit `Cache-Control` / `ETag` and invalidated TTL caching on read-only catalog endpoints.

## 2. Core Phase 2 Architectural Workstreams Required
1. **Relational & Index Foundation (`MySQL 8.0.46`):**
   - Add composite indexes on `entity_images` aligned to actual query predicates (`(entity_type, place_id, is_active, image_role, display_order)`, `(entity_type, district_id, ...)`, `(entity_type, state_id, ...)`).
   - Add sorting index on `tourist_places` (`(district_id, publication_status, is_popular, display_order, name)`).
   - Resolve `SET NULL` vs `CASCADE` FK asymmetry (`fk_places_district` / `fk_places_state` vs `accommodations`) and drop redundant `idx_states_slug`.
2. **Backend Query & Caching Layer (`Node.js / Express`):**
   - Boot-time schema capability detection replacing per-request `SHOW COLUMNS`.
   - Split summary listing DTOs (`DistrictPlaces`) from full detail DTOs (`SpotDetail`).
   - Bounded `mysql2` pool (`queueLimit > 0`, explicit `connectTimeout`), ETag/Cache-Control middleware, and invalidated read-through TTL cache.
   - Explicit CORS + CSP security policy verification.
3. **Centralized District Data Integration Pipeline (CTDMS Core):**
   - Declarative manifest-driven importer unifying schema validation (`validateDarjeelingDataset` / `validateBatch01Datasets` contract), cross-district duplicate/alias enforcement, dry-run diff output, pre-change snapshot backups, transactional MySQL writes, and rollback scripts.
   - Backward-compatible support for `map_search_only`, `entryFeeStatus`, `openingHoursStatus`, road-vs-trek distance separation, and licensing metadata.
4. **CIMS & Background Job Readiness (No CIMS Redesign in CTDMS Core):**
   - Keep `entity_images.entity_type` (`state`, `district`, `tourist_place`) compatible while ensuring CTDMS cleanly stages `tourist_places` CIMS metadata (`sourcePageUrl`, `license`, `photographer`) without reintroducing stale static JSON duplication (`services/images/*.json`).
   - Isolate heavy external verification (OSRM, Nominatim, Wikimedia HTTP probes) strictly to offline/async worker runs with rate-limiting — NEVER synchronous on public API routes.

## 3. Explicit Project Owner Decision Points Before Phase 2 Execution
1. **Legacy Seed Reconciliation (`id=3` & `id=35`):** Approve splitting/updating Alipurduar ID 3 (`caterpillar` image defect) and Jalpaiguri/Kalimpong ID 35 (`samsing-suntalekhola`) during Batch 01 integration?
2. **Listing Pagination UX Contract:** Should `/district/:slug/places` API pagination default to full-district compatible mode (`limit=all` or high default) with opt-in page parameters so existing 5/4/3/2/2 UI grids stay 100% intact without breaking search/filtering?
3. **Database Privilege Separation:** Approve separate runtime DB credentials (`SELECT` + limited log `INSERT`) vs CTDMS admin/migration DB credentials?
4. **CSP Header Enforcement:** Approve enabling explicit Helmet CSP headers tested across Chrome DevTools/Playwright after inventorying Wikimedia, Google Fonts, and legacy hotel image origins?
