# CTDMS Phase 2 — Centralized Data Integration Engine Design

## 1. Objective (`REC-06`)
Replace bespoke per-district importer scripts (`importPuruliaPilot.js`, `importDarjeelingDistrict.js`) with a single reusable, manifest-driven CTDMS integration engine (`backend/src/ctdms/`) capable of scaling safely across all **784** districts.

## 2. 14-Stage Pipeline Workflow & State Machine

```mermaid
flowchart LR
    S1["1. Manifest Discovery"] --> S2["2. Schema & Source Val"]
    S2 --> S3["3. Geo & Admin Val"]
    S3 --> S4["4. Alias & Dup Check"]
    S4 --> S5["5. Cross-District Check"]
    S5 --> S6["6. Dependency Resolution"]
    S6 --> S7["7. Dry-Run Diff Report"]
    S7 --> S8{"8. Owner Approval Gate"}
    S8 -->|"Approved + --apply"| S9["9. Pre-Change Snapshot"]
    S9 --> S10["10. Transactional Apply"]
    S10 --> S11["11. Post-Apply Checks"]
    S11 --> S12["12. Rollback Ready Artifact"]
    S11 --> S13["13. Cache Invalidation"]
    S13 --> S14["14. Checkpoint & Audit Log"]
```

## 3. Module Responsibilities (`backend/src/ctdms/` — Future Implementation Spec)
- **`manifestLoader.js`:** Loads `<district>/manifest.json`, resolves relative dataset paths, asserts `policyFlags` safety locks.
- **`schemaValidator.js`:** Unifies logic from `validatePuruliaDataset.js`, `validateDarjeelingDataset.js`, and `validateBatch01Datasets.js` into a shared ruleset (required fields, editorial XOR flags, `ratingValue === null`, `map_search_only` invariants, distance semantics, HTTPS/SSRF `urlSecurity.js`, license whitelist).
- **`reconciliationEngine.js`:** Checks candidate `sourceId`, `slug`, aliases (`alternativeNames`), and spatial proximity across ALL existing DB districts + sibling staged manifests to detect duplicates or cross-border collisions before any SQL runs.
- **`dryRunPlanner.js`:** Compares staged records against live MySQL rows by `existingDbPlaceId` -> `source_id` -> `(district_id, slug)`, computing exact `INSERT` / `UPDATE` / `RECONCILE` / `UNCHANGED` field diffs for owner review. Requires explicit `--apply --confirm-approval` flag to mutate DB.
- **`snapshotBackup.js` & `rollbackGenerator.js`:** Exports exact pre-change JSON row snapshots (`tourist_places`, `accommodations`, `tourist_place_accommodations`, `tourist_place_sources`, `entity_images`, `images`) and generates an inverse SQL/Node rollback file prior to starting the transaction.
- **`transactionalApplier.js`:** Executes all changes inside a single MySQL `START TRANSACTION` / `COMMIT` boundary (`READ COMMITTED` / `REPEATABLE READ`), normalizing deterministic field serialization so repeat runs of an unchanged manifest produce **`Added: 0, Updated: 0, Unchanged: N`** (`idempotent: true`), writes persistent execution checkpoints (`checkpoint.json`), and triggers `cache.invalidateDistrict(stateSlug, districtSlug)`.

## 4. Source-of-Truth Consolidation Strategy
- **Canonical Runtime Store:** MySQL `explore_india` is the sole runtime API data source.
- **Versioned Inputs:** Research artifacts under `backend/database/research/` serve strictly as declarative CTDMS manifests and audit provenance.
- **Legacy Consolidation (`REC-10`):** Existing `140+` one-off scripts and `38` static JSON files in `backend/src/services/images/` remain untouched in Phase 2 and will be audited against test imports before controlled archival in a future cleanup milestone.
