# Administrative Verification Register — Markapuram, Polavaram, Goa & Legacy HQs

> **Date Accessed:** `2026-12-30` | **Mode:** Strictly read-only documentary verification. Zero DB updates performed.

## 1. Andhra Pradesh — Markapuram District (`state_id=1`, `district_id=50`, `slug='markapuram'`)
- **Official Notification:** **`G.O.Ms.No. 524`**, Revenue (Lands-IV) Department, Government of Andhra Pradesh (preliminary `G.O.Rt.No. 1497`, `2025-11-27`).
- **Dates:** Notification date **`2025-12-30`**; effective date **`2025-12-31`**.
- **Authoritative Corroboration:** **RBI Circular `RBI/2026-27/09`** (`FIDD.CO.LBS.BC.No.01/02.08.001/2026-27`, dated `2026-04-10`), assigning Union Bank of India as Lead Bank (working code `02Y`); indexed on `cgg.gov.in`.
- **Official HQ:** **Markapuram** — DB stores `'Markapuram'` (**`MATCH`**).
- **Parent District:** Erstwhile western/upland **Prakasam** district (`id=41`).
- **Structure:** **2 Revenue Divisions, 21 Mandals:**
  - *Markapuram RD (15):* Markapuram, Giddaluru, Bestavaripeta, Racherla, Komarolu, Cumbum, Ardhaveedu, Yerragondapalem, Pullalacheruvu, Tripuranthakam, Dornala, Pedda Araveedu, Tarlupadu, Podili, Konakanamitla.
  - *Kanigiri RD (6):* Kanigiri, Chandrasekharapuram (C.S. Puram), Hanumanthunipadu, Pamuru, Pedacherlopalli (P.C. Palli), Veligandla.
- **CRITICAL LIVE DB BOUNDARY-DRIFT FINDING:**
  - `tourist_places.id = 143` (**`Bhairavakona Rock-Cut Cave Temples`**, slug `bhairavakona-rock-cut-cave-temples`) is currently assigned to **`Prakasam` (`district_id = 41`)** with `location = 'Pamur Mandal, Nallamala Hills, Prakasam'`.
  - Because **both** `Pamuru` and `Chandrasekharapuram (C.S. Puram)` mandals moved into **Markapuram (`district_id = 50`)** under `G.O.Ms.No. 524`, **`id = 143` is now a post-reorganization boundary-drift record**. Do NOT create a duplicate `Bhairavakona` row in Phase 2 — evaluate reassigning `id = 143` from `Prakasam (41)` to `Markapuram (50)` after checking full-text G.O. PDF!
- **Additional Non-Legacy Candidate Attractions Inside Markapuram (Excluded from 15-Destination Count):**
  1. *Sri Chennakesava Swamy Temple, Markapuram* (Markapuram mandal)
  2. *Cumbum Lake / Gundlakamma Lake* (Cumbum mandal — ICID World Heritage Irrigation Structure)
  3. *Tripurantakam (Tripurantakeswara Swamy & Bala Tripurasundari Temples)* (Tripuranthakam mandal)
  4. *Bhairavakona* (existing DB `id = 143` — verify mandal Pamuru vs C.S. Puram + reassign district FK!)
- **Caveat:** Full-text PDF of `G.O.Ms.No. 524` on `cgg.gov.in` was snippet-indexed only; confirm exact village/mandal boundary lines against the PDF prior to Phase 2 write.

## 2. Andhra Pradesh — Polavaram District (`state_id=1`, `district_id=51`, `slug='polavaram'`)
- **Official Notification:** **`G.O.Ms.No. 517`**, Revenue (Lands-IV) Department, Government of Andhra Pradesh (Special Chief Secretary G. Sai Prasad).
- **Dates:** Notification date **`2025-12-30`**; effective date **`2025-12-31`**.
- **Authoritative Corroboration:** **RBI Circular `RBI/2026-27/09`** (`FIDD.CO.LBS.BC.No.01/02.08.001/2026-27`, dated `2026-04-10`), assigning Union Bank of India as Lead Bank (working code `02X`).
- **Official HQ:** **`Rampachodavaram`** — DB stores `'Polavaram'` (**`MISMATCH — MUST CORRECT IN PHASE 2`**).
- **Parent District:** Erstwhile **Alluri Sitharama Raju (ASR)** district (`id=24`; pre-2022 erstwhile East Godavari).
- **Structure:** **2 Revenue Divisions, 12 Mandals:**
  - *Rampachodavaram RD (8):* Rampachodavaram, Addateegala, Devipatnam, Gangavaram, Gurthedu (Gurtedu), Maredumilli, Rajavommangi, Y. Ramavaram.
  - *Chinturu RD (4):* Chinturu (Chintoor), Kunavaram, Nellipaka/Etapaka (Yetapaka — spelling varies), Vara Ramachandrapuram (V.R. Puram).
