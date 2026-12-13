# CTDMS Phase 4 — Targeted Preflight Report (Stage 1)

- **Timestamp:** `2026-12-13`
- **Git Branch & HEAD:** `mcp-and-ctdims-integration` at `5fe1eab` (`Complete CTDIMS Phase 3 with backend and documentation updates`), clean working tree prior to Phase 4 edits.
- **Live DB Read-Only Verification (`explore_india` via `mysql-readonly` MCP):**
  - **Engine & Version:** MySQL `8.0.46`, `InnoDB`.
  - **Applied Migrations (`schema_migrations`):** `9` rows (`001_initial_schema.sql` through `009_ctdms_admin_fk_integrity.sql`).
  - **Phase 3 Optimizations Verified:** `3` distinct CIMS covering indexes (`idx_ei_place_lookup`, `idx_ei_district_lookup`, `idx_ei_state_lookup`), `1` district listing index (`idx_places_district_list`), redundant `idx_states_slug` absent, `UNIQUE KEY slug` on `states` intact, `5` administrative parent FKs set to `RESTRICT` (`fk_districts_state`, `fk_places_state`, `fk_places_district`, `fk_acc_state`, `fk_acc_district`), and `7` CIMS/junction cascades preserved.
  - **Verified Baseline Row Counts & Sentinels:** `states: 36`, `districts: 784`, `tourist_places: 297` (`Purulia: 56`, `Darjeeling: 78`), `accommodations: 53` (`12` populated `image_url`), `tourist_place_accommodations: 269`, `images: 2656`, `entity_images: 3151` (`1847` active). Sentinel IDs `3`, `34`, `35`, `78`, `79` unchanged with `0` orphan districts, `0` null place FKs, `0` place-state mismatches, and `0` accommodation hierarchy mismatches.

## Legacy Dataset vs Canonical DB Differences Discovered
1. **Purulia Scope Filtering:** [purulia-tourist-spots.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/purulia/purulia-tourist-spots.json) holds `89` entries (`56` approved + pending/outside/12 staged extras); authoritative scope comes from [purulia-70-tracking-register.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/purulia/purulia-70-tracking-register.json).
2. **Preserved Core Identity on Purulia IDs `78` & `80`:** `Ayodhya Hills` (`id=78`) retains DB `category = "Scenic Attraction"` / `badge = "Attraction"` (`Hills & Plateau` / `Popular Plateau` in legacy JSON); `Joychandi Pahar` (`id=80`) retains DB `Scenic Attraction` / `Attraction` (`Hills & Trekking` / `Climbing & Cinema Hill` in legacy JSON).
3. **Purulia `map_search_only` Legacy Flag:** `23` approved Purulia `map_search_only` spots carry legacy `directionsEnabled: true` in both legacy JSON and live DB (pre-Darjeeling standard), whereas Darjeeling (`78` rows) passes strict `map_search_only => directionsEnabled: false` across all entries.
4. **Enriched Live Accommodation & CIMS Images:** Live `explore_india` holds `12` non-null `accommodations.image_url` values (vs `3` in legacy Purulia JSON and `0` in Darjeeling JSON) plus updated Purulia CIMS images (Ayodhya Hills, Garh Panchakot, Turga Falls, PPSP Lower Dam, Mathaburu, Telkupi Temples). Source research files remain unmodified; CTDMS preserves richer non-null DB fields safely.
