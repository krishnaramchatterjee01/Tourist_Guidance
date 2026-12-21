# Stage 04 R01 targeted evidence reconciliation

**R01_COMPLETE_R02_AUTHORIZATION_REQUIRED** · Technical acceptance remains blocked.

Baseline `mcp-and-ctdims-integration` at `f56b9c662f63b3776d7928ddff83f1464363064f`. The incoming register had 13 modified and 13 untracked paths. R01 changed two already registered offline tests and added this report. No runtime or migration changes. No Git writes, host capability checks, database operations, credential reads or disposal, installations, or new native results. No past limit or correction counter was reset.

## 36 native scenarios

Each identifier occurs once in this reconciliation. Functional support is distinct from authorization, independent review and formal acceptance. Earlier main-fixture results stand subject to their original conditions. Terminal-only claims remain restricted wherever they lack independent evidence.

| Disposition | IX09 | IX10 | Count |
|---|---|---|---:|
| Prior functional evidence retained, including corrected digest classification | 01–07, 09–11, 16–17 | 01–13, 17–18 | 27 |
| Functional equivalence accepted in principle, execution controls and reviewer pending | 08 | — | 1 |
| Native effects observed, terminal controls or durable incident evidence outstanding | 12, 14 | 15 | 3 |
| Incomplete native assertions | 13, 15 | 14 | 3 |
| Native FK rejection retained, restored verification outstanding | — | 16 | 1 |
| Independent restore unexecuted | — | 19 | 1 |
| **Total** | **17** | **19** | **36** |

The earlier 34 functional indications include the equivalence, three incident cases and three incomplete assertions. Do not credit 34 complete native passes. Retain the main signed boundary, expiry, lifecycle, preview and capacity evidence for IX09-03/04/06/16/17. Exclude terminal-only extensions from those claims until reviewed. No independent acceptance or owner sign-off. S4-FIX-09 and S4-FIX-10 remain open.

## Evidence decisions

References below are relative to the protected `B17-native` evidence directory. Originals remain unchanged. The controlling requirements are [the native matrix and isolation rules](NATIVE-PLAN.md) and [the independent authority contract](CONTRACT.md).

* **IX09-08** — `lifecycle.mjs` and `s4-t02-reg-race.json[l]` support re-registration without inherited ACKs, stale preview invalidation and both lock orders. Sessions 636/637 and 640/641 serialized on the singleton. Registration was refused after cleanup was enabled. Both terminal events remained. This tests the lock invariant on a smaller set, with no scale claim. Preserve the owner's conditional equivalence decision. No rerun requested.
* **IX09-11** — Functional pass. `digest-only.mjs` changed the last digest nibble for event 7 under authenticated alpha generation 2, epoch 2. The earlier interruption concerned assertion ordering. `digest-evidence.json` confirms session 467 rolled back, witnesses 465/468 and reconciliation 469 found 96 unchanged receipts and only expected ownership fields changed. `corrected-relations.json` records FK rejection on 430 and unchanged state. The withheld receipt and independent corruption check in `negative-relations.jsonl` complete the evidence. No rerun.
* **IX09-13** — `s4-t06-dml-faults.mjs` and `s4-t07-short-count.mjs` targeted the final event DELETE only. Both observed rollback containment with one event, one ACK and no purge. Counts cannot establish byte-for-byte preservation. Missing native purge INSERT and ACK DELETE failures. Require independent full before/after comparison of events, receipts, purges and preserved commits for all four paths. Use original snapshots where sufficient. Only supplement unmatched comparisons.
* **IX09-15** — `s4-t03-missing-commit.json` returned STATE with zero members and cleanup off, consistent with Migration 011 `ck_retention_gate`. Keep that result. `s4-t04-roster-drift.mjs` removed the roster only for a helper call. Count drift caused the later hold. Still require denying the signed roster at the actual controller boundary with otherwise eligible data, proving zero purge writes, rollback, independent incident, freeze and no retry.
* **IX10-14** — `s4-t08-highids-withheld.mjs` used 18446744073709551614 and 18446744073709551615. Keep the two exact delivery and ACK observations. Supply native 9007199254740993 with adjacent 9007199254740992, checking decimal strings, event and digest binding, persisted ACK and fresh readback. No purge or counter reset needed for that assertion.
* **IX10-16/19** — `corrected-relations.json` confirms the purge FK rejection on 432. T10's existing-commit case differs from an orphan. `continuation-verification.json` records file checks only. Positive restoration and an orphan rejection with recorded escalation against a disposable copy of the restored view remain mandatory.