- **Caveat on Polavaram Mandal:** Polavaram mandal (dam site itself) does NOT appear in the 12-mandal list above; confirm from the full gazette PDF whether Polavaram mandal remains in Eluru district before claiming anything about it.
- **Candidate Attractions Inside Polavaram (Excluded from 15-Destination Count):**
  1. *Rampa Waterfalls* (Rampachodavaram mandal)
  2. *Maredumilli Forest & Eco-Tourism Zone* (Maredumilli mandal — VSS/Forest Dept co-managed; monsoon flash-flood/permit advisories)
  3. *Devipatnam / Papikondalu Gorge Access Zone* (Devipatnam mandal — **CRITICAL ADVISORIES:** Fifth Schedule PESA/FRA area + Polavaram Project submergence footprint; seasonal/R&R closures!)
- **Live DB Check on ASR (`id=24`):** All 4 existing ASR rows (`Borra Caves`, `Araku Valley`, `Lambasingi`, `Chaparai/Katiki`) remain in ASR mandals (not moved into Polavaram).

## 3. Goa — Kushavati District (`state_id=6`, `district_id=185`, `slug='kushavati'`) & Goa HQs
- **Official Notification:** **No. `16/29/1/2023-Rev-I/3259`**, under Section 3(1) of the Goa Land Revenue Code, 1968 (supersedes `No. 16/6/2018-RD/2793`, `2019-12-30`).
- **Gazette Citation:** Official Gazette, Extraordinary No. 2, Series I No. 39, dated **`2025-12-31`** (effective immediately).
- **Official HQ:** **`Quepem`** — DB stores `'Kushavati'` (**`MISMATCH — MUST CORRECT IN PHASE 2`**). *(Interim facilities operated temporarily from South Goa / Margao while permanent Quepem infrastructure develops.)*
- **4 Included Talukas:** `Quepem`, `Sanguem`, `Dharbandora`, `Canacona` (carved primarily from South Goa; `Salcete`, `Mormugao`, `Ponda` stay in South Goa; `Pernem`, `Bardez`, `Bicholim`, `Sattari`, `Tiswadi` stay in North Goa).
- **Other Goa DB HQ Mismatches:**
  - `North Goa` (`id=186`): DB `'North Goa'` → Official **`Panaji`** (**`MISMATCH`**).
  - `South Goa` (`id=187`): DB `'South Goa'` → Official **`Margao`** (**`MISMATCH`**).
- **Tourist-Place Impact Verified:** `Tambdi Surla Mahadev Temple` (Dharbandora taluka) → **Kushavati (`185`)**; `Palolem Beach` & `Cabo de Rama` (Canacona taluka) → **Kushavati (`185`)**; `Dudhsagar Falls` (Sanguem/Dharbandora border) → **Kushavati (`185`)**; `Colva Beach` (Salcete) → **South Goa (`187`)**; `Fort Aguada` (Bardez) & `Basilica of Bom Jesus` (Tiswadi) → **North Goa (`186`)**.

## 4. Legacy Parent-District HQ Reconciliation (`743 / 784` DB Districts Mirror District Name!)
| District (DB ID) | State / UT | DB Stored HQ | Official HQ | Status |
|---|---|---|---|---|
| Udaipur (`566`) | Rajasthan | `Udaipur` | `Udaipur` | MATCH |
| Vijayanagara (`309`) | Karnataka | `Vijayanagara` | **`Hosapete (Hospet)`** | **MISMATCH** |
| Idukki (`314`) | Kerala | `Idukki` | **`Painavu`** | **MISMATCH** |
| Kullu (`250`) | Himachal Pradesh | `Kullu` | `Kullu` | MATCH |
| Alappuzha (`312`) | Kerala | `Alappuzha` | `Alappuzha` | MATCH |
| East Khasi Hills (`435`) | Meghalaya | `East Khasi Hills` | **`Shillong`** | **MISMATCH** |
| Uttara Kannada (`308`) | Karnataka | `Uttara Kannada` | **`Karwar`** | **MISMATCH** |
| Dehradun (`731`) | Uttarakhand | `Dehradun` | `Dehradun` | MATCH |
| Tehri Garhwal (`737`) | Uttarakhand | `Tehri Garhwal` | **`New Tehri`** | **MISMATCH** |
| South Andaman (`742`) | A&N Islands | `Port Blair` | **`Sri Vijaya Puram`** *(renamed 2024-09-13)* | **NAME UPDATE** |

- **Additional Administrative Gap:** All **45 Union Territory districts** (across J&K `20`, Delhi `11`, Puducherry `4`, A&N `3`, DNHDD `3`, Ladakh `2`, Chandigarh `1`, Lakshadweep `1`) have empty `short_description` in MySQL and are missing from static `districts.js` (`739` vs `784`).
