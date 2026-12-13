# CTDMS Phase 1A — Security, Reliability & Scalability Audit

## 1. Security & Access Controls
- **Read-Only MCP User (`mcp_readonly@127.0.0.1`):** Verified via `SHOW GRANTS FOR CURRENT_USER();` — holds ONLY `USAGE` + `SELECT ON explore_india.*`.
- **SQL Injection Protection:** Models (`State.js`, `District.js`, `Place.js`) use `mysql2/promise` parameterized queries (`?`).
- **API & Admin Protection:** `helmet` (`contentSecurityPolicy: false`), strict CORS allowlist (`app.js` L24–44), `express-rate-limit` (`apiLimiter`: `1000/15m`; `reportFailureLimiter`: `120/15m`; `adminLoginLimiter`: `5/15m`), HMAC-SHA256 admin session cookies + CSRF validation + bounded revocation `Map` (`adminAuth.js`), SSRF `urlSecurity.js`, and safe `errorHandler.js` (no stack traces outside `NODE_ENV=development`).

## 2. Findings
- **FIND-SEC-01 (Medium — CSP Disabled in Helmet & Unbounded Pool `queueLimit`):**
  - **Affected component:** `backend/src/app.js` L18–21, `backend/src/config/db.js` L8–21
  - **Evidence reference:** `app.js` (`contentSecurityPolicy: false`), `db.js` (`connectionLimit: 15`, `queueLimit: 0`, no explicit connect/query timeout)
  - **Current observed behavior:** Content Security Policy is disabled at Express layer, and `mysql2` pool allows unlimited queued requests (`queueLimit: 0`) against 15 connections.
  - **Severity:** Medium
  - **Potential impact:** Under DB slowdowns or traffic spikes, queued requests can accumulate indefinitely in Node memory before failing.
  - **Verification status:** Verified via source code inspection.
  - **Relevant limitations:** Single-node local server; no production load test performed.

- **FIND-SCALE-01 (High — Nationwide Scaling Bottlenecks on Listing, Search & CIMS):**
  - **Affected component:** `DistrictModel.getAttractionsFiltered`, `entity_images`, `accommodations`
  - **Evidence reference:** `EXPLAIN FORMAT=JSON` (`query_cost: 17,603.99`, `725M` join read estimate on 78 rows), `456 KB` unpaginated `/places` response, `0` HTTP/app caching
  - **Current observed behavior:** Unpaginated `SELECT p.*`, per-request `SHOW COLUMNS`, unindexed `LIKE '%...%'` filters, and dual `entity_images` joins will compound latency as `tourist_places` scales from `297` to `10,000+` nationwide.
  - **Severity:** High
  - **Potential impact:** High tail latency and memory pressure across multi-district traffic.
  - **Verification status:** Verified via `EXPLAIN` + baseline measurements + code audit; future nationwide load impact is an architectural projection.
  - **Relevant limitations:** Local MySQL `innodb_buffer_pool_size` is `128 MB`; local timings (`12–63 ms`) reflect current small dataset size.