## Execution-control findings

| Finding | Scope, consequence and disposition |
|---|---|
| In-place resets | `s4-terminal-common.mjs` lines 18–68 reused activation identity and deleted entire stream tables. T01b halted after a reset, T01c repeated setup, T03 used two resets. The journals contain 13 reset sequences, 91 DELETEs and 315 affected synthetic rows across sequences (117 receipts, 14 purges, 21 audit, 18 members, 73 commits, 59 events, 13 singleton rows). These are cumulative affected counts. Eleven result files cannot demonstrate compliance with the twelve-fixture limit. Required signed replacement, export, revoke, drop and regrant boundaries were bypassed. No renewal of the old budget. |
| Independent evidence | Main `boundary-purge.mjs` pins separate enable and retention approvals, records intent and checks postimages through monitor. Terminal `makeIndependent` derived approval from the writer plan, kept intent, confirmation and incidents in memory, and often started with cleanup enabled. T01b, T01c and T08 each left two purge rows observed by the next reset. Preserve all six as deviations. Neither later signatures nor a database hold prove prior independent approval or durable incident recording. Restrict T03–05, T08–11 claims accordingly, including B13 incident persistence, B14 failure handling and withheld purge reconciliation. |
| Global refresh | Both teardown scripts explicitly issued the prohibited statement. `s4-teardown.jsonl` entry 206 and `s4-teardown2.jsonl` entry 203 show successes on 722 and 723. The first halted on identifier formatting after the refresh. The second repeated teardown. Global refresh affected C's privilege cache. Later principal, schema, residual grant checks and grant hashes matched the baseline. This does not establish absence of transient effects. No remediation by replay. |
| Credential residue | Teardown removed temporary principals and retired synthetic private keys but omitted DPAPI disposal. Metadata only showed 16 regular 262-byte files with inherited owner and SYSTEM full control only. Preserve restricted access. No contents, hashes or decryption of credentials. Require separate specific disposal approval after confirming account removal, absence of recovery need and evidence-preservation clearance. |

Quarantine the historical terminal and teardown scripts from reuse. Preserve originals for review. Future harness review must reject global refreshes, in-place resets, unbounded DML, self-approval, volatile confirmation and rerunning completed teardown steps. No retroactive authorization. Submit the deviations for independent security disposition. Historical journal 2 records matching grants at 226, acknowledged shutdown at 255 and a wrapper cleanup halt at 256. Preserve prior cold-state evidence. R01 made no live process or database assertions.

## Targeted offline verification

Node 24.20.0 with file read permissions limited to test and source dependencies. Seven selected tests passed, zero failed. Four IX09-13 injections assert exact DML prefixes, immediate rollback, full protected row equality and subsequent hold. Two IX09-15 tests exercise a defensive impossible empty/enabled state in memory only, and a roster provider outage following a valid preview. One IX10-14 test checks adjacent pairs at both boundaries through delivery and receipt digests. The outage double does not prove signature validation.

The following targeted command reproduces the selection from the repository root.

