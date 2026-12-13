# Phase 6 Readiness Assessment

**Current Verdict:** **CONDITIONALLY READY — PENDING OWNER APPROVAL & LIVE ACTIVATION OF PHASE 5 REMEDIATION**  
**Phase 6 Status:** NOT STARTED (Zero Batch 01 rows imported; Kalimpong, Jalpaiguri, and Alipurduar remain untouched on live `explore_india`).

## 1. Previously Blocked Phase 5 Criteria — Now Remediated & Verified in Isolated Environment

| Criterion | Previous State | Current Remediated & Isolated Verification State |
|---|---|---|
| `BLK-02` Transactional Outbox | Post-commit handoff error falsely marked apply as rolled back | **PASS (Isolated):** Atomic `cache_invalidation_outbox` insert inside InnoDB commit; separated post-commit retry/backoff/`APPLIED_PENDING_INVALIDATION`; 10/10 fault-injection scenarios verified |
| `GAP-S6-01` Scoped Rollback Invalidation | Rollback did not flush separated API caches via outbox & over-evicted sibling districts | **PASS (Isolated):** `ctdms_rollback` persisted atomically inside rollback tx; `consumePendingOutbox` invalidates target district across processes while keeping sibling `Darjeeling` warm (`HIT`) |
| `BLK-03` Least-Privilege Runtime Separation | Public API & CIMS/CTDMS shared DB pool/surface; privilege template gaps | **PASS (Isolated):** `public_api` vs `cims_worker` pool & route separation (`503`/`404`/`403`/`200`), real restricted MySQL role test `4/4` PASS with fixed outbox & junction grants |
| `BLK-01` Safe Startup Defaults | Permissive runtime defaults without strict startup config guard | **PASS:** Default `APP_ROLE='public_api'`, `ENABLE_READ_CACHE=false`, `CSP_MODE='report-only'`, `DISABLE_CIMS_SCHEDULER=true`, `DISABLE_CIMS_BACKGROUND_RECOVERY=true`, fail-fast URL/boolean/credential validation |

## 2. Prerequisites Before Phase 6 / Batch 01 District Sync Begins

1. Owner approval of [updated-live-activation-approval-plan.md](file:///c:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/blocker-remediation/updated-live-activation-approval-plan.md).
2. Execution of live Migration `010_ctdms_cache_invalidation_outbox.sql` on `explore_india`.
3. Provisioning of live least-privilege accounts (`explore_api_runtime`, `explore_cims_admin`, `explore_ctdms_importer`, `explore_ctdms_rollback`, `explore_migrator`) and live startup of separated `public_api` + `cims_worker`.
4. Explicit separate owner authorization for any Purulia 23-row directions cleanup and Batch 01 (Kalimpong / Jalpaiguri / Alipurduar) import runs using `explore_ctdms_importer`.
