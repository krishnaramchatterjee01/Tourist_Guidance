# Stage 4 Controlled Verification Deferral & Forward Progress Report

**Formal Status:** **`STAGE_04_VERIFICATION_DEFERRED`**  
**Policy Basis:** Requirement-Based Testing + Controlled Verification Deferral  
**Repository:** `C:\Desktop\coding\Tourist_guide 2.0` (`mcp-and-ctdims-integration` @ `f56b9c662f63b3776d7928ddff83f1464363064f`)  
**Git Mutations During Deferral:** `0` commits, `0` pushes, `0` staged entries  
**Live Database (`explore_india`):** Strictly read-only (`0` writes, `0` migrations beyond `009`, `live_has_outbox = 0`)

> [!IMPORTANT]
> This document records a **controlled verification deferral** due to the owner's upcoming university examinations. It is **not** a waiver, bypass, completion claim, or release sign-off. Stage 4 remains incomplete until the deferred `R02-B`, open `R02-C`/`R03`, and Migration `011` acceptance requirements are satisfied or resolved by explicit owner governance.

---

## 1. Current Stage 4 Checkpoint & `R02-B` ACL Failure Record

- **Last Verified Pre-Deferral Milestone:** `R01` reconciliation completed; `R02-A` isolated VMware Workstation Pro 26H2 Windows 11 Enterprise Evaluation guest (`CTDMS-Stage04-D`) provisioned and air-gapped; `R02-B` `P01` clock/IST verification + `P02` online Microsoft Evaluation activation (`Active`) + host NAT/firewall cleanup + `P04` preflight (`P04_PREFLIGHT_READY=TRUE`, `NET_ADAPTER_COUNT=0`, `MEDIA_MANIFEST_VERIFIED=299`, `mysqld.exe` SHA-256 `1C40B282...`, Node `v24.20.0`) passed.
- **Exact `R02-B` Stop Point:** `P05` threw `ACL_REJECTED` at `run-p05-provision-and-restore.ps1:19` (`Assert-RestrictedAcl`) immediately after `Set-OwnerOnlyAcl $root` (line 55).
- **Verified Root Cause:**
  1. In an elevated Windows Administrator terminal, `New-Item -ItemType Directory -Force` sets the initial NTFS owner to `BUILTIN\Administrators` (`S-1-5-32-544`) instead of `[Security.Principal.WindowsIdentity]::GetCurrent().Name` (`$owner`). `Set-OwnerOnlyAcl` instantiated a blank `DirectorySecurity` without `SetOwner(...)`, so `Set-Acl` left `Owner = BUILTIN\Administrators` and failed `$acl.Owner -ne $owner`.
  2. `Assert-RestrictedAcl` checked display names rather than canonical SIDs (`$ownerSid`, `S-1-5-18`), and did not assert `AreAccessRulesProtected` and `!$_.IsInherited`.
- **Operation Budget Reconciliation (`P05`):** Confirmed **zero** subdirectories (`data`, `config`, `credentials`, `tls`, `logs`, `evidence`, `work`), TLS keys, `my.ini`, `--initialize`, `mysqld` processes, or restores were executed. Preserved `P05` budgets remain `0/1` initialization, `0/1` startup, `0/1` restore.
- **Prepared Correction (Verified Offline & Staged, Guest Execution Deferred):** Created non-conflicting [Stage04-D-Auto-P05Fix.iso](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-r02-b/Stage04-D-Auto-P05Fix.iso) (`25,729,024` B, SHA-256 `DDB2842EFCF8640D50DC0AE1FA83443961101FE1CD81269D89D30435B7F50055`) containing `resume-p05.cmd` and `-ResumeAfterP05AclStop` in `Stage04-AutoRunner.ps1` (AST validated + exact patch match confirmed against untouched `Stage04-D-Recovery.iso`), persisted in [p05-acl-fix-prepared.json](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-r02-b/p05-acl-fix-prepared.json).

---

## 2. Completed vs. Pending Stage 4 Verification Matrix

