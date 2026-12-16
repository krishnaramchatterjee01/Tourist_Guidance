-- =============================================================================
-- CTDMS Phase 5 — Least-Privilege Database Account Provisioning TEMPLATE (DEC-03)
-- STATUS: REVIEWABLE TEMPLATE ONLY — NOT EXECUTED ON LIVE explore_india
-- Never commit credentials; inject strong random passwords at provisioning time.
-- Extends Phase 3 template with verified Phase 4 CTDMS & Phase 5 runtime audit.
-- =============================================================================

-- 1. Public API Runtime Account (Express GET catalog + reportFailure job enqueue)
-- Note: Background imageVerifier/recovery should run under a separate CIMS worker
-- using `explore_cims_admin` rather than granting image_replacement_history writes to public API.
CREATE USER IF NOT EXISTS 'explore_api_runtime'@'127.0.0.1' IDENTIFIED BY '<SET_STRONG_RUNTIME_PASSWORD>';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.states TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.districts TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.tourist_places TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.accommodations TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.tourist_place_accommodations TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.tourist_place_sources TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.destination_collections TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.collection_items TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.images TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.entity_images TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.cache_invalidation_outbox TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT, INSERT ON explore_india.image_jobs TO 'explore_api_runtime'@'127.0.0.1';

-- 2. CIMS Admin & Verification Worker Account (/api/admin/images/* & scheduler)
CREATE USER IF NOT EXISTS 'explore_cims_admin'@'127.0.0.1' IDENTIFIED BY '<SET_STRONG_CIMS_ADMIN_PASSWORD>';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT ON explore_india.states TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT ON explore_india.districts TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT ON explore_india.tourist_places TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.images TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.entity_images TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.image_jobs TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT, INSERT ON explore_india.image_quality_assessments TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT, INSERT ON explore_india.image_replacement_history TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT, INSERT ON explore_india.image_verification_logs TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.image_provider_usage TO 'explore_cims_admin'@'127.0.0.1';
GRANT SELECT, INSERT (event_id,operation_id,operation_type,target_database,event_digest,contract_version,state_slug,district_slug,payload_json,delivery_status,attempt_count,next_retry_at,expires_at),
  UPDATE (delivery_status,attempt_count,next_retry_at,last_error,published_at,expires_at)
  ON explore_india.cache_invalidation_outbox TO 'explore_cims_admin'@'127.0.0.1';

-- 3. CTDMS CLI Integration Account (Offline Transactional District Sync; NO DROP/ALTER/GRANT/DELETE)
CREATE USER IF NOT EXISTS 'explore_ctdms_importer'@'127.0.0.1' IDENTIFIED BY '<SET_STRONG_IMPORTER_PASSWORD>';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT ON explore_india.states TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT ON explore_india.image_jobs TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.districts TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.tourist_places TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.accommodations TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON explore_india.tourist_place_accommodations TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE ON explore_india.tourist_place_sources TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.images TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.entity_images TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT ON explore_india.image_replacement_history TO 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT (event_id,operation_id,operation_type,target_database,event_digest,contract_version,state_slug,district_slug,payload_json,delivery_status,attempt_count,next_retry_at,expires_at),
  UPDATE (delivery_status,attempt_count,next_retry_at,last_error,published_at,expires_at)
  ON explore_india.cache_invalidation_outbox TO 'explore_ctdms_importer'@'127.0.0.1';

-- 4. Scoped CTDMS Rollback Operator Account (Separates DELETE capability to emergency/rollback windows)
CREATE USER IF NOT EXISTS 'explore_ctdms_rollback'@'127.0.0.1' IDENTIFIED BY '<SET_STRONG_ROLLBACK_PASSWORD>';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT, UPDATE, DELETE ON explore_india.tourist_place_accommodations TO 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT, UPDATE, DELETE ON explore_india.tourist_place_sources TO 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT, UPDATE, DELETE ON explore_india.entity_images TO 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT, UPDATE, DELETE ON explore_india.tourist_places TO 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT, UPDATE, DELETE ON explore_india.accommodations TO 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT ON explore_india.states TO 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT ON explore_india.districts TO 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT, UPDATE ON explore_india.images TO 'explore_ctdms_rollback'@'127.0.0.1';
GRANT SELECT, INSERT (event_id,operation_id,operation_type,target_database,event_digest,contract_version,state_slug,district_slug,payload_json,delivery_status,attempt_count,next_retry_at,expires_at),
  UPDATE (delivery_status,attempt_count,next_retry_at,last_error,published_at,expires_at)
  ON explore_india.cache_invalidation_outbox TO 'explore_ctdms_rollback'@'127.0.0.1';

-- 5. Schema Migration Account (Authorized DDL Windows Only)
CREATE USER IF NOT EXISTS 'explore_migrator'@'127.0.0.1' IDENTIFIED BY '<SET_STRONG_MIGRATOR_PASSWORD>';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'explore_migrator'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER, REFERENCES ON explore_india.* TO 'explore_migrator'@'127.0.0.1';

-- 6. MCP Read-Only Auditor (Already active & verified on explore_india)
-- 'mcp_readonly'@'127.0.0.1' -> USAGE ON *.* + SELECT ON explore_india.*

FLUSH PRIVILEGES;
