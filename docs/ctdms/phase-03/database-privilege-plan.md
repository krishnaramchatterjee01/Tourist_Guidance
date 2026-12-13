# CTDMS Phase 3 — Least-Privilege Database Privilege Plan (`DEC-03`)

Non-executed template created at [phase03_privilege_separation.template.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/security/phase03_privilege_separation.template.sql) with zero real credentials.

| Account | Operational Scope | Verified Required Privileges | Prohibited |
|---|---|---|---|
| `explore_api_runtime@127.0.0.1` | Express GET routes + `POST /api/images/report-failure` (`imageService.reportFailure`) | `SELECT` on catalog & CIMS tables; `UPDATE` strictly on `images` (failure status counters); `INSERT` strictly on `image_verification_logs` & `image_jobs` | `DELETE`, DDL, `tourist_places` / `districts` / `accommodations` writes |
| `explore_cims_admin@127.0.0.1` | Authenticated `/api/admin/images/*` endpoints | Catalog `SELECT`; `SELECT/INSERT/UPDATE` on CIMS tables (`images`, `entity_images`, `image_jobs`, `image_quality_assessments`, `image_replacement_history`, `image_verification_logs`, `image_provider_usage`) | DDL, `tourist_places` edits |
| `explore_ctdms_importer@127.0.0.1` | Offline Phase 4/6 CTDMS importer CLI | Transactional `SELECT/INSERT/UPDATE ON explore_india.*` | `DROP`, `ALTER`, `GRANT`, `SUPER` |
| `explore_migrator@127.0.0.1` | Authorized `006+` DDL migrations | `SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, INDEX, ALTER, REFERENCES ON explore_india.*` | Runtime public API usage |
| `mcp_readonly@127.0.0.1` | Read-only MCP audit (already active) | `USAGE` + `SELECT ON explore_india.*` | All writes & DDL |

- **Status:** Prepared & reviewed; **NOT executed** on MySQL during Phase 3 (`requires explicit owner provisioning authorization`). Zero existing `.env` or grants changed.