| Workstream / Requirement | Status | Verified Scope / Remaining Acceptance Requirement |
|---|---|---|
| **Prior Pre-Activation Stages 1–3 (`b471fe7`)** | **COMPLETED & COMMITTED** | CIMS outbox atomicity (`14/14`), separated Admin routing (`301/301` BE), HTTP cache kill switch (`313/313` BE, `36/36` FE, isolated credential rotation `3/3`). |
| **Application-Layer `010` Hardening (`S4-FIX-01..08`, `11..13`)** | **COMPLETED (Uncommitted)** | Bounded gap tracking, savepoint TX ownership, replay trust boundary, drain/shutdown, 7d sweep bounds, checkpoint durability, config validation, binary metadata scan. |
| **Controlled `011` Offline Suite (`B05–B17`)** | **COMPLETED (Offline)** | `296/296` backend unit + `12/12` `ctdmsPhase4Unit` + `25/25` `ctdmsPhase5Unit` = `333/333` offline BE; `36/36` FE unit; isolated Vite build (`68` modules) PASS; Search UI headless Chromium `s4-search-ui3` PASS. |
| **Environment C Native Matrix (`B13–B17`, 36 IX Scenarios)** | **PARTIALLY COMPLETED (`12/12` terminal fixtures used)** | `27` prior native PASS + `IX-09-08` compensated (`s4-t02-reg-race` + `lifecycle.mjs`) + `3` incident cases (`IX-09-12/14`, `IX-10-15` with execution deviations) + `IX-10-14` (`s4-t08`) PASS. C cleanly tore down to B09 cold baseline. |
| **Environment D Provisioning (`R02-A`) & Pre-Restore (`R02-B` `P01–P04`)** | **COMPLETED** | Encrypted, TPM/SecureBoot, `0`-NIC Win11 EnterpriseEval VM; IST clock + Microsoft Evaluation `Active`; host NAT/firewall rules `0` remaining; `P04_PREFLIGHT_READY=TRUE`. |
| **Environment D Independent Restore (`R02-B` `P05–P07`: `IX-10-19` & Restored `IX-10-16`)** | **DEFERRED (`BLOCKED` at `P05` ACL fix)** | Execute `resume-p05.cmd` from `Stage04-D-Auto-P05Fix.iso` to restore `explore_india_b1012_test` once (`127.0.0.1:13317`), verify 23 tables/49-entry journal continuity (`IX-10-19`), throwaway orphan purge escalation (`IX-10-16`), and P07 teardown. |
| **Supplemental Environment C Native Gaps (`R02-C`)** | **DEFERRED (Awaiting Disposition)** | Only if reviewer declines offline compensation: (`1`) native `IX-09-11` mismatched ACK digest row rejection; (`2`) `IX-09-13` remaining Purge INSERT & ACK DELETE fault injections + row-level before/after digest diff; (`3`) `IX-09-15` controller-boundary invalid roster signature denial; (`4`) durable incident/approval provenance for `IX-09-12/14`, `IX-10-15`. Requires new C start & fixture budget. |
| **Governance, Deviations & `011` Closure (`R03`, `S4-FIX-09`, `S4-FIX-10`)** | **DEFERRED** | Dispose of `R01` execution-control deviations (13 in-place resets, volatile `makeIndependent`, historical `FLUSH PRIVILEGES`), authorize DPAPI cleanup of 16 `.dpapi` files, resolve Migration `011` vs explicit time-based retention acceptance, and perform final independent `R03` review. |

---

## 3. Unresolved Blocker Register

