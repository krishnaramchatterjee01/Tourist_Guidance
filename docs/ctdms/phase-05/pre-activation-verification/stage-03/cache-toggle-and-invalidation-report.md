# Stage 3 — Cache Toggle & Invalidation Report

Verified in `backend/tests/integration/httpCacheKillSwitch.test.js` (`Group 4`):

1. **Enabled Mode (`ENABLE_READ_CACHE=true`):**
   - `/api/states`: `MISS` -> `HIT` (0 SQL queries), `Cache-Control: public, max-age=60, stale-while-revalidate=300`, weak `ETag` present, `If-None-Match` returns `304`.
   - `/api/states/west-bengal/districts/purulia/places`: `Cache-Control: public, max-age=30, stale-while-revalidate=120`, weak `ETag` present.
2. **Runtime Disable (`true` -> `false`):**
   - `readCache.setEnabled(false)` immediately purged `readCache.getStats().size` to `0`.
   - Subsequent request even with warm `If-None-Match` returned HTTP `200`, `X-Cache: BYPASS`, `Cache-Control: no-store`, omitted `ETag`, and queried MySQL directly.
   - `10` concurrent requests under `ENABLE_READ_CACHE=false` executed `>= 10` uncoalesced SQL query sequences (`X-Cache: BYPASS`, zero request coalescing).
3. **Runtime Re-Enable (`false` -> `true`):**
   - `readCache.setEnabled(true)` cleanly restored `MISS` -> `HIT` -> `304` behavior and public TTL headers.
4. **Operational Note:** Updating `ENABLE_READ_CACHE` in `.env` requires a controlled worker reload/restart (`public_api` and `cims_worker`), whereas in-process `readCache.setEnabled()` takes effect immediately.
