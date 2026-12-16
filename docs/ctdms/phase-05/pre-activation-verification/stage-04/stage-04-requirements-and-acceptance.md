# Stage 04 — Requirements & Acceptance Matrix (`S4-FIX-01` through `S4-FIX-13`)

## Foundation 011 gates

The [controlled contract](stage-04-foundation-contract.md) governs future 09 and 10 acceptance. The matrix below records prior verification. Both blockers remain open. Retain all eleven existing regression gates. No database test is authorized by this document.

| Future isolated test | Required observation |
| --- | --- |
| Missing or drifted 010, competing installers, crash after each DDL or before version insert, unexpected data or object | Fail closed on drift. Only an exact empty prefix can resume. No drop, activation or duplicate recording. |
| Empty fleet, overlapping registration, stale heartbeat, takeover, forged target, wrong certificate, wrong generation or epoch, concurrent owners | Zero unauthorized ACKs or releases. One owner, durable holds, audited explicit retirement only. |
| Crash at each delivery boundary, bad payload, lost checkpoint, ambiguous receipt, IDs above 2^53 | Idempotent exact receipts only after successful invalidation. No false completion. |
| First poll with open lower ID, commit after gap retirement, continuous traffic, more than one page, offline 8/30/365 days | Every required committed event eventually delivered, including lower IDs after sweep wrap. No age-based release. |
| Race registration, retirement, ACK, publication and two cleaners with deterministic transaction barriers | Zero unsafe deletes. Verify 168 hours minus 1 ms, exact cutoff and plus 1 ms, longer expiry, rollback, bounded dry-run parity on identical snapshot. |
| Real interior deletion, altered digest, missing ledger, wrong purge evidence, ambiguous producer outcome | Durable alarm and hold. Never equate absence with rollback or cache clear with delivery. |
| Capacity exhaustion, privilege denial, interrupted rollback, independent restore | No automatic weakening. Verify preserved data, role isolation and historical recovery before activation. |

## Prior correction matrix

**Branch:** `mcp-and-ctdims-integration` (Current `HEAD`: `c4d1657eb22f22725c90856e8491d203a7ab27e8`, Prior Checkpoints: `69201d7`, `b471fe7`)  
**Gate Verdict:** `STAGE_04_FINAL_CORRECTION_BLOCKED` *(Application-layer fixes verified `328/328 PASS`; cluster-wide consumer-aware deletion `S4-FIX-09` and deleted-history replay `S4-FIX-10` require owner-approved Migration `011` consumer registry schema)*

