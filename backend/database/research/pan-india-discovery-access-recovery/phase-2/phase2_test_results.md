# Phase 2 Test & Browser Verification Results

- **Date:** `2026-12-30`
- **Device Scope Disclaimer:** Automated desktop/tablet/mobile browser checks ran in Playwright Chromium emulation. **Physical smartphone UAT: `NOT TESTED`.**

## 1. Automated Unit & Integration Suites
| Suite / Check | Command | Result | Details |
|---|---|---|---|
| Frontend test suite | `node --test "frontend/tests/*.test.mjs"` | **PASS (`121/121`, `20` suites)** | Updated `exploreFeatures.test.mjs` for `/discover` relocation + legacy `/explore` retention; added `/discover` / `/explore` / `/explore/perfect-match` assertions in `scrollPolicy.test.mjs` |
| Backend canonical search alias tests | `node --test "backend/tests/panIndiaSearchAliases.test.js"` | **PASS (`4/4`, `1` suite)** | Covers all 15 aliases, namesake guards, and `serializeState()` canonical URLs |
| Full backend suite (`npm test`) | Not executed | **NOT RUN** | Requires isolated test DB env (`.env.test.local` only holds test passwords without full isolated server start in this session) |
| Frontend production build | `npm --prefix frontend run build` | **PASS** | Vite v6.4.6, 101 modules transformed, `dist/assets/index-B95eQkBF.js` (`426.73 kB`), `index-BL-ng7zg.css` (`219.56 kB`) |
| Git diff hygiene | `git diff --check` | **PASS (exit `0`)** | Zero whitespace/conflict errors (LF/CRLF notices only) |

## 2. Live API Search & Shared Endpoint Verification
Executed `scratch/verify_live_search_api.mjs` against live Express backend (`http://localhost:5000`, MySQL `explore_india` `8.0.46`):
- **Search Aliases & Ambiguity Guards:** **`24/24 PASS`, `0` failures, `0` `.html` URLs emitted** (see `phase2_search_alias_validation.csv`).
  - `jaipur` / `pink city`: resolved `Jaipur, Rajasthan` + `Rajasthan`; zero `Joypur` / WB matches.
  - `udaipur` / `city of lakes`: excluded `Chhota Udaipur`.
  - `rishikesh`: returned `Rishikesh (Dehradun)`, `Rishikesh (Tehri Garhwal)`, `Rishikesh (Pauri Garhwal)`, `Uttarakhand`.
  - `goa`: returned `Goa` first, followed by `North Goa`, `South Goa`, `Kushavati`.
  - `umiam lake`: returned `Umiam Lake (Ri Bhoi)` only; excluded `East Khasi Hills`.
  - `kashi`: ranked `Varanasi` first; excluded `Kashipur Rajbari`.
  - `alleppey` & `alappuzha`: both returned `/state/kerala/alappuzha`.
  - `port blair` & `sri vijaya puram`: both returned `/state/andaman-and-nicobar-islands/south-andaman`.
  - `ladakh` & `leh ladakh`: UT vs District cleanly distinguished.
- **Shared APIs:**
  - `GET /api/health` → `200` (`success: true`)
  - `GET /api/states` → `200` (`36` rows, `hasLegacyHtmlUrl: false`)
  - `GET /api/destinations` → `200` (`16` rows)
  - `GET /api/top-places` → `200` (`16` rows)
  - `GET /api/featured` → `200` (`unionTerritories: 8`, `explore: 6`, `topPlaces: 6`)
  - `GET /api/recommendations/facets` → `200` (`totalEligible: 290`, `statesCount: 2`)

## 3. Playwright Chromium Responsive Browser Evidence
Verified against live Vite dev server (`http://127.0.0.1:3000`) + live backend (`http://localhost:5000`):
- **Routes checked (`1440×900` Light):** `/discover` (`5` feature cards, `0` `#explore-grid`, title verified), `/explore` (`16` legacy cards, `0` `.explore-features-section`), `/explore/perfect-match` (`backLinkHref: /discover`), `/states`, `/states/regions` (`36` `.state-card`), `/top-places` (`16` `.place-card`), `/credits` (`12` `.credits-card`), `/state/rajasthan/udaipur`, `/state/goa/kushavati` — **ALL `hOverflow: false`!**
- **6-Viewport Responsive Check on `/discover`:** `1440×900`, `1366×768`, `768×1024`, `430×932`, `390×844`, `320×700` — **ALL `hOverflow: false`!**
- **Small-mobile Legacy `/explore` (`320×700`):** `hOverflow: false`.
- **Card 01 Navigation on `/discover`:** Clicked `Perfect Match` after `data-animation-stage="ready"` → navigated to `http://127.0.0.1:3000/explore/perfect-match`.
- **Homepage Audit:** `discoverMoreHref: "/states"`, `navExploreHref: "/discover"`, `hasFooterDiscover: true`, `hasFooterExplore: true`, `canonicalCardCount: 12`, `allLinksPerfectMatch: true`.
- **Live Autocomplete UI:** Typed `alleppey` → `Alappuzha (Alleppey)`; typed `rishikesh` → `Rishikesh (Dehradun)`, `Rishikesh (Tehri Garhwal)`, `Rishikesh (Pauri Garhwal)`, `Uttarakhand`; typed `jaipur` → `Jaipur` (`Rajasthan`), `Rajasthan`.
- **Visual Screenshots Verified:** `p2_discover_1440_light.png`, `p2_discover_1440_dark.png`, `p2_discover_390_light.png`, `p2_explore_legacy_1440.png` (saved in conversation artifacts directory).
- **Runtime Errors:** `pageErrors: []` (`0`). One pre-existing unrelated React warning noted on `States.jsx` (`fetchPriority` camelCase prop on `<img>`). `net::ERR_ABORTED` entries came from normal `AbortController` cancellation during rapid route switches.
