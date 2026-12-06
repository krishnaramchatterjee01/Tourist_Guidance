# Purulia Pilot — Stage A Verification & Coverage Report

**Target Pilot District:** Purulia (`পুরুলিয়া`), West Bengal (`id: 21` in `explore_india`)  
**Stage:** Stage A (Research, Architecture Preparation, Dry-Run & Isolated Testing Only — Live DB `0` Writes)  
**Verification Date:** `2026-12-06`

---

## 1. Research Coverage Across Purulia's 20 Community Development Blocks
Purulia spans **20 CD blocks** across the Chota Nagpur Plateau fringe:
- **Heavily Covered Tourism & Archaeological Corridors:** `Baghmundi`, `Arsha`, `Jhalda-I`, `Jhalda-II`, `Neturia`, `Santuri`, `Raghunathpur-I`, `Raghunathpur-II`, `Para`, `Kashipur`, `Puncha`, `Manbazar-I`, `Hura`, `Bandwan`, `Purulia-I`, `Purulia-II`, `Barabazar`, `Balarampur`, `Jaipur (Joypur)`.
- **Minimal / Local-Heritage Only Coverage Requiring Phase 2 Field Survey:** `Manbazar-II` (bordering Kuilapal forest belt) and hyper-remote hilltop hamlets inside western `Jhalda-I`/`Baghmundi`/`Arsha` (such as `Jajahatu`, peak-level trails on `Gojaburu`/`Ganjaburu`/`Kuhuburu`/`Chandni Pahar`, and 7 spring-line micro-sites kept `pending_verification`).

## 2. Numerical Dataset Summary
- **Total Candidates Evaluated:** `87` canonical candidate records (reconciling `90+` raw candidate spellings including merged aliases)
  - **Publishable (Normal Access):** `24`
  - **Publishable with Advisory (Difficult terrain / seasonal / elephant corridor / cliff edge / WBSEDCL perimeter):** `34`
  - **Informational Only (Restricted / Submerged / Protected Mound / Sensitive Community Micro-Watersheds):** `10`
  - **Total Public Discoverable Records (`All` category when integrated):** `68` (`24 + 34 + 10`)
  - **Popular (`isPopular = true`):** `17`
  - **Offbeat (`isOffbeat = true`):** `54` *(note: `3` destinations — Pakhi Pahar, Sita Kund, and Murguma Dam — appear in both Popular & Offbeat cleanly without duplicate records: `17 + 54 - 3 = 68`)*
  - **Top Rated (`isTopRated = true`):** `0` *(held at `0` — awaiting user approval of Top Rated policy and authorized verified rating ingestion)*
  - **Pending Verification (Unpublished):** `16` (`Kurpahar`, `Andhra`, `Ranga`, `Jilingara`, `Saldih`, `Bhonsodi`, `Chatni` springs; `Gojaburu`, `Ganjaburu`, `Kuhuburu`, `Chandni Pahar`, `Jajahatu`, `Tara Dam`; `Hatimara Wall Painting Village`, `Bhangra`, `Ladhurka`)
  - **Rejected / Merged (Unpublished Audit Trail):** `3` (`Khandarani Lake` [Jhargram district], `Doltala` [non-Purulia], `Baghmundi` [block HQ gateway]) plus merged aliases (`Muradi Dam` + `Ramchandrapur Dam` -> `Baranti Lake`; `Durga Bera` + `Tarpania` + `Nil Jal` -> `Marble Lake`; `Panchokot Rajbari` -> `Garh Panchakot Fort & Temples`).
  - **Verified Coordinate Pins (`verified_pin`):** `29`
  - **Verified Authentic CIMS Wikimedia Commons Mappings:** `24` (after rejecting false-positives like Romania's Turga Lake and Kolkata Science City bus)
  - **Verified Accommodations Registered:** `19` (WBCADC Ajodhya, Kumari Kanan, WBFDC Garhpanchkot, Kushal Pally, GP Resort, Baranti Village, Baranti Banalata, Murguma Palash Bitan, Murguma Eco Hut, PearlTree Purulia Town + 9 `purulia.gov.in` directory homestays)
  - **Structured Source Citations:** `11`

## 3. Top Rated Methodology Proposal (For User Approval)
Because proprietary rating feeds require an authorized API integration (or verified curated review dataset) and zero ratings were fabricated:
- **Proposed Minimum Threshold:** Average verified score $\ge 4.2 / 5.0$.
- **Minimum Sample Size:** $n \ge 50$ verified visitor reviews from a single standardized source (no blind cross-platform averaging).
- **Small Sample Handling:** Spots with $1 \le n < 50$ reviews qualify only for an informational label or Bayesan weighted score, not `"Top Rated"`, so obscure places with two 5-star ratings do not outrank validated sites.
- **Restricted / Hazardous Exclusion:** `informational_only`, `restricted`, `temporarily_closed`, and `visit_not_recommended` destinations are automatically excluded from `Top Rated`.
- **Current Behavior Until Approved:** `Top Rated` renders the honest unavailable/pending state (`classificationAvailable: false`).

## 4. Seasonal Access, Monsoon Closures & Safety Findings
- **Bamni Falls, Turga Falls, Machkanda Falls, Dauri Khal:** Documented by regional reporting & Forest/Police administration as subject to **monsoon flash-flood access bans and slippery wet shale hazards** (`precautions_required` / `significant_hazards`). All retain prominent warnings advising visitors to confirm active local permissions before monsoon travel.
- **PPSP Upper & Lower Dams (WBSEDCL):** Public perimeter views allowed during daylight; industrial powerhouse, control rooms, gates, and switchyards remain **strictly restricted**, with drones and security-zone photography prohibited.
- **Natural Springs (MDPI `10.3390/tourhosp4020020`):** `6` well-referenced spring-line geosites (`Bhuigara`, `Puniasasan`, `Chunkati`, `Shimulghutu`, `Dharkuli`, `Edelbera`) classified as `informational_only` with `directionsEnabled: false` to avoid driving tourist traffic into fragile village water tables; `7` under-verified springs kept `pending_verification`.
- **Accommodations Safety Separation:** Government ownership (`WBFDC`, `WBCADC`) and commercial listings distinguish operator-reported layout/extinguishers from unverified third-party fire/smoke detector certifications.

## 5. Remaining Limitations & Blockers Before Stage B
1. Direct HTTP requests to `puruliapolice.wb.gov.in` timed out/failed TLS and `mdpi.com` returned HTTP `403` to automated scripts; full primary text relied on indexed summaries and Crossref DOI verification.
2. `purulia.gov.in/accommodation/` Page 2 relies on stateful AJAX pagination, leaving Page 2 hosts unharvested (`9` Page 1 hosts + `10` major gov/commercial resorts verified).
3. `44` destinations currently retain `map_search_only` / centroid accuracy or unconfirmed opening hours/fees (`"Opening hours not confirmed."` / `"Entry fee not confirmed."` displayed explicitly).
4. **Stage B Authorization Required:** Live `explore_india` must remain untouched until user explicitly approves Migration `005`, Top Rated rating handling, and dataset import scope.
