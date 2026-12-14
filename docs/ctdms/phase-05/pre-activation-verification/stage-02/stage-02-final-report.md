# Stage 2 Final Report — Separated Admin Routing & End-to-End Security Verification

**Final Status:** **`STAGE_02_SEPARATED_ADMIN_ROUTING_VERIFIED_AWAITING_OWNER_APPROVAL`**  
**Branch:** `mcp-and-ctdims-integration` (pre-Stage-2 HEAD: `1ae123b`)  
**Live Database (`explore_india`):** Strictly read-only, `EXACT_MATCH` before/after checksum parity (`0` live mutations)  
**Isolated Test Database (`explore_india_phase5_test`):** Clean (`297` places: `56` Purulia, `78` Darjeeling; `0` leftover Stage 2 probes or users)  

---

## 1. Executive Summary

Stage 2 resolved all separated Admin Dashboard routing gaps and empirically verified the full Admin Dashboard lifecycle in Chromium under separated `public_api` and `cims_worker` runtimes without `APP_ROLE=combined` fallbacks:

1. **Separated Proxy & Origin Precedence Fixed ([vite.config.js](file:///c:/Desktop/coding/Tourist_guide%202.0/frontend/vite.config.js), [adminAuth.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/middleware/adminAuth.js), [cimsWorker.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cimsWorker.js)):**
   - Routed `/api/admin` strictly before `/api` in Vite dev and preview proxies (`CIMS_API_PROXY_TARGET` -> `127.0.0.1:5001`, `PUBLIC_API_PROXY_TARGET` -> `127.0.0.1:5000`), keeping server proxy variables outside `VITE_*` client bundles.
   - Updated `getAllowedOrigins()` in `adminAuth.js` to evaluate live `process.env.CIMS_FRONTEND_URL` and `process.env.FRONTEND_URL` while ignoring spoofed proxy forwarding headers.
2. **Multi-Replica Checkpointing & Session Expiry UX ([invalidationConsumer.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cache/invalidationConsumer.js), [AdminImages.jsx](file:///c:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/AdminImages.jsx)):**
   - Added optional `CTDMS_CONSUMER_ID` checkpoint scoping (`consumer-checkpoint-<id>.json`) after reproducing shared-directory checkpoint contention between `15081` and `15086`.
   - Updated `handleVerifyImage` and `handleSyncPilot` in `AdminImages.jsx` to transition cleanly back to Sign-In upon `401`/`403` expiry without modifying UI layouts.
3. **Dev & Prod-Like Separated Browser Flows Verified (Playwright MCP):**
   - Verified Vite preview proxy topology (`15080`, `CSP_MODE=report-only`) and production-like same-origin edge gateway serving `frontend/dist` (`15085`, `NODE_ENV=production`, `CSP_MODE=enforce`):
     - Direct `public_api` `/api/admin/*` failed closed (`503 CIMS_SEPARATED_PROCESS_REQUIRED`) with `CIMS_DB_*`/`CIMS_ADMIN_KEY` stripped from `public_api` env.
     - Browser login issued `cims_admin_session` (`HttpOnly; SameSite=Strict; Path=/api/admin; Secure` in production), UI click on **Verify** (`imageId: 2857`) returned `200 OK`, persisted DB + `cims_mutation` outbox row, invalidated Purulia `public_api` cache (`HIT` -> `MISS`) while preserving Darjeeling (`HIT`), and Logout revoked access (`403` post-logout).
     - Verified Homepage hero video, West Bengal (`23/23` districts), Purulia (`5/4/3/2/2` cols, Ayodhya `3/3` stays, Khairabera `search-only`), and Darjeeling (`78 = 32 + 46`, non-overlapping Chatakpur badges, Batasia Loop `0` broken images) with `0` CSP violations.
4. **Full Regressions & Live DB Integrity:**
   - Backend: **`301 / 301 PASS`** (`54` suites, `185,580.33 ms`, including [separatedAdminRouting.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/separatedAdminRouting.test.js) and [cimsOutboxAtomicity.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/cimsOutboxAtomicity.test.js)).
   - Frontend: **`36 / 36 PASS`** (`5` suites, `678.50 ms`); `vite build` **PASS** (`68` modules, `2.67 s`).
   - Live `explore_india` Parity: **`EXACT_MATCH`** (`36 / 784 / 297`, `9` migrations, `live_has_outbox = 0`, `23` Purulia mismatches, sentinels `3, 34, 35, 78, 79` untouched).

---

## 2. Deliverables & Remaining Pre-Activation Gate

All 14 artifacts exist under `docs/ctdms/phase-05/pre-activation-verification/stage-02/`:
`stage-02-progress.json`, `separated-routing-preflight-report.md`, `admin-route-ownership-matrix.md`, `separated-runtime-architecture.md`, `implementation-change-report.md`, `authentication-csrf-security-report.md`, `separated-admin-browser-verification.md`, `fault-injection-results.json`, `least-privilege-verification-report.md`, `production-routing-readiness-report.md`, `regression-test-report.md`, `live-integrity-before.json`, `live-integrity-after.json`, `stage-02-final-report.md`.

**Remaining Limitations / Prerequisites:** Production reverse-proxy infrastructure (e.g., Nginx/ALB TLS termination following `production-routing-readiness-report.md`) is not yet provisioned in the live host environment, and Migration `010`, live MySQL role creation (`phase05_privilege_separation.template.sql`), and live service startup remain gated pending explicit owner approval. Stopped cleanly after Stage 2.
