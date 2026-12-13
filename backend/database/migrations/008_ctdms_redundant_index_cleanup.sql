-- ============================================================
-- CTDMS Phase 3 Migration 008: Redundant Index Cleanup on states (REC-10)
-- Drops duplicate non-unique idx_states_slug (covered identically by UNIQUE KEY slug).
-- Preserves UNIQUE KEY slug (slug) and all other indexes.
-- ============================================================

ALTER TABLE states
  DROP INDEX idx_states_slug,
  ALGORITHM=INPLACE,
  LOCK=NONE;
