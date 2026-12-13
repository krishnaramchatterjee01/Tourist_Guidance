# CTDMS Phase 5 — Configuration & Rollback Guide

## 1. Runtime Environment Controls

| Variable | Default | Purpose | Emergency Mitigation / Safe Fallback |
|---|---|---|---|
| `ENABLE_READ_CACHE` | `true` (outside `NODE_ENV=test`) | Enables/disables bounded in-process `readCache` | Set `ENABLE_READ_CACHE=false` to bypass cache instantly |
| `READ_CACHE_MAX_ENTRIES` | `500` | Maximum cached entries before LRU eviction | Lower to constrain memory further |
| `READ_CACHE_MAX_BYTES` | `26214400` (`25 MiB`) | Total serialized payload byte cap | Lower for tight container RAM |
| `READ_CACHE_MAX_ENTRY_BYTES` | `2097152` (`2 MiB`) | Single-entry safety ceiling | Prevents oversized list bloat |
| `CSP_MODE` | `enforce` | `'enforce' | 'report-only' | 'off'` | Switch to `report-only` or `off` immediately if a new host is missed |
| `CSP_EXTRA_IMG_ORIGINS` | `""` | Comma-separated additional `https://` image hosts | Add newly approved HTTPS CDN origins without code edits |
| `CSP_UPGRADE_INSECURE_REQUESTS` | unset (`false`) | Set `'true'` strictly on HTTPS production terminators | Keep unset on `http://localhost` development |
| `DB_POOL_LIMIT` | `20` | Pool `connectionLimit` (`2..100`) | Tune within MySQL `max_connections` |
| `DB_QUEUE_LIMIT` | `100` | Bounded wait queue (`1..1000`) | Prevents unbounded heap growth on saturation |
| `DB_CONNECT_TIMEOUT_MS` | `5000` | TCP/MySQL connect timeout | Bounds unresponsive DB dial |
| `DB_QUERY_TIMEOUT_MS` | `8000` | Client timer + `MAX_EXECUTION_TIME` ceiling | Bounds runaway SELECT execution |
| `RETRY_AFTER_SECONDS` | `5` | `Retry-After` header sent with HTTP `503` overload responses | Increase during DB recovery windows |
| `DISABLE_CTDMS_INVALIDATION_POLLER` | unset (`false`) | Disables background `invalidationConsumer` file poll in `server.js` | Set `'true'` when running read-only API replicas separately |
| `CTDMS_INVALIDATION_DIR` | `<artifactDir>/invalidation-handoff` | Custom CTDMS cross-process event queue folder | Align with CLI `--artifact-dir` when applicable |

## 2. Database & Application Rollback Steps

- **Database State:** Zero DDL migrations and zero live writes occurred during Phase 5. Live database `explore_india` remains identical to pre-Phase 5 snapshot `backend/database/backups/explore_india_pre_phase05_20261213.sql` (`5,995,953` bytes, SHA-256 `a9a10921ede4fd5adacbb59e12df80f56b069460dea5b209de14569aa2561c3c`).
- **Application Code:** All changes remain uncommitted on branch `mcp-and-ctdims-integration`. Runtime features degrade safely via `ENABLE_READ_CACHE=false` and `CSP_MODE=report-only` (or `off`), and source files can be selectively reverted with `git checkout` only upon explicit project owner direction.
