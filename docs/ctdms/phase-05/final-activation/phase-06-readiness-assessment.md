# CTDMS Phase 6 Readiness Assessment (`Batch 01 Integration`)

**Target Scope Not Yet Started:** Kalimpong, Jalpaiguri, Alipurduar district integrations + legacy destination reconciliations (`IDs 3, 34, 35`)  
**Assessment Result:** **`NOT_READY_BLOCKED_BY_STAGE6_AND_STAGE9`**

---

## 1. Prerequisites Established

- Relational foundations (`Migrations 006–009`, 5 `RESTRICT` FKs, predicate-aligned CIMS indexes) are live and intact on `explore_india`.
- DTO slimming (`PlaceSummaryDTO`), optional pagination (`?page=&limit=`), centralized bounded cache + `ETag`, database `503` pool hardening, Helmet CSP (`enforce`), and responsive `5/4/3/2/2` destination grids are empirically verified on isolated data.
- Fresh verified logical backup (`backend/database/backups/explore_india_pre_activation_20261213.sql`) exists on disk with restricted ACLs.

---

## 2. Mandatory Blocking Items Before Starting Phase 6 Writes

1. **Resolve `BLK-02` (Outbox / Post-Commit Event Publication Failure Recovery):** `transactionalApplier.js` must guarantee that when `conn.commit()` succeeds and `emitInvalidationHandoff()` fails (disk full / permission / I/O fault), an explicit pending-invalidation record persists without misreporting `APPLY_ROLLED_BACK`.
2. **Resolve `GAP-S6-01` (`executeScopedRollback()` Invalidation):** If a Batch 01 import must be rolled back via `rollbackGenerator.js`, live API caches must receive an invalidation handoff automatically so deleted or pre-rollback records are never served for remaining TTL duration.
3. **Resolve `BLK-03` (DB Role Split for Runtime vs Admin/CIMS Worker):** Ensure runtime public server process does not run `ImageScheduler` / `ImageRecovery` under `explore_api_runtime` grants, and provide dedicated credentials for `explore_ctdms_importer`, `explore_ctdms_rollback`, and `explore_cims_admin`.
4. **Complete Approved Part B Gates (`Gate A` -> `Gate B` -> `Gate C`)** on `explore_india` with clean runtime verification before queuing Batch 01 district manifests.
