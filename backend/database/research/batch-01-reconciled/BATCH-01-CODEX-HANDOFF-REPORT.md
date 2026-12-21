# CTDMS Phase 6 — Batch 01 Step 2: Research Verification & Dataset Reconciliation Handoff Report

**Final Verdict:** **`BATCH_01_RESEARCH_RECONCILIATION_COMPLETE`**  
**Repository Baseline:** `mcp-and-ctdims-integration` @ `be1abe7c3b0f22776cc06e264412090c168f3918`  
**Original Baseline:** `backend/database/research/batch-01/` (`0` files modified)  
**Reconciled Workspace:** `backend/database/research/batch-01-reconciled/` (`0` DB writes, `0` app/validator edits, `0` Git writes)  
**Deferred Gate Status:** `STAGE_04_VERIFICATION_DEFERRED`

---

## 1. Executive Summary

Completed research verification and strict CTDMS schema reconciliation for Batch 01 (**Kalimpong**, **Jalpaiguri**, and **Alipurduar**):
- Resolved all **`818`** strict `schemaValidator.js` incompatibilities from Step 1 down to **`0` errors** and **`0` warnings** across all 3 reconciled manifests using explicit, evidence-backed enumerations (without blind bulk overrides or validator weakening).
- Verified **`95`** destination records (`53` Kalimpong, `25` Jalpaiguri, `17` Alipurduar; `31` Top Rated, `64` Offbeat; `83` net-new, `12` existing DB references) with **`35` `publishable`**, **`57` `publishable_with_advisory`**, and **`3` `informational_only`** dispositions (`mouchuki`, `todey-tangta`, `bakla-beel`).
- Verified **`26`** accommodations (`100%` resolved `zoneName`), **`227`** accommodation distance records (`113` OSRM driving, `12` trek-only, `102` unknown), **`51`** unique open-licensed Wikimedia Commons destination image candidates (`0` duplicate files), and **`44`** deduplicated image backlog entries across `44` unique destinations (`51 + 44 = 95`).

---

## 2. Reconciled District Inventory & Delta Comparison

| Metric | Kalimpong (Before -> After) | Jalpaiguri (Before -> After) | Alipurduar (Before -> After) | Batch 01 Total |
|---|---:|---:|---:|---:|
| Approved Destinations | `53 -> 53` | `25 -> 25` | `17 -> 17` | **`95`** |
| Top Rated / Offbeat | `15 / 38` | `10 / 15` | `6 / 11` | **`31` / `64`** |
| Existing DB Refs (`12`) / Net-New (`83`) | `4 / 49` | `4 / 21` | `4 / 13` | **`12` / `83`** |
| `publishable` / `publishable_with_advisory` / `informational_only` | `24 / 27 / 2` | `10 / 15 / 0` | `1 / 15 / 1` | **`35` / `57` / `3`** |
| Verified Pins / Map Search-Only | `20 / 33` -> `20 / 33` | `12 / 13` -> `13 / 12` | `6 / 11` -> `8 / 9` | **`41` / `54`** |
| Accommodations (`zoneName` Resolved) | `11` (`0 -> 11`) | `9` (`0 -> 9`) | `6` (`0 -> 6`) | **`26`** (`100%`) |
| Distance Rows (OSRM / Trek / Unknown) | `126` (`60 / 4 / 62`) | `61` (`35 / 0 / 26`) | `40` (`18 / 8 / 14`) | **`227`** (`113 / 12 / 102`) |
| Unique CIMS Image Candidates | `29 -> 28` | `13 -> 13` | `10 -> 10` | **`51`** |
| Image Backlog Entries | `24 -> 25` | `12 -> 12` | `8 -> 7` | **`44`** (`44` unique slugs) |
| Strict `schemaValidator.js` Errors | `452 -> 0` | `218 -> 0` | `148 -> 0` | **`818 -> 0`** |

---

## 3. Contract Incompatibility Resolution (`818 -> 0` Errors)

Mapped every raw Step 1 non-conforming value against [schemaValidator.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/schemaValidator.js) (`destination` audit details preserved in `reconciliationAudit` and [field-and-enum-mapping-register.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/field-and-enum-mapping-register.json)):

