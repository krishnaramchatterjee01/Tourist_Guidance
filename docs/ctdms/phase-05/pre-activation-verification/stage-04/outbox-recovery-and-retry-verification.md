# Stage 04 — Outbox Recovery, Retry Reliability, Concurrency & Idempotency Verification

## 1. Recovery, Durable Checkpoints & Failure Atomicity (`Stage 04A`, `Checkpoints D–F, L`)
- **Pre/Post-Commit Crashes & `db_status_update_failed`:** Verified across `cimsOutboxAtomicity.test.js` (Scenarios 4–9), `ctdmsPhase5Blockers.test.js` (Stage R2 #9–#10), and `Stage 04A` (`duplicateSkippedCount = 1`).
- **Atomic Checkpoint Write & Failure Recovery (`Checkpoint L`):** Hardened `writeJsonAtomic` leaves `0` orphaned `.tmp` files on directory collision / rename error; corrupt or truncated JSON checkpoints trigger immediate `cache.clear({ markKilled: true })` and `cacheResynchronized: true`; `ER_QUERY_INTERRUPTED` / DB disconnects activate `BoundedReadCache.setRecoveryDegraded(true)` (`isEnabled() === false`, bypassing with `Cache-Control: no-store`) until polling recovers; throwing `invalidateTags()` aborts without advancing `lastOutboxId` or writing `processedEvents`.
- **Execution Semantics:** Recovery is **at-least-once** with idempotent `Cache.invalidateTags` handling (`processedEvents` deduplicates replays), never falsely claiming distributed exactly-once delivery.

## 2. Boundary Late-Commit Recovery, Pagination & Restart Safety (`Checkpoints B, C, I`)
- **Tier-1 Boundaries (`Checkpoint C`):** `59,999 ms` & `60,000 ms` stay in Tier 1 `pendingGapRanges`; `60,001 ms` promotes into Tier 2 `lateGapRanges` while coalescing >200 sparse holes within `MAX_TRACKED_GAPS = 200`.
- **Tier-2 7-Day Boundaries, Round-Robin & Final Reconciliation (`Checkpoint I`):**
  - Against 3 real MySQL uncommitted transaction gaps (`reconcileMaxRangesPerPoll = 1`, `queryLimit = 5`), Range 3 committed at `604,799,999 ms` while Poll 1 scanned Range 1, held across exact `604,800,000 ms`, entered `expiringGapRanges` past `604,800,001 ms`, survived mid-final-sweep commit on Range 2 AND a consumer restart during incomplete final reconciliation, recovering both Range 2 and Range 3 cleanly (`processedCount = 1, reconciledLateCount = 1` each).
  - Separated Gap vs Forward `LIMIT` queries drained `8` bulk late gap rows (`queryLimit = 4`) across two polls (`4 + 4`) without starvation while `16` sustained forward rows streamed simultaneously.
  - Transactions left uncommitted past `168h` finalize empty post-expiry sweep, retire cleanly with `expiredUnresolvedGapRetiredCount = 1`, and force `cache.clear()` resync (`never` treating an empty query as proof of rollback).

## 3. Offline Recovery & Purged-History Distinction (`Checkpoint K`)
- **Offline `3` Days (`< 7d`):** Replayed missed committed event cleanly (`processedCount: 1, historicalReplayComplete: true, unrecoverableHistoricalEventsDetected: false`).
- **Offline `> 7` Days with Purged History:** Detected `MIN(id) > lastOutboxId + 1` (`eventDeliveryOutcome = 'HISTORICAL_REPLAY_UNRECOVERABLE_RESYNCED'`, `historicalReplayComplete = false`, `unrecoverableHistoricalEventsDetected = true`, `cacheResynchronized = true`), invalidated stale cache & blocked stale in-flight repopulation, and still replayed surviving events `>= minId` across independent consumers (`consumerA`, `consumerB`).
