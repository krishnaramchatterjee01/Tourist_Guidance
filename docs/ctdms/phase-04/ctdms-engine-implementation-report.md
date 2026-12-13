# CTDMS Phase 4 — Modular Engine Implementation Report

- **Module Directory:** `backend/src/ctdms/`
- **Entry Export:** [index.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/index.js)
- **Zero-ORM / Zero-Extra-Infrastructure Policy:** Reuses native `mysql2/promise`, existing `AIQualityAssessor` ([aiQualityAssessor.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/aiQualityAssessor.js)), and `urlSecurity` ([urlSecurity.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/utils/urlSecurity.js)).

## Implemented Modules

| Module | Role | Link |
|---|---|---|
| `dbSafety.js` | Fail-closed target DB guard (`explore_india` hard-blocked), SQL inspection (`USE`, `INSERT IGNORE`, `REPLACE INTO`, DDL), dump sanitization, restricted isolated provisioning | [dbSafety.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/dbSafety.js) |
| `manifestLoader.js` | Loads `manifestVersion === '1.0.0'`, enforces Phase 4 policy locks, blocks traversal & symlink escapes, computes composite SHA-256 input hashes | [manifestLoader.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/manifestLoader.js) |
| `schemaValidator.js` | Validates identities, hierarchy, `isTopRated XOR isOffbeat`, `ratingValue === null`, bbox & `map_search_only` rules, road vs trek distances, visitor info & CIMS candidate provenance | [schemaValidator.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/schemaValidator.js) |
| `ctdmsRepository.js` | Parameterized district context reader (`fetchDistrictContext`), canonical JSON/decimal/date normalizers (`canonicalJson`, local `YYYY-MM-DD` `formatDbDate`), deterministic DB fingerprint | [ctdmsRepository.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/ctdmsRepository.js) |
| `reconciliationEngine.js` | Deterministic 3-tier identity matching (`existingDbPlaceId` -> `source_id` -> `district_id+slug`), conflict blocking, global slug/source collisions, non-merging fuzzy advisories | [reconciliationEngine.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/reconciliationEngine.js) |
| `dryRunPlanner.js` | Zero-write deterministic planner (`ADDED`/`UPDATED`/`UNCHANGED`/`REJECTED`/`BLOCKED`), field-level diffs, canonical `planHash`, human-readable report | [dryRunPlanner.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/dryRunPlanner.js) |
| `snapshotBackup.js` | Pre-apply backup checksum verification and exact JSON row snapshot capture prior to DB mutation | [snapshotBackup.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/snapshotBackup.js) |
| `rollbackGenerator.js` | Dependency-safe pre-commit rollback builder and transactional `executeScopedRollback` with staleness guard (`CTDMS_ROLLBACK_STALE_CONFLICT`) | [rollbackGenerator.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/rollbackGenerator.js) |
| `transactionalApplier.js` | Plan tamper & approval-hash verifier, MySQL advisory locking, baseline fingerprint drift guard, single-transaction parameterized apply, ambiguous-commit safety | [transactionalApplier.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/transactionalApplier.js) |
| `cimsCompatibility.js` | Enforces `state`/`district`/`tourist_place` CIMS boundary, duplicate lookup, SSRF/license validation, active-image preservation | [cimsCompatibility.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/cimsCompatibility.js) |
| `cacheInvalidationHandoff.js` | Emits cross-process JSON invalidation handoff artifacts and consumer notifications post-commit | [cacheInvalidationHandoff.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/cacheInvalidationHandoff.js) |
| `auditLogger.js` & `checkpointManager.js` | Secret-redacted `.jsonl` audit trail and atomic temp->rename checkpoint persistence (`flushInterval = 10`) | [auditLogger.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/auditLogger.js), [checkpointManager.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/checkpointManager.js) |
| `workers/*` | Offline rate-limited/throttled workers (`osrmWorker`, `nominatimWorker`, `wikimediaWorker`, shared `workerRunner`) | [workerRunner.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/workers/workerRunner.js) |
| `cli.js` | Safe offline CLI defaulting to `--dry-run`, refusing `--yes` or live targets | [cli.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/cli.js) |
