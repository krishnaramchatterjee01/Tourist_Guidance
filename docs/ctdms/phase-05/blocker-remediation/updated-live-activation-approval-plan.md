# Updated Live Activation & Rollout Approval Plan

**Current Gate:** `PHASE_05_BLOCKERS_RESOLVED_AWAITING_OWNER_APPROVAL`  
**Important:** No live `explore_india` mutations, account creations, migrations, or production switches have been executed yet. All steps below require explicit owner approval before execution.

## Step 1 — Pre-Activation Live Snapshot & Integrity Baseline
1. Confirm zero uncommitted surprises and capture a fresh `mysqldump` backup of `explore_india` with size and SHA-256 checksum (superseding or supplementing `backend/database/backups/explore_india_pre_activation_20261213.sql`).
2. Capture pre-activation row counts and `BIT_XOR(CRC32(...))` checksums via `mysql-readonly` MCP.

## Step 2 — Apply Migration 010 on `explore_india`
1. Verify `schema_migrations` currently has `9` (`001..009`) and `cache_invalidation_outbox` does not yet exist (`live_has_outbox = 0`).
2. Execute Migration `010_ctdms_cache_invalidation_outbox.sql` using privileged migration credentials (`explore_migrator` or owner admin) during a brief maintenance window.
3. Verify `schema_migrations = 10` and `cache_invalidation_outbox` table + indexes exist. Keep `backend/database/rollbacks/phase-05/010_ctdms_cache_invalidation_outbox_rollback.sql` ready.

## Step 3 — Provision Least-Privilege MySQL Accounts (DEC-03 / BLK-03)
1. Inject strong distinct generated passwords into `backend/database/security/phase05_privilege_separation.template.sql` outside Git.
2. Create `explore_api_runtime`, `explore_cims_admin`, `explore_ctdms_importer`, `explore_ctdms_rollback`, and `explore_migrator` scoped to `explore_india.*`.
3. Verify `SHOW GRANTS` for every role and confirm `mcp_readonly` remains strictly `USAGE + SELECT`.

## Step 4 — Optional Owner-Approved Data Hygiene (23-Row Purulia Directions Reconciliation)
- Separately authorize and run (or defer) the 23-row Purulia `directions_enabled` reconciliation on `map_search_only` rows (`purulia_directions_mismatches = 23`), backed by transactional outbox invalidation.

## Step 5 — Staged Service Activation (`public_api` + `cims_worker`)
1. Start **`public_api`** (`backend/src/server.js`) with `APP_ROLE=public_api`, `DB_USER=explore_api_runtime`, `ENABLE_READ_CACHE=true`, `CSP_MODE=report-only` initially, `DISABLE_CIMS_SCHEDULER=true`, `DISABLE_CIMS_BACKGROUND_RECOVERY=true`.
2. Start standalone **`cims_worker`** (`backend/src/cimsWorker.js`) with `APP_ROLE=cims_worker`, `CIMS_PORT=5001`, explicit `CIMS_DB_USER=explore_cims_admin`, and `CIMS_ADMIN_KEY`.
3. Verify `/api/ready` on both services, confirm `/api/admin/*` returns `503 CIMS_SEPARATED_PROCESS_REQUIRED` on `public_api`, verify zero CSP violation reports during bake-in, then graduate `CSP_MODE` to `enforce`.
4. Smoke-test cross-process outbox invalidation (`cims_worker` mutation -> `cache_invalidation_outbox` -> `public_api` cache refresh).

## Step 6 — Immediate Rollback Procedure
- Flip `ENABLE_READ_CACHE=false`, `CSP_MODE=report-only`, `DISABLE_CIMS_SCHEDULER=true`, or revert to prior service config without needing destructive database changes; apply `010_ctdms_cache_invalidation_outbox_rollback.sql` only if retiring Migration 010 entirely.