1. **`publicationStatus` (`95` errors):** `approved_research_staged` mapped cleanly via access, hazard, and site verification completeness to `publishable` (`35`), `publishable_with_advisory` (`57`), and `informational_only` (`3`: `mouchuki`, `todey-tangta`, `bakla-beel` where frontier access, unpinned trails, or missing public infrastructure warrant non-promotional display).
2. **`publicAccessStatus` (`95` errors):** `permit_required` / `restricted_hours_or_permission` -> `permission_required` (`19`); `yelbong` monsoon canyon closure -> `seasonal` (`1`); `bindu`, `todey-tangta`, `khuttimari-forest`, `baikunthapur-forest`, `rajabhatkhawa`, `totopara` -> `restricted` (`6`); `bakla-beel` -> `unconfirmed` (`1`); verified open/ticketed parks & public grounds -> `open` (`68`).
3. **`travelAdvisoryStatus` (`95` errors):** Protected wildlife corridors & severe canyon/cave flood trails -> `significant_hazards` (`12`); monsoon/steep/border/forest cautions & `safetyNotes` -> `precautions_required` (`47`); open verified spots with no identified hazards -> `none_identified` (`35`); `bakla-beel` -> `insufficient_info` (`1`).
4. **`mapVerificationStatus` (`38` errors + `3` verified coordinate upgrades):** `osm_verified` & `official_verified` -> `verified_pin` (`38` existing + `3` newly verified from Wikipedia/official portals = `41`); remaining `54` stay `map_search_only` (`latitude: null`, `longitude: null`, `directionsEnabled: false`).
5. **`physicalAccessibility` (`15` errors):** `challenging` -> `difficult` (`10` Kalimpong, `5` Alipurduar).
6. **Accommodations `zoneName` (`26` errors + `454` cascading ref errors):** Derived exact `zoneName` for all `26` stays strictly from each stay's verified `location` and district context, resolving all `227` spot references and `227` distance references (`480` combined errors eliminated). Added `stateSlug: 'west-bengal'`, `googleMapsUrl`, `coordVerificationStatus`, `tariffRange`, and `verificationStatus` (`25` `verified_operational`, and `1` `unverified` for `acc-apd-hollong-bungalow`).

---

## 4. Key Research Findings & Verification Highlights

### Coordinate Upgrades & Directions Safety
- **`bengal-safari-park` (Jalpaiguri):** Upgraded from `map_search_only` to `verified_pin` (`26.7900, 88.4450`, `directionsEnabled: true`) using official West Bengal Zoo Authority park coordinates (`northbengalwildanimalspark.in`).
- **`chilapata-forest` (Alipurduar, ID `4`):** Upgraded from `map_search_only` to `verified_pin` (`26.550556, 89.379722`, `directionsEnabled: true`) using Wikipedia geographic entry (`26°33′02″N 89°22′47″E`).
- **`buxa-fort-tiger-reserve` (Alipurduar, ID `2`):** Upgraded from `map_search_only` to `verified_pin` (`26.7551, 89.5803`) from Wikipedia (`26°45′18″N 89°34′49″E`), with **`directionsEnabled: false`** preserved because the final `4.5 km` from Santalabari Zero Point is trek-only.
- **Anti-Guessing Restraint:** Candidate hits with rounded town centroids (`Salugara Monastery` `26.71, 88.43`, `Kalimpong Science Centre` `~27.08, 88.47`, `Pine View Nursery` blog `27.0667, 88.4667`) were rejected and retained cleanly on `map_search_only`.

### Hollong Forest Bungalow (`acc-apd-hollong-bungalow`)
- Confirmed gutted by the June 18, 2024 electrical fire; ~Rs 3.85 crore concrete-core wood-panel rebuild approved with PWD DPR, awaiting MoEF clearance before commercial bookings resume -> marked `operationalStatus: "under_reconstruction"`, `verificationStatus: "unverified"`.

### Mandatory Jayanti (`ID 3`) & Image Candidate Investigation
1. **Why Raw `batch-01` Disagreed:** `alipurduar-image-backlog.json` contained two duplicate rows for `jayanti-river-mahakal-cave` (`ID 3`), both claiming `File:Jayanti river Alipurduar.jpg` was staged in `alipurduar-image-candidates.json` when no candidate for `ID 3` was present, while `buxa-tiger-reserve` carried `File:Jayanti_river_at_Buxa_tiger_reserve_01.jpg` (`Jprojit`, `CC BY-SA 4.0`, `2992x2992`).
2. **Wikimedia Commons Audit:** `File:Jayanti_river_Alipurduar.jpg` (`Ratul02`, `CC BY-SA 4.0`, `4928x3264`) exists on Commons, depicts Jayanti River, **and carries a Commons digital watermark/credit notice**. `File:Jayanti_river_at_Buxa_tiger_reserve_01.jpg` genuinely shows the Jayanti River inside Buxa Tiger Reserve (`Jprojit`) and belongs to `buxa-tiger-reserve`.
3. **Reconciled Action:** Deduplicated Alipurduar backlog cleanly to `1` row for `ID 3` flagging `CRITICAL_SEED_DEFECT` (`Caterpillar_of_Tailed_Jay`), recorded both Commons files honestly in `proposedReplacementOptions`, and performed zero silent reassignment.
4. **Kalimpong Lava Duplicate & `mangal-dham` Validator Defect:** Removed duplicate `File:Kagyu Thekchen Ling Lava Monastery...` from `lava` town (keeping it on `lava-monastery`), moved `lava` to `kalimpong-image-backlog.json` (noting candidate `File:Lava_in_May,_2025_in_Kalimpong,_West_Bengal_13.jpg` by `Pinakpani`, `CC BY 4.0`), and documented **`mangal-dham`** whose valid Wikimedia photo (`File:Mangal Dham Temple - Kalimpong (1).jpg`) triggers a false-positive rejection in `AIQualityAssessor` due to substring `"manga"` in `"Mangal"`.

