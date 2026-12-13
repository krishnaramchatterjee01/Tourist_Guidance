# CTDMS Phase 1A — Backend & API Audit

## 1. Architecture Summary
The Express backend separates routing (`routes/api.js`), controllers (`controllers/`), models (`models/`), serialization (`utils/serializer.js`), and CIMS services (`services/images/`). All SQL observed uses parameterized `?` placeholders.

## 2. Findings
- **FIND-API-01 (High — Unbounded Listing Payloads & Missing Pagination):**
  - **Affected component:** `districtController.getDistrictDetails`, `districtController.getDistrictPlaces`, `DistrictModel.getAttractionsFiltered`
  - **Evidence reference:** `backend/src/models/District.js` L73–160, `performance-baseline.json` (`GET /api/states/west-bengal/districts/darjeeling/places` = **`455,967` bytes**)
  - **Current observed behavior:** `SELECT p.*` returns all columns (including full narrative `about_text`, `history_text`, JSON blobs, and `verification_metadata_json`) for every spot in a district with no `LIMIT/OFFSET` pagination.
  - **Severity:** High
  - **Potential impact:** Large JSON serialization overhead, slow mobile network transfers, and memory spikes as districts grow to 100+ spots.
  - **Verification status:** Verified via code inspection & measured HTTP response size.
  - **Relevant limitations:** Tested on Darjeeling (78 places); smaller districts return proportionally less.

- **FIND-API-02 (Medium — Repeated `SHOW COLUMNS` Metadata Query Per Request):**
  - **Affected component:** `DistrictModel.hasEnrichmentColumns(pool)` (`District.js` L64–67)
  - **Evidence reference:** `backend/src/models/District.js` L64–76
  - **Current observed behavior:** Executes `SHOW COLUMNS FROM tourist_places LIKE 'publication_status'` on every `getAttractionsFiltered` invocation instead of caching once at startup.
  - **Severity:** Medium
  - **Potential impact:** Unnecessary extra database round-trip on every district landing and listing request.
  - **Verification status:** Verified via source code inspection.
  - **Relevant limitations:** Not measured individually in isolation from endpoint timing.

- **FIND-API-03 (Medium — Unindexed Wildcard `LIKE` Search Filter):**
  - **Affected component:** `DistrictModel.getAttractionsFiltered` (`District.js` L86–105)
  - **Evidence reference:** `backend/src/models/District.js` L86–105
  - **Current observed behavior:** Applies `LOWER(...) LIKE '%...%'`, `CAST(p.alternative_names AS CHAR)`, and `REPLACE(REPLACE(...))` across 9 columns when `search` is supplied, bypassing B-tree indexes.
  - **Severity:** Medium
  - **Potential impact:** Full district-row scan + CPU string transforms per search query as `tourist_places` scales nationwide.
  - **Verification status:** Verified via code inspection.
  - **Relevant limitations:** Search UI redesign is excluded in Phase 1A per Section 13.

- **FIND-API-04 (Medium — Zero HTTP or Application-Level Caching):**
  - **Affected component:** Express read-only endpoints (`app.js`, `routes/api.js`, `controllers/*.js`)
  - **Evidence reference:** `performance-baseline.json` (`cacheControl: null` on all 8 endpoints)
  - **Current observed behavior:** Every request to static-heavy endpoints (`/api/states`, `/api/featured`, `/api/destinations`) queries MySQL fresh without `Cache-Control`, `ETag`, or in-memory TTL caching.
  - **Severity:** Medium
  - **Potential impact:** Redundant DB load under concurrent traffic.
  - **Verification status:** Verified via live HTTP header inspection.
  - **Relevant limitations:** Local single-user test only.
