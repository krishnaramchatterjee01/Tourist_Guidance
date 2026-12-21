# Codex Critical Review Handoff — Batch 01 Development Preparation

**Verdict:** `BATCH_01_DEVELOPMENT_PREPARATION_COMPLETE` · `STAGE_04_VERIFICATION_DEFERRED`  
**Scope for Focused Review (No Full Step 3 Re-Review Needed):**

## 1. Task A — Final Safety Blocker Closure (2 Records in `alipurduar-destinations.json`)
- **`raymatang`** (`west-bengal-alipurduar-raymatang`) & **`lepchakha`** (`west-bengal-alipurduar-lepchakha`):
  - Replaced unsupported compulsory Santalabari trekking guide / local escort claims in `visitorInfo.requiredPermissions` and `safetyNotes` with qualified confirmation guidance: *"confirm current trekking-guide / local escort requirements directly with the Forest Department before travel"*, backed by [Rajabhatkhawa permit guidance](https://alipurduar.gov.in/tourist-place/rajabhatkhawa/) (`src-batch01-dev-alipurduar-buxa-permits`).
  - Preserved all permit precautions, June 16–Sep 15 monsoon warnings, `directionsEnabled: false`, `map_search_only`, `publicationStatus: 'publishable_with_advisory'`, and checked every other field so no contradictory compulsory language remains.

## 2. Task B & C — Critical Compatibility Fixes
- **`backend/src/ctdms/dryRunPlanner.js`:**
  1. Preserves optional `operationalStatus`, `operationalNote`, `mapVerificationStatus`, and `directionsEnabled` in `safety_evidence_json` (`buildTargetAccommodationFields`) without altering Darjeeling/Purulia payloads when undefined.
  2. Falls back to `spot.nearbyAttractionSlugs` (`nearby_attractions_json`).
  3. Normalizes string `spot.transportInfo` into `{ byCar: ... }` so DB `JSON` round-trip via `serializer.js` `safeParseJson` retains `How to Reach` items.
  4. Forces `distance_notes = null` on `unknown` stay links (`buildDesiredStayLinksForPlace`), plus stripped stale `routeEndpoints`, `plausibility`, and editorial `distanceNotes` on unknown links in `batch-01-development/*-distances.json`.
- **`frontend/src/utils/spotDetailViewModel.js`:**
  1. `extractTransportItems` supports string `transportInfo`.
  2. `isClosedOrUnverifiedAccommodation` checks DB-persisted `safetyEvidence.operationalStatus` / `operationalNote`.

## 3. Targeted Verification Commands for Codex
```powershell
# 1. Verify final development manifests strictly (zero errors/warnings)
node --input-type=module -e "import {loadManifest} from './backend/src/ctdms/manifestLoader.js'; import {validateLoadedDataset} from './backend/src/ctdms/schemaValidator.js'; for (const d of ['kalimpong','jalpaiguri','alipurduar']) { const l=loadManifest('backend/database/research/batch-01-development/'+d+'/'+d+'.development-manifest.json'); const v=validateLoadedDataset(l,{legacyCompatibilityMode:false}); if(!v.valid||v.warnings.length) throw Error(d); console.log(d,v.counts); }"

# 2. Verify targeted unit + modal + planner compatibility suites
node backend/database/research/batch-01-final-acceptance/modal-render.cjs
node --test backend/tests/integration/ctdmsPhase4Unit.test.js backend/tests/unit/batch01Step3a.test.js frontend/tests/spotDetailViewModel.test.mjs
```
