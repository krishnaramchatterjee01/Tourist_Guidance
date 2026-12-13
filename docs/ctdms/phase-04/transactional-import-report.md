# CTDMS Phase 4 — Transactional Import Report (Stage 9)

- **Module:** [transactionalApplier.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/transactionalApplier.js)
- **Target Database:** `explore_india_phase4_test` (strictly isolated via `ctdms_phase4_test@127.0.0.1`)

## Verified Guarantees
1. **Approval & Baseline Integrity:** Re-computes exact deterministic `planHash`, validates `compositeInputChecksum`, acquires district-scoped MySQL advisory lock (`GET_LOCK`), and rejects drifted DB state (`CTDMS_STALE_DATABASE_BASELINE`).
2. **Transaction Safety & Concurrent Protection:**
   - Single `beginTransaction()` / `commit()` boundary per district execution.
   - Pre-commit referential check verifies `0` null state/district FKs and `0` hierarchy mismatches prior to `COMMIT`.
   - Concurrent `GET_LOCK` test rejected parallel apply cleanly with `CTDMS_CONCURRENT_EXECUTION_BLOCKED`.
   - Mid-transaction injected failure (`beforeCommitHook`) rolled back ALL synthetic `INSERT` and `UPDATE` mutations completely cleanly.
3. **Controlled Synthetic Insert + Update Execution:** Verified real DB `INSERT` (`1` destination + `1` accommodation + distance link + source citation) and real `UPDATE` (`1` enriched anchor row) on Bankura in `explore_india_phase4_test`, followed by repeat idempotency (`Added: 0, Updated: 0, Unchanged: 2`) and clean post-commit scoped rollback back to exact pre-test digest.
4. **No `INSERT IGNORE` / `REPLACE INTO`:** Parameterized SQL checked via `assertSafeSql()` prior to every write query.
