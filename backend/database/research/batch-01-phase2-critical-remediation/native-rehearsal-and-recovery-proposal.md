# Native Isolated Rehearsal & Restorable Backup Authorization Proposal (Section 10)

**Status:** `AWAITING_NATIVE_VERIFICATION` & Explicit Owner Authorization  
**Live Database Safety:** Strictly isolated target (`explore_india_*test*`) only; ZERO writes to live `explore_india`.  
**Preconditions:**
1. Codex independent acceptance of offline delta remediation (`BATCH_01_PHASE2_OFFLINE_REMEDIATION_AWAITING_DELTA_ACCEPTANCE` -> accepted).
2. Fresh owner-run read-only reconciliation (`Section 6`) with upgraded `ctdmsReadOnlyReconcile.js`.
3. Owner decision on protected legacy anchors `[34, 35, 3, 2]` (`Section 7`).

---

## 1. Bounded Native Rehearsal Scope (`MySQL 8.0.46 InnoDB`)
1. Mirror schema `001–009` (+ optionally staged `010` rehearsal branch) onto an authorized isolated MySQL 8.0.46 test instance/schema.
2. Seed full live baseline preimages captured from fresh E3 reconciliation (12 existing anchors, real `source_id` strings on `ID 34` and `ID 35`, active CIMS mappings, and synthetic populated stay links/citations with specific PK IDs).
3. Verify native MySQL `utf8mb4_0900_ai_ci` / `utf8mb4_unicode_ci` collation behavior against `normalizeCollationKey()` (`C3`), including diacritics and edge ligatures.
4. Execute `applyApprovedPlan()` forward pass -> verify zero unauthorized field clears (`C4`), zero unapproved child drops (`C2`), Gorumara/Jaldapara/Chapramari safety locks (`C1`), and Darjeeling/Purulia compatibility (`Section 5`).
5. Execute concurrent contention & commit-ambiguity tests (`B2`, `B3`, `B5`), then `executeScopedRollback()`:
   - Confirm `FOR UPDATE` locking and district advisory lock serialization under native InnoDB.
   - Confirm child PK `id` restoration (`B1`) on `tourist_place_accommodations` and `tourist_place_sources`.
   - Confirm `CTDMS_ROLLBACK_OVERRIDE_DENIED` on bare `forceStale: true`, `CTDMS_ROLLBACK_STALE_CONFLICT` on single non-core field modification, `CTDMS_ROLLBACK_ALREADY_RESTORED` on 2nd rollback, and `staleOverrideApproval` recovery.
6. Verify full logical backup & restore cycle using `resolveMysqldumpBinary()` (`--single-transaction --routines --triggers`), SHA-256 verification, and byte/row restore parity on isolated schema.
