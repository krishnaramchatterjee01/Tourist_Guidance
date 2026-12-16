# Stage 04 — Final Consolidated Verification & Acceptance Review

**Verdict:** `STAGE_04_FINAL_CORRECTION_BLOCKED`  
**Branch:** `mcp-and-ctdims-integration`  
**Current Commit:** `c4d1657eb22f22725c90856e8491d203a7ab27e8` *(Prior Checkpoints: `69201d7`, `b471fe7`)*  
**Live Database (`explore_india`):** Checked read-only via `mysql-readonly` MCP (`EXACT_MATCH` on all 7 `BIT_XOR(CRC32(...))` core tables & counts; `live_has_outbox = 0`; `migrations = 9`)

---

## 1. Why Final Gate Returns `STAGE_04_FINAL_CORRECTION_BLOCKED`
All authorized application-layer fixes (`S4-FIX-01..08`, `S4-FIX-11..13`, plus the application fail-closed / resynchronization portions of `S4-FIX-09` and `S4-FIX-10`) are **implemented and verified passing** (`15/15` Stage 04, `65/65` 7-suite sequential, `47/47` repeatability, `328/328` backend across `56` suites, `36/36` frontend, `vite build PASS`).

However, strictly honoring zero unauthorized schema/privilege modifications leaves **two hard architectural blockers** under Migration `010` + `SELECT`-only `explore_api_runtime`:
1. **`S4-FIX-09` (Autonomous Multi-Consumer-Aware Retention Deletion):** Migration `010` stores only a single global `delivery_status` row per event and lacks a durable consumer registry/ack table. Under `allowUnverifiedTimeRetention=false` (the safe fail-closed default), `cleanupOutboxAndHandoffArtifacts()` refuses autonomous `'published'` deletion (`blockedByUnverifiedConsumerCoverage: true`) unless caller-supplied `consumerCheckpoints` cover the candidate range.
2. **`S4-FIX-10` (Deleted Historical Event Delivery After Offline Downtime > Retention):** While offline `BoundedReadCache` stale states resynchronize safely (`cache.clear({ markKilled: true })` + `setRecoveryDegraded(true)` + `historicalReplayComplete: false`), deleted historical events purged before consumer reconnect cannot be replayed without persistent consumer registration and retention hold.

## 2. Minimum Safe Design Change Requiring Owner Approval (Migration 011 + Grant)
- Add `cache_invalidation_consumers` table (`consumer_id VARCHAR(128) PRIMARY KEY`, `target_database VARCHAR(64)`, `last_outbox_id BIGINT UNSIGNED`, `unresolved_ranges_json JSON`, `last_heartbeat_at DATETIME(3)`, `expires_at DATETIME(3)`) in a future owner-approved Migration `011`.
- Grant `explore_api_runtime` (`public_api`) strictly scoped `SELECT, INSERT, UPDATE ON explore_india.cache_invalidation_consumers` while keeping `cache_invalidation_outbox` strictly `SELECT`-only.
- Update `cleanupOutboxAndHandoffArtifacts()` to compute safe watermark across registered active non-expired consumers in MySQL before deleting `'published'` outbox rows, retiring stale consumer registrations explicitly by lease expiry + operator approval.
