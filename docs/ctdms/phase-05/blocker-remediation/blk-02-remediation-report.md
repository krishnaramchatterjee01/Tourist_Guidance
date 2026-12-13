# BLK-02 Remediation Report — Durable Transactional Outbox

**Status:** RESOLVED (Verified in Isolated Environment `explore_india_phase5_test`)  
**Release Blocker:** `BLK-02` — Post-commit cache invalidation handoff failure previously caused false `APPLY_ROLLED_BACK` audit outcomes despite committed InnoDB data.

## 1. Root Cause Summary

Previously, `backend/src/ctdms/transactionalApplier.js` executed the filesystem handoff `emitInvalidationHandoff(...)` after `await conn.commit()`, inside the same `try` block that caught errors and recorded `APPLY_ROLLED_BACK`. A filesystem failure such as `EEXIST` after commit misclassified a committed database apply as rolled back and lost reliable retry state for cache invalidation.

## 2. Implemented Solution

1. **Migration 010 (`backend/database/migrations/010_ctdms_cache_invalidation_outbox.sql`)**
   - Adds `cache_invalidation_outbox` (`InnoDB`, `utf8mb4_unicode_ci`) storing `event_id` (`uk_outbox_event_id`), `operation_id` (`uk_outbox_operation_id`), `operation_type` (`ctdms_apply`, `ctdms_rollback`, `cims_mutation`), `target_database`, `event_digest`, `contract_version`, `state_slug`, `district_slug`, `payload_json`, `delivery_status` (`pending`, `published`, `acknowledged`, `failed_permanent`, `foreign_ignored`), `attempt_count`, `next_retry_at`, `last_error`, `published_at`, `acknowledged_at`, and `expires_at`.
   - Accompanying rollback script: `backend/database/rollbacks/phase-05/010_ctdms_cache_invalidation_outbox_rollback.sql`.

2. **Transactional Outbox Engine (`backend/src/cache/invalidationOutbox.js`)**
   - `enqueueOutboxEvent(conn, ...)`: persists the signed outbox payload inside the caller's active MySQL transaction prior to `COMMIT`. Rejects missing `operationId`/`targetDatabase` and enforces idempotency via `uk_outbox_operation_id`.
   - `dispatchOutboxRow(pool, row, ...)`: dispatches outbox events to the filesystem handoff with exponential backoff (`computeRetryDelayMs`, base `1000ms`, cap `60000ms`), transitions terminal failures after `DEFAULT_OUTBOX_MAX_ATTEMPTS` (`5`) to `failed_permanent`, and quarantines foreign-database / tampered-digest rows safely (`foreign_ignored`).
   - `flushPendingOutbox(pool, ...)`: recovers pending rows after restart or post-commit crash recovery.
   - `reconcileOperationOutcome(pool, ...)`: deterministically distinguishes committed-with-pending-outbox from cleanly rolled-back operations using persisted database markers.
   - `cleanupOutboxAndHandoffArtifacts(pool, ...)`: purges expired outbox rows and stale handoff files according to retention rules.

3. **Transactional Applier Separation (`backend/src/ctdms/transactionalApplier.js`)**
   - Pre-commit transaction (`BEGIN` -> writes -> `enqueueOutboxEvent` -> `COMMIT`). If `enqueueOutboxEvent` or any write fails before commit, the transaction rolls back atomically with zero committed rows and zero outbox rows.
   - Duplicate `operationId` submissions fail cleanly before modifying data.
   - Ambiguous commit outcomes yield `COMMIT_OUTCOME_AMBIGUOUS` with `operationId` preserved for reconciliation.
   - Post-commit handoff dispatch runs inside an isolated `try/catch`; an `EEXIST` handoff failure leaves the committed data and pending outbox row intact and records `APPLIED_PENDING_INVALIDATION` / `APPLY_COMMITTED_OUTBOX_PENDING` — never `APPLY_ROLLED_BACK`.

## 3. Isolated Verification Evidence

- **Migration 010 Cycle (`explore_india_phase5_test`):** Forward apply (`10` migrations), rollback (`hasOutbox: false`, `9` migrations), repeat apply (`migrate.js` exit `0`, `10` migrations).
- **Fault Injection Suite (`Stage R2 (BLK-02)` in `backend/tests/integration/ctdmsPhase5Blockers.test.js`):** Passed all 10 scenarios including pre-commit abort, outbox insert failure rollback, post-commit `EEXIST` non-rollback with `APPLIED_PENDING_INVALIDATION`, duplicate `operationId` rejection, exponential backoff retry -> `failed_permanent` -> recovery flush, `COMMIT_OUTCOME_AMBIGUOUS` reconciliation, foreign-database / tampered-digest rejection, crash-recovery simulation, and retention cleanup.
