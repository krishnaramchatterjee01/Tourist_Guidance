# Stage 04 — Outbox Recovery & Operational Runbook

## 1. Routine Worker & Recovery Controls
- Outbox table durability (`cache_invalidation_outbox`) activates cleanly once Migration `010` is applied upon separate owner approval.
- At `cims_worker` boot, `recoverPendingOutboxOnWorkerStart()` flushes eligible due `'pending'` rows for `targetDatabase` using `FOR UPDATE SKIP LOCKED`.
- Periodic runtime retry recovery (`startOutboxRecoveryPoller()`, default `15000 ms` / `OUTBOX_RECOVERY_INTERVAL_MS`) remains **disabled** by default when `DISABLE_CIMS_BACKGROUND_RECOVERY=true` (safe default) or `NODE_ENV=test`; runs single-flight ticks and awaits active in-flight completion during graceful shutdown (`stopOutboxRecoveryPoller({ waitForInFlight: true })`).
- Consumer out-of-order InnoDB auto-increment gaps use two-tier bounded interval reconciliation:
  - Tier 1 (`pendingGapRanges`, age `<= CTDMS_OUTBOX_GAP_RETENTION_MS`, default `60000 ms`): checked every poll.
  - Tier 2 (`lateGapRanges`, `gapRetentionMs < age <= CTDMS_OUTBOX_LATE_GAP_RETENTION_MS`, default `168h` matching DB retention): checked round-robin via `reconcileCursor` up to `CTDMS_RECONCILE_RANGES_PER_POLL` (default `10`, max `50`) per poll so aging transactions committed > `60s` later recover automatically on the same running consumer without restart, manual replay, or full-table scans.

## 2. Ambiguous Commit Reconciliation (`COMMIT_OUTCOME_AMBIGUOUS`)
1. Locate logged `operationId` from `audit-logs`.
2. Execute `reconcileOperationOutcome(conn, { operationId, targetDatabase })`:
   - `CONFIRMED_COMMITTED`: outbox row exists; pending invalidation dispatches safely without repeating business DML.
   - `CONFIRMED_ROLLED_BACK`: absent in outbox; operation safely aborted and can be re-submitted after inspection.

## 3. Handling `failed_permanent` Events
- Events exhausting `DEFAULT_OUTBOX_MAX_ATTEMPTS` (`5`) or failing payload SHA-256 verification quarantine in `'failed_permanent'` with `[REDACTED]`-sanitized `last_error`.
- Automatic pollers will **never** replay `'failed_permanent'` rows.
- `replayFailedOutboxEvent(conn, { operationId, targetDatabase, authorized: true })` is an **internal server-side operator helper only** (no HTTP route exposed); it locks the row `FOR UPDATE`, validates JSON/SHA-256 integrity and `targetDatabase` before resetting status, enforces `affectedRows === 1` against concurrent replays, and rejects non-boolean truthy authorization values.

## 4. Safe Bounded Retention Maintenance
1. Preview eligible expired counts first (`cleanupOutboxAndHandoffArtifacts(pool, { targetDatabase, dryRun: true, batchSize: 500 })`).
2. Confirm `preservedCounts.pending` / `preservedCounts.failed_permanent` and `protectedDiskFilesSkipped` (pending, failed, and unexpired handoff artifacts are never deleted from disk prematurely).
3. Execute bounded batch deletion (`dryRun: false`, keeping default `168`h retention, `batchSize <= 2000`, `maxBatches <= 100`) only during approved maintenance windows; never run against unmigrated DBs or live without authorization.
