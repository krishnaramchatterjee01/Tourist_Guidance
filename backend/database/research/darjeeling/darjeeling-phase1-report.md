# Darjeeling Phase 1 — Comprehensive Research & Verification Report

**Project:** Explore India (`homepage-redesign` branch)  
**Target Jurisdiction:** Darjeeling District (`district_id = 6`), State: West Bengal (`state_id = 28`, `west-bengal/darjeeling`)  
**Master Reference Template:** Purulia (`district_id = 21`)  
**Verification Date:** 2026-12-07  
**Execution Scope:** **Phase 1 Research & Dataset Preparation ONLY** — Zero live database mutations, zero production UI edits, zero Purulia modifications.

---

## Executive Reconciliation Summary

| Metric | Count / Status | Verification Basis |
|---|---|---|
| Existing Live Darjeeling Spots (`district_id = 6`) | **5** (`id: 20..24`) | Read-only MySQL `explore_india` baseline verified (`tiger-hill`, `batasia-loop-war-memorial`, `darjeeling-himalayan-railway-toy-train`, `ghoom-monastery-yiga-choeling`, `padmaja-naidu-himalayan-zoological-park`) |
| Supplied Preliminary Candidates Audited | **70** (`100%`) | Zero Kalimpong/Jalpaiguri/Nepal leaks among all 70 approved names |
| Task H Gap-Analysis Additions Approved | **8** | `North Bengal Science Centre`, `Savin Kingdom`, `Mahananda Wildlife Sanctuary (Sukna Gate)`, `Sevoke Kali Mandir`, `Makaibari Tea Estate`, `Bokar Monastery`, `Tingling View Point`, `Roy Villa` |
| Excluded / Merged Candidates Audited | **5** | `Pony Road` (merged into `Chowrasta`), `Bengal Safari` / `ISKCON Siliguri` / `Salugara Monastery` (Jalpaiguri District), `Tumling` (Ilam District, Nepal) |
| **Total Approved Destinations Staged** | **78** | **27 Top Rated** (`34.6%`) + **51 Offbeat** (`65.4%`) — zero overlap |
| Geolocation Pins Verified (`verified_pin` / `verified_entrance`) | **64** (`82.1%`) | OSM Nominatim / Overpass, Wikipedia verified coords, Wikimedia Commons EXIF GPS |
| `map_search_only` (Directions Disabled) | **14** (`17.9%`) | Exact POI coordinates withheld (`latitude=null`, `longitude=null`, `directionsEnabled=false`) until ground GPS check |
| Verified Accommodations Staged | **32** | WBTDCL, WBFDC, GTA, heritage & community homestays; `Darjeeling Blossom` split cleanly into distinct **Bara Mangwa (4 cottages)** and **Chota Mangwa (14 cottages)** properties |
| OSRM Distance Matrix (`darjeeling-distances.json`) | **295 pairs** | **240** OSRM hill-road / same-locality routes (`<= 85 km`); **55** honestly marked `unknown` (restricted Singalila footpaths & unpinned `map_search_only` destinations) |
| Staged CIMS Mappings (`darjeeling-cims-mappings.json`) | **52** | `3` preserve existing + `2` replace corrupted live DB images + `47` curated Wikimedia Commons candidates |
| Image Verification Backlog (`darjeeling-image-backlog.json`) | **28** | Flags corrupted `Tiger Hill` (`Satpura Tiger Reserve`) & `DHR` (`Bangladesh`) images plus missing/generic/off-topic Commons slots |
| Research Source Registry (`darjeeling-research-sources.json`) | **18** | Government portals, GTA, WBTDCL, WBFDC, DHR/IRCTC, PNHZP, HMI, NCSM, OSM, OSRM, Wikimedia, Wikipedia |
| Schema & Cross-Reference Validator (`validateDarjeelingDataset.js`) | **PASS (0 errors, 0 warnings)** | Verified after final generation; `validatePuruliaDataset.js` untouched (`PASS`) |

---

## Staged Artifact Manifest (`backend/database/research/darjeeling/`)

