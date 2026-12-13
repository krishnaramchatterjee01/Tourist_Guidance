# CTDMS Phase 5 — Least-Privilege Database Role & Security Report (`DEC-03`)

**Reviewable SQL Template:** `backend/database/security/phase05_privilege_separation.template.sql`  
**Verification Evidence:** `docs/ctdms/phase-05/privilege-verification-results.json`  
**Isolated DB Target:** `explore_india_phase5_test` (Live `explore_india` grants untouched)

## 1. Audited Database Role Matrix

| Role Account (Template) | Purpose | Verified Isolated Sim Role | Allowed Capabilities | Blocked Actions Tested |
|---|---|---|---|---|
| `explore_api_runtime@127.0.0.1` | Public REST API runtime | `p5_sim_runtime` (`12` grants) | `SELECT` on catalog & CIMS read tables; `SELECT, INSERT` on `image_jobs` | `UPDATE tourist_places`, `DELETE image_jobs`, `CREATE TABLE`, `SELECT explore_india.states` |
| `explore_cims_admin@127.0.0.1` | `/api/admin/images/*` & verification worker | `p5_sim_cims_admin` (`11` grants) | Catalog `SELECT`; `SELECT/INSERT/UPDATE` on CIMS image, mapping, job, quality, log & usage tables | `UPDATE tourist_places`, `DELETE images`, `ALTER TABLE images` |
| `explore_ctdms_importer@127.0.0.1` | Offline CTDMS sync CLI | `p5_sim_importer` (`10` grants) | Scoped `SELECT, INSERT, UPDATE` on district/place/stay/source/CIMS tables | `DELETE tourist_places`, `DROP TABLE` |
| `explore_ctdms_rollback@127.0.0.1` | Scoped CTDMS rollback operator | `p5_sim_rollback` (`9` grants) | Scoped `DELETE` strictly on place/stay/source/mapping tables | `ALTER TABLE tourist_places` |
| `explore_migrator@127.0.0.1` | Authorized DDL migration windows | `p5_sim_migrator` (`2` grants) | Scoped DDL & DML on target DB schema | `SELECT explore_india.states` |
| `mcp_readonly@127.0.0.1` | Active read-only MCP auditor | Already active on live | `USAGE` + `SELECT ON explore_india.*` | All writes & DDL |

## 2. Phase 5 Refinement Note

- Phase 5 narrows rollback `DELETE` authority out of `explore_ctdms_importer` into a separate `explore_ctdms_rollback` template account and explicitly separates background CIMS image verification/replacement (`explore_cims_admin`) from public API runtime (`explore_api_runtime`).
- Temporary simulation users `p5_sim_*` were created scoped solely to `explore_india_phase5_test.*`, positively and negatively tested, and dropped cleanly (`remainingMatchedAccountsInMysqlUser: []`).
