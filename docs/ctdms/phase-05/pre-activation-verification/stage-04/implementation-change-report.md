# Stage 04 — Implementation Change Report

## 1. Shared Integrity Verification
- `backend/src/ctdms/cacheInvalidationHandoff.js`: Centralized `verifyHandoffEventIntegrity(event)` alongside `INVALIDATION_CONTRACT_VERSION` and `buildInvalidationHandoffEvent()` so both outbox dispatchers and consumers share one canonical SHA-256 verification helper without code duplication or circular dependencies.
- `backend/src/cache/invalidationConsumer.js`: Imported & re-exported `verifyHandoffEventIntegrity` cleanly; added bounded `pendingGapIds` (`DEFAULT_GAP_RETENTION_MS = 60000`, `MAX_TRACKED_GAPS = 200`) in `consumePendingOutbox()` so concurrent out-of-order InnoDB auto-increment commits (`id_A < id_B` where `B` commits first) are recovered on subsequent polls without advancing cursor state past unconsumed events on error or inflating `duplicateSkippedCount`.

## 2. Outbox Dispatch, Concurrency, Replay & Retention
- `backend/src/cache/invalidationOutbox.js`:
  - `dispatchOutboxRow()`: Added status guards (`failed_permanent` quarantined unless explicit `allowPermanentReplay: true`; `published`/`acknowledged` return idempotent `alreadyDelivered` unless `forceRedispatch: true`), foreign-DB check when `expectedTargetDatabase` is supplied, pre-disk `verifyHandoffEventIntegrity()` + JSON parse protection transitioning corrupt rows to `failed_permanent`, and `handoffEmitted` / `deliveryPhase` diagnostics when status `UPDATE` fails after disk publish.
  - `flushPendingOutbox()`: Added pool-aware transaction checkout + `FOR UPDATE SKIP LOCKED` claiming (`SELECT ... WHERE delivery_status = 'pending' ... ORDER BY id ASC LIMIT ? FOR UPDATE SKIP LOCKED`) preserving safe behavior inside outer transactions (`SELECT @@in_transaction`).
  - Added fail-closed `replayFailedOutboxEvent(conn, { authorized, ... })` requiring explicit `authorized === true` before resetting a `failed_permanent` event to `pending` (`attempt_count = 0`).
  - `cleanupOutboxAndHandoffArtifacts()`: Replaced unbounded `DELETE` with bounded batches (`DELETE ... ORDER BY expires_at ASC, id ASC LIMIT ?`, defaults `batchSize = 500`, `maxBatches = 20`), added `dryRun` preview + preserved status counts (`pending`, `failed_permanent`, `non_expired_terminal`), fixed `retainHistoryFiles = 0` (`0 || 100` bug), made disk sorting deterministic (`mtimeMs`, then filename), and ignored concurrent `ENOENT` races.

## 3. Worker Recovery Poller & Integration Test Suite
- `backend/src/cimsWorker.js`: Added `startOutboxRecoveryPoller()` and `stopOutboxRecoveryPoller()` bound to `resolveCimsBackgroundRecoveryDisabled()` (disabled by default and under `NODE_ENV=test`), invoked on direct worker startup when background recovery is explicitly enabled and cleaned up on `SIGTERM`/`SIGINT`.
- `backend/tests/integration/stage04OutboxReliability.test.js`: Added 6 deterministic isolated integration tests covering Stages 04A–04E, concurrent multi-worker `FOR UPDATE SKIP LOCKED`, out-of-order commits, bounded retention + `dryRun`, `EXPLAIN` plan inspection, bounded 50-event recovery throughput, and pre/post baseline integrity.