### Existing Destination Identity Reconciliation (`IDs 1..4, 33..36, 41..44`) & Pending Candidates
- Preserved all **`12`** legacy IDs (`legacyReconciliation` arrays populated in all 3 manifests) with explicit protection governance on `ID 3` (Jayanti + separated `mahakal-cave`), `ID 34` (`murti-river` + separated `chapramari-wildlife-sanctuary`), and `ID 35` (`samsing` in Jalpaiguri `id=9` + separated `suntalekhola` & `rocky-island` in Kalimpong `id=11`).
- Retained all **`5`** pending candidates separately (`Gauripur House`, `Mulkharka Lake`, `Silent Valley`, `Sarojendra Deb Raikat Kala Kendra`, `Torsa Riverside Locations`) without expanding Batch 01 scope (`95`).

---

## 5. Offline Validation Evidence & Defects Flagged for Codex

1. **`loadManifest` + `validateLoadedDataset` (`schemaValidator.js`):** **PASS (`0` errors, `0` warnings)** across Kalimpong (`53/11/126/28`), Jalpaiguri (`25/9/61/13`), and Alipurduar (`17/6/40/10`).
2. **Cross-District Uniqueness (Explicit Check Including `purulia` & `darjeeling`):** **`0` collisions** across all `95` Batch 01 slugs/`sourceId`s vs Purulia (`89`) and Darjeeling (`78`).
3. **`evaluateCimsCandidateCompatibility` (`cimsCompatibility.js`):** **`50 / 51` PASS** (`13/13` Jalpaiguri, `10/10` Alipurduar, `27/28` Kalimpong — sole failure is `AIQualityAssessor` substring bug on `mangal-dham`).
4. **Synthetic `reconcileManifestWithDb` Offline Check:** Confirmed `83` net-new + `12` matched IDs (`1..4`, `33..36`, `41..44`), with `PROTECTED_BATCH01_LEGACY_IDS` blocking IDs `3`, `34`, and `35` cleanly unless explicitly authorized in Phase 6.
5. **Known Script/Validator Defects Logged for Codex (Not Modified Here):**
   - `backend/scripts/validateBatch01Datasets.js` line 8 points `PURULIA_DEST` to `../database/research/purulia-tourist-spots.json` instead of `../database/research/purulia/purulia-tourist-spots.json`.
   - `backend/src/services/images/aiQualityAssessor.js` uses unanchored substring `'manga'` matching `'Mangal Dham'`.
   - `bengal-safari-park` and `chilapata-forest` distances remain `unknown_coordinates_unpinned` for Step 3 live OSRM calculation (never substituted with straight-line estimates).

---

## 6. Complete Deliverable Index (All Inside `backend/database/research/batch-01-reconciled/`)

1. Kalimpong reconciled dataset & manifest (`kalimpong/*`, `kalimpong.reconciled-manifest.json`)
2. Jalpaiguri reconciled dataset & manifest (`jalpaiguri/*`, `jalpaiguri.reconciled-manifest.json`)
3. Alipurduar reconciled dataset & manifest (`alipurduar/*`, `alipurduar.reconciled-manifest.json`)
4. [field-and-enum-mapping-register.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/field-and-enum-mapping-register.json)
5. [batch-01-source-verification-register.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/batch-01-source-verification-register.json)
6. [accommodation-reconciliation-register.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/accommodation-reconciliation-register.json)
7. [image-candidate-and-licensing-register.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/image-candidate-and-licensing-register.json)
8. [existing-destination-identity-register.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/existing-destination-identity-register.json)
9. [unresolved-research-backlog.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/unresolved-research-backlog.json)
10. [dataset-change-and-count-reconciliation.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/dataset-change-and-count-reconciliation.json)
11. [sha256-output-manifest.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/sha256-output-manifest.json)
12. [BATCH-01-CODEX-HANDOFF-REPORT.md](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-reconciled/BATCH-01-CODEX-HANDOFF-REPORT.md)
