# CTDMS Phase 2 — Security & Reliability Architecture

## 1. MySQL Connection Pool & Timeout Governance (`REC-07`)
Current [db.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/config/db.js) uses `connectionLimit: 15`, `maxIdle: 10`, `idleTimeout: 60000`, **`queueLimit: 0`** (unbounded), and no explicit connection or query timeouts.
- **Phase 5 Proposed Pool Configuration:**
  - `connectionLimit: 20` (configurable via env, well below MySQL `max_connections = 151` across runtime + admin + workers)
  - `queueLimit: 100` (fail fast instead of unbounded heap queueing under saturation!)
  - `connectTimeout: 5000` (5s TCP/MySQL handshake timeout)
  - **Query Timeout & Server Execution Caveat:** Apply `timeout` option per query (e.g. `8000 ms` on search/listing queries) AND prepend `/*+ MAX_EXECUTION_TIME(8000) */` optimizer hint on heavy MySQL `SELECT`s — explicitly recognizing that a JS client `timeout` alone does NOT cancel a running MySQL server thread unless `MAX_EXECUTION_TIME` or explicit `KILL QUERY` handles it!
  - **Controlled Overload Response:** Map `PROTOCOL_SEQUENCE_TIMEOUT`, pool queue overflow (`Pool queue limit reached`), and `ECONNREFUSED` in `errorHandler.js` cleanly to `HTTP 503 Service Unavailable` with `Retry-After` header and safe sanitized message.

## 2. Database Privilege Separation (Decision 3 — Non-Executable Matrix)
| Role Account | Scope & Tables | Allowed Privileges | Prohibited |
|---|---|---|---|
| `explore_api_runtime` | Public REST API (`GET` + `/images/report-failure`) | `SELECT` on catalog/CIMS tables; `INSERT/UPDATE` strictly on `image_verification_logs`, `image_jobs`, and `images` failure-tracking counters | `DELETE`, DDL, `tourist_places`/`districts` writes |
| `explore_cims_admin` | `/api/admin/images/*` | Catalog `SELECT`; `INSERT/UPDATE` on `images`, `entity_images`, `image_quality_assessments`, `image_replacement_history`, `image_verification_logs` | DDL, `tourist_places` core edits |
| `explore_ctdms_importer` | Offline CLI CTDMS importer | Transactional `SELECT/INSERT/UPDATE` on catalog, accommodations, links, sources, and CIMS staging tables | `DROP`, `ALTER`, `GRANT`, `SUPER` |
| `explore_migrator` | Schema migrations (`006+`) | Schema DDL + `schema_migrations` | Runtime API usage |
| `mcp_readonly` | MCP auditing (already live) | `USAGE` + `SELECT ON explore_india.*` | All writes & DDL |

## 3. Helmet Content Security Policy & CORS Design (Decision 4)
Empirical DB origin inventory (`images.display_url` + `accommodations.image_url` + `index.html`) dictates exact CSP directives (`helmet@^8.0.0`):
- **`default-src`**: `'self'`
- **`script-src`**: `'self'`
- **`style-src`**: `'self' 'unsafe-inline' https://fonts.googleapis.com` *(review inline styles before removing `'unsafe-inline'`)*
- **`font-src`**: `'self' https://fonts.gstatic.com`
- **`img-src`**: `'self' data: https://upload.wikimedia.org https://thumb.wikimedia.org https://live.staticflickr.com https://pd.w.org https://wbcadc.com https://www.kushalpalli.in https://ajodhyaflametree.com` *(strictly HTTPS vetted origins; `accommodations.image_url` hosts explicitly listed and reviewed before adding new commercial hosts)*
- **`media-src`**: `'self'` *(covers hero MP4 video `explore-india-hero-v5-zoom-clouds.mp4`)*
- **`connect-src`**: `'self'`
- **Rollout Plan:** Deploy with `reportOnly: true` first during Phase 5 browser QA (Chrome DevTools console check across Home, District, SpotDetail, Admin) -> switch to enforcing `reportOnly: false` only with zero legitimate violations.
- **Preserved Protections:** Keep existing `CORS` allowlist (`app.js`), `express-rate-limit` tiers (`apiLimiter`, `reportFailureLimiter`, `adminLoginLimiter`), HMAC-SHA256 session cookies + CSRF validation (`adminAuth.js`), and `urlSecurity.js` SSRF hostname blocklist (`127.0.0.1`, private CIDRs, `https:` only).

## 4. Structured Observability, Backups & Recovery
- Enhance `requestLogger.js` with structured JSON access fields (`requestId`, `method`, `path`, `status`, `durationMs`, `cacheHit`) — never logging secrets, cookies, or DB credentials.
- Automated pre-migration/pre-import `mysqldump --single-transaction` backups + JSON pre-image snapshots verified by file size & checksum prior to any DB write.
