# CTDMS Phase 6 — Batch 01 Step 3B Report
**Research, Location, Routing and Image Evidence Remediation**

**Final Verdict:** `BATCH_01_STEP3B_COMPLETE`  
**Stage 4 Status Preserved:** `STAGE_04_VERIFICATION_DEFERRED`  
**Baseline Branch / HEAD:** `mcp-and-ctdims-integration` / `be1abe7c3b0f22776cc06e264412090c168f3918`  
**Step 3 Technical Inventory SHA-256 Verified:** `440cf6b52f9157b52fa58cb7a7051ffbde0b043c42b1e5bc78757f2c47bd3aee`  
**Database / Migration / CIMS Execution:** **NONE** (`0` DB connections, `0` SQL executions, `0` runtime edits, `0` Git commits)

---

## 1. Priority 1 — Safety & Factual Integrity Remediation
- **Missing Safety Notes on Advisory/Restricted Entries (`29` remediated):** Added grounded `safetyNotes` to all `29` `publishable_with_advisory` and `informational_only` destinations in Kalimpong (`12`), Jalpaiguri (`11`), and Alipurduar (`6`) that previously had `safetyNotes: null`.
- **Publication Preservation (`35` / `57` / `3`):** Kept all `35` open `publishable`, `57` `publishable_with_advisory`, and `3` `informational_only` (`mouchuki`, `todey-tangta`, `bakla-beel`) classifications unchanged without ungrounded promotions.
- **Hollong Operational Safety:** Preserved `acc-apd-hollong-bungalow` strictly as `operationalStatus: 'under_reconstruction'`, `verificationStatus: 'unverified'`, `mapVerificationStatus: 'map_search_only'`, and `directionsEnabled: false`.

## 2. Priority 2 — Location Precision & Directions Holds
- **Upgraded Park Visitor Entrances (`3`, `verified_entrance`):**
  - `bengal-safari-park`: upgraded from rounded centroid `(26.79, 88.445)` to OpenStreetMap `node/14208493801` on Sevoke Road (`26.791831, 88.449694`, OSRM snap `27.9 m`, public Tu–Su park).
  - `gorumara-national-park`: upgraded from Ramshai park polygon centroid `(26.747488, 88.814586)` to OSM Lataguri Visitor Gate `node/11019551221` beside paved parking `way/1186447569` (`26.703090, 88.774079`, OSRM snap `0.0 m`).
  - `jaldapara-national-park`: upgraded from reserve centroid `(26.684774, 89.304718)` to OSM `node/12247305301` (`Jaldapara entrance` on `Hollong FRH Road` near Madarihat, `26.690507, 89.280478`, OSRM snap `1.1 m`).
- **Search-Only Destination & Stay Upgrades (`2` places + `1` stay):**
  - `tharpa-choling-monastery` (`27.07889, 88.48225`) and `bagrakote` (`26.88125, 88.57674`) upgraded from `map_search_only` after OSM + Wikipedia cross-corroboration (while wrong-region homonyms such as `Dalgaon` in Assam and `Kumai` in Indonesia were explicitly rejected by Kalimpong bounding-box validation).
  - `acc-kal-tashiding` (`Tashiding Tourism Property`) upgraded to `verified_pin` (`27.047314, 88.460947`) via OSM; remaining `5` accommodations stay safely `map_search_only`.
- **Ambiguous Forest/Boundary Centroids Cleared (`4`, downgraded to `map_search_only` + `directionsEnabled: false`):**
  - `chilapata-forest`, `buxa-tiger-reserve`, `baikunthapur-forest`, `neora-valley-national-park` (no verified mapped visitor gate POI; clearing interior centroids eliminates the `109.77 km` Neora detour & `3.62 km` Buxa polygon snap errors).
- **Codex Directions Holds Retained (`7` reference pins with `directionsEnabled: false`):**
  - `morgan-house`, `dr-grahams-homes`, `chapramari-wildlife-sanctuary`, `jayanti-river-mahakal-cave` (`ID 3`), `rajabhatkhawa`, `totopara` (refined via OSM `node/7908848385` `26.835707, 89.307532`), and `buxa-fort-tiger-reserve` (trek-only).

