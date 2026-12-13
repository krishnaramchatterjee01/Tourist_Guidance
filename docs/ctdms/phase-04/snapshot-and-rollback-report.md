# CTDMS Phase 4 — Snapshot & Rollback Report (Stage 8)

- **Modules:** [snapshotBackup.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/snapshotBackup.js), [rollbackGenerator.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/rollbackGenerator.js)

## Implemented & Verified Behavior
1. **Pre-Apply Logical Backup Check:** Verifies pre-execution dump existence, minimum byte threshold, and optional SHA-256 match (`verifyUsableBackupArtifact()`). Also verified full logical clone dump `explore_india_post_phase03_baseline_20261213.sql` (`5,989,933 B`, SHA-256 `681fa45ff9ce59f0b6b5b81bedb9bc343663198d54f4a3619afa4a837ff3d5bc`).
2. **Pre-Change JSON Row Snapshot (`capturePreChangeSnapshot`):** Persists atomic JSON snapshots of affected `districts`, `tourist_places`, `accommodations`, `tourist_place_accommodations`, `tourist_place_sources`, and `entity_images` rows with SHA-256 digest before transaction `COMMIT`.
3. **Scoped Reverse Rollback (`executeScopedRollback`):**
   - Rejects live `explore_india` unconditionally (`CTDMS_SAFETY_BLOCKED`).
   - Enforces staleness guard: detects post-apply external edits on modified rows and rejects cleanly (`CTDMS_ROLLBACK_STALE_CONFLICT`).
   - Executes reverse-dependency SQL inside a single transaction (`links/sources` restore -> updated `places` restore -> newly created `places` delete -> updated `accommodations` restore -> newly created `accommodations` delete -> district `about_description` restore).
   - Verified on synthetic Bankura fixture: `deletedPlaces: 1`, `deletedAccommodations: 1`, `restoredPlaces: 1`, restoring exact logical `districtDigest` and global table counts (`36` / `784` / `297` / `53` / `269` / `2656` / `3151` / `1847`).
