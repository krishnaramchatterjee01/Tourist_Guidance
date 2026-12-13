# CTDMS Phase 5 — Centralized Read Cache Architecture Report (`REC-05`)

**Module:** `backend/src/cache/readCache.js` (`BoundedReadCache`, `CACHE_KEYS`, `readCache`)

## 1. Design Overview

- **Bounded Store (`Map` O(1) LRU + Byte Budget):**
  - Default limits (configurable via env): `maxEntries = 500` (`READ_CACHE_MAX_ENTRIES`), `maxBytes = 25 MiB` (`READ_CACHE_MAX_BYTES`), `maxEntryBytes = 2 MiB` (`READ_CACHE_MAX_ENTRY_BYTES`).
  - Entries exceeding `maxEntryBytes` are skipped cleanly (`oversizedSkips`) without evicting healthy catalog items.
  - Pre-serialized JSON string (`jsonStr`) and weak SHA-256 `ETag` (`W/"<24-hex>"`) are stored once at write time, eliminating redundant `JSON.stringify` CPU cost on subsequent hits.
- **TTL Governance:**
  - Catalog endpoints (`/api/states`, `/api/states/:s`, `/api/states/:s/districts`, `/api/featured`, `/api/destinations`, `/api/top-places`): `60,000 ms`
  - Volatile district/place listings, details, search, `/api/places`: `30,000 ms`
  - Health (`/api/health`, `/api/ready`) and Admin (`/api/admin/*`): bypassed (`Cache-Control: no-store`)
- **Stampede Coalescing & In-Flight Stale-Write Guard:**
  - `getOrLoad(key, loaderFn, options)` coalesces concurrent cold callers via `inFlight` promises (`coalesced` counter).
  - Tag/prefix/full invalidation marks matching active `inFlight` entries `stale = true` and deletes them from `inFlight`, preventing pre-invalidation database reads from poisoning the cache (`staleFlightPrevented`).
- **Kill Switch & Scaling Boundary:**
  - `ENABLE_READ_CACHE` runtime env toggle (default `true` outside `NODE_ENV=test`, overridable in tests) clears cache state immediately when disabled.
  - Documented single-node boundary: `readCache` operates in-process per Node.js instance; multi-instance horizontal scaling would either bound staleness within `ttlMs <= 60s` or adopt a shared external store under separate authorization.

## 2. Empirical Verification

- Warm hits across all cached endpoints execute **`0` SQL queries** (verified across 14 endpoints in `api-after-final.json`).
- Express handler warm duration drops from baseline DB query cost (`11–36 ms`) down to **`0.66–4.53 ms`** on warm `HIT` responses.
- Thundering herd scenario (`ctdmsPhase5IsolatedDb.test.js` Test 37): 15 concurrent HTTP requests to `/api/states/west-bengal/districts/purulia/places` execute a single coalesced DB load pass (`<= 5` total queries including schema capability probe).
