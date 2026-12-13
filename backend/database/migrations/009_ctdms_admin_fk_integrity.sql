-- ============================================================
-- CTDMS Phase 3 Migration 009: Administrative Parent FK Integrity (REC-04)
-- Transitions administrative parent FKs from CASCADE / SET NULL to ON DELETE RESTRICT
-- while preserving all CIMS and place-to-accommodation/source ownership cascades.
-- NOTE: Adding FK constraints without disabling foreign_key_checks requires
--       ALGORITHM=COPY, LOCK=SHARED on MySQL 8.0.46 (concurrent reads OK, brief write lock).
-- ============================================================

ALTER TABLE districts
  DROP FOREIGN KEY fk_districts_state;
ALTER TABLE districts
  ADD CONSTRAINT fk_districts_state FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  ALGORITHM=COPY,
  LOCK=SHARED;

ALTER TABLE tourist_places
  DROP FOREIGN KEY fk_places_state,
  DROP FOREIGN KEY fk_places_district;
ALTER TABLE tourist_places
  ADD CONSTRAINT fk_places_state FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT fk_places_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  ALGORITHM=COPY,
  LOCK=SHARED;

ALTER TABLE accommodations
  DROP FOREIGN KEY fk_acc_state,
  DROP FOREIGN KEY fk_acc_district;
ALTER TABLE accommodations
  ADD CONSTRAINT fk_acc_state FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  ADD CONSTRAINT fk_acc_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  ALGORITHM=COPY,
  LOCK=SHARED;
