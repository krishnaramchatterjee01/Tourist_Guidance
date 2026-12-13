# Stage R1 — Context Recovery and Safe Preflight Report

**Timestamp:** `2026-12-13T18:27+05:30`  
**Repository:** `C:\Desktop\coding\Tourist_guide 2.0`  
**Git Branch / HEAD:** `mcp-and-ctdims-integration` / `2e5897e` (`CTDMS Phases-5 performance optimization, caching and security hardening is working`, layered atop `bc2fe65`)  
**Working Tree:** Clean (`git status -s` empty)

---

## 1. Environment, Processes & Backup State

- **Active Dev Servers:** None (`3000`, `5000`, `5055`, `5056` not listening). `mysqld.exe` running locally (`3306`).
- **`backend/.env` Keys Present (Values Redacted):** `PORT`, `NODE_ENV`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `FRONTEND_URL`. Missing safe conservative keys: `ENABLE_READ_CACHE`, `CSP_MODE`, `DISABLE_CIMS_SCHEDULER`, `DISABLE_CIMS_BACKGROUND_RECOVERY`, `APP_ROLE`.
- **Pre-Activation Backup Verified:** `backend/database/backups/explore_india_pre_activation_20261213.sql` (`6,005,117` bytes, SHA-256 `336CBFCCA3AFD174236E8D3987DC282E7797520A5D088A769AD88BE2DFB75A8F`, ACL-restricted).

## 2. Database Identities & Permissions Verified

- **Live Database (`explore_india`) via `mysql-readonly`:**
  - `mcp_readonly@127.0.0.1`: `USAGE ON *.*` + `SELECT ON explore_india.*`.
  - Applied migrations: `001` through `009` (`9` rows in `schema_migrations`).
  - Live baseline (`live-integrity-before.json`): `states=36`, `districts=784`, `tourist_places=297` (`purulia=56`, `darjeeling=78`), `accommodations=53`, `tpa=269`, `images=2656`, `entity_images=3151` (`active=1847`), `image_jobs=20`, `purulia_directions_mismatches=23`.
- **Isolated Database (`explore_india_phase5_test`):**
  - `phase5_test_user@127.0.0.1`: Scoped strictly to `explore_india_phase5_test.*` (`SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, REFERENCES, INDEX, ALTER, LOCK TABLES`). Applied migrations: `001` through `009`.

## 3. Confirmed Blocker Root Causes in Current Code

1. **`BLK-02` ([transactionalApplier.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/transactionalApplier.js#L422-L484)):** `emitInvalidationHandoff()` executes post-`conn.commit()` inside the outer transaction `try/catch`; failures throw to line `474` and write `APPLY_ROLLED_BACK` despite committed records, with zero durable DB outbox or retry queue.
2. **`GAP-S6-01` ([rollbackGenerator.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/rollbackGenerator.js#L252-L261)):** `executeScopedRollback()` commits compensating deletes/restores without persisting or emitting any invalidation event.
3. **`BLK-03` ([server.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/server.js#L21-L26), [imageService.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/imageService.js#L133-L165), [api.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/routes/api.js#L92-L97)):** Public API, `/admin/images/*`, `ImageScheduler`, and background recovery share one `getPool()`, failing under `explore_api_runtime` grants (`ER_TABLEACCESS_DENIED_ERROR`).
4. **`BLK-01` ([readCache.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cache/readCache.js#L30-L35), [securityHeaders.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/middleware/securityHeaders.js#L15-L20), [imageScheduler.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/imageScheduler.js#L12-L16)):** Missing explicit env flags default to `ENABLE_READ_CACHE=true`, `CSP_MODE=enforce`, `DISABLE_CIMS_SCHEDULER=false`, and `DISABLE_CIMS_BACKGROUND_RECOVERY=false`.
