# CTDMS Phase 5 — Isolated Database Safety Report

**Live Database (Read-Only Verified):** `explore_india`  
**Isolated Test Database:** `explore_india_phase5_test`  
**Isolated DB User:** `phase5_test_user@127.0.0.1`  

## 1. Pre-Phase 5 Snapshot Backup

- Backup File: `backend/database/backups/explore_india_pre_phase05_20261213.sql`
- Size: `5,995,953` bytes
- SHA-256: `a9a10921ede4fd5adacbb59e12df80f56b069460dea5b209de14569aa2561c3c`
- `mysqldump` Exit Code: `0`
- Hazard Scan (`scanSqlFileForDatabaseHazards`): `0` cross-database/definers hazards
- Table `CREATE` statements: `16`, dump footer verified (`hasDumpCompleted: true`)

## 2. Clone Parity Verification (`explore_india_phase5_test`)

| Table / Metric | Live (`explore_india`) | Isolated (`explore_india_phase5_test`) |
|---|---:|---:|
| `schema_migrations` | 9 | 9 |
| `states` | 36 | 36 |
| `districts` | 784 | 784 |
| `tourist_places` | 297 | 297 |
| `accommodations` | 53 | 53 |
| `tourist_place_accommodations` | 269 | 269 |
| `images` | 2656 | 2656 |
| `entity_images` | 3151 | 3151 |
| Active `entity_images` | 1847 | 1847 |

## 3. Account Privilege & Cross-DB Isolation Check

- `phase5_test_user@127.0.0.1` was granted privileges strictly scoped to `` `explore_india_phase5_test`.* `` (`SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES, LOCK TABLES`), with all prior grants revoked.
- Negative live-access test (`SELECT COUNT(*) FROM explore_india.states` under `phase5_test_user@127.0.0.1`) raised `ER_TABLEACCESS_DENIED_ERROR` (`LIVE_DENIED: true`).
- Live database `explore_india` remains completely untouched and read-only throughout Phase 5.
