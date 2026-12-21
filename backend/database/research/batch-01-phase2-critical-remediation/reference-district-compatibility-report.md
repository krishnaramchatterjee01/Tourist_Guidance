# Reference District Compatibility Report — Darjeeling & Purulia (Section 5)

**Status:** `OFFLINE_CORRECTED` (`AWAITING_INDEPENDENT_DELTA_ACCEPTANCE`)

## 1. Root Causes Identified Against Commit `be1abe7`
Independent comparison against commit `be1abe7c3b0f22776cc06e264412090c168f3918` identified two unintended changes in `backend/src/ctdms/dryRunPlanner.js` introduced during prior preservation refactoring:
1. **`image_url: null -> PLACE_PLACEHOLDER` (`5` Darjeeling & `4` Purulia destinations):** `buildTargetPlaceFields` initialized `let targetImageUrl = existingPlace ? (existingImg ?? PLACE_PLACEHOLDER) : PLACE_PLACEHOLDER`, turning null DB `image_url` values into placeholder strings on re-runs without an incoming image.
2. **`category: null -> populated` under `preserveCoreIdentity: true` (`2` Purulia minimal seed IDs `78, 80`):** Passing `category` through `resolvePreservedField` allowed minimal-seed incoming `category` values to overwrite existing DB `null` values on `preserveCoreIdentity: true` rows, whereas `be1abe7` locked core identity `name` and `category` to `existingPlace` whenever `preserveCoreIdentity && existingPlace`.

## 2. Remediations Applied in `backend/src/ctdms/dryRunPlanner.js`
1. Initialized `let targetImageUrl = existingPlace ? existingImg : PLACE_PLACEHOLDER`, preserving DB `null` `image_url` untouched when no verified incoming URL exists (`CIMS` mappings remain managed separately in `entity_images`).
2. Restored exact `be1abe7` `preserveCoreIdentity` guard for `name` and `category`:
   - `name: preserveCoreIdentity && existingPlace && !authorizedClears.has('name') ? existingPlace.name : resolvePlace(...)`
   - `category: preserveCoreIdentity && existingPlace && !authorizedClears.has('category') ? existingPlace.category : resolvePlace(...)`

## 3. Verification
- Verified directly in `batch01Phase2Remediation.test.js` (`C1 & Section 5`) using ID `78` (`existingDbPlaceId: 78`, `preserveCoreIdentity: true`, `image_url: null`, `category: null`), confirming `pOp.fields.image_url === null` and `pOp.fields.category === null`.
- All Darjeeling/Purulia manifest loading and planner tests in `ctdmsPhase4Unit.test.js` (`12/12`), `batch01Technical.test.js` (`10/10`), and `planner.test.cjs` (`3/3`) pass.