| Fix / Criterion ID | Scope Area | Classification | Empirical Evidence & Architectural Boundary |
| --- | --- | --- | --- |
| `S4-FIX-01` | Bounded Sparse Gap Tracking & Post-Persist Cursor Commit | **RESOLVED AND VERIFIED** | `pendingGapRanges` + `MAX_TRACKED_GAPS=200` coalescing + cursor advance strictly post-`saveCheckpoint()` (`Checkpoint C` PASS) |
| `S4-FIX-02` | MySQL 8.0 Transaction Ownership (`SAVEPOINT`) & Rollback | **RESOLVED AND VERIFIED** | `isConnectionInTransaction()` via `SAVEPOINT`/`RELEASE SAVEPOINT` + `FOR UPDATE SKIP LOCKED` (`Checkpoints D–F` PASS) |
| `S4-FIX-03` | Integrity-Verified Manual Replay & Non-HTTP Trust Boundary | **RESOLVED AND VERIFIED** | `replayFailedOutboxEvent({ authorized: true })` `FOR UPDATE` + pre-reset SHA-256 verify + `affectedRows === 1`; `404`/`503` on HTTP (`Checkpoints D–F` PASS) |
| `S4-FIX-04` | Bounded Cleanup & Active/Unexpired Disk File Protection | **RESOLVED AND VERIFIED** | Bounded batching (`500`, `20`), `protectedDiskFilesSkipped`, `resolvePositiveBoundedInt()` (`Stage 04D`, `G & H` PASS) |
| `S4-FIX-05` | Single-Flight Worker Poller & Shutdown Drain | **RESOLVED AND VERIFIED** | `outboxRecoveryInFlight` + `stopOutboxRecoveryPoller({ waitForInFlight: true })` (`Checkpoints G & H` PASS) |
| `S4-FIX-06` | Tier-1 (`<=60s`) / Tier-2 (`60s..168h`) Late Recovery | **RESOLVED AND VERIFIED** | 1h late reverse-order recovery (`3,600,000 ms >> 60,000 ms`) without restart (`Checkpoint B` PASS) |
| `S4-FIX-07` | Isolated Fixture Preservation & Zero-Drift Repeatability | **RESOLVED AND VERIFIED** | `images.id=3081` (`2657`) and `outbox.id=2444` (`1`, `'published'`) preserved across `65/65` + `47/47` repeatability runs (`stage04Remaining=0`) |
| `S4-FIX-08` | 7d Boundary Event Loss, Anti-Starvation & Final Sweep | **RESOLVED AND VERIFIED** | Separated Gap vs Forward `LIMIT` queries + `expiringGapRanges` mandatory non-truncated final scan before retirement; `604,799,999`/`604,800,000`/`604,800,001 ms`, 3-range budget=1, mid-sweep commit, restart mid-final-sweep, >`queryLimit` pagination (`Checkpoint I` PASS). *Horizon limit:* TXs held uncommitted `>168h` expire past retention with `cache.clear()` recovery signal. |
| `S4-FIX-09` | Consumer-Aware Retention Cleanup | **BLOCKED (Code Guarded; Requires Schema)** | **Code fixed:** fail-closed default (`blockedByUnverifiedConsumerCoverage=true` deletes `0` without verified `consumerCheckpoints` or explicit `allowUnverifiedTimeRetention: true`), post-publish `expires_at` anchoring, watermark/gap SQL filtering, exact bounded `dryRun` parity (`Checkpoint J` PASS). **Architectural Blocker:** Migration `010` lacks per-consumer ack/registry table and `public_api` is `SELECT`-only; autonomous multi-consumer verification impossible without Migration `011`. |
| `S4-FIX-10` | Offline Consumer Recovery & Cache Resync | **BLOCKED (Resync Verified; Deleted Replay Impossible)** | **Code fixed:** detects pruned history (`MIN(id) > lastOutboxId+1`) & corrupt/missing checkpoints, forces `cache.clear({ markKilled: true })` + `recoveryDegraded` bypass (`X-Cache: BYPASS` + `no-store`) + stale in-flight barrier, replays available `>= minId` rows independently (`Checkpoint K` PASS). **Architectural Blocker:** Replay of deleted rows once purged offline `>7d` is impossible without Migration `011` consumer registry + retention hold. |
| `S4-FIX-11` | Failure Recovery & Checkpoint Durability | **RESOLVED AND VERIFIED** | Hardened `writeJsonAtomic()` temp cleanup on rename collision, corrupt/truncated JSON handling, `ER_QUERY_INTERRUPTED` `recoveryDegraded` bypass, `invalidateTags` fail atomicity (`Checkpoint L` PASS); honest at-least-once semantics. |
| `S4-FIX-12` | Operational Configuration Safety & Cross-Param Bounds | **RESOLVED AND VERIFIED** | `resolveOutboxOperationalConfig()` + `CtdmsInvalidationConsumer`/`enqueueOutboxEvent` reject negative, invalid, overflowing & incompatible bounds cleanly (`Checkpoint M` PASS); misleading unconditional 40s / cross-layer TTL claims corrected. |
| `S4-FIX-13` | Binary Asset Metadata Security Inspection | **RESOLVED AND VERIFIED** | All `10` binary assets (`8` `.ico`/`.jpg`/`.png` image assets + `2` `.mp4` videos) inspected read-only: zero EXIF/XMP/IPTC/`tEXt`/`iTXt`/`zTXt` secrets, `0` trailing bytes (on image assets), `0` suspicious strings. |
