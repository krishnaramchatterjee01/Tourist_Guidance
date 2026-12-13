# CTDMS Phase 5 — CIMS & Admin Mutation Cache Invalidation Report (`Stage 10`)

**Modules:** `backend/src/cache/cimsInvalidation.js`, `backend/src/services/images/imageVerifier.js`, `backend/src/services/images/imageRecovery.js`, `backend/src/services/images/imageCollector.js`

## 1. Post-Commit Mutation Hook Inventory

Cache invalidation runs strictly **after successful database commit/update** (rollback or failed paths never purge healthy caches):

| Service & Entrypoint | Trigger Timing | Invalidation Helper Called | Scope Invalidated |
|---|---|---|---|
| `ImageVerifier.verifyImage` | After `UPDATE images` persists verified/broken/backoff status | `invalidateCacheForImageId(imageId, { pool })` | Resolves active mapped `entity_images` entities (`state`, `district`, `tourist_place`) + `collections_and_featured`, `places_list`, `states_list` |
| `ImageRecoveryService.recoverEntityImage` (Backup Promoter) | Strictly after `await promoConn.commit()` | `invalidateCacheForCimsEntity(entityType, entityId, { pool })` | Specific `state` / `district` / `place` tags + parent `state` / `district` + collections |
| `ImageRecoveryService.recoverEntityImage` (Provider Replacement) | Strictly after `await writeConn.commit()` | `invalidateCacheForCimsEntity(entityType, entityId, { pool })` | Specific `state` / `district` / `place` tags + parent `state` / `district` + collections |
| `ImageCollectorService.collect*Pilot` (All 9 Pilot Sync Paths + WB Admin Sync) | Strictly after `await conn.commit()` | `invalidateCacheForState(stateSlug)` | All state, district list, district place, spot detail, and collection caches for target state |

## 2. Concurrency & Failure Guarantees

- **In-Flight Stampede Protection:** Calling `readCache.invalidateTags(...)` marks any concurrent matching `inFlight` loader `stale = true`, preventing pre-commit image data from being written after commit completes.
- **No-Op / Rollback Preservation Verified:** Scenarios **40, 41, and 42** in `ctdmsPhase5IsolatedDb.test.js` proved `verifyImage` purges the target place (`HIT -> MISS`), while failed `recoverEntityImage` (empty candidates) and failed `collectGenericStatePilot` keep unrelated Darjeeling caches warm (`X-Cache: HIT`).
