-- Authorized operational freeze only. Dedicated session, verified schema and full 011 install required.
-- Drain producers, brokers and cleaners first. Preserve a verified consistent backup and immutable journals.
-- Do not run 010 rollback. fk_ack_outbox depends on it even with no live receipts.
-- Never delete schema_migrations metadata for installed objects. No destructive fallback is supplied.
START TRANSACTION;
SELECT target_database, membership_version, protected_count
FROM cache_invalidation_retention_state
WHERE target_database = CAST(DATABASE() AS BINARY) FOR UPDATE;
UPDATE cache_invalidation_retention_state
SET cleanup_enabled = 0, integrity_hold = 1
WHERE target_database = CAST(DATABASE() AS BINARY);
COMMIT;
-- Require exactly one matching frozen row. Otherwise keep services stopped and investigate.
SELECT target_database, cleanup_enabled, integrity_hold, activated_at
FROM cache_invalidation_retention_state
WHERE target_database = CAST(DATABASE() AS BINARY) AND cleanup_enabled = 0 AND integrity_hold = 1;
-- Keep producers read-only if older code cannot write evidence. Revoke new access separately after drain.
