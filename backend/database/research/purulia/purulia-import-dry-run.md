# Purulia Pilot — Stage A Database Migration & Dry-Run Report

**Target Database Audited (Read-Only):** `explore_india` (`Purulia district id: 21`, `state_id: 28` = `west-bengal`)  
**Isolated Execution Verified On:** `explore_india_cims_test` (`cims_test_user`, rolled back cleanly post-test)  
**Dry-Run Execution Date:** `2026-12-06`

---

## 1. Proposed Schema Changes ([005_purulia_pilot_enrichment.sql](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/migrations/005_purulia_pilot_enrichment.sql))
Reuses existing `states`, `districts`, `tourist_places`, `images`, and `entity_images` without breaking backward compatibility on unmigrated deployments:
- **`districts`**: adds `about_description TEXT NULL` for reusable District Landing overview copy.
- **`tourist_places`**: adds `bengali_name`, `alternative_names (JSON)`, `administrative_block`, `nearest_town_village`, `parent_place_slug`, `secondary_categories (JSON)`, `is_popular`, `is_offbeat`, `is_top_rated`, rating provenance fields (`rating_value`, `rating_scale`, `rating_source`, `rating_review_count`, `rating_last_checked`), geo verification fields (`latitude`, `longitude`, `map_verification_status ENUM`, `google_place_id`, `directions_enabled`), separated classification enums (`physical_accessibility`, `public_access_status`, `travel_advisory_status`, `publication_status`), `decision_reason`, rich detail text & structured JSON columns (`about_text`, `history_text`, `cultural_natural_significance`, `local_legends`, `things_to_do`, `local_food_culture`, `nearby_attractions_json`, `visitor_info_json`, `transport_info_json`, `accessibility_details_json`, `safety_notes`, `budget_info_json`, `verification_metadata_json`), plus composite indexes.
- **New Tables**:
  1. `accommodations`: reusable zone- and district-linked stay registry (`UNIQUE source_id`).
  2. `tourist_place_accommodations`: many-to-many join (`UNIQUE(place_id, accommodation_id)`).
  3. `tourist_place_sources`: normalized citation & limitation registry per spot (`FOREIGN KEY place_id`).

## 2. Dry-Run Diff Against Live `explore_india` (0 Writes Performed)
Executed via `node backend/scripts/importPuruliaPilot.js --dry-run`:
- **Existing Purulia Records in `explore_india`**: `4`
  1. `id: 78` (`Ayodhya Hills (Ajodhya Hills)`) -> **UPDATE** (enrich with verified coords, Bengali name, block, safety/advisories, accommodations, sources; preserves existing CIMS primary photo `#2556`).
  2. `id: 79` (`Garhpanchkot Ruins & Panchet Dam`) -> **UPDATE** (canonicalized as `"Garh Panchakot Fort & Temples"` keeping `slug: garhpanchkot-ruins-panchet-dam` so existing links stay valid; Panchet Hill & Dam separated into its own distinct row!).
  3. `id: 80` (`Joychandi Pahar`) -> **UPDATE** (enrich with ~520 stair accessibility, climbing advisory, rail station `JOC`, verified coords; preserves existing CIMS photo `#2557`).
  4. `id: 81` (`Muruguma Dam & Lake`) -> **UPDATE** (enrich with Jhalda II block, `Kotshila`/`Jhalda` rail access, Murguma homestays; preserves existing CIMS photo `#1718`).
- **Proposed New `tourist_places` Rows**: `80` (`64` published across Popular/Offbeat/Informational + `16` `pending_verification` kept unpublished in public queries).
- **Excluded Rejected Audit Rows**: `3` (`khandarani-lake-rejected`, `doltala-rejected`, `baghmundi-gateway-merged` — never inserted into public listings).
- **Accommodations Upsert**: `19` stays in `accommodations` + spot links.
- **Sources Registered**: `11` verified publishers mapped per spot.
- **New CIMS Mappings**: Up to `24` verified Wikimedia Commons image records (`images` + `entity_images`, never overwriting active existing verified mappings on `78..81`).

## 3. Backup & Rollback Procedure (Mandatory Before Stage B)
1. **Before running any DDL in Stage B** (MySQL `ALTER TABLE` / `CREATE TABLE` implicitly commits open transactions):
   ```powershell
   mysqldump -u root -p --single-transaction --routines --triggers explore_india > explore_india_pre_purulia_stage_b_backup.sql
   ```
2. **Idempotent Execution Order (Stage B Only After Approval)**:
   - Run Migration `005_purulia_pilot_enrichment.sql` against `explore_india`.
   - Run `node backend/scripts/importPuruliaPilot.js --apply --database=explore_india --confirm-target=explore_india`.
   - Re-run `--apply` once more to verify `addedPlaces: 0` idempotency.
3. **Rollback**:
   - Execute [005_purulia_pilot_enrichment_rollback.sql](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/rollbacks/005_purulia_pilot_enrichment_rollback.sql) (or restore full `mysqldump` snapshot) to cleanly revert schema & child tables while preserving `id 78..81` and all other Indian states/districts.
