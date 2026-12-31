# Image Remediation Research & Evidence Report (Phase 1 — Research Only)

> **Date Checked:** `2026-12-30` | **Mode:** Research only — ZERO images downloaded, generated, replaced, or edited.
> **Protected Assets Confirmed Untouched:** `frontend/public/images/discovery/` (12 categories, 108 variants), `frontend/src/data/discoveryImageCredits.json`, and `/credits`.

## 1. Summary Counts (`image_remediation_register.csv` — 90 Total Rows)
- **`collection_items` priority defects:** `18` rows (`5` Legacy Explore, `4` Top Places, `2` Home Top Slider, `7` Home UT Slider incl. `1` borderline satellite image).
- **Live CIMS `entity_images` audited (`GODL-India` + key suspects):** `72` rows (`71` active `GODL-India` links across `57` district primary, `12` district backup, `2` `tourist_place` primary + `1` non-GODL New Delhi HoHo bus row).
- **Per-image D4 evaluation (NOT blanket rejection):**
  - `2` active `GODL-India` images depict plausible geographical subjects (**`Shamator`** → `Zungki_River.jpg`, **`Niuland`** → `Niuland_Town.jpg`) and are flagged **`ACCEPTABLE_SUBJECT_KEEP_OR_VERIFY`**.
  - **Borderline event/delegation:** `tourist_places.id=159` (**`Rishikonda Beach`** — Indian Navy Fleet Review), **`Ayodhya`** (Pran Pratishtha ceremony), **`Imphal West`** backup (B20 delegates at Ima Keithel).
  - **Severe wrong-location / wrong-state / wrong-country mismatches (`9` CIMS + `collection_items`):**
    - **`Golden Temple` (Amritsar, `top-places #18` & `home-top-slider #48`)**: `Golden_Temple_Madikeri.jpg` → **Karnataka!**
    - **`Darjeeling` (`explore #7`)**: Kanchenjunga *from Bangladesh*!
    - **`Indian Museum, Kolkata` (`tourist_places.id=47`)**: Ambika Soni in *Gurgaon, Haryana*!
    - **`Mirzapur` (`district`)**: LPG distribution at Mirzapur village, *Gautam Budh Nagar*!
    - **`Jalandhar` (`district`)**: Minister event in *SBS Nagar / Nawanshahr*!
    - **`Kolasib` (`district` backup)**: Sairang Station in *Aizawl*!
    - **`Tirap` (`district`)**: Crematorium tribute at Nigambodh Ghat, *Delhi*!
    - **`Puducherry` (`district` & `home-ut-slider #40`)**, **`Ladakh` (`home-ut-slider #38`)**, **`Ratnagiri` (`district`)**, **`Kondagaon` (`district`)**, **`Nicobar` (`district`)**: photographed in *New Delhi*!
- **Deferred Workstream (Explicitly NOT Expanded Here):** `55` existing West Bengal `tourist_places` (`Purulia: 29`, `Darjeeling: 26`) pointing to `/images/destination-placeholder.svg` with no active CIMS primary link remain deferred to a dedicated WB image-enrichment batch.

## 2. Verified Wikimedia Commons Replacement Candidates (17 Files — Zero `GODL-India`)
*(All metadata gathered from Wikimedia Commons file-page search results on `2026-12-30`. In Phase 2, hit the live Commons `imageinfo/extmetadata` API before ingestion to confirm canonical download URLs, byte sizes, and exact licensing.)*

