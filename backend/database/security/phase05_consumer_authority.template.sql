-- Review template only. No users, secrets, deployment, role assignments or automatic execution.
-- Replace <verified_schema> only after independent target verification. Use new empty roles.
-- Never grant either role to public API, processors, shared runtimes or the other authority.
-- Require authenticated encrypted service connections. Audit effective inherited privileges.
-- Existing 010 privileges must be independently narrowed before cutover. Do not rerun account resets.
-- No cleanup role, activation grant, operation ledger mutation or purge authority is provisioned here.

-- Membership controller. Trusted operator approval, separate pool and pinned administrator.
GRANT SELECT, UPDATE (protected_count,membership_version)
  ON `<verified_schema>`.cache_invalidation_retention_state TO 'ctdms_011_membership';
GRANT SELECT, INSERT (target_database,consumer_id,registration_generation,principal_sha256,registered_at),
  UPDATE (lifecycle,principal_sha256,retired_at,owner_token_hash,lease_expires_at)
  ON `<verified_schema>`.cache_invalidation_consumers TO 'ctdms_011_membership';
GRANT INSERT (target_database,membership_version,consumer_id,registration_generation,principal_sha256,
  action_type,actor_sha256,approval_ref,reason,recorded_at)
  ON `<verified_schema>`.cache_invalidation_membership_audit TO 'ctdms_011_membership';

-- Receipt broker. No membership creation, retirement, principal changes or alteration of receipts.
GRANT SELECT ON `<verified_schema>`.cache_invalidation_retention_state TO 'ctdms_011_receipts';
GRANT SELECT, UPDATE (lifecycle,owner_epoch,owner_token_hash,last_heartbeat_at,lease_expires_at)
  ON `<verified_schema>`.cache_invalidation_consumers TO 'ctdms_011_receipts';
GRANT SELECT ON `<verified_schema>`.cache_invalidation_outbox TO 'ctdms_011_receipts';
GRANT SELECT ON `<verified_schema>`.cache_invalidation_commits TO 'ctdms_011_receipts';
GRANT SELECT ON `<verified_schema>`.cache_invalidation_purges TO 'ctdms_011_receipts';
GRANT SELECT, INSERT (target_database,consumer_id,registration_generation,outbox_id,event_digest,owner_epoch,acknowledged_at)
  ON `<verified_schema>`.cache_invalidation_consumer_acks TO 'ctdms_011_receipts';

-- Future producer roles may append matching COMMIT evidence only with reviewed atomic integration.
-- Future cleanup must use a separately audited gated interface. Never grant direct public DML.
-- The broker and controller are trusted server processes. MySQL column grants alone do not
-- enforce row ownership, approval or proof of cache invalidation. No customer holds role credentials.
