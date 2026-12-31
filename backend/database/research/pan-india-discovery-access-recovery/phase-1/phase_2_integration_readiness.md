# Phase 2 Integration Readiness & Legacy Retirement Plan

> **Planning document only.** No Phase 2 edits, migrations, route changes, or DB writes are authorized yet.

## 1. Approved Target Architecture (D1–D4)
- **D1 (Legacy Explore Retirement):** Remove the old 16-card Legacy Explore Directory grid, search, tabs, and `type="explore"` modal branch; **preserve `ExploreFeaturesHero` (5-card suite incl. Perfect Match Card 01) by relocating it to `/discover`**; redirect `/explore` & `/explore.html` → `/states`; keep `/explore/perfect-match` protected and functional.
- **D2 (Option A Hierarchy):** Reuse `states → districts → tourist_places` with deterministic search aliases in `SearchModel` (no new Destination Hub table). Keep `Rishikesh` honestly split across `dehradun` and `tehri-garhwal` (+ document `pauri-garhwal` east-bank attractions if added later).
- **D3 (Data Scope):** Integrate verified **60 candidates** (59 eligible + 1 `informational_only`) across the 15 destinations, plus separately verify `Markapuram` (incl. resolving `id=143` `Bhairavakona` drift!) & `Polavaram`. Keep **Batch 01 WB** (95 staged) completely separate.
- **D4 (Image Remediation):** Replace high-priority wrong-location/minister/event photos in `collection_items`, `tourist_places.id=47`, and `districts` using live Commons API-verified licenses (non-`GODL-India`).

## 2. Protected Shared Systems (Do NOT Delete or Break)
1. Homepage 12 discovery cards & `DiscoveryCategoryPicture` (108 AVIF/WebP/JPEG variants in `frontend/public/images/discovery/`).
2. `/explore/perfect-match` & `discoveryImageCredits.json` & `/credits`.
3. `ExploreFeaturesHero.jsx`, `ExploreFeatureCard.jsx`, `exploreFeaturesData.js`, `exploreFeatures.css`.
4. `/states`, `/states/regions`, `/state/:s`, `/state/:s/:d`, `/state/:s/:d/places`, `/state/:s/:d/places/:p`, `/top-places`.
5. `CollectionModel`, shared `collectionController` (`GET /api/featured`, `GET /api/top-places`), `destination_collections` (5 rows), `collection_items` (52 rows), cache tag `'collections_and_featured'`, CIMS, and CTDMS.
6. Shared CSS classes: `.directory-hero`, `.directory-badge`, `.directory-title`, `.directory-subtitle`, `.directory-stats-bar`, `.filter-tabs`, `.filter-tab`, `.explore-btn`, and `DestinationModal` (`type="top-places"`).

## 3. Exact Files & Tests Expected to Change in Phase 2
- **Backend:** `backend/src/models/Search.js` (canonical URLs + alias registry), `backend/src/utils/serializer.js` (replace `west-bengal.html` default), optional controlled data-import workflow for verified `tourist_places` + `tourist_place_sources` + CIMS images + HQ fixes.
- **Frontend:** `frontend/src/App.jsx` (add `/discover`, redirect `/explore` → `/states`, protect `/explore/perfect-match`), `frontend/src/pages/Explore.jsx` (retire legacy grid after relocation), `frontend/src/components/Navbar.jsx` (`startsWith('/explore')` check + `/discover` or `/states` link), `frontend/src/components/Footer.jsx`, `frontend/src/pages/Home.jsx` (`discoverMoreUrl`), `frontend/src/pages/PerfectMatch.jsx` (breadcrumb/return links), `frontend/src/components/DestinationModal.jsx`, grouped `.explore-card` CSS blocks (`style.css`, `motion.css`, `typography.css`, `buttons.css`), `scrollPolicy.js`.
- **Tests to Update (11 frontend + 8 backend identified in read-only audit):**
  - *Frontend:* `exploreFeatures`, `homeDiscoveryCategories`, `attractionsCarousel`, `homeSectionScroll`, `perfectMatch`, `phase8Buttons`, `phase8Typography`, `phase9Motion`, `scrollPolicy`, `smoothScroll`, `stateDirectory`.
  - *Backend:* `phase01CoreInfrastructure`, `httpCacheKillSwitch`, `cimsOutboxAtomicity`, `ctdmsPhase5Blockers`, `separatedAdminRouting`, `batch01Step3a`, `stage04UrlEvolution`, `isolatedDb`.

## 4. Phase 2 Prerequisites & Acceptance Plan
1. **Owner approval of Phase 1** deliverables & explicit sign-off on data-insertion batch scope (separate from Batch 01 WB).
2. **Pre-insert live checks:** Hit Wikimedia Commons `imageinfo/extmetadata` API to re-verify all 17 replacement files (especially `File:Qutb_Minar_,_Delhi.JPG` license & `File:Delhi,_India,_India_Gate.jpg` dimensions); fetch candidate photos for the **60 new `tourist_places`** (this Phase 1 register verified the 17 broken/mismatched *existing* slots; new 60-place photos need a quick Commons API pass before insertion!).
3. **Full-text official verification:** Check raw PDFs of `G.O.Ms.No. 524` (Markapuram — confirm `Bhairavakona` `id=143` reassignment!) & `G.O.Ms.No. 517` (Polavaram — confirm Polavaram mandal placement) + live ASI/OBMS/trust fee sheets where marked `null`.
4. **Gate-level pin check:** Upgrade `map_verification_status` from `map_search_only` → `verified_pin` only after coordinate pin checks.
5. **Test matrix:** Unit + integration tests, Vite build, Playwright desktop/mobile QA across `/`, `/discover`, `/explore` (redirect), `/explore/perfect-match`, `/states`, `/top-places`, `/credits`, and search aliases (`Alleppey`, `Rishikesh`, `Jaipur`, `Goa`, `Sri Vijaya Puram`).
