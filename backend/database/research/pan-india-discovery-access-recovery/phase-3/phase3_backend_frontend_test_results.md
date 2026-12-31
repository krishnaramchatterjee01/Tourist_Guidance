# Phase 3 Backend & Frontend Test Results

- **Date:** `2026-12-30`

| Check | Command | Result | Details |
|---|---|---|---|
| Full frontend test suite | `node --test "frontend/tests/*.test.mjs"` | **PASS (`121/121`, `20` suites)** | `970.98 ms`, `0` failures |
| Backend canonical search alias tests | `node --test backend/tests/panIndiaSearchAliases.test.js` | **PASS (`4/4`)** | All 15 aliases + namesake guards + `serializeState()` |
| Backend Perfect Match engine tests | `node --test backend/tests/perfectMatch.test.js` | **PASS (`7/7`)** | Includes CIMS/CTDMS cache tag invalidation & 5,000-row scalability |
| Backend places geo projection tests | `node --test backend/tests/placesGeo.test.js` | **PASS (`7/7`)** | Geo validation, cache isolation, fail-closed checks |
| Backend `districtPlaces.test.js` / full `npm test` | `node --test backend/tests/districtPlaces.test.js` | **DISABLED_BY_DB_POLICY** | `isolatedTestEnv.js:9` intentionally throws `DB_POLICY: historical test environment disabled pending verified fixture setup` |
| Production Vite build | `npm --prefix frontend run build` | **PASS (`2.01 s`)** | `101` modules; `index-B95eQkBF.js` `426.73 kB`, `index-BL-ng7zg.css` `219.56 kB` |
| Git diff hygiene | `git diff --check` | **PASS (exit `0`)** | LF/CRLF notices only; zero conflict markers or trailing whitespace |
| Live API district + search + shared checks | `scratch/verify_phase3_live_api.mjs` | **PASS (`24/24` search, `7/7` shared, `22/22` district HTTP 200)** | Confirmed `0` live attractions on all 15 non-Darjeeling destinations; `78` on Darjeeling reference |
| Phase 2 manifest SHA-256 verification | Inline Node SHA-256 script | **PASS (`16/16`, `0` mismatches)** | All Phase 2 artifacts intact |
