# CTDMS Phase 5 — Controlled Live Activation Approval Plan (`Part B Gates A, B & C`)

**Target Environment:** `explore_india` (`MySQL 8.0.46`), Express Backend (`5000`), Built `frontend/dist`  
**Pre-Activation Snapshot Verified:** `backend/database/backups/explore_india_pre_activation_20261213.sql` (`6,005,117` bytes, SHA-256 `336cbfcca3afd174236e8d3987dc282e7797520a5d088a769ad88be2dfb75a8f`, ACL-restricted)  
**Part A Status:** Stopped at Stage 13 Approval Gate (`PHASE_05_FINAL_VERIFICATION_BLOCKED` for unconditional Phase 6 / single-process runtime cutover; see blockers below).

---

## 1. Mandatory Blockers & Remediation Sequence Prior to Unconditional Cutover

| ID | Blocker / Hazard | Required Action Before Proceeding |
|---|---|---|
| **`BLK-01` (Operational Env Guard)** | `backend/.env` lacks `ENABLE_READ_CACHE`, `CSP_MODE`, `DISABLE_CIMS_SCHEDULER`, `DISABLE_CIMS_BACKGROUND_RECOVERY`; starting `server.js` immediately activates cache `true` and CSP `enforce`, plus `ImageScheduler` `verifyBatch(5)` 10s post-start. | Inject explicit initial startup env keys in `.env` before Gate A: `ENABLE_READ_CACHE=false`, `CSP_MODE=report-only`, `DISABLE_CIMS_SCHEDULER=true`, `DISABLE_CIMS_BACKGROUND_RECOVERY=true` (until CIMS worker is split or approved). |
| **`BLK-02` + `GAP-S6-01` (CTDMS Cross-Process Outbox & Rollback Handoff)** | `transactionalApplier.js:422` emits handoff inside outer tx try/catch post-`COMMIT` (throws leave DB committed while falsely logging `APPLY_ROLLED_BACK` with zero outbox retry); `rollbackGenerator.js` omits handoff emission; `invalidationConsumer.js` never archives/prunes disk `ctdms-inv-*.json` files. | Required fix **before any Phase 6 CLI batch writes against cached API processes**. Non-blocking only while offline CTDMS CLI sync remains stopped (`Stage 14` read-only serving does not invoke `applyApprovedPlan`). |
| **`BLK-03` (Least-Privilege Shared Pool Compatibility)** | Under `explore_api_runtime` grants (`SELECT` + `image_jobs SELECT/INSERT`), `ImageVerifier` hits `ER_TABLEACCESS_DENIED_ERROR` and `ImageRecoveryService` fails `SELECT ... FOR UPDATE` on `entity_images`. | Either split CIMS worker + `/admin/images` actions onto a dedicated process with `explore_cims_admin` while public API runs `explore_api_runtime` + `DISABLE_CIMS_* = true`, OR explicitly defer `DB_USER` cutover during Gate B. |

---

## 2. Explicit Three-Gate Approval Specification (`Part B — Not Executed`)

### Gate A — Conservative Application Rollout (`Stage 14`)
1. Pre-configure `backend/.env`:
   - `ENABLE_READ_CACHE=false`
   - `CSP_MODE=report-only`
   - `DISABLE_CIMS_SCHEDULER=true`
   - `DISABLE_CIMS_BACKGROUND_RECOVERY=true`
   - Verify `FRONTEND_URL` matches public/serving origin (`app.js:21-38`).
2. Start single backend + `frontend/dist` on target port (`5000`), verify `/api/health`, `/api/ready`, `Content-Security-Policy-Report-Only`, DTO payload sizes (`Darjeeling 143,522 B`), and `X-Cache: BYPASS`.
3. Only after monitoring clean logs/headers, promote `ENABLE_READ_CACHE=true`, verify `X-Cache: MISS` -> `HIT` + `ETag` `304`, and finally promote `CSP_MODE=enforce` across Desktop/Mobile/Admin routes.

### Gate B — Least-Privilege Database Account Provisioning (`Stage 15`)
- Requires owner resolution of `BLK-03` topology choice + out-of-repo credential generation replacing `<SET_STRONG_*_PASSWORD>` in `backend/database/security/phase05_privilege_separation.template.sql`.
- Public API runtime (`explore_api_runtime`) MUST have `DISABLE_CIMS_SCHEDULER=true` and `DISABLE_CIMS_BACKGROUND_RECOVERY=true`; `/admin/images` POST verification actions & CIMS worker MUST use `explore_cims_admin`.

### Gate C — Purulia Legacy `directions_enabled` Cleanup (`Stage 16`)
- Execute scoped transactional SQL from `docs/ctdms/phase-05/final-activation/purulia-directions-approval-plan.md` against `explore_india.tourist_places` updating the exact `23` `map_search_only` rows (`IDs 177, 180, 181, 187, 189, 191..194, 196..202, 207, 209, 213, 214, 221, 222, 224`), assert `ROW_COUNT() = 23`, confirm `0` remaining mismatches, and invalidate Purulia cache.
- Leave sentinel IDs `3`, `34`, `35`, `78`, `79` untouched (`100%` unchanged slugs/identities).
