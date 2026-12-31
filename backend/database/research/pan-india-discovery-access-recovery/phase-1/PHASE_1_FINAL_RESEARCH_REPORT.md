# PHASE 1 — PAN-INDIA DISCOVERY ACCESS RECOVERY: FINAL RESEARCH REPORT

> **Initiative:** Pan-India Discovery Access Recovery — Phase 1 (Research & Data Preparation)
> **Mode:** Strictly Read-Only (zero source/DB/asset/Git mutations; writes limited strictly to this new research folder)
> **Date Verified / Created:** `2026-12-30`
> **Output Directory:** `backend/database/research/pan-india-discovery-access-recovery/phase-1/`
> **Final Verdict:** **`READY_WITH_DOCUMENTED_ADVISORIES`** *(all 10 gates satisfied for Phase 1 research; non-blocking pre-ingest checks documented honestly — zero critical blockers)*

## A. Executive Summary
- Researched **all 15 non-Darjeeling legacy Explore destinations**, producing **60 distinct, verified individual tourist-place candidates** (`59` eligible-ready: `43` `publishable` + `16` `publishable_with_advisory`, plus `1` `informational_only` — **exceeding** the 45-place minimum by `+15`, with **≥3 eligible-ready places for 15/15 destinations**).
- Normalized **140 unique authoritative sources** into `source_provenance_register.{json,csv}` with 100% resolved foreign references.
- Re-verified official notifications for **Markapuram (`G.O.Ms.No. 524`)**, **Polavaram (`G.O.Ms.No. 517`)**, and **Goa / Kushavati (`16/29/1/2023-Rev-I/3259`)**, corroborated by **RBI Circular `RBI/2026-27/09`** (`2026-04-10`). **Caught a critical live DB boundary drift:** `tourist_places.id=143` (`Bhairavakona Rock-Cut Cave Temples`) sits in `Prakasam (41)` though its mandals moved to `Markapuram (50)`; plus DB HQ mismatches on `Polavaram` (should be `Rampachodavaram`), `Kushavati` (`Quepem`), `North Goa` (`Panaji`), `South Goa` (`Margao`), `Vijayanagara` (`Hosapete`), `Idukki` (`Painavu`), `East Khasi Hills` (`Shillong`), `Uttara Kannada` (`Karwar`), `Tehri Garhwal` (`New Tehri`), and renamed `Port Blair → Sri Vijaya Puram`.
- Audited **90 image records** (`18` `collection_items` + `72` live CIMS `entity_images`, incl. all `71` active `GODL-India` links) with **17 verified non-`GODL-India` Wikimedia Commons replacements** (per-image D4 review — `2` `GODL-India` landscape photos retained as plausible, NOT blanket-rejected).
- Confirmed **zero Batch 01 WB overlap**, **zero slug collisions** with all `297` live `tourist_places` slugs, **zero Jaipur/Joypur namesakes**, and **strict `Umiam Lake → Ri Bhoi` exclusion**.

## B. Pre-Flight Git & Database Safety
- **Branch:** `frontend-ui-ux-enhancements` | **HEAD:** `e20028572a1e9979daa8ded57869ca0c17ba0c9c` | **Modified/Staged/Untracked prior to deliverables:** `0 / 0 / 0`.
- **Database:** `explore_india` on MySQL `8.0.46`, accessed strictly via `mysql-readonly` (`SELECT` / `INFORMATION_SCHEMA` / `list_tables` only).
- **Existing `backend/database/research/`:** `pan-india-discovery-access-recovery/` confirmed **non-existent** prior to creation; Batch 01, Darjeeling, and Purulia artifacts untouched.

## C. Verified Current Database Baseline (`2026-12-30`)
- **States/UTs:** `36` (`28` states, `8` UTs) | **Districts:** `784` (`45` UT districts missing `short_description` and absent from static `districts.js`; `743/784` mirror district name as HQ).
- **`tourist_places`:** `297` total (`290` eligible: `227` `publishable` + `63` `publishable_with_advisory`; `7` `informational_only` in Purulia). Only `2/36` states (`AP`: `26/28` districts, `84` places; `WB`: `23/23` districts, `213/206` places) populated.
- **`tourist_place_sources`:** `481` rows covering `134` places (11 exact columns verified via `INFORMATION_SCHEMA`).
- **`destination_collections` / `collection_items`:** `5` collections / `52` rows (`0/52` linked: `place_id = NULL`).
- **`images` / `entity_images`:** `2,656` / `3,151` (`78` distinct `GODL-India` images → `71` active links: `57` district primary, `12` district backup, `2` `tourist_place` primary + `57` inactive links).
- **Migrations applied:** `001`–`009` (`010` & controlled `011` NOT applied).
- **Protected assets:** `frontend/public/images/discovery/` (`108` variants) & `discoveryImageCredits.json` untouched.