## 3. Priority 3 — Routing & Distance Corrections
- **`16` Same-Premises Zero-Distance Claims Audited:** Confirmed `2` genuine co-located properties (`morgan-house <-> acc-kal-morgan-house`, `deolo-hill <-> acc-kal-deolo-lodge` hilltop complex). Cleared `14` spurious `0 km` records where accommodations reused destination village centroids (`roadDistanceKm: null`, `travelMode: 'unknown'`, `verificationStatus: 'unknown_coordinates_unpinned'`).
- **`4` Plausibility Routes & Cleared Centroid Drives:**
  - Verified mountain switchbacks: `dr-grahams-homes <-> acc-kal-deolo-lodge` (`10.04 km / 18 min`, campus-permission note) and `dalim-fort <-> acc-kal-lava-wbfdc` (`44.84 km / 44 min`).
  - Cleared `neora-valley-national-park` (`3` routes incl. `109.77 km`), `buxa-tiger-reserve` (`3` routes incl. `3.62 km < 5.99 km`), and `baikunthapur-forest` (`3` routes) to `unknown` after downgrading unverified interior centroids.
  - Updated OSRM road distances for verified Gorumara Gate (`acc-jal-hornbill-lataguri`: `10.36 -> 1.67 km`), Jaldapara Entrance (`acc-apd-jaldapara-lodge`: `7.48 -> 6.35 km`, `acc-apd-malangi-lodge`: `12.05 -> 12.40 km`, `acc-apd-rajabhatkhawa-wbfdc`: `36.48 -> 36.83 km`), `tharpa-choling-monastery` (`5.03 km` / `4.77 km`), and `bagrakote` (`32.73 km` / `28.04 km`). Preserved `12` trek-only relationships with `roadDistanceKm: null`.

## 4. Priority 4 — Image Visual & Licensing Audit (`51` Existing + `6` Verified Replacements)
- Visually inspected **all `51` existing candidates + `6` newly verified replacements** rendered directly via Playwright browser screenshots plus Wikimedia Commons `imageinfo`/`categories` API verification (no downloads/uploads/CIMS mutations).
- **Retained (`47` existing):** Pass visual + Commons license checks (with quality/context notes on `rishop`, `munsong`, `chalsa`, `jhandi`, `tharpa-choling-monastery`). Confirmed `File:Jayanti_river_Alipurduar.jpg` carries `Category:Images with watermarks` on Commons and stayed excluded.
- **Demoted Visually Mismatched Existing Candidates (`4` -> Backlog):**
  - `bhutan-ghat` (`File:Sounak in Bhutanghat.jpg` — tourist B&W selfie portrait wearing sunglasses, non-landscape).
  - `lepcha-museum` (`File:Statue of Sonam Tshering Lepcha - 1.jpg` — close-up gold statue bust only).
  - `yelbong` (`File:Yelbong (43785).jpg` — generic red-roofed homestay cottage rather than canyon/river).
  - `damsang-fort` (`File:Damsang Lepcha Fort - Walk From Sillery Gaon To Damsang Fort 09.jpg` — trail horizon without fort ruins).
- **Added Visually Verified New Candidates (`6` -> Net Staged Total: `53` CIMS-compatible / `42` Backlog):**
  - **Jayanti (`ID 3`):** `File:Serpent River.jpg` (`4288x3216`, `CC BY-SA 4.0`, Subhankar Banerjee) — resolves ID 3 seed caterpillar defect without touching `buxa-tiger-reserve`.
  - **Lava (`lava`):** `File:Lava in May, 2025 in Kalimpong, West Bengal 13.jpg` (`3746x1836`, `CC BY 4.0`, Pinakpani) — distinct road welcome sign, separated from `lava-monastery`.
  - **Buxa Fort (`buxa-fort-tiger-reserve`):** `File:Buxa Fort, Alipurduar.jpg` (`5184x3888`, `CC BY-SA 4.0`, Roy.Pramita).
  - **Dr. Graham's Homes (`dr-grahams-homes`):** `File:Clock Tower at Dr. Graham's Home, Kalimpong 01.jpg` (`2896x5652`, `CC BY 4.0`, Amitabha Gupta).
  - **Sillery Gaon (`sillery-gaon`):** `File:Sillery Gaon, Kalimpong.jpg` (`4288x3216`, `CC BY-SA 4.0`, Sumit Surai).
  - **Samsing (`samsing`, `ID 35`):** `File:সামসিং চা বাগান ১.jpg` (`4080x3060`, `CC BY-SA 4.0`, শরদিন্দু ভট্টাচার্য্য).

## 5. Priority 5 & Legacy Reconciliation (`IDs 3, 34, 35`)
- **Visitor Fees & Schedules:** Confirmed official fees (`₹50 / ₹25 / ₹250 / ₹450`) & Tu–Su hours for `bengal-safari-park` and weekday office registration schedule for `dr-grahams-homes`, plus explicit monsoon/weekly closure notices for all national parks/sanctuaries. Preserved remaining `94` fees and `93` opening schedules strictly as `unconfirmed`.
- **Legacy Identity Preservation (`12` refs incl. protected `3, 34, 35`):** All three `.step3b-manifest.json` datasets passed strict `validateLoadedDataset(..., { legacyCompatibilityMode: false })` (`0` errors across all `95` destinations, `26` stays, `227` routes, `53` CIMS candidates) and `reconcileManifestWithDb` (`[3, 34, 35]` remain fenced under default flags and resolve deterministically under synthetic override).