```powershell
node --permission --allow-fs-read=./backend/tests --allow-fs-read=./backend/src --allow-fs-read=./backend/database/stage04 --allow-fs-read=./backend/database/migrations/controlled --allow-fs-read=./backend/package.json --allow-fs-read=./package.json --input-type=module --test-name-pattern='^IX-(09-13|09-15 (unavailable|empty roster)|10-14)' --eval "await import('./backend/tests/unit/stage04Retention.test.js'); await import('./backend/tests/unit/stage04Delivery.test.js')"
```

Two initial discovery invocations could not locate the modules under the Node file permissions and executed zero tests. Explicit module imports resolved discovery. One targeted harness revision per affected identifier. No failed test-assertion correction cycles. No historical suite totals recomputed. Earlier fingerprints for these two test files are superseded. All other results retain their prior scope.

## R02 proposal only

1. Use Gemini's `stage04-blocker-resolution-plan.md`, tasks 2–3. VMware is reported absent on this Windows 11 Home laptop. Obtain owner-approved VMware Workstation installer and licensed Windows image with trusted provenance and pinned fingerprints. Authorize one installation and one disposable VM on this laptop only. Use the existing security posture. Stop before any required Windows feature change, incompatible hypervisor configuration, security change or reboot. No fallback platform.
2. Before spending the single restore, review a guest-only restore and SQL readback harness. The existing `check-continuation.mjs` checks files only. Pin the clean verifier dependencies, signed predecessors, linked controller journals and synthetic image. Reject missing references or secret-bearing inputs. Use read-only offline input media and separate sanitized output media. Disable NICs, shared folders, clipboard, drag-and-drop and host credential integration. No host database mounts. Preserve the VM on failed reconciliation.
3. Follow the native plan's independent recovery section exactly. Use one secure initialization and startup with the matching Windows MySQL 8.0.46 binary, guest-local 127.0.0.1 port and server ID 13317, independent UUID and pinned CA/IP-SAN leaf, guest owner and SYSTEM ACLs. No services, X Plugin, local infile or forced recovery. Allow only the conditional expired initial bootstrap password change. Validate physical identity before credentials and full SQL identity and session settings before further use. No changes to the C adapter.
4. Restore `explore_india_b1012_test` once. Require all 23 exact tables, 12 ordered history entries, FK and CHECK enforcement, payload and schema fingerprints. Grant only individual table SELECT rights to TLS-only `s417_restore@127.0.0.1`. Use an independent process to read back and compare the 49-entry journal, 43 commits, 36 live events, seven purges, 100 receipts, four obligations, membership, retirement and audit. Test signature, chain, omission and corruption rejection on copies. For IX10-16 prove the orphan reaches the relationship check and escalates, beyond a signature error. Preserve sanitized independent evidence before revocation, account and schema removal, graceful shutdown, verified process and listener release, key retirement and disposable VM removal.
5. **Separate authorization needed for native writes.** The restore guest may never run producer, broker or cleaner tests. Keep host A/B/C untouched under the recovery request. For a later separately bounded C run, first obtain an exact signed fixture, principal, SQL, fault and teardown register and a new startup allowance. Combine the missing exact-ID delivery with a positive setup before any fault. Isolate each latching IX09-13 fault and IX09-15 outage in fresh signed fixtures. Preserve all preimages before injection. Use separate approval, durable intent, independent receipt of incidents, outcome verification and freeze authorities. Close only missing provenance for IX09-12/14, IX10-15, B13/B14 and the withheld purge case after reviewer assessment. No generic replay of passed tests. Never rebuild deleted history to imply past compliance.

## Evidence pins

