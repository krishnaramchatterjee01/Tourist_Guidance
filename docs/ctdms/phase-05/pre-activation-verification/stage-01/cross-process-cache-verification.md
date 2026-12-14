# Cross-Process Cache Propagation & Anti-Stale Verification (Stage 1C)

**Status:** PASS  
**Verified By:** `Scenarios 10–13` in [cimsOutboxAtomicity.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/cimsOutboxAtomicity.test.js)

## 1. Separated Process Topology Under Test

| Process | Entrypoint | Role & Database Account | Behavior Verified |
|---|---|---|---|
| Public API | `backend/src/server.js` (port `15068`) | `APP_ROLE=public_api`, restricted `p5_s1_api` (`SELECT` only + `image_jobs` `INSERT`), `ENABLE_READ_CACHE=true`, `CSP_MODE=enforce` | Serves catalog responses from `BoundedReadCache`; polls handoff files + `cache_invalidation_outbox` (`SELECT` only) every `200ms` via `CtdmsInvalidationConsumer` |
| CIMS Worker | `backend/src/cimsWorker.js` (port `15069`) | `APP_ROLE=cims_worker`, restricted `p5_s1_cims` (matching `explore_cims_admin`), explicit `CIMS_DB_*` | Rejects `UPDATE tourist_places`, `DELETE FROM images`, and `SELECT explore_india.states` (`ER_TABLEACCESS_DENIED_ERROR`); authenticates `/api/admin/images/:id/verify` (`200 OK`); commits mutations + outbox atomically |

## 2. Targeted vs. Sibling District Cache Behavior Observed

1. Warmed `public_api` before CIMS mutation (`X-Cache: HIT` verified on all 9 endpoints).
2. Executed atomic CIMS primary verification & backup promotion (`imageVerifier.verifyImage` -> `imageRecovery.recoverEntityImage`) for Purulia probe spot `s1-probe-cross-proc` (`p5_s1_cims` pool).
3. **Affected Endpoints Invalidated (`X-Cache: MISS` after poll -> served promoted `-bkp.jpg`):**
   - `GET /api/states/west-bengal/districts`
   - `GET /api/states/west-bengal/districts/purulia`
   - `GET /api/states/west-bengal/districts/purulia/places`
   - `GET /api/states/west-bengal/districts/purulia/places/s1-probe-cross-proc`
   - `GET /api/places/:placeId`
   - `GET /api/featured`
4. **Unrelated Sibling District Preserved (`X-Cache: HIT` retained):**
   - `GET /api/states/west-bengal/districts/darjeeling`
   - `GET /api/states/west-bengal/districts/darjeeling/places`
   - `GET /api/states/west-bengal/districts/darjeeling/places/:darjeelingSpotSlug`

## 3. Anti-Stale In-Flight Repopulation Protection (Scenario 13)

- Suspended a `BoundedReadCache.getOrLoad` request mid-flight after it read `-pri.jpg` before the mutation committed.
- Committed CIMS backup promotion (`-bkp.jpg`) and consumed the resulting `cims_mutation` invalidation event while the stale flight was still paused.
- Resumed the delayed flight: `BoundedReadCache` detected `flight.stale === true`, incremented `metrics.staleFlightPrevented >= 1`, returned the caller's response without storing it in `this.entries`, left `cache.get(key) === null`, and the very next request performed a fresh DB read returning `-bkp.jpg`.
