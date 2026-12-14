# Emergency Cache Bypass Runbook (`ENABLE_READ_CACHE=false`)

## When to Activate
Activate emergency bypass if stale catalog/image responses are suspected due to missed cache invalidation, proxy caching mismatch, or anomalous read-cache memory growth.

## Activation Steps (Separated Runtime)
1. Set `ENABLE_READ_CACHE=false` in the `public_api` (and optionally `cims_worker`) runtime environment configuration.
2. Restart/reload the `public_api` process cleanly.
3. Verify origin response headers on a catalog route (e.g., `/api/states/west-bengal/districts/purulia/places`):
   - `HTTP/1.1 200 OK`
   - `Cache-Control: no-store`
   - `X-Cache: BYPASS`
   - No `ETag` or `Last-Modified` headers
   - Re-requesting with `If-None-Match: *` returns `200` (not `304`).

## External CDN / Browser Limitations
- Switching `ENABLE_READ_CACHE=false` immediately stops new origin/CDN/browser storage going forward.
- Previously stored browser or CDN entries emitted under earlier `public, max-age=60, stale-while-revalidate=300` or `max-age=30, stale-while-revalidate=120` policies will expire within `120s`–`360s` unless an explicit CDN cache purge is triggered.

## Recovery Steps
Once root cause and DB parity are confirmed:
1. Restore `ENABLE_READ_CACHE=true`.
2. Reload `public_api`.
3. Confirm `X-Cache: MISS` -> `X-Cache: HIT`, weak `ETag`, and `304 Not Modified` behavior resume normally.
