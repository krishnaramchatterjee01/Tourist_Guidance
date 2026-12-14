# Emergency Cache Bypass & External Cache Safety Runbook

## 1. When to Activate
Activate emergency bypass (`ENABLE_READ_CACHE=false`) whenever stale catalog/image data, proxy caching mismatch, missed invalidation propagation, or unexpected read-cache memory growth is suspected.

## 2. Architecture & Cache Layer Matrix
| Layer | `ENABLE_READ_CACHE=true` | `ENABLE_READ_CACHE=false` (Bypass) | Maximum Residual Window After Switch |
|---|---|---|---|
| In-Process `BoundedReadCache` | Active LRU + stampede coalescing | Bypassed + cleared (`killSwitchEpoch` guard) | `0 s` after worker reload / `setEnabled(false)` |
| Origin HTTP Validators | Weak `ETag` + `304` supported | Omitted (`ETag`/`Last-Modified` stripped; `304` disabled) | `0 s` at origin once reloaded |
| Origin `Cache-Control` | `public, max-age=60, stale-while-revalidate=300` (lists) / `max-age=30, stale-while-revalidate=120` (details) | `no-store` (`Vary` preserves `Origin, Accept-Encoding`) | Stops **new** storage immediately |
| Reverse Proxy / External CDN | Stores `public` `max-age` responses | Does not cache `no-store` | Up to `150 s` (`30+120`) or `360 s` (`60+300`) until CDN purge or expiry |
| End-User Browser Cache | Local browser cache (`max-age` / `ETag`) | Does not store new `no-store` responses | Up to `150 s`–`360 s` until natural expiry or hard refresh |

## 3. Multi-Instance Activation Procedure (Separated Topology)
1. **Update Configuration:** Set `ENABLE_READ_CACHE=false` across all `public_api` instances (and `cims_worker` if applicable) in deployment runtime configuration (never committing `.env`).
2. **Rolling Reload / Restart:** Reload or restart every `public_api` worker so `server.js` re-runs `validateRuntimeConfiguration()` and locks `readCache.setEnabled(false)` uniformly across all instances. (Leaving a mixed cluster with some `true` and some `false` instances will produce inconsistent headers until all instances reload.)
3. **Origin Verification:** Verify directly on each instance and through the gateway:
   - `HTTP/1.1 200 OK`
   - `Cache-Control: no-store`
   - `X-Cache: BYPASS`
   - `Vary` retains `Origin` and `Accept-Encoding`
   - Zero `ETag` or `Last-Modified` headers
   - Re-requesting with `If-None-Match: *` or stale `ETag` returns `200` (never `304`).
4. **CDN Purge (When External CDN Is Deployed):** Execute the CDN provider's targeted purge (`purge-by-url` or `purge-by-prefix` for `/api/states*`, `/api/places*`, `/api/destinations`, `/api/top-places`, `/api/featured`) **after** all origin instances have reloaded with `ENABLE_READ_CACHE=false`.

## 4. Explicit Limitations
- Origin `Cache-Control: no-store` prevents **new** storage and disables conditional `304` revalidation, but **cannot retroactively delete** previously cached responses already stored inside end-user browsers or external CDNs before the switch occurred.
- Changing `ENABLE_READ_CACHE` in runtime `.env` requires worker process reload/restart; direct unsanctioned mutations to `process.env.ENABLE_READ_CACHE` inside an already-running `server.js` / `cimsWorker.js` process are ignored once startup configuration locks `readCache`.

## 5. Recovery & Rollback
1. Confirm database and CIMS consistency across instances.
2. Restore `ENABLE_READ_CACHE=true` across all `public_api` workers and perform a coordinated reload.
3. Verify `X-Cache: MISS` -> `X-Cache: HIT`, weak `ETag`, `304` conditional behavior, and cross-process outbox invalidation resume cleanly.
