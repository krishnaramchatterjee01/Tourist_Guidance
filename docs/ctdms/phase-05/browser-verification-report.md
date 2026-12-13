# CTDMS Phase 5 — Playwright Real-Browser Verification Report

**Browser Engine:** Playwright Chromium  
**Test Servers (Isolated `explore_india_phase5_test`, Built `frontend/dist`):**
- Stage 1 (`CSP_MODE=report-only`): `http://127.0.0.1:5055`
- Stage 2 (`CSP_MODE=enforce`): `http://127.0.0.1:5056`

*(Existing manual development servers on ports `3000` and `5000` remained untouched; both ephemeral QA server daemons were cleanly terminated upon completion.)*

## 1. Verified User Journeys & Viewports

| Route | Mode / Viewport | Observations Verified | Result |
|---|---|---|---|
| `/` | `report-only` (`1440x900`) | `Content-Security-Policy-Report-Only` present, `0` CSP violations, `0` console errors | PASS |
| `/states/west-bengal/darjeeling/places` | `report-only` (`1440x900`) | `78` cards rendered, heading `Explore All Places in Darjeeling`, `0` broken images | PASS |
| `/states/west-bengal/darjeeling/places/batasia-loop-war-memorial` | `report-only` (`1440x900`) | Hero + sections loaded cleanly, `0` console errors | PASS |
| `/` | `enforce` (`1440x900`) | Strict `Content-Security-Policy` header active (`script-src 'self'`), `0` console errors | PASS |
| `/states/west-bengal/purulia/places` | `enforce` (`1440x900`) | `56` cards, **`desktopCols = 5`**, `restrictionBadgesOnCards = 0`, `overflowX = false` | PASS |
| `/states/west-bengal/purulia/places/khairabera-dam` | `enforce` (`1440x900`) | Verified defensive directions block: `data-map-mode="search-only"`, CTA `"Search on Google Maps"` | PASS |
| `/admin-images.html` | `enforce` (`1440x900`) | Clean load with `0` console errors or CSP violations | PASS |
| `/states/west-bengal/darjeeling/places` | `enforce` (`390x844`) | `78` cards, **`mobile390Cols = 2`**, `overflowX = false` | PASS |
| `/states/west-bengal/darjeeling/places` (Chatakpur badge check) | `enforce` (`320x700`) | `.attraction-category-badge` (`bottom: 6839.48`) above `.dpl-offbeat-badge` (`top: 6843.48`), **`overlap = false`**, `overflowX320 = false` | PASS |
| `/states/west-bengal/darjeeling/places/batasia-loop-war-memorial` | `enforce` (`320x700`) | All `9` sections (`sd-about`..`sd-nearby`), `7` hotel links, `4` nearby links, `0` broken images, `overflowX320 = false` | PASS |
