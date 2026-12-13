# CTDMS Phase 5 — Cross-Process CTDMS Cache Invalidation Consumer Report (`Stage 9`)

**Modules:** `backend/src/cache/invalidationConsumer.js`, `backend/src/server.js`, `backend/src/ctdms/cacheInvalidationHandoff.js` (Phase 4 producer)

## 1. Architecture & Event Validation

- Phase 4 CLI CTDMS imports run offline in separate processes and emit persistent JSON handoff artifacts under `<artifactDir>/invalidation-handoff/ctdms-inv-<digest>.json` (`contractVersion: "1.0.0"`).
- `CtdmsInvalidationConsumer` consumes pending history events cleanly on Express startup and optional periodic poll (`.unref()` timer cleanly stopped in `server.js` graceful `shutdown()`).
- **Cryptographic Integrity Check (`verifyHandoffEventIntegrity`):**
  - Validates `contractVersion === '1.0.0'`, `ctdms-inv-*` ID prefix, non-empty `targetDatabase`, `stateSlug`, `districtSlug`, `affectedApiResources` array, and recomputes the canonical SHA-256 `eventDigest` before acting on any file.
  - Malformed JSON or tampered digests are recorded in `checkpoint.rejectedFiles` and skipped without crashing the consumer or corrupting healthy cache entries.

## 2. Isolation, Ordering, Deduplication & Checkpointing

- **Database Boundary Isolation:** Events whose `targetDatabase !== resolveActiveDatabase()` (`process.env.DB_NAME || env.DB_NAME`) are logged in `ignoredForeignDbEvents` and **never** invalidate the running runtime's cache or pollute `processedEvents`.
- **Chronological & Replay Safety:** Newly discovered event files are sorted deterministically by `(emittedAt, eventId)` to absorb out-of-order filesystem arrival, and `processedEvents` deduplicates repeated consumes across restarts.
- **Atomic & Bounded State:** Checkpoint updates use `writeJsonAtomic` (`tmp` + rename) and cap retained `processedEvents` / `ignoredForeignDbEvents` / `rejectedFiles` maps via `maxProcessedHistory = 500` oldest-first pruning.

## 3. Verified Scenarios

- `ctdmsPhase5Unit.test.js` Scenarios **19–22**: Verified valid consumption, cross-database event isolation (`explore_india_phase4_test` vs `explore_india_phase5_test`), replay deduplication, out-of-order sorting, tampered/corrupt file rejection, and bounded pruning (`25 -> 10`).
- `ctdmsPhase5IsolatedDb.test.js` Scenario **43**: Emitted real Phase 4 handoff event -> `consumePending()` immediately evicted cached Darjeeling listing (`HIT` -> `MISS`).
