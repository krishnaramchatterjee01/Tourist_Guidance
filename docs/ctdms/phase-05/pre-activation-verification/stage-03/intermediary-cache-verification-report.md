# Stage 3 — Separated Topology & Intermediary Cache Verification Report

Verified in `backend/tests/integration/httpCacheKillSwitch.test.js` (`Group 5`) using live child processes on isolated ports (`public_api` on `15091`, `cims_worker` on `15092`, same-origin gateway on `15093`, and RFC-style HTTP caching proxy on `15094`) with `ENABLE_READ_CACHE=false`, `NODE_ENV=production`, and `CSP_MODE=enforce`:

- Requests sent through the RFC intermediary proxy -> gateway -> `public_api` returned `200`, `Cache-Control: no-store`, `X-Cache: BYPASS`, no `ETag`, and `x-proxy-cache: MISS`.
- Repeat requests confirmed `storedKeys = 0`, `proxyHits = 0`, and `originFetches = 2` (intermediary proxy respected `Cache-Control: no-store` and did not store or serve cached responses).
- Admin traffic `/api/admin/auth/status` routed through the gateway -> `cims_worker` maintained `200`, `Cache-Control: no-store`, and omitted `ETag`.
- All temporary child processes and ports (`15091`–`15094`) were closed cleanly inside `finally`.
