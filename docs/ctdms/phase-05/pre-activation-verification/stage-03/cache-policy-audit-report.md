# Stage 3A — Cache Policy Audit Report

## 1. Audited Components
- `backend/src/config/runtimeConfig.js` (`resolveReadCacheEnabled`)
- `backend/src/cache/readCache.js` (`BoundedReadCache`, `isEnabled()`, `getOrLoad()`, `setEnabled()`)
- `backend/src/middleware/cacheHeaders.js` (`sendCachedJson()`, `matchesIfNoneMatch()`, `setNoStoreHeaders()`)
- `backend/src/middleware/errorHandler.js` (`errorHandler`, `notFoundHandler`)
- `backend/src/app.js` & `backend/src/cimsWorker.js` (Express default `etag` handling)
- Public controllers (`stateController.js`, `districtController.js`, `placeController.js`, `collectionController.js`, `searchController.js`, `imageController.js`)

## 2. Root Causes Identified
1. **`sendCachedJson` unconditionally emitted HTTP cache headers when `readCache.isEnabled() === false`:**
   - `res.setHeader('Cache-Control', cacheControl)` still advertised `public, max-age=30|60, stale-while-revalidate=120|300` even when `X-Cache: BYPASS` was set.
   - `if (entry.etag) res.setHeader('ETag', entry.etag)` emitted weak ETags derived from `readCache.getOrLoad` (`computeWeakEtag(value)`).
   - `matchesIfNoneMatch(req.headers['if-none-match'], entry.etag)` still returned HTTP `304 Not Modified`, allowing clients/proxies with stale cached ETags to revalidate against stale data even during emergency cache bypass.
2. **Express 4 default weak ETag middleware (`app.get('etag') === 'weak'`):**
   - Even if `cacheHeaders.js` omitted `ETag`, calling `res.send()` or `res.json()` causes Express to generate a weak `ETag` and evaluate `req.fresh` -> HTTP `304` on `If-None-Match` / `If-Modified-Since` requests.
   - This also affected `/api/search` (missing `no-store`/`BYPASS`) and emitted unnecessary ETags on `no-store` endpoints such as `/api/health`.

## 3. Target Unified Policy (Single Switch: `ENABLE_READ_CACHE`)
- When `ENABLE_READ_CACHE=false` (or `readCache.isEnabled() === false`):
  - Internal `BoundedReadCache` is bypassed (no reads, no writes, no in-flight coalescing).
  - Eligible public catalog responses and search responses emit `Cache-Control: no-store`, `Vary: Accept-Encoding`, `X-Cache: BYPASS`, and **never** emit `ETag` or `Last-Modified`.
  - Conditional headers (`If-None-Match`, `If-Modified-Since`, `*`) never produce `304 Not Modified` (always fresh `200` on `GET`/`HEAD`, preserving `400`/`404`/`503` JSON errors with `Cache-Control: no-store`).
- When `ENABLE_READ_CACHE=true`:
  - All existing `max-age=60, stale-while-revalidate=300` (lists/collections) and `max-age=30, stale-while-revalidate=120` (district/place details) headers, explicit `ETag`, conditional `304` revalidation, coalescing, and CTDMS/CIMS invalidation remain intact.
  - Sensitive/admin/health/ready/error endpoints continue enforcing `Cache-Control: no-store` without ETags.
