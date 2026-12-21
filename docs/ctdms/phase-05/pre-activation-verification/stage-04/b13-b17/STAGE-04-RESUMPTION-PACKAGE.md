# Stage 4 Post-Exam Resumption Package (`R02-B` -> `R03`)

**Formal State:** **`STAGE_04_VERIFICATION_DEFERRED`**  
**Branch / Base Commit:** `mcp-and-ctdims-integration` @ `f56b9c662f63b3776d7928ddff83f1464363064f`  
**Owner Context:** Paused before `R02-B P05` independent MySQL restoration on Environment D; do **not** redo `B05–B17` offline tests, `R01`, `R02-A`, Windows activation, or `P01–P04`.

---

## 1. Last Confirmed Checkpoint

- **Pre-Deferral Gate:** `P04_PREFLIGHT_READY=TRUE` inside VM D (`NET_ADAPTER_COUNT=0`, `MEDIA_MANIFEST_VERIFIED=299`, `mysqld.exe` SHA-256 `1C40B282...`, Node `v24.20.0`), stopped at `run-p05-provision-and-restore.ps1:19` (`ACL_REJECTED`).
- **Prepared Fix Checkpoint:** [p05-acl-fix-prepared.json](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-r02-b/p05-acl-fix-prepared.json) (`SHA-256: FC3FF630E13916B062D75D48079D2F5623AA3E38CF6C88BFED5E136B3DADE5E9`).
- **Deferral Checkpoint:** [stage04-deferral-checkpoint.json](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-r02-b/stage04-deferral-checkpoint.json).

## 2. Valid Completed Work (Do Not Repeat)

- **Offline & Headless Browser (`B13–B17`):** `333/333` offline backend PASS (`296` unit + `12` `ctdmsPhase4Unit` + `25` `ctdmsPhase5Unit`), `36/36` frontend unit PASS, isolated Vite build PASS, `s4-search-ui3` headless Chromium PASS (`SHA-256: 9BA749A1...`).
- **Environment C (`explore_india_b1012_test`):** `12/12` bounded terminal fixtures completed (`s4-t01c`..`s4-t11`), cleanly torn down to cold B09 baseline (`s4-teardown2.jsonl`, `0` running `mysqld`/listeners/accounts/schemas).
- **Environment D (`CTDMS-Stage04-D`):** Encrypted VMware Workstation Pro 26H2 Windows 11 Enterprise Evaluation VM provisioned (`R02-A`), `India Standard Time` clock verified (`P01`), Windows Evaluation **Active** (`P02`), host NAT firewall rules removed & `ethernet0` deleted (`P02`), `VC++`, `Node v24.20.0`, and `MySQL 8.0.46` installed & hash-verified (`P04`).

## 3. Environment D & Operation Budget Status

