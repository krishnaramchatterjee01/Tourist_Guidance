# CTDMS Phase 5 — HTTP Cache-Control, ETag & 304 Verification Report (`REC-05`)

**Modules:** `backend/src/middleware/cacheHeaders.js`, `backend/src/routes/api.js`, `backend/src/controllers/*`

## 1. Header Policy Matrix

| Endpoint Group | `Cache-Control` Header | `ETag` Support | `Vary` | `If-None-Match` `304` Behavior |
|---|---|---|---|---|
| States & Collections (`/api/states`, `/api/states/:s`, `/api/states/:s/districts`, `/api/featured`, `/api/destinations`, `/api/top-places`) | `public, max-age=60, stale-while-revalidate=300` | Deterministic SHA-256 Weak ETag (`W/"<24-hex>"`) | `Accept-Encoding` | Returns `HTTP 304 Not Modified`, empty body, matching `ETag` |
| District & Place Listings/Details (`/districts/:d`, `/districts/:d/places`, `/places/:slug`, `/api/places`, `/api/places/:id`) | `public, max-age=30, stale-while-revalidate=120` | Deterministic SHA-256 Weak ETag (`W/"<24-hex>"`) | `Accept-Encoding` | Returns `HTTP 304 Not Modified`, empty body, matching `ETag` |
| 404 Not Found Responses | `no-store` | None (not cached in `readCache`) | `Accept-Encoding` | N/A |
| Health, Readiness & Admin Endpoints (`/api/health`, `/api/ready`, `/api/admin/*`) | `no-store` | None | `Accept-Encoding` | N/A |

## 2. Conditional Validation Comparison (Baseline vs Phase 5)

- **Baseline (`api-performance-baseline.json`):** `Cache-Control: null`; sending `If-None-Match` still returned **`HTTP 200`** with full response payload (e.g. `455,967 B` on Darjeeling `/places`).
- **Phase 5 (`api-after-final.json` & Integration Tests 38–39):**
  - Sending `If-None-Match` with returned weak/strong ETag, comma-separated tag list, or `*` returns **`HTTP 304 Not Modified`** with empty body across every public GET endpoint (Express `durationMs` **`0.50–1.69 ms`** in benchmark logs).
  - Admin auth status and health/readiness endpoints strictly emit `Cache-Control: no-store`.
