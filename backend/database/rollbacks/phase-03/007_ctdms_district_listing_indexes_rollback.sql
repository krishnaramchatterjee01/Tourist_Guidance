-- Reverse Rollback 007: Remove district listing sort/filter index

ALTER TABLE tourist_places
  DROP INDEX idx_places_district_list,
  ALGORITHM=INPLACE,
  LOCK=NONE;
