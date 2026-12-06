# Purulia Pilot — Stage B Database Integration Dry-Run Report

**Audited Live Database (Read-Only):** `explore_india` (`state_id: 28` West Bengal, `district_id: 21` Purulia)  
**Isolated Rollback-Tested Database:** `explore_india_cims_test` (`puruliaPilotStageA.test.js`: `6/6 PASS`)  
**Dry-Run Date:** `2026-12-06`

---

## 1. Dry-Run Diff Against Live `explore_india` (0 Writes Performed)

Command executed: `node backend/scripts/importPuruliaPilot.js --dry-run`
- `database`: `"explore_india"`
- `migration005Applied`: `false`
- `existingPlacesCount`: **`4`** (`id: 78..81`)
  - `id: 78` (`ayodhya-hills-ajodhya-hills`) -> **`EXISTING_VERIFIED`** (enrichment optional in Phase 2)
  - `id: 79` (`garhpanchkot-ruins-panchet-dam`) -> **`EXISTING_REQUIRES_CORRECTION`** (rename to `"Garh Panchakot Fort & Temples"`, decouple Panchet Hill / Dam)
  - `id: 80` (`joychandi-pahar`) -> **`EXISTING_VERIFIED`**
  - `id: 81` (`muruguma-dam-lake`) -> **`EXISTING_REQUIRES_CORRECTION`** (fix block `Baghmundi` -> `Jhalda II`, normalize `Murguma Dam & Lake`)
- **Proposed New Rows (70-Candidate Scope Missing Verified):** **`52`** (`15` Top Rated + `37` Offbeat, all verified with clean slugs, verified coordinates or map search queries, safety advisories where relevant, and **0** outside-Purulia leaks)
- **Full Master Dataset Dry-Run Scope:** `80` new staged rows (`64` publishable/informational including `12` broader circuit spots + `16` unpublished `pending_verification`), `4` updates (`78..81`), `5` rejected/outside-district audit exclusions, `21` accommodations, `13` sources, `26` Wikimedia Commons CIMS mappings.

## 2. Schema, Top Rated Category Plan & Safety Rollback

1. **Migration:** [`005_purulia_pilot_enrichment.sql`](../../migrations/005_purulia_pilot_enrichment.sql) (already verified cleanly + rolled back via [`005_purulia_pilot_enrichment_rollback.sql`](../../rollbacks/005_purulia_pilot_enrichment_rollback.sql) on `explore_india_cims_test`).
2. **Editorial Top Rated Enablement Plan (Upon Phase 2 Approval):**
   - Because `Top Rated` (`19` Purulia destinations) is an **editorial classification** with `ratingValue: null` (never fabricated numerical scores), Phase 2 will update `classifyDistrictPlaces` in `backend/src/controllers/districtController.js` to return rows marked `is_top_rated = 1` without requiring non-null `rating_value` (keeping `ratingValue` hidden in JSX when null).
3. **Mandatory Backup Command Before Any Approved Phase 2 Write:**
   ```powershell
   mysqldump -u root -p --single-transaction --routines --triggers explore_india > explore_india_pre_purulia_stage_b_backup.sql
   ```
