# CTDMS Phase 1A — Database Schema & Integrity Audit

- **Engine:** MySQL `8.0.46` (`InnoDB`, `utf8mb4_unicode_ci`)
- **Buffer Pool:** `134,217,728` bytes (`128 MB`) | `max_connections`: `151` | `wait_timeout`: `28800`s

## 1. Verified Live Table Inventory & Exact Core Counts
| Table | Approx `table_rows` / Exact `COUNT(*)` | Data + Index Size | Purpose |
|---|---:|---:|---|
| `states` | `36` (exact `36`) | `131 KB` | States & UTs |
| `districts` | `710` est / **`784` exact** | `1.67 MB` | All Indian districts |
| `tourist_places` | `310` est / **`297` exact** | `1.77 MB` | Tourist spots (55 columns) |
| `accommodations` | `53` (exact `53`) | `115 KB` | Hotels & lodges (`image_url` on 12) |
| `tourist_place_accommodations` | `269` (exact `269`) | `98 KB` | Spot-to-stay links + `distance_km` |
| `tourist_place_sources` | `481` est | `246 KB` | Provenance citations |
| `images` | `2,342` est / **`2,656` exact** | `4.29 MB` | CIMS media registry (54 columns) |
| `entity_images` | `3,015` est / **`3,151` exact (`1,847` active)** | `590 KB` | CIMS entity mappings (11 columns) |
| `destination_collections` / `collection_items` | `5` / `52` est | `115 KB` | Homepage curated sections |
| `image_jobs`, `image_provider_usage`, `image_quality_assessments`, `image_replacement_history`, `image_verification_logs` | `20` / `10` / `119` / `1,114` / `988` est | `508 KB` | CIMS verification & audit tables |
| `schema_migrations` | `5` exact (`001`–`005`) | `32 KB` | Applied migration log |

## 2. Schema, Integrity & Normalization Findings
- **FIND-DB-01 (High — CIMS Join Multiplicative Fan-Out):**
  - **Affected component:** `entity_images` + `DistrictModel.getAttractionsFiltered` (`District.js`)
  - **Evidence reference:** `EXPLAIN FORMAT=JSON` for `district_id = 6` (`Darjeeling`) primary + backup `entity_images` LEFT JOINs
  - **Current observed behavior:** Optimizer uses `fk_entity_images_place` (`place_id` only, `rows_examined_per_scan: 17`) on BOTH `ei` and `eib`, producing `78 * 17 * 17 = 23,690` estimated join rows (`query_cost: 17,603.99`, `data_read_per_join: 725M`) plus `using_filesort: true`.
  - **Severity:** High
  - **Potential impact:** Severe latency degradation as districts and `entity_images` history rows scale nationwide.
  - **Verification status:** Verified via live `EXPLAIN FORMAT=JSON`.
  - **Relevant limitations:** Single-district `EXPLAIN` (`district_id = 6`); actual execution time on 78 rows is masked locally by small table size.

- **FIND-DB-02 (Medium — Inconsistent Foreign-Key Delete Semantics):**
  - **Affected component:** `tourist_places` vs `accommodations` & `entity_images`
  - **Evidence reference:** `information_schema.referential_constraints` (`fk_places_district` / `fk_places_state` = `SET NULL`; `fk_acc_district` / `fk_acc_state` / `fk_entity_images_*` = `CASCADE`)
  - **Current observed behavior:** Deleting a district sets `tourist_places.district_id` to `NULL` (creating orphaned unmapped spots) while cascading deletes to `accommodations` and `entity_images`.
  - **Severity:** Medium
  - **Potential impact:** Partial orphaned places vs silent cascade deletion of stays/CIMS links on administrative merges.
  - **Verification status:** Verified via `information_schema`.
  - **Relevant limitations:** Observed in DDL constraints; no destructive delete tested.

- **FIND-DB-03 (Low — Baseline Integrity Snapshot Clean):**
  - **Affected component:** `tourist_places`, `entity_images`, `accommodations`
  - **Evidence reference:** Live SQL aggregate integrity check
  - **Current observed behavior:** `places_null_fk: 0`, `places_state_mismatch: 0`, `dup_active_primary_cims: 0`, `unlinked_accommodations: 5` (known 2 Darjeeling + 3 Purulia), `populated_acc_imgs: 12`, `broken_images_in_cims: 28`.
  - **Severity:** Low
  - **Potential impact:** Current core relational integrity is clean prior to CTDMS onboarding.
  - **Verification status:** Verified via `mysql-readonly`.
  - **Relevant limitations:** Unlinked accommodations & 28 broken `images` rows remain documented in existing backlogs.
