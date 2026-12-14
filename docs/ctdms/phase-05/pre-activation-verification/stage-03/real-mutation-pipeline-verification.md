# Stage 3 — Real Mutation Pipeline Verification Report

**Test Suite:** `backend/tests/integration/httpCacheKillSwitch.test.js` (`Group 6`)
**Target Database:** Isolated `explore_india_phase5_test` (`phase5_test_user@127.0.0.1`)
**Result:** **`PASS`** (verified standalone `32/32` alongside `phase01CoreInfrastructure.test.js` and full `310/310` backend regression suite)

---

## 1. Real Mutation Execution with `ENABLE_READ_CACHE=false` (`Group 6A`)

1. **CTDMS Apply (`generateDryRunPlan` + `applyApprovedPlan`, `requireOutbox: true`):**
   - Applied synthetic spot `s3-pipe-spot-6a` into synthetic district `stage3-pipeline-dist`.
   - Verified `applyA.added === 1`, `applyA.dbCommitted === true`, and `cache_invalidation_outbox` recorded `operation_type = 'ctdms_apply'` for `district_slug = 'stage3-pipeline-dist'`.
   - Immediately requested `/api/states/west-bengal/districts/stage3-pipeline-dist/places` carrying pre-mutation `If-None-Match: <old-etag>`:
     - Returned **`200`** (never `304`), `Cache-Control: no-store`, `X-Cache: BYPASS`, zero `ETag` or `Last-Modified`, and immediately returned `[s3-pipe-spot-6a]` without manual cache clearing or server restarts.

2. **CIMS Image Recovery / Replacement (`imageRecovery.recoverEntityImage`):**
   - Bound primary image `s3-pipe-broken.jpg` and verified backup `s3-pipe-recovered.jpg` on `s3-pipe-spot-6a`.
   - Executed `imageRecovery.recoverEntityImage('tourist_place', spotId, priImgId, ...)` promoting backup to active primary image.
   - Verified `recResA.recovered === true`, `recResA.promotedBackup === true`, `recResA.outboxCommitted === true`, and `cache_invalidation_outbox` recorded `operation_type = 'cims_mutation'`.
   - Immediately queried spot detail with `If-None-Match: *`:
     - Returned **`200`**, `Cache-Control: no-store`, `X-Cache: BYPASS`, zero `ETag`, and `place.image === 'https://upload.wikimedia.org/s3/s3-pipe-recovered.jpg'`.

3. **CTDMS Rollback (`executeScopedRollback`, `requireOutbox: true`):**
   - Executed real scoped rollback for `applyA.rollbackFilePath`.
   - Verified `rbResA.rolledBack === true`, `rbResA.deletedPlaces === 1`, `rbResA.dbCommitted === true`, and `cache_invalidation_outbox` recorded `operation_type = 'ctdms_rollback'`.
   - Immediately queried district places (`[]`, `200`, `Cache-Control: no-store`, `X-Cache: BYPASS`, no `304`) and spot detail (`404`, `Cache-Control: no-store`, zero `ETag`).

---

## 2. Enabled-Cache Mode & Scoped Cross-Process Outbox Invalidation (`Group 6B`)

- Spawned separated `APP_ROLE=public_api` child process (`15095`) with `ENABLE_READ_CACHE=true`, `CTDMS_POLL_INTERVAL_MS=250`.
- Verified `MISS -> HIT` (`ETag` present) and `If-None-Match -> 304 Not Modified`, while keeping `darjeeling/places` warm (`HIT`).
- Executed real `applyApprovedPlan` adding `s3-pipe-spot-6b`: separated `public_api` polled the outbox and invalidated `stage3-pipeline-dist/places` (`200`, `X-Cache: MISS`, rotated `ETag`, `places.length === 1`) while `darjeeling/places` stayed `HIT`.
- Warmed `s3-pipe-spot-6b` detail (`HIT`) -> executed `imageRecovery.recoverEntityImage(...)` -> separated `public_api` invalidated `s3-pipe-spot-6b` detail (`MISS`, updated `.image`), while `darjeeling/places` stayed `HIT`.
- Cleaned up via `executeScopedRollback` and `finally` teardown (`stage3-pipeline-dist` removed, outbox & synthetic images removed, child process stopped).
