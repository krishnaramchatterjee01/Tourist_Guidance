# GAP-S6-01 Report — Scoped Rollback Cache Invalidation & Prefix Preservation

**Status:** RESOLVED (Verified in Isolated Environment `explore_india_phase5_test`)  
**Finding:** `GAP-S6-01` — Scoped CTDMS rollbacks previously did not reliably propagate cache invalidations across separate API processes via durable outbox, and broad state-tag emission risked unnecessarily evicting cached sibling districts within the same state.

## 1. Root Cause Summary

1. `executeScopedRollback` in `backend/src/ctdms/rollbackGenerator.js` performed delete/restore operations without persisting a `ctdms_rollback` event in `cache_invalidation_outbox` inside the rollback transaction.
2. `invalidationConsumer.js` and `cimsInvalidation.js` emitted `state:<slug>` invalidation tags even when a valid `districtSlug` was known, causing sibling district cache entries (such as Darjeeling during a Purulia rollback) to lose warm `X-Cache: HIT` status unnecessarily.

## 2. Implemented Changes

1. **`backend/src/ctdms/rollbackGenerator.js`**
   - `executeScopedRollback` now inserts a durable `operationType: 'ctdms_rollback'` row into `cache_invalidation_outbox` inside the same InnoDB transaction before `COMMIT`.
   - If the rollback transaction fails or rolls back (e.g., `forceRollbackFailure`), neither the deletions nor the outbox event commit, preserving warm API caches.
   - After commit, post-commit dispatch publishes the invalidation event while leaving outbox-based retry active if handoff publication encounters a transient error.

2. **`backend/src/cache/invalidationConsumer.js`**
   - Added async `consumePendingOutbox` and `consumeAllPending` so running API servers drain both file handoffs and pending `cache_invalidation_outbox` rows for `target_database === activeDatabase`.
   - Removed unconditional `state:<stateSlug>` tag invalidation whenever `districtSlug` is specified so scoped district rollbacks invalidate `district:<slug>`, place/accommodation keys, and `/api/home` search/district caches as needed without flushing unrelated sibling districts (`state:<stateSlug>` is preserved only when an operation is explicitly state-wide or has no `districtSlug`).

3. **`backend/src/cache/cimsInvalidation.js`**
   - Updated CIMS invalidation helpers to enqueue `cims_mutation` outbox records (when outbox table is present) and avoid broad intra-state eviction when targeted `districtSlug` scope exists.

## 3. Verification Evidence (`Stage R3` Cross-Process Test)

Executed in `backend/tests/integration/ctdmsPhase5Blockers.test.js` (`Stage R3 (GAP-S6-01)`):
- Warmed an isolated separate Express `public_api` process serving `explore_india_phase5_test`: both Purulia and sibling district Darjeeling served `X-Cache: HIT`.
- Executed a failed scoped rollback in Purulia -> verified cache remained warm (`HIT`).
- Executed a committed scoped rollback in Purulia (`ctdms_rollback` persisted in `cache_invalidation_outbox`) -> polled separate `public_api` consumer (`consumeAllPending`):
  - Purulia response transitioned to fresh `X-Cache: MISS` reflecting rolled-back data (zero stale entries).
  - Unrelated Darjeeling response remained `X-Cache: HIT`.
