# CTDMS Phase 3 — Mandatory Live Migration Approval Report

- **Approval Gate Status:** **`APPROVED_AND_EXECUTED`**
- **Target Live Database:** `explore_india` (`006_`–`009_` applied cleanly at `2026-12-13T14:41:03–04+05:30` / `09:11:03–04Z`)
- **Validated Backup Snapshot:** `backend/database/backups/explore_india_pre_phase03_20261213.sql` (`5,988,197` bytes, SHA-256 `bbb1e2c481a7b13d9a0ef4d5620154b10183a3612053156c3ad280c391c22b2e`, exit status `0`, `.gitignore`-protected).

## 1. Exact Proposed Forward SQL (`006_`–`009_`)
1. **[006_ctdms_cims_lookup_indexes.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/migrations/006_ctdms_cims_lookup_indexes.sql)** (`sha256: 024ca665...`):
   `ALTER TABLE entity_images ADD INDEX idx_ei_place_lookup (entity_type, place_id, is_active, image_role, image_id), ADD INDEX idx_ei_district_lookup (entity_type, district_id, is_active, image_role, image_id), ADD INDEX idx_ei_state_lookup (entity_type, state_id, is_active, image_role, image_id), ALGORITHM=INPLACE, LOCK=NONE;`
2. **[007_ctdms_district_listing_indexes.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/migrations/007_ctdms_district_listing_indexes.sql)** (`sha256: ac07f892...`):
   `ALTER TABLE tourist_places ADD INDEX idx_places_district_list (district_id, is_popular DESC, display_order ASC, name ASC), ALGORITHM=INPLACE, LOCK=NONE;`
3. **[008_ctdms_redundant_index_cleanup.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/migrations/008_ctdms_redundant_index_cleanup.sql)** (`sha256: 0dfeda39...`):
   `ALTER TABLE states DROP INDEX idx_states_slug, ALGORITHM=INPLACE, LOCK=NONE;`
4. **[009_ctdms_admin_fk_integrity.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/migrations/009_ctdms_admin_fk_integrity.sql)** (`sha256: 4b0565a1...`):
   Replaces `fk_districts_state`, `fk_places_state`, `fk_places_district`, `fk_acc_state`, and `fk_acc_district` cleanly with `ON DELETE RESTRICT ON UPDATE NO ACTION` (`ALGORITHM=COPY, LOCK=SHARED`).

## 2. Exact Reverse SQL (`backend/database/rollbacks/phase-03/`)
- [009_ctdms_admin_fk_integrity_rollback.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/rollbacks/phase-03/009_ctdms_admin_fk_integrity_rollback.sql) (restores `fk_districts_state` = `CASCADE`, `fk_places_*` = `SET NULL`, `fk_acc_*` = `CASCADE`)
- [008_ctdms_redundant_index_cleanup_rollback.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/rollbacks/phase-03/008_ctdms_redundant_index_cleanup_rollback.sql) (restores `idx_states_slug`)
- [007_ctdms_district_listing_indexes_rollback.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/rollbacks/phase-03/007_ctdms_district_listing_indexes_rollback.sql) (drops `idx_places_district_list`)
- [006_ctdms_cims_lookup_indexes_rollback.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/rollbacks/phase-03/006_ctdms_cims_lookup_indexes_rollback.sql) (drops `idx_ei_*`)
- *Verified in isolated DB:* `rollbackExactMatch: true`, `partialRecoveryOk: true`, `repeatabilityMatch: true`.

## 3. Isolated Before-and-After Performance & Storage Summary
| Query | Optimizer Cost Before -> After | Filesort Before -> After | Avg Time Before -> After | Key Change |
|---|---:|---|---|---|
| `darjeelingListing` (`78` rows) | `6,877.80 -> 2,333.78` | `true -> false` | `4.646 -> 2.242 ms` (`1.09 ms` server) | `idx_places_district_list` + Covering `idx_ei_place_lookup` |
| `puruliaListing` (`56` rows) | `4,939.95 -> 1,677.13` | `true -> false` | `3.286 -> 3.538 ms` (`1.64 ms` server) | `idx_places_district_list` + Covering `idx_ei_place_lookup` |
| `districtBySlug` (`1` row) | `1,244.40 -> 2.60` (`-99.8%`) | `false -> false` | `2.878 -> 1.770 ms` (`0.075 ms` server) | Covering `idx_ei_district_lookup` (`rows=1`) |
| `statesAll` (`36` rows) | `23,201,623.99 -> 462,576.28` (`-98.0%`) | `true -> true` | `4.076 -> 3.254 ms` (`2.01 ms` server) | Covering `idx_ei_state_lookup` |
| `placeById` (`1` row) | `89.03 -> 30.80` | `false -> false` | `1.331 -> 1.138 ms` (`0.086 ms` server) | Covering `idx_ei_place_lookup` |

- **Net Storage Delta:** `+262,144` bytes (`+256 KB` across `entity_images`, `tourist_places`, minus `16 KB` freed on `states`).
- **Automated Tests:** Backend `226/226 PASS`; Frontend `16/16 PASS`.

## 4. Operational Risks & Maintenance Requirements
- `009_` uses `ALGORITHM=COPY, LOCK=SHARED` (pauses writes briefly for `< 10 ms` on small tables, permits concurrent reads). Fresh `mysqldump` right before Stage 12 execution & pausing background jobs during maintenance window required.
- Note: [002_centralized_image_system.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/migrations/002_centralized_image_system.sql) L7 still contains legacy `USE explore_india;` (left unmodified per Phase 3 boundaries; new `006_`–`009_` omit `USE`).
- Account provisioning script ([phase03_privilege_separation.template.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/security/phase03_privilege_separation.template.sql)) requires separate credential injection & execution outside this gate.

## 5. Stage 12 Live Execution Record
- **Fresh Pre-Live Backup:** [explore_india_pre_stage12_live_20261213.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/backups/explore_india_pre_stage12_live_20261213.sql) (`5,987,967` bytes, exit `0`, SHA-256 `ef27137b7969f3ebb5996857b050dcc36c144c47bba2da91406a54eaa771a088`, `16` `CREATE TABLE` statements, `-- Dump completed` verified).
- **Pre-Live Write/Traffic Verification:** Zero active non-sleep DB processes, zero open `INNODB_TRX`, zero running `image_jobs` (`16` queued, `4` completed).
- **Sequential Live Application (`lock_wait_timeout = 5`, statement-level LIFO undo guard active):**
  - `006_ctdms_cims_lookup_indexes.sql`: `235 ms`
  - `007_ctdms_district_listing_indexes.sql`: `121 ms`
  - `008_ctdms_redundant_index_cleanup.sql`: `71 ms`
  - `009_ctdms_admin_fk_integrity.sql`: `974 ms` (`6` atomic `ALTER TABLE` statements)
- **Post-Live Read-Only Validation:** `schema_migrations = 9` (`001`–`009`), `0` integrity defects, exact row & sentinel parity (`36` states, `784` districts, `297` places, `78` Darjeeling, `56` Purulia, `53` accommodations with `12` images, `269` links, `2,656` images, `3,151` `entity_images`, `1,847` active), `13/13` GET API smoke checks PASS, `4/4` live Playwright frontend routes (`0` console errors), `16/16` frontend unit tests PASS, Vite production build PASS.