1. [darjeeling-tourist-spots.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-tourist-spots.json) — Complete 78-spot Purulia-compatible canonical JSON dataset.
2. [darjeeling-top-rated-dataset.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-top-rated-dataset.json) — 27 approved Top Rated spots.
3. [darjeeling-offbeat-dataset.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-offbeat-dataset.json) — 51 approved Offbeat spots.
4. [darjeeling-accommodations.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-accommodations.json) — 32 distinct verified accommodations.
5. [darjeeling-research-sources.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-research-sources.json) — 18 source citations with limitations.
6. [darjeeling-cims-mappings.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-cims-mappings.json) — 52 curated Wikimedia Commons / existing CIMS image mappings.
7. [darjeeling-image-backlog.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-image-backlog.json) — 28 flagged/placeholder/replacement image audit items.
8. [darjeeling-verification-register.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-verification-register.json) — Master verification register across all 78 spots.
9. [darjeeling-accessibility-register.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-accessibility-register.json) — Elevation, road surface, 4x4/permit, monsoon closure matrix.
10. [darjeeling-distances.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-distances.json) — 295 OSRM / local / `unknown` destination–stay distance records.
11. [darjeeling-excluded-entries.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/darjeeling/darjeeling-excluded-entries.json) — 5 audited exclusions / merges (`Pony Road`, `Bengal Safari`, `ISKCON Siliguri`, `Salugara Monastery`, `Tumling`).
12. [validateDarjeelingDataset.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/scripts/validateDarjeelingDataset.js) — Automated schema, enum, bbox, anti-fabrication, OSRM, FK, and CIMS validator.

---

## Critical Operational & Data Integrity Findings

1. **Corrupted Live Images Detected (Read-Only, Staged for Phase 2 Replacement):**
   - `Tiger Hill` (`id = 20`) actively renders `img_id = 2517` (`Amazing Landscape @Satpura Tiger Reserve.jpg`). Replacement staged: `File:View from Tiger Hill.jpg` (`CC BY-SA 4.0`).
   - `Darjeeling Himalayan Railway (Toy Train)` (`id = 22`) actively renders `Kanchenjunga_view_from_Bangladesh.jpg`. Replacement staged: `File:Darjeeling Himalayan Railway,toy train (2).jpg` (`CC BY-SA 4.0`, GPS `26.68, 88.46`).
2. **Existing DB Missing Fields:** All 5 live `tourist_places` (`20..24`) currently have `latitude = null`, `longitude = null`, `is_top_rated = 0`, `public_access_status = 'unconfirmed'`, and `directions_enabled = 1`.
3. **Key Seasonal / Permit Restrictions Verified (`2026-12-07`):**
   - **Singalila NP (`Sandakphu`, `Phalut`, `Singalila National Park`, `Tonglu`):** Closed June 16–September 15; mandatory forest permit, ID proof, registered guide, and Association Land Rover/4x4 (checkpost `7:00 AM–2:00 PM` at `Manebhanjan`).
   - **Senchal WLS (`Chatakpur`, `Senchal Lake`) & `Mahananda WLS (Sukna)`:** Closed June 15–September 15 annually.
   - **Protected Heritage/Attractions:** `Padmaja Naidu Zoo`, `HMI`, and `Bengal Natural History Museum` close Thursdays; `Happy Valley Tea Estate` & `Makaibari` close Sun/Mon (factory dormant roughly Nov–Feb); `Step Aside` closes Sundays; `North Bengal Science Centre` closes only on Holi & Diwali; `Namthing Pokhri` strictly bans wading/handling Himalayan salamanders.
4. **Honest Gaps Preserved (`no fabrication`):**
   - **14 destinations** remain `map_search_only` with `latitude: null, longitude: null, directionsEnabled: false` (`Ganga Maya Park`, `Eagle's Crag`, `Giddapahar Viewpoint`, `Dawaipani`, `Chota Mangwa`, `Ahaldara Viewpoint`, `Namthing Pokhri`, `Jogighat`, `Ambotia Shiva Temple`, `Thurbo Tea Estate`, `Manjushree Park`, `Jamuni Tourist Complex`, `Chataidhura`, `Tingling View Point`).
   - **Zero invented ratings (`ratingValue: null`)** across all 78 spots.
   - **OSRM Singalila pedestrian guard:** Caught and overrode 12 OSRM `foot` queries that looped `>200 km` over highways due to missing Singalila footpath graphs, setting those trail legs honestly to `distanceMode: 'unknown'`.

---

## Phase 2 Authorization Gate

Phase 1 research Datasets & Validator are **COMPLETE** (`validateDarjeelingDataset.js` -> `valid: true`, 0 errors, 0 warnings; live `explore_india` MySQL schema/rows untouched). Ready to proceed with **Phase 2 (Database Migration, Idempotent Upsert, Approved CIMS Image Replacement & Render Verification)** only upon explicit user approval.
