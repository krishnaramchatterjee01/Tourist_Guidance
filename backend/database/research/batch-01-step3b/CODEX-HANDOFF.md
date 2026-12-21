# Batch 01 Step 3B — Codex Independent-Review Handoff

**Current Step 3B Verdict:** `BATCH_01_STEP3B_COMPLETE`  
**Stage 4 Status Preserved:** `STAGE_04_VERIFICATION_DEFERRED`  
**Git / DB Status:** Zero database connections, zero SQL, zero runtime/test edits, zero Git writes.

## 1. Mandatory Blockers Resolved in Step 3B
1. **Park Entrance & Centroid Navigation Precision:**
   - Upgraded `bengal-safari-park` (`26.791831, 88.449694`), `gorumara-national-park` (`26.703090, 88.774079`), and `jaldapara-national-park` (`26.690507, 89.280478`) to OSM-verified entrance nodes (`verified_entrance`, OSRM snap `0.0–27.9 m`).
   - Downgraded `chilapata-forest`, `buxa-tiger-reserve`, `baikunthapur-forest`, and `neora-valley-national-park` from unverified Wikipedia/polygon interior centroids to `map_search_only` (`directionsEnabled: false`).
   - Retained `directionsEnabled: false` across Codex's remaining `7` holds (`morgan-house`, `dr-grahams-homes`, `chapramari-wildlife-sanctuary`, `jayanti-river-mahakal-cave`, `rajabhatkhawa`, `totopara`, `buxa-fort-tiger-reserve`).
2. **Routing Integrity (`227` pairs):**
   - Cleared `14` spurious `0 km` village-centroid copies (`16` zero distances -> `2` confirmed same-premises, `14` cleared to `unknown`), cleared driving routes linked to downgraded park centroids, verified mountain loops (`10.04 km`, `44.84 km`), and recalculated entrance/landmark OSRM distances (`94` road, `12` trek-only, `121` unknown).
3. **Safety & Accommodation Operational Integrity:**
   - Added grounded `safetyNotes` to all `29` advisory/informational destinations missing explicit `safetyNotes`.
   - Kept `acc-apd-hollong-bungalow` locked as `under_reconstruction` / `unverified` / `map_search_only` / `directionsEnabled: false`.
4. **Image Visual & Rights Verification (`51` inspected + `6` added, `4` demoted):**
   - Visual inspection caught & demoted `bhutan-ghat` (B&W tourist selfie portrait), `lepcha-museum`, `yelbong`, and `damsang-fort` to backlog (`42` total).
   - Verified and staged `6` new clean Wikimedia Commons candidates (`53` total, `53/53` CIMS compatible): `jayanti-river-mahakal-cave` (`ID 3`: `File:Serpent River.jpg`), `lava` (`File:Lava in May, 2025 in Kalimpong, West Bengal 13.jpg`), `buxa-fort-tiger-reserve`, `dr-grahams-homes`, `sillery-gaon`, and `samsing` (`ID 35`). Confirmed `File:Jayanti_river_Alipurduar.jpg` carries Wikimedia watermark category and kept it excluded.

## 2. Optional Research Gaps Remaining (Non-Blocking with Safe Fallbacks)
- `42` destinations remain in `remaining-unresolved-research-backlog.json` using neutral placeholders (`missingVerifiedImagesCount: 42`).
- `94` entrance-fee records and `93` opening-hour records remain `unconfirmed` (`unconfirmed` fallback, zero fabrication).
- `121` distance links remain `unknown` (`5` accommodations still `map_search_only`; `14` accommodations share locality references and await independent gate survey before enabling `same-premises` routing).

## 3. Proposed Corrections Requiring Codex Independent Review
- Inspect [location-and-entrance-verification-register.json](backend/database/research/batch-01-step3b/location-and-entrance-verification-register.json), [routing-and-distance-correction-register.json](backend/database/research/batch-01-step3b/routing-and-distance-correction-register.json), and [image-visual-verification-register.json](backend/database/research/batch-01-step3b/image-visual-verification-register.json).
- Verify exact Step 3B SHA-256 manifest [sha256-output-manifest.json](backend/database/research/batch-01-step3b/sha256-output-manifest.json).

## 4. Existing Step 3A & Prior Verification Status
- Step 3A application safety remediation (`BATCH_01_STEP3A_COMPLETE`) passed `29/29` targeted tests (`batch01Step3a.test.js`, `stage04Search.test.js`, `districtPlaces.test.mjs`, `spotDetailViewModel.test.mjs`), `10/10` (`batch01Technical.test.js`), and `npm --prefix frontend run build`.
- **Outstanding Step 3A Item Preserved:** `ctdmsPhase5Unit.test.js` test `#23` (`DB Pool defaults & MAX_EXECUTION_TIME`) fails solely because `.env` targets live `explore_india` while `NODE_ENV=test` enforces `DB_POLICY: live target forbidden during tests` (`24/25` other tests pass). Untouched in Step 3B per strict research boundary.

## 5. Targeted Verification Commands for Codex
```powershell
# Offline strict Step 3B schema, CIMS & synthetic reconciliation verification (zero DB)
node --input-type=module -e "import {loadManifest} from './backend/src/ctdms/manifestLoader.js'; import {validateLoadedDataset} from './backend/src/ctdms/schemaValidator.js'; for (const d of ['kalimpong','jalpaiguri','alipurduar']) { const l = loadManifest('backend/database/research/batch-01-step3b/'+d+'/'+d+'.step3b-manifest.json'); const v = validateLoadedDataset(l, {legacyCompatibilityMode:false}); if (!v.valid) throw new Error(d+': '+v.errors.join(';')); console.log(d, v.counts); }"

# Preserve existing Step 3 artifact integrity check
node --permission --allow-fs-read=backend backend/tests/unit/batch01Technical.test.js
```
