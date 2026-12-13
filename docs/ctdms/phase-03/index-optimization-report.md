# CTDMS Phase 3 — Index Optimization Report (`REC-01`, `REC-08`, `REC-10`)

## 1. Resolving `display_order` vs `image_id` in CIMS Lookup Indexes (`006_ctdms_cims_lookup_indexes.sql`)
- **Design Discrepancy Resolved:** Phase 1 suggested `display_order` at position 5 while Phase 2 proposed `image_id`.
- **Verification Against Models:** All hot API queries (`StateModel`, `DistrictModel`, `PlaceModel`, `CollectionModel`) filter `WHERE ei.entity_type = ? AND ei.<fk_id> = ? AND ei.image_role = <'primary'|'backup'|'hero'> AND ei.is_active = TRUE` without `ORDER BY ei.display_order` (joining `images` on `ei.image_id`). Only admin/internal `ImageService.getEntityImages` sorts by `ei.display_order` (`0` duplicate active primary rows exist).
- **Selected Indexes (`idx_ei_*`):**
  - `idx_ei_place_lookup (entity_type, place_id, is_active, image_role, image_id)`
  - `idx_ei_district_lookup (entity_type, district_id, is_active, image_role, image_id)`
  - `idx_ei_state_lookup (entity_type, state_id, is_active, image_role, image_id)`
- **Observed `EXPLAIN ANALYZE` Proof:** Putting `image_id` at position 5 turned ALL `StateModel`, `DistrictModel`, and `PlaceModel` `entity_images` lookups into **`Covering index lookup`** (`using_index: true`), completely eliminating `entity_images` clustered table reads while preserving `fk_entity_images_*` and `idx_entity_lookup`.
- **Documented Remaining Join Note:** Notice `StateModel.getAll()` still runs 3 separate `entity_images` LEFT JOINs (`primary` + `backup` + `hero`), leaving an optimizer estimate of `462,576.28` (`-98.0%` from `23,201,623.99`!) even though actual execution takes `~2.01 ms`. Eliminating multi-join amplification further belongs cleanly to Phase 5 query/DTO consolidation (outside Phase 3 scope).

## 2. District Listing Index Selection (`007_ctdms_district_listing_indexes.sql`)
- **Comparison Tested Live in Isolated DB:**
  - Candidate A: `idx_places_district_list (district_id, is_popular DESC, display_order ASC, name ASC)` -> `query_cost: 2,333.78`, **`using_filesort: false`**, full `VARCHAR(150)` `name` (`~612 B << 3,072 B` InnoDB limit; zero alphabetical truncation!).
  - Candidate B (tested alongside A): `(district_id, publication_status, is_popular DESC, display_order ASC, name ASC)` -> Because `COALESCE(p.publication_status, 'publishable') IN (...)` matches 3 active statuses, MySQL optimizer still chose Candidate A (`cost: 2,333.78`, `filesort: false`) over Candidate B (`2,335.16`)!
- **Decision:** Standardized `007_` on `(district_id, is_popular DESC, display_order ASC, name ASC)`.

## 3. Redundant Index Cleanup (`008_ctdms_redundant_index_cleanup.sql`)
- Verified `states` held both `UNIQUE KEY slug (slug)` and `KEY idx_states_slug (slug)`. Code search confirmed `0` index hints (`USE INDEX`/`FORCE INDEX`) and `0` FKs referencing `idx_states_slug`. Dropping `idx_states_slug` reclaimed `16,384` bytes with zero plan degradation (`UNIQUE KEY slug` handles all `states.slug` lookups).

## 4. Storage Overhead Summary (`explore_india_phase3_test`)
- `entity_images`: `425,984 B -> 688,128 B` (`+262,144 B`)
- `tourist_places`: `180,224 B -> 196,608 B` (`+16,384 B`)
- `states`: `65,536 B -> 49,152 B` (`-16,384 B`)
- **Net Index Storage Delta:** **`+262,144 bytes (+256 KB)`**.
