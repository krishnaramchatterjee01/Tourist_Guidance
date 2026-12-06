-- ============================================================
-- Explore India — Rollback Procedure for Migration 005
-- Cleanly removes Purulia enrichment tables & columns without touching
-- pre-existing states, districts, tourist_places, or CIMS core rows.
-- Ensure database backup exists before executing in any live environment.
-- ============================================================

-- 1. Remove Stage B Purulia newly inserted tourist places if rolling back pilot data:
--    (Preserves original core tourist places id 78..81 by keeping original source_id rows)
-- DELETE FROM tourist_places
--  WHERE district_id = (SELECT id FROM districts WHERE slug = 'purulia' LIMIT 1)
--    AND id NOT IN (78, 79, 80, 81);

-- 2. Drop new relational child & registry tables
DROP TABLE IF EXISTS tourist_place_sources;
DROP TABLE IF EXISTS tourist_place_accommodations;
DROP TABLE IF EXISTS accommodations;

-- 3. Ensure fk_places_district exists independently before dropping composite Migration 005 indexes
--    (InnoDB silently swaps implicit FK indexes to idx_places_pub_status when Migration 005 adds it)
SET @has_fk_idx := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME = 'tourist_places'
     AND INDEX_NAME = 'fk_places_district'
);
SET @sql_add_fk := IF(@has_fk_idx = 0, 'ALTER TABLE tourist_places ADD INDEX fk_places_district (district_id)', 'SELECT 1');
PREPARE stmt_add_fk FROM @sql_add_fk;
EXECUTE stmt_add_fk;
DEALLOCATE PREPARE stmt_add_fk;

-- 4. Drop Migration 005 indexes and columns on tourist_places
ALTER TABLE tourist_places
  DROP INDEX idx_places_pub_status,
  DROP INDEX idx_places_offbeat,
  DROP INDEX idx_places_top_rated,
  DROP INDEX idx_places_block,
  DROP COLUMN verification_metadata_json,
  DROP COLUMN budget_info_json,
  DROP COLUMN safety_notes,
  DROP COLUMN accessibility_details_json,
  DROP COLUMN transport_info_json,
  DROP COLUMN visitor_info_json,
  DROP COLUMN nearby_attractions_json,
  DROP COLUMN local_food_culture,
  DROP COLUMN things_to_do,
  DROP COLUMN local_legends,
  DROP COLUMN cultural_natural_significance,
  DROP COLUMN history_text,
  DROP COLUMN about_text,
  DROP COLUMN decision_reason,
  DROP COLUMN publication_status,
  DROP COLUMN travel_advisory_status,
  DROP COLUMN public_access_status,
  DROP COLUMN physical_accessibility,
  DROP COLUMN directions_enabled,
  DROP COLUMN google_place_id,
  DROP COLUMN map_verification_status,
  DROP COLUMN longitude,
  DROP COLUMN latitude,
  DROP COLUMN rating_last_checked,
  DROP COLUMN rating_review_count,
  DROP COLUMN rating_source,
  DROP COLUMN rating_scale,
  DROP COLUMN rating_value,
  DROP COLUMN is_top_rated,
  DROP COLUMN is_offbeat,
  DROP COLUMN is_popular,
  DROP COLUMN secondary_categories,
  DROP COLUMN parent_place_slug,
  DROP COLUMN nearest_town_village,
  DROP COLUMN administrative_block,
  DROP COLUMN alternative_names,
  DROP COLUMN bengali_name;

-- 4. Drop Migration 005 column on districts
ALTER TABLE districts
  DROP COLUMN about_description;

-- 5. Remove migration record
DELETE FROM schema_migrations WHERE version = '005_purulia_pilot_enrichment.sql';
