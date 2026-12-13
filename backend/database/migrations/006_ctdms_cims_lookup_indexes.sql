-- ============================================================
-- CTDMS Phase 3 Migration 006: Predicate-Aligned CIMS Lookup Indexes (REC-01)
-- Preserves existing FK indexes (fk_entity_images_*) and idx_entity_lookup.
-- Does NOT hardcode `USE <db>` for safe isolated and target DB execution.
-- Online DDL: ALGORITHM=INPLACE, LOCK=NONE (fails cleanly if unsupported).
-- ============================================================

ALTER TABLE entity_images
  ADD INDEX idx_ei_place_lookup (entity_type, place_id, is_active, image_role, image_id),
  ADD INDEX idx_ei_district_lookup (entity_type, district_id, is_active, image_role, image_id),
  ADD INDEX idx_ei_state_lookup (entity_type, state_id, is_active, image_role, image_id),
  ALGORITHM=INPLACE,
  LOCK=NONE;
