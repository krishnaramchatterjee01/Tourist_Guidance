# Stage 04 — Outbox Recovery, Retry Reliability, Concurrency & Idempotency Verification

## 1. Recovery & Ack Failure Verification (`Stage 04A`)
- **Pre/Post-Commit Crashes:** Verified in `cimsOutboxAtomicity.test.js` (Scenarios 4–7) & `ctdmsPhase5Blockers.test.js` (Stage R2 #9–#10); rolled-back transactions leave `0` outbox rows while committed post-crash events stay `'pending'` and publish via `recoverPendingOutboxOnWorkerStart()`.
- **Disk Publish Succeeds, DB Status Update Fails (`stage04OutboxReliability.test.js` Stage 04A):** Simulated `PROTOCOL_CONNECTION_LOST` exclusively on `UPDATE cache_invalidation_outbox` after `emitInvalidationHandoff()` succeeded. Verified `published: false`, `handoffEmitted: true`, `deliveryPhase: 'db_status_update_failed'`, DB row preserved as `'pending'`, subsequent worker recovery sets `'published'`, and `CtdmsInvalidationConsumer` deduplicates idempotently (`outboxStats.duplicateSkippedCount = 1`).
- **Poller Safety:** Confirmed `startOutboxRecoveryPoller()` returns `false` under `NODE_ENV=test` / `DISABLE_CIMS_BACKGROUND_RECOVERY=true`.

## 2. Retry Bounds, Permanent Quarantine & Replay (`Stage 04B`)
- Confirmed `computeRetryDelayMs(1..3, { baseBackoffMs: 100, maxBackoffMs: 350 })` yields `100ms`, `200ms`, `350ms` (capped cleanly).
- Confirmed failed disk dispatches defer `next_retry_at` (`ignoreRetrySchedule: false` scans `0` rows during backoff window) and transition on `maxAttempts` (`3`) to `'failed_permanent'` without infinite retry loops.
- Confirmed `flushPendingOutbox()` and `dispatchOutboxRow()` refuse automatic replay of `'failed_permanent'` rows (`skippedPermanent: true`).
- Confirmed tampered SHA-256 payload rows transition directly to `'failed_permanent'` before touching disk (`ctdms-inv-0000000000000000.json` absent).
- Confirmed `replayFailedOutboxEvent()` rejects `authorized: false` (`OUTBOX_REPLAY_UNAUTHORIZED`) and recovers `'failed_permanent'` -> `'published'` when `authorized: true`.

## 3. Concurrent Workers & Out-of-Order Commits (`Stage 04C`)
- **InnoDB `FOR UPDATE SKIP LOCKED`:** Two parallel pools (`poolA`, `poolB`) executing `flushPendingOutbox()` concurrently across 6 due pending events published exact total `6` (`resA.publishedCount + resB.publishedCount === 6`, consumer emissions `= 6`, zero duplicates or lock errors).
- **Out-of-Order InnoDB Transaction Commit:** Connection A allocated lower `id_A` (`pending`) and held uncommitted transaction while Connection B committed higher `id_B`. Poll 1 invalidated `darjeeling` (`id_B`) and tracked skipped `id_A` in `pendingGapIds`; after Connection A committed, Poll 2 recovered `id_A` (`processedCount: 1`, `duplicateSkippedCount: 0`), invalidated `purulia`, and cleared `pendingGapIds`.
