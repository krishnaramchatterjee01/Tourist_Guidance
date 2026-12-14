# Stage 1 Regression Verification Report

**Status:** PASS (All backend tests, new Stage 1 CIMS atomicity tests, frontend tests, and production Vite build passed with 0 failures and 0 skips)

## 1. Full Backend Regression Suite (`explore_india_phase5_test`)

- **Command:** `$env:DB_NAME='explore_india_phase5_test'; $env:NODE_ENV='test'; $env:DISABLE_CIMS_SCHEDULER='true'; $env:DISABLE_CIMS_BACKGROUND_RECOVERY='true'; npm --prefix backend test`
- **Result:** **`299 / 299 PASS`** across **`53` suites** (`0` failed, `0` cancelled, `0` skipped, exit code `0`, `175,699.09 ms`).
- **Included Verification Suites:**
  - All 3 composite test blocks (`14 / 14` scenarios) in [cimsOutboxAtomicity.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/cimsOutboxAtomicity.test.js) (also executed standalone cleanly: `3 / 3 PASS`, `38,957.19 ms`).
  - Existing blocker suite (`ctdmsPhase5Blockers.test.js` — `Stage R2`, `Stage R3`, `Stage R4`, `Stage R5`).
  - Existing CIMS image & pilot suites (`westBengalPilot.test.js`, `arunachalPradeshPilot.test.js`, `wbPilotSync.test.js`, `phase01CoreInfrastructure.test.js`, `secAcceptanceChecklist.test.js`, plus all 28 state/UT pilot image suites).

## 2. Frontend Unit Tests

- **Command:** `node --test frontend/tests/*.test.mjs`
- **Result:** **`35 / 35 PASS`** across **`5` suites** (`0` failed, `0` skipped, exit code `0`, `1,571.48 ms`).

## 3. Frontend Production Build

- **Command:** `npm --prefix frontend run build`
- **Result:** **PASS** (`vite v6.4.6`, `68` modules transformed, built in `24.09 s`, exit code `0`).

## 4. Isolated DB & Process Hygiene Check

- Isolated DB post-suite counts: `states = 36`, `districts = 784`, `tourist_places = 297`, `remainingS1Outbox = 0`.
- Active background tasks (`manage_task list`): none.
- Temporary test ports (`15068`, `15069`): closed (`openPorts: []`).
