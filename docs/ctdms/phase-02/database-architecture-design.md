# CTDMS Phase 2 — Database Architecture Design (Non-Executable Reference)

> **NOTE:** All SQL blocks below are **non-executable architectural design examples only**. Zero DDL or database writes are executed during Phase 2.

## 1. Index Architecture & Strategy Comparison (`REC-01`, `REC-08`, `REC-10`)
### Problem Root Cause
Current `entity_images` defines `idx_entity_lookup (entity_type, state_id, district_id, place_id, is_active, image_role)`. Because `DistrictModel` filters by `(entity_type = 'tourist_place', place_id = p.id, is_active = TRUE, image_role = ...)` without `state_id`, InnoDB cannot traverse past `entity_type` in `idx_entity_lookup` and falls back to `fk_entity_images_place (place_id)` (`17 × 17` multiplicative join estimation on Darjeeling = `23,690` rows, `query_cost: 17,603.99`).

### Strategy Comparison
- **Option A — Reorder `idx_entity_lookup` into 3 Predicate-Specific Composite Indexes (RECOMMENDED):**
  - Keep existing FK indexes intact (`fk_entity_images_state`, `fk_entity_images_district`, `fk_entity_images_place` are required by MySQL InnoDB FKs unless covered by leftmost prefix).
  - Add targeted covering lookup indexes:
    - `idx_ei_place_lookup (entity_type, place_id, is_active, image_role, image_id)`
    - `idx_ei_district_lookup (entity_type, district_id, is_active, image_role, image_id)`
    - `idx_ei_state_lookup (entity_type, state_id, is_active, image_role, image_id)`
  - *Tradeoff:* Slight write overhead on bulk CIMS inserts (`~3` extra small secondary trees), negligible vs read volume; turns `image_id` lookup into covering index access!
- **Option B — Single Conditional Subquery / Window CTE Replacing Dual JOINs:**
  - Replace two `entity_images` joins (`ei` + `eib`) with one correlated/grouped join per entity batch. Can be combined cleanly with Option A if `EXPLAIN` still shows backup fan-out.
- **Listing Sort Index (`REC-08`):**
  - Add `idx_places_district_list (district_id, publication_status, is_popular, display_order, name(100))` (using prefix on `name` if row key size exceeds limit, or keeping `name` VARCHAR length within InnoDB 3072-byte limit) so `WHERE district_id = ? AND publication_status IN (...) ORDER BY is_popular DESC, display_order ASC, name ASC` avoids or minimizes `Using filesort`.
- **Redundant Index Cleanup (`REC-10`):**
  - `states` currently defines both `UNIQUE KEY slug (slug)` and `KEY idx_states_slug (slug)`. Schedule dropping `idx_states_slug` after verifying zero query hints reference its name.

### Non-Executable Example DDL (Phase 3 Design Reference)
```sql
-- Design example only (DO NOT EXECUTE in Phase 2)
-- 1. Predicate-aligned CIMS lookup indexes on entity_images
ALTER TABLE entity_images
  ADD INDEX idx_ei_place_lookup (entity_type, place_id, is_active, image_role, image_id),
  ADD INDEX idx_ei_district_lookup (entity_type, district_id, is_active, image_role, image_id),
  ADD INDEX idx_ei_state_lookup (entity_type, state_id, is_active, image_role, image_id);

-- 2. Tourist places listing filter + sort alignment
ALTER TABLE tourist_places
  ADD INDEX idx_places_district_list (district_id, publication_status, is_popular, display_order, name);

-- 3. Remove duplicate index on states.slug (retaining UNIQUE constraint)
ALTER TABLE states DROP INDEX idx_states_slug;
```

## 2. Foreign Keys, Cross-District Identity & Soft-Archive Rules (`REC-04`)
- **FK Policy Analysis:**
  - Currently `fk_places_district` and `fk_places_state` use `ON DELETE SET NULL`, whereas `fk_acc_district` and `fk_entity_images_place` use `ON DELETE CASCADE`.
  - **CTDMS Policy:** Transition administrative parent FKs (`districts.state_id`, `tourist_places.district_id`, `tourist_places.state_id`, `accommodations.district_id`) to `ON DELETE RESTRICT` + explicit `publication_status = 'archived'` soft-archival for deprecated spots so administrative reorganization can never silently orphan places or wipe hotels/images.
- **Cross-District Uniqueness & Stable Identifiers:**
  - Keep `uk_places_source (source_id)` globally unique (`<state-slug>-<district-slug>-<place-slug>`).
  - Add or enforce district-scoped slug uniqueness `(district_id, slug)` (and global URL slug lookup compatibility check across `GET /api/places/:slug` so legacy flat `/places/:spotSlug` routes remain unambiguous!).
- **Hot/Cold Data Separation (`REC-08`):**
  - Short-term (Phase 3–5): Enforce explicit column lists in SQL models (`SELECT p.id, p.source_id, ...`) instead of `SELECT p.*`, leaving the 55-column `tourist_places` table untouched to avoid breaking existing importers.
  - Long-term (Post-Batch 01 / Nationwide Scale): Split heavy narrative + provenance JSON columns (`history_text`, `verification_metadata_json`, `budget_info_json`) into a 1:1 `tourist_place_details` table keyed on `place_id` only if `tourist_places` row-width impacts `innodb_buffer_pool_size` hit ratio.

## 3. MySQL DDL Safety & Maintenance Considerations
- MySQL DDL statements (`ALTER TABLE`, `CREATE INDEX`, `DROP INDEX`) trigger **implicit commits** and cannot be rolled back inside a `START TRANSACTION` block.
- Every schema migration must be paired with an explicit reverse DDL file (`DROP INDEX ...` / `ADD INDEX ...`), `ALGORITHM=INPLACE, LOCK=NONE` compatibility verification where supported by InnoDB, pre-execution `mysqldump`, and post-DDL `ANALYZE TABLE` + `EXPLAIN` verification.
