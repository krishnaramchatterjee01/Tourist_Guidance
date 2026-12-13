# CTDMS Phase 5 — Targeted Preflight Report

**Generated:** 2026-12-13  
**Git Branch:** `mcp-and-ctdims-integration`  
**Git HEAD:** `bc2fe65` (clean working tree prior to Phase 5 edits)  
**Database Engine:** MySQL `8.0.46` (InnoDB)  

## 1. Phase 3 & Phase 4 Foundation Verification (Live `explore_india`, Read-Only)

- `schema_migrations`: **9** applied (`001_` through `009_`)
- Phase 3 predicate-aligned & district indexes present:
  - `idx_ei_place_lookup`
  - `idx_ei_district_lookup`
  - `idx_ei_state_lookup`
  - `idx_places_district_list`
- Redundant `idx_states_slug` removed (`0` occurrences)
- Five administrative foreign keys enforce `ON DELETE RESTRICT`
- Live baseline counts:
  - `states`: `36`
  - `districts`: `784`
  - `tourist_places`: `297` (`purulia`: `56`, `darjeeling`: `78`)
  - `accommodations`: `53` (`12` populated `image_url`)
  - `tourist_place_accommodations`: `269`
  - `images`: `2656`
  - `entity_images`: `3151` (`1847` active)
  - `image_jobs`: `20`

## 2. CSP Origins & Purulia Directions Safety Audit

- Verified HTTPS image domains in `images.display_url` and `accommodations.image_url`:
  `ajodhyaflametree.com`, `live.staticflickr.com`, `pd.w.org`, `thumb.wikimedia.org`, `upload.wikimedia.org`, `wbcadc.com`, `www.kushalpalli.in` (+ static fallback `images.unsplash.com` in `District.js`, Google Fonts `fonts.googleapis.com` & `fonts.gstatic.com` in `frontend/index.html`).
- Frontend inspection: `frontend/src/pages/DistrictPlaces.jsx` uses inline style props (`dpl-empty-state`), requiring `'unsafe-inline'` in `style-src` while keeping `script-src` strictly `'self'` without `'unsafe-eval'`.
- Purulia `map_search_only` check (live read-only): `29` rows total — `6` spring rows (`215`–`220`) already have `directions_enabled = 0`, while **`23` legacy rows** (`177, 180, 181, 187, 189, 191–194, 196–202, 207, 209, 213, 214, 221, 222, 224`) have `directions_enabled = 1`. Zero rows DB-wide have `verified_pin`/`verified_entrance` with NULL coordinates.

## 3. Codebase Hotspots Identified

1. `backend/src/utils/serializer.js` + `District.js` / `Place.js`: listing routes select and serialize `SELECT p.*` (`aboutText`, `historyText`, `visitorInfo`, `transportInfo`, `accessibilityDetails`).
2. `backend/src/models/District.js` & `Place.js`: repeated `SHOW COLUMNS` / `SHOW TABLES` metadata queries per request.
3. `backend/src/controllers/districtController.js`: invokes full `StateModel.getBySlug()` multiple times per request and executes duplicate uncached query on `search` requests.
4. `backend/src/config/db.js` & `middleware/errorHandler.js`: unbounded `queueLimit: 0`, missing explicit `connectTimeout`/`MAX_EXECUTION_TIME`, and `errorHandler.js` omits HTTP `503` + `Retry-After` handling for pool exhaustion/timeouts.
5. `backend/src/app.js`: Helmet runs with `contentSecurityPolicy: false`.
