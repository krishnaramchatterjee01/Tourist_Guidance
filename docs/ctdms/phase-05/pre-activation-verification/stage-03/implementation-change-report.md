# Stage 3 — Implementation Change Report

> **Update Notice:** Section 1 below preserves the initial Stage 3B implementation record (`7/7` initial tests). Subsequent targeted corrections (`appendVaryHeader()`, `readCache.js` `killSwitchEpoch` + startup lock in `server.js`/`cimsWorker.js`, legacy credential fallback removal across Phase 4/5/CIMS suites via `isolatedTestEnv.js` and `dbSafety.js`, and ephemeral `createEphemeralTestAdminKey()` test fixtures) are summarized in Section 2 and detailed in [stage-03-targeted-correction-report.md](file:///C:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/pre-activation-verification/stage-03/stage-03-targeted-correction-report.md) and the Stage 3 Final Remediation report.

## 1. Initial Stage 3B Implementation Record (Historical Snapshot)
### Objective
Unify internal read caching and HTTP origin caching under `ENABLE_READ_CACHE` so setting `ENABLE_READ_CACHE=false` acts as a true emergency cache bypass without introducing a competing cache toggle.

## Modified Files
1. `backend/src/middleware/cacheHeaders.js`
   - Added `applyBypassCacheHeaders(res, { includeXCache, req })`: strips conditional `If-None-Match` and `If-Modified-Since` headers on the incoming request object before Express evaluation, forces `Cache-Control: no-store`, sets `Vary: Accept-Encoding`, removes `ETag` and `Last-Modified`, and emits `X-Cache: BYPASS` (`res.locals.cacheStatus = 'BYPASS'`) when enabled.
   - Updated `sendCachedJson()`: checks `readCache.isEnabled()` per request; when `false`, calls `applyBypassCacheHeaders` and returns `200` (or `404` for `__notFound`) directly without setting `ETag` or evaluating `matchesIfNoneMatch` (`304`). When `true`, preserves exact `max-age=60, stale-while-revalidate=300` / `max-age=30, stale-while-revalidate=120` headers, weak `ETag`, `X-Cache: HIT|COALESCED|MISS`, and conditional `304`.
   - Added `defaultApiNoStoreHeaders(req, res, next)` (default `/api` `no-store`, and clears `If-None-Match`/`If-Modified-Since` immediately when `!readCache.isEnabled()`) and hardened `setNoStoreHeaders` to delegate to `applyBypassCacheHeaders(res, { includeXCache: false, req })`.
2. `backend/src/controllers/searchController.js`
   - Applied `applyBypassCacheHeaders(res, { includeXCache: !readCache.isEnabled(), req })` so `/api/search` enforces `Cache-Control: no-store`, suppresses Express `ETag`/`304`, and emits `X-Cache: BYPASS` when `ENABLE_READ_CACHE=false`.
3. `backend/src/middleware/errorHandler.js`
   - Ensured all `4xx`/`5xx`/`503` and `404` error responses set `Cache-Control: no-store` and remove `ETag`/`Last-Modified`.
4. `backend/src/app.js` & `backend/src/cimsWorker.js`
   - Added `app.disable('etag')` / `workerApp.disable('etag')` so Express 4's implicit weak ETag / `req.fresh -> 304` mechanism cannot leak validators or stale `304`s across `/api/*` endpoints.
   - Mounted `defaultApiNoStoreHeaders` on `/api` before route handlers.
5. `backend/tests/integration/httpCacheKillSwitch.test.js`
   - Added comprehensive Stage 3 integration & gateway/proxy verification suite (`7/7` tests passing against `explore_india_phase5_test`).
6. `backend/.env.example` & `docs/ctdms/phase-05/phase-05-rollback-and-configuration-guide.md`
   - Documented unified HTTP + memory cache bypass semantics and external CDN/browser TTL expiration caveats (`backend/.env` left untouched).


## 2. Final Security & Kill-Switch Remediation Summary
- `backend/tests/helpers/isolatedTestEnv.js`: Centralized fail-closed credential & target-DB guards (`requireIsolatedTestPassword`, `assertIsolatedDbTarget`, `configureIsolatedPhase5Env`, `configureIsolatedCimsEnv`) and `createEphemeralTestAdminKey()` (`crypto.randomBytes(16)`).
- `backend/src/ctdms/dbSafety.js`: Removed the hardcoded legacy Phase 4 isolated DB password fallback and added fail-closed `resolveIsolatedPhase4Password()`.
- `backend/tests/helpers/isolatedDb.js` & `isolatedTestServer.js`: Removed hardcoded CIMS password fallback and static admin key fallback.
- Replaced hardcoded DB password fallbacks across all 12 legacy/Phase 5/Phase 4 test & helper files (`ctdmsPhase5IsolatedDb.test.js`, `ctdmsPhase5Blockers.test.js`, `cimsOutboxAtomicity.test.js`, `separatedAdminRouting.test.js`, `dbSafety.js`, `isolatedDb.js`, `isolatedTestServer.js`, `darjeelingIntegration.test.js`, `districtPlaces.test.js`, `puruliaImageReplacement.test.js`, `puruliaPilotStageA.test.js`, `wbPilotSync.test.js`) plus `httpCacheKillSwitch.test.js`.
- Replaced static synthetic `CIMS_ADMIN_KEY` test fixtures with per-run `createEphemeralTestAdminKey()` tokens across `images.test.js`, `wbPilotSync.test.js`, `phase01CoreInfrastructure.test.js`, `secAcceptanceChecklist.test.js`, `ctdmsPhase5IsolatedDb.test.js`, `ctdmsPhase5Blockers.test.js`, `cimsOutboxAtomicity.test.js`, `separatedAdminRouting.test.js`, `isolatedTestServer.js`, and `httpCacheKillSwitch.test.js`.
- `backend/src/server.js`, `backend/src/cimsWorker.js`, `backend/src/cache/readCache.js`: Locked `readCache` startup configuration via `readCache.setEnabled(cfg.readCacheEnabled)` so direct unsanctioned `process.env.ENABLE_READ_CACHE` mutations cannot silently alter a running worker, while centralized `readCache.setEnabled()` transitions preserve `killSwitchEpoch` anti-stale guards.
- `backend/src/middleware/cacheHeaders.js`: Added `appendVaryHeader()` preserving CORS `Vary: Origin` and `Accept-Encoding` without duplicates or wildcard loss.
- `backend/package.json` & gitignored `backend/.env.test.local`: Updated `"test"` script to `node --env-file-if-exists=.env.test.local --test --test-concurrency=1 tests/**/*.test.js` so test runs load rotated isolated credentials from `backend/.env.test.local` while preserving explicit `process.env` overrides and fail-closed behavior when invoked directly without env vars.
- `docs/ctdms/phase-05/phase-05-rollback-and-configuration-guide.md`, `emergency-cache-bypass-runbook.md`, and `isolated-credential-rotation-runbook.md`: Synchronized operational CDN/browser TTL caveats, multi-instance reload rules, and completed credential rotation verification records.
