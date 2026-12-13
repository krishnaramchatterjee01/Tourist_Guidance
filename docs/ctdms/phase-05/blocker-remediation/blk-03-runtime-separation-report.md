# BLK-03 Remediation Report — Least-Privilege Runtime Separation

**Status:** RESOLVED (Verified in Isolated Environment `explore_india_phase5_test`)  
**Release Blocker:** `BLK-03` — Public API runtime, CIMS admin/worker verification, CTDMS ingestion, and background recovery shared a single DB pool and process surface.

## 1. Architectural Separation Implemented

1. **Dual-Pool Configuration (`backend/src/config/db.js`)**
   - `getPublicPool()` (`getPool` alias): binds public API queries and failure-report job enqueue (`image_jobs` insert) using runtime `DB_*` credentials.
   - `getCimsPool()` / `getCimsServicePool()` / `testCimsConnection()`: binds privileged CIMS queries (`images`, `entity_images`, `image_jobs`, `image_quality_assessments`, `image_replacement_history`, `image_verification_logs`, `image_provider_usage`, `cache_invalidation_outbox`).
   - Hard enforcement in `getCimsPool()`:
     - Throws `CIMS_POOL_FORBIDDEN_IN_PUBLIC_API` when `APP_ROLE === 'public_api'`.
     - When `APP_ROLE === 'cims_worker'`, rejects missing explicit `CIMS_DB_*` credentials with `CIMS_CONFIG_ERROR` (never silently falls back to public `DB_*`).

2. **Separated Process Entrypoints & Route Guards**
   - `backend/src/server.js`: defaults `APP_ROLE='public_api'` during boot, validates runtime configuration, and polls both filesystem handoffs and `cache_invalidation_outbox` via `getPublicPool()`.
   - `backend/src/routes/api.js`: returns HTTP `503` with code `CIMS_SEPARATED_PROCESS_REQUIRED` on `/api/admin/*` when running as `public_api`.
   - `backend/src/cimsWorker.js`: standalone `APP_ROLE='cims_worker'` Express server listening on `CIMS_PORT` (default `5001`), mounting `/api/health`, `/api/ready`, and `/api/admin/*` routes exclusively (public endpoints such as `/api/home` return `404`), and requiring `CIMS_ADMIN_KEY` (`403` when unauthenticated).

3. **Explicit Pool Injection Across CIMS Services**
   - Updated `imageScheduler.js`, `imageVerifier.js`, `imageRecovery.js`, `imageCollector.js`, `imageService.js`, `imageProviderManager.js`, `imageDeduplicator.js`, and `imageController.js` to accept/use explicit `poolGetter` / `getCimsServicePool()` instead of importing the public runtime pool implicitly.

4. **Cross-Process Outbox Propagation (`cims_worker` -> `public_api`)**
   - Mutations executed inside `cimsWorker` enqueue `cims_mutation` events in `cache_invalidation_outbox`; separate `public_api` servers poll `cache_invalidation_outbox` with `SELECT`-only access (`consumePendingOutbox`), cleanly evicting affected district/place cache keys across processes.

## 2. Verification Evidence

- **`Stage R4 (BLK-03)` Integration Test (`ctdmsPhase5Blockers.test.js`):** Spawned live separate `public_api` and `cims_worker` processes backed by real restricted MySQL accounts (`p5_r4_api`, `p5_r4_cims`, `p5_r4_imp`, `p5_r4_rb`) on `explore_india_phase5_test`. Verified `503 CIMS_SEPARATED_PROCESS_REQUIRED` on `public_api`, `200 / 403 / 404` boundary enforcement on `cimsWorker`, disallowed SQL operations rejected with MySQL permission errors (`ER_TABLEACCESS_DENIED_ERROR`), and live cross-process cache invalidation upon CIMS admin action.
- **Standalone QA Probe (`CIMS_PORT=15057`, `APP_ROLE=cims_worker`):** Verified `/api/ready` (`200`, `role: "cims_worker"`, `database: "CONNECTED"`), `/api/home` (`404`), `/api/admin/images` unauthenticated (`403`), and `/api/admin/images?limit=3` authenticated (`200`, `count: 3`).
