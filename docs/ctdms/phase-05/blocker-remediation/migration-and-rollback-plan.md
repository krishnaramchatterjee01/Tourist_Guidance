# CTDMS Phase 5 — Migration `010` & Scoped Rollback Plan (`BLK-02` / `GAP-S6-01`)

**Migration Artifact:** `backend/database/migrations/010_ctdms_cache_invalidation_outbox.sql`  
**Rollback Artifact:** `backend/database/rollbacks/phase-05/010_ctdms_cache_invalidation_outbox_rollback.sql`  
**Current Application Status:**  
- Applied cleanly to **isolated DB `explore_india_phase5_test`** (`schema_migrations` = 10 versions `001..010`).  
- **NOT applied to live `explore_india`** (`schema_migrations` strictly remains 9 versions `001..009`, awaiting explicit owner approval).

---

## 1. Migration `010` Summary

- Creates InnoDB table `cache_invalidation_outbox` with zero foreign-key locks on existing catalog tables (no risk to `states`, `districts`, `tourist_places`, `accommodations`, `images`, or `entity_images`).
- Enforces idempotency and polling speed via:
  - `UNIQUE KEY uk_outbox_event_id (event_id)`
  - `UNIQUE KEY uk_outbox_operation_id (operation_id)`
  - `KEY idx_outbox_poll (delivery_status, next_retry_at, id)`
  - `KEY idx_outbox_db_created (target_database, created_at)`
  - `KEY idx_outbox_expires (delivery_status, expires_at)`

---

## 2. Live Execution Window Requirements (When Approved)

1. Take fresh logical backup of live `explore_india` immediately before applying Migration `010` (`explore_migrator` credentials).
2. Confirm `SELECT DATABASE() = 'explore_india'`.
3. Execute `010_ctdms_cache_invalidation_outbox.sql` via `backend/database/migrations/migrate.js` (zero `USE explore_india;` hardcoded statements).
4. Grant privileges from updated `backend/database/security/phase05_privilege_separation.template.sql`:
   - `explore_api_runtime`: `SELECT` ONLY on `explore_india.cache_invalidation_outbox`
   - `explore_cims_admin`: `SELECT, INSERT, UPDATE, DELETE` on `explore_india.cache_invalidation_outbox`
   - `explore_ctdms_importer`: `SELECT, INSERT, UPDATE` on `explore_india.cache_invalidation_outbox` (plus `SELECT` on `image_jobs` and `DELETE` strictly on `tourist_place_accommodations` & `tourist_place_sources`)
   - `explore_ctdms_rollback`: `SELECT, INSERT, UPDATE` on `explore_india.cache_invalidation_outbox`

---

## 3. Clean Scoped Rollback Procedure

To revert Migration `010` cleanly without touching any catalog or CIMS rows:
1. Drain or confirm no active writes in `cache_invalidation_outbox` (`SELECT COUNT(*) FROM cache_invalidation_outbox WHERE delivery_status = 'pending'`).
2. Execute `backend/database/rollbacks/phase-05/010_ctdms_cache_invalidation_outbox_rollback.sql`:
   - `DROP TABLE IF EXISTS cache_invalidation_outbox;`
   - `DELETE FROM schema_migrations WHERE version = '010_ctdms_cache_invalidation_outbox.sql';`
3. Verify `schema_migrations` count returns to `9` and catalog counts remain intact (`hasOutboxTable()` gracefully degrades back to pre-010 filesystem handoffs).
