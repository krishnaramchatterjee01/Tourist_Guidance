# Codex Final Review Handoff — Batch 01 Step 3 Remediation

**Verdict:** `BATCH_01_STEP3_REMEDIATION_COMPLETE` (`STAGE_04_VERIFICATION_DEFERRED`)  
**Successor Directory:** `backend/database/research/batch-01-step3-remediation/`

## Resolved Blockers Summary
- **Blocker 1 (`RESOLVED_WITH_EVIDENCE`):** Removed ₹25 child fee on `bengal-safari-park`; aligned `entryFeeText` with `https://www.northbengalwildanimalspark.in/entrance-fee.php` (₹50 across Adult 12+, Child 5–12, Senior, Divyang; under 5 free; entry-inclusive Combo ₹250 & Grand ₹450 distinguished from ₹200/₹400 chart; Normal 9:30 AM–4:30 PM, Winter 9:30 AM–4:00 PM, Mondays closed).
- **Blocker 2 (`RESOLVED_WITH_EVIDENCE`):** Removed Main Admin Office 9 AM–3 PM schedule from `dr-grahams-homes` `openingHours` (`openingHoursStatus='unconfirmed'`, `openingHoursConfirmed=false`, `openingHours=null`) and moved Child Protection pre-approval & ₹100 badge deposit procedure to `requiredPermissions` & `safetyNotes` per `https://drgrahamshomes.net/visitors-guidelines-2/`.
- **Blocker 3 (`RESOLVED_WITH_EVIDENCE`):** Renamed `entryFeeNote` -> `entryFeeText` across all 95 successor records; hardened `schemaValidator.js` & `spotDetailViewModel.js` (`entryFeeText ?? entryFeeNote` + `openingHoursStatus !== 'unconfirmed'`).
- **Blocker 4 (`RESOLVED_WITH_SAFE_FALLBACK`):** Downgraded `bengal-safari-park`, `gorumara-national-park`, and `jaldapara-national-park` from unconfirmed `verified_entrance` to safe search-only booking hub fallbacks (`map_search_only`, `directionsEnabled=false`), clearing dependent driving links (`unknown`).
- **Blocker 5 (`RESOLVED_WITH_EVIDENCE`):** Set `within25KmDefault=false` across all non-driving / unknown links (`0` unknown rows remain `true` across all 227 links). Downgraded `deolo-hill::acc-kal-deolo-lodge` to `unknown`; annotated `morgan-house::acc-kal-morgan-house` strictly as `same-property-building`.
- **Blocker 6 (`RESOLVED_WITH_SAFE_FALLBACK`):** Fixed `acc-apd-hollong-bungalow` conflict (`map_search_only`, `latitude=null`, `longitude=null`, `under_reconstruction`, `unverified`), cited OSM `node/13959019401` on `acc-jal-sinclairs-chalsa`, and downgraded `acc-kal-deolo-lodge`, `acc-jal-tilabari`, `acc-apd-jaldapara-lodge` (OSM hit Holong Lodge), and `acc-apd-malangi-lodge` (OSM hit SubCentre) to `map_search_only` (`0` conflicts, `0` incomplete sources remain).
- **Blocker 7 (`RESOLVED_WITH_EVIDENCE`):** Fixed Jhalong note to Jaldhaka River valley; fixed Morgan House evidence link to WBTDCL; clarified WBFDC reservation/check-in cutoffs & forest division guidance on Mouchuki, Khuttimari, Baikunthapur, Raymatang, and Lepchakha.
- **Blocker 8 (`RESOLVED_WITH_EVIDENCE`):** Synced `backlogCount` in Jalpaiguri (`12 -> 11`) and Alipurduar (`7 -> 6`) alongside Kalimpong (`25`), matching `42` backlog & `53` CIMS-compatible inactive candidates.

## Verification Commands for Codex
```powershell
node backend/database/research/batch-01-final-acceptance/modal-render.cjs
node --permission --allow-fs-read=backend backend/tests/unit/batch01Technical.test.js
node --test backend/tests/unit/batch01Step3a.test.js backend/tests/unit/stage04Search.test.js frontend/tests/districtPlaces.test.mjs frontend/tests/spotDetailViewModel.test.mjs
```
