# Stage 3 — Conditional Request Verification Report

## Summary
Verified in `backend/tests/integration/httpCacheKillSwitch.test.js` (`Group 2`) and the 15-route conditional header probe against `explore_india_phase5_test`:

- When `ENABLE_READ_CACHE=true`, catalog endpoints emit weak `ETag` values and return `304 Not Modified` when `If-None-Match` matches.
- Prior to Stage 3 fixes, flipping `ENABLE_READ_CACHE=false` still emitted `ETag` and returned `304`, and Express's `fresh` evaluator returned `304` even without `ETag` when a client sent `If-None-Match: *`.
- After Stage 3 fixes (`app.disable('etag')`, `defaultApiNoStoreHeaders`, `applyBypassCacheHeaders`), all tested `GET` and `HEAD` requests under `ENABLE_READ_CACHE=false` with:
  - Previously valid `If-None-Match: <old-etag>`
  - Wildcard `If-None-Match: *`
  - Quoted ETag lists (`If-None-Match: W/"fake", <old-etag>`)
  - Future `If-Modified-Since: Wed, 21 Oct 2099 07:28:00 GMT`
  - Combined `If-None-Match` + `If-Modified-Since` + `Cache-Control: max-age=600`
  returned HTTP `200`, `Cache-Control: no-store`, `X-Cache: BYPASS`, omitted `ETag` and `Last-Modified`, and delivered full fresh JSON payloads on `GET`.
