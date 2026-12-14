# Stage 04 — Regression, Security & Database Integrity Results

## 1. Automated Verification Counts (Post-Final-Edit)
- **Dedicated Stage 04 Integration Suite (`backend/tests/integration/stage04OutboxReliability.test.js`):** **`6 / 6 PASS`** (`0` fail, `0` skipped, `2,581.1622 ms`).
- **Sequential Isolated Integration Verification (`7` suites via `node --env-file-if-exists=backend/.env.test.local --test --test-concurrency=1`):** **`56 / 56 PASS`** (`0` fail, `0` cancelled, `0` skipped, `24,997.7072 ms`).
- **Full Backend Regression (`npm --prefix backend test`):** **`319 / 319 PASS`** across **`56` suites** (`0` fail, `0` cancelled, `0` skipped, `158,889.7667 ms`).
- **Frontend Regression (`node --test frontend/tests/*.test.mjs`):** **`36 / 36 PASS`** across **`5` suites** (`0` fail, `0` skipped, `329.5742 ms`).
- **Frontend Production Build (`npm --prefix frontend run build`):** **`PASS`** (`vite v6.4.6`, `68` modules transformed, `1.15 s`).
- **Fail-Closed Startup Check (direct spawn without `PHASE5_TEST_DB_PASSWORD`):** Exit code `1` with `PHASE5_ISOLATED_TEST_CONFIG_ERROR`.

## 2. Security Scan & Isolation Verification
- **Repo Secret Scan:** Scanned all `811` committable files (`secretHits: []`, `0` active credentials).
- **Schema Isolation (`phase5_test_user@127.0.0.1` -> `explore_india_phase5_test`):** Cross-schema query on `explore_india.states` rejected with `ER_TABLEACCESS_DENIED_ERROR` (`errno: 1142`).
- **Listening Dev Ports:** `openPorts: []`.

## 3. Database Integrity & Post-Test Cleanliness
- **Live `explore_india` (`mysql-readonly` MCP, `mcp_readonly@127.0.0.1`, MySQL `8.0.46`):** **`EXACT_MATCH`** against pre-Stage-04 & Stage 03 baselines:
  - Fingerprints: `states_fp=614005512`, `districts_fp=532641950`, `places_fp=2875715394`, `acc_fp=187783795`, `tpa_fp=1265831998`, `images_fp=2592114722`, `ei_fp=59970218`.
  - Counts: `36` states, `784` districts, `297` tourist_places (`56` Purulia, `78` Darjeeling), `53` accommodations, `269` tpa, `2656` images, `3151` entity_images (`1847` active), `20` image_jobs, `9` schema_migrations, `23` Purulia directions mismatches.
- **Isolated DBs Post-Test:**
  - `explore_india_phase5_test`: `36` states, `784` districts, `297` places, `2657` images (`id=3081` preserved pre-Stage-04 fixture), `3151` entity_images (`1847` active), `cache_invalidation_outbox=1` (`id=519`, `published`, preserved pre-Stage-04 fixture), `stage04-%` remaining `= 0`.
  - `explore_india_phase4_test`: `36 / 784 / 297 / 2656 / 3151 (1847 active)`, `outbox = null`.
  - `explore_india_cims_test`: `3 / 5 / 2 / 33 / 33 (33 active)`, `outbox = null`.
