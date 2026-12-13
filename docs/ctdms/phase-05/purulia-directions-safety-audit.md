# CTDMS Phase 5 — Purulia Legacy Directions Safety Audit (`Stage 14`)

**Database Audited (Read-Only):** `explore_india` (`district_id = 21`, Purulia)  
**Policy Rule:** Destinations without verified geographic coordinates (`map_verification_status = 'map_search_only'` or missing/invalid coordinates) MUST NOT expose GPS routing/directions (`directionsEnabled = false`), while preserving their honest search-only Google Maps query URL.

## 1. Live Database Audit Findings (`explore_india`)

- Total Purulia rows with `map_verification_status = 'map_search_only'`: **29**
  - Rows already having `directions_enabled = 0` (`informational_only` springs): **6** (`IDs 215–220`)
  - Legacy rows having **`directions_enabled = 1`** despite `map_verification_status = 'map_search_only'` and `latitude = NULL, longitude = NULL`: **23**
- DB-wide check (`map_verification_status IN ('verified_pin', 'verified_entrance') AND (latitude IS NULL OR longitude IS NULL)`): **0** rows.

## 2. Exact Affected Legacy Purulia Rows (`23` Rows with `directions_enabled = 1`)

| ID | Name | Slug | Publication Status | DB `map_verification_status` | DB `directions_enabled` | Phase 5 Serialized `directionsEnabled` |
|---:|---|---|---|---|---:|---:|
| 177 | Khairabera Dam | `khairabera-dam` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 180 | PPSP Upper Dam (Ajodhya) | `ppsp-upper-dam` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 181 | PPSP Lower Dam (Loharia Foothills) | `ppsp-lower-dam` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 187 | Sita Kund (Bagandi) | `sita-kund` | `publishable` | `map_search_only` | `1` | **`false`** |
| 189 | Puncha Charan Pahari | `charan-pahari-puncha` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 191 | Duarsini Forest & Satgurung River | `duarsini` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 192 | Bhalopahar Ecological Project | `bhalopahar` | `publishable` | `map_search_only` | `1` | **`false`** |
| 193 | Mathaburu (Matha Forest & Hills) | `mathaburu` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 194 | Chemtaburu Peak | `chemtaburu` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 196 | Machkanda Falls | `machkanda-falls` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 197 | Ghageswari Falls | `ghageswari-falls` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 198 | Dauri Khal (Dahari Khal & Kumirer Haan) | `dauri-khal` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 199 | Pardi Dam & Lake | `pardi-dam` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 200 | Turga Dam | `turga-dam` | `publishable` | `map_search_only` | `1` | **`false`** |
| 201 | Norahara Dam & Waterfall | `norahara-dam` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 202 | Futiyari Dam & Lake | `futiyari-dam` | `publishable` | `map_search_only` | `1` | **`false`** |
| 207 | Radha Govinda Temple, Cheliyama | `cheliyama-radha-govinda` | `publishable` | `map_search_only` | `1` | **`false`** |
| 209 | Kroshjuri Siddheshwar Shiva Temple | `kroshjuri-shiva-temple` | `publishable` | `map_search_only` | `1` | **`false`** |
| 213 | Loharia Shiva Mandir | `loharia-shiva-temple` | `publishable` | `map_search_only` | `1` | **`false`** |
| 214 | Surulia Eco Park & Mini Zoo | `surulia-eco-park` | `publishable` | `map_search_only` | `1` | **`false`** |
| 221 | Kestobazar Dam | `kestobazar-dam` | `publishable` | `map_search_only` | `1` | **`false`** |
| 222 | Ushul Dungri Viewpoint | `ushul-dungri` | `publishable_with_advisory` | `map_search_only` | `1` | **`false`** |
| 224 | Moutor Boro Kali Temple | `moutor-temple` | `publishable` | `map_search_only` | `1` | **`false`** |

*(Remaining `6` rows `215–220` already have `directions_enabled = 0`.)*

## 3. Defensive Application-Layer Protection Implemented

- **`backend/src/utils/serializer.js` (`serializePlaceSummary` & `serializePlace`):**
  Forces `directionsEnabled = false` unless `rawDirectionsEnabled` is true AND `hasValidCoords` AND `map_verification_status IN ('verified_pin', 'verified_entrance')` (while preserving `undefined` pre-Migration `005` fallback compatibility).
- **`frontend/src/utils/spotDetailViewModel.js` (`buildGoogleMapsDestinationUrl`):**
  Requires `spot.directionsEnabled !== false` alongside verified status before emitting a coordinate pin URL; otherwise builds an explicit search-only Google Maps query URL matching `SpotDetail.jsx` (`Search on Google Maps`).

## 4. Proposed Reversible Live Database Correction (UNAPPLIED — Awaiting Owner Approval)

```sql
-- PRE-CHECK: Confirm exact 23 affected IDs before execution
SELECT id, name, slug, map_verification_status, directions_enabled
  FROM explore_india.tourist_places
 WHERE district_id = 21
   AND map_verification_status = 'map_search_only'
   AND directions_enabled = 1
 ORDER BY id ASC;

-- PROPOSED FORWARD FIX (Transactional)
START TRANSACTION;
UPDATE explore_india.tourist_places
   SET directions_enabled = 0
 WHERE district_id = 21
   AND map_verification_status = 'map_search_only'
   AND directions_enabled = 1
   AND id IN (177, 180, 181, 187, 189, 191, 192, 193, 194, 196, 197, 198, 199, 200, 201, 202, 207, 209, 213, 214, 221, 222, 224);
-- Verify 23 rows updated, then COMMIT;
```

```sql
-- REVERSIBLE ROLLBACK SQL
START TRANSACTION;
UPDATE explore_india.tourist_places
   SET directions_enabled = 1
 WHERE id IN (177, 180, 181, 187, 189, 191, 192, 193, 194, 196, 197, 198, 199, 200, 201, 202, 207, 209, 213, 214, 221, 222, 224);
COMMIT;
```
