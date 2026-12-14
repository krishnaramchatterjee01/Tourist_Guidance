# Implementation Change Report (Stage 2B)

**Schema Changes:** NONE.  
**UI Visual / Layout Changes:** NONE.  
**New Dependencies:** NONE.

## Changed Files

1. **[vite.config.js](file:///c:/Desktop/coding/Tourist_guide%202.0/frontend/vite.config.js)**
   - Added separated proxy routing (`separatedApiProxy`) for both `server.proxy` (`vite dev`) and `preview.proxy` (`vite preview`), placing `'/api/admin'` strictly **before** `'/api'`.
   - Configurable via server-side-only env vars `CIMS_API_PROXY_TARGET` (default `http://127.0.0.1:5001`) and `PUBLIC_API_PROXY_TARGET` (default `http://127.0.0.1:5000`) — no `VITE_*` exposure into client bundles.

2. **[adminAuth.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/middleware/adminAuth.js)**
   - Updated `getAllowedOrigins(req)` to evaluate `[process.env.CIMS_FRONTEND_URL, process.env.FRONTEND_URL, env.FRONTEND_URL]` dynamically rather than relying solely on frozen startup `env.FRONTEND_URL`, while continuing to ignore untrusted `X-Forwarded-Host` / `X-Forwarded-For` headers.

3. **[cimsWorker.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cimsWorker.js)**
   - Included validated `process.env.FRONTEND_URL` alongside `process.env.CIMS_FRONTEND_URL` in CORS `allowedOrigins` when both are explicitly configured.

4. **[invalidationConsumer.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/cache/invalidationConsumer.js)**
   - Added optional `CTDMS_CONSUMER_ID` / `options.consumerId` scoping (`consumer-checkpoint-<id>.json`) so distinct `public_api` processes can maintain independent cache-invalidation checkpoints without skipping sibling invalidations.

5. **[imageService.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/src/services/images/imageService.js)**
   - Added explicit `deps.forceBackground` override ONLY when callers intentionally test background recovery with injected service pools in `NODE_ENV=test`, keeping default `resolveCimsBackgroundRecoveryDisabled` (`true`) strictly fail-closed at startup.

6. **[AdminImages.jsx](file:///c:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/AdminImages.jsx)**
   - Handled `401`/`403` authentication expiry errors inside `handleVerifyImage` and `handleSyncPilot` by transitioning cleanly back to the Administrator Sign-In gate with an explicit error banner.

7. **[package.json](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/package.json) & [.env.example](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/.env.example)**
   - Added `"start:cims": "node src/cimsWorker.js"` script and documented optional `CIMS_FRONTEND_URL`, `PUBLIC_API_PROXY_TARGET`, and `CIMS_API_PROXY_TARGET` template keys.

8. **Tests Added:**
   - [separatedAdminRouting.test.js](file:///c:/Desktop/coding/Tourist_guide%202.0/backend/tests/integration/separatedAdminRouting.test.js) (Stage 2C & 2D end-to-end separated security, privilege, and fault-degradation tests).
   - Added Vite proxy precedence & zero-secret check to [adminDashboard.test.mjs](file:///c:/Desktop/coding/Tourist_guide%202.0/frontend/tests/adminDashboard.test.mjs).
