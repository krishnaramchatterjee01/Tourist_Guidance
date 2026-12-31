# Database Integrity Report (Completion Run)

- **Database:** `explore_india` (MySQL `8.0.46`, strictly read-only inspection via `mysql-readonly`)
- **Timestamp:** `2026-12-30`
- **Write Credentials Present:** **NO** (`backend/.env` uses `DB_USER=explore_api_runtime`; `backend/.env.test.local` has only test passwords `PHASE5_TEST_DB_PASSWORD`, `CTDMS_PHASE4_DB_PASSWORD`, `CIMS_TEST_DB_PASSWORD`; process env has `0` matching DB/CTDMS/CIMS/EXPLORE keys).
- **Database Operations Executed:** **`0` inserts, `0` updates, `0` deletes, `0` schema migrations**.

## Table Counts (Identical to Baseline)
| Table | Count | Delta |
|---|---:|---:|
| `states` | 36 | 0 |
| `districts` | 784 | 0 |
| `tourist_places` | 297 | 0 |
| `tourist_place_sources` | 481 | 0 |
| `accommodations` | 53 | 0 |
| `tourist_place_accommodations` | 269 | 0 |
| `destination_collections` | 5 | 0 |
| `collection_items` | 52 | 0 |
| `images` | 2,656 | 0 |
| `entity_images` | 3,151 | 0 |
| `image_replacement_history` | 1,163 | 0 |

## Protected & Target Rows Verified Live
- **`tourist_places.id = 143` (`bhairavakona-rock-cut-cave-temples`):** `state_id=1`, `district_id=41`, `ei_id=3066`, `image_id=2580` (`CC BY-SA 4.0`, `Ms Sarah Welch`) — **unchanged**.
- **`tourist_places.id = 47` (`indian-museum`):** `state_id=28`, `district_id=12`, `ei_id=3013`, `image_id=2537` (`GODL-India`, Ambika Soni Gurgaon press photo) — **unchanged** (blocked pending `explore_cims_admin`).
- **`districts.id = 50` (`Markapuram`):** `headquarters='Markapuram'` — **unchanged**.
- **10 HQ target districts:** All still store pre-Phase-2 values (`Polavaram`, `Kushavati`, `North Goa`, `South Goa`, `Uttara Kannada`, `Vijayanagara`, `Idukki`, `East Khasi Hills`, `Tehri Garhwal`, `South Andaman='Port Blair'`).
- **`collection_items` `18, 19, 23, 29, 48, 49`:** All still `place_id=NULL` in MySQL; runtime imagery & visible attribution resolved cleanly in code via `collectionItemAttributionOverrides.json`.