| Artifact | SHA-256 |
|---|---|
| NATIVE-PLAN.md | `9B7A97F52593645B881EE14DA9C3E81632AB5DBAA57C1B6CD48BB69B0F2748C5` |
| Gemini blocker resolution plan | `F16EAB572FE15711889698E2930B330545091F80BE11DD81DB53A7ED467B65F8` |
| s4-t02-reg-race.json | `0A738887F19A548EF3DB7515B7908B0898A6E0B97D2E808EF38E8E2217FD421B` |
| digest-evidence.json | `014EEF5B43A9296A50AE784E41CC6B685727DFC7F99A47C6CAC5EC19F6CC16CD` |
| signed-continuation-export.json | `4B52CDE816D9704DF36C7941AD187B2329BD947913341AE3B030AD666F71BA69` |
| continuation-image.json | `16C487C92C7921FB1ED07FEF2BD9E3CE4BDD569F85AA064D3D30C518AB2680C8` |
| s4-teardown.jsonl | `9D3E8FC214D2EB01AB73D4183D6FD126E1038A6939E96B931131707F5B739F9F` |
| s4-teardown2.jsonl | `BFDECCEAB5B1C32932F20E91269E5DA119F380F4EF75BD7CA4354DE7BA534027` |
| stage04Delivery.test.js | `F1F28D19C206FF26E4098CA797C845C31D7D4ED92CFA05E55C16D0091EBF68C9` |
| stage04Retention.test.js | `DB0BC15302AD7C2C540D91E6CCE12DFADA6596F274C84DFB184B6DC99B49CE5E` |

## Requested approval

Authorize R02 steps 1–4 only, on the existing development laptop, with one owner-supplied verified VMware Workstation installer, one licensed Windows image, one isolated guest, one independent synthetic restore and controlled guest teardown. Include guest-only verification tooling, reviewed offline media transfer and sanitized evidence return. Require the original executable path and SHA-256 `1C40B282F3DEFE814926ABB3256790E936B82B62107B1B601EB5B20A5364C366` from the Gemini dossier, independently checked against the approved source pin before use. No host database access, downloads, Windows feature changes, weakening of host security, reboot or substitute VM. Stop if prerequisites fail.

Separately request disposition of the recorded deviations and, after preservation clearance, removal of only the sixteen identified DPAPI files under the protected B17-native directory. The permitted basenames would be activate, apply, catalog, cleanup, dashboard, delivery, enable, freeze, images, membership, monitor, public, publish, receipts, rollback and verify, each with the exact `.dpapi` extension. Require verified path, owner, ACL, regular-file identity and no unexpected links before disposal. No blanket directory removal. Step 5 is excluded from guest and credential approvals.

## Proposed staging register

13 modified tracked paths and 14 new paths. No staged changes. Only repository source, test and sanitized documentation paths are listed.

```text
 M backend/src/cache/consumerAuthority.js
 M backend/src/cache/controlled/broker.js
 M backend/src/cache/controlled/evidence.js
 M backend/src/cache/controlled/producer.js
 M backend/src/cache/controlled/reconcile.js
 M backend/src/cache/controlled/session.js
 M backend/src/cache/invalidationOutbox.js
 M backend/src/models/Search.js
 M backend/tests/support/stage04Transport.mjs
 M backend/tests/unit/stage04Broker.test.js
 M backend/tests/unit/stage04Double.js
 M backend/tests/unit/stage04Outcome.test.js
 M backend/tests/unit/stage04Producer.test.js
?? backend/src/cache/controlled/activation.js
?? backend/src/cache/controlled/delivery.js
?? backend/src/cache/controlled/retention.js
?? backend/src/cache/controlled/safety.js
?? backend/src/cache/controlled/stream.js
?? backend/tests/unit/stage04Activation.test.js
?? backend/tests/unit/stage04Delivery.test.js
?? backend/tests/unit/stage04Retention.test.js
?? backend/tests/unit/stage04Safety.test.js
?? backend/tests/unit/stage04Search.test.js
?? backend/tests/unit/streamFixture.js
?? docs/ctdms/phase-05/pre-activation-verification/stage-04/b13-b17/CONTRACT.md
?? docs/ctdms/phase-05/pre-activation-verification/stage-04/b13-b17/NATIVE-PLAN.md
?? docs/ctdms/phase-05/pre-activation-verification/stage-04/b13-b17/VERIFICATION.md
```
