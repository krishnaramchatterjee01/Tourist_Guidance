-- ============================================================
-- CTDMS Phase 3 Migration 007: District Listing Sort & Filter Index (REC-08)
-- Aligns with DistrictModel.getAttractionsFiltered ordering:
--   WHERE district_id = ? ... ORDER BY is_popular DESC, display_order ASC, name ASC
-- Full VARCHAR(150) name column fits comfortably inside InnoDB 3072-byte limit (~612 bytes).
-- ============================================================

ALTER TABLE tourist_places
  ADD INDEX idx_places_district_list (district_id, is_popular DESC, display_order ASC, name ASC),
  ALGORITHM=INPLACE,
  LOCK=NONE;
