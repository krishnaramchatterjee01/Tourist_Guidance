# CTDMS Phase 5 — Stage 3 Targeted Correction Report

**Verdict:** `STAGE_03_TARGETED_CORRECTIONS_PASS_AWAITING_OWNER_APPROVAL`
**Date:** `2026-12-14`
**Repository / Branch:** `C:\Desktop\coding\Tourist_guide 2.0` (`mcp-and-ctdims-integration`, base checkpoint `4a45de7`)

---

## 1. Root Causes & Targeted Corrections

### Correction 1 — CORS `Vary` Header Overwriting
- **Root Cause:** `backend/src/middleware/cacheHeaders.js` called `res.setHeader('Vary', 'Accept-Encoding')` directly inside `defaultApiNoStoreHeaders()`, `applyBypassCacheHeaders()`, and `sendCachedJson()`, overwriting `Vary: Origin` emitted by `cors()`.
- **Fix:** Added `appendVaryHeader(res, field)` in `backend/src/middleware/cacheHeaders.js` delegating to Express `res.vary(field)` (with a case-insensitive, wildcard-preserving `getHeader`/`setHeader` fallback for plain mock objects) and replaced all direct `Vary` overwrites across cache-enabled, cache-disabled, search, and non-cacheable routes on both Public API (`app.js`) and CIMS Worker (`cimsWorker.js`).
- **Before / After Evidence:**
  - Before: `Vary` returned only `Accept-Encoding` (`Origin` dropped); `ctdmsPhase5IsolatedDb.test.js:254` and `httpCacheKillSwitch.test.js:299` asserted `Vary === 'Accept-Encoding'`.
  - After: `Group 8` in `httpCacheKillSwitch.test.js` verifies allowed `Origin` (`http://localhost:3000`), missing `Origin`, rejected `Origin` (`403` `no-store`), `OPTIONS` preflight (`204`, `Access-Control-Allow-Credentials: true`), `Vary: *` wildcard preservation, zero duplicate tokens, and both Public API and CIMS Worker responses preserve `Origin` and `Accept-Encoding`. Both test assertions updated to token checks.

### Correction 2 — Cache Kill Switch Race Condition
- **Root Cause:** `sendCachedJson()` in `backend/src/middleware/cacheHeaders.js` and `search()` in `backend/src/controllers/searchController.js` evaluated `readCache.isEnabled()` before awaiting async loaders, and `BoundedReadCache` in `backend/src/cache/readCache.js` did not track kill-switch disable transitions (`#killSwitchEpoch` / `killedByDisable`) for `ON -> OFF -> ON` or coalesced flights.
- **Fix:**
  - `backend/src/cache/readCache.js`: Added `killSwitchEpoch`, `#recordEnabledState()` transition tracking on `isEnabled()` / `setEnabled()`, `killedByDisable` flag marking active in-flight loads when disabled, `getKillSwitchEpoch()`, and `{ bypassed }` propagation across both primary and coalesced `getOrLoad()` callers; ensured disabled/transition-crossing flights never populate `this.entries`.
  - `backend/src/middleware/cacheHeaders.js`: `sendCachedJson()` captures `enabledAtStart`/`killEpochAtStart` before `getOrLoad()`, then revalidates `enabledAtEnd` and `killEpochAtEnd` immediately before sending `404` or `200`, forcing `applyBypassCacheHeaders` (`Cache-Control: no-store`, `X-Cache: BYPASS`, no `ETag`/`Last-Modified`, no `304`) if any disable transition occurred.
  - `backend/src/controllers/searchController.js`: Revalidates kill-switch state after `await SearchModel.search(...)` before emitting response headers; search responses always carry `Cache-Control: no-store`.
- **Before / After Evidence:**
  - Before: Requests suspended during `ON -> OFF` could emit `public, max-age=...` and `ETag` or return `304` after disable.
  - After: `Group 9` deterministic promise-barrier tests (`ON -> OFF` for 200 and 404, 4 coalesced callers across `ON -> OFF`, `ON -> OFF -> ON`, `OFF -> ON`, and `/api/search` across `ON -> OFF -> ON`, with old `ETag` and `*`) all pass (`200`/`404`, `Cache-Control: no-store`, `X-Cache: BYPASS`, no `ETag`/`Last-Modified`, zero `304`, `readCache.getStats().size === 0`).
- **Operational Scope Note:** This guards in-process transitions within Node workers (`public_api` / `cims_worker`) and does not automatically purge responses already cached by external CDNs or browsers prior to flipping `ENABLE_READ_CACHE=false` (documented in `docs/ctdms/phase-05/phase-05-rollback-and-configuration-guide.md`).

