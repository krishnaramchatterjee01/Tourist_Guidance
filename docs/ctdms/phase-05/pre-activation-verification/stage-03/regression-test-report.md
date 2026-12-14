# Stage 3 Regression Verification Report

**Status:** PASS (`308 / 308` backend tests across `55` suites, `36 / 36` frontend tests across `5` suites, production Vite build `PASS`)
**Target Database for Backend Tests:** Isolated `explore_india_phase5_test` (post-run parity verified clean; `0` residual Stage 3 fixtures; `openPorts: []`)

## 1. Full Backend Regression Suite
- **Command:** `$env:DB_NAME='explore_india_phase5_test'; $env:NODE_ENV='test'; $env:DISABLE_CIMS_SCHEDULER='true'; $env:DISABLE_CIMS_BACKGROUND_RECOVERY='true'; npm --prefix backend test`
- **Result:** **`308 / 308 PASS`** across **`55` suites** (`0` failed, `0` cancelled, `0` skipped, exit code `0`, `154,738.50 ms`).
- **New Stage 3 Suite Included:**
  - `backend/tests/integration/httpCacheKillSwitch.test.js` (`7 / 7 PASS` — Groups 1A, 1B, 2, 3, 4, 5, and isolated DB Integrity check).

## 2. Frontend Unit Tests
- **Command:** `node --test frontend/tests/*.test.mjs`
- **Result:** **`36 / 36 PASS`** across **`5` suites** (`0` failed, `0` skipped, `4,695.15 ms`).

## 3. Frontend Production Build
- **Command:** `npm --prefix frontend run build`
- **Result:** **PASS** (`vite v6.4.6`, `68` modules transformed, built cleanly in `23.52 s`).


---

## 4. Targeted Verification Addendum (Post `Group 6`, `Group 7`, & `tlsTestCert.js` Fix)
- **Targeted Integration Run (`httpCacheKillSwitch.test.js` + `phase01CoreInfrastructure.test.js`):** **`32 / 32 PASS`** (`0` failed, `0` skipped, `16,108.54 ms`).
- **Full Backend Regression Suite (`npm --prefix backend test`):** **`310 / 310 PASS`** across **`55` suites** (`0` failed, `0` cancelled, `0` skipped, `114,677.00 ms`).
- **Frontend Unit Tests (`node --test frontend/tests/*.test.mjs`):** **`36 / 36 PASS`** across **`5` suites** (`364.56 ms`).
- **Frontend Production Build (`npm --prefix frontend run build`):** **`PASS`** (`vite v6.4.6`, `68` modules transformed, `1.08 s`).


---

## 5. Targeted Correction Pass Addendum (`Vary` Fix, Race Guard, Credential Hygiene)
- **Targeted Integration Suites (`httpCacheKillSwitch.test.js`, `ctdmsPhase5Unit.test.js`, `ctdmsPhase5IsolatedDb.test.js`):** **`62 / 62 PASS`** (`0` failed, `0` skipped, `53,665.15 ms`).
- **Full Backend Regression Suite (`npm --prefix backend test`):** **`313 / 313 PASS`** across **`55` suites** (`0` failed, `0` cancelled, `0` skipped, `159,255.79 ms`).
- **Frontend Unit Tests (`node --test frontend/tests/*.test.mjs`):** **`36 / 36 PASS`** across **`5` suites** (`1,289.43 ms`).
- **Frontend Production Build (`npm --prefix frontend run build`):** **`PASS`** (`vite v6.4.6`, `68` modules transformed, `3.31 s`).
