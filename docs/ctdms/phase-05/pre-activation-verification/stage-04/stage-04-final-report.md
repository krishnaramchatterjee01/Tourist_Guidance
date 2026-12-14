# Stage 04 Final Report — Outbox Recovery, Retry Reliability, Idempotency, Retention & Verification

**Verdict:** `STAGE_04_FINAL_VERIFICATION_PASS_AWAITING_MANUAL_GIT_CHECKPOINT`  
**Branch / Verified Base:** `mcp-and-ctdims-integration` @ `b471fe72779d335c02b3cb6cb86f9a79d0ef73cf` (`0` Git writes performed by AI)  
**Live Database (`explore_india`):** `EXACT_MATCH` (strictly read-only via `mysql-readonly` MCP)

---

## 1. Executive Summary & Scope Confirmation
Reviewed the authoritative Phase 5 documentation (`transactional-outbox-architecture.md`, `blk-02-remediation-report.md`, `Migration 010`, and Stages 01–03 reports) and verified that Stage 04 aligns strictly with Outbox Recovery, Retry Reliability, Duplicate/Concurrency Safety, and Bounded Retention without introducing schema changes or live writes.

## 2. Targeted Issues Resolved
1. **Concurrent Multi-Worker Race (`flushPendingOutbox`):** Replaced unlocked `SELECT` with checked-out transaction + InnoDB `FOR UPDATE SKIP LOCKED`, eliminating concurrent duplicate dispatch and update clobbering across independent pools (`6/6` emitted once across 2 workers).
2. **Skipped Out-of-Order Auto-Increment Commits (`consumePendingOutbox`):** Added bounded `pendingGapIds` (`60s` window, max `200` IDs) so lower IDs committed after higher IDs are recovered on subsequent polls without inflating `duplicateSkippedCount`.
3. **Permanent Quarantine & Tamper Guards (`dispatchOutboxRow`):** Enforced pre-disk SHA-256 `verifyHandoffEventIntegrity()` verification, refused automatic replay of `'failed_permanent'` rows, made `'published'`/`'acknowledged'` calls idempotent, added explicit `authorized=true` `replayFailedOutboxEvent()`, and distinguished `deliveryPhase='db_status_update_failed'`.
4. **Unbounded Retention `DELETE` & `retainHistoryFiles: 0` Bug (`cleanupOutboxAndHandoffArtifacts`):** Switched to bounded `ORDER BY expires_at ASC, id ASC LIMIT ?` batching (`batchSize=500`, `maxBatches=20`), added `dryRun` preview with preserved active/failed telemetry, and fixed numeric zero parsing for `retainHistoryFiles`.
5. **Safe Worker Retry Poller (`cimsWorker.js`):** Added `startOutboxRecoveryPoller()` / `stopOutboxRecoveryPoller()` strictly disabled under safe startup defaults and `NODE_ENV=test`.

## 3. Empirical Verification Summary
- **Stage 04 Suite:** `6 / 6 PASS` (`2,581.1622 ms`).
- **Sequential Isolated Integration (`7` suites):** `56 / 56 PASS` (`24,997.7072 ms`).
- **Full Backend Regression (`npm --prefix backend test`):** `319 / 319 PASS` (`56` suites, `158,889.7667 ms`).
- **Frontend Regression & Build:** `36 / 36 PASS` (`5` suites, `329.5742 ms`), `vite build PASS` (`1.15 s`).
- **Performance (Isolated `explore_india_phase5_test`):** 50-event flush in `1,195.2 ms`; 50-row bounded cleanup (3 batches of 20) in `176.36 ms`.
- **Security & DB Parity:** `secretHits: []` (`811` files scanned), `openPorts: []`, isolated schema denial (`ER_TABLEACCESS_DENIED_ERROR`), live `explore_india` `EXACT_MATCH` (`614005512 / 532641950 / 2875715394 / 187783795 / 1265831998 / 2592114722 / 59970218`, `purulia_directions_mismatches=23`), isolated DBs clean at pre-Stage-04 baseline (`stage04-%` remaining `= 0`).

## 4. Changed Files & Manual Git Checkpoint Plan
- **Modified (`4`):** `backend/src/ctdms/cacheInvalidationHandoff.js`, `backend/src/cache/invalidationConsumer.js`, `backend/src/cache/invalidationOutbox.js`, `backend/src/cimsWorker.js`.
- **Untracked (`9`):** `backend/tests/integration/stage04OutboxReliability.test.js`, plus the `8` files under `docs/ctdms/phase-05/pre-activation-verification/stage-04/`.
- **Excluded (Gitignored):** `backend/.env`, `backend/.env.test.local`, `backend/database/backups/`, `frontend/dist/`, logs.
- **Recommended Commit Message:** `fix: harden CTDMS Phase 5 Stage 4 outbox recovery, concurrency, retry and bounded retention`
- **Recommended Tag:** `ctdms-phase5-stage04-verified` (on new verified commit after manual push).
- **Stage 05 Readiness:** **READY** once owner completes manual Git checkpoint.
