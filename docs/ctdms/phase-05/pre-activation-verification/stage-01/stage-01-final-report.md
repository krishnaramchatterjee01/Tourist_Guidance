# Stage 1 Final Report — CIMS Transactional Outbox Atomicity

**Final Status:** **`STAGE_01_CIMS_OUTBOX_ATOMICITY_VERIFIED_AWAITING_OWNER_APPROVAL`**  
**Branch:** `mcp-and-ctdims-integration` (pre-Stage-1 checkpoint: `36a26a0`)  
**Target Live Database (`explore_india`):** Strictly read-only, `EXACT_MATCH` checksum parity, `0` live mutations  
**Isolated Test Database (`explore_india_phase5_test`):** Clean (`36` states, `784` districts, `297` places, `0` leftover Stage 1 outbox rows)  

---

## 1. Executive Summary

Stage 1A audited all CIMS mutation paths in `backend/src/` and **confirmed the suspected atomicity gap**: prior to Stage 1B, every catalog-affecting CIMS mutation path (`imageVerifier.verifyImage`, `imageRecovery.recoverEntityImage` Phase 2 & Phase 4B, and all 9 state pilot collection methods in `imageCollector.js`) persisted `cache_invalidation_outbox` records **after** database commit (or outside a transaction in `imageVerifier.js`).

Stage 1B implemented the minimum cohesive fix across shared outbox helpers in [cimsInvalidation.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cache/cimsInvalidation.js) without any schema changes, API contract changes, UI changes, or elevated database privileges:

- **`ImageVerifier.verifyImage()`** (`imageVerifier.js`): executes verification logging, `images` status update, active `entity_images` scope resolution, and `cims_mutation` outbox insertion within a single InnoDB transaction, separates post-commit delivery via `finalizeCimsPostCommit()`, and marks commit errors as `COMMIT_OUTCOME_AMBIGUOUS`.
- **`ImageRecoveryService.recoverEntityImage()`** (`imageRecovery.js`): moved both Phase 2 (backup promotion) and Phase 4B (verified replacement) outbox insertions inside `promoConn` and `writeConn` prior to `commit()`, with isolated post-commit delivery and `COMMIT_OUTCOME_AMBIGUOUS` reconciliation support.
- **`ImageCollectorService`** (`imageCollector.js`): extracted shared `commitStateCollectionWithOutbox()` across `collectWestBengalPilot()` and all sibling `collect*Pilot` / `collectGenericStatePilot()` flows, ordered `upsertEntityImage()` by `is_active DESC, id DESC` with duplicate-active cleanup, and skipped redundant outbox rows on no-op WB runs.
- **`cimsWorker.js` Boot Recovery:** added `recoverPendingOutboxOnWorkerStart()` flushing pending outbox rows left by abrupt post-commit crashes cleanly upon worker restart.

---

## 2. Mandatory 14-Scenario Fault & Cache Verification (Stage 1C)

All 14 mandatory scenarios passed in [cimsOutboxAtomicity.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/cimsOutboxAtomicity.test.js) on isolated `explore_india_phase5_test`:
1. Atomic commit of CIMS mutations + `cims_mutation` outbox rows across `imageVerifier`, `imageRecovery` (Phase 2 & 4B), and `imageCollector`.
2. Mutation failure leaves zero committed business updates and zero outbox rows.
3. Outbox insertion failure rolls back verification logs, image updates, primary swaps, replacement history, and collector changes cleanly.
4. Child worker termination before `commit()` rolls back both mutation and outbox cleanly (`exit 99`).
5. Child worker termination immediately after `commit()` (`exit 98`, before filesystem handoff creation) preserves the durable `pending` outbox event.
6. Post-commit filesystem publication failure preserves committed business data (`success: true`, `outboxCommitted: true`) and leaves retryable `pending` outbox state (`attempt_count = 1`).
7. Worker restart (`recoverPendingOutboxOnWorkerStart`) recovers pending outbox events to `published`.
8. Duplicate `operationId` rejects via `CTDMS_DUPLICATE_OPERATION` and duplicate consumer deliveries are skipped idempotently.
9. Ambiguous commit outcomes (`COMMIT_OUTCOME_AMBIGUOUS`) reconcile deterministically to `CONFIRMED_COMMITTED` vs `CONFIRMED_ROLLED_BACK` via `reconcileOperationOutcome` without repeating mutations.
10. Separated `public_api` (`15068`) and `cims_worker` (`15069`) processes propagate atomic CIMS image invalidation.
11. District list, Purulia detail/list, target place detail, place-by-id, and `/api/featured` caches invalidate cleanly (`X-Cache: MISS`).
12. Sibling Darjeeling district/list/place caches remain `X-Cache: HIT`.
13. Stale suspended `BoundedReadCache.getOrLoad` flights are marked `stale`, blocked from repopulating invalidated entries (`staleFlightPrevented >= 1`), and superseded by fresh image loads.
14. Restricted `p5_s1_cims` MySQL account (matching `explore_cims_admin` grants) completes atomic CIMS + outbox transactions while unauthorized `tourist_places` / `images` `DELETE` / live `explore_india` queries fail with `ER_TABLEACCESS_DENIED_ERROR`.

---

## 3. Regression & Live Database Integrity Results (Stage 1D & 1E)

- **Backend Full Suite:** **`299 / 299 PASS`** across **`53` suites** (`0` failed, `0` skipped, `175,699.09 ms`).
- **Frontend Unit Tests:** **`35 / 35 PASS`** across **`5` suites** (`0` failed, `0` skipped, `1,571.48 ms`).
- **Frontend Build (`vite build`):** **PASS** (`68` modules transformed in `24.09 s`).
- **Live `explore_india` Before/After Audit (`mysql-readonly` MCP):** `EXACT_MATCH` (`36` states, `784` districts, `297` places, `56` Purulia, `78` Darjeeling, `53` accommodations, `269` links, `2656` images, `3151` entity_images, `1847` active, `20` image_jobs, `9` migrations, `23` Purulia direction mismatches, `live_has_outbox = 0`, fingerprints `614005512, 532641950, 2875715394, 187783795, 1265831998, 2592114722, 59970218`, sentinels `3, 34, 35, 78, 79` untouched).

---

## 4. Deliverables & Remaining Gate

All 10 Stage 1 artifacts reside in `docs/ctdms/phase-05/pre-activation-verification/stage-01/`:
- `stage-01-progress.json`
- `cims-mutation-inventory.md`
- `cims-outbox-atomicity-audit.md`
- `implementation-change-report.md`
- `fault-injection-results.json`
- `cross-process-cache-verification.md`
- `regression-test-report.md`
- `live-integrity-before.json`
- `live-integrity-after.json`
- `stage-01-final-report.md`

**Remaining Risks / Preconditions:** Existing Phase 5 live activation prerequisites (applying Migration `010`, provisioning least-privilege MySQL roles from `phase05_privilege_separation.template.sql`, and launching separated `public_api` + `cims_worker` processes) remain paused pending explicit owner authorization. Stage 1 stops here cleanly before Stage 2, live activation, or Phase 6.
