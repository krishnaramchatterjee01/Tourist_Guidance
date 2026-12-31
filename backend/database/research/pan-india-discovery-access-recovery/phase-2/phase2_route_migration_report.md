# Phase 2 Route Migration & `/discover` Relocation Report

- **Date:** `2026-12-30`
- **Phase Boundary:** Phase 2 ONLY — NO Phase 3 deletion and NO `/explore → /states` redirect.

## Summary of Changes
1. **New `/discover` Route:**
   - Created `frontend/src/pages/Discover.jsx` mounting `<ExploreFeaturesHero />` (sole mount point).
   - Registered `<Route path="/discover" element={<Discover />} />` in `frontend/src/App.jsx`.
   - Added `'/discover' -> 'discover'` in `frontend/src/utils/scrollPolicy.js`.
2. **Legacy `/explore` Transitional Preservation:**
   - Removed duplicate `<ExploreFeaturesHero />` mount from `frontend/src/pages/Explore.jsx`.
   - Preserved the complete legacy 16-card grid (`#explore-grid`), search bar (`#explore-search-input`), category filter tabs, and `DestinationModal` (`type="explore"`).
   - Both `/explore` and `/explore.html` remain fully accessible and functional.
3. **Protected `/explore/perfect-match`:**
   - Route and behavior preserved unchanged; Card 01 (`Perfect Match`) on `/discover` verified clicking through directly to `/explore/perfect-match`.
   - Updated breadcrumb/return links in `frontend/src/pages/PerfectMatch.jsx` (`to="/discover"`).
4. **Navigation Entry Points:**
   - `frontend/src/components/Navbar.jsx`: Desktop and mobile `Explore` nav links (`data-nav-theme="explore"` preserved 2× for `phase8Buttons.test.mjs`) now point to `/discover`, with explicit separate predicates for `isDiscoverRoute`, `isPerfectMatchRoute`, and `isLegacyExploreRoute`.
   - `frontend/src/components/Footer.jsx`: Added `Discover Features` (`/discover`) alongside preserved `Explore Directory` (`/explore`), `States & UTs` (`/states`), `Top Places` (`/top-places`), and `Image Credits` (`/credits`).
   - `frontend/src/pages/Home.jsx`: Updated `AttractionsSection` `discoverMoreUrl` from `"/explore"` to `"/states"`.
5. **Canonical API URLs (Zero `.html`):**
   - `backend/src/models/Search.js` now emits canonical `/state/:stateSlug`, `/state/:stateSlug/:districtSlug`, and `/state/:stateSlug/:districtSlug/places/:spotSlug` (with `/places/:spotSlug` and `/top-places` fallbacks).
   - `backend/src/utils/serializer.js` `serializeState()` now emits `/state/:slug` instead of legacy `west-bengal.html?state=:slug` stored in `states.button_url` (`36/36` live rows).

## Verified Deferred to Phase 3
- Retiring `Explore.jsx` legacy 16-card grid, search, tabs, and `DestinationModal` legacy branch.
- Redirecting `/explore` and `/explore.html` → `/states`.
- Shared CSS classes (`.directory-hero`, `.filter-tabs`, `.explore-btn`, etc.) remain untouched.
