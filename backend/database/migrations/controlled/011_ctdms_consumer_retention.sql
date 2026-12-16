-- Controlled inputs for consumerRetention011.js only. No USE, activation, grants or destructive DDL.
-- Keep each definition on one line for fail-closed SHOW CREATE verification.
CREATE TABLE cache_invalidation_retention_state (
  target_database VARBINARY(64) NOT NULL,
  singleton TINYINT UNSIGNED NOT NULL DEFAULT 1,
  membership_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
  protected_count BIGINT UNSIGNED NOT NULL DEFAULT 0,
  activation_id BINARY(16) DEFAULT NULL,
  activated_at DATETIME(3) DEFAULT NULL,
  integrity_hold TINYINT UNSIGNED NOT NULL DEFAULT 1,
  cleanup_enabled TINYINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (target_database),
  UNIQUE KEY uk_retention_singleton (singleton),
  CONSTRAINT ck_retention_singleton CHECK (singleton = 1),
  CONSTRAINT ck_retention_hold CHECK (integrity_hold <= 1),
  CONSTRAINT ck_retention_enable CHECK (cleanup_enabled <= 1),
  CONSTRAINT ck_retention_activation CHECK ((activation_id IS NULL) = (activated_at IS NULL)),
  CONSTRAINT ck_retention_gate CHECK ((cleanup_enabled = 0) OR ((integrity_hold = 0) AND (activated_at IS NOT NULL) AND (protected_count > 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- All generations except RETIRED protect history. NULL slots permit multiple retired generations.
CREATE TABLE cache_invalidation_consumers (
  target_database VARBINARY(64) NOT NULL,
  consumer_id VARBINARY(128) NOT NULL,
  registration_generation BIGINT UNSIGNED NOT NULL,
  principal_sha256 BINARY(32) NOT NULL,
  lifecycle ENUM('REGISTERING','ACTIVE','OFFLINE','RETIRED') NOT NULL DEFAULT 'REGISTERING',
  current_slot TINYINT GENERATED ALWAYS AS (IF((lifecycle = 'RETIRED'),NULL,1)) STORED,
  owner_epoch BIGINT UNSIGNED NOT NULL DEFAULT 0,
  owner_token_hash BINARY(32) DEFAULT NULL,
  registered_at DATETIME(3) NOT NULL,
  last_heartbeat_at DATETIME(3) DEFAULT NULL,
  lease_expires_at DATETIME(3) DEFAULT NULL,
  retired_at DATETIME(3) DEFAULT NULL,
  PRIMARY KEY (target_database,consumer_id,registration_generation),
  UNIQUE KEY uk_current_consumer (target_database,consumer_id,current_slot),
  UNIQUE KEY uk_consumer_principal (principal_sha256),
  KEY idx_membership (target_database,current_slot,lifecycle,lease_expires_at),
  CONSTRAINT fk_consumer_stream FOREIGN KEY (target_database) REFERENCES cache_invalidation_retention_state (target_database),
  CONSTRAINT ck_consumer_id CHECK (OCTET_LENGTH(consumer_id) > 0),
  CONSTRAINT ck_consumer_gen CHECK (registration_generation > 0),
  CONSTRAINT ck_consumer_retired CHECK ((lifecycle = 'RETIRED') = (retired_at IS NOT NULL)),
  CONSTRAINT ck_consumer_lease CHECK ((lifecycle = 'ACTIVE') = (owner_token_hash IS NOT NULL)),
  CONSTRAINT ck_consumer_expiry CHECK ((lifecycle = 'ACTIVE') = (lease_expires_at IS NOT NULL)),
  CONSTRAINT ck_consumer_owner CHECK ((lifecycle <> 'ACTIVE') OR ((owner_epoch > 0) AND (last_heartbeat_at IS NOT NULL) AND (lease_expires_at > last_heartbeat_at))),
  CONSTRAINT ck_consumer_initial CHECK ((lifecycle <> 'REGISTERING') OR (owner_epoch = 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cache_invalidation_membership_audit (
  target_database VARBINARY(64) NOT NULL,
  membership_version BIGINT UNSIGNED NOT NULL,
  consumer_id VARBINARY(128) NOT NULL,
  registration_generation BIGINT UNSIGNED NOT NULL,
  principal_sha256 BINARY(32) NOT NULL,
  action_type ENUM('REGISTER','REKEY','RETIRE') NOT NULL,
  issued_pin BINARY(32) GENERATED ALWAYS AS (IF((action_type = 'RETIRE'),NULL,principal_sha256)) STORED,
  actor_sha256 BINARY(32) NOT NULL,
  approval_ref VARBINARY(128) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  recorded_at DATETIME(3) NOT NULL,
  PRIMARY KEY (target_database,membership_version),
  KEY idx_membership_history (target_database,consumer_id,registration_generation,membership_version),
  UNIQUE KEY uk_issued_pin (issued_pin),
  UNIQUE KEY uk_membership_approval (target_database,approval_ref),
  CONSTRAINT fk_audit_generation FOREIGN KEY (target_database,consumer_id,registration_generation) REFERENCES cache_invalidation_consumers (target_database,consumer_id,registration_generation),
  CONSTRAINT ck_audit_reason CHECK (CHAR_LENGTH(TRIM(reason)) > 0),
  CONSTRAINT ck_audit_approval CHECK (OCTET_LENGTH(approval_ref) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Independent of live outbox lifetime. No outbound FK to 010 or mutable outcome flag.
CREATE TABLE cache_invalidation_commits (
  target_database VARBINARY(64) NOT NULL,
  outbox_id BIGINT UNSIGNED NOT NULL,
  operation_id VARCHAR(96) NOT NULL,
  operation_type ENUM('ctdms_apply','ctdms_rollback','cims_mutation') NOT NULL,
  event_id VARCHAR(64) NOT NULL,
  event_digest BINARY(32) NOT NULL,
  evidence_source ENUM('BASELINE','COMMIT') NOT NULL,
  recorded_at DATETIME(3) NOT NULL,
  PRIMARY KEY (target_database,outbox_id),
  UNIQUE KEY uk_commit_binding (target_database,outbox_id,event_digest),
  UNIQUE KEY uk_commit_operation (target_database,operation_id),
  UNIQUE KEY uk_commit_event (target_database,event_id),
  CONSTRAINT fk_commit_stream FOREIGN KEY (target_database) REFERENCES cache_invalidation_retention_state (target_database),
  CONSTRAINT ck_commit_id CHECK (outbox_id > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A receipt is exact. Deleting a live 010 event requires explicit receipt disposition first.
CREATE TABLE cache_invalidation_consumer_acks (
  target_database VARBINARY(64) NOT NULL,
  consumer_id VARBINARY(128) NOT NULL,
  registration_generation BIGINT UNSIGNED NOT NULL,
  outbox_id BIGINT UNSIGNED NOT NULL,
  event_digest BINARY(32) NOT NULL,
  owner_epoch BIGINT UNSIGNED NOT NULL,
  acknowledged_at DATETIME(3) NOT NULL,
  PRIMARY KEY (target_database,consumer_id,registration_generation,outbox_id),
  KEY idx_ack_event (target_database,outbox_id,event_digest),
  KEY idx_ack_live (outbox_id),
  CONSTRAINT fk_ack_consumer FOREIGN KEY (target_database,consumer_id,registration_generation) REFERENCES cache_invalidation_consumers (target_database,consumer_id,registration_generation),
  CONSTRAINT fk_ack_commit FOREIGN KEY (target_database,outbox_id,event_digest) REFERENCES cache_invalidation_commits (target_database,outbox_id,event_digest),
  CONSTRAINT fk_ack_outbox FOREIGN KEY (outbox_id) REFERENCES cache_invalidation_outbox (id),
  CONSTRAINT ck_ack_epoch CHECK (owner_epoch > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cache_invalidation_purges (
  target_database VARBINARY(64) NOT NULL,
  outbox_id BIGINT UNSIGNED NOT NULL,
  event_digest BINARY(32) NOT NULL,
  membership_version BIGINT UNSIGNED NOT NULL,
  authorization_ref VARBINARY(128) NOT NULL,
  purged_at DATETIME(3) NOT NULL,
  PRIMARY KEY (target_database,outbox_id),
  KEY idx_purge_binding (target_database,outbox_id,event_digest),
  KEY idx_purge_members (target_database,membership_version),
  CONSTRAINT fk_purge_commit FOREIGN KEY (target_database,outbox_id,event_digest) REFERENCES cache_invalidation_commits (target_database,outbox_id,event_digest),
  CONSTRAINT fk_purge_members FOREIGN KEY (target_database,membership_version) REFERENCES cache_invalidation_membership_audit (target_database,membership_version),
  CONSTRAINT ck_purge_ref CHECK (OCTET_LENGTH(authorization_ref) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
