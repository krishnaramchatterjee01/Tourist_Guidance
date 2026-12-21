# Codex Critical Review Handoff — Batch 01 Phase 2 (Post-Task E Reconciliation)

**Verdict:** `BATCH_01_PHASE2_AWAITING_INDEPENDENT_ACCEPTANCE`  
**Stage 4 Status Preserved:** `STAGE_04_VERIFICATION_DEFERRED`  
**Branch / Committed Base:** `mcp-and-ctdims-integration` / `3018e0410c9cda08c749e23020a97b3ab6b9dfbc`  

---

## 1. Option 1 TLS-Pinned Read-Only Implementation (Verify First)
- [databasePolicy.js](../../../src/config/databasePolicy.js): Added `readonly_audit: 'mcp_readonly'` strictly inside `profiles[LIVE]` + enabled `publicDatabaseTls(target)`, isolated away from `runtimeProfile` (`public_api` / `cims_worker` untouched).
- [ctdmsReadOnlyReconcile.js](../../../../scripts/ctdmsReadOnlyReconcile.js): Enforces CA + leaf `fingerprint256` pinning, `TLSv1.2+`, `!isSessionReused()`, exact UUID/datadir/version/grants check, `SET SESSION TRANSACTION READ ONLY`, fixed `READONLY_SQL_TEMPLATES` + SQL hazard guard, Windows CLI case/timeout hardening, zero secret persistence.
- [readonlyTlsPolicy.test.js](../../../../tests/unit/readonlyTlsPolicy.test.js): `37/37 PASS` with `databasePolicy.test.js`.

## 2. Actual Task E2–E3 Live Reconciliation & Task E4 Target Plan Evidence
See [target-reconciliation-report.json](target-reconciliation-report.json) and [target-specific-integration-plan.json](target-specific-integration-plan.json):
- **E2 Security Gate (`PASS` at `2026-12-21T16:27:44.971Z`):** MySQL `8.0.46`, `server_uuid = e76d96f5-e17c-11f1-9830-7deb24ee4072`, `port = 3306`, `datadir = C:\ProgramData\MySQL\MySQL Server 8.0\Data\`, `database = explore_india`, `account = mcp_readonly@127.0.0.1`, `sessionTxReadOnly = true`, `sslVersion = TLSv1.3`, `sslCipher = TLS_AES_256_GCM_SHA384`, grants strictly `USAGE ON *.*` + `SELECT ON explore_india.*`.
- **E3 Schema & Parity:** `16` tables, Migrations `001`–`009` applied (`outbox010Present = false`), Darjeeling `78` places, Purulia `56` places.
- **Reconciliation Totals:**
  - **Kalimpong (`id = 11`):** `4` matched (`41–44`), `49` net-new, `0` blocked, `0` existing acc, target preimage `6fd86a49986a59b07e6200359ef170b48068f2a25730d4b9eb349981e2770469`.
  - **Jalpaiguri (`id = 9`):** `4` matched (`33–36`), `21` net-new, **`2` blocked (`34`, `35`)**, `0` existing acc, target preimage `f18d378bc0bbae49fe1a437c51e7ca7c9b7de9fb672b234fb6f9030c820748a6`.
  - **Alipurduar (`id = 1`):** `4` matched (`1–4`), `13` net-new, **`1` blocked (`3`)**, `0` existing acc, target preimage `158c653d0a53005e9789f22f5bea8a2dc3a07aa98653cb73c8171dbd926cd3f3`, plus fuzzy advisory on `buxa-tiger-reserve` vs `ID 2` `Buxa Fort & Tiger Reserve` (`0.75`, `ADVISORY_ONLY_NO_AUTO_MERGE`).
- **Critical Live Data Findings for Codex Review:**
  1. **Real `source_id` Mismatches on Live `ID 34` & `ID 35`:** Live `ID 34` already owns `source_id = 'west-bengal-jalpaiguri-murti-river-chapramari-wildlife-sanctuary'` (vs manifest `'west-bengal-jalpaiguri-murti-river'`), and Live `ID 35` already owns `source_id = 'west-bengal-jalpaiguri-samsing-suntalekhola'` (vs manifest `'west-bengal-jalpaiguri-samsing'`). Both triggered `SOURCE_ID_MISMATCH_ON_MATCHED_PLACE` + `LEGACY_BATCH01_ANCHOR_PROTECTED`. Disposition needed (preserve DB `source_id` / explicitly authorize migration / align manifest) before any future write.
  2. **All 12 Live Matched Anchors (`1–4`, `33–36`, `41–44`) Currently Have `hasLinks: false`, `hasSources: false`, `hasActiveCims: true`, and `preservedRatingsOnMatched: []`:** This empirically confirms that Task A's empty-preimage child rollback fix directly governs live Batch 01 anchors, and all 12 active CIMS images must stay preserved.
  3. **Target-Bound E4 Plan Hash:** `bb58d73b8c75e42a9d795d51a7f52341ecf4d4fda0bb3c228ed866271d4ebe39` (with `53` CIMS candidates remaining inactive).

## 3. Open Integration Safety Gates (Before Any Task G Write)
See [integration-prerequisites-matrix.json](integration-prerequisites-matrix.json):
1. Review & disposition of Tasks A–D (`3018e04`) + Option 1 TLS mechanism + live `IDs 3, 34, 35` and `buxa-tiger-reserve` reconciliation conflicts.
2. `dbSafety.js` live `explore_india` block & unprovisioned CTDMS write/rollback accounts — approve explicit supported transactional write/rollback execution & backup mechanism.
3. Live `outbox010Present = false` (`001–009` applied) and `STAGE_04_VERIFICATION_DEFERRED` — explicit owner + Codex disposition on cache-disabled controlled cutover vs `010`/Stage 4 closure.
4. Separate owner authorization for **Task F4 Native Isolated Rehearsal** + **Task G2 Verified Restorable Backup**.
