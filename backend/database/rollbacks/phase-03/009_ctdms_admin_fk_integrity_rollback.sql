-- Reverse Rollback 009: Restore original pre-Phase-3 FK delete/update rules verbatim
-- Original rules: fk_districts_state=CASCADE, fk_places_*=SET NULL, fk_acc_*=CASCADE

ALTER TABLE districts
  DROP FOREIGN KEY fk_districts_state;
ALTER TABLE districts
  ADD CONSTRAINT fk_districts_state FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  ALGORITHM=COPY,
  LOCK=SHARED;

ALTER TABLE tourist_places
  DROP FOREIGN KEY fk_places_state,
  DROP FOREIGN KEY fk_places_district;
ALTER TABLE tourist_places
  ADD CONSTRAINT fk_places_state FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE SET NULL ON UPDATE NO ACTION,
  ADD CONSTRAINT fk_places_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE SET NULL ON UPDATE NO ACTION,
  ALGORITHM=COPY,
  LOCK=SHARED;

ALTER TABLE accommodations
  DROP FOREIGN KEY fk_acc_state,
  DROP FOREIGN KEY fk_acc_district;
ALTER TABLE accommodations
  ADD CONSTRAINT fk_acc_state FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  ADD CONSTRAINT fk_acc_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  ALGORITHM=COPY,
  LOCK=SHARED;
