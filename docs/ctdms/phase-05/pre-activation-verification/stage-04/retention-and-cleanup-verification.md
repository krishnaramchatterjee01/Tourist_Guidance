# Stage 04 — Outbox Retention, Safe Cleanup & Performance Verification

## 1. Approved Retention Policy & Configuration
- **Retention Window (`DEFAULT_OUTBOX_RETENTION_HOURS`):** `168` hours (7 days) set at enqueue time via `expires_at = DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? HOUR)`.
- **Late-Commit Gap Retention Window (`DEFAULT_LATE_GAP_RETENTION_MS`):** `168` hours (`168 * 60 * 60 * 1000 ms = 604,800,000 ms`, configurable via `CTDMS_OUTBOX_LATE_GAP_RETENTION_MS`), aligned with the 7-day DB retention window so aging out-of-order commits remain recoverable across restarts until outbox retention expiry.
- **Cleanup Invocation:** Operator/maintenance-triggered via `cleanupOutboxAndHandoffArtifacts()` with `dryRun` preview support; **no silent background deletion cron** is enabled in application startup.

## 2. Retention Boundary, Active File Protection & Config Normalization (`Stage 04D`, `Checkpoints G–H`)
- **DB Retention Boundaries (`Stage 04D`):** Against `12` expired `'published'`, `1` expired `'acknowledged'`, `1` expired `'foreign_ignored'`, `1` future `'published'`, `1` `NULL`-expiry `'published'`, `1` expired `'pending'`, and `1` expired `'failed_permanent'` rows (`12` disk files):
  - `dryRun: true` (`batchSize: 5`, `retainHistoryFiles: 0`) returned `deletedDbRows: 0`, `wouldDeleteDbRows: 14`, `prunedDiskFiles: 0`, `wouldPruneDiskFiles: 12` with zero DB/disk mutations.
  - `dryRun: false` (`batchSize: 5`, `retainHistoryFiles: 0`) deleted `14` expired terminal rows across `3` bounded batches (`5 + 5 + 4`), pruned all `12` history files, and preserved all `4` protected rows.
- **Active/Unexpired Disk Artifact Protection & Input Guards (`Checkpoints G & H`):** Confirmed `cleanupOutboxAndHandoffArtifacts(..., { retainHistoryFiles: 0 })` protects handoff files belonging to active `'pending'` / `'failed_permanent'` or unexpired DB records (`protectedDiskFilesSkipped >= 1`), `resolvePositiveBoundedInt()` normalizes invalid/negative `batchSize` & `maxBatches` to safe bounded defaults (`500`, `20`), and concurrent `poolA`/`poolB` cleanup runs safely.

## 3. Latest `EXPLAIN` Plans & Bounded Workload Benchmarks (`explore_india_phase5_test`)
- **`EXPLAIN` Poll Query (`delivery_status = 'pending' ... FOR UPDATE SKIP LOCKED`):** `type: index`, `possible_keys: idx_outbox_poll, idx_outbox_expires`, `key: PRIMARY`, `rows: 51`, `Extra: Using where`.
- **`EXPLAIN` Consumer Gap/High-Water Query (`id > ? OR (id BETWEEN ? AND ?)`):** `type: range`, `possible_keys: PRIMARY, idx_outbox_poll, idx_outbox_expires`, `key: PRIMARY`, `rows: 51`, `Extra: Using where`.
- **`EXPLAIN` Retention Delete (`ORDER BY expires_at ASC, id ASC LIMIT 20`):** `type: range`, `possible_keys: idx_outbox_poll, idx_outbox_db_created, idx_outbox_expires`, `key: idx_outbox_poll`, `rows: 3`, `Extra: Using where; Using filesort`.
- **50-Event Flush Benchmark:** `50 / 50` published in **`760.64 ms`** (vs pre-correction `1,195.2 ms`).
- **50-Row Bounded Cleanup Benchmark (`batchSize=20`):** `50` rows deleted across `3` batches in **`178.11 ms`**.
- **Sparse Late-Commit Reconciliation Benchmark (`210` rolled-back holes + `500` forward rows + `120,000 ms` late commit):** `fwdProcessed: 500` in **`201.92 ms`**; late commit recovered (`lateRecovered: 1`, `reconciledLateCount: 1`) in **`4.46 ms`**.
- *Note:* Live database `explore_india` has `0` outbox rows (`live_has_outbox = 0`) and was never targeted for cleanup or benchmarks.