| # | Defect Replaced | Commons File Page | Author | License | Dims / Aspect | Verification Caveat |
|---|---|---|---|---|---|---|
| 1 | Andaman Islands (`explore #5`, `ut-slider #33`) | `File:Havelock_Island,_Radhanagar_Beach_before_sunset,_Andaman_Islands.jpg` | Vyacheslav Argenberg | `CC BY 4.0` | `4032×2688` (`3:2`) | Already active on `states` row |
| 2 | Darjeeling (`explore #7`) | `File:View_from_Tiger_Hill_Darjeeling_with_praying_flags_1.jpg` | DaLoetz | `CC BY 4.0` | `4896×3672` (`4:3`) | Viewed *from* Tiger Hill, Darjeeling |
| 3 | Goa (`explore #8`) | `File:Palolem_Beach_sunset_-_Goa_(46052828755).jpg` | Maciej Kraus | `CC BY 2.0` | `5145×3430` (`3:2`) | Already active on `states` row |
| 4 | Shillong (`explore #14`) | `File:Elephant_Falls_Shillong_Meghalaya.jpg` | Dhiman Ghosh | `CC BY-SA 4.0` | `5184×3456` (`3:2`) | Replaces politician lamp photo |
| 5 | Jaisalmer (`explore #15`) | `File:Jaisalmer,_India,_View_of_Jaisalmer_Fort.jpg` | Vyacheslav Argenberg | `CC BY 4.0` | `3072×2048` (`3:2`) | Replaces generic culture photo |
| 6 | **Golden Temple, Amritsar** (`top-places #18`, `top-slider #48`) | `File:Harmandir_Sahib,_Amritsar,_India.jpg` | Dey.sandip | `CC BY-SA 4.0` | `4263×2800` (`1.52:1`) | **EXPLICITLY REJECTS** `Golden_Temple_Madikeri.jpg` |
| 7 | India Gate (`top-places #19`, `top-slider #49`) | `File:Delhi,_India,_India_Gate.jpg` | Vyacheslav Argenberg | `CC BY 4.0` | `3072×2048` (`3:2`) | Confirm `3072×2048` vs `5874×3036` snippet via live API |
| 8 | Qutub Minar (`top-places #23`) | `File:Qutb_Minar_,_Delhi.JPG` | Prabu80 | `CC BY-SA 3.0`* | `3072×2304` (`4:3`) | **`LICENSE_UNVERIFIED_IN_SNIPPET`** — confirm `extmetadata` via live API before ingest! |
| 9 | Varanasi Ghats (`top-places #29`) | `File:Evening_Ganga_Aarti,_at_Dashashwamedh_ghat,_Varanasi.jpg` | u-suke (Yusuke Kawasaki) | `CC BY 2.0` | `1600×1200` (`4:3`) | Replaces toilet-inauguration photo |
| 10 | Indian Museum, Kolkata (`tp.id=47`) | `File:Indian_Museum,_Kolkata,_India.jpg` | Vyacheslav Argenberg | `CC BY 4.0` | `4032×2688` (`3:2`) | Alt: `CC0` `File:Indian_Museum_in_Kolkata,_India.jpg` |
| 11 | Ladakh (`ut-slider #38`) | `File:Thiksey_Monastery,_Ladakh_01.jpg` | Bernard Gagnon | `CC BY-SA 4.0` | `4044×1856` (`2.18:1`) | Wide aspect; crop-check before card use |
| 12 | Puducherry (`ut-slider #40`) | `File:Pondicherry,_Promenade_Beach,_Rock_Beach,_India.jpg` | Vyacheslav Argenberg | `CC BY 4.0` | `4032×2688` (`3:2`) | Replaces Delhi minister meeting |
| 13 | Chandigarh (`ut-slider #34`) | `File:Rock_garden_chandigarh.jpg` | Vedp0801 | `CC BY-SA 4.0` | `3264×2448` (`4:3`) | Replaces tourism bus reflection |
| 14 | Delhi (`ut-slider #36` & `district:749`) | `File:Delhi,_India,_Diwan-i-Khas,_Red_Fort.jpg` | Vyacheslav Argenberg | `CC BY 4.0` | `3072×2048` (`3:2`) | Avoids duplicating India Gate |
| 15 | Jammu & Kashmir (`ut-slider #37`) | `File:Dal-Lake,_Srinagar,_Kashmir.jpg` | Sudesh Nayak | `CC BY-SA 4.0` | `5184×3456` (`3:2`) | Replaces travel-fair booth photo |
| 16a | Dehradun (`district:731`) | `File:Forest_Research_Institute_in_Dehradun_46.jpg` | DesiBoy101 | `CC BY 4.0` | `4000×3000` (`4:3`) | Replaces Shinde/Chiranjeevi photo |
| 16b | Varanasi (`district:726`) | `File:Assi_Ghat_Varanasi_(1).jpg` | Radosław Botev (Nomos Foundation) | `CC BY 3.0 PL` | `4000×3000` (`4:3`) | Distinct from Dashashwamedh Aarti (#9) |

## 3. Attribution & Reuse Requirements
- Every `CC BY` / `CC BY-SA` image requires visible author attribution, license label + link, and source-page URL (and `ShareAlike` notice for modified crops under `CC BY-SA`).
- Never use `GODL-India` PIB press photos simply because they are hosted on Wikimedia or a `.gov.in` domain; tourism relevance and geographical accuracy must be verified per file.
