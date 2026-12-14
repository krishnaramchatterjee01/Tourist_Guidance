# Stage 04 — Outbox Retention, Safe Cleanup & Performance Verification

## 1. Approved Retention Policy & Configuration
- **Retention Window (`DEFAULT_OUTBOX_RETENTION_HOURS`):** `168` hours (7 days) set at enqueue time via `expires_at = DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? HOUR)`.
- **Cleanup Invocation:** Operator/maintenance-triggered via `cleanupOutboxAndHandoffArtifacts()` with `dryRun` preview support; **no silent background deletion cron** was enabled in application startup.

## 2. Retention Boundary & Dry-Run Verification (`Stage 04D`)
Against a synthetic isolated mix (`12` expired `'published'`, `1` expired `'acknowledged'`, `1` expired `'foreign_ignored'`, `1` future non-expired `'published'`, `1` `NULL`-expiry `'published'`, `1` expired `'pending'`, and `1` expired `'failed_permanent'` + `12` disk history files):
- **`dryRun: true` (`batchSize: 5`, `retainHistoryFiles: 0`):** Returned `deletedDbRows: 0`, `wouldDeleteDbRows: 14`, `prunedDiskFiles: 0`, `wouldPruneDiskFiles: 12`, `preservedCounts: { pending >= 1, failed_permanent >= 1, non_expired_terminal >= 2 }` without mutating DB or disk.
- **`dryRun: false` (`batchSize: 5`, `retainHistoryFiles: 0`):** Deleted exact `14` expired terminal DB rows across `3` bounded batches (`5 + 5 + 4`), pruned all `12` history files (`retainHistoryFiles: 0` bug resolved), and preserved all `4` protected rows (`recent_pub`, `null_exp`, `exp_pending`, `exp_failed`).

## 3. Bounded Workload & Query Plan Measurements (`explore_india_phase5_test`)
- **`EXPLAIN` Poll Query (`pending` + `next_retry_at` + `ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED`):** `possible_keys: idx_outbox_poll, idx_outbox_expires` (on 51 rows MySQL optimizer chose `PRIMARY` scan `rows=51, filtered=98.04`).
- **`EXPLAIN` Retention Delete (`LIMIT 20`):** `type: range`, `possible_keys: idx_outbox_poll, idx_outbox_db_created, idx_outbox_expires`, `key: idx_outbox_poll`, `rows: 3`, `filtered: 100`.
- **50-Event Flush Benchmark:** `scannedCount=50`, `publishedCount=50` in **`1,195.2 ms`**.
- **50-Row Bounded Cleanup Benchmark (`batchSize=20`):** `deletedDbRows=50`, `batchesExecuted=3`, `prunedDiskFiles=50` in **`176.36 ms`**.
- *Note:* Live database `explore_india` has `0` outbox rows (`live_has_outbox = 0`) and was never targeted for cleanup or benchmarks.
