# Ultimate Final Retirement Gate Report

## Gate Decision: **`RETIREMENT_GATE = BLOCKED`**

### Why Retirement Is Blocked
Section 5 requires **at least `3` eligible, real, live `tourist_places`** accessible via API and UI for **every one of the 15 non-Darjeeling legacy destinations** before retiring the old 16-card Explore Directory or redirecting `/explore → /states`.

Live MySQL (`explore_india`) and live HTTP API (`GET /api/states/:state/districts/:district`) confirm:
- **`15 / 15` non-Darjeeling legacy destinations have `0` eligible live `tourist_places`** (missing `59` eligible-ready records + `1` `informational_only` = `Anamudi Peak`).
- **Missing sanctioned write credentials** (`explore_ctdms_importer` and `explore_cims_admin`) prevent closing the Phase 2 DB blockers from this environment.
- **`10` approved District HQ corrections** remain unapplied.
- **`tourist_places.id = 47` (`Indian Museum`)** remains on the defective `GODL-India` Gurgaon photo (`image_id=2537`).
- **`6` `collection_items` (`18, 19, 23, 29, 48, 49`)** remain unchanged due to lacking attribution/license columns and sitting outside CIMS `entity_type ENUM`.

### Reference Check
- **Darjeeling (`west-bengal / darjeeling`, `id=6`):** `78` eligible live `tourist_places` (already covered; not duplicated).

### Required Owner Actions to Unblock Retirement
1. Run the validated 4 Phase 2 sub-batches (`phase-2/phase2_batch_validation/batch_01..04.json`) and 10 District HQ updates using an authorized `explore_ctdms_importer` session (never share passwords in chat).
2. Remediate `tourist_places.id = 47` (`Indian Museum`) via CIMS using `explore_cims_admin` with the live-verified replacement `File:Indian_Museum,_Kolkata,_India.jpg` (`CC BY 4.0`, `Vyacheslav Argenberg`).
3. Decide how to address attribution for `collection_items` `18, 19, 23, 29, 48, 49` (e.g., link `place_id` after `PI-045`/`PI-029` exist, or approve an attribution-bearing mechanism for `India Gate`/`Qutub Minar`).
4. Re-run Phase 3 retirement verification — only once `15/15` destinations show `≥3` live eligible `tourist_places` should Legacy `Explore.jsx` be retired and `/explore → /states` enabled.

## Section 9.3 Collection-Item Attribution Sidecar Evaluation
- Because live DB write credentials (`explore_ctdms_importer` / `explore_cims_admin`) are absent, `collection_items` `18, 19, 23, 29, 48, 49` still store the defective image URLs in MySQL.
- Adding a standalone JSON sidecar without changing the live URLs would be an unused metadata file, and overriding live DB `image_url` values in application code would bypass the collection architecture without owner sign-off.
- Therefore, per Section 9.3, all `6` `collection_items` rows are **preserved unchanged and reported as `BLOCKED`**.
