# Batch 01 Import, Transaction Safety & Rollback Preparation Plan

**Status:** `PREPARED_OFFLINE_ONLY` (`0` DB writes executed)  
**Stage 4 Status Preserved:** `STAGE_04_VERIFICATION_DEFERRED`

## 1. Authoritative Final Manifests (Strict Precedence)
- Kalimpong (`id=11`): `backend/database/research/batch-01-development/kalimpong/kalimpong.development-manifest.json` (`49` new + `4` existing `IDs 41–44` = `53`; `11` stays; `126` links; `28` CIMS staged)
- Jalpaiguri (`id=9`): `backend/database/research/batch-01-development/jalpaiguri/jalpaiguri.development-manifest.json` (`21` new + `4` existing `IDs 33–36` = `25`; `9` stays; `61` links; `14` CIMS staged)
- Alipurduar (`id=1`): `backend/database/research/batch-01-development/alipurduar/alipurduar.development-manifest.json` (`13` new + `4` existing `IDs 1–4` = `17`; `6` stays; `40` links; `11` CIMS staged)

## 2. Offline Dry-Run & Duplicate/Collision Guard Verification
- All `3` manifests verified twice via `generateDryRunPlan` against synthetic pre-migration context:
  - Deterministic `planHash` verified identical across repeat runs (`deterministicHashMatch: true`).
  - Default execution strictly blocks protected legacy anchors `[3, 34, 35]` (`LEGACY_BATCH01_ANCHOR_PROTECTED`).
  - Duplicate prevention: manifest-level `sourceId` & `slug` uniqueness, global slug collision detection (`GLOBAL_SLUG_COLLISION`), cross-district ownership check (`CROSS_DISTRICT_OWNERSHIP_CONFLICT`), and explicit boundary exclusions (`boundary-rules.json`) enforced.

## 3. Execution Order, Backup, Failure Handling & Rollback Procedure (Future Authorized Window Only)
1. **Pre-Apply Backups & Read-Only Preflight:**
   - Capture logical full DB dump (`mysqldump --single-transaction`) + SHA-256 checksum.
   - Verify live/target schema includes `005`–`009` (and check whether `010_ctdms_cache_invalidation_outbox.sql` has been applied if atomic DB-outbox handoff is required).
   - Run read-only identity & collision scan to reconcile `[3, 34, 35]` and confirm whether `murti-river` / `samsing` / `jayanti-river-mahakal-cave` legacy slugs match live rows before generating target-bound dry-run plans (`--approval-hash` + `--confirm-approval`).
2. **District-by-District Atomic Transaction (`Alipurduar` -> `Jalpaiguri` -> `Kalimpong` or approved sequence):**
   - `transactionalApplier.js` executes `capturePreChangeSnapshot` + `buildRollbackArtifact` prior to commit, runs all upserts (`accommodations`, `tourist_places`, `tourist_place_accommodations`, `tourist_place_sources`) inside a single InnoDB transaction, and verifies baseline `planHash` & pre-image checksums. Any SQL/constraint failure rolls back the transaction cleanly with zero partial rows committed; uncertainty requires state inspection before retry (never blind retry).
   - `activateCimsMappings: false` stays disabled during dataset import (`53` CIMS rows remain staged-only).
3. **Rollback Plan (`rollbackGenerator.js`):**
   - Simulated rollback artifacts verified deterministic across all 3 districts (`rollbackSha256`: Kalimpong `f530513...`, Jalpaiguri `ed535ea...`, Alipurduar `c34c1e5...`). Reverse compensation deletes only `createdPlaceIds` / `createdAccIds`, restores exact `beforeRows` for updated anchors `[1..4, 33..36, 41..44]`, and restores `district.about_description`.
4. **Post-Import Verification (When Authorized):**
   - Re-run database fingerprint comparison, verify exact row counts (`95` / `26` / `227`), check zero `informational_only` leakage on listing/search/collections, verify Hollong non-bookable exclusion, and smoke-test legacy IDs `3`, `34`, and `35` URL routes.
