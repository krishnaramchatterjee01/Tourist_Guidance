-- =============================================================================
-- CTDMS Phase 3 — Least-Privilege Database Account Provisioning TEMPLATE
-- STATUS: REVIEWABLE TEMPLATE ONLY — DO NOT EXECUTE WITHOUT OWNER AUTHORIZATION
-- Never commit real passwords; inject secrets via environment or interactive prompt.
-- =============================================================================

-- 1. Public API Runtime Account (Express GET + reportFailure only; NO DDL, NO DELETE)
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
GRANT SELECT, UPDATE ON explore_india.images TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT ON explore_india.entity_images TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT, INSERT ON explore_india.image_verification_logs TO 'explore_api_runtime'@'127.0.0.1';
GRANT SELECT, INSERT ON explore_india.image_jobs TO 'explore_api_runtime'@'127.0.0.1';

-- 2. CIMS Admin Operations Account (Authenticated /api/admin/images/* routes)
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

-- 3. CTDMS Integration Worker Account (CLI District Importer; NO DROP/ALTER/GRANT)
CREATE USER IF NOT EXISTS 'explore_ctdms_importer'@'127.0.0.1' IDENTIFIED BY '<SET_STRONG_IMPORTER_PASSWORD>';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'explore_ctdms_importer'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON explore_india.* TO 'explore_ctdms_importer'@'127.0.0.1';

-- 4. Schema Migration Account (Offline Authorized DDL Windows Only)
CREATE USER IF NOT EXISTS 'explore_migrator'@'127.0.0.1' IDENTIFIED BY '<SET_STRONG_MIGRATOR_PASSWORD>';
REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'explore_migrator'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER, REFERENCES ON explore_india.* TO 'explore_migrator'@'127.0.0.1';

-- 5. MCP Read-Only Auditor (Already provisioned & verified)
-- GRANT USAGE ON *.* TO 'mcp_readonly'@'127.0.0.1';
-- GRANT SELECT ON explore_india.* TO 'mcp_readonly'@'127.0.0.1';

FLUSH PRIVILEGES;
