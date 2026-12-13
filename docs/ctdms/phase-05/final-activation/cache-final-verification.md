# Phase 5 Final Verification — Stage 5 Centralized Cache & ETag Report

**Modules Inspected:** `backend/src/cache/readCache.js`, `backend/src/middleware/cacheHeaders.js`, controllers (`state`, `district`, `place`, `collection`), `backend/src/routes/api.js`

## 1. Configuration & Functional Verification

- Confirmed limits: `maxEntries = 500`, `maxBytes = 26,214,400` (`25 MiB` serialized UTF-8 JSON cap), `maxEntryBytes = 2,097,152` (`2 MiB`), `ENABLE_READ_CACHE` runtime kill switch (`BYPASS` confirmed cleanly).
- Confirmed error and private exclusion: `404 Not Found` and `400 Bad Request` leave `readCache.size === 0` and return `Cache-Control: no-store`; `/api/admin/*`, `/api/health`, and `/api/ready` strictly send `Cache-Control: no-store`.
- Confirmed key/ETag isolation across `?fields=full` vs summary and `?page=1` vs `?page=2` (`ETag` values distinct).

## 2. Serialized Payload Budget vs Actual V8 Heap Overhead

Under `650` concurrent loads into a `500`-entry / `25 MiB` `BoundedReadCache`:
- Eviction behaved deterministically (`actualEntries = 500`, `evictions = 150`).
- Reported serialized payload counter: **`5,214,500` bytes (`4.97 MiB`)** (`<= 25 MiB`).
- Actual Node.js V8 `heapUsed` delta: **`9,560,952` bytes (`9.12 MiB`)**, or **`~1.83x`** the serialized byte counter because each cached entry retains both the parsed JS object tree (`value`) and pre-serialized `jsonStr` plus `Set`/`Map` wrappers.
- **Sizing Guidance:** At a full `25 MiB` serialized payload budget, reserve `~50–60 MiB` V8 heap headroom for the in-process read cache.

## 3. Observations & Browser/Intermediary Revalidation Behavior

- **Search Case Key Note:** `CACHE_KEYS.districtPlaces` normalizes `stateSlug` and `districtSlug` lowercase, but leaves `search` in trimmed input case (`?search=Tiger` vs `?search=tiger` both incurred separate `MISS` keys despite SQL `LOWER()` equivalence). Non-blocking minor efficiency opportunity (`rawSearch.toLowerCase()`).
- **Browser & Proxy Revalidation Behavior:** Public endpoints send `Cache-Control: public, max-age=30, stale-while-revalidate=120` (district/place) or `max-age=60, stale-while-revalidate=300` (states/collections) plus `ETag` and `Vary: Accept-Encoding`. After server-side invalidation, revalidating requests (`If-None-Match` with prior ETag) immediately receive `HTTP 200` with updated content and a new ETag. However, browser or CDN intermediaries holding cached responses within their `30s`/`60s` `max-age` window will serve locally cached content until `max-age` expires unless hard-refreshed (`DEC-02`/`REC-05` design tradeoff).
