# CTDMS Phase 5 — CIMS & Admin Mutation Cache Invalidation Verification Report (`Stage 7`)

**Verification Target:** Isolated `explore_india_phase5_test` (`phase5_test_user@127.0.0.1`), `ENABLE_READ_CACHE=true`, `CSP_MODE=enforce`, temporary synthetic Darjeeling probe (`stage7-cims-probe`, cleaned up after test).  
**Audited Modules:** `backend/src/cache/cimsInvalidation.js`, `backend/src/services/images/imageRecovery.js`, `backend/src/services/images/imageVerifier.js`, `backend/src/services/images/imageCollector.js`, `backend/src/controllers/imageController.js`, `backend/src/controllers/districtController.js`.

---

## 1. Empirical Backup-Promotion & ETag Revalidation Verification

1. Inserted temporary place `stage7-cims-probe` in `district_id = 6` (Darjeeling) with `primary` (`p5-s7-broken`, `geographic_confidence = 'verified_monument'`) and `backup` (`p5-s7-healthy-bkp`, `geographic_confidence = 'verified_monument'`).
2. Warmed `/api/states/west-bengal/districts/darjeeling/places` (`MISS` -> `HIT`) and `/api/states/west-bengal/districts/purulia/places` (`MISS` -> `HIT`), recording `oldDarjEtag`.
3. Triggered real `imageRecovery.recoverEntityImage('tourist_place', probePlaceId, primImgId, 'Stage 7 primary failed', ...)` with mocked provider `verifyUrl` (`healthy-new` = 200, `broken-old` = 404).
4. Observed outputs:
   - `recovered: true`, `recoveredPromotedBackup: true`, `recoveryError: null`.
   - Revalidation request `GET /api/states/west-bengal/districts/darjeeling/places` with header `If-None-Match: <oldDarjEtag>` returned **`HTTP 200`** (NOT stale `304`), **`X-Cache: MISS`**, `newEtagDiffersFromOld: true`, and `updatedImageUrlVisible: "https://upload.wikimedia.org/p5/healthy-new.jpg"`.
   - **Blast-Radius Nuance:** Re-checking cached `/api/states/west-bengal/districts/purulia/places` also returned **`X-Cache: MISS`** (`unrelatedPuruliaStillHit: "MISS"`). Code inspection (`districtController.js:216-220` + `cimsInvalidation.js:17`) confirms district listing caches carry `state:west-bengal` and `buildEntityInvalidationTags` unconditionally emits `state:<stateSlug>`, evicting **all districts within the same state** whenever one spot image changes (out-of-state caches remain warm).

---

## 2. Admin HTTP Endpoint & Guard Audit

- Inspected `backend/src/routes/api.js:86-97` & `backend/src/controllers/imageController.js:106-143`:
  - `POST /api/admin/images/:id/verify` delegates directly to `imageVerifier.verifyImage(imageId, 'manual')` -> post-DB-update `invalidateCacheForImageId(imageId)`.
  - `POST /api/admin/images/collect-wb` delegates to `imageCollector.collectWestBengalPilot()` -> post-commit `invalidateCacheForState('west-bengal')`.
  - Both routes sit behind `setNoStoreHeaders` (`Cache-Control: no-store`) and `requireAdminAuth` (HMAC session cookie + CSRF header check).
- Checked `imageRecovery.js:426`: backup promotion strictly requires `i.geographic_confidence IN ('verified_monument', 'district_headquarters', 'regional_landscape')` (and never `regional_landscape` for `tourist_place`), preventing unverified/low-confidence images from silently replacing broken primaries.

---

## 3. Verdict

- **Result:** **VERIFIED** (post-commit CIMS invalidation busts stale weak ETags cleanly on HTTP `If-None-Match`; intra-state `state:<slug>` invalidation blast radius documented as an optimization note, not a correctness error).
