# CTDMS Phase 2 — Migration, Backup & Rollback Strategy

## 1. MySQL DDL Implicit Commit Reality
In MySQL `8.0.46` (`InnoDB`), statements such as `ALTER TABLE ... ADD INDEX`, `DROP INDEX`, `ADD CONSTRAINT`, and `CREATE TABLE` trigger an **implicit commit** before and after execution. They **cannot** be rolled back by wrapping inside `START TRANSACTION` / `ROLLBACK`.

## 2. Mandatory Pre-Execution Safety Gates
Before ANY future Phase 3 DDL migration (`006_*.sql`+) or Phase 6 CTDMS data import runs against `explore_india`:
1. **Isolated Test Validation:** Run forward migration + reverse rollback script + automated backend test suite (`225` tests) against an isolated test database clone first.
2. **Full Logical Backup:** Create timestamped `mysqldump --single-transaction --routines --triggers explore_india > backend/database/backups/<milestone>-before.sql` and verify non-zero file size + table counts.
3. **Scoped Pre-Change Row Snapshot:** Export JSON pre-image of exact target rows (for data migrations) alongside a deterministic inverse SQL/Node rollback script.
4. **Explicit Owner Approval Gate:** Present exact dry-run diff + target IDs before invoking `--apply`.

## 3. Reverse Rollback Contracts
- **Schema Index Migrations (`006_ctdms_indexes.sql`):** Accompanied by `006_ctdms_indexes_rollback.sql` (`ALTER TABLE entity_images DROP INDEX idx_ei_place_lookup, ...; ALTER TABLE tourist_places DROP INDEX idx_places_district_list; ALTER TABLE states ADD INDEX idx_states_slug (slug);`). Preserves all existing FK indexes (`fk_entity_images_*`).
- **CTDMS Data Imports (Batch 01 / District Rollouts):** Executed inside single-district `START TRANSACTION` blocks; post-commit rollback uses pre-change JSON snapshots + inverse `UPDATE` / `DELETE` script (`is_active` restoration on `entity_images`, `image_url` restoration on `tourist_places` & `accommodations`).
- **Code / Config Changes (Caching, CSP, Pool Limits):** Controlled behind reversible configuration flags (`CSP_REPORT_ONLY=true`, `ENABLE_READ_CACHE=true`) so behavioral regressions revert cleanly without database changes.
