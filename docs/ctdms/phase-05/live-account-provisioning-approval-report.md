# CTDMS Phase 5 — Live Account Provisioning Approval Report (`DEC-03`)

**Status:** **NOT APPLIED ON LIVE `explore_india` — AWAITING EXPLICIT OWNER AUTHORIZATION**

## 1. Current State Verified

- No new live database accounts (`explore_api_runtime`, `explore_cims_admin`, `explore_ctdms_importer`, `explore_ctdms_rollback`, `explore_migrator`) were created or granted on `explore_india`.
- Existing live read-only MCP auditor `mcp_readonly@127.0.0.1` remains unchanged.
- All Phase 5 privilege simulations (`p5_sim_*`) ran strictly against `explore_india_phase5_test` and were dropped immediately after verification (`remainingMatchedAccountsInMysqlUser: []` in `privilege-verification-results.json`).

## 2. Prerequisites Before Live Account Provisioning Approval

1. Generate strong per-role passwords outside version control (`<SET_STRONG_*_PASSWORD>` placeholders in `backend/database/security/phase05_privilege_separation.template.sql`).
2. Review whether in-process `ImageVerifier`/`ImageRecoveryService` background jobs run under a dedicated worker (`explore_cims_admin`) or alongside `explore_api_runtime`.
3. Authorize execution during a controlled maintenance window, configure `.env` for runtime services, and confirm health/readiness (`/api/health`, `/api/ready`).
