# CTDMS Phase 4 — Isolated Database Safety Report (Stage 2)

- **Isolated Write Target:** `explore_india_phase4_test` (MySQL `8.0.46`, `InnoDB`, strict SQL mode enforced on session).
- **Schema-Restricted Credentials Provisioned:** `'ctdms_phase4_test'@'127.0.0.1'` holding privileges strictly on `` `explore_india_phase4_test`.* `` (`REVOKE ALL` prior, zero access to `explore_india.*`).
- **Live Access Denial Verified:** Direct query `SELECT COUNT(*) FROM explore_india.states` using `ctdms_phase4_test` failed immediately with `ER_TABLEACCESS_DENIED_ERROR` (`CROSS_SCHEMA_DENIED: true`).
- **Existing Test Helper & Migration Scan:**
  - Confirmed [isolatedDb.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/tests/helpers/isolatedDb.js) targets `explore_india_cims_test` (`cims_test_user`) and strips legacy `USE explore_india;`.
  - Confirmed legacy [002_centralized_image_system.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/migrations/002_centralized_image_system.sql) line `7` still contains `USE explore_india;` — flagged by `scanSqlFileForDatabaseHazards()` in [dbSafety.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/dbSafety.js).
- **Fresh Pre-Phase-4 Logical Dump Verified:**
  - Path: [explore_india_post_phase03_baseline_20261213.sql](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/backups/explore_india_post_phase03_baseline_20261213.sql) (`.gitignore`-protected)
  - Size: `5,989,933` bytes | Exit Code: `0` | `16` `CREATE TABLE` definitions | `-- Dump completed` footer verified | Dump SQL hazards: `0`.
  - SHA-256: `681fa45ff9ce59f0b6b5b81bedb9bc343663198d54f4a3619afa4a837ff3d5bc`
- **Clone Integrity Verification (`explore_india_phase4_test`):**
  - `schema_migrations: 9`, `states: 36`, `districts: 784`, `tourist_places: 297`, `accommodations: 53`, `tourist_place_accommodations: 269`, `images: 2656`, `entity_images: 3151` (`1847` active), `5` `RESTRICT` FKs, `4` Phase 3 covering/listing indexes (`100%` parity with live `explore_india`).
- **Fail-Closed Engine Guards ([dbSafety.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/dbSafety.js)):** Unconditionally rejects `explore_india`, empty/missing target names, system schemas, `USE <db>`, qualified cross-schema references, unauthorized DDL during apply, `INSERT IGNORE`, and `REPLACE INTO`, plus re-verifies `SELECT DATABASE()` on active sockets.
