# Least-Privilege Separation Verification Report (Stage 2)

**Status:** PASS (Verified with live isolated MySQL credentials `p5_s2_api` / `p5_s2_cims` & `p5_s2_br_api` / `p5_s2_br_cims`; all temporary users dropped cleanly after testing).  
**Live Accounts Modified:** ZERO (`explore_india` grants unchanged).

## 1. Process-Level Secret & Pool Isolation

- **`public_api` Process (`backend/src/server.js`):**
  - Spawned during Stage 2C, Stage 2D, and Playwright verification with `CIMS_DB_HOST`, `CIMS_DB_USER`, `CIMS_DB_PASSWORD`, `CIMS_DB_NAME`, and `CIMS_ADMIN_KEY` stripped completely from `process.env`.
  - Uses `DB_USER = p5_s2_api` (`explore_api_runtime` privilege template: `SELECT` on catalog/CIMS/outbox tables + `SELECT, INSERT` on `image_jobs`).
  - Attempting `UPDATE images` or `INSERT INTO cache_invalidation_outbox` fails with `ER_TABLEACCESS_DENIED_ERROR`.
  - Direct `/api/admin/*` HTTP calls return `503 CIMS_SEPARATED_PROCESS_REQUIRED`.
- **`cims_worker` Process (`backend/src/cimsWorker.js`):**
  - Spawned with explicit `CIMS_DB_USER = p5_s2_cims` (`explore_cims_admin` privilege template) and explicit `CIMS_ADMIN_KEY`.
  - Attempting `UPDATE tourist_places`, `DROP TABLE image_jobs`, or `SELECT ... FROM explore_india.states` fails with `ER_TABLEACCESS_DENIED_ERROR`.
  - Public catalog paths (`/api/states*`, `/api/places*`, `/api/home`) return `404`.
- **Frontend (`frontend/src/` & `frontend/vite.config.js`):**
  - Verified by static scan and unit test (`adminDashboard.test.mjs`) that zero database credentials, `CIMS_ADMIN_KEY`, or privileged secrets appear in `frontend/src/services/api.js` or `VITE_*` variables.
