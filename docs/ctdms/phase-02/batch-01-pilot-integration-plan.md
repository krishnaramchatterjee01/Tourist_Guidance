# CTDMS Phase 2 — Batch 01 Pilot Integration Plan (Phase 6 Execution Spec)

> **STATUS:** Design Only — **DO NOT import Batch 01 during Phase 2.**

## 1. Accounting for Existing Seed Rows vs 95 Staged Destinations
Verified live MySQL `explore_india` currently holds **12 pre-existing seed destinations** inside Batch 01 (`4` Alipurduar, `4` Jalpaiguri, `4` Kalimpong). Therefore, **95 staged approved destinations (`53` Kalimpong + `25` Jalpaiguri + `17` Alipurduar) do NOT equal 95 net-new `INSERT`s**!

| District | Live Seed Records (`id, slug`) | Disposition Under Batch 01 Manifest | Estimated Net-New Inserts |
|---|---|---|---:|
| **Kalimpong (`id=11`)** | `41: deolo-hill`, `42: morgan-house`, `43: zang-dhok-palri-phodang-durpin-monastery`, `44: pine-view-cactus-nursery` | **Match & Enrich (`UPDATE`)** all 4 existing rows by `id`/`source_id` | **49** (`53 - 4`) |
| **Alipurduar (`id=1`)** | `1: jaldapara-national-park`, `2: buxa-fort-tiger-reserve`, `3: jayanti-river-mahakal-cave`, `4: chilapata-forest` | Enrich `1, 2, 4`; **Decision 1 Reconcile ID `3`** (`jayanti-river-mahakal-cave` keeps route compatibility + updates Jayanti details & logs replacement of caterpillar image; `mahakal-cave` added as distinct trek destination) | **13–14** (`17` minus preserved `1, 2, 3, 4` depending on ID `3` mapping) |
| **Jalpaiguri (`id=9`)** | `33: gorumara-national-park`, `34: murti-river-chapramari-wildlife-sanctuary`, `35: samsing-suntalekhola`, `36: jalpesh-temple` | Enrich `33, 36`; **Reconcile ID `34`** (split/keep `murti-river` & add `chapramari-wildlife-sanctuary`) & **Decision 1 Reconcile ID `35`** (canonicalize Jalpaiguri `samsing` while pointing `suntalekhola` cleanly to Kalimpong `id=11` without deleting legacy slug) | **21** (`25 - 4` existing anchors) |

## 2. Sequenced Integration & Reconciliation Order
1. **Gate 0 — Backup & Dry Run:** Full `mysqldump`, pre-image JSON snapshot of `tourist_places` IDs `1..4, 33..36, 41..44`, plus dry-run diff verification (`validateBatch01Datasets.js` -> `0` errors).
2. **Step 1 — Alipurduar Reconcile & Upsert:** Apply safe update on IDs `1–4` (`Decision 1` preserves `id=3` slug, updates clean Jayanti info, leaves CIMS `entity_images` replacement gated cleanly behind CIMS approval flag) + insert verified new Alipurduar destinations/stays/distances.
3. **Step 2 — Jalpaiguri & Kalimpong Boundary Reconciliation First:** Execute `id=34` and `id=35` (`Samsing & Suntalekhola`) cross-district reconciliation cleanly BEFORE inserting `suntalekhola` under Kalimpong so zero slug or duplicate attraction collision happens.
4. **Step 3 — Kalimpong Enrich & Upsert:** Enrich `41–44` and insert remaining `49` Kalimpong destinations + accommodations + OSRM/trek routes.
5. **Step 4 — Verification & Non-Regression Gate:** Verify Purulia (`56` places, `19/37`, `27` CIMS) and Darjeeling (`78` places, `32/46`, `52` CIMS) counts remain untouched, run `225+` backend & frontend tests + Playwright desktop/mobile checks across Batch 01 district pages.
