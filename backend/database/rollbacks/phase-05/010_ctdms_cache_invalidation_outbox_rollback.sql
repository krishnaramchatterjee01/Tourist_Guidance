-- =============================================================================
-- Rollback 010: Revert Durable Cache Invalidation Outbox Table
-- =============================================================================

DROP TABLE IF EXISTS cache_invalidation_outbox;
DELETE FROM schema_migrations WHERE version = '010_ctdms_cache_invalidation_outbox.sql';
