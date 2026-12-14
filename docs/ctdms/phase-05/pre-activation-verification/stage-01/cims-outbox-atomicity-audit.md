# CIMS Outbox Atomicity Audit Report (Stage 1A)

**Finding Confirmed:** Yes — prior to Stage 1B, **all catalog-affecting CIMS mutation paths persisted their durable `cache_invalidation_outbox` events AFTER database commit (or outside a transaction altogether)** rather than atomically inside the mutating InnoDB transaction.

## 1. Confirmed Root Causes in Pre-Stage-1 Source Code

1. **Post-Commit Outbox Emission Pattern (`backend/src/cache/cimsInvalidation.js`):**
   - `invalidateCacheForImageId`, `invalidateCacheForCimsEntity`, and `invalidateCacheForState` called `publishCimsCrossProcessInvalidation(pool, ...)`, which obtained a separate connection/query from `pool` **after** the business mutation had already committed.
   - `publishCimsCrossProcessInvalidation` swallowed all exceptions via `catch { return null; }`, silently masking lost outbox insertions if `enqueueOutboxEvent` failed or if the worker crashed between `COMMIT` and outbox `INSERT`.

2. **Non-Transactional `ImageVerifier.verifyImage` (`backend/src/services/images/imageVerifier.js`):**
   - Executed `INSERT INTO image_verification_logs` and `UPDATE images` via independent auto-commit `pool.query()` statements, then invoked `invalidateCacheForImageId(imageId, { pool })` afterwards.
   - A post-mutation failure or outbox failure could not roll back the `images` status update, and `COMMIT_OUTCOME_AMBIGUOUS` recovery was absent.

3. **Split Commit/Outbox Boundary in `ImageRecoveryService` (`backend/src/services/images/imageRecovery.js`):**
   - Phase 2 (`promoConn`, backup promotion) and Phase 4B (`writeConn`, verified provider replacement) both ran InnoDB transactions for `images`, `entity_images`, and `image_replacement_history`, committed first (`await promoConn.commit()` / `await writeConn.commit()`), and only afterward called `invalidateCacheForCimsEntity(entityType, entityId, { pool })`.
   - Any process termination or DB error right after `commit()` left a live image replacement in MySQL with zero durable event in `cache_invalidation_outbox`.

4. **Split Commit/Outbox Boundary in `ImageCollectorService` (`backend/src/services/images/imageCollector.js`):**
   - All 9 state pilot synchronization methods (`collectWestBengalPilot`, `collectAndhraPradeshPilot`, `collectArunachalPradeshPilot`, `collectAssamPilot`, `collectBiharPilot`, `collectChhattisgarhPilot`, `collectGoaPilot`, `collectGujaratPilot`, and `collectGenericStatePilot`) committed via `await conn.commit()` first and called `await invalidateCacheForState(..., { pool })` post-commit.

5. **Missing Worker Restart Recovery (`backend/src/cimsWorker.js`):**
   - `cimsWorker.js` did not invoke `flushPendingOutbox` on startup to recover `pending` outbox events created before an abrupt worker crash.

## 2. Already-Sound Foundations Preserved

- **Migration 010 Schema (`cache_invalidation_outbox`):** Already includes `operation_type = 'cims_mutation'`, `uk_outbox_operation_id`, `uk_outbox_event_id`, retry/backoff timestamps, and expiration columns — **no schema changes required**.
- **In-Flight Stale Prevention (`readCache.js`):** `BoundedReadCache.getOrLoad` already checks `flight.stale` (incremented via `invalidateTags` setting `flight.stale = true` on matching active flights and incrementing `metrics.staleFlightPrevented`).
- **Least-Privilege Template (`phase05_privilege_separation.template.sql`):** `explore_cims_admin` already holds `SELECT` on catalog tables, `SELECT, INSERT, UPDATE` on `images`/`entity_images`, `SELECT, INSERT` on verification/replacement history, and full CRUD on `cache_invalidation_outbox` without elevated `DELETE`/`ALTER`/`DROP` on catalog tables.