| ID | Blocker | Severity | Current State | Resolution Path |
|---|---|---|---|---|
| **`BLK-S4-01`** | `P05` `ACL_REJECTED` at `run-p05-provision-and-restore.ps1:19` | **High** | Fix built & AST-verified in `Stage04-D-Auto-P05Fix.iso`; VM D powered off cleanly (`0/1` DB ops spent) | Attach `Stage04-D-Auto-P05Fix.iso` to `sata0:2` and run `E:\resume-p05.cmd` when resuming. |
| **`BLK-S4-02`** | `IX-10-19` & restored-guest `IX-10-16` unexecuted (`R02-B` `P05–P07`) | **High** | Gated behind `BLK-S4-01` & exam deferral | Completes automatically inside `resume-p05.cmd` once resumed. |
| **`BLK-S4-03`** | `S4-FIX-09` & `S4-FIX-10` architectural closure (Migration `011` unapplied/unaccepted) | **High** | `011` foundation coded & tested offline (`333/333`), live still on `009`, runtime cutover not authorized | Either finish Stage 4 acceptance & plan live cutover, or explicitly accept `ENABLE_READ_CACHE=false` / bounded TTL interim posture. |
| **`BLK-S4-04`** | `R01` historical script deviations + `R02-C` supplemental native assertions | **Medium** | `12/12` C terminal fixtures exhausted (`0` remaining C starts); deviations documented in `b13-b17/VERIFICATION.md` | Reviewer disposition in `R03`; authorize targeted supplemental C run only if offline proof + B17 evidence is insufficient. |
| **`BLK-S4-05`** | Uncleaned 16 `.dpapi` credential blobs under protected C `B17-native` dir | **Low** | Access restricted to owner & SYSTEM (`16` regular `262 B` files; accounts already removed) | Dispose strictly after `R03` evidence preservation clearance per [VERIFICATION.md](file:///c:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/pre-activation-verification/stage-04/b13-b17/VERIFICATION.md). |

---

## 4. Environment & Recovery Artifact Preservation Status

| Environment / Artifact | Exact Status | Safety / Integrity Check |
|---|---|---|
| **Environment A (`explore_india`)** | Unmodified live production DB | Strictly read-only (`36/784/297`, `9` migrations, `0` outbox, `0` live writes). |
| **Environment B (`explore_india_phase5_test`)** | Preserved clean | Untouched throughout `R01`/`R02`. |
| **Environment C (`ctdms-stage04-recovery-mysql`)** | Cold & cleanly stopped | `0` processes, `0` listeners (`13307/14311/14312/14313`), `explore_india_b1012_test` & `s412_*` dropped, B09 cold snapshot intact. |
| **Environment D (`D:\ExploreIndia\CTDMS-Stage04-D`)** | Cleanly powered off (`cleanShutdown = "TRUE"`) | `0` `vmware-vmx` processes, `0` `.lck` locks, `ethernet0.present = "FALSE"`, Windows **Active**, `VC++`/`Node`/`MySQL 8.0.46` installed, `VMX` SHA-256 `DFA44C7316A9F3F6F5BE9842414613233E96FA5B14EAE808047FB5AEE469FF3A`. **Zero manual VM actions needed during deferral.** |
| **`Stage04-D-Recovery.iso`** | Preserved untouched (`299` files) | `169,132,032` B, SHA-256 `113F132838A2D2A3B7E4165E0CCEB6FD1B348F712AE5B64E17FB3A6920798240`. |
| **`Stage04-D-Auto.iso` & `Stage04-D-Auto-P05Fix.iso`** | Preserved offline | Original: `26,036,224` B (`71C0A1AB...`); Prepared Fix ISO: `25,729,024` B (`DDB2842E...`). |
| **AppData Checkpoints (`ctdms-stage04-r02-b`)** | Intact (`17` files incl. `stage04-deferral-checkpoint.json`) | All `P00–P05` audit checkpoints & `B17-native` evidence retained unmodified. |

---

## 5. Exact Git Staging Register (`0` Staged, `0` Commits)

- **Branch:** `mcp-and-ctdims-integration`
- **HEAD:** `f56b9c662f63b3776d7928ddff83f1464363064f` (`feat(ctdms): checkpoint B10-B12 producer evidence, receipt broker and offline verification`)
- **Tracked Modified (`14` incl. `stage-04-progress.json`):**
  - `backend/src/cache/consumerAuthority.js`
  - `backend/src/cache/controlled/broker.js`
  - `backend/src/cache/controlled/evidence.js`
  - `backend/src/cache/controlled/producer.js`
  - `backend/src/cache/controlled/reconcile.js`
  - `backend/src/cache/controlled/session.js`
  - `backend/src/cache/invalidationOutbox.js`
  - `backend/src/models/Search.js`
  - `backend/tests/support/stage04Transport.mjs`
  - `backend/tests/unit/stage04Broker.test.js`
  - `backend/tests/unit/stage04Double.js`
  - `backend/tests/unit/stage04Outcome.test.js`
  - `backend/tests/unit/stage04Producer.test.js`
  - `docs/ctdms/phase-05/pre-activation-verification/stage-04/stage-04-progress.json`
- **Untracked New (`13` code/test/existing-doc paths + `2` deferral docs):**
  - `backend/src/cache/controlled/{activation,delivery,retention,safety,stream}.js`
  - `backend/tests/unit/{stage04Activation,stage04Delivery,stage04Retention,stage04Safety,stage04Search}.test.js`, `backend/tests/unit/streamFixture.js`
  - `docs/ctdms/phase-05/pre-activation-verification/stage-04/b13-b17/{CONTRACT,NATIVE-PLAN,VERIFICATION,STAGE-04-DEFERRAL-REPORT,STAGE-04-RESUMPTION-PACKAGE}.md`

---

## 6. Stage 5 & Downstream Dependency Assessment

*(Scope covers Pre-Activation Live Cutover / Stage 5 operations in [updated-live-activation-approval-plan.md](file:///c:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/blocker-remediation/updated-live-activation-approval-plan.md), [live-activation-approval-plan.md](file:///c:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/final-activation/live-activation-approval-plan.md), [production-routing-readiness-report.md](file:///c:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/pre-activation-verification/stage-02/production-routing-readiness-report.md), [stage-04-url-evolution.md](file:///c:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/pre-activation-verification/stage-04/stage-04-url-evolution.md), and Phase 6 Pilot readiness in [phase-06-readiness-assessment.md](file:///c:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/final-activation/phase-06-readiness-assessment.md).)*

| Task / Workstream | Classification | Basis & Safety Boundary |
|---|---|---|
| **Reverse-proxy / TLS gateway config & service unit/runbook authoring** (`Nginx` rule precedence for `/api/admin` -> `5001` before `/api` -> `5000`, `dist` serving) | **`READY_INDEPENDENT`** | Depends solely on verified Stages 1–3 separated routing (`production-routing-readiness-report.md`); no DB/outbox writes or 011 code involved. |
| **Offline `catalog_url_text_v1.sql` (`VARCHAR(500)` -> `TEXT`) script/checksum review & Phase 6 Batch 01 (`95`-place) offline manifest/URL validation** | **`READY_INDEPENDENT`** | Purely static/offline validation (`stage-04-url-evolution.md`, Batch 01 staged JSONs); zero runtime DB dependencies or mutations. |
| **Low-risk non-outbox Stage 3–5 code hygiene (e.g., `/api/search` cache-key case normalization prep, offline test coverage audit)** | **`READY_INDEPENDENT`** | Does not invoke or assume Stage 4 011 broker, consumer leases, or retention cleanup (`searchController.js` bypasses cache under kill switch anyway). |
| **Pre-activation live `explore_india` `mysqldump` snapshot & read-only parity check** (`live-activation` Step 1) | **`READY_WITH_CONDITIONS`** | Independent of Stage 4 behavior; **condition:** explicit owner approval + strictly non-mutating backup handling. |
| **Purulia 23-row `directions_enabled` live SQL reconciliation** (`Gate C`, `purulia-directions-approval-plan.md`) | **`READY_WITH_CONDITIONS`** | Pure catalog fix (`23` `map_search_only` rows); **condition:** execute with `ENABLE_READ_CACHE=false` (Stage 3 kill switch) or manual cache flush so 011 invalidation is not relied on. |
| **Conservative live rollout (`Gate A`) under `ENABLE_READ_CACHE=false`, separated `cims_worker` (`Stage 2`), and `CSP_MODE=report-only` -> `enforce`** | **`READY_WITH_CONDITIONS`** | Validated cleanly in Stages 1–3 (`X-Cache: BYPASS`, `Cache-Control: no-store`, atomic CIMS 010/Stage 1); **condition:** **MUST keep `ENABLE_READ_CACHE=false`** (plus `DISABLE_CIMS_* = true` on `public_api` and `Gate B` least-privilege roles without 011 cleanup). Never rely on Stage 4 cached invalidation or auto-purge. |
| **Applying Migration `010` + Provisioning `explore_*` DB Roles (`Gate B` / Step 2–3)** | **`READY_WITH_CONDITIONS`** | Additive schema (`010`) + role split (`phase05_privilege_separation.template.sql`) tested in Stages 1–3; **condition:** keep Stage 4 autonomous outbox cleaner disabled and do not deploy uncommitted 011 broker/retention runtime until Stage 4 finishes. |
| **Activating `ENABLE_READ_CACHE=true` with multi-consumer `011` delivery, PKI broker, `retention.js`, and automated purge (`S4-FIX-09`, `S4-FIX-10`)** | **`BLOCKED_BY_STAGE_04`** | Directly requires `R02-B` (`IX-10-19`, restored `IX-10-16`), `R02-C`/`R03` sign-off, and live Migration `011` approval & cutover. |
| **Deploying uncommitted Stage 4 `011` controlled modules (`activation.js`, `broker.js`, `delivery.js`, `retention.js`, `safety.js`, `stream.js`) to live or production cutover** | **`BLOCKED_BY_STAGE_04`** | Controlled `011` subsystem has zero production startup wiring (`CONTRACT.md`) and awaits `R02-B`/`R03`. |
| **Phase 6 Batch 01 Live District Integration (`Kalimpong`, `Jalpaiguri`, `Alipurduar`, `95` destinations + `IDs 3,34,35`) against cached APIs** | **`BLOCKED_BY_STAGE_04`** | `phase-06-readiness-assessment.md` requires resolved multi-process invalidation/outbox closure before live Batch 01 ingestion (unless run cleanly with `ENABLE_READ_CACHE=false` under explicit owner override — not yet approved). |
| **Final Stage 4 / Pre-Activation Acceptance & Unconditional Production Closure** | **`BLOCKED_BY_STAGE_04`** | Strictly forbidden during `STAGE_04_VERIFICATION_DEFERRED`. |

---

## 7. Dependency-Based Stage 5 Execution Plan (Shortest Safe Forward Path)

**Current Rule:** **No Stage 5 implementation begins until the owner reviews and approves this dependency assessment and plan.**

1. **Step 1 — Preserve Clean Git / Quarantine Boundary *(Owner Git action only)***:
   Keep the 27 Stage 4 uncommitted files separated (or checkpointed on a dedicated review branch/stash by owner manually), keeping `Stage 1–3` committed baseline (`b471fe7`) + `ea87ca1`/`87191e1`/`f56b9c6` clean.
2. **Step 2 — Execute `READY_INDEPENDENT` Stage 5 Preparation *(Safe during exam break or post-approval)***:
   Prepare production reverse-proxy (`Nginx`) & separated worker (`public_api:5000` + `cims_worker:5001`) configuration/verification artifacts, complete offline `Batch 01` manifest/URL length audit (`95` rows vs `catalog_url_text_v1.sql`), and verify non-outbox Stage 3–5 hygiene offline (`node --test`).
3. **Step 3 — Optional `READY_WITH_CONDITIONS` Conservative Live Activation *(Strictly with `ENABLE_READ_CACHE=false` & Owner Approval)***:
   Take fresh `explore_india` backup -> reconcile Purulia 23-row `directions_enabled` (`Gate C`) -> bring up separated `public_api` (`ENABLE_READ_CACHE=false`, `CSP_MODE=report-only` -> `enforce`) + `cims_worker` using `Gate B` roles while **explicitly keeping all caching (`ENABLE_READ_CACHE=false`), `011` code, and outbox purge disabled**.
4. **Step 4 — Post-Exam Stage 4 Completion (`STAGE_04_VERIFICATION_DEFERRED` -> `R02-B` -> `R03`)**:
   Resume Environment D with `Stage04-D-Auto-P05Fix.iso` (`E:\resume-p05.cmd`), complete `P05–P07` (`IX-10-19`, restored `IX-10-16`), resolve `R02-C` / `R01` deviation disposition + `.dpapi` cleanup (`R03`), finalize Migration `011` vs cache policy governance, and only **then** unlock cached `ENABLE_READ_CACHE=true`, `011` delivery/retention, and Phase 6 Batch 01 integration.

---

## 8. Final Verdict & Owner Approvals Required

- **Final Verdict:** **`STAGE_04_VERIFICATION_DEFERRED`** *(All completed Stage 1–3 and Stage 4 `R01`/`R02-A`/`R02-B P01–P04` artifacts preserved; `0` waivers; `0` false PASS verdicts; Stage 4 & unconditional live production activation remain blocked).*
- **Approvals Needed From Owner:**
  1. Approval of this Stage 5 Dependency Assessment and Dependency-Based Execution Plan before starting any **`READY_INDEPENDENT`** Stage 5 work.
  2. Explicit separate authorization before any **`READY_WITH_CONDITIONS`** live DB backup, `Gate C` Purulia `23`-row hygiene, or `Gate A`/`Gate B` `ENABLE_READ_CACHE=false` deployment.
  3. Post-exam go-ahead to attach `Stage04-D-Auto-P05Fix.iso` and execute `E:\resume-p05.cmd` in Environment D to close `R02-B` (`P05–P07`) and proceed to `R03`.
