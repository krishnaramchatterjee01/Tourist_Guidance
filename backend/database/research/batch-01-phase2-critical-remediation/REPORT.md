# Batch 01 Phase 2 — Bounded Correction Report (Strict Architecture Freeze)

- **Verdict:** `BATCH_01_PHASE2_OFFLINE_REMEDIATION_AWAITING_DELTA_ACCEPTANCE`
- **Stage 4 Status Preserved:** `STAGE_04_VERIFICATION_DEFERRED`
- **Branch / Base HEAD:** `mcp-and-ctdims-integration` / `3018e0410c9cda08c749e23020a97b3ab6b9dfbc`
- **Execution Mode:** Strictly 100% offline bounded correction & test verification (zero DB connections/SQL, zero migrations/account changes, zero native runs/backups/VMs/CIMS mutations, zero Git writes).

---

## 1. Consolidated Corrections (`1–6`)

1. **Rollback (`B1–B5`):** Unified controlled and standalone validation via shared `validateRollbackPostimages()` (`FOR UPDATE`), removed duplicate `district` stale check from `backend/src/cache/controlled/mutations.js`, preserved caller outer TX/lock ownership when `staged === true`, deleted all operational stale overrides (`validateStaleOverrideApproval`, `forceStale`, `staleOverrideApproval`, `allowStaleOverrideInIsolatedTest`), enforced `rollbackSha256` verification on entry (`CTDMS_ROLLBACK_ARTIFACT_INVALID`), checked empty `[]` child digests unconditionally, prevented partial-delete misclassification as `ALREADY_RESTORED`, and added parent-directory fsync + read-back digest verification in `snapshotBackup.js`/`writeRollbackArtifact()`.
2. **Data Preservation (`C1–C4`):** Made explicit `directionsEnabled: false` and search-only policy (`map_search_only` / `unconfirmed_authorized_gate_search_only`) authoritative across every destination, removed all wildcard/`allowAll`/contradictory approval logic in favor of exact identity + `preimageDigest` bindings, extended `normalizeCollationKey()` to `accommodations`, and enforced `JSON_TYPE_MISMATCH_CONFLICT` against destructive nested metadata type changes.
3. **Read-Only Security (`A1–A6`):** Consolidated immutable `READONLY_AUDIT_SQL_TEMPLATES` & mandatory `SESSION_READ_ONLY_SQL` auto-init into `databasePolicy.js` (zero caller bypass options), rejected malformed/duplicate rows in `assertStrictlyReadOnlyGrants()`, required strict `CURRENT_ROLE() === 'NONE'` and complete `E2_SSL_STATUS`/`login`/`connection_id` in `verifyTaskE2SecurityGate()`, and fixed `leaseConnection()` so stale released pooled leases cannot destroy reassigned pooled sockets while exclusive unpooled leases still support `destroy()` after failed `end()`.
4. **Reconciliation & Synthetic Plans:** Updated `ctdmsReadOnlyReconcile.js` to capture global accommodation conflicts/collations and bind `baselineFingerprintSha256`, and regenerated all 3 offline synthetic plans under `regenerated-synthetic-plans/` while preserving historical `batch-01-development/` plans untouched.
5. **Coverage (`199/199` Offline Pass):** Added Codex counterexample tests across rollback/preservation/TLS suites plus all 4 missing `districtPlaces.test.js` API contracts cleanly offline in `batch01Step3a.test.js` (`113/113 + 86/86 = 199/199`, `0` skipped).
6. **Least Privilege:** Tightened [least-privilege-account-manifest.json](least-privilege-account-manifest.json) to exact table/column/statement-specific permissions while keeping `STAGE_04_VERIFICATION_DEFERRED`.

---

## 2. Architecture Complexity Accounting

| Metric | Before Bounded Correction | After Bounded Correction | Delta |
|---|---:|---:|---:|
| Production code lines (`10` files in scope) | `5,395` | `5,626` | `+231` |
| Test code lines (`3` modified/new files in scope) | `2,407` | `2,756` | `+349` |
| New dependencies (`npm`) | `0` | `0` | `0` |
| New DB tables / migrations / services | `0` | `0` | `0` |
| Net deletions inside consolidated runtime modules | — | `rollbackGenerator.js (-6)`, `mutations.js (-4)`, `ctdmsReadOnlyReconcile.js (-4)`, `transactionalApplier.js (-1)` | `-15` |

- **Removed duplicate logic:** Deleted duplicate `READONLY_SQL_TEMPLATES` definition from `ctdmsReadOnlyReconcile.js` (single registry in `databasePolicy.js`); removed duplicate `districtAboutUpdated` stale query from `mutations.js` (single `validateRollbackPostimages` in `rollbackGenerator.js`).
- **Removed unnecessary approval mechanisms:** Deleted `validateStaleOverrideApproval`, `forceStale`, `staleOverrideApproval`, `allowStaleOverrideInIsolatedTest`, `requirePreAuthVerification`, caller `allowedTemplates`/`sessionInitSql`, and all `*` / `allowAll` wildcard clear/removal modes.
- **Unavoidable increase explanation:** Net `+231` production lines arise strictly from strict non-wildcard preimage-binding validation, nested JSON type-mismatch checks, accommodation collation maps (`normalizeCollationKey` extended to `accommodations`), directory fsync + read-back digest verification, and inline freeze of `READONLY_AUDIT_SQL_TEMPLATES` inside `databasePolicy.js` (+174 test lines for Codex counterexamples + 95 lines replacing historical `districtPlaces.test.js` offline). Zero architectural expansion introduced.
