# CTDMS Phase 5 — Helmet Content Security Policy (CSP) Validation Report (`DEC-04`)

**Modules:** `backend/src/middleware/securityHeaders.js`, `backend/src/app.js`

## 1. Audited Directives & Origins

| Directive | Configured Policy | Rationale & Evidence |
|---|---|---|
| `default-src` | `'self'` | Strict default same-origin fallback |
| `script-src` | `'self'` | Zero `'unsafe-inline'`, zero `'unsafe-eval'`; compatible with bundled React 18 / Vite ES modules |
| `script-src-attr` | `'none'` | Blocks inline DOM event attributes |
| `style-src` | `'self' 'unsafe-inline' https://fonts.googleapis.com` | Supports Vite styles, Google Fonts stylesheet (`index.html`), and React inline style attributes (`DistrictPlaces.jsx`, `AttractionModal.jsx`) |
| `font-src` | `'self' https://fonts.gstatic.com data:` | Covers Google Fonts Webfonts (`index.html`) |
| `img-src` | `'self' data: blob: https://upload.wikimedia.org https://thumb.wikimedia.org https://commons.wikimedia.org https://live.staticflickr.com https://pd.w.org https://wbcadc.com https://www.kushalpalli.in https://ajodhyaflametree.com https://images.unsplash.com` | Audited directly from live `images.display_url`, `accommodations.image_url`, and static district fallback URLs; extensible via `CSP_EXTRA_IMG_ORIGINS` without wildcards |
| `media-src` | `'self'` | Covers hero video (`explore-india-hero-v5-zoom-clouds.mp4`) |
| `connect-src` | `'self'` | REST API same-origin requests |
| `object-src` | `'none'` | Disables legacy plugins |
| `frame-ancestors` | `'self'` | Clickjacking mitigation |
| `upgrade-insecure-requests` | Disabled on local HTTP (`null`); opt-in via `CSP_UPGRADE_INSECURE_REQUESTS=true` | Prevents Helmet v8 from breaking `http://localhost` / `http://127.0.0.1` local asset fetches |

## 2. Two-Stage Browser Verification Results (Playwright Chromium on `frontend/dist`)

1. **`CSP_MODE=report-only` (`http://127.0.0.1:5055`):**
   - Verified `Content-Security-Policy-Report-Only` header active on HTML & API responses with `Content-Security-Policy: null`.
   - Navigated `/` (`1440x900`), `/states/west-bengal/darjeeling/places` (`78` cards, `0` broken images), `/states/west-bengal/darjeeling/places/batasia-loop-war-memorial`: **0 CSP violations, 0 console errors**.
2. **`CSP_MODE=enforce` (`http://127.0.0.1:5056`):**
   - Verified enforcing `Content-Security-Policy` header active (`Content-Security-Policy-Report-Only: null`).
   - Verified `/`, `/states/west-bengal/purulia/places`, `/states/west-bengal/purulia/places/khairabera-dam`, `/admin-images.html`, `/states/west-bengal/darjeeling/places`, `/states/west-bengal/darjeeling/places/batasia-loop-war-memorial` across desktop & mobile viewports: **0 console errors, 0 CSP violations, 0 broken images**.
   - **Pre-fix note discovered during browser QA:** Express CORS `allowedOrigins` initially refused same-origin module `<script type="module" crossorigin>` fetches on ephemeral QA ports (`5055`/`5056`) until `FRONTEND_URL` matched the QA server origin (`http://127.0.0.1:${PORT}`). Once set, all ES module chunks and stylesheets loaded with `200 OK`.
