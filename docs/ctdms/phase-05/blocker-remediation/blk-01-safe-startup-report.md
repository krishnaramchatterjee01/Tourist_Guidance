# Stage R5 — `BLK-01` Safe Startup Configuration Report

**Audited & Remediated Modules:** `backend/src/config/runtimeConfig.js`, `backend/src/cache/readCache.js`, `backend/src/middleware/securityHeaders.js`, `backend/src/services/images/imageScheduler.js`, `backend/src/services/images/imageService.js`, `backend/src/app.js`, `backend/src/server.js`, `backend/src/cimsWorker.js`, `backend/.env.example`.

---

## 1. Root Cause Fixed

Previously:
- `BoundedReadCache.isEnabled()` defaulted to `true` whenever `ENABLE_READ_CACHE` was unset and `NODE_ENV !== 'test'`.
- `resolveCspMode()` defaulted to `'enforce'` whenever `CSP_MODE` was unset.
- `ImageScheduler.start()` executed `verifier.verifyBatch(5)` 10 seconds post-startup whenever `DISABLE_CIMS_SCHEDULER !== 'true'` and `NODE_ENV !== 'test'`.
- `ImageService.reportFailure()` spawned background verification/recovery timers whenever `DISABLE_CIMS_BACKGROUND_RECOVERY !== 'true'` and `NODE_ENV !== 'test'`.
- Bare `node src/server.js` startup with minimal `backend/.env` immediately enabled caching, CSP enforce, and background image verification writes without explicit operator opt-in.

---

## 2. Implemented Fail-Closed Defaults & Validation

1. **Application-Code Conservative Defaults (`runtimeConfig.js`):**
   - `APP_ROLE`: defaults strictly to **`'public_api'`** during server boot (`server.js`).
   - `ENABLE_READ_CACHE`: defaults strictly to **`false`** (`readCache.js:isEnabled()` returns `true` ONLY when `ENABLE_READ_CACHE === 'true'`). When disabled, public routes set `X-Cache: BYPASS` / fresh DB execution without stale in-memory cache retention.
   - `CSP_MODE`: defaults strictly to **`'report-only'`** (`resolveSafeCspMode()`).
   - `DISABLE_CIMS_SCHEDULER`: defaults strictly to **`true`**; scheduler activates ONLY when explicitly `'false'` AND `APP_ROLE` is `'cims_worker'` or `'combined'` (`!== 'test'`).
   - `DISABLE_CIMS_BACKGROUND_RECOVERY`: defaults strictly to **`true`**; activates ONLY when explicitly `'false'` AND `APP_ROLE` permits CIMS background work.
2. **Strict Fail-Closed Config Validation (`validateRuntimeConfiguration`):**
   - Rejects invalid `CSP_MODE`, non-boolean `ENABLE_READ_CACHE` / `DISABLE_CIMS_*`, unsupported `APP_ROLE`, malformed/wildcard/credentialed `FRONTEND_URL` or `CIMS_FRONTEND_URL` (`CONFIG_VALIDATION_ERROR`).
   - Rejects `APP_ROLE=cims_worker` when `CIMS_DB_USER`, `CIMS_DB_PASSWORD`, `CIMS_DB_NAME`, or `CIMS_ADMIN_KEY` are missing (`CIMS_CONFIG_ERROR`), never falling back to public DB credentials.
3. **Environment Protection:** Live `backend/.env` left completely untouched; `backend/.env.example` updated with documented safe defaults and separate CIMS worker variables.

---

## 3. Empirical Test Evidence (`ctdmsPhase5Blockers.test.js`)

- Unset env under `NODE_ENV='production'` resolved `{ role: 'public_api', readCacheEnabled: false, cspMode: 'report-only', schedulerDisabled: true, recoveryDisabled: true, frontendUrl: 'http://localhost:3000', cimsFrontendUrl: null }`.
- `new BoundedReadCache().isEnabled() === false`; `.set(...)` returns `null`.
- `new ImageScheduler().start() === false` (`[CIMS Scheduler] Disabled by safe startup configuration`).
- Invalid `CSP_MODE`, `ENABLE_READ_CACHE`, `FRONTEND_URL`, `APP_ROLE`, and missing `cims_worker` credentials all threw `CONFIG_VALIDATION_ERROR` / `CIMS_CONFIG_ERROR` cleanly.

**Verdict:** **`VERIFIED / RESOLVED`**
