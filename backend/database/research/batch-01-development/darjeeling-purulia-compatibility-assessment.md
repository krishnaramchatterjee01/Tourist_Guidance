# Darjeeling / Purulia Reference Compatibility Assessment

Reusing the existing Darjeeling and Purulia CTDMS reference architecture for Kalimpong (`53 / 11 / 126`), Jalpaiguri (`25 / 9 / 61`), and Alipurduar (`17 / 6 / 40`):

1. **Manifest & Reconciliation Contract (`manifestLoader`, `schemaValidator`, `reconciliationEngine`):**
   - Exact schema alignment validated with `legacyCompatibilityMode: false`: `0` errors across all `95` destinations, `26` stays, `227` relationships, and `53` CIMS candidates (`28 / 14 / 11`, all inactive).
   - Preserves all `12` existing reference anchors (`IDs 1–4, 33–36, 41–44`) and strictly fences protected IDs `[3, 34, 35]` by default until explicit Step 4 identity reconciliation.
2. **Backend Dry-Run & Serializer Contract Gaps Discovered and Resolved:**
   - **Nearby Attraction Slugs (`dryRunPlanner.js`):** Darjeeling/Purulia used `spot.nearbyAttractions`, whereas Batch 01 uses `spot.nearbyAttractionSlugs`. Fixed `buildTargetPlaceFields` to accept `spot.nearbyAttractions || spot.nearbyAttractionSlugs || []`.
   - **Accommodation Operational Status Preservation (`dryRunPlanner.js` & `spotDetailViewModel.js`):** Added conditional pass-through of `operationalStatus`, `operationalNote`, `mapVerificationStatus`, and `directionsEnabled` inside `safety_evidence_json` ONLY when present (zero hash change on Darjeeling/Purulia), paired with frontend check on `acc.safetyEvidence?.operationalStatus` so `acc-apd-hollong-bungalow` (`under_reconstruction`, `unverified`) stays non-bookable post-import.
   - **Public Distance Notes Hygiene (`dryRunPlanner.js` + `distances.json`):** Prevented internal editorial notes from leaking into `tourist_place_accommodations.distance_notes` on `unknown` rows, and stripped stale `routeEndpoints` / `plausibility` fields from downgraded `unknown` routes.
   - **Plain-String `transportInfo` Compatibility (`dryRunPlanner.js` & `spotDetailViewModel.js`):** Normalized Batch 01 string `transportInfo` into `{ byCar: ... }` during dry-run planning so `JSON` round-trip via MySQL + `safeParseJson` preserves `How to Reach` UI tiles cleanly.
3. **API & Frontend Reuse:** Reuses existing `Place`, `District`, `Collection`, `Search`, `serializer`, `DistrictPlaces`, `DistrictDetail`, and `SpotDetail` contracts without redesign or framework replacement; preserves Codex modal edits (`AttractionModal.jsx`, `DestinationModal.jsx`) intact.
