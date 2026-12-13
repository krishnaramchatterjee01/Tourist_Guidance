# CTDMS — Future Implementation Roadmap (Phases 3–7)

```mermaid
flowchart LR
    P3["Phase 3: DB Optimization"] --> P4["Phase 4: CTDMS Engine"]
    P3 --> P5["Phase 5: Perf, Cache & Security"]
    P4 --> P6["Phase 6: Batch 01 Pilot"]
    P5 --> P6
    P6 --> P7["Phase 7: End-to-End Validation"]
```

## Phase 3 — Database Optimization (`REC-01`, `REC-04`, `REC-08`, `REC-10`)
- **Scope:** Add predicate-aligned `entity_images` lookup indexes, `tourist_places` district listing sort index, drop duplicate `idx_states_slug`, standardize `RESTRICT` FK rules cleanly, and create separated DB role design docs/scripts.
- **Dependencies:** Owner approval of Phase 2 design + full `mysqldump` backup + isolated DB test validation (`MySQL DDL implicit commit` reverse scripts mandatory).
- **Affected Modules:** `backend/database/migrations/006_*.sql`, rollback SQLs.
- **Acceptance & Regression:** `EXPLAIN FORMAT=JSON` eliminates `23,690`-row CIMS join amplification and `using_filesort` on Darjeeling places; `225/225` backend tests pass on isolated DB before live apply.

## Phase 4 — Centralized Data Integration Engine (`REC-06`, `REC-09`)
- **Scope:** Implement modular `backend/src/ctdms/` engine (`manifestLoader`, `schemaValidator`, `reconciliationEngine`, `dryRunPlanner`, `snapshotBackup`, `rollbackGenerator`, `transactionalApplier`, async `workers/`).
- **Dependencies:** Phase 3 schema/index alignment.
- **Acceptance & Regression:** Dry-run & idempotent re-run tests pass on Purulia (`56`) and Darjeeling (`78`) clones with `Added: 0, Updated: 0` on repeat execution.

## Phase 5 — Performance, Reliability, Caching & Security (`REC-02`, `REC-03`, `REC-05`, `REC-07`)
- **Scope:** Listing DTO vs Detail DTO separation + optional backward-compatible pagination (`backend-api-design.md`), boot schema capability cache, lightweight `StateModel.getIdentityBySlug`, `Cache-Control`/`ETag` + in-process bounded TTL cache, `db.js` bounded `queueLimit` & timeouts, Helmet CSP rollout (`reportOnly: true` -> enforced after Chrome verification).
- **Dependencies:** Phase 3 indexes.
- **Acceptance & Regression:** Darjeeling `/places` payload reduced `>= 60%` (`< 180,000 B`), `0` CSP violations, `0` frontend UI/badge regressions (`districtPlaces.test.mjs`, `spotDetailViewModel.test.mjs`), existing grid (`5/4/3/2/2`) preserved.

## Phase 6 — Pilot District Integration (Batch 01: Kalimpong, Jalpaiguri, Alipurduar)
- **Scope:** Reconcile legacy seed IDs `3`, `34`, `35` (`Decision 1`) + dry-run + snapshot + transactional import of `95` staged destinations (`Kalimpong 53`, `Jalpaiguri 25`, `Alipurduar 17`), accommodations, and OSRM/trek routes via the CTDMS engine (`CIMS` activation still gated cleanly).
- **Dependencies:** Phase 3 + Phase 4 + Phase 5 + explicit Batch 01 owner integration authorization.
- **Acceptance & Regression:** Purulia (`56`) and Darjeeling (`78`) unchanged; Batch 01 APIs return `200 OK`, cache invalidation updates views immediately, rollback tested in isolated environment.

## Phase 7 — Final Comprehensive Testing & Validation (Plus Deferred Search Engine Boundary)
- **Scope:** Larger-dataset simulated load/concurrency benchmarks (`297 -> 1,000+` places), full cold/warm/cached percentiles, cross-browser desktop/mobile QA across all integrated West Bengal districts, and security/privilege audit.
- **Explicit Deferral:** Full-text / dedicated search engine redesign (`Section 13` / `FIND-API-03`) remains **deferred until the final stage** after CTDMS rollout.
