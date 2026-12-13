# CTDMS Phase 5 — Cross-Process Cache Invalidation Verification Report (`Stage 6`)

**Verification Target:** Isolated test database `explore_india_phase5_test` (`phase5_test_user@127.0.0.1`), separate spawned Node HTTP process (`PORT=5057` / `5058`, `NODE_ENV=production`, `ENABLE_READ_CACHE=true`), using synthetic temporary district `phase5-syn-dist` under West Bengal (cleaned back to `36 / 784 / 297 / 2656 / 3151` post-test; Batch 01 untouched).  
**Audited Modules:** `backend/src/ctdms/transactionalApplier.js`, `backend/src/ctdms/rollbackGenerator.js`, `backend/src/ctdms/cacheInvalidationHandoff.js`, `backend/src/ctdms/cli.js`, `backend/src/cache/invalidationConsumer.js`, `backend/src/server.js`.

---

## 1. Empirical Test Matrix (6 Transactional & Process Boundary Scenarios)

| Scenario | Trigger / Fault Injected | Observed Result | Verdict |
|---|---|---|---|
| **6.1 Committed Apply -> External Poller** | `applyApprovedPlan()` committed `Phase5 Synthetic Hilltop One` into `explore_india_phase5_test` while separate Express API (`5057`) held warm `X-Cache: HIT` + ETag | Poller invalidated cached listing in **`4,838 ms`** (`< 5 s` poll window); next request returned **`200 OK`**, `X-Cache: MISS`, count `1`. Note: cached peer `purulia/places` also transitioned to `MISS` because `buildTagsFromEvent` invalidates `state:west-bengal` alongside district tags. | **PASS** (broad intra-state tag invalidation noted) |
| **6.2 Failed Transaction (`ROLLBACK`)** | Second spot staged, `beforeCommitHook` threw `SYNTHETIC_PRECOMMIT_ABORT` before `conn.commit()` | Transaction rolled back cleanly; NO handoff artifact emitted; cached API stayed **`X-Cache: HIT`** with count `1`. | **PASS** |
| **6.3 Committed Scoped Rollback (`executeScopedRollback`)** | Committed rollback deleted the synthetic place from DB (`rolledBackInDb: true`, `deletedPlacesInDb: 1`), then waited **`5,600 ms`** (`> 5 s` poller cycle) | Express API STILL returned **`X-Cache: HIT`** with stale **`placesCountReturnedByCachedApi: 1`**. Code audit confirms `rollbackGenerator.js:180-272` commits DB deletions/restores without calling `emitInvalidationHandoff()`. | **FAIL (`GAP-S6-01`)** |
| **6.4 DB Commit Followed by Handoff Publish Failure** | Placed regular file at `bad-artifacts/invalidation-handoff`, then executed `applyApprovedPlan()` | `conn.commit()` succeeded at `transactionalApplier.js:402` leaving **`dbCommittedPlacesCount: 2`** in DB, then `emitInvalidationHandoff` at line `422` threw `EEXIST` inside outer tx `try/catch` (`line 474`) which falsely logged **`APPLY_ROLLED_BACK`** (`auditFalselyLoggedApplyRolledBack: true`). Zero retry queue or pending outbox (`hasPendingOutboxRecoveryMechanism: false`). | **BLOCKED (`BLK-02`)** |
| **6.5 Graceful Shutdown & Offline Apply Restart Recovery** | Stopped worker (`gracefulExitCode: 0`), emitted signed handoff event while stopped, spawned restarted server (`5058`) | Restart `consumePending()` at startup invalidated prior state; first GET returned fresh **`count: 2`**, **`X-Cache: MISS`**. | **PASS** |
| **6.6 Replay Deduplication & Disk File Retention** | Re-checked handoff directory & `consumer-checkpoint.json` post-restart | `checkpoint.processedEvents` tracked `2` events (bounded in-memory/checkpoint map at `maxProcessedHistory: 500`), **but disk event files are never pruned or archived** (`filesRemainingInHandoffDir: 4`, `unprunedHistoryFilesPresentOnDisk: 2` `ctdms-inv-*.json` files accumulating indefinitely). | **PARTIAL / OBSERVATION** |

---

## 2. Release Assessment

- **Mandatory Blocker (`BLK-02`):** In `transactionalApplier.js:402-474`, handoff emission occurs after `await conn.commit()` inside the transaction error handler without a durable outbox, transactional event table, or post-commit warning channel. Because a DB commit followed by handoff publication failure cannot recover stale API caches safely and writes a misleading `APPLY_ROLLED_BACK` audit entry, this is classified as an unresolved **release blocker** for Phase 6 multi-process CTDMS activation.
- **Additional Non-Trivial Gap (`GAP-S6-01`):** `executeScopedRollback()` (`rollbackGenerator.js`) must emit an invalidation handoff event after rollback commit so running API workers do not serve deleted/pre-rollback data until TTL expiry.
- **CLI Observation:** `backend/src/ctdms/cli.js` enforces dry-run defaults unless `--apply` and `--confirm-approval` match `planHash`; no `--rollback` subcommand with handoff emission exists.
