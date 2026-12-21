# Task E2 Secure TLS Connection Remediation Proposal (Option 1)

**Current Verdict:** `BATCH_01_PHASE2_INTEGRATION_BLOCKED`  
**Stage 4 Status Preserved:** `STAGE_04_VERIFICATION_DEFERRED`  
**Requested Scope:** Approval to implement and unit-test the bounded TLS-verified, leaf-pinned read-only `mcp_readonly` connection mechanism before retrying Task E2–E3.

---

## 1. Offline Investigation Findings
1. **`mysql-readonly` MCP Configuration & Transport:**
   - User MCP config (`C:\Users\krish\.gemini\config\mcp_config.json`) is outside the workspace (`EPERM` under workspace sandbox; unmodified).
   - The previous Task E2 session proved `mysql-readonly` MCP connects plaintext (`Ssl_cipher = ""`, `Ssl_version = ""`, `Ssl_verify_mode = "0"`, `Ssl_verify_depth = "0"`).
   - Furthermore, as documented in [publicDatabaseTls.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/config/publicDatabaseTls.js#L4-L5), MySQL 8.0.46's locally generated server certificate carries `CN=MySQL_Server_8.0.46_Auto_Generated_Server_Certificate` (not `127.0.0.1`), so standard MySQL MCP clients either disable verification or fail hostname verification unless explicit SNI binding + leaf `fingerprint256` pinning is performed.
2. **Existing Trusted Certificate Provenance Verified Offline (`backend/.env`):**
   - `DB_TLS_CA_BASE64`: `CN=MySQL_Server_8.0.46_Auto_Generated_CA_Certificate`, `ca: true`, `Nov 16 05:16:41 2026 GMT` to `Nov 13 05:16:41 2036 GMT`, SHA-256 fingerprint `0A:2F:53:24:65:1F:DC:F9:FA:C2:46:6B:13:9E:B0:2A:E3:13:EA:0D:10:B6:7E:0C:D2:0B:D1:60:44:3C:79:F9`.
   - `DB_TLS_SERVER_CERT_BASE64`: `CN=MySQL_Server_8.0.46_Auto_Generated_Server_Certificate`, `ca: false`, `checkIssued(ca) = true`, `verify(ca.publicKey) = true`, `Nov 16 05:16:41 2026 GMT` to `Nov 13 05:16:41 2036 GMT`, SHA-256 fingerprint `22:83:37:6F:56:6B:C8:2F:6A:C2:8F:85:0E:E4:C9:49:F5:FD:F1:F5:2C:C3:E8:F4:F6:73:3B:A0:65:F9:81:9A`.
   - Zero private keys or passwords inspected or exposed.
3. **`databasePolicy.js` Gap Analysis:**
   - [databasePolicy.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/config/databasePolicy.js#L6-L101) allows only `public_api` (`explore_api_runtime`) and `cims_worker` (`explore_cims_admin`) on `LIVE_RUNTIME`, and applies `publicDatabaseTls(target)` only when `role === 'public_api'`. It does not yet support a dedicated read-only audit role for `mcp_readonly@127.0.0.1`.

---

## 2. Proposed Bounded Remediation (Awaiting Explicit Owner Approval)

### Proposed Files to Create / Modify (Zero Changes Applied Yet)
1. **`backend/src/config/databasePolicy.js` (minimal additive change):**
   - Add `readonly_audit: 'mcp_readonly'` to `profiles[LIVE]` **strictly** inside `validateConnection` (NOT exposed to `runtimeProfile`, so `server.js` / `db.js` runtime pools remain 100% unchanged and can never select `mcp_readonly`).
   - Update `transport(target)` so `target.environment === LIVE && (target.role === 'public_api' || target.role === 'readonly_audit')` enforces `publicDatabaseTls(target)`.
   - Zero modifications to `explore_api_runtime`, `explore_cims_admin`, `publicDatabaseTls.js`, `dbSafety.js`, `.env`, MySQL accounts, grants, or certificates.
2. **`backend/scripts/ctdmsReadOnlyReconcile.js` (new dedicated Task E2–E4 runner):**
   - **Identity & TLS Pinning:** Connects via `openVerifiedConnection` using:
     - `environment: 'LIVE_RUNTIME'`, `role: 'readonly_audit'`, `host: '127.0.0.1'`, `port: 3306`, `database: 'explore_india'`, `user: 'mcp_readonly'`
     - `serverUuid`: `'e76d96f5-e17c-11f1-9830-7deb24ee4072'`, `dataDirectory`: `'C:/ProgramData/MySQL/MySQL Server 8.0/Data'`
     - Pinned CA + leaf cert from `backend/.env` (`DB_TLS_CA_BASE64`, `DB_TLS_SERVER_CERT_BASE64`) with `rejectUnauthorized: true`, `verifyIdentity: true`, `minVersion: 'TLSv1.2'`, un-resumed session check (`!socket.isSessionReused()`), and exact leaf `fingerprint256` verification.
   - **Credential Handling:** Reads `MCP_READONLY_DB_PASSWORD` exclusively from process environment at execution time (never stored in `.env`, git, or logs, and never requested in plaintext in chat). Owner can inject it cleanly in the authorized Windows PowerShell session or credential helper when running Task E2–E3.
   - **Defense-in-Depth Read-Only Guard:**
     1. Asserts `SHOW GRANTS FOR CURRENT_USER()` matches `USAGE ON *.*` and `SELECT ON explore_india.*` only.
     2. Verifies `SHOW SESSION STATUS LIKE 'Ssl_%'` confirms active `TLSv1.2`/`TLSv1.3` cipher.
     3. Executes `SET SESSION TRANSACTION READ ONLY`.
     4. Wraps `conn.query` with an explicit read-only SQL allowlist (`SELECT` / `SHOW` only; rejects DML/DDL/procedure calls/file exports).
     5. Runs only Task E2–E3 inspection queries and writes non-secret reconciliation results + E4 plan cleanly into `batch-01-final-integration/`.
3. **`backend/tests/unit/readonlyTlsPolicy.test.js` (Requirement-Based Verification Plan):**
   - Pure offline unit tests before any live connection:
     - Rejects missing/malformed `DB_TLS_CA_BASE64` / `DB_TLS_SERVER_CERT_BASE64` (`0` socket dial attempts).
     - Rejects wrong leaf fingerprint, expired/untrusted CA, TLS < 1.2, resumed TLS session, wrong `@@server_uuid`, wrong `@@datadir`, wrong `CURRENT_USER()`, and non-readonly grants.
     - Confirms `runtimeProfile('public_api')` and `runtimeProfile('cims_worker')` continue enforcing `explore_api_runtime` / `explore_cims_admin` untouched and cannot select `readonly_audit`.
     - Confirms `ctdmsReadOnlyReconcile.js` query guard rejects `INSERT`/`UPDATE`/`DELETE`/`ALTER`/`DROP`/`GRANT` and sets `SESSION TRANSACTION READ ONLY`.
4. **Live E2 Re-Verification After Offline Tests Pass:**
   - Execute only E2 identity + grants + `Ssl_cipher`/`Ssl_version` + leaf fingerprint check first; proceed to E3–E4 only if every E2 assertion passes.