- **VM Path:** [CTDMS-Stage04-D.vmx](file:///D:/ExploreIndia/CTDMS-Stage04-D/CTDMS-Stage04-D.vmx) (`SHA-256: DFA44C7316A9F3F6F5BE9842414613233E96FA5B14EAE808047FB5AEE469FF3A`)
- **Power & Isolation State:** Cleanly powered off (`cleanShutdown = "TRUE"`, `0` `vmware-vmx` processes, `0` `.lck` locks, `ethernet0.present = "FALSE"`, `ethernet0.startConnected = "FALSE"`).
- **Mounted VMX Slots Currently Recorded:** `sata0:1` -> `Stage04-D-Recovery.iso`, `sata0:2` -> `Stage04-D-Auto.iso`.
- **Remaining `P05` Budgets on Environment D:**
  - MySQL initialization: **`1` remaining (`0 / 1` used)**
  - `mysqld` startup: **`1` remaining (`0 / 1` used)**
  - `explore_india_b1012_test` restore: **`1` remaining (`0 / 1` used)**
- **Remaining Environment C Budgets:** **`0` remaining starts / `12 / 12` terminal fixtures used** (requires fresh explicit owner authorization only if `R02-C` supplemental native probes are later requested).

## 4. Evidence Locations & Cryptographic Pins

| Artifact | Purpose | SHA-256 |
|---|---|---|
| [Stage04-D-Recovery.iso](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-r02-b/Stage04-D-Recovery.iso) | Read-only 299-file recovery bundle (`CTDMS_D_REC`) | `113F132838A2D2A3B7E4165E0CCEB6FD1B348F712AE5B64E17FB3A6920798240` |
| [Stage04-D-Auto-P05Fix.iso](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-r02-b/Stage04-D-Auto-P05Fix.iso) | Updated automation ISO (`CTDMS_D_AUTO`) w/ ACL fix + `resume-p05.cmd` | `DDB2842EFCF8640D50DC0AE1FA83443961101FE1CD81269D89D30435B7F50055` |
| [auto-manifest.json](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-r02-b/auto-media-staging/auto-manifest.json) | Pinned hashes for `Stage04-AutoRunner.ps1`, `resume-p05.cmd`, etc. | `C252A1BC92B13E40825369F0E88FCAC10CDE65DA9DA6BD5328F042EAFC19B52C` |
| [signed-continuation-export.json](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-recovery-mysql/evidence/B17-native/signed-continuation-export.json) | Sealed source export restored by `P05` | `4B52CDE816D9704DF36C7941AD187B2329BD947913341AE3B030AD666F71BA69` |
| [continuation-image.json](file:///C:/Users/krish/AppData/Local/ExploreIndia/ctdms-stage04-recovery-mysql/evidence/B17-native/continuation-image.json) | Synthetic backup image inside `Stage04-D-Recovery.iso` | `16C487C92C7921FB1ED07FEF2BD9E3CE4BDD569F85AA064D3D30C518AB2680C8` |
| [NATIVE-PLAN.md](file:///c:/Desktop/coding/Tourist_guide%202.0/docs/ctdms/phase-05/pre-activation-verification/stage-04/b13-b17/NATIVE-PLAN.md) | Binding 36-scenario & independent recovery plan | `9B7A97F52593645B881EE14DA9C3E81632AB5DBAA57C1B6CD48BB69B0F2748C5` |
| `Stage04-D` `mysqld.exe` target pin | MySQL 8.0.46 binary identity (`P04` verified) | `1C40B282F3DEFE814926ABB3256790E936B82B62107B1B601EB5B20A5364C366` |

## 5. Exact Post-Exam Resumption Procedure (`2` Owner Steps)

**Do NOT rerun `recover.cmd` (`go.cmd` / `-PostActivationRecovery`); `auto-state.json` already holds `p05Started = true` and `P01/P02/P04 = CONFIRMED_COMPLETED`.**

1. **Before powering on Environment D** (or via VMware VM → Settings with VM powered off):
   - Keep `CD/DVD (SATA 0:1)` attached to `Stage04-D-Recovery.iso`.
   - Switch `CD/DVD 2 (SATA 0:2)` from `Stage04-D-Auto.iso` to:
     `C:\Users\krish\AppData\Local\ExploreIndia\ctdms-stage04-r02-b\Stage04-D-Auto-P05Fix.iso`
   - Verify **Network Adapter** remains absent (`ethernet0.present = "FALSE"`) and power on VM D.
2. **Sign in to VM D, open an Administrator Command Prompt / Terminal, and run once:**
   ```cmd
   E:\resume-p05.cmd
   ```
   *(Replace `E:` if `CTDMS_D_AUTO` mounts under another drive letter.)*
   - Automatically verifies `auto-manifest.json`, `0` NICs, prior `P01/P02/P04` checkpoints, and `0` partial DB files; re-runs `D:\harness\run-p04-preflight.ps1`; patches `Set-OwnerOnlyAcl`/`Assert-RestrictedAcl` in verified harness workspace (`SetOwner($ownerSid)`, `SetAccessRuleProtection($true, $false)`, SID enforcement); executes `P05` (`explore_india_b1012_test` restore on `127.0.0.1:13317`) -> `P06` (`IX-10-19` & restored-guest `IX-10-16`) -> `P07` teardown; writes sanitized `p06-native-recovery-evidence.json` + `FINAL-RESULT.txt`.
3. **After `R02-B` reports `R02_B_COMPLETE_R02_C_AUTHORIZATION_REQUIRED`:**
   - Extract sanitized `%LOCALAPPDATA%\ExploreIndia\stage04-d-auto\auto-state.json`, `FINAL-RESULT.txt`, and `p06-native-recovery-evidence.json` (`Stage 4` evidence capture), then proceed to `R02-C` disposition (if needed) and `R03` final independent acceptance review + 16 `.dpapi` file disposal + Migration `011` owner sign-off.
