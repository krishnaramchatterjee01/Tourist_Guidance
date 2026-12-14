# Authentication, Session Cookie, CSRF & Origin Security Report (Stage 2C)

**Status:** PASS (All 18 mandatory security checks passed under real separated `public_api` + `cims_worker` processes behind same-origin routing; credentials/cookies/CSRF values redacted).

## Verification Matrix (Stages 2C & 2D)

| # | Security Control | Verification Result | Evidence |
|---|---|---|---|
| 1 | Admin Dashboard renders at `/admin/images` | **PASS** | HTTP `200`, Sign-In gate rendered (`CIMS Administrator Sign In`) on both Vite `15080` & Prod Gateway `15085` |
| 2 | Unauthenticated access to admin data rejected | **PASS** | `GET /api/admin/images`, `/overview`, `/filters` returned HTTP `403` |
| 3 | Invalid login credentials rejected | **PASS** | `POST /api/admin/auth/login` with wrong key returned HTTP `403` and displayed error banner |
| 4 | Valid isolated credentials authenticate | **PASS** | `POST /api/admin/auth/login` with test `CIMS_ADMIN_KEY` returned HTTP `200`, `authenticated: true` |
| 5 | Session cookies issued and transmitted | **PASS** | Real Chromium stored and sent `cims_admin_session` cleanly across reloads & navigation |
| 6 | Cookie attributes verified (dev & prod) | **PASS** | `NODE_ENV=production`: `HttpOnly; SameSite=Strict; Path=/api/admin; Secure`; `NODE_ENV=development`: `HttpOnly; SameSite=Strict; Path=/api/admin` (without `Secure`) |
| 7 | In-memory CSRF token obtained & attached | **PASS** | `csrfToken` returned in login/status JSON (kept strictly in JS memory) and sent via `x-csrf-token` on Verify & Logout (`200 OK`) |
| 8 | Missing CSRF token rejected | **PASS** | Cookie-authenticated `POST /api/admin/images/:id/verify` without `x-csrf-token` returned `403` |
| 9 | Invalid CSRF token rejected | **PASS** | Cookie-authenticated `POST` with `x-csrf-token: <redacted-forged>` returned `403` |
| 10 | Unauthorized cross-origin mutations rejected | **PASS** | `POST /api/admin/auth/login` & `/verify` with `Origin: https://evil-attacker.example` rejected (`403`) |
| 11 | Logout invalidates session server-side | **PASS** | `POST /api/admin/auth/logout` returned `200` (`Max-Age=0`), revoked nonce via `revokeSessionNonce`, and subsequent `GET /api/admin/images` with prior cookie returned `403` |
| 12 | Expired / tampered session tokens rejected | **PASS** | Signed token with past `expiresAt` returned `403` |
| 13 | Direct Public API admin routes blocked | **PASS** | Direct `GET /api/admin/auth/status` and `POST /api/admin/auth/logout` on `public_api` returned `503 CIMS_SEPARATED_PROCESS_REQUIRED` |
| 14 | Public API DB credentials cannot mutate CIMS/catalog | **PASS** | Restricted `p5_s2_api` failed `UPDATE images` & `INSERT INTO cache_invalidation_outbox` with `ER_TABLEACCESS_DENIED_ERROR` |
| 15 | CIMS credentials restricted against catalog/DDL/live DB | **PASS** | Restricted `p5_s2_cims` failed `UPDATE tourist_places`, `DROP TABLE image_jobs`, and `SELECT ... explore_india.states` with `ER_TABLEACCESS_DENIED_ERROR` |
| 16 | Auth rate limiting effective | **PASS** | Repeated failed login attempts triggered `429` (`adminLoginLimiter`) |
| 17 | Proxy forwarding spoofing blocked | **PASS** | Spoofed `X-Forwarded-Host` and rotating `X-Forwarded-For` did not bypass `Origin` check (`403`) or IP rate limit (`429`; `trust proxy` remains unset by default) |
| 18 | Admin responses never publicly cached | **PASS** | `/api/admin/*` responses carry `Cache-Control: no-store` (`setNoStoreHeaders`) |
