# CTDMS Phase 4 — Declarative Manifest & Validation Report (Stages 4–5)

- **Modules:** [manifestLoader.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/manifestLoader.js), [schemaValidator.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/schemaValidator.js)
- **Supported Manifest Contract:** `manifestVersion: "1.0.0"` with mandatory keys `stateSlug`, `districtSlug`, `districtIdExpected`, `districtAbout`, `inputs` (`destinations`, `accommodations`, `distances`, `imageCandidates`, `sources`, `reconciliationRules`), `legacyReconciliation[]`, and `policyFlags` (`allowNewDistrictInsertion: false`, `allowSchemaMigration: false`, `activateCimsMappings: false`, `requireDryRunApproval: true`).

## Security & Integrity Safeguards Verified
1. **Path Traversal & Symlink Containment:** `resolveSafeApprovedPath` normalizes roots with `fs.realpathSync`, rejects null bytes, missing files, directories, and any file resolving outside `approvedRoots`.
2. **Phase 4 Policy Enforcement:** Rejects manifests attempting `allowSchemaMigration: true`, `allowNewDistrictInsertion: true`, `activateCimsMappings: true`, or `requireDryRunApproval: false`.
3. **Canonical Reference Manifests (Zero Source Mutation):**
   - [purulia.test-manifest.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/manifests/purulia.test-manifest.json) (`56` scoped destinations via [purulia-70-tracking-register.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/purulia/purulia-70-tracking-register.json), `21` accommodations, `27` CIMS mappings, `13` sources).
   - [darjeeling.test-manifest.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/manifests/darjeeling.test-manifest.json) (`78` destinations, `32` accommodations, `231` distances, `52` CIMS mappings, `18` sources).
4. **Canonical Schema Rules:** Enforces `isTopRated XOR isOffbeat`, `ratingValue === null`, district coordinate bounding boxes, `map_search_only` (`latitude/longitude === null`, `directionsEnabled === false`), `roadDistanceKm === null` on `trek_only_final_segment`, non-fabricated visitor fees, DB enum compliance without DDL, and accommodation FK resolution.
