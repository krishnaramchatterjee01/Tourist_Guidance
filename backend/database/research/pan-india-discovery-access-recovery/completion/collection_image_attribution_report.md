# Collection Image Attribution Report

- **Date:** `2026-12-30`
- **Scope:** Six approved unlinked `collection_items` records (`18, 19, 23, 29, 48, 49`) with `place_id = NULL`.
- **Disposition:** **RESOLVED_VIA_CODE_SIDECAR_WITH_CREDITS** (zero schema migrations, zero CIMS ENUM changes, zero DB writes, zero duplication of `discoveryImageCredits.json`).

## Architecture (Single Source of Truth)
1. **Sidecar JSON:** `backend/src/services/images/collectionItemAttributionOverrides.json`
   - Contains strictly the 6 approved entries keyed by `collectionSlug` + `itemId` (`top-places:18`, `home-top-slider:48`, `top-places:19`, `home-top-slider:49`, `top-places:23`, `top-places:29`).
   - All 4 Wikimedia Commons files were **re-verified live via the Commons API** and all 4 clean `1280px` `thumb.wikimedia.org` URLs returned **HTTP `200 image/jpeg`**.
2. **Strict Override Guard:** `backend/src/utils/collectionImageOverrides.js`
   - Matches ONLY when `collection_slug`, `id`, `collection_id`, and normalized `destination_name` all match exactly, AND `place_id == null`, AND `online_image_id == null`, AND `!online_image_url`.
   - Automatically yields to live CIMS data once a real `place_id` or CIMS `online_image_id` is populated.
   - Keeps `online_image_id: null` so `SmartImage` never sends non-CIMS failure reports to CIMS.
   - Sets `image_status: 'verified_collection_override'` and preserves the original DB URL in `local_image_url`.
3. **Model & Public API Integration:**
   - `backend/src/models/Collection.js` applies `applyCollectionItemImageOverride(row)` to rows returned for `GET /api/top-places` and `GET /api/featured`, keeping Top Places and Homepage Travel Diaries slider 100% consistent.
   - `backend/src/controllers/collectionController.js`, `backend/src/cache/readCache.js`, and `backend/src/routes/api.js` expose `GET /api/credits/collection-items` (cached, read-only, zero DB write).
4. **Visible Public Attribution (`/credits` + `SmartImage`):**
   - `frontend/src/services/api.js` adds `getCollectionItemCredits()`.
   - `frontend/src/pages/Credits.jsx` preserves all 12 Homepage Discovery cards (`discoveryImageCredits.json` + `attributionChain`) unchanged and adds a **Curated Collection Image Credits** section grouped by Commons photo (`4` unique cards covering all `6` `collection_items`, showing `Used In`, creator, source link, license link, verified date, and modification statement).
   - `TopPlaces.jsx`, `DestinationModal.jsx`, and `TravelDiariesSection.jsx` already forward `photographer`, `license`, `attribution`, and `sourcePageUrl` to `<SmartImage />`.

## Live & Automated Verification
- **Backend Unit Suite:** `backend/tests/collectionImageOverrides.test.js` — **`4/4 PASS`** (covers all 6 entries, Top Places/Homepage match, non-override guards, route wiring).
- **Frontend Unit Suite:** `frontend/tests/collectionCredits.test.mjs` — **`3/3 PASS`**.
- **Live HTTP API:** `GET /api/credits/collection-items` (`200`, `6` entries), `GET /api/top-places` (`200`, `16` items, `18/19/23/29` remediated), `GET /api/featured` (`200`, `48/49` match `18/19` exactly), zero defective URL substrings (`Madikeri`, `Sulabh`, `Vinod_Zutshi`, `Mahesh_Sharma`).
- **Live Playwright Chromium:**
  - `/credits` (`1440×900` Light & `320×700` Dark): `12` Homepage Discovery cards + `4` grouped Curated Collection Image Credits cards, `16/16` images loaded (`naturalWidth: 1280` on collection cards), `broken: []`, `overflowX: false`, `0` console errors.
  - `/top-places` (`1440×900` Light): `16/16` cards, all 4 targets loaded at `1280px` with `data-photographer`, `data-license`, `data-attribution`, `data-source-url`, `Golden Temple` modal opened with matching attribution & closed on `Escape`, `0` console errors.
  - `/` (`1440×900` Light): Homepage Travel Diaries `Golden Temple` & `India Gate` loaded at `1280px` with matching attribution, `broken: []`, `defects: []`, `0` console errors.

## Separate Remaining Items
- **`tourist_places.id = 47` (Indian Museum, Kolkata):** Still `BLOCKED_NO_CIMS_WRITE_CREDENTIALS` (requires `explore_cims_admin` via CIMS service; never bypassed).
- **55 deferred Purulia/Darjeeling placeholder records:** Remain deferred per scope.
- **`collection_items` DB rows `18, 19, 23, 29, 48, 49`:** Raw database rows remain unchanged (no DB writes executed); runtime rendering and attribution are resolved cleanly via the code-managed sidecar.
