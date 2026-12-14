# Stage 3 — Cache-Disabled Database Freshness Report

Verified in `backend/tests/integration/httpCacheKillSwitch.test.js` (`Group 3`) exclusively against `explore_india_phase5_test` with zero process restarts and full cleanup of synthetic rows:

- **Scenario A (Direct MySQL Row Insert & Update):** Synthesized temporary Purulia spot `stage3-temp-freshness-*`, mutated `name` and `description` directly via SQL, then requested detail with `If-None-Match: *`. Immediately returned `200`, `Cache-Control: no-store`, `X-Cache: BYPASS`, and updated text.
- **Scenario B (Classification Flip):** Flipped `is_top_rated = 0, is_offbeat = 1`. Immediately disappeared from `?category=top-rated` and appeared in `?category=offbeat`.
- **Scenario C (CIMS Image Swap):** Bound synthetic `images` + `entity_images` primary row (`stage3-img-a.jpg`), updated `display_url` and `original_url` to `stage3-img-b.jpg` in DB. Spot detail immediately returned the updated `.image` URL without manual cache flush or worker restart.
- **Scenario D (Direct Delete):** Deleted synthetic rows in DB; spot detail immediately returned `404` (`Cache-Control: no-store`, no `ETag`), and district listing omitted the deleted record.
- **DB Failure Check:** Simulated `ECONNREFUSED` returned HTTP `503` (`code: SERVICE_UNAVAILABLE`, `Cache-Control: no-store`, no `ETag`) rather than serving stale cached catalog data.
- **Post-Test Cleanup:** Final integrity check confirmed `states=36`, `districts=784`, `tourist_places=297`, `images=2656`, `active_ei=1847`.
