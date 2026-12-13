# CTDMS Phase 5 — Purulia Legacy `directions_enabled` Approval Plan (`Stage 11`)

**Target Database (Read-Only Inspected via `mysql-readonly`):** `explore_india` (`district_id = 21`, Purulia)  
**Part A Status:** **PLAN PREPARED ONLY — LIVE `explore_india` UNMODIFIED (`AWAITING_OWNER_APPROVAL`)**  
**Safety Guarantee:** Protected sentinel IDs `3`, `34`, `35`, `78`, `79` are untouched; no public `slug`, `source_id`, `name`, or honest search-only `map_url` changes.

---

## 1. Live Database Read-Only Inventory (`explore_india`)

- Total Purulia (`district_id = 21`) destinations with `map_verification_status = 'map_search_only'`: **`29`**
  - Rows already holding `directions_enabled = 0` (`informational_only` springs): **`6`** (`IDs 215–220`)
  - Legacy rows holding **`directions_enabled = 1`** despite `map_verification_status = 'map_search_only'` and `latitude = NULL, longitude = NULL`: **`23`**
- Database-wide check for verified coordinates having `NULL` latitude/longitude: **`0`** rows.
- All 23 rows below carry `district_id = 21`, `map_verification_status = 'map_search_only'`, `latitude = NULL`, `longitude = NULL`, `directions_enabled = 1`, and `https://www.google.com/maps/search/?api=1&query=...` search URLs (`steps/15902/output.txt`).

## 2. Full 23-Row Live `explore_india` Audit Table

| ID | `source_id` | Name | Slug | `publication_status` | `directions_enabled` (DB) | Last Updated (UTC) |
|---:|---|---|---|---|---:|---|
| 177 | `west-bengal-purulia-khairabera-dam` | Khairabera Dam | `khairabera-dam` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 180 | `west-bengal-purulia-ppsp-upper-dam` | PPSP Upper Dam (Ajodhya) | `ppsp-upper-dam` | `publishable_with_advisory` | `1` | `2026-12-06T23:54:13Z` |
| 181 | `west-bengal-purulia-ppsp-lower-dam` | PPSP Lower Dam (Loharia Foothills) | `ppsp-lower-dam` | `publishable_with_advisory` | `1` | `2026-12-06T19:37:18Z` |
| 187 | `west-bengal-purulia-sita-kund` | Sita Kund (Bagandi) | `sita-kund` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 189 | `west-bengal-purulia-charan-pahari-puncha` | Puncha Charan Pahari | `charan-pahari-puncha` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 191 | `west-bengal-purulia-duarsini` | Duarsini Forest & Satgurung River | `duarsini` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 192 | `west-bengal-purulia-bhalopahar` | Bhalopahar Ecological Project | `bhalopahar` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 193 | `west-bengal-purulia-mathaburu` | Mathaburu (Matha Forest & Hills) | `mathaburu` | `publishable_with_advisory` | `1` | `2026-12-06T19:37:18Z` |
| 194 | `west-bengal-purulia-chemtaburu` | Chemtaburu Peak | `chemtaburu` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 196 | `west-bengal-purulia-machkanda-falls` | Machkanda Falls | `machkanda-falls` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 197 | `west-bengal-purulia-ghageswari-falls` | Ghageswari Falls | `ghageswari-falls` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 198 | `west-bengal-purulia-dauri-khal` | Dauri Khal (Dahari Khal & Kumirer Haan) | `dauri-khal` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 199 | `west-bengal-purulia-pardi-dam` | Pardi Dam & Lake | `pardi-dam` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 200 | `west-bengal-purulia-turga-dam` | Turga Dam | `turga-dam` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 201 | `west-bengal-purulia-norahara-dam` | Norahara Dam & Waterfall | `norahara-dam` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 202 | `west-bengal-purulia-futiyari-dam` | Futiyari Dam & Lake | `futiyari-dam` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 207 | `west-bengal-purulia-cheliyama-radha-govinda` | Radha Govinda Temple, Cheliyama | `cheliyama-radha-govinda` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 209 | `west-bengal-purulia-kroshjuri-shiva-temple` | Kroshjuri Siddheshwar Shiva Temple | `kroshjuri-shiva-temple` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 213 | `west-bengal-purulia-loharia-shiva-temple` | Loharia Shiva Mandir | `loharia-shiva-temple` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 214 | `west-bengal-purulia-surulia-eco-park` | Surulia Eco Park & Mini Zoo | `surulia-eco-park` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 221 | `west-bengal-purulia-kestobazar-dam` | Kestobazar Dam | `kestobazar-dam` | `publishable` | `1` | `2026-12-06T18:07:11Z` |
| 222 | `west-bengal-purulia-ushul-dungri` | Ushul Dungri Viewpoint | `ushul-dungri` | `publishable_with_advisory` | `1` | `2026-12-06T18:07:11Z` |
| 224 | `west-bengal-purulia-moutor-temple` | Moutor Boro Kali Temple | `moutor-temple` | `publishable` | `1` | `2026-12-06T18:07:12Z` |

## 3. Runtime Safety & Part B Transactional Execution SQL (Unapplied)

- **Runtime Protection Verified Today:** `backend/src/utils/serializer.js` forces `directionsEnabled = false` in API serialization and `frontend/src/utils/spotDetailViewModel.js` forces `data-map-mode="search-only"` (`Search on Google Maps` CTA), confirmed visually in Playwright on `/states/west-bengal/purulia/places/khairabera-dam`.

```sql
-- 1. MANDATORY PRE-CHECK (Expected: exactly 23 rows)
SELECT id, name, slug, publication_status, map_verification_status, directions_enabled, latitude, longitude
  FROM explore_india.tourist_places
 WHERE district_id = 21
   AND map_verification_status = 'map_search_only'
   AND directions_enabled = 1
   AND latitude IS NULL
   AND longitude IS NULL
 ORDER BY id ASC;

-- 2. AUTHORIZED FORWARD CORRECTION (Run ONLY in Part B after explicit owner sign-off)
START TRANSACTION;
UPDATE explore_india.tourist_places
   SET directions_enabled = 0
 WHERE district_id = 21
   AND map_verification_status = 'map_search_only'
   AND directions_enabled = 1
   AND latitude IS NULL
   AND longitude IS NULL
   AND id IN (177, 180, 181, 187, 189, 191, 192, 193, 194, 196, 197, 198, 199, 200, 201, 202, 207, 209, 213, 214, 221, 222, 224);
-- Verify ROW_COUNT() = 23 and zero remaining Purulia map_search_only rows with directions_enabled = 1, then COMMIT;

-- 3. POST-CHECK (Expected: 0 rows)
SELECT COUNT(*) AS remaining_mismatches
  FROM explore_india.tourist_places
 WHERE district_id = 21
   AND map_verification_status = 'map_search_only'
   AND directions_enabled = 1;

-- 4. REVERSIBLE ROLLBACK SQL
START TRANSACTION;
UPDATE explore_india.tourist_places
   SET directions_enabled = 1
 WHERE district_id = 21
   AND id IN (177, 180, 181, 187, 189, 191, 192, 193, 194, 196, 197, 198, 199, 200, 201, 202, 207, 209, 213, 214, 221, 222, 224);
COMMIT;
```
