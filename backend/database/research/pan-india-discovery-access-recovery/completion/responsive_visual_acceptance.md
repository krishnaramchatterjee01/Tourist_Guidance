# Responsive & Visual Acceptance (Completion Run)

- **Engine:** Playwright Chromium emulation (**Physical smartphone UAT: `NOT TESTED`**).
- **Live Verification Executed Against Real Backend (`127.0.0.1:5000`) + Vite (`127.0.0.1:3000`):**
  - `/credits` (`1440×900` Light): `12` Discovery + `4` grouped Curated Collection credit cards, `16/16` images loaded (`1280px` on collection cards), `broken: []`, `overflowX: false`, `0` console errors. Screenshot: `.playwright-mcp/completion_credits_1440.png`.
  - `/credits` (`320×700` Dark): `scrollWidth: 310 <= innerWidth: 320`, `overflowX: false`, `colCards: 4`, `0` console errors. Screenshot: `.playwright-mcp/completion_credits_320_dark.png`. *(Note: screenshot fired immediately on `scrollIntoView` before the lazy-loaded thumbnail finished painting on the fresh reload; DOM text contrast and layout verified clean.)*
  - `/top-places` (`1440×900` Light): `16/16` cards, all 4 targets (`Golden Temple`, `India Gate`, `Qutub Minar`, `Varanasi Ghats`) loaded at `1280px` with `data-photographer`, `data-license`, `data-attribution`, `data-source-url`, `broken: []`, `defects: []`, `Golden Temple` modal opened with matching attribution & closed on `Escape`, `0` console errors. Screenshot: `.playwright-mcp/completion_top_places_1440.png`.
  - `/` (`1440×900` Light): `12` Discovery cards (`11` unique slugs), Travel Diaries `Golden Temple` & `India Gate` loaded at `1280px` with matching attribution, `broken: []`, `defects: []`, `overflowX: false`, `0` console errors.
  - `/explore` (`1440×900` Light): `h1Count: 1` (`"Discover Your Next Adventure"`), `hasMain: true`, `16` `.explore-card` items, `overflowX: false`, `0` console errors.
  - `/explore/perfect-match?interest=heritage-history` (`1440×900` Light): `h1Count: 1` (`"Perfect Match"`), `hasMain: true` (`main.pm-page`), Heritage `aria-pressed="true"`, `overflowX: false`, `0` console errors.
- **Prior Multi-Viewport Baseline (unchanged layout):** P3 `72/72` matrix across `1440×900`, `1366×768`, `768×1024`, `430×932`, `390×844`, `320×700` in Light & Dark themes (`0` overflow, `0` console/page errors).
