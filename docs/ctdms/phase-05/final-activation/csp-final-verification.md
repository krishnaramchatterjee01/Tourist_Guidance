# CTDMS Phase 5 — Helmet Content Security Policy (CSP) Final Verification (`Stage 10`)

**Audited Code:** `backend/src/middleware/securityHeaders.js`, `backend/src/app.js`, `backend/.env` (keys inspected without exposing values).  
**Isolated Test Topologies Verified Live:**
1. **Express + `frontend/dist` (`http://127.0.0.1:5055`)**: `CSP_MODE=report-only`, `NODE_ENV=production`, `DB_NAME=explore_india_phase5_test`.
2. **Express + `frontend/dist` (`http://127.0.0.1:5056`)**: `CSP_MODE=enforce`, `NODE_ENV=production`, `DB_NAME=explore_india_phase5_test`.
3. **Vite Dev Server (`http://127.0.0.1:3000`) + Backend (`http://127.0.0.1:5000`)**: `NODE_ENV=development`, `CSP_MODE=enforce`, `DB_NAME=explore_india_phase5_test`.

---

## 1. Exact Verified Response Headers

On `http://127.0.0.1:5055/` & `/api/...`:
- **`Content-Security-Policy`:** *(absent)*
- **`Content-Security-Policy-Report-Only`:**
  `default-src 'self';base-uri 'self';font-src 'self' https://fonts.gstatic.com data:;form-action 'self';frame-ancestors 'self';img-src 'self' data: blob: https://upload.wikimedia.org https://thumb.wikimedia.org https://commons.wikimedia.org https://live.staticflickr.com https://pd.w.org https://wbcadc.com https://www.kushalpalli.in https://ajodhyaflametree.com https://images.unsplash.com;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;media-src 'self';connect-src 'self'`

On `http://127.0.0.1:5056/` & `/api/...`:
- **`Content-Security-Policy`:** Exact same policy enforced!
- **`Content-Security-Policy-Report-Only`:** *(absent)*
- `upgrade-insecure-requests` is cleanly omitted for local HTTP unless `CSP_UPGRADE_INSECURE_REQUESTS=true`.

On **Vite Dev (`3000`) + Backend (`5000`)**:
- `http://127.0.0.1:3000/` HTML/Vite HMR responses carry **no CSP header** (`CSP=` empty) because Vite serves the dev shell directly.
- `http://127.0.0.1:3000/api/health` (proxied to Express `5000`) returns Backend's `Content-Security-Policy` header (`CC=no-store`).
- **Implication:** Real browser CSP enforcement against HTML and scripts only occurs when served through Express (`frontend/dist`) or a reverse proxy injecting headers (note: `script-src 'self'` would block Vite HMR inline preamble in dev mode if a reverse proxy applied Express's strict header to `3000`).

---

## 2. Real-World Origin & Inline-Style Verification (Playwright Chromium)

| Origin / Policy Surface | Verified Page(s) | Observed Result |
|---|---|---|
| Bundled ES modules (`script-src 'self'`) | `/` (`5055`, `5056`) | **PASS** — Zero `'unsafe-inline'` or `'unsafe-eval'` in `script-src`; all Vite chunks loaded `200`. |
| React inline `style={...}` (`style-src 'self' 'unsafe-inline'`) | `/states/west-bengal/purulia/places`, `/admin/images` (`5056`) | **PASS** — Explicitly retains `'unsafe-inline'` in `style-src` for React inline styles (`DistrictPlaces.jsx`, `AttractionModal.jsx`, `AdminImages.jsx`); zero CSP errors. |
| Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) | All routes | **PASS** — Stylesheet & `.woff2` fonts loaded `200 OK`. |
| Hero `<video>` (`media-src 'self'`) | `/` (`5055`, `5056`) | **PASS** — `explore-india-hero-v5-zoom-clouds.mp4` (`206 Partial Content`, `readyState = 4`). |
| Wikimedia destination & Darjeeling hotel images | Darjeeling `/places`, Batasia Loop | **PASS** — `upload.wikimedia.org` & `thumb.wikimedia.org` (`MAYFAIR`, `Meghbalika`, `Cedar Inn`) loaded `200` on scroll. |
| Purulia external stay websites | Ayodhya Hills (`/states/west-bengal/purulia/places/ayodhya-hills-ajodhya-hills`) | **PASS** — `ajodhyaflametree.com` (`1600x1333`), `www.kushalpalli.in` (`1920x1845`), `wbcadc.com` (`706x694`) all rendered cleanly under `enforce`. |
| CORS Same-Origin Custom Port Constraint | `app.js:21-38` | **Confirmed:** Requires `FRONTEND_URL` set to exact origin when running Express+dist on custom ports (e.g., `5055`/`5056`), otherwise `<script type="module" crossorigin>` fetches are rejected `403`. |

---

## 3. Startup Default Operational Caveat (`BLK-01`)

- `backend/src/middleware/securityHeaders.js:16` resolves missing `CSP_MODE` to **`'enforce'`**, and `backend/.env` currently omits `CSP_MODE` (and `ENABLE_READ_CACHE`).
- Therefore, Part B (`Stage 14`) MUST explicitly inject **`CSP_MODE=report-only`** (and `ENABLE_READ_CACHE=false`) in `.env` / startup environment rather than relying on omitted defaults before promoting `CSP_MODE=enforce`.

---

## 4. Verdict

- **CSP Policy & Enforced Rendering:** **VERIFIED** (zero CSP violations across public routes, external stay domains, video hero, and `/admin/images`; `Stage 14` env default gap recorded under `BLK-01`).
