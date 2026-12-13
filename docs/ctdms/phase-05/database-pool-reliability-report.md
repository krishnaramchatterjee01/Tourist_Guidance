# CTDMS Phase 5 — Database Connection Pool & Reliability Report (`REC-07`)

**Modules:** `backend/src/config/db.js`, `backend/src/middleware/errorHandler.js`, `backend/src/middleware/requestLogger.js`, `backend/src/models/*`

## 1. MySQL Pool Configuration Hardening

| Parameter | Baseline (`db.js`) | Phase 5 Default | Configurable Bounds |
|---|---:|---:|---|
| `connectionLimit` | `15` | **`20`** | `DB_POOL_LIMIT` (`2..100`) |
| `maxIdle` | `10` | **`10`** | `DB_POOL_MAX_IDLE` (`1..connectionLimit`) |
| `idleTimeout` | `60000 ms` | **`60000 ms`** | `DB_IDLE_TIMEOUT_MS` (`1000..300000`) |
| `queueLimit` | **`0` (unbounded!)** | **`100` (bounded)** | `DB_QUEUE_LIMIT` (`1..1000`) |
| `connectTimeout` | unset | **`5000 ms`** | `DB_CONNECT_TIMEOUT_MS` (`500..30000`) |
| `queryTimeoutMs` | unset | **`8000 ms`** | `DB_QUERY_TIMEOUT_MS` (`50..60000`) |

## 2. Query Timeout & Server Execution Caveat

- `queryWithTimeout(sql, params)` BOTH supplies `{ timeout: timeoutMs }` to `mysql2` AND prepends MySQL server optimizer hint `/*+ MAX_EXECUTION_TIME(<ms>) */` on top-level `SELECT` statements (`applyMaxExecutionTimeHint`), ensuring runaway read queries terminate server-side inside MySQL 8.0.46 rather than merely timing out in the Node client timer.
- Tested directly against `explore_india_phase5_test` in `ctdmsPhase5IsolatedDb.test.js` Scenario **44** (`SELECT SLEEP(1)` with `timeoutMs: 30`) and Scenario **45** (`queueLimit: 1` overflow -> `'Queue limit reached'`).

## 3. Graceful HTTP `503` Overload Handling & Structured Logging

- `errorHandler.js` maps `ECONNREFUSED`, `PROTOCOL_CONNECTION_LOST`, `PROTOCOL_SEQUENCE_TIMEOUT`, `POOL_ENQUEUELIMIT`, `Queue limit reached`, `ER_QUERY_TIMEOUT` (`errno 3024`), `ER_QUERY_INTERRUPTED` (`errno 1317`), and `ER_CON_COUNT_ERROR` (`errno 1040`) to **`HTTP 503 Service Unavailable`** with `Retry-After: 5`, `Cache-Control: no-store`, sanitized JSON `{ success: false, code: 'SERVICE_UNAVAILABLE', ... }`, and zero stack/SQL leakage in non-dev mode (`ctdmsPhase5Unit.test.js` Scenario **24**).
- `requestLogger.js` emits structured JSON access logs (`timestamp`, `requestId`, `method`, `path`, `status`, `durationMs`, `cacheStatus`) and sets `X-Request-Id` while stripping query strings and omitting credentials/headers (Scenario **49**).
