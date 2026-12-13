# Least-Privilege Verification Report (DEC-03 / BLK-03)

**Status:** VERIFIED IN ISOLATED TEST DATABASE (`explore_india_phase5_test`)  
**Live Database Accounts/Grants Modified:** ZERO (`explore_india` remains untouched; template ready for owner-approved provisioning).

## 1. Template Roles & Grants (`backend/database/security/phase05_privilege_separation.template.sql`)

| Role | Purpose | Database Privilege Summary | Key Restrictions |
|---|---|---|---|
| `explore_api_runtime` | `public_api` Express runtime | `SELECT` on catalog tables, `images`, `entity_images`, `cache_invalidation_outbox`; `SELECT, INSERT` on `image_jobs` | Zero write privileges on places, districts, states, accommodations, images, entity_images, outbox |
| `explore_cims_admin` | `cims_worker` / admin endpoints & verification scheduler | `SELECT` on `states`, `districts`, `tourist_places`; `SELECT, INSERT, UPDATE` on CIMS tables & `image_jobs`; `SELECT, INSERT, UPDATE, DELETE` on `cache_invalidation_outbox` | Zero write privileges on `tourist_places` or DDL |
| `explore_ctdms_importer` | Offline transactional CTDMS apply | `SELECT` on `states`, `image_jobs`; `SELECT, INSERT, UPDATE` on `districts`, `tourist_places`, `accommodations`, `images`, `entity_images`, `cache_invalidation_outbox`; `SELECT, INSERT, UPDATE, DELETE` on `tourist_place_accommodations`, `tourist_place_sources`; `SELECT, INSERT` on `image_replacement_history` | **NO `DELETE`** on `tourist_places`, `districts`, `states`, `accommodations`, `images`, `entity_images`; zero DDL |
| `explore_ctdms_rollback` | Emergency scoped rollback operator | `SELECT, UPDATE, DELETE` on `tourist_place_accommodations`, `tourist_place_sources`, `entity_images`, `tourist_places`, `accommodations`; `SELECT` on `states`, `districts`; `SELECT, UPDATE` on `images`; `SELECT, INSERT, UPDATE` on `cache_invalidation_outbox` | Separated from day-to-day ingestion (`DELETE` gated behind rollback role); zero DDL |
| `explore_migrator` | Authorized schema migration windows only | Schema DML + DDL (`CREATE, DROP, INDEX, ALTER, REFERENCES`) on `explore_india.*` | Used only during maintenance migrations |
| `mcp_readonly` | Read-only MCP auditing | `USAGE ON *.*` + `SELECT ON explore_india.*` (verified live: `SHOW GRANTS` / denied `mysql.user` select) | Strictly read-only |

## 2. Live Gaps Caught & Fixed During Stage R4 Verification

Executing `Stage R4 (BLK-03)` against real restricted MySQL accounts surfaced two genuine permission gaps in the earlier Phase 5 template, both fixed in `backend/database/security/phase05_privilege_separation.template.sql`:
1. **`cache_invalidation_outbox` Grants:** Added `SELECT` for `explore_api_runtime`, `SELECT, INSERT, UPDATE, DELETE` for `explore_cims_admin`, and `SELECT, INSERT, UPDATE` for `explore_ctdms_importer` & `explore_ctdms_rollback`.
2. **Importer Junction Sync & Verification Read:** Granted `SELECT` on `image_jobs` and `DELETE` ONLY on child link tables (`tourist_place_accommodations`, `tourist_place_sources`) to `explore_ctdms_importer` so idempotent junction reconciliation succeeds while preserving strict `NO DELETE` protection on `tourist_places`.

## 3. Verification Proof

- `Stage R4 (BLK-03)` in `backend/tests/integration/ctdmsPhase5Blockers.test.js` transiently created restricted accounts (`p5_r4_api`, `p5_r4_cims`, `p5_r4_imp`, `p5_r4_rb`) scoped strictly to `explore_india_phase5_test`, verified both positive workflows and negative access denials (`ER_TABLEACCESS_DENIED_ERROR`), verified cross-process invalidation from `cims_worker` to `public_api`, and dropped all transient test users in cleanup.
- Live `mcp_readonly@127.0.0.1` verified `SELECT`-only access (`Error 1142` when querying `mysql.user`).
