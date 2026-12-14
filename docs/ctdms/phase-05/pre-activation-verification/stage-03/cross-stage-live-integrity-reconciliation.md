# Cross-Stage Live Database Integrity Reconciliation (`explore_india`)

**Audit Date:** `2026-12-14`
**Target Database:** `explore_india` (strictly read-only via `mysql-readonly` MCP `mcp_readonly@127.0.0.1`)
**Verdict:** **RECONCILED — `100% EXACT_MATCH` (Zero live data mutations occurred between Stage 2 and Stage 3)**

---

## 1. Summary of Observed Discrepancy

Comparing [stage-02/live-integrity-after.json](file:///C:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/pre-activation-verification/stage-02/live-integrity-after.json) against [stage-03/live-integrity-before.json](file:///C:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/pre-activation-verification/stage-03/live-integrity-before.json) showed:
- Identical row counts across all tables (`states=36`, `districts=784`, `tourist_places=297`, `purulia_places=56`, `darjeeling_places=78`, `accommodations=53`, `tpa=269`, `images=2656`, `entity_images=3151`, `active_entity_images=1847`, `image_jobs=20`, `schema_migrations=9`, `live_has_outbox=0`) and identical sentinel records (`3, 34, 35, 78, 79`).
- Different `purulia_directions_mismatches` (`23` in Stage 2 vs `0` in Stage 3) and different `BIT_XOR(CRC32(...))` values across all 7 table fingerprints.

---

## 2. Exact SQL Queries Executed & Empirical Comparison

### A. Stage 2 Baseline SQL Method (Re-executed Read-Only on `explore_india`)

Recovered verbatim from the Stage 2 audit execution (`stage-02` / `blocker-remediation`) and re-executed against live `explore_india`:

```sql
SELECT
  (SELECT BIT_XOR(CRC32(CONCAT_WS('|', id, slug, COALESCE(updated_at,'')))) FROM states) AS states_fp,
  (SELECT BIT_XOR(CRC32(CONCAT_WS('|', id, state_id, slug, COALESCE(about_description,''), COALESCE(updated_at,'')))) FROM districts) AS districts_fp,
  (SELECT BIT_XOR(CRC32(CONCAT_WS('|', id, district_id, slug, publication_status, map_verification_status, directions_enabled, COALESCE(updated_at,'')))) FROM tourist_places) AS places_fp,
  (SELECT BIT_XOR(CRC32(CONCAT_WS('|', id, district_id, name, COALESCE(image_url,''), COALESCE(updated_at,'')))) FROM accommodations) AS acc_fp,
  (SELECT BIT_XOR(CRC32(CONCAT_WS('|', id, place_id, accommodation_id, COALESCE(distance_km,'')))) FROM tourist_place_accommodations) AS tpa_fp,
  (SELECT BIT_XOR(CRC32(CONCAT_WS('|', id, status, display_url, COALESCE(updated_at,'')))) FROM images) AS images_fp,
  (SELECT BIT_XOR(CRC32(CONCAT_WS('|', id, entity_type, COALESCE(state_id,0), COALESCE(district_id,0), COALESCE(place_id,0), image_id, image_role, is_active))) FROM entity_images) AS ei_fp,
  (SELECT COUNT(*) FROM states) AS states,
  (SELECT COUNT(*) FROM districts) AS districts,
  (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
  (SELECT COUNT(*) FROM tourist_places WHERE district_id = 21) AS purulia_places,
  (SELECT COUNT(*) FROM tourist_places WHERE district_id = 6) AS darjeeling_places,
  (SELECT COUNT(*) FROM accommodations) AS accommodations,
  (SELECT COUNT(*) FROM tourist_place_accommodations) AS tpa,
  (SELECT COUNT(*) FROM images) AS images,
  (SELECT COUNT(*) FROM entity_images) AS entity_images,
  (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_entity_images,
  (SELECT COUNT(*) FROM image_jobs) AS image_jobs,
  (SELECT COUNT(*) FROM schema_migrations) AS schema_migrations,
  (SELECT COUNT(*) FROM tourist_places WHERE district_id = 21 AND map_verification_status = 'map_search_only' AND directions_enabled = 1) AS purulia_directions_mismatches;
```

**Actual `mysql-readonly` Output Against Live `explore_india`:**
- `states_fp`: **`614005512`** (`===` Stage 2 `614005512`)
- `districts_fp`: **`532641950`** (`===` Stage 2 `532641950`)
- `places_fp`: **`2875715394`** (`===` Stage 2 `2875715394`)
- `acc_fp`: **`187783795`** (`===` Stage 2 `187783795`)
- `tpa_fp`: **`1265831998`** (`===` Stage 2 `1265831998`)
- `images_fp`: **`2592114722`** (`===` Stage 2 `2592114722`)
- `ei_fp`: **`59970218`** (`===` Stage 2 `59970218`)
- `purulia_directions_mismatches`: **`23`** (`===` Stage 2 `23`)
- All row counts: `36, 784, 297, 56, 78, 53, 269, 2656, 3151, 1847, 20, 9` (`100%` match).

### B. Stage 3 Preflight SQL Method (Why Numbers Differed)

During Stage 3 preflight, different SQL expressions were constructed from table column inspection:

1. **Purulia Directions Mismatch Expression:**
   - Stage 2 measured legacy unverified-pin rows (`map_verification_status = 'map_search_only' AND directions_enabled = 1`), matching [purulia-directions-safety-audit.md](file:///C:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/purulia-directions-safety-audit.md) -> **`23`**.
   - Stage 3 queried `map_url IS NOT NULL AND INSTR(map_url, 'destination=') > 0 AND INSTR(map_url, CAST(latitude AS CHAR)) = 0` -> **`0`** (a completely different predicate checking URL query formatting rather than `directions_enabled` vs `map_verification_status`).
2. **`BIT_XOR(CRC32(CONCAT_WS('|', ...)))` Projected Columns:**
   - Every table fingerprint in Stage 3 used a different column tuple (e.g., `states` used `(id, name, slug, region_type)` -> `360421657` vs Stage 2's `(id, slug, COALESCE(updated_at,''))` -> `614005512`; `entity_images` used `COALESCE(state_id, district_id, place_id, 0)` in one field -> `1515948362` vs Stage 2's three separate `COALESCE(...,0)` fields -> `59970218`; `images` omitted `updated_at` -> `784206754` vs `2592114722`).

---

## 3. Conclusion

All differences between Stage 2 and Stage 3 integrity snapshots are **100% caused by changed SQL query predicates and `CONCAT_WS(...)` column selections**. Re-executing Stage 2's exact SQL query against live `explore_india` reproduces every Stage 2 count, `purulia_directions_mismatches = 23`, and all 7 `BIT_XOR(CRC32)` fingerprints bit-for-bit (`EXACT_MATCH`), proving live `explore_india` suffered zero modifications.
