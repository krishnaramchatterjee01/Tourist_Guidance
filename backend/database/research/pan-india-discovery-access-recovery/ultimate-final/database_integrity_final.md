# Ultimate Final Database Integrity Report

- **Database:** `explore_india` (MySQL `8.0.46`, strictly read-only inspection via `mysql-readonly`)
- **Timestamp:** `2026-12-30`
- **Write Operations Executed in Phase 3:** **`0`** (no sanctioned `explore_ctdms_importer` or `explore_cims_admin` credentials present in `backend/.env`, `backend/.env.test.local`, or process environment).

## Table Counts (Identical to Phase 1 & Phase 2 Baseline)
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

## Protected Record Checks
- **`tourist_places.id = 143` (`bhairavakona-rock-cut-cave-temples`):** `state_id=1`, `district_id=41`, `ei_id=3066`, `image_id=2580` (`CC BY-SA 4.0`) — **unchanged**.
- **`tourist_places.id = 47` (`indian-museum`):** `state_id=28`, `district_id=12`, `ei_id=3013`, `image_id=2537` (`GODL-India`) — **unchanged** (replacement blocked pending `explore_cims_admin`).
- **`districts.id = 50` (`Markapuram`):** `headquarters='Markapuram'` — **unchanged**.
- **10 HQ target districts:** All still store pre-Phase-2 values (`Polavaram`, `Kushavati`, `North Goa`, `South Goa`, `Uttara Kannada`, `Vijayanagara`, `Idukki`, `East Khasi Hills`, `Tehri Garhwal`, `South Andaman='Port Blair'`).
- **Schema migrations:** None executed (`001`–`009` remain applied).
