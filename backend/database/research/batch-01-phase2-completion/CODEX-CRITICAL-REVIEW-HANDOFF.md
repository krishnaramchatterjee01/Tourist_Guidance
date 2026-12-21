# Codex Critical Review Handoff — Batch 01 Phase 2 Offline Remediation

**Status:** `BATCH_01_PHASE2_OFFLINE_COMPLETE_AWAITING_AUTHORIZATION` (`STAGE_04_VERIFICATION_DEFERRED` preserved)  
**Branch / HEAD:** `mcp-and-ctdims-integration` / `be1abe7c3b0f22776cc06e264412090c168f3918`  
**Upstream Acceptance Baseline:** `backend/database/research/batch-01-development-acceptance/checkpoint.md` (`d2874b154711b5d1ef7029c86177ccf1259c6f557b6686216c7413a540736162`)  

## 1. Remediated CTDMS Code & New Tests
- [rollbackGenerator.js](../../../src/ctdms/rollbackGenerator.js) & [transactionalApplier.js](../../../src/ctdms/transactionalApplier.js) (**Task A**):
  - Track `stayLinksMutatedPlaceIds`, `sourcesMutatedPlaceIds`, and `updatedPlaceChildPostExpectations` (with `expectedLinkCount`, `expectedSourceCount`, `expectedLinkDigest`, `expectedSourceDigest`) independently of parent column diffs.
  - `executeScopedRollback` validates both parent and child-digest expectations (`!forceStale`), deletes/restores mutated child rows even when preimages were empty and scalar diffs were empty, preserves untouched sibling child PKs when explicit mutation sets are recorded, emits complete child-mutated `placeIds`/`placeSlugs` in invalidation scopes, and returns `restoredChildPlaces`.
- [dryRunPlanner.js](../../../src/ctdms/dryRunPlanner.js) (**Task B**):
  - Replaced hardcoded `rating_value: null` and blind child/coord/metadata overwrites with unified `resolvePreservedField` logic distinguishing missing incoming fields, explicit `null`, empty values (`""`, `[]`, `{}`), verified replacements, and explicit `authorizedClears`/`authorizedClearFields`.
  - Protects ratings (`4.5` + scale/source/review_count/last_checked), verified coordinates/directions, descriptions, non-placeholder `image_url`, JSON metadata, accommodation fields (`operator_name`, `latitude`, `longitude`, `published_facilities_json`, `safety_evidence_json` existing keys, `verification_status`, `last_verified_at`), and non-empty stay links/citations.
  - Emits structured `lossReport` and raises blocking conflicts on unauthorized `IMAGE_OVERWRITE_CONFLICT`, `AMBIGUOUS_COORDINATE_OVERWRITE_CONFLICT` (>25 km shift), and `DATA_PRESERVATION_CONFLICT` / `CHILD_LINK_DROP_CONFLICT` / `CHILD_SOURCE_DROP_CONFLICT` when strict blocking is enabled.
- [reconciliationEngine.js](../../../src/ctdms/reconciliationEngine.js) (**Task C**):
  - Removed `&& !bySlugDistrict` from `GLOBAL_SLUG_COLLISION` so foreign-district slug collisions ALWAYS block even when a matching local slug exists.
  - Added `LOCAL_DUPLICATE_SLUG_COLLISION`, `SOURCE_ID_MISMATCH_ON_MATCHED_PLACE` (blocks overwriting existing non-null `source_id`), `DUPLICATE_LEGACY_PLACE_ID_MAPPING`, `ACCOMMODATION_DUPLICATE_SOURCE_ID`, and case-insensitive manifest slug deduplication; resolved `parent_place_slug` through `retainedSlugs` in `dryRunPlanner.js`.
- [batch01Phase2Remediation.test.js](../../../tests/unit/batch01Phase2Remediation.test.js):
  - Pure offline InnoDB-like relational test suite covering all Task A (empty & non-empty child-only, combined, mixed ADDED/UPDATED, mid-tx abort, commit ambiguity, stale child conflict, idempotent `forceStale` repeat rollback, unrelated record preservation), Task B (`rating_value: 4.5`, coords, metadata, accommodations, authorized clears, conflicts), and Task C (`GLOBAL_SLUG_COLLISION` dual match, hijack block, retained `parent_place_slug`) scenarios.

## 2. Retired vs Corrected Offline Hashes (**Task D**)
See [corrected-offline-plan-register.json](corrected-offline-plan-register.json):
- All 6 `batch-01-development` hashes and all 6 `batch-01-development-acceptance` hashes are explicitly retired.
- Corrected offline synthetic hashes (`SYNTHETIC_OFFLINE_ONLY_NOT_TARGET_APPLIED`):
  - Kalimpong: `14151760411e41854751367ebeb973b7af18216031dd9f79109c46e3c780e237` (rollback sim `f25c4941ac16a66fef6851e4de86334d3ec217f969a26730c6f5ba7775f76116`)
  - Jalpaiguri: `0520aa87c86e0f598cfff99e8903cc166adc49d720c5f1bad07540672a56bc5d` (rollback sim `fb8ad7a1fd01e1906ae16f0f835a9445e3b1bb5f657c6d042f72baaded9ba316`)
  - Alipurduar: `f7517d37716f6776ee714410afe2eac2f1f23f98cdc833348aa1beddd3650fed` (rollback sim `6770be7f20d73e192ea61775392532283f39e367eb30e925f5fab8b66b79839b`)

## 3. Target Safety Posture (**Tasks E & F Gates**)
- Zero live DB queries, zero SQL executions, zero migrations, zero CIMS mutations, zero Git writes performed.
- `backend/src/ctdms/dbSafety.js` blocks live `explore_india` and disables historical Phase 4 connection/snapshot/provisioning helpers; Migration `010` vs outbox-disabled apply path and `STAGE_04_VERIFICATION_DEFERRED` must be explicitly addressed before any write-capable step.
- **Recommended Next Action:** Independent Codex review of this package, followed by explicit owner authorization strictly for **Task E** (read-only target reconciliation using pinned endpoint, expected UUID/`@@datadir`, TLS trust, and existing dedicated read-only account).