### Correction 3 — Hardcoded Database Credentials Removal & Scoped Secret Scan
- **Root Cause:** `backend/tests/integration/httpCacheKillSwitch.test.js:14` contained a hardcoded password fallback on `ISO_PASS`.
- **Fix:** Removed the fallback literal cleanly and enforced fail-closed validation on `PHASE5_TEST_DB_PASSWORD` before importing `db.js` / `app.js` or initializing MySQL connections (`PHASE5_ISOLATED_TEST_CONFIG_ERROR`). Documented `# PHASE5_TEST_DB_PASSWORD=<isolated_phase5_test_db_password>` in `backend/.env.example` and `phase-05-rollback-and-configuration-guide.md` using a placeholder only.
- **Fail-Closed Verification:** Running `node tests/integration/httpCacheKillSwitch.test.js` without `PHASE5_TEST_DB_PASSWORD` exited with code `1` (`PHASE5_ISOLATED_TEST_CONFIG_ERROR`), and `Group 10` explicitly tests both missing and whitespace values cleanly.
- **Scoped Secret Scan (29 Stage 3 Changed & Untracked Files, Values Redacted):**
  - `httpCacheKillSwitch.test.js` and all Stage 3 source/documentation files: **`0` findings**.
  - Pre-existing Phase 5 / Stage 1 / Stage 2 test files outside Stage 3 runtime scope still retain `PHASE5_TEST_DB_PASSWORD || <redacted>` fallbacks (`ctdmsPhase5IsolatedDb.test.js:11`, `ctdmsPhase5Blockers.test.js:12`, `cimsOutboxAtomicity.test.js:12`, `separatedAdminRouting.test.js:13`), reported here without rotation per owner boundary.

---

## 2. Final Regression, Build & Integrity Results (Post Final Code Edits)

- **Targeted Stage 3 Suites (`httpCacheKillSwitch.test.js`, `ctdmsPhase5Unit.test.js`, `ctdmsPhase5IsolatedDb.test.js`):** **`62 / 62 PASS`** across `3` suites (`0` failed, `0` skipped, `53,665.15 ms`).
- **Full Backend Regression Suite (`npm --prefix backend test` on isolated `explore_india_phase5_test`):** **`313 / 313 PASS`** across **`55` suites** (`0` failed, `0` cancelled, `0` skipped, `159,255.79 ms`).
- **Frontend Unit Tests (`node --test frontend/tests/*.test.mjs`):** **`36 / 36 PASS`** across **`5` suites** (`0` failed, `0` skipped, `1,289.43 ms`).
- **Frontend Production Build (`npm --prefix frontend run build`):** **`PASS`** (`vite v6.4.6`, `68` modules transformed, `3.31 s`).
- **Live Database Integrity (`explore_india` via `mysql-readonly` MCP, exact Stage 2 query):** **`EXACT_MATCH`** (`states_fp=614005512`, `districts_fp=532641950`, `places_fp=2875715394`, `acc_fp=187783795`, `tpa_fp=1265831998`, `images_fp=2592114722`, `ei_fp=59970218`, `purulia_directions_mismatches=23`, counts `36 / 784 / 297 / 56 Purulia / 78 Darjeeling / 53 / 269 / 2656 / 3151 / 1847 / 20 / 9`).
- **Isolated DB & Runtime Cleanup:** `states=36`, `districts=784`, `places=297`, `images=2656`, `active_ei=1847`, `residual_outbox=0`, `residual_districts=0`, `openPorts=[]`, zero running background tasks.

---

## 3. Git Diff Summary & Files Touched
- **Modified (10 tracked files, `210 insertions(+), 33 deletions(-)`):**
  - `backend/.env.example`
  - `backend/src/app.js`
  - `backend/src/cache/readCache.js`
  - `backend/src/cimsWorker.js`
  - `backend/src/controllers/searchController.js`
  - `backend/src/middleware/cacheHeaders.js`
  - `backend/src/middleware/errorHandler.js`
  - `backend/tests/helpers/tlsTestCert.js`
  - `backend/tests/integration/ctdmsPhase5IsolatedDb.test.js`
  - `docs/ctdms/phase-05/phase-05-rollback-and-configuration-guide.md`
- **Untracked / Added:**
  - `backend/tests/integration/httpCacheKillSwitch.test.js`
  - `docs/ctdms/phase-05/pre-activation-verification/stage-03/`

**Remaining Risks / Prerequisites:** Live database, `.env`, Stage 4–6, Batch 01, and Git commits remain untouched pending explicit owner approval.
