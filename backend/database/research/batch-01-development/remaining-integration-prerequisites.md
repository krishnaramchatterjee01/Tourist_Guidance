# Remaining Integration Prerequisites (Pre-Step 4 Gate Checklist)

Actual database integration remains **HOLD / UNAUTHORIZED** until all prerequisites below are satisfied:

1. **Independent Codex Verification of This Package:** Review `lepchakha` & `raymatang` edits in `alipurduar/alipurduar-destinations.json` plus the compatibility edits in `dryRunPlanner.js` and `spotDetailViewModel.js`.
2. **Deferred CTDMS Phase 5 Stage 4 & Schema/Migration Dependencies:**
   - **Stage 4 Status:** `STAGE_04_VERIFICATION_DEFERRED` must remain acknowledged (Environment D native outbox recovery verification deferred; do not claim full Stage 4 closure).
   - **Pending Migration `010_ctdms_cache_invalidation_outbox.sql`:** Live `explore_india` currently has Migrations `001`–`009`. Applying `batch-01` via `transactionalApplier.js` falls back cleanly if `hasOutboxTable()` returns false, OR requires Migration `010` approval if durable atomic transactional outbox invalidation is mandated before write traffic.
   - **Enriched Schema Verification:** Confirm target database supports all columns required by `PlaceModel`, `DistrictModel`, `CollectionModel`, `SearchModel` (`hasPublicAccessStatus: true`, `enrichedColumns: true`) so `informational_only` separation works at runtime without pre-enrichment gaps.
3. **Owner-Authorized Read-Only Target Reconciliation (`IDs 1–4, 33–36, 41–44`):**
   - Execute read-only live identity & slug check (especially legacy splits/aliases around `ID 3 jayanti-river-mahakal-cave`, `ID 34 murti-river` vs `chapramari-wildlife-sanctuary`, `ID 35 samsing` in Jalpaiguri vs `suntalekhola`/`rocky-island` in Kalimpong) and confirm actual DB count delta vs offline `83` estimate.
4. **Target-Bound Dry Run, Backup & Explicit Owner Approval:**
   - Run full DB backup (`mysqldump`), generate target-bound `planHash` from live pre-state, build `rollbackArtifact`, test rollback on isolated/disposable target first, and supply explicit `--confirm-approval --approval-hash <hash>`.
5. **CIMS Policy:** Keep all `53` CIMS candidates `staged_only_not_activated` (`0` uploads / image activations in Batch 01 Step 4 unless separately authorized alongside visual legal sign-off and ID 3 caterpillar replacement).
