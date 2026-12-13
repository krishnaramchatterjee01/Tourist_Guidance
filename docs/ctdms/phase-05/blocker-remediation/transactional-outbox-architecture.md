# CTDMS Phase 5 — Durable Transactional Outbox Architecture (`BLK-02`, `GAP-S6-01`, `BLK-03`)

**Schema Migration:** `backend/database/migrations/010_ctdms_cache_invalidation_outbox.sql` *(applied strictly to isolated `explore_india_phase5_test`; NOT applied to live `explore_india`)*  
**Core Modules:** `backend/src/cache/invalidationOutbox.js`, `backend/src/cache/invalidationConsumer.js`, `backend/src/ctdms/transactionalApplier.js`, `backend/src/ctdms/rollbackGenerator.js`, `backend/src/ctdms/cacheInvalidationHandoff.js`, `backend/src/cache/cimsInvalidation.js`.

---

## 1. Architectural Pattern & Guarantees

To eliminate commit-vs-publication drift without Redis, Kafka, or external brokers, all database-mutating subsystems (**CTDMS Apply**, **CTDMS Scoped Rollback**, and **CIMS Worker/Admin Mutations**) persist deterministic invalidation events inside **`cache_invalidation_outbox` (InnoDB)** within or immediately tied to the database mutation, cleanly separating **DB Commit Outcome** from **Event Delivery Outcome**:

| Subsystem | Outbox `operation_type` | Atomicity Boundary | Delivery / Recovery Behavior |
|---|---|---|---|
| **CTDMS Apply** (`transactionalApplier.js`) | `'ctdms_apply'` | Inserted inside `conn.beginTransaction() ... conn.commit()` BEFORE commit | Post-commit disk handoff (`dispatchOutboxRow`) runs outside tx rollback handler; disk fault keeps DB committed (`APPLIED_PENDING_INVALIDATION`, NEVER `APPLY_ROLLED_BACK`) with exponential backoff retry. |
| **CTDMS Rollback** (`rollbackGenerator.js`) | `'ctdms_rollback'` | Inserted inside `executeScopedRollback()` `conn.beginTransaction() ... conn.commit()` AFTER staleness/restore/delete checks | Pre-commit failure (e.g. `CTDMS_ROLLBACK_STALE_CONFLICT`) rolls back both DML and outbox; committed rollback publishes handoff & exposes durable DB outbox row within `< 2 s` poller window. |
| **CIMS Worker/Admin** (`cimsInvalidation.js`) | `'cims_mutation'` | Enqueued post-commit on CIMS DB pool (`explore_cims_admin`) in `verifyImage`, `recoverEntityImage`, and `collect*Pilot` | Separate `APP_ROLE=public_api` workers poll `cache_invalidation_outbox` read-only (`SELECT`) every `CTDMS_POLL_INTERVAL_MS` (`2000 ms` default) and invalidate local `BoundedReadCache`. |

---

## 2. Schema Design (`cache_invalidation_outbox`)

- **Deterministic Identifiers & Deduplication:** `event_id VARCHAR(64) UNIQUE` (`ctdms-inv-<sha256_16>`) + `operation_id VARCHAR(96) UNIQUE` (`ctdms-apply:...` / `ctdms-rb:...` / `cims-mut:...`) + `event_digest CHAR(64)` over canonical JSON (`contractVersion`, `targetDatabase`, `planHash`, `stateId`, `stateSlug`, `districtId`, `districtSlug`, `affectedPlaceIds`, `affectedPlaceSlugs`, `affectedAccommodationIds`, `affectedApiResources`, optional `operationId` & `operationType`).
- **Delivery Lifecycle States:** `'pending'` -> `'published'` -> `'acknowledged'`, with bounded retry failure `'failed_permanent'` and cross-DB boundary isolation `'foreign_ignored'`.
- **Indexes:**
  - `uk_outbox_event_id (event_id)`
  - `uk_outbox_operation_id (operation_id)`
  - `idx_outbox_poll (delivery_status, next_retry_at, id)`
  - `idx_outbox_db_created (target_database, created_at)`
  - `idx_outbox_expires (delivery_status, expires_at)`

---

## 3. Ambiguous Commit Reconciliation, Backoff, Isolation & Retention

1. **Ambiguous Commit Handling:** When `await conn.commit()` fails transiently (`COMMIT_OUTCOME_AMBIGUOUS`), `transactionalApplier.js` logs the deterministic `operationId` WITHOUT writing `APPLY_ROLLED_BACK`. Operators invoke `reconcileOperationOutcome(newConn, { operationId, targetDatabase })`: if `operation_id` exists in `cache_invalidation_outbox`, commit is confirmed (`CONFIRMED_COMMITTED`) and pending invalidation dispatches without re-running duplicate DML; if absent (`CONFIRMED_ROLLED_BACK`), retry is safe. Duplicate `operation_id` imports fail fast with `CTDMS_DUPLICATE_OPERATION`.
2. **Bounded Exponential Backoff:** `computeRetryDelayMs(attempt, { baseBackoffMs, maxBackoffMs })` computes `min(base * 2^(attempt - 1), maxBackoffMs)` up to `maxAttempts` (default `5`), updating `next_retry_at` until `'failed_permanent'`.
3. **Database Boundary Isolation:** `CtdmsInvalidationConsumer.consumePendingOutbox(pool)` filters strictly on `row.target_database === activeDb && parsed.targetDatabase === activeDb`; foreign events record into `ignoredForeignDbEvents` without touching active caches.
4. **Targeted Cache Blast Radius:** District/spot outbox & CIMS events invalidate `district_places:<state>:<district>`, `district_detail:<state>:<district>`, `place_*`, `accommodation:*`, `state_detail:<state>`, `state_districts:<state>`, `places_list`, `collections_and_featured`, and `search_index_view`, **without** emitting broad `state:<state>` tags that previously flushed unrelated districts inside the same state.
5. **Retention & Disk Cleanup:** Outbox rows default `expires_at = NOW() + 168h` (7 days). `cleanupOutboxAndHandoffArtifacts()` prunes expired `published`/`acknowledged`/`foreign_ignored` DB rows and keeps only the newest `retainHistoryFiles` (`100`) `ctdms-inv-*.json` handoff files on disk.
