# Phase 2 Database Pre-Change Snapshot & Rollback Procedure

- **Captured:** `2026-12-30` via `mysql-readonly` (no credentials stored).
- **Live DB Status During This Run:** **ZERO DML/DDL writes were executed** because sanctioned write credentials (`explore_ctdms_importer` / `explore_cims_admin`) are not present in this environment.
- **If an owner subsequently executes the 4 sub-batches and 10 HQ updates:**
  1. Each sub-batch runs inside an explicit InnoDB `START TRANSACTION` ... `COMMIT` / `ROLLBACK` block using deterministic `source_id = 'pi-rec-<slug>'`.
  2. Roll back any single batch strictly by `DELETE FROM tourist_place_sources WHERE place_id IN (SELECT id FROM tourist_places WHERE source_id LIKE 'pi-rec-%' AND ...)` followed by `DELETE FROM tourist_places WHERE source_id IN (...)` under owner-authorized `explore_ctdms_rollback`.
  3. Roll back any HQ update using the exact prior `headquarters` values recorded in `prechange_snapshot.json` with `WHERE id = ? AND headquarters = <new_hq>`.
  4. Never run `TRUNCATE`, `DROP`, or broad `DELETE`. Never touch `tourist_places.id = 143` or `districts.id = 50`.
