# CTDMS Phase 5 — Database Pool & Fault-Injection Reliability Verification (`Stage 8`)

**Verification Target:** `backend/src/config/db.js`, `backend/src/middleware/errorHandler.js`, MySQL `8.0.46` (`explore_india_phase5_test` via `phase5_test_user@127.0.0.1`).

---

## 1. Empirical Fault-Injection & Recovery Results (`scratch/phase5_stage6_to_9_verify.mjs`)

Exercised live Express HTTP server mounting real `errorHandler` against isolated pool/connection faults, followed immediately by a healthy query on `getPool()`:

| Fault Scenario | Injected Condition | HTTP Status | `Retry-After` | Response Body / Behavior | Verdict |
|---|---|---:|---:|---|---|
| **Pool Queue Exhaustion** | `mysql.createPool({ connectionLimit: 1, queueLimit: 1 })` saturated concurrently | **`503`** | **`5`** | `{"success":false,"code":"SERVICE_UNAVAILABLE","retryAfterSeconds":5,"message":"Database service is temporarily busy or unavailable. Please retry shortly."}` | **PASS** |
| **Connection Refused** | `mysql.createConnection({ port: 3999, connectTimeout: 500 })` (`ECONNREFUSED`) | **`503`** | **`5`** | Sanitized `SERVICE_UNAVAILABLE` payload, zero stack/credential leak | **PASS** |
| **Server-Side Query Timeout** | `queryWithTimeout('SELECT SLEEP(1) AS s', [], { timeoutMs: 25 })` (applies MySQL `/*+ MAX_EXECUTION_TIME(25) */` + `mysql2` timeout) | **`503`** | **`5`** | Aborted cleanly without tying up worker thread | **PASS** |
| **Immediate Post-Fault Recovery** | Subsequent request executing `SELECT 1 AS recovered` on `getPool()` | **`200`** | N/A | Clean `{ "success": true, "ok": { "recovered": 1 } }` | **PASS** |

---

## 2. Live MySQL Connection Budget Inspection

- Queried `SHOW VARIABLES LIKE 'max_connections'` on MySQL `8.0.46`: **`mysqlMaxConnections = 151`**.
- Compared against `getPoolConfig()` (`db.js:12-36`):
  - `connectionLimit = 20` (clamped `2..100` via `DB_POOL_LIMIT`) -> **13.2% of `151`** for a single Express worker instance.
  - `queueLimit = 100` (bounded; replaces earlier unbounded `0`).
  - `connectTimeout = 5000 ms`, `queryTimeoutMs = 8000 ms`.
- If running multiple backend workers later, total `workers * DB_POOL_LIMIT + CIMS worker + CTDMS CLI + MCP` must remain comfortably below `max_connections = 151`.

---

## 3. Verdict

- **Result:** **VERIFIED** (`503 SERVICE_UNAVAILABLE` + `Retry-After: 5` + sanitized payload + server-side timeout + immediate healthy pool recovery empirically confirmed).
