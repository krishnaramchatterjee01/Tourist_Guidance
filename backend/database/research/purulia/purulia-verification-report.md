# Purulia Tourist Destination Expansion — Phase 1 Verification & 70-Candidate Reconciliation Report

**Target Pilot District:** Purulia (`পুরুলিয়া`), West Bengal (`district_id: 21`, `state_id: 28` in `explore_india`)  
**Phase Executed:** **Phase 1 Only (Read-Only Live DB Audit, 70-Candidate Research, Isolated Dry-Run & Verification)**  
**Verification Date:** `2026-12-06`

---

## 1. Mandatory 70-Candidate Reconciliation (Exact Sum = 70)

| Primary Resolution Status | Count | Candidate Numbers |
| --- | ---: | --- |
| `EXISTING_VERIFIED` | **2** | `01` (`id: 78` Ayodhya Hills), `04` (`id: 80` Joychandi Pahar) |
| `EXISTING_REQUIRES_CORRECTION` | **2** | `02` (`id: 79` Garhpanchkot Ruins & Panchet Dam — rename & decouple Panchet Dam), `08` (`id: 81` Muruguma Dam — fix block Baghmundi -> Jhalda-II) |
| `MISSING_VERIFIED_READY_TO_ADD` | **52** | `03, 05–07, 09–15, 17–20` (**15** Top Rated) + `21–27, 29, 34–53, 55–57, 61, 65` (**33** Offbeat B) + `66–69` (**4** Offbeat C) |
| `DUPLICATE_OR_ALIAS` | **0** | *(Internal non-70-list alias `Paparkocha Dam` merged into canonical `37. Pardi Dam`; conflicting hill names retained in `VERIFICATION_PENDING` pending survey pin)* |
| `OUTSIDE_PURULIA` | **2** | `16` (**Panchet Dam** — DVC dam structure/HQ in **Dhanbad District, Jharkhand**; Purulia south shore covered under `15. Panchet Hill`), `70` (**Ganpur Temple** — **Mohammad Bazar Block, Birbhum District, West Bengal**) |
| `VERIFICATION_PENDING` | **12** | Peaks/Hills (`28` Gojaburu, `30` Kuhuburu, `31` Ganjaburu, `32` Chandni Pahar, `33` Jajahatu) + Springs (`54` Kurpahar, `58` Andhra, `59` Ranga, `60` Jilingara, `62` Saldih, `63` Bhonsodi, `64` Chatni) |
| `NOT_SUITABLE_FOR_PUBLIC_TOURISM` | **0** | *(Restricted/submerged/watershed sites retained transparently with visitor advisories & conservation protections)* |
| **Total Accounted Candidates** | **70** | **Sum Verified Exact (`2 + 2 + 52 + 0 + 2 + 12 + 0 = 70`)** |

### Inventory Summary After Phase 2 Approval
- **Unique Verified Purulia Destinations (from 70-Candidate Scope):** **56** (`4` existing + `52` missing verified ready to add)
- **Proposed Editorial Top Rated:** **19** (`01–15`, `17–20`, excluding `16. Panchet Dam` in Dhanbad — **0 fabricated numerical ratings**)
- **Proposed Verified Offbeat:** **37** (`21–27`, `29`, `34–53`, `55–57`, `61`, `65–69`)
- **Additional Broader Purulia Circuit Spots Already Staged in Master JSON:** **12** non-70-list verified places (e.g., `District Science Centre Purulia`, `Anai Jambad`, `Chharrah Deul`, `Basudeb Temple`, `Deuli Temple Ruins`, `Haraktore Mound`, `Sirkabad S-Turning`, etc.), giving `68` publishable records in `purulia-tourist-spots.json` and `16` pending/unpublished audit entries.

---

## 2. Special Destination Findings
1. **Kashipur Rajbari (`21` -> `Offbeat`, `kashipur-rajbari`):**
   - Connected historically to Garh Panchakot: the **Panchakot Raj** dynasty shifted their capital from Garh Panchakot to Kashipur c. 1750 CE after Maratha (Bargi) incursions; the present palace was built c. 1916 CE by Maharaja Jyoti Prasad Singh Deo.
   - Coordinates verified (`23.43639, 86.67028`) via Wikipedia & Wikimedia; **actual Wikimedia Commons CC BY-SA 4.0 photograph attached** (`File:Kashipur Rajbari 05.jpg` by Tisha Mukherjee).
   - **Verified Visitor Access Policy:** Private heritage palace; **compact public note staged verbatim: `"Open to visitors only during Durga Puja."`** (Saptami to Dashami).
2. **Puncha Charan Pahari (`22` -> `Offbeat`, `charan-pahari-puncha`):**
   - Verified via multiple Bengali news archives (`ABP Live`, `TV9 Bangla`, `Ei Samay`, `The Wall`, `Bongo Dorshon`) and Wikipedia `Puncha` block records.
   - Located in **Puncha CD Block, Manbazar Subdivision, Purulia (PIN 723151)** adjacent to Puncha Police Station; ~130-ft rocky hillock (~160 steps) housing **Maa Charan Pahari Kali Temple** (`মা চরণ পাহাড়ি কালী মন্দির`), renowned for its colonial-era foundation under OC G. T. Latif and Hindu–Muslim communal harmony (`Dipanwita Kali Puja`).

---

## 3. Research & CIMS Artifacts Generated
- Master 70-Candidate Register: [`purulia-70-tracking-register.json`](./purulia-70-tracking-register.json)
- Missing Verified Destinations Dataset (`52`): [`purulia-missing-destinations.json`](./purulia-missing-destinations.json)
- Editorial Top Rated Dataset (`19`): [`purulia-top-rated-dataset.json`](./purulia-top-rated-dataset.json)
- Offbeat Dataset (`37`): [`purulia-offbeat-dataset.json`](./purulia-offbeat-dataset.json)
- Complete Staged Inventory & Validator: [`purulia-tourist-spots.json`](./purulia-tourist-spots.json) (`validatePuruliaDataset.js`: `valid: true`, `89` entries, `21` stays, `13` sources, `26` CIMS mappings)
