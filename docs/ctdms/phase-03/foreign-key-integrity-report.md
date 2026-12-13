# CTDMS Phase 3 — Foreign-Key Integrity Report (`REC-04`)

## 1. Foreign-Key Inventory & Distinction (Administrative vs Ownership Cascades)
1. **Converted to `ON DELETE RESTRICT` (`009_ctdms_admin_fk_integrity.sql`):**
   - `districts.fk_districts_state` (`state_id -> states.id`): previously `CASCADE`
   - `tourist_places.fk_places_state` (`state_id -> states.id`): previously `SET NULL`
   - `tourist_places.fk_places_district` (`district_id -> districts.id`): previously `SET NULL`
   - `accommodations.fk_acc_state` (`state_id -> states.id`): previously `CASCADE`
   - `accommodations.fk_acc_district` (`district_id -> districts.id`): previously `CASCADE`
   - *Code Search Verified:* Zero `DELETE FROM states|districts|tourist_places|accommodations` workflows exist in `backend/src/` or `backend/tests/`.
2. **Intentionally Preserved Cascades / Link Rules:**
   - **CIMS Ownership:** `entity_images` (`fk_entity_images_state`, `_district`, `_place`, `_img`), `image_jobs`, `image_quality_assessments`, `image_verification_logs`, `image_replacement_history` (`CASCADE` on primary image; `SET NULL` on `new_image_id`).
   - **Junction / Attribution / Curations:** `tourist_place_accommodations` (`CASCADE`), `tourist_place_sources` (`CASCADE`), `collection_items.fk_col_items_collection` (`CASCADE`) & `fk_col_items_place` (`SET NULL`).

## 2. Integrity Verification (`0` Violations) & Isolated Enforcement Test
- Preflight verified: `0` null parent FKs, `0` orphan rows, `0` state mismatches, `0` duplicate sourceIds, `0` duplicate district slugs, `0` duplicate global place slugs.
- Tested cleanly inside `explore_india_phase3_test`:
  - `DELETE FROM states WHERE slug = "west-bengal"` -> blocked with **`ER_ROW_IS_REFERENCED_2`** (`fk_acc_state` / `ON DELETE RESTRICT`).
  - `DELETE FROM districts WHERE id = 6` -> blocked with **`ER_ROW_IS_REFERENCED_2`** (`fk_acc_district` / `ON DELETE RESTRICT`).
- Legacy seed IDs `3`, `34`, `35` and `publication_status` enum (`no 'archived' value added`) remain untouched per strict Phase 3 boundaries.
