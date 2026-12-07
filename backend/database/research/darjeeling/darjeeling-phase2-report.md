# Darjeeling Phase 2 — Research Reconciliation, Integration & Implementation Report

**Project:** Explore India (`homepage-redesign` branch)  
**Target State / District:** West Bengal (`state_id = 28`) / Darjeeling (`district_id = 6`)  
**Master Reference District:** Purulia (`district_id = 21`)  
**Completion Date:** 2026-12-07

---

## A. Executive Summary
Darjeeling District (`district_id = 6`) has been cleanly reconciled, integrated into the live `explore_india` MySQL database, connected to existing Purulia-compatible APIs and UI templates, and verified end-to-end across desktop (`1440x900`) and mobile (`390x844`) viewports:
- **78 Approved Destinations** (`32 Top Rated` + `46 Offbeat`, 0 overlap) preserved/integrated across Darjeeling Sadar, Jorebunglow–Sukhiapokhri, Darjeeling–Pulbazar, Rangli Rangliot, Kurseong, Mirik, and Matigara/Siliguri.
- **5 Existing Live IDs (`20..24`) Preserved** without delete-and-recreate, enriched with verified coordinates, accessibility, permits, stays, and corrected CIMS primary imagery.
- **2 Corrupted Live Images Safely Replaced** (`Tiger Hill` `id=20` & `Darjeeling Himalayan Railway` `id=22`) with historical rows deactivated and logged in `image_replacement_history`.
- **52 Active Verified CIMS Primary Images** + **26 Honest Neutral Placeholders** (`/images/destination-placeholder.svg`) = **78/78**.
- **225/225 Backend Tests PASS** (including new `darjeelingIntegration.test.js`), **32/32 Frontend Unit Tests PASS**, **Vite Production Build PASS**, **78/78 Live Detail Routes PASS in Chromium**.

---

## B. Phase 1 Research Reconciliation
- Resolved CIMS partition math: Phase 1's `52` CIMS mappings + `28` backlog rows reflected a `2`-row overlap on `tiger-hill` (`id=20`) and `darjeeling-himalayan-railway-toy-train` (`id=22`). Exact partition: **`52` unique mapped + `26` unmapped = `78`**, with `26 + 2 = 28` backlog tracking rows.
- Aligned `visitorInfo.entryFeeStatus` (`confirmed_free` / `confirmed_paid` / `unconfirmed`), `visitorInfo.openingHoursConfirmed`, `visitorInfo.requiredPermissions`, `visitorInfo.seasonalRestrictions`, `transportInfo`, `accessibilityDetails`, `nearbyAttractions` (slug string array), and `highlights` (string) strictly to `spotDetailViewModel.js` & `Place.js`.
- Pruned all cross-subdivision / `>25 km` accommodation links (`295 -> 231` circuit-scoped pairs) and eliminated all OSRM driving-profile routes mislabeled as pedestrian `foot_trek`.

---

## C. Final Approved Destination Inventory
- **Total Approved & Imported:** **78** (`5` preserved existing `id 20..24` + `73` newly inserted)
- **Top Rated (`32`):** Core Darjeeling town/heritage highlights, UNESCO DHR sights (`Batasia Loop`, `DHR Toy Train`, `Ghum Railway Museum`), `Tiger Hill`, `Senchal Lake & WLS`, `Sandakphu`, `Phalut`, `Singalila NP`, `Mirik Sumendu Lake`, `Bokar Monastery`, `Eagle's Crag`, `Dow Hill & Deer Park`, `Netaji Museum (Giddapahar)`, `Makaibari Tea Estate`, `North Bengal Science Centre`, `Savin Kingdom`, `Mahananda WLS (Sukna)`, `Sevoke Kali Mandir`, etc.
- **Offbeat (`46`):** Eco villages and forest hamlets (`Lamahatta Eco Park`, `Lepchajagat`, `Tinchuley`, `Takdah`, `Chatakpur`, `Dawaipani`, `Bara Mangwa`, `Chota Mangwa`, `Sittong`, `Latpanchar`, `Ahaldara`, `Namthing Pokhri`, `Jogighat`, `Bagora`, `Chimney Village`, `Chataidhura`), Singalila base settlements (`Dhotrey`, `Gorkhey`, `Samanden`, `Rimbik`, `Srikhola`, `Gurdum`, `Manebhanjan`, `Chitrey`, `Tonglu`, `Palmajua`), plus quiet local shrines/heritage stops (`St. Mary's Hill`, `Ambotia Shiva Temple`, `Tindharia`, `Thurbo Tea Estate`, `Manjushree Park`, `Jamuni Tourist Complex`, `Ava Art Gallery`, `Old Cemetery`, `St. Andrew's Church`, `Bhutia Busty Monastery`, `Dhirdham Temple`, `Shrubbery Nightingale Park`, `Step Aside`, `Mag-Dhog Yolmowa`, `Samten Choling`, `Kurseong DHR Museum`, `Ganga Maya Park`, `Giddapahar Viewpoint`, `Tingling View Point`, `Roy Villa`).

