-- Reverse Rollback 006: Remove predicate-aligned CIMS lookup indexes
-- Keep outside backend/database/migrations/ so migrate.js never auto-executes rollbacks.

ALTER TABLE entity_images
  DROP INDEX idx_ei_place_lookup,
  DROP INDEX idx_ei_district_lookup,
  DROP INDEX idx_ei_state_lookup,
  ALGORITHM=INPLACE,
  LOCK=NONE;
