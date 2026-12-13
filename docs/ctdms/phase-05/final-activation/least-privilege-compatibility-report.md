# CTDMS Phase 5 — Least-Privilege Runtime Compatibility & Security Audit (`Stage 9`)

**Scope:** Verified runtime compatibility of the Phase 5 SQL privilege split (`backend/database/security/phase05_privilege_separation.template.sql`) against `explore_india_phase5_test` using an ephemeral scoped runtime simulation account (`p5_s9_api_rt@127.0.0.1`, immediately dropped after testing; live `explore_india` grants and `mcp_readonly@127.0.0.1` untouched).  
**Audited Modules:** `backend/src/config/db.js`, `backend/src/services/images/imageScheduler.js`, `imageService.js`, `imageVerifier.js`, `imageRecovery.js`, `imageCollector.js`, `imageProviderManager.js`, `backend/src/middleware/adminAuth.js`, `backend/src/routes/api.js`.

---

## 1. Empirical Runtime Permission Probe (`explore_india_phase5_test`)

Granted `p5_s9_api_rt@127.0.0.1` the exact proposed `explore_api_runtime` table grants (`SELECT` on 10 catalog/CIMS read tables + `SELECT, INSERT` on `image_jobs`):

| Runtime Code Path Tested | Result Under `explore_api_runtime` Grants | Explanation |
|---|---|---|
| Catalog read query (`SELECT COUNT(*) FROM states`) | **PASS** (`36`) | Catalog read endpoints work cleanly. |
| Failure reporting (`INSERT INTO image_jobs ...`) | **PASS** (`reportFailureInsertJobAllowed: true`) | `/api/images/report-failure` can queue verification jobs when background execution is disabled. |
| `ImageVerifier.verifyImage(1, 'scheduled')` via shared runtime pool | **FAIL (`ER_TABLEACCESS_DENIED_ERROR`)** | Attempts `UPDATE images` / `INSERT image_verification_logs` / `INSERT/UPDATE image_provider_usage`. |
| `ImageRecoveryService.recoverEntityImage(...)` via shared runtime pool | **FAIL** (`SELECT with locking clause command denied ... for table 'entity_images'`) | Runs `SELECT ... FOR UPDATE` and `UPDATE entity_images`/`images` + `INSERT image_replacement_history`. |

---

## 2. Single-Process Shared Pool Architectural Constraint (`BLK-03`)

Code inspection confirms all CIMS components import the single shared `getPool()` (`backend/src/config/db.js`):
1. `server.js` starts `imageScheduler.start()` 10 seconds post-boot (calling `imageVerifier.verifyBatch(5)`) UNLESS **`DISABLE_CIMS_SCHEDULER=true`** (or `NODE_ENV=test`).
2. `imageService.reportFailure()` (`imageService.js:133-165`) triggers background `verifyImage` + `recoverEntityImage` + `UPDATE image_jobs` UNLESS **`DISABLE_CIMS_BACKGROUND_RECOVERY=true`** (or `NODE_ENV=test`).
3. `POST /api/admin/images/:id/verify` and `POST /api/admin/images/collect-wb` (`imageController.js`) run synchronously inside the same Express process and shared `getPool()`, requiring `UPDATE/INSERT` on CIMS tables (`images`, `entity_images`, `image_jobs`, `image_provider_usage`, `image_verification_logs`, `image_replacement_history`).

### Consequence for Live Account Switchover
Switching `backend/.env` `DB_USER` directly to `explore_api_runtime` **cannot** run in the same single-process deployment alongside `/admin/images` verification actions or un-flagged `ImageScheduler` / `reportFailure` background jobs — doing so immediately triggers `ER_TABLEACCESS_DENIED_ERROR` in background verification and admin routes.

---

## 3. Security & Template Hygiene Audit

- **Admin Auth (`backend/src/middleware/adminAuth.js`):** Uses HMAC-SHA256 signed `HttpOnly; SameSite=Strict` cookies (`cims_admin_session`) + derived CSRF token header (`X-CIMS-CSRF-Token`) + strict `no-store` headers on `/api/admin/images/*`. Ephemeral CSRF/session secrets when unconfigured are generated securely per process.
- **SQL Template (`backend/database/security/phase05_privilege_separation.template.sql`):** Verified clean placeholder tokens (`<SET_STRONG_*_PASSWORD>`), no real passwords committed, zero extra write/DDL grants added beyond documented roles (`explore_api_runtime`, `explore_cims_admin`, `explore_ctdms_importer`, `explore_ctdms_rollback`, `explore_migrator`).
- **Live Account Status:** ZERO new MySQL accounts created on `explore_india` during Part A.

---

## 4. Verdict

- **Release Blocker (`BLK-03`) — Conditional Deployment Topology Requirement:** Before enabling `explore_api_runtime` on live `explore_india`, the owner must either:
  1. Deploy public API (`explore_api_runtime` with **`DISABLE_CIMS_SCHEDULER=true`** and **`DISABLE_CIMS_BACKGROUND_RECOVERY=true`**) **separately** from the CIMS Admin / Worker service (`explore_cims_admin`), **OR**
  2. Temporarily defer `explore_api_runtime` single-process cutover / keep `/admin/images` write actions hosted on the dedicated CIMS process.