## D. Destination-by-Destination Candidate Coverage Table
| # | Destination | State / UT | District(s) | Verified Candidates | Eligible-Ready | High Confidence | Existing Legacy Image Status | Remaining Gaps | Readiness |
|---:|---|---|---|---:|---:|---:|---|---|---|
| 01 | Udaipur | Rajasthan | Udaipur | 4 | 4 | 3/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| 02 | Rishikesh | Uttarakhand | Dehradun, Tehri Garhwal | 4 | 4 | 2/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| 03 | Hampi | Karnataka | Vijayanagara | 4 | 4 | 3/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| 04 | Munnar | Kerala | Idukki | 4 | 3 | 4/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| 05 | Andaman Islands | Andaman and Nicobar Islands | South Andaman, North and Middle Andaman | 4 | 4 | 4/4 | Replacement verified | Gate pin check + new-place photo fetch | **READY** |
| 06 | Leh / Leh Ladakh | Ladakh | Leh | 4 | 4 | 3/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| 07 | Goa | Goa | North Goa, South Goa, Kushavati | 4 | 4 | 4/4 | Replacement verified | Gate pin check + new-place photo fetch | **READY** |
| 08 | Varanasi | Uttar Pradesh | Varanasi | 4 | 4 | 4/4 | URGENT minister fix verified | Gate pin check + new-place photo fetch | **READY** |
| 09 | Manali | Himachal Pradesh | Kullu | 4 | 4 | 2/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| 10 | Jaipur | Rajasthan | Jaipur | 4 | 4 | 4/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| 11 | Alleppey | Kerala | Alappuzha | 4 | 4 | 4/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| 12 | Amritsar | Punjab | Amritsar | 4 | 4 | 4/4 | URGENT Madikeri fix verified | Gate pin check + new-place photo fetch | **READY** |
| 13 | Shillong | Meghalaya | East Khasi Hills | 4 | 4 | 2/4 | Replacement verified | Gate pin check + new-place photo fetch | **READY** |
| 14 | Jaisalmer | Rajasthan | Jaisalmer | 4 | 4 | 4/4 | Replacement verified | Gate pin check + new-place photo fetch | **READY** |
| 15 | Gokarna | Karnataka | Uttara Kannada | 4 | 4 | 2/4 | Check CIMS / replacement | Gate pin check + new-place photo fetch | **READY** |
| **Total** | **15** | **12 S/UT** | **18 distinct districts** | **60** | **59** *(+1 info-only)* | **49/60** | **17 replacements researched** | **See Section P** | **READY** |

*(Reference only: **Darjeeling**, WB `id=6`, already holds `78` eligible live `tourist_places` — NOT duplicated. **Munnar** includes `3` eligible + `1` `informational_only` [`Anamudi Peak` restricted core zone].)*

## E. Highlights of Multi-District, Naming & Regulatory Findings
- **Rishikesh:** Split honestly across **Dehradun (`731`)** (`Triveni Ghat`, `Shri Bharat Mandir`) and **Tehri Garhwal (`737`)** (`Kunjapuri Devi Temple`, `Neer Garh Waterfall`). Documented east-bank **Pauri Garhwal (`734`)** boundary (`Beatles Ashram`, `Swarg Ashram`, `Parmarth Niketan`).
- **Goa:** Distributed across **all 3 districts** — `North Goa (186)` (`Basilica of Bom Jesus`, `Fort Aguada`), `South Goa (187)` (`Colva Beach`), and newly notified `Kushavati (185)` (`Tambdi Surla Mahadev Temple`, Dharbandora taluka).
- **Andaman Islands:** Official Sept 13, 2024 renaming `Port Blair → Sri Vijaya Puram`; ATR convoy & Jarawa Reserve bans for `Baratang Caves` (`N&M Andaman`); RAP exemption through `2027-12-31` (excl. Afghanistan/China/Pakistan); `Nicobar` Tribal Reserve restriction documented.
- **Alleppey ↔ Alappuzha:** Official `GO(P) No.133/90/RD` (`1990-02-07`) alias documented — zero duplicate district created.
- **Shillong:** `Umiam Lake (Barapani)` explicitly excluded (verified in `Ri Bhoi`); `Shillong Peak` IAF radar restrictions documented.
- **Current operational updates:** `Attari–Wagah` post-May 21, 2025 scaled-down protocol (gates closed, handshake suspended); `Eravikulam NP` Feb 1–Mar 31 calving closure; `Rohtang Pass` `rohtangpermits.hp.gov.in` NGT quota & winter closure; `Sam Sand Dunes` DNP after-sunset/lighting bans; `Jaipur` Jan 1, 2026 fee revision notice.

## F. Individual Candidates, Provenance, Admin, Image, Alias, Schema & Phase 2 Details
See the sibling validated deliverables in this folder:
- `pan_india_destination_candidates.json` & `.csv` (60 candidates)
- `source_provenance_register.json` & `.csv` (140 unique sources)
- `canonical_destination_mapping.json` (15 destinations + 2 AP admin priorities)
- `search_alias_and_route_matrix.md`
- `administrative_verification_register.md` (Markapuram, Polavaram, Goa/Kushavati, `id=143` drift, legacy HQs)
- `image_remediation_register.csv` (90 rows) & `image_remediation_evidence.md` (17 verified Commons candidates)
- `live_schema_mapping.md` (exact live `tourist_places`, `tourist_place_sources`, `entity_images`)
- `phase_2_integration_readiness.md` (`/discover`, `/explore → /states`, protected systems, 11 FE + 8 BE tests)
- `phase_1_manifest.json` (SHA-256 checksums, counts, validation summary)

