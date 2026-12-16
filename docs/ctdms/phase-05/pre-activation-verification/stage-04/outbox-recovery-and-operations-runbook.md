# Stage 04 — Outbox Recovery & Operational Runbook

## Controlled 011 foundation

Status remains blocked. [The delivery contract](stage-04-foundation-contract.md) supersedes legacy checkpoint-based authorization in protected mode. No production activation, database execution or privilege deployment is authorized. Existing 010 controls below describe legacy behavior only.

1. Obtain separate approval for isolated execution. Verify the server independently, expected isolated schema, backup, full metadata visibility, MySQL version, strict mode, UTC and a fresh dedicated connection without pooling, temporary tables, pending transactions or multi-statements. Quiesce schema writers. Use the controlled installer in `backend/database/migrations/controlled/consumerRetention011.js` exclusively. Its SQL file outside ordinary migration discovery is a set of inputs, never a standalone script.
2. Inspect first. Compare recorded 010, actual InnoDB structure, every 011 object and migration history. Review any drift manually. Installation requires an empty starting state. A crash leaves durable individual DDL statements. Reinspect and explicitly resume only a validated prefix with no business data and at most the pristine disabled state row. Never auto-repair a recorded but incomplete schema. On uncertain DDL, version insert or lock release, close the dedicated connection and inspect anew.
3. Verify disabled state and effective grants, including inherited roles. A separately reviewed security deployment must restrict producer writes and isolate administration, broker and maintenance identities. Never run legacy grant resets as a substitute. Keep cleanup disabled and retention held through further isolated verification.
4. Before any future cutover follow the contract's quiesced baseline, membership, evidence and capacity requirements. Monitor holds, offline owners, database and disk growth. On uncertainty suspend cleanup and bypass caching. An expired lease never releases obligations. Retirement requires explicit approval of lost delivery entitlement, journal verification and a fresh identity on re-registration.
5. On rollback freeze new work, drain writers, preserve and independently verify a consistent backup including all evidence and migration history. Use the non-destructive 011 rollback artifact under separate authorization. Keep 010 and 011 installed and legacy deletion disabled. Block the destructive 010 rollback even if no events are pending. A fallback binary that cannot write evidence must remain read-only. Do not remove journals, ACKs, schema versions or grants needed for recovery. Reconcile before any restart.

## 1. Operational Controls & Validated Configuration Bounds
- Startup configuration is validated via `resolveOutboxOperationalConfig({ strict: true })` inside `validateRuntimeConfiguration()`:
  - `CTDMS_OUTBOX_RETENTION_HOURS`: `1..8760` (default `168`).
  - `CTDMS_OUTBOX_GAP_RETENTION_MS`: `0..86,400,000` (default `60,000`).
  - `CTDMS_OUTBOX_LATE_GAP_RETENTION_MS`: must satisfy `gapRetentionMs <= lateGapRetentionMs <= outboxRetentionHours * 3,600,000`.
  - `CTDMS_RECONCILE_RANGES_PER_POLL`: `1..50` (default `10`).
  - `CTDMS_OUTBOX_QUERY_LIMIT`: `1..200` (default `200`).
  - `CTDMS_POLL_INTERVAL_MS` / `OUTBOX_RECOVERY_INTERVAL_MS`: `50..3,600,000`, with `CTDMS_POLL_INTERVAL_MS <= lateGapRetentionMs` when late tracking is active.
- Invalid, negative, malformed, overflowing, or incompatible values throw `CONFIG_VALIDATION_ERROR` / `OUTBOX_CONFIG_ERROR`.

## 2. Consumer Gap Reconciliation & Offline Resync Semantics
- **`CtdmsInvalidationConsumer.consumePendingOutbox()`** runs **separate** bounded Gap/Expiring and Forward queries (`LIMIT <= 200`):
  - **Tier 1 (`<= gapRetentionMs`)** and **Tier 2 (`gapRetentionMs..lateGapRetentionMs`)** scan uncommitted lower-ID holes; ranges aging past `lateGapRetentionMs` enter **`expiringGapRanges`** persisted in `checkpointFile` and undergo a mandatory non-truncated final scan before retirement.
  - Note: Latency estimates such as ~`40s` (`ceil(200/10) * 2000ms`) apply only under nominal polling without DB pauses or `LIMIT` pagination; uncommitted transactions exceeding `168h` expire past `expiringGapRanges` and trigger safe cache clear + `expiredUnresolvedGapRetiredCount`.
  - **At-Least-Once Processing:** Cache invalidation (`cache.invalidateTags()`) executes before updating `processedEvents` or advancing `lastOutboxId`. On DB error, `ER_QUERY_INTERRUPTED`, unreadable/corrupt checkpoint, or `invalidateTags` failure, `BoundedReadCache.setRecoveryDegraded(true)` forces `X-Cache: BYPASS` + `Cache-Control: no-store` until polling recovers cleanly.
  - **Offline >7d / Purged DB History:** If `MIN(id) > lastOutboxId + 1` or checkpoint exceeds `lateGapRetentionMs`, consumer clears in-memory cache + in-flight entries (`cacheResynchronized: true`, `historicalReplayComplete: false`) and replays still-available rows `>= minId`. External browser/CDN caches remain governed by short `Cache-Control` `max-age` (`30–60s`) or `ENABLE_READ_CACHE=false`.

## 3. Fail-Closed Retention Cleanup Policy (`S4-FIX-09`)
- `cleanupOutboxAndHandoffArtifacts()` **fails closed by default** (`blockedByUnverifiedConsumerCoverage: true`, `deletedDbRows: 0`, `prunedDiskFiles: 0`) when invoked without verified `consumerCheckpoints` or explicit `allowUnverifiedTimeRetention: true`.
- Never treat `'published'` or one local checkpoint file as global multi-consumer acknowledgement. Supplying explicit `consumerCheckpoints` filters candidates against `minWatermarkId` and `protectedGapRanges`; autonomous cluster-wide cleanup remains blocked until Migration `011` adds durable MySQL consumer registration.
