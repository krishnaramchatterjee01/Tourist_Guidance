# Stage 04 — Outbox Retention, Safe Cleanup & Performance Verification

## 1. Consumer-Aware Fail-Closed Guard & Architectural Blocker (`S4-FIX-09`)
- **Pre-Commit Publish Anchoring (`Checkpoint J`):** `dispatchOutboxRow()` extends `expires_at` at `published` transition (`GREATEST(COALESCE(expires_at, NOW()), DATE_ADD(NOW(), INTERVAL ? HOUR))`) so pre-commit delays never shrink post-publish retention (repaired stale 1h pre-commit expiry -> `>= 167h` remaining post-publish).
- **Fail-Closed Default (`Checkpoint J`, `Stage 04D`):** Calling `cleanupOutboxAndHandoffArtifacts()` without `consumerCheckpoints` or explicit `allowUnverifiedTimeRetention: true` fails closed (`blockedByUnverifiedConsumerCoverage: true`, `blockerReason: 'MIGRATION_010_NO_DURABLE_GLOBAL_CONSUMER_ACK'`, `deletedDbRows: 0`, `prunedDiskFiles: 0`), preventing `'published'` (producer publication) or a single local checkpoint from being treated as global consumer acknowledgement.
- **Supplied Checkpoint Watermark & Bounded `dryRun` Parity (`Checkpoint J`):** Candidate filtering pushes `minWatermarkId` and `protectedGapRanges` directly into MySQL `ORDER BY expires_at ASC, id ASC LIMIT ?`, preserving lagging consumer rows & disk files (`protectedByConsumerWatermarkCount >= 3`) and ensuring `dryRun: true` `wouldDeleteDbRows` matches bounded `safeBatchSize * safeMaxBatches` deletion eligibility (`1 === 1`).
- **Architectural Blocker (Migration 011 Required):** Autonomous cluster-wide verification of all live and offline consumers requires a durable per-consumer registry/watermark table and narrow `INSERT/UPDATE` grants for `public_api` on that new table.

## 2. Configuration Bounds & Timing Clarification (`Checkpoint M`, `S4-FIX-12`)
- **Configuration Validation:** `resolveOutboxOperationalConfig()` + `validateRuntimeConfiguration()` enforce bounded integers and cross-parameter invariants (`gapRetentionMs <= lateGapRetentionMs <= outboxRetentionHours * 3,600,000`, `pollIntervalMs <= lateGapRetentionMs`, `reconcileMaxRangesPerPoll` in `1..50`, `queryLimit` in `1..200`), rejecting invalid/negative/overflowing inputs with `CONFIG_VALIDATION_ERROR` / `OUTBOX_CONFIG_ERROR`.
- **Operational SLA Clarifications:**
  - Any previously cited "40-second" Tier-2 cycle (`ceil(200 / 10) * 2000 ms`) is strictly a nominal arithmetic estimate when `200` ranges exist under healthy `2s` polling without DB contention or `LIMIT` pagination — **not** an unconditional worst-case latency guarantee.
  - Internal `BoundedReadCache` `30s–60s` TTL bounds in-memory staleness only when cache bypass isn't triggered; it does **not** prove historical event delivery or purge external browser/CDN caches (`governed by Cache-Control / ENABLE_READ_CACHE`).

## 3. Latest `EXPLAIN` Plans & Bounded Workload Benchmarks (`explore_india_phase5_test`)
- **`EXPLAIN` Poll / Gap / Cleanup Plans (`Stage 04E`):** Confirmed `possible_keys: idx_outbox_poll` and `idx_outbox_expires` under InnoDB indexes.
- **50-Event Flush Benchmark (`bench50Flush`):** `50 / 50` published in **`855.21 ms`**.
- **50-Row Bounded Cleanup Benchmark (`bench50Cleanup`, 3 batches of 20):** `50` rows deleted in **`81.17 ms`**.
- **Sparse Late-Commit Benchmark (`benchSparseLate`: 200 rolled-back holes + 500 forward rows + 120s late commit):** `500` forward rows processed in **`94.69 ms`**; `1` late commit recovered (`reconciledLateCount: 1`) in **`16.74 ms`**.