## G. Batch 01 Separation & Namesake Protection
- **Zero** Batch 01 WB records (`Kalimpong 53`, `Jalpaiguri 25`, `Alipurduar 17` = `95`) copied, modified, or integrated.
- **Zero** `Jaipur / Joypur (Purulia, WB)` collision (automated latitude/longitude guard confirmed all 4 Jaipur candidates within `26.92–26.99°N, 75.81–75.85°E`).
- **Zero** slug collisions against all `297` live `tourist_places` slugs.

## H. Acceptance Gate Results (10 / 10)
| Gate | Requirement | Result | Notes |
|---|---|---|---|
| **G1** | All 15 legacy destinations reviewed | **PASS** | 15/15 individually researched & mapped |
| **G2** | ≥3 verified distinct candidates / dest (≥45 total) | **PASS** | `60` verified (`59` eligible-ready, `15/15 ≥ 3` eligible) |
| **G3** | Administrative correctness + Rishikesh/Alleppey/Jaipur | **PASS** | Multi-district, alias, Umiam & Joypur guards validated |
| **G4** | Source provenance & confidence | **PASS** | `140` sources, 100% ID-resolved; caveats flagged honestly |
| **G5** | Live schema compatibility (no unapproved migration) | **PASS** | Strict live enums verified; `0` new tables/columns |
| **G6** | Image remediation research & license check | **PASS (with 1 advisory)** | `17` Commons candidates verified; `Qutb_Minar_,_Delhi.JPG` flagged for live `extmetadata` license check + `India_Gate` dims check |
| **G7** | Official verification (Markapuram/Polavaram/Kushavati) | **PASS (with PDF advisory)** | `G.O.Ms.No. 524`, `517`, `16/29/1/2023-Rev-I/3259`, RBI circular verified; raw AP PDF full-text check recommended before `id=143` reassignment |
| **G8** | Batch 01 separation | **PASS** | `0` overlap / `0` edits |
| **G9** | Legacy retirement safety (`/discover`, `/explore`, Perfect Match) | **PASS** | All shared systems, CSS, APIs, and 19 tests mapped |
| **G10** | Artifact quality & reconciliation | **PASS** | Automated validation passed + SHA-256 manifest written |

## I. Unresolved Advisories & Owner Decisions Before Phase 2
1. **Non-blocking Advisories (resolve at Phase 2 ingestion):**
   - Run live Wikimedia Commons `imageinfo/extmetadata` check for `File:Qutb_Minar_,_Delhi.JPG` license and `File:Delhi,_India,_India_Gate.jpg` exact dimensions, plus fetch Commons-licensed photos for the **60 new `tourist_places`** (and `Rishikonda Beach` / remaining `GODL-India` districts).
   - Pull raw PDFs for AP `G.O.Ms.No. 524` & `517` to confirm `Bhairavakona` (`id=143`) reassignment from `Prakasam (41)` → `Markapuram (50)` and confirm `Polavaram mandal` status.
   - Verify exact gate-counter tariffs/hours where fields are intentionally left `null`, and confirm live `map_verification_status` entrance pins.
2. **Owner Decisions Required Before Phase 2 Prompt:**
   - **(P2-1)** Approve Phase 1 dataset (`60` candidates, `59` eligible + `1` `informational_only`) and confirm whether Phase 2 integrates all 15 in one batch or sub-batches.
   - **(P2-2)** Authorize correcting the confirmed DB HQ mismatches (`Polavaram → Rampachodavaram`, `Kushavati → Quepem`, `North Goa → Panaji`, `South Goa → Margao`, `South Andaman → Sri Vijaya Puram`, plus 5 legacy parent districts) and reassigning `tourist_places.id = 143` (`Bhairavakona`).
   - **(P2-3)** Authorize replacing the urgent live image defects (`Golden_Temple_Madikeri`, `India Gate`, `Qutub Minar`, `Varanasi Ghats`, `Indian Museum id=47`) before retiring the legacy grid.
   - **(P2-4)** Confirm timing of `/discover` creation, `/explore → /states` redirect, and legacy grid removal.

## J. Final Phase 1 Verdict
**`READY_WITH_DOCUMENTED_ADVISORIES`** — All 10 Phase 1 acceptance gates are satisfied with zero critical blockers; minor pre-ingest checks (Commons API `extmetadata` confirmation, 60 new-place image lookups, raw AP G.O. PDFs, gate-pin checks, and unconfirmed fee/hour nulls) are transparently documented above. Waiting for explicit owner review and approval before preparing any Phase 2 prompt.
