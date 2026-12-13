# CTDMS Phase 3 — Migration & Rollback Execution Plan

## 1. Forward & Reverse File Inventory
- **Forward (`backend/database/migrations/`):** Zero hardcoded `USE <db>` statements; executed sequentially by `migrate.js`:
  1. `006_ctdms_cims_lookup_indexes.sql` (`ALTER TABLE entity_images ... ALGORITHM=INPLACE, LOCK=NONE`)
  2. `007_ctdms_district_listing_indexes.sql` (`ALTER TABLE tourist_places ... ALGORITHM=INPLACE, LOCK=NONE`)
  3. `008_ctdms_redundant_index_cleanup.sql` (`ALTER TABLE states DROP INDEX idx_states_slug, ALGORITHM=INPLACE, LOCK=NONE`)
  4. `009_ctdms_admin_fk_integrity.sql` (`ALTER TABLE districts / tourist_places / accommodations ... ALGORITHM=COPY, LOCK=SHARED`)
- **Reverse (`backend/database/rollbacks/phase-03/`):** Stored **outside** `migrations/` so `migrate.js` never runs them accidentally (`009_` -> `008_` -> `007_` -> `006_` rollback order + `DELETE FROM schema_migrations`).

## 2. MySQL DDL Locking, Implicit Commits & Failure Recovery
- **Implicit Commits:** MySQL DDL commits immediately before and after each `ALTER TABLE`. Do NOT rely on `START TRANSACTION` to revert DDL.
- **Locking Behavior:**
  - `006_`, `007_`, `008_`: Online `ALGORITHM=INPLACE, LOCK=NONE` (concurrent reads and writes permitted; will fail immediately rather than silently blocking if lock conflicts).
  - `009_`: `DROP FOREIGN KEY` runs inplace, while `ADD CONSTRAINT ... FOREIGN KEY` (without disabling `foreign_key_checks`) requires `ALGORITHM=COPY, LOCK=SHARED` (concurrent reads allowed; writes paused briefly for ~10 ms on small tables).
- **Partial Failure Recovery:** Tested cleanly by applying `006_` alone, simulating stop, and running `006_..._rollback.sql`, restoring exact baseline indexes (`partialRecoveryOk: true`). Live execution must check `SHOW CREATE TABLE` + `schema_migrations` after failure and roll back ONLY applied steps rather than blindly overwriting newer DB data with a full dump.
- **Credential Hygiene:** During live execution, use `MYSQL_PWD` or `--defaults-extra-file` instead of passing `--password=` on CLI arguments.
