# Stage 2 Regression Verification Report

**Status:** PASS (`301 / 301` backend tests, `36 / 36` frontend tests, production Vite build `PASS`)  
**Target Database for Backend Tests:** Isolated `explore_india_phase5_test` (clean post-run: `297` places, `56` Purulia, `78` Darjeeling, `0` residual `s2-*` outbox rows)

## 1. Full Backend Regression Suite

- **Command:** `$env:DB_NAME='explore_india_phase5_test'; $env:NODE_ENV='test'; $env:DISABLE_CIMS_SCHEDULER='true'; $env:DISABLE_CIMS_BACKGROUND_RECOVERY='true'; npm --prefix backend test`
- **Result:** **`301 / 301 PASS`** across **`54` suites** (`0` failed, `0` cancelled, `0` skipped, exit code `0`, `185,580.33 ms`).
- **Included Verification Suites:**
  - [separatedAdminRouting.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/separatedAdminRouting.test.js) (`Stage 2C` & `Stage 2D`: separated gateway precedence, dev/prod cookies, CSRF, origin/anti-spoofing, rate limiter, DB privilege isolation, public failure queue & worker recovery, and fault degradation).
  - [cimsOutboxAtomicity.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/cimsOutboxAtomicity.test.js) (`3 / 3` composite suites covering all `14` CIMS transactional outbox scenarios).
  - [ctdmsPhase5Blockers.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/ctdmsPhase5Blockers.test.js) (`Stage R2`, `Stage R3`, `Stage R4`, `Stage R5`).
  - All auth/CSRF (`phase01CoreInfrastructure.test.js`, `secAcceptanceChecklist.test.js`, `wbPilotSync.test.js`) and all 28 state/UT CIMS suites.

## 2. Frontend Unit Tests

- **Command:** `node --test frontend/tests/*.test.mjs`
- **Result:** **`36 / 36 PASS`** across **`5` suites** (`0` failed, `0` skipped, `678.50 ms`), including separated Vite `/api/admin` -> `5001` before `/api` -> `5000` precedence and zero client secret check in [adminDashboard.test.mjs](file:///c:/Desktop/coding/Tourist_guide%202.0/frontend/tests/adminDashboard.test.mjs).

## 3. Frontend Production Build

- **Command:** `npm --prefix frontend run build`
- **Result:** **PASS** (`vite v6.4.6`, `68` modules transformed, built in `2.67 s`, exit code `0`).
