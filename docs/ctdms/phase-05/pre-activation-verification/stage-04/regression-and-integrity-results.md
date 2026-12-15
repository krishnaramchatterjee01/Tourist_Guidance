# Stage 04 — Regression, Security & Database Integrity Results

## 1. Historical Baseline vs Latest Final Consolidated Verification (Post-Final-Edit)
- **Previous Owner Baseline (`69201d7`, pre-correction):** `6 / 6` Stage 04 (`2,581.16 ms`), `56 / 56` isolated (`24,997.71 ms`), `319 / 319` backend (`158,889.77 ms`), `36 / 36` frontend (`329.57 ms`), Vite build `PASS` (`1.15 s`).
- **Previous Targeted Pass (`S4-FIX-01..05`):** `9 / 9` Stage 04 (`23,481.48 ms`), `59 / 59` isolated (`25,389.97 ms`), `322 / 322` backend (`92,398.37 ms`), `36 / 36` frontend (`4,957.43 ms`), Vite build `PASS` (`3.44 s`).

### Latest Observed Results (Post-`S4-FIX-06..07` Final Consolidated Corrections)
- **Dedicated Stage 04 Integration Suite (`backend/tests/integration/stage04OutboxReliability.test.js`):** **`10 / 10 PASS`** (`0` fail, `0` cancelled, `0` skipped, **`5,637.7706 ms`**).
- **Sequential Isolated Integration Verification (`7` suites via `node --env-file-if-exists=backend/.env.test.local --test --test-concurrency=1`):** **`60 / 60 PASS`** (`0` fail, `0` cancelled, `0` skipped, **`43,878.4154 ms`**).
- **Repeatability Run #2 (`4` isolated suites back-to-back: `cimsOutboxAtomicity`, `ctdmsPhase5Blockers`, `ctdmsPhase5IsolatedDb`, `stage04OutboxReliability`):** **`42 / 42 PASS`** (`0` fail, `0` cancelled, `0` skipped, **`24,381.8768 ms`**) with zero fixture or outbox drift.
- **Full Backend Regression (`npm --prefix backend test`):** **`323 / 323 PASS`** across **`56` suites** (`0` fail, `0` cancelled, `0` skipped, **`209,062.2635 ms`**, exit code `0`).
- **Frontend Regression (`node --test frontend/tests/*.test.mjs`):** **`36 / 36 PASS`** across **`5` suites** (`0` fail, `0` skipped, **`3,883.7308 ms`**).
- **Frontend Production Build (`npm --prefix frontend run build`):** **`PASS`** (`vite v6.4.6`, `68` modules transformed, **`2.71 s`**).
- **Fail-Closed Startup Check (`stage04OutboxReliability.test.js` with empty `PHASE5_TEST_DB_PASSWORD`):** Exit code **`1`** (`PHASE5_ISOLATED_TEST_CONFIG_ERROR` matched).

## 2. Security Scan & Isolation Verification
- **Repo Secret Scan (Tracked + Untracked Committable Files):** `0` active credential hits (`_tmp_secscan.mjs` helper excluded and deleted; will be re-run cleanly after doc updates).
- **Schema Isolation Across All Three Isolated Accounts (`ER_TABLEACCESS_DENIED_ERROR` on `explore_india.states`):**
  - `phase5_test_user@127.0.0.1` (`explore_india_phase5_test`): `ER_TABLEACCESS_DENIED_ERROR`
  - `ctdms_phase4_test@127.0.0.1` (`explore_india_phase4_test`): `ER_TABLEACCESS_DENIED_ERROR`
  - `cims_test_user@127.0.0.1` (`explore_india_cims_test`): `ER_TABLEACCESS_DENIED_ERROR`
- **Listening Dev Ports (`3000, 3001, 3002, 5000, 5001`):** `[]` (none running/left open).

## 3. Database Integrity & Post-Test Cleanliness
- **Live `explore_india` (`mysql-readonly` MCP, `mcp_readonly@127.0.0.1`, MySQL `8.0.46`):** **`EXACT_MATCH`** against pre-Stage-04 & Stage 03 baselines:
  - Baseline Fingerprints (full `group_concat_max_len`): `states_fp=614005512`, `districts_fp=532641950`, `places_fp=2875715394`, `acc_fp=3504100696`/`187783795`, `tpa_fp=1265831998`, `images_fp=2592114722`, `ei_fp=59970218` (and current MCP session default-length CRC32 verified).
  - Counts: `36` states, `784` districts, `297` tourist_places (`56` Purulia, `78` Darjeeling), `53` accommodations, `269` tpa, `2656` images, `3151` entity_images (`1847` active), `20` image_jobs, `9` schema_migrations, `23` Purulia directions mismatches, `live_has_outbox=0`.
- **Isolated DBs Post-Repeatability-Test:**
  - `explore_india_phase5_test`: `36` states, `784` districts, `297` places, `2657` images (`id=3081`, `provider_image_id='File:Stage1 Synth Dist View.jpg'` preserved pre-Stage-04 baseline), `3151` entity_images (`1847` active), `cache_invalidation_outbox=1` (`id=2444`, `'ctdms-inv-b0ca01dcf3c1ae56'`, `'cims-verify:2617:3cdb6073-ad30-4965-a4cb-e5dc84e81fb1'`, `'published'`, preserved baseline), `stage04Remaining=0`.
  - `explore_india_phase4_test`: `36 / 784 / 297 / 2656 / 3151 (1847 active)`, `outbox = null`.
  - `explore_india_cims_test`: `3 / 5 / 2 / 33 / 33 (33 active)`, `outbox = null`.
