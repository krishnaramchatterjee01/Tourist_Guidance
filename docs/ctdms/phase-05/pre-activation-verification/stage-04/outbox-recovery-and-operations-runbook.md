# Stage 04 — Outbox Recovery & Operational Runbook

## 1. Routine Worker & Recovery Controls
- Outbox table durability (`cache_invalidation_outbox`) activates cleanly once Migration `010` is applied upon separate owner approval.
- At `cims_worker` boot, `recoverPendingOutboxOnWorkerStart()` flushes eligible due `'pending'` rows for `targetDatabase`.
- Periodic runtime retry recovery (`startOutboxRecoveryPoller()`, default `15000 ms` / `OUTBOX_RECOVERY_INTERVAL_MS`) remains **disabled** by default when `DISABLE_CIMS_BACKGROUND_RECOVERY=true` (safe default) or `NODE_ENV=test`.

## 2. Ambiguous Commit Reconciliation (`COMMIT_OUTCOME_AMBIGUOUS`)
1. Locate logged `operationId` from `audit-logs`.
2. Execute `reconcileOperationOutcome(conn, { operationId, targetDatabase })`:
   - `CONFIRMED_COMMITTED`: outbox row exists; pending invalidation dispatches safely without repeating business DML.
   - `CONFIRMED_ROLLED_BACK`: absent in outbox; operation safely aborted and can be re-submitted after inspection.

## 3. Handling `failed_permanent` Events
- Events exhausting `DEFAULT_OUTBOX_MAX_ATTEMPTS` (`5`) or failing payload SHA-256 verification quarantine in `'failed_permanent'` with sanitized `last_error`.
- Automatic pollers will **never** replay `'failed_permanent'` rows.
- After resolving the root filesystem/handoff/payload cause, an operator executes authorized recovery (`replayFailedOutboxEvent(conn, { operationId, targetDatabase, authorized: true })`).

## 4. Safe Bounded Retention Maintenance
1. Preview eligible expired counts first (`cleanupOutboxAndHandoffArtifacts(pool, { targetDatabase, dryRun: true, batchSize: 500 })`).
2. Confirm `preservedCounts.pending` / `preservedCounts.failed_permanent` remain protected and confirm expected `wouldDeleteDbRows`.
3. Execute bounded batch deletion (`dryRun: false`, keeping default `168`h retention and `batchSize <= 2000`) only during approved maintenance windows; never run against unmigrated DBs or live without authorization.
