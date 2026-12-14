# Stage 3 — Implementation Change Report

## Objective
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
