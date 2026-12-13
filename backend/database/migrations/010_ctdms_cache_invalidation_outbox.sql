-- =============================================================================
-- Migration 010: Durable Transactional Cache Invalidation Outbox (BLK-02 / GAP-S6-01 / BLK-03)
-- Scope: Persists cache invalidation events atomically within the same InnoDB
-- transaction as CTDMS apply, CTDMS scoped rollback, or CIMS worker mutations.
-- =============================================================================

CREATE TABLE IF NOT EXISTS cache_invalidation_outbox (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id VARCHAR(64) NOT NULL,
  operation_id VARCHAR(96) NOT NULL,
  operation_type ENUM('ctdms_apply', 'ctdms_rollback', 'cims_mutation') NOT NULL,
  target_database VARCHAR(64) NOT NULL,
  event_digest CHAR(64) NOT NULL,
  contract_version VARCHAR(16) NOT NULL DEFAULT '1.0.0',
  state_slug VARCHAR(150) NULL,
  district_slug VARCHAR(150) NULL,
  payload_json JSON NOT NULL,
  delivery_status ENUM('pending', 'published', 'acknowledged', 'failed_permanent', 'foreign_ignored') NOT NULL DEFAULT 'pending',
  attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
  next_retry_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_error VARCHAR(500) NULL,
  published_at DATETIME(3) NULL,
  acknowledged_at DATETIME(3) NULL,
  expires_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uk_outbox_event_id (event_id),
  UNIQUE KEY uk_outbox_operation_id (operation_id),
  KEY idx_outbox_poll (delivery_status, next_retry_at, id),
  KEY idx_outbox_db_created (target_database, created_at),
  KEY idx_outbox_expires (delivery_status, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