---

## D. Top Rated and Offbeat Classification Changes
Tracked in [darjeeling-classification-changes.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-classification-changes.json):
1. `Ghum Railway Museum`: Offbeat -> **Top Rated** (UNESCO DHR museum at India's highest station, 2,258 m).
2. `Netaji Subhas Chandra Bose Museum (Giddapahar)`: Offbeat -> **Top Rated** (National heritage house in Kurseong).
3. `Bengal Natural History Museum`: Offbeat -> **Top Rated** (1903 museum inside Padmaja Naidu Zoo campus combo ticket).
4. `Senchal Lake & Wildlife Sanctuary`: Offbeat -> **Top Rated** (`darjeeling.gov.in` flagship 1915 sanctuary beside Tiger Hill).
5. `Sevoke Kali Mandir`: Offbeat -> **Top Rated** (Landmark NH 10 Teesta gorge / Coronation Bridge shrine).

---

## E. Final Maps Verification Status
- **Verified Coordinates (`64` destinations):** Sourced strictly from OSM Nominatim/Overpass (`osm_verified`), Wikimedia Commons EXIF GPS (`wikimedia_exif_verified`), Wikipedia verified monument coordinates (`wikipedia_verified`), or official campus location (`official_verified`). `directionsEnabled = true`.
- **Search-Only Map Locations (`14` destinations):** `Ganga Maya Park`, `Eagle's Crag`, `Giddapahar Viewpoint`, `Dawaipani`, `Chota Mangwa`, `Ahaldara Viewpoint`, `Namthing Pokhri`, `Jogighat`, `Ambotia Shiva Temple`, `Thurbo Tea Estate`, `Manjushree Park`, `Jamuni Tourist Complex`, `Chataidhura`, `Tingling View Point` remain honestly `map_search_only` (`latitude = null`, `longitude = null`, `directionsEnabled = false`), displaying **`Search on Google Maps`** rather than `View on Google Maps`.
- Zero fabricated coordinates or Google Place IDs.

---

## F. Road Accessibility Findings
- **4x4 / Restricted Motor Access:** `Singalila NP`, `Sandakphu`, `Phalut`, `Tonglu`, `Chitrey` (Association Land Rover / 4x4 syndicate past Manebhanjan gate; private sedans barred); `Gorkhey`, `Samanden`, `Gurdum` (pedestrian valley/ridge footpaths beyond roadhead).
- **SUV / High-Clearance Advised:** `Chatakpur` (single-lane steep forest boulder/cement track inside Senchal WLS), `Ahaldara Viewpoint`, `Chota Mangwa`, `Dhotrey`.
- **Good Paved Highway / Town Roads:** `Batasia Loop`, `Ghoom`, `Dali`, `Sumendu Lake`, `North Bengal Science Centre`, `Savin Kingdom`, `Mahananda WLS Gate`, `Sevoke Kali Mandir`.

---

## G. Current Visitor Restrictions
Verified (`2026-12-07`) across authoritative sources:
- **Singalila NP (`Sandakphu`, `Phalut`, `Singalila NP`, `Tonglu`):** Closed June 16–September 15 annually; checkpost hours `7:00 AM–2:00 PM` at `Manebhanjan`; mandatory forest permit, ID proof, registered guide, and syndicate 4x4/trek rules.
- **Senchal WLS (`Chatakpur`, `Senchal Lake`) & `Mahananda WLS (Sukna)`:** Closed June 15–September 15 annually; sanctuary checkpost permits & guide rules apply.
- **Attraction-Specific Notices:** `Padmaja Naidu Zoo`, `HMI`, and `Bengal Natural History Museum` close Thursdays; `Happy Valley` & `Makaibari` close Sun/Mon (factory dormant Nov–Feb); `Step Aside` closes Sundays; `North Bengal Science Centre` closes Holi & Diwali; `Namthing Pokhri` bans wading/handling Himalayan salamanders; `Dow Hill` forest trails daytime only before dusk; `Tiger Hill` pre-dawn Sadar Traffic vehicle token regulated; `Darjeeling Ropeway` seasonal/weather-suspended.

---

## H. Accommodation and Distance Reconciliation
- **32 Verified Properties** across Darjeeling Town, Lepchajagat–Jorepokhari, Takdah–Tinchuley–Lamahatta–Mangwa (including separately modeled `Bara Mangwa` 4-cottage & `Chota Mangwa` 14-cottage units for Darjeeling Blossom Eco Tourism Complex), Chatakpur, Kurseong, Sittong–Latpanchar, Mirik, Singalila foothills/trekkers huts, and Siliguri/Matigara.
- **231 Circuit-Scoped Relationships:**
  - `192` computed OSRM car hill-road / immediate-locality distances (`0.2–25.0 km`).
  - `39` explicitly `unknown` (`distance_km = NULL`, `distance_notes = NULL`) on `map_search_only` places, unpinned hotels, or restricted Singalila pedestrian legs so unknown distances never render on UI cards.

---

## I. Excluded and Unresolved Destinations
Documented in [darjeeling-excluded-entries.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-excluded-entries.json) (none imported into `tourist_places`):
1. `Pony Road (Chowrasta)` — merged into `chowrasta-mall-road`.
2. `Bengal Safari` — Jalpaiguri district (`5th Mile Salugara / Dabgram`).
3. `ISKCON Temple Siliguri` — Jalpaiguri district (`SMC Ward 40`).
4. `Salugara Monastery` — Jalpaiguri district.
5. `Tumling` — Ilam District, Nepal (Indian ridge counterpart `Tonglu` included).

---

## J. Database Backup and Rollback Information
- Pre-integration JSON baseline snapshot: `backend/database/backups/darjeeling-pre-integration-backup-2026-12-07.json` (`states: 36`, `districts: 784`, `tourist_places: 224`, `accommodations: 21`, Darjeeling `ids: [20..24]`).
- Reproducible transactional rollback script: [darjeeling_phase2_rollback.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/rollbacks/darjeeling_phase2_rollback.js).
- Backup script: [backupDarjeelingBaseline.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/scripts/backupDarjeelingBaseline.js).

---

## K. Database Integration Results
Applied cleanly to live `explore_india` (`district_id = 6`):
- **First run:** `addedPlaces: 73`, `updatedPlaces: 5`, `accommodationsUpserted: 32`, `cimsPreserved: 3`, `cimsReplaced: 2`, `cimsInserted: 47`.
- **Second idempotency run:** `addedPlaces: 0`, `updatedPlaces: 78`, `accommodationsUpserted: 32`, `cimsPreserved: 52`, `cimsReplaced: 0`, `cimsInserted: 0`.
- **Final DB Counts (`explore_india`):** `states = 36`, `districts = 784`, `tourist_places = 297` (`Darjeeling = 78`, `32 Top Rated`, `46 Offbeat`, `0` overlap; `Purulia = 56`, `Purulia accommodations = 21` untouched).

---

## L. Existing Destination ID Preservation
Verified intact after integration:
- `ID 20` — `tiger-hill` (`Tiger Hill`, updated `is_top_rated = 1`, `26.994901, 88.285331`)
- `ID 21` — `batasia-loop-war-memorial` (`Batasia Loop & War Memorial`, `27.016680, 88.247097`)
- `ID 22` — `darjeeling-himalayan-railway-toy-train` (`Darjeeling Himalayan Railway (Toy Train)`, `27.038020, 88.263155`)
- `ID 23` — `ghoom-monastery-yiga-choeling` (`Ghoom Monastery (Yiga Choeling)`, `27.007506, 88.246354`)
- `ID 24` — `padmaja-naidu-himalayan-zoological-park` (`Padmaja Naidu Himalayan Zoological Park`, `27.056930, 88.254700`)

---

## M. API Reconciliation Results
Verified via live `explore_india` API queries:
- `/api/states/west-bengal/districts/darjeeling` -> `200 OK` (`78` attractions, `aboutDescription` populated)
- `/api/states/west-bengal/districts/darjeeling/places?category=all` -> `200 OK` (`78`)
- `/api/states/west-bengal/districts/darjeeling/places?category=top-rated` -> `200 OK` (`32`)
- `/api/states/west-bengal/districts/darjeeling/places?category=offbeat` -> `200 OK` (`46`)
- `/api/states/west-bengal/districts/darjeeling/places?search=Tiger` -> `200 OK` (`tiger-hill` returned)
- `/api/states/west-bengal/districts/darjeeling/places/tiger-hill`, `/darjeeling-himalayan-railway-toy-train`, `/ganga-maya-park`, `/savin-kingdom`, `/sandakphu`, `/phalut`, `/gorkhey` -> `200 OK` with accurate CIMS images, accommodations, nearby attractions, `mapVerificationStatus`, and `unknown` distance nulling.
- `/api/states/west-bengal/districts/purulia/places?category=all` -> `200 OK` (`56` places untouched).

---

## N. CIMS Integration and Image Coverage
- **52 Active Primary CIMS Mappings** across **52 distinct Darjeeling destinations** (`3` preserved + `2` replaced + `47` new Wikimedia Commons images), `0` duplicate active mappings, all `52/52` verified HTTP `200` and `AIQualityAssessor` eligible.
- **26 Destinations Using Honest Neutral Placeholder** (`/images/destination-placeholder.svg`, `isPlaceholder = true`).
- **Historical Records Preserved:** `7` inactive `entity_images` rows preserved (`is_active = 0`) + `2` replacement logs in `image_replacement_history`.

---

## O. Incorrect Existing Image Replacements
1. **Tiger Hill (`ID 20`):** Deactivated incorrect `img_id = 2517` (`Amazing Landscape @Satpura Tiger Reserve.jpg`); activated verified `File:View from Tiger Hill.jpg` (`CC BY-SA 4.0`, `Owasim raja ahmed`).
2. **Darjeeling Himalayan Railway (`ID 22`):** Deactivated incorrect `Kanchenjunga_view_from_Bangladesh.jpg`; activated verified `File:Darjeeling Himalayan Railway,toy train (2).jpg` (`CC BY-SA 4.0`, `Syed Sajidul Islam`, GPS `26.68, 88.46`).

---

## P. Remaining Global Image Backlog
Tracked in [darjeeling-image-backlog.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-image-backlog.json):
- `26` destinations currently using `/images/destination-placeholder.svg` awaiting authentic photography (scheduled for Global CIMS Audit after district expansion), plus `Chitrey` held on placeholder due to `"Nepal"` uploader filenames despite Indian GPS.

---

## Q. Page Layout Implementation
- Reused Purulia's data-driven `DistrictLanding.jsx`, `DistrictPlaces.jsx`, `SpotDetail.jsx`, and `districts.css` with **zero custom Darjeeling CSS or duplicate page components**.
- Added one targeted behavior enhancement in [SpotDetail.jsx](file:///C:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/SpotDetail.jsx): Google Maps button renders `Search on Google Maps` (`data-map-mode="search-only"`) for `map_search_only` / `directionsEnabled = false` spots vs `View on Google Maps` (`data-map-mode="verified"`) for verified pins (`Ayodhya Hills` unchanged).
- Fixed nationwide admin search ordering in [imageService.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/imageService.js) so state & district rows appear before tourist-place rows when searching by district name (`phase01CoreInfrastructure.test.js` regression discovered by adding 52 Darjeeling spot images).

---

## R. Purulia Master Reference Compatibility
Confirmed both automated & live browser verification:
- `validatePuruliaDataset.js`: `valid: true, errors: [], warnings: []`.
- Purulia live DB & API: `56` places, `21` accommodations untouched.
- Browser regression: `/states/west-bengal/purulia`, `/places?category=all` (`56`), and `/places/ayodhya-hills-ajodhya-hills` render identically to finalized Master Reference on desktop (`1440x900`) and mobile (`390x844`).

---

## S. Desktop and Mobile Browser Results
Verified live at `http://127.0.0.1:3000`:
- **Desktop (`1440x900`):** Darjeeling Landing, All (`78`), Top Rated (`32`), Offbeat (`46`), Search (`Sandakphu` -> `6`, `Bengal Safari` -> `0`), representative detail checks (`Tiger Hill`, `DHR Toy Train`, `Ganga Maya Park`, `Savin Kingdom`, `Phalut`), plus **all `78/78` detail routes** returned `200`, non-empty headings, loaded images (`naturalWidth > 0` / clean placeholder), `0` console/network errors, and `0` horizontal overflow.
- **Mobile (`390x844`):** Checked Darjeeling Landing, All listing (`78`), and `6` detail pages (`Tiger Hill`, `Ganga Maya Park`, `Savin Kingdom`, `Phalut`, `Sandakphu`, `Bara Mangwa`) with stacked overlay `.sd-acc-card` hotel cards and zero horizontal overflow (`380px <= 390px`).

---

## T. Automated Regression Test Results
- `validateDarjeelingDataset.js`: **PASS** (`valid: true`, `0` errors, `0` warnings).
- `validatePuruliaDataset.js`: **PASS** (`valid: true`, `0` errors, `0` warnings).
- Backend test suite (`npm test` -> `node --test --test-concurrency=1 tests/**/*.test.js`): **225/225 PASS across 47 suites** (including new `darjeelingIntegration.test.js`).
- Frontend unit suite (`node --test frontend/tests/*.test.mjs`): **32/32 PASS across 5 suites**.

---

## U. Production Build Results
- `npm --prefix frontend run build` (`vite build`): **PASS** (`67` modules transformed, clean bundle generated in `3.22s`).

---

## V. Modified and Newly Created Files
- **Modified:**
  - [SpotDetail.jsx](file:///C:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/SpotDetail.jsx) (`Search on Google Maps` distinction for `map_search_only`)
  - [imageService.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/imageService.js) (entity-type tiebreaker sort in `/api/admin/images`)
- **Created:**
  - `backend/database/research/darjeeling/` (12 JSON/MD datasets & reconciliation registers)
  - [darjeeling_phase2_rollback.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/rollbacks/darjeeling_phase2_rollback.js)
  - [backupDarjeelingBaseline.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/scripts/backupDarjeelingBaseline.js)
  - [importDarjeelingDistrict.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/scripts/importDarjeelingDistrict.js)
  - [validateDarjeelingDataset.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/scripts/validateDarjeelingDataset.js)
  - [darjeelingIntegration.test.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/tests/darjeelingIntegration.test.js)
  - `backend/database/backups/darjeeling-pre-integration-backup-2026-12-07.json` (ignored backup artifact)

---

## W. Remaining Blockers and Limitations
- **14 `map_search_only` locations** still lack ground-verified coordinates (`latitude = null`, directions disabled) until GPS survey / official Google Place verification.
- **26 approved destinations** render honest neutral SVG placeholders until verified photography is sourced in the post-expansion Global CIMS Audit.
- **OSRM demo server (`router.project-osrm.org`)** lacks pedestrian footpath graphs for Singalila National Park trails; those legs intentionally remain `distanceMode: 'unknown'` rather than misreporting driving highway loops.
- `browser` subagent sandbox noted `page.evaluate` is unavailable in that harness; all DOM visibility, dimensions, network status codes, console streams, and visual screenshots were captured via built-in Playwright locators, `boundingBox()`, `networkRequests()`, and screenshots.

---

## X. Git Working Tree Status
Clean, strictly scoped to `homepage-redesign` branch:
- `M backend/src/services/images/imageService.js`
- `M frontend/src/pages/SpotDetail.jsx`
- `?? backend/database/research/darjeeling/`
- `?? backend/database/rollbacks/darjeeling_phase2_rollback.js`
- `?? backend/scripts/backupDarjeelingBaseline.js`
- `?? backend/scripts/importDarjeelingDistrict.js`
- `?? backend/scripts/validateDarjeelingDataset.js`
- `?? backend/tests/darjeelingIntegration.test.js`
Zero git commits or pushes executed.

---

## Y. Final Readiness Verdict
**READY FOR PROJECT OWNER REVIEW (PENDING FINAL DARJEELING SIGN-OFF).**  
All Stage A–D technical, database, CIMS, API, responsive UI, and automated/browser verification gates passed cleanly without regressions to Purulia or other districts. Awaiting explicit project owner approval before considering Darjeeling finally signed off.
