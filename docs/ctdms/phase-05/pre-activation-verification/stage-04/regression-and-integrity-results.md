# Stage 04 — Regression, Security & Database Integrity Results

## 1. Historical vs Latest Post-`S4-FIX-08..13` Verification Results

### Historical References (Prior Checkpoints)
- Owner baseline (`69201d7`): `6/6` Stage 04, `56/56` isolated, `319/319` backend, `36/36` frontend, Vite build PASS.
- `c4d1657` (`S4-FIX-01..07`): `10/10` Stage 04, `60/60` isolated, `42/42` repeatability, `323/323` backend, `36/36` frontend, Vite build PASS.

### Latest Verified Results (Post-`S4-FIX-08..13` Final Edits)
- **Dedicated Stage 04 Suite (`stage04OutboxReliability.test.js`):** **`15 / 15 PASS`** (`0` fail, `0` cancelled, `0` skipped, **`17,673.1971 ms`**, exit `0`).
- **Sequential Isolated Integration (`7` suites via `--test-concurrency=1`):** **`65 / 65 PASS`** (`0` fail, `0` cancelled, `0` skipped, **`80,247.6171 ms`**, exit `0`).
- **Repeatability Run #2 (`4` isolated suites back-to-back):** **`47 / 47 PASS`** (`0` fail, `0` cancelled, `0` skipped, **`28,476.2107 ms`**, exit `0`) with zero fixture or outbox drift.
- **Full Backend Regression (`npm --prefix backend test`):** **`328 / 328 PASS`** across **`56` suites** (`0` fail, `0` cancelled, `0` skipped, **`126,767.7732 ms`**, exit `0`).
- **Frontend Regression (`node --test frontend/tests/*.test.mjs`):** **`36 / 36 PASS`** across **`5` suites** (`0` fail, `0` skipped, **`1,321.1214 ms`**).
- **Frontend Production Build (`npm --prefix frontend run build`):** **`PASS`** (`vite v6.4.6`, `68` modules transformed, **`3.77 s`**).
- **Fail-Closed Missing-Password Startup:** Exit **`1`** (`PHASE5_ISOLATED_TEST_CONFIG_ERROR` matched).

## 2. Complete Secret Scan & Binary Metadata Inspection (`821` Listed Files)
- **Text Source/Config/Docs/Tests + 19 SQL Files (`811` files):** **`0` credential hits** across all committable text files (updated scan executed cleanly).
- **10 Binary Assets (`S4-FIX-13`: `8` image/icon + `2` `.mp4` videos):**
  - `frontend/public/favicon.ico` (`982 B`): 1 `32x32` entry, `0` trailing bytes, `0` suspicious strings.
  - `frontend/public/himalayan-meadow.jpg`, `frontend/public/kashmir-poster.jpg`, `public/himalayan-meadow.jpg`, `public/kashmir-poster.jpg` (`420,014 B` each): standard `APP0` + `APP2` (`sRGB ICC_PROFILE`), zero EXIF/XMP/IPTC/COM, `0` trailing bytes, `0` suspicious strings.
  - `frontend/public/images/logo.png`, `frontend/public/logo.png`, `frontend/src/assets/images/logo.png` (`175,354 B` each): `IHDR`, `44` `IDAT`, `IEND` only — zero `tEXt`/`iTXt`/`zTXt`, `0` trailing bytes, `0` suspicious strings.
  - `frontend/public/explore-india-hero-v5-zoom-clouds.mp4`, `public/explore-india-hero-v5-zoom-clouds.mp4` (`6,121,970 B` each): `ftypisom` header, `0` suspicious strings.
- **Schema Isolation (`ER_TABLEACCESS_DENIED_ERROR` on `explore_india.states`):** Verified for all 3 accounts (`phase5_test_user`, `ctdms_phase4_test`, `cims_test_user`).

## 3. Non-Truncated Live vs Isolated Integrity Verification
Executed identical non-truncated **`BIT_XOR(CRC32(...))`** across all 7 core catalog/CIMS tables (`GROUP_CONCAT` truncation eliminated):
- **Live `explore_india` (`mysql-readonly` MCP):**
  - Checksums: `states_xor=2279425951`, `districts_xor=3706872069`, `places_xor=1172117754`, `acc_xor=1149321870`, `tpa_xor=1265831998`, `images_xor=465836725`, `ei_xor=3508875832` (`acc_xor` discrepancy `3504100696` vs `187783795` reconciled cleanly as `@@group_concat_max_len=1024` truncation vs `BIT_XOR`).
  - Counts: `36 / 784 / 297 (56 Purulia, 78 Darjeeling) / 53 / 269 / 2656 / 3151 (1847 active) / 20 image_jobs / 9 migrations / 23 Purulia directions mismatches / live_has_outbox=0`.
  - *Coverage limitation:* Non-core auxiliary tables outside those 7 checked queries (e.g., `image_jobs`, `image_provider_usage`, `destination_collections`) were checked by counts/isolation boundary rather than row-level `BIT_XOR`.
- **Isolated DBs Post-Run:**
  - `explore_india_phase5_test`: Exact match on `states_xor`, `districts_xor`, `places_xor`, `acc_xor`, `tpa_xor`, `ei_xor`; `images=2657` (`id=3081` synthetic preserved, `images_xor=2453454045`), `outbox=1` (`id=2444`, `'published'`), `stage04Remaining=0`.
  - `explore_india_phase4_test`: Exact `100%` `BIT_XOR` + count match vs live `explore_india` across all 7 tables (`outbox=null`).
  - `explore_india_cims_test`: Clean baseline `3 / 5 / 2 / 33 / 33 (33 active)`.
