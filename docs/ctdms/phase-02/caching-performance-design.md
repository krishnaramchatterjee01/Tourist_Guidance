# CTDMS Phase 2 — Caching & Performance Architecture

## 1. Baseline Reference vs Design Targets (`REC-01`, `REC-02`, `REC-03`, `REC-05`)
- **Verified Phase 1A Baseline (`explore_india`, `297` places):**
  - `/api/states/west-bengal/districts/darjeeling/places`: `455,967 B`, `51.55 ms` cold / `63.45 ms` warm avg, `query_cost: 17,603.99` (`23,690` estimated rows), `Cache-Control: null`.
  - `/api/states`: `130,623 B`, `21.8 ms` / `18.09 ms`; `/api/states/west-bengal/districts`: `78,032 B`, `19.9 ms` / `16.84 ms`.
- **Phase 2 Architectural Targets (No Fabricated Guarantees — Measured Post-Implementation):**
  - Reduce `/places` listing response by **>= 60%** (target **< 180,000 B** for Darjeeling's `78` places) via `PlaceSummaryDTO` (`backend-api-design.md`).
  - Eliminate multiplicative CIMS join fan-out (`23,690` optimizer estimate) via predicate-aligned `entity_images` indexes.
  - Eliminate per-request `SHOW COLUMNS` and 3-way CIMS state joins on district routes (`REC-03`).

## 2. Two-Layer Lightweight Caching Design (Zero External Dependencies)
### Layer A — HTTP Cache & Conditional Validation
- Apply `Cache-Control` + weak `ETag` cleanly by route sensitivity:
  - Public catalog GETs (`/api/states`, `/api/states/:s/districts`, `/api/featured`, `/api/destinations`): `Cache-Control: public, max-age=60, stale-while-revalidate=300` + `ETag` (`304 Not Modified` support).
  - District `/places` & SpotDetail GETs: `Cache-Control: public, max-age=30, stale-while-revalidate=120` + `ETag`.
  - Admin (`/api/admin/*`) & Health (`/api/health`, `/api/ready`): `Cache-Control: no-store`.

### Layer B — Bounded In-Process TTL Cache + Stampede Guard (`cacheService.js`)
- Bounded `Map`-based LRU/TTL store (`maxEntries: 500`, `maxEntryBytes` cap, single-node in-process — no Redis added).
- **Deterministic Cache Keys:** `<endpoint>:<stateSlug>:<districtSlug>:cat=<c>:search=<s>:page=<p>:limit=<l>:fields=<f>`.
- **Stampede Protection (In-Flight Coalescing):** Maintain a `pendingRequests` `Map<cacheKey, Promise>` so concurrent cold requests for the same district share one MySQL query execution instead of hammering the 15-connection pool.
- **Explicit Mutation Invalidation:**
  - Any `POST /api/admin/images/*` mutation calls `cache.invalidateByPrefix('states:')`, `cache.invalidateDistrict(...)`, or `cache.clearCatalog()`.
  - Any CLI CTDMS importer run calls invalidation (or restarts/signals cache epoch if out-of-process, handled cleanly by `max-age` short TTL `30–60s` + admin reload hook).
- **Future Multi-Instance Strategy:** Document clearly that if the platform scales horizontally beyond 1 Node instance, TTL `<= 60s` bounds staleness, or `cacheService.js` swaps cleanly behind its adapter interface to a shared store (Redis) upon explicit future approval.
