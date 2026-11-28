-- ============================================================
-- Explore India — Centralized Image Management System (CIMS) Schema
-- Migration 004: Phase 5A Geographically Accurate Cinematic AI Image Support
-- Adds backward-compatible provenance, prompt tracking & disclosure columns
-- Character Set: utf8mb4 | Collation: utf8mb4_unicode_ci
-- ============================================================

USE explore_india;

ALTER TABLE images
  ADD COLUMN is_ai_generated BOOLEAN DEFAULT FALSE AFTER is_ai_enhanced,
  ADD COLUMN generation_prompt TEXT DEFAULT NULL AFTER is_ai_generated,
  ADD COLUMN ai_model VARCHAR(100) DEFAULT NULL AFTER generation_prompt,
  ADD COLUMN ai_disclosure_text VARCHAR(255) DEFAULT NULL AFTER ai_model,
  ADD INDEX idx_images_ai_generated (is_ai_generated);
