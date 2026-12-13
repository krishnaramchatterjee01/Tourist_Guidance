# CTDMS Phase 3 — Targeted Database Preflight Report

- **Timestamp:** `2026-12-13`
- **Database Verified:** `explore_india` (MySQL `8.0.46`, `InnoDB`, `utf8mb4_unicode_ci`) via `mcp_readonly@127.0.0.1`
- **Git Verification:** Current branch `mcp-and-ctdims-integration` at HEAD `64b4cc6` (`CTDMS Phase 2 completedn successful`), ancestor of `0ee7e06` (`CTDMS Phase 1 completed...` reported during earlier `mcp-setup` branch). Working tree held only untracked `docs/ctdms/` prior to Phase 3 writes; `.gitignore` L22 ignores `backend/database/backups/`. Zero branch switches or commits performed.

## 1. Live Row Counts vs Phase 1 Baseline (100% Match)
| Metric | Phase 1 Historical | Phase 3 Verified Live |
|---|---:|---:|
| `states` | 36 | **36** |
| `districts` | 784 | **784** |
| `tourist_places` | 297 | **297** |
| `accommodations` | 53 | **53** (`12` with `image_url`) |
| `tourist_place_accommodations` | 269 | **269** |
| `images` | 2,656 | **2,656** |
| `entity_images` (Total / Active) | 3,151 / 1,847 | **3,151 / 1,847** |
| Darjeeling / Purulia places | 78 / 56 | **78 / 56** |
| Routines / Triggers / Events | — | **0 / 0 / 0** |

## 2. Migration Runner & Pre-Existing Risk Catch
- `schema_migrations` records all 5 applied migrations (`001`–`005`).
- **`migrate.js` Discovery Hazard:** `backend/database/migrations/migrate.js` auto-executes EVERY `.sql` file in `backend/database/migrations/` alphabetically; rollback SQLs MUST therefore be stored cleanly in `backend/database/rollbacks/phase-03/`.
- **`USE explore_india;` Hazard:** `002_centralized_image_system.sql` L7 contains `USE explore_india;` (`001` and `005` do not). All new `006_`–`009_` migrations omit `USE <db>` so isolated databases stay strictly isolated.

## 3. Baseline Integrity & Optimizer Evidence (`Before`)
- **Integrity (`0` defects):** `dup_dist_slugs: 0`, `dup_global_slugs: 0`, `dup_source_ids: 0`, `null_place_fks: 0`, `orphan_districts: 0`, `place_state_mismatch: 0`, `orphan_accs: 0`.
- **`StateModel.getAll()`:** `query_cost: 21,792,339.73`, `rows_produced: 15,416,453` (`idx_entity_lookup` used only `(entity_type, state_id)` across 3 joins + `Using filesort`).
- **`DistrictModel.getAttractionsFiltered(6)` (Darjeeling):** `query_cost: 17,603.99`, `rows_produced: 23,690` (`fk_entity_images_place` + `Using filesort`).
- **`DistrictModel.getAttractionsFiltered(21)` (Purulia):** `query_cost: 12,640.95`, `rows_produced: 17,008` (`fk_entity_images_place` + `Using filesort`).
- **`DistrictModel.getBySlug('west-bengal','darjeeling')`:** `query_cost: 1,638.22`, `rows_produced: 3,364` (`fk_entity_images_district`).
- **`PlaceModel.getById('batasia-loop-war-memorial')`:** `query_cost: 227.23`, `rows_produced: 303` (`fk_entity_images_place`).
