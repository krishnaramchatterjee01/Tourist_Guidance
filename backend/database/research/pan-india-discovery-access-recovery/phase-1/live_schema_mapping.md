# Live Schema Compatibility & Field Mapping (`explore_india`, MySQL 8.0.46)

> **Verified Live:** `2026-12-30` (Migrations `001`–`009` applied; `010` & controlled `011` NOT applied). Note `backend/database/schema.sql` is stale (`001`–`002` only) and must NOT be trusted over live `INFORMATION_SCHEMA`.

## 1. `tourist_places` (55 columns) — Candidate Mapping
- **No new columns or tables required under D2 Option A.**
- **Do NOT assign permanent `id` values before Phase 2 controlled integration.**

| Research Field (`pan_india_destination_candidates.json`) | Live Column | Type / Constraint | Mapping Rule / Notes |
|---|---|---|---|
| *(generated in Phase 2)* | `source_id` | `varchar(100) UNIQUE` | Mint deterministic idempotent key (e.g. `pi-rec-<slug>`) |
| `state_id_live_ref` | `state_id` | `int FK -> states(id) RESTRICT` | Verified live FK (no orphans) |
| `district_id_live_ref` | `district_id` | `int FK -> districts(id) RESTRICT` | Verified live FK (no orphans) |
| `name` | `name` | `varchar(150) NOT NULL` | Concise canonical attraction name |
| `slug` | `slug` | `varchar(150) NOT NULL` | Verified zero collision against all `297` live slugs (note: NO DB `UNIQUE` constraint on `slug`!) |
| `alt_names` | `alternative_names` | `json` | Store JSON array of verified aliases |
| `category` | `category` | `varchar(100)` | Deterministic match with `destinationTaxonomy.js` rules |
| `nearest_town_village` | `nearest_town_village` | `varchar(150)` | Exact village/town/taluka context |
| `parent_place_slug` | `parent_place_slug` | `varchar(150)` | e.g., `eravikulam-national-park` for `anamudi-peak-munnar` |
| `short_description` | `description` | `text` | 20–40 factual words |
| `about_text` | `about_text` | `text` | Rich reading summary |
| `highlights` | `highlights` | `text` | Semicolon-delimited concise visitor highlights |
| `best_time_to_visit` | `best_time_to_visit` | `varchar(100)` | `NULL` unless supported |
| `latitude`, `longitude` | `latitude`, `longitude` | `decimal(10,7)` | Secondary DMS/centroid values flagged `map_search_only` |
| `map_query` | `map_query` | `varchar(255)` | Ready search string for Google Maps |
| `map_verification_status` | `map_verification_status` | `ENUM('verified_pin','verified_entrance','map_search_only','unverified')` | **All 60 kept conservative at `map_search_only`** until gate pin verified |
| `directions_enabled` | `directions_enabled` | `tinyint(1) NOT NULL` | `0` for `Anamudi Peak`, `Baratang Caves`, `Pathiramanal Island`, `Half Moon Beach` |
| `public_access_status` | `public_access_status` | `ENUM('open','permission_required','seasonal','temporarily_closed','restricted','unconfirmed')` | Strict exact enum values validated |
| `travel_advisory_status` | `travel_advisory_status` | `ENUM('none_identified','precautions_required','significant_hazards','visit_not_recommended','insufficient_info')` | Strict exact enum values validated |
| `publication_status` | `publication_status` | `ENUM('publishable','publishable_with_advisory','informational_only','pending_verification','rejected_merged')` | `59` eligible (`43` publishable + `16` advisory) + `1` `informational_only` (`Anamudi Peak`) |
| `opening_hours`, `entry_fee`, `permits_and_restrictions`, `seasonal_closures` | `visitor_info_json` | `json` | Store structured object preserving `null` unconfirmed fields & checked date |
| `safety_notes` | `safety_notes` | `text` | Factual hazards & regulations |
| `image_url` *(Phase 2)* | `image_url` | `text` | Must NOT use `GODL-India` event photos; start with verified CIMS link or disclosed placeholder |

## 2. `tourist_place_sources` (11 columns — Live Schema Verified)
Exact columns from `INFORMATION_SCHEMA.COLUMNS`: `id` (PK), `place_id` (FK `NOT NULL`), `source_title` (`varchar(255) NOT NULL`), `source_url` (`varchar(1000) NULL`), `publisher` (`varchar(200) NOT NULL`), `source_type` (`varchar(80) NOT NULL`), `publication_date` (`varchar(50) NULL`), `accessed_at` (`date NOT NULL`), `last_verified_at` (`date NOT NULL`), `supported_fields_json` (`json NULL`), `limitations` (`text NULL`). Every entry in `source_provenance_register.json` maps cleanly 1:1.

## 3. `entity_images` & `images` (CIMS Compatibility)
- `entity_images.entity_type` is strictly `ENUM('state','district','tourist_place') NOT NULL`.
- All 60 candidates are individual `tourist_place` records — 100% CIMS-compatible once inserted in Phase 2.
- `collection_items` (52 rows, `0/52` linked) and `accommodations` (53 rows) remain **outside** CIMS enums.
- **Zero SQL DDL, DML, or migration scripts were generated or executed in Phase 1.**
