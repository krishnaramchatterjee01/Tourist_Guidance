# CTDMS Phase 1A — CIMS Compatibility Audit

## 1. Current CIMS Model & Dependencies
- **Core Tables:** `images` (54 cols, `2,656` rows) and `entity_images` (11 cols, `3,151` total / `1,847` active rows).
- **Supported `entity_type` Values:** `state`, `district`, `tourist_place` (`entity_images.entity_type` enum + separate `state_id`, `district_id`, `place_id` nullable FK columns).
- **Accommodations Storage:** Accommodations store direct URLs on `accommodations.image_url` (`12/53` populated; `41` neutral placeholders) serialized via `serializeAccommodation`, NOT via `entity_images`.

## 2. Findings
- **FIND-CIMS-01 (High — Dual `entity_images` Join Fan-Out & `entity_type` Scoping):**
  - **Affected component:** `entity_images` indexes & `DistrictModel` / `PlaceModel` image joins
  - **Evidence reference:** `EXPLAIN FORMAT=JSON` (`query_cost: 17,603.99`, `23,690` estimated rows on `district_id = 6`) and `information_schema.statistics`
  - **Current observed behavior:** Resolving primary + backup images joins `entity_images` twice (`ei` and `eib`), and the optimizer picks single-column `fk_entity_images_place` (`place_id`) rather than a selective composite index matching `(entity_type, place_id, is_active, image_role)`.
  - **Severity:** High
  - **Potential impact:** Exponential scan amplification when `entity_images` grows across 784 districts and thousands of places.
  - **Verification status:** Verified via `EXPLAIN FORMAT=JSON`.
  - **Relevant limitations:** Read-only audit; no index changes made.

- **FIND-CIMS-02 (Medium — External Wikimedia / Third-Party URL & Accommodation Split):**
  - **Affected component:** `images.display_url`, `accommodations.image_url`
  - **Evidence reference:** Live DB checks (`28` `images.status = 'broken'`, `41/53` `accommodations.image_url IS NULL`)
  - **Current observed behavior:** CIMS depends on external URLs (Wikimedia Commons, commercial hotel CDNs) without a unified local CDN cache, and accommodations lack CIMS verification/replacement tracking.
  - **Severity:** Medium
  - **Potential impact:** External hotlink latency/404s and inconsistent verification coverage between spots and stays.
  - **Verification status:** Verified via `mysql-readonly` and prior browser QA.
  - **Relevant limitations:** CIMS redesign is explicitly deferred until after CTDMS foundation.
