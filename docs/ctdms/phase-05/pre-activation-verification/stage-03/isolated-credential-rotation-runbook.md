# Isolated Test Credential Exposure & Rotation Runbook

**Status:** **EXECUTED & VERIFIED** (`2026-12-14`) — All three isolated MySQL account passwords rotated, old passwords rejected (`ER_ACCESS_DENIED_ERROR`), new credentials stored strictly in gitignored `backend/.env.test.local`, and full regressions passing.

---

## 1. Historical Exposure Summary (Audit Confirmed & Mitigated)
Three test-only MySQL accounts scoped exclusively to isolated test schemas previously retained fallback password literals in prior Git commits pushed to `origin/mcp-and-ctdims-integration`:

1. **`phase5_test_user@127.0.0.1`** (`explore_india_phase5_test` only; live `explore_india` access verified `ER_TABLEACCESS_DENIED_ERROR`):
   - Exposed in prior commits: `2e5897e`, `36a26a0`, `1ae123b`, `4a45de7`.
   - Active status on MySQL: **ROTATED & VERIFIED** (`2026-12-14`, old password returns `ER_ACCESS_DENIED_ERROR`, `errno=1045`, `User_attributes=null`).
2. **`ctdms_phase4_test@127.0.0.1`** (`explore_india_phase4_test` only; live `explore_india` access verified `ER_TABLEACCESS_DENIED_ERROR`):
   - Exposed in prior Phase 4 commits in `backend/src/ctdms/dbSafety.js`.
   - Active status on MySQL: **ROTATED & VERIFIED** (`2026-12-14`, old password returns `ER_ACCESS_DENIED_ERROR`, `errno=1045`, `User_attributes=null`).
3. **`cims_test_user@127.0.0.1`** (`explore_india_cims_test` only; live `explore_india` access verified `ER_TABLEACCESS_DENIED_ERROR`):
   - Exposed in prior Phase 1–2 commits in `backend/tests/helpers/isolatedDb.js` and legacy CIMS specs.
   - Active status on MySQL: **ROTATED & VERIFIED** (`2026-12-14`, old password returns `ER_ACCESS_DENIED_ERROR`, `errno=1045`, `User_attributes=null`).

> **Git History Rule:** Do **not** rewrite public/shared Git history (`git push --force`) unless separately authorized. Historical exposure remains documented accurately while all previously exposed passwords have been invalidated on MySQL and all code fallbacks have been removed from the repository.

---

## 2. Owner-Approved Rotation Procedure

1. **Generate Strong Replacement Credentials (in memory / secure generator, never echoed to terminal logs or Git):**
   - Generate 3 independent 32-byte random passwords (e.g. Node `crypto.randomBytes(24).toString('base64url')`).
2. **Store Replacements Strictly in Gitignored Local Test Configuration:**
   - Write to `backend/.env.test.local` (covered by `.gitignore` pattern `.env.*`) containing ONLY:
     - `PHASE5_TEST_DB_PASSWORD=<rotated_phase5_password>`
     - `CTDMS_PHASE4_DB_PASSWORD=<rotated_phase4_password>`
     - `CIMS_TEST_DB_PASSWORD=<rotated_cims_password>`
   - Restrict host OS file ACLs (`icacls` read-only for current user / administrators; never track in Git or commit).
   - Never touch `backend/.env` or live `explore_india` accounts.
3. **Execute Non-Disruptive MySQL Password Rotation (Using Privileged Local Admin Session):**
   ```sql
   ALTER USER 'phase5_test_user'@'127.0.0.1' IDENTIFIED BY '<rotated_phase5_password>';
   ALTER USER 'ctdms_phase4_test'@'127.0.0.1' IDENTIFIED BY '<rotated_phase4_password>';
   ALTER USER 'cims_test_user'@'127.0.0.1' IDENTIFIED BY '<rotated_cims_password>';
   FLUSH PRIVILEGES;
   ```
   *(Preserves existing schema-scoped grants on `explore_india_phase5_test.*`, `explore_india_phase4_test.*`, and `explore_india_cims_test.*` without modifying `explore_india`.)*
4. **Verify Old Credentials Invalidate & New Credentials Isolate Properly:**
   - Confirm authentication with each historical exposed password **fails** (`ER_ACCESS_DENIED_ERROR`).
   - Confirm each rotated credential authenticates cleanly against its respective isolated schema (`SELECT DATABASE(), CURRENT_USER()`).
   - Confirm `SELECT COUNT(*) FROM explore_india.states` fails with `ER_TABLEACCESS_DENIED_ERROR` on all 3 accounts.
   - Re-run full `npm --prefix backend test` loading `backend/.env.test.local` into process environment without printing any credential values.
