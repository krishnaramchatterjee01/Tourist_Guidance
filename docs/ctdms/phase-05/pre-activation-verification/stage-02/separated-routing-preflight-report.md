# Stage 2A — Separated Routing Preflight & Architecture Audit Report

**Branch:** `mcp-and-ctdims-integration`  
**Verified Pre-Stage-2 Git HEAD:** `1ae123b`  
**Live Database:** `explore_india` (strictly read-only; verified baseline parity)  
**Isolated Test Database:** `explore_india_phase5_test` (Migration `010` present)  

## 1. Key Routing & Security Gaps Discovered During Audit

1. **Vite Dev & Preview Proxy Misrouting ([vite.config.js](file:///c:/Desktop/coding/Tourist_guide%202.0/frontend/vite.config.js)):**
   - Previously configured only `'/api': { target: 'http://localhost:5000', changeOrigin: true }` in both `server.proxy` and `preview.proxy`.
   - With `public_api` running by safe default on port `5000` (`APP_ROLE=public_api`) and `cims_worker` isolated on `5001`, all `/api/admin/*` browser requests reached `public_api` and failed with `503 CIMS_SEPARATED_PROCESS_REQUIRED`.
2. **Dynamic Origin Resolution Gap in Admin Auth Middleware ([adminAuth.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/middleware/adminAuth.js)):**
   - `cimsWorker.js` and `app.js` checked `process.env.CIMS_FRONTEND_URL || process.env.FRONTEND_URL || env.FRONTEND_URL`, whereas `getAllowedOrigins(req)` in `adminAuth.js` only checked frozen `env.FRONTEND_URL`. Behind a same-origin proxy (`changeOrigin: true` rewriting `Host` while preserving `Origin`) using `CIMS_FRONTEND_URL` or custom non-3000 origins, login/CSRF origin checks needed live `process.env.CIMS_FRONTEND_URL` and `process.env.FRONTEND_URL` awareness without relying on spoofable `X-Forwarded-Host`.
3. **No Dedicated Production Reverse-Proxy Config Yet Defined in Repository:**
   - Repository root and app directories contain no `nginx.conf`, Caddyfile, Docker Compose, or API Gateway configuration. Production same-origin precedence (`/api/admin/*` -> `cims_worker` prior to `/api/*` -> `public_api`) must therefore be documented as an explicit deployment contract AND reproduced locally without Vite or `APP_ROLE=combined`.
4. **Mid-Session Expiry on Admin Mutation Actions ([AdminImages.jsx](file:///c:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/AdminImages.jsx)):**
   - `handleVerifyImage` and `handleSyncPilot` caught `403`/`401` only in follow-up background reloads; updated to immediately return to the Sign In screen with an explicit error banner when an admin mutation receives `401`/`403`.
5. **Multi-Replica Consumer Checkpoint Conflict ([invalidationConsumer.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cache/invalidationConsumer.js)):**
   - Observed empirically when two distinct `public_api` processes (`15081` & `15086`) pointed at a single shared handoff directory: `consumer-checkpoint.json` was overwritten by the first consumer so the second consumer skipped invalidation. Resolved by scoping test environments to distinct handoff directories AND adding optional `CTDMS_CONSUMER_ID` / `consumerId` checkpoint scoping (`consumer-checkpoint-<id>.json`).
