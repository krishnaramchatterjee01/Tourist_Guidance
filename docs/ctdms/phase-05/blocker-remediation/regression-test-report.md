# Regression Test & Build Report (Stage R6)

**Status:** PASS (All automated suites and production frontend build passed with 0 failures, 0 skips)  
**Target Database for Backend Tests:** Isolated `explore_india_phase5_test` (zero writes to live `explore_india`)

## 1. Backend Full Test Suite

- **Command:** `DB_NAME=explore_india_phase5_test NODE_ENV=test DISABLE_CIMS_SCHEDULER=true DISABLE_CIMS_BACKGROUND_RECOVERY=true npm --prefix backend test`
- **Result:** **`296 / 296 PASS`** across **`52` suites** (`0` failed, `0` skipped, exit code `0`, duration `218,510.89 ms`).
- **Includes New Remediation Suite:** `backend/tests/integration/ctdmsPhase5Blockers.test.js` (`4 / 4` composite test groups covering Stage R5 safe startup config validation, Stage R2 10-scenario transactional outbox & fault injection matrix, Stage R3 cross-process scoped rollback invalidation, and Stage R4 real MySQL restricted least-privilege accounts across `public_api` + `cims_worker` + CTDMS roles).

## 2. Frontend Test Suite

- **Command:** `frontend/tests/*.test.mjs`
- **Result:** **`35 / 35 PASS`** across **`5` suites** (`0` failed, `0` skipped, exit code `0`, duration `1,718.48 ms`).

## 3. Frontend Production Build

- **Command:** `npm --prefix frontend run build`
- **Result:** **PASS** (`vite v6.4.6`, `68 modules transformed`, `26.59 s`, exit code `0`).

## 4. Isolated Migration 010 Apply / Rollback / Re-Apply Cycle

- Verified on `explore_india_phase5_test` ONLY:
  1. Forward apply of `010_ctdms_cache_invalidation_outbox.sql`: `schema_migrations = 10`, `cache_invalidation_outbox` created.
  2. Rollback via `010_ctdms_cache_invalidation_outbox_rollback.sql`: `hasOutbox: false`, `schema_migrations = 9`.
  3. Idempotent re-apply via `backend/database/migrations/migrate.js`: exit code `0`, `schema_migrations = 10` (confirmed post-test `isolatedTpCount: 297, isolatedMigCount: 10, statusRows: [{"delivery_status":"published","cnt":2}]`).
  4. Live `explore_india` remained completely untouched (`schema_migrations = 9`, `live_has_outbox = 0`).
