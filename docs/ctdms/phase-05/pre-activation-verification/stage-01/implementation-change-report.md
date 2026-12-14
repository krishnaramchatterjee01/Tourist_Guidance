# Implementation Change Report (Stage 1B)

**Schema Modifications:** NONE (reused Migration 010 `cache_invalidation_outbox` table without alteration).  
**UI / API Contract Changes:** NONE (preserved existing response payloads, HTTP status codes, authentication, and CSRF enforcement).

## Modified Files & Exact Changes

1. **[cimsInvalidation.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cache/cimsInvalidation.js)**
   - Added `resolveImageOutboxScopes(connOrPool, imageId)` querying active `entity_images` (`ei.is_active = TRUE`) joined with `states`, `districts`, and `tourist_places` on the caller's connection.
   - Added `resolveEntityOutboxScope(connOrPool, entityType, entityId)` resolving scoped tags and outbox payloads on the caller's transaction connection.
   - Added `enqueueCimsOutboxInTransaction(conn, scopes, ...)` inserting `cims_mutation` records into `cache_invalidation_outbox` inside the open MySQL transaction prior to `COMMIT`, reusing `enqueueOutboxEvent` and idempotent `operation_id` keys.
   - Added `finalizeCimsPostCommit(pool, ...)` running strictly **after** `COMMIT` completes: invalidates local `readCache` tags and dispatches committed outbox rows via `dispatchOutboxRow` inside an isolated error handler so post-commit delivery failures leave the event `pending` with backoff retry without ever misclassifying a committed CIMS mutation as rolled back.

2. **[imageVerifier.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/imageVerifier.js)**
   - Keeps external `provider.verifyUrl(...)` HTTP I/O outside DB locks.
   - Wraps `INSERT INTO image_verification_logs`, `UPDATE images`, `resolveImageOutboxScopes`, and `enqueueCimsOutboxInTransaction` inside a single `pool.getConnection()` InnoDB transaction (`beginTransaction` -> `commit` / `rollback`).
   - Preserves unit-mock fallback ONLY when injected mock pools lack `getConnection()`.
   - Detects failed `conn.commit()` as `COMMIT_OUTCOME_AMBIGUOUS` (`ambiguousCommit: true`, `operationId`, `targetDatabase`) without issuing post-commit `rollback()`.
   - Executes `finalizeCimsPostCommit()` after `conn.release()`.

3. **[imageRecovery.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/imageRecovery.js)**
   - Updated Phase 2 (`promoConn` backup promotion) and Phase 4B (`writeConn` verified provider replacement) to call `resolveEntityOutboxScope` + `enqueueCimsOutboxInTransaction` inside the transaction before `commit()`.
   - Added `COMMIT_OUTCOME_AMBIGUOUS` detection on `commit()` failure and moved `finalizeCimsPostCommit()` outside `try/catch/finally` so post-commit delivery errors cannot trigger rollback handling.
   - Left Phase 4A (`manual_review` queue insert) unchanged because it does not affect public catalog visibility.

4. **[imageCollector.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/imageCollector.js)**
   - Extracted shared `commitStateCollectionWithOutbox(conn, ...)` helper used uniformly across `collectWestBengalPilot` and all sibling `collect*Pilot` / `collectGenericStatePilot` methods.
   - Enqueues `cims_mutation` outbox rows inside `conn` before `conn.commit()` (skipping outbox insertion on unchanged West Bengal runs where `added === 0 && updated === 0`), handles `COMMIT_OUTCOME_AMBIGUOUS`, releases `conn` in `finally`, and dispatches post-commit via `finalizeCimsPostCommit()`.

5. **[cimsWorker.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cimsWorker.js)**
   - Added `recoverPendingOutboxOnWorkerStart()` calling `flushPendingOutbox()` on `getCimsPool({ requireExplicit: true })` during `cimsWorker` boot so `pending` events left by post-commit crashes are recovered and published automatically.

6. **[cimsOutboxAtomicity.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/cimsOutboxAtomicity.test.js)**
   - Added comprehensive 14-scenario isolated MySQL fault-injection and cross-process cache invalidation suite covering every Stage 1C requirement.
