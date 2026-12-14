# Separated Admin Browser & UI Verification Report (Stage 2D & 2E)

**Status:** PASS (Both Vite dev/preview proxy topology `15080` with `CSP_MODE=report-only` and production-like same-origin gateway topology `15085` serving compiled `frontend/dist` with `CSP_MODE=enforce` verified end-to-end in Chromium via Playwright MCP).

## 1. Separated Topologies Verified

1. **Development / Preview Vite Proxy (`http://127.0.0.1:15080`, `NODE_ENV=development`, `CSP_MODE=report-only`)**
   - `public_api` (`15081`, `p5_s2_br_api`, stripped of `CIMS_DB_*` & `CIMS_ADMIN_KEY`), `cims_worker` (`15082`, `p5_s2_br_cims`).
   - Verified direct `15081/api/admin/auth/status` blocked (`503 CIMS_SEPARATED_PROCESS_REQUIRED`), unauth `/api/admin/images` `403`, wrong key `403`, valid login `200`, `25` admin image rows loaded, session preserved across `/` navigation (`hasVideo: true`, `overflowX: false`, `Content-Security-Policy-Report-Only: true`), Logout `200`, post-logout `GET /api/admin/images` rejected (`403`).

2. **Production-Like Same-Origin Edge Gateway (`http://127.0.0.1:15085`, `NODE_ENV=production`, `CSP_MODE=enforce`)**
   - `public_api` (`15086`, serving `frontend/dist` SPA + `/api/*`, `p5_s2_br_api`, zero `CIMS_DB_*`/`CIMS_ADMIN_KEY`), `cims_worker` (`15087`, `/api/admin/*`, `p5_s2_br_cims`).
   - **Admin Dashboard Flow (`/admin/images`):**
     - Enforce header verified: `Content-Security-Policy` present (`hasEnforceCsp: true`), `cspViolationsCount: 0`.
     - Desktop (`1440x900`) & Mobile (`390x844`) layouts: zero horizontal overflow (`adminDesktopOverflow: false`, `adminMobileOverflow: false`).
     - Login `200 OK`; real Chromium stored `cims_admin_session` with exact flags `httpOnly: true, sameSite: "Strict", path: "/api/admin", secure: true`.
     - Executed UI **Verify** button on isolated synthetic Purulia probe (`imageId: 2857`): `POST /api/admin/images/2857/verify` -> `200 OK`, `imageStatus: "verified"`, `outboxCommitted: true`, banner `"Image #2857 verified successfully (2982ms)."`.
     - Verified MySQL persistence: `images.status = 'verified'`, `image_verification_logs` (`http_status: 200, is_accessible: 1`), `cache_invalidation_outbox` (`id: 144`, `operation_type: "cims_mutation"`, `delivery_status: "published"`, `district_slug: "purulia"`).
     - Verified cross-process `public_api` cache invalidation: pre-warmed Purulia (`HIT` -> `MISS`), while sibling Darjeeling stayed **`HIT`**.
     - Logout `200 OK`, post-logout `/api/admin/images?limit=5` returned **`403`**.

## 2. Public UI & Responsive Checks Under Strict `CSP_MODE=enforce` (`15085`)

- **Homepage (`/`):** Hero video loaded (`videoReadyState: 4`), `overflowX: false`.
- **West Bengal (`/states/west-bengal`):** `"Explore West Bengal"`, `"Showing 23 of 23"`, `23` district links, `overflowX: false`.
- **Purulia Grid (`/states/west-bengal/purulia/places`):** `5 / 4 / 3 / 2 / 2` columns across `1440x900`, `1200x800`, `1024x768`, `390x844`, `320x700` (`overflowX: false` across all 5 viewports).
- **Ayodhya Hills (`/states/west-bengal/purulia/places/ayodhya-hills-ajodhya-hills`):** `3 / 3` `.sd-acc-bg-img` hotel stay images loaded (`stayLoaded: 3`).
- **Khairabera Dam (`/states/west-bengal/purulia/places/khairabera-dam`):** `data-map-mode="search-only"`.
- **Darjeeling Grid (`/states/west-bengal/darjeeling/places` at `320x700`):** `78 = 32 Top Rated + 46 Offbeat`, Chatakpur badges `chatakpurOverlap: false`.
- **Batasia Loop (`/states/west-bengal/darjeeling/places/batasia-loop-war-memorial`):** `0` broken images after scroll.
- **CSP & Console Errors:** `0` CSP violations; sole console `403` corresponds to the intentional post-logout unauthorized probe.
