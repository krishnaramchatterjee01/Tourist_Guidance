# Security Remediation Summary (`A1–A6`)

**Status:** `OFFLINE_CORRECTED` (`AWAITING_INDEPENDENT_DELTA_ACCEPTANCE`, live verification `AWAITING_FRESH_RECONCILIATION`)

- **`A1` Pre-Auth Pinning:** `publicDatabaseTls.js` enforces `fingerprint256`, constant-time `raw` DER match, CA chain, `!isSessionReused()`, `TLSv1.2+`, and `127.0.0.1:3306` in `options.ssl.checkServerIdentity` and `PreAuthPinnedConnection.startTLS` prior to `sendCredentials()`.
- **`A2` Immutable `readonly_audit` Boundary:** `openReadonlyAuditConnection` in `databasePolicy.js` is bound solely to frozen `READONLY_AUDIT_SQL_TEMPLATES` (`ctdmsReadOnlyReconcile.js` re-exports the single registry), initializes `SESSION_READ_ONLY_SQL` automatically on open, enforces pre-auth verification unconditionally, and rejects caller bypass options (`allowedTemplates`, `sessionInitSql`, `requirePreAuthVerification`).
- **`A3` Strict Grant & Role Validation:** `assertStrictlyReadOnlyGrants` rejects malformed/multi-column/duplicate rows and enforces exact anchored `USAGE ON *.*` + `SELECT ON explore_india.*`. `verifyTaskE2SecurityGate` enforces `CURRENT_ROLE() === 'NONE'`, empty `mandatory_roles`, `activate_all_roles_on_login === 0`, positive `connection_id`, exact `login`, and complete `E2_SSL_STATUS` evidence.
- **`A4` Safe Lease Socket Termination:** `leaseConnection` preserves `destroy()` after failed `end()` on exclusive unpooled connections while blocking stale `destroy()` calls after `release()` on pooled connections.
- **`A5` & `A6` Sanitized Error Codes & Key Order:** Emits fixed sanitized diagnostic messages only; `assertSafeReadOnlySql` validates `registeredTemplateKey` prior to permitting `SET SESSION TRANSACTION READ ONLY`.
