# Necessary Offline Development & Compatibility Changes

Strict minimal edits beyond `backend/database/research/batch-01-step3-remediation/` applied during Batch 01 Development Preparation:

1. **`backend/src/ctdms/dryRunPlanner.js`:**
   - `buildTargetAccommodationFields`: preserve optional `operationalStatus`, `operationalNote`, `mapVerificationStatus`, and `directionsEnabled` into `safety_evidence_json` without altering legacy Darjeeling/Purulia shapes.
   - `buildTargetPlaceFields`: accept `spot.nearbyAttractions || spot.nearbyAttractionSlugs || []`; normalize string `spot.transportInfo` into `{ byCar: spot.transportInfo.trim() }` so `safeParseJson` preserves transport details on SpotDetail.
   - `buildDesiredStayLinksForPlace`: force `distance_notes = null` on `unknown` relationships (never leaking audit strings into public UI); use standardized clean trek/road note labels.
2. **`frontend/src/utils/spotDetailViewModel.js`:**
   - `extractTransportItems`: accept legacy/raw string `spot.transportInfo` cleanly in addition to structured objects.
   - `isClosedOrUnverifiedAccommodation`: check both top-level `operationalStatus` / `operationalNote` and DB-serialized `safetyEvidence.operationalStatus` / `safetyEvidence.operationalNote`.
3. **`frontend/tests/spotDetailViewModel.test.mjs`:**
   - Added targeted assertions covering string `transportInfo` rendering and `safetyEvidence.operationalStatus === 'under_reconstruction'` round-trip filtering.

**Preserved Prior Changes:** All Step 3A fixes, Step 3 Remediation `schemaValidator.js` changes, and Codex edits in `AttractionModal.jsx` and `DestinationModal.jsx` remain intact.
