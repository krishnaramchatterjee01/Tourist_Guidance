-- Reverse Rollback 008: Restore original idx_states_slug index on states

ALTER TABLE states
  ADD INDEX idx_states_slug (slug),
  ALGORITHM=INPLACE,
  LOCK=NONE;
