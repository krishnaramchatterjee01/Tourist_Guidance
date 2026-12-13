# Phase 5 Final Verification — Stage 3 Backup & Rollback Readiness Report

**Live Database Protected:** `explore_india` (Zero mutations performed)

## 1. Snapshot Backup Inventory & Integrity Verification

| Artifact | Path | Bytes | SHA-256 | Hazards | `.gitignore` | Windows ACL Status |
|---|---|---|---|---:|---|---|
| Pre-Phase 5 Snapshot | `backend/database/backups/explore_india_pre_phase05_20261213.sql` | `5,995,953` | `a9a10921ede4fd5adacbb59e12df80f56b069460dea5b209de14569aa2561c3c` | `0` | `.gitignore:22` | Inherited read/modify ACLs (`BUILTIN\Users`) |
| Fresh Pre-Activation Snapshot | `backend/database/backups/explore_india_pre_activation_20261213.sql` | `6,005,117` | `336cbfcca3afd174236e8d3987dc282e7797520a5d088a769ad88be2dfb75a8f` | `0` | `.gitignore:22` | **Restricted** (`SYSTEM`, `Administrators`, `KRISHNARAM\krish` only via `icacls /inheritance:r`) |

- **Legacy `USE explore_india;` Accounting:** Migrations `002_centralized_image_system.sql:7`, `003_ai_enhanced_cims.sql:7`, and `004_cims_phase5_ai_generation.sql:8` contain `USE explore_india;`. `dbSafety.js` (`scanSqlFileForDatabaseHazards`, `sanitizeSqlDumpForIsolatedDb`) and `tests/helpers/isolatedDb.js` (`stripLiveDatabaseSwitch`) explicitly intercept/strip these directives so legacy migration files cannot touch live `explore_india` during isolated runs.

## 2. Isolated Restore & Logical Parity Verification

Restored fresh pre-activation dump (`explore_india_pre_activation_20261213.sql`) cleanly into disposable isolated DB `explore_india_p5_restore_test` (strict SQL mode enabled, dropped after verification):
- **Row Count Parity (`100%` Match):** `states=36`, `districts=784`, `tourist_places=297` (`purulia=56`, `darjeeling=78`), `accommodations=53`, `tpa=269`, `images=2656`, `entity_images=3151` (`1847` active), `schema_migrations=9`.
- **Sentinel Check:** Places `3`, `34`, `35`, `78`, `79` restored with matching IDs and slugs.
- **BIT_XOR(CRC32) Table Fingerprint Parity vs Live (`live-integrity-before.json`):**
  - `states`: `1431033125 === 1431033125`
  - `districts`: `2242505961 === 2242505961`
  - `tourist_places`: `323397742 === 323397742`
  - `accommodations`: `3537392446 === 3537392446`
  - `images`: `3976491195 === 3976491195`
  - `entity_images`: `59970218 === 59970218`

## 3. Independent Scoped Rollback Procedures

1. **Application Source & Release Artifacts:** No Phase 5 code is committed (`HEAD = bc2fe65`). Restore prior runtime by stopping the activated Node process and reverting targeted Phase 5 files only under owner approval (never automatic `git reset --hard`, preserving owner uncommitted changes).
2. **Runtime Configuration (`backend/.env`):** Set explicit overrides (`ENABLE_READ_CACHE=false`, `CSP_MODE=report-only`, `DISABLE_CIMS_SCHEDULER=true`, `DISABLE_CIMS_BACKGROUND_RECOVERY=true`) and restart Node without code rollback.
3. **Cache Activation:** Toggle `ENABLE_READ_CACHE=false` + restart, or call `readCache.clear()` cleanly; `Cache-Control` stays short-bounded (`max-age=30–60s`).
4. **CSP Activation:** Switch `CSP_MODE=enforce` -> `CSP_MODE=report-only` (or `off`) cleanly in `.env` + restart.
5. **Database Account Provisioning (`DEC-03`):** Preserve pre-existing runtime credentials during staged switchover; revert `.env` `DB_USER`/`DB_PASSWORD` back to previous validated account, verify `/api/ready`, then `REVOKE` / `DROP` any unused newly created accounts.
6. **Purulia Directions Correction (`23` IDs):** Execute exact transactional SQL rollback restoring `directions_enabled = 1` on `IDs (177, 180, 181, 187, 189, 191..194, 196..202, 207, 209, 213, 214, 221, 222, 224)`, then invalidate `district_places:west-bengal:purulia` caches.
