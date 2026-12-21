# Batch 01 — Step 3A: Application Safety and Legacy Integration Remediation Report

**Status:** `BATCH_01_STEP3A_COMPLETE`  
**Stage 4 Status:** `STAGE_04_VERIFICATION_DEFERRED`  
**Base Branch / HEAD:** `mcp-and-ctdims-integration` / `be1abe7c3b0f22776cc06e264412090c168f3918`  
**Step 3 Baseline Inventory SHA-256:** `440cf6b52f9157b52fa58cb7a7051ffbde0b043c42b1e5bc78757f2c47bd3aee`

## 1. Publication Visibility (`informational_only`)
- **Backend Models & Controllers:**
  - `backend/src/models/Place.js`: Restricted `getAll`, `countAll`, `getNearbyInDistrict`, `getByDistrictId`, and `getByStateSlug` to visitable statuses (`'publishable'`, `'publishable_with_advisory'`) by default via `COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')`. Preserved `getById` and `getByDistrictAndSlug` access to `'informational_only'` so direct detail links continue serving full informational advisories.
  - `backend/src/models/District.js` & `backend/src/controllers/districtController.js` & `backend/src/cache/readCache.js`: Restricted `countPublishedAttractions`, default `getAttractionsFiltered`, Top Rated, Offbeat, and `district.attractions` (`DistrictDetail`) to ordinary visitable statuses (`'publishable'`, `'publishable_with_advisory'`). Added explicit opt-in `?includeInformational=true` (for unfiltered/all listing only, cache-key partitioned via `:info=1|0`) returning `'informational_only'` items separately in `data.informationalPlaces` rather than inside `data.places`.
  - `backend/src/models/Collection.js`: Added schema-capable join to `tourist_places` (`ci.place_id`) filtering featured collections (`explore`, `top-places`, home sliders) so `informational_only` and unpublished linked destinations cannot appear in curated collections.
  - `backend/src/models/Search.js` & `backend/src/config/schemaCapabilities.js`: Excluded `informational_only` from `SearchModel.search()` ordinary attraction search results and added `hasPublicAccessStatus` schema capability so enriched environments project canonical detail URLs (`/state/:stateSlug/:districtSlug/places/:slug`) and access metadata instead of hardcoded `/top-places.html`.
- **Frontend Partitioning:**
  - `frontend/src/utils/districtPlaces.js`, `frontend/src/services/api.js`, `frontend/src/pages/DistrictPlaces.jsx`, `frontend/src/pages/DistrictDetail.jsx`, and `frontend/districts.css`: Added `isVisitablePublicPlace` and `partitionDistrictPlacesByVisibility` so `informational_only` and unpublished records cannot render inside `#dpl-spots-grid` or `Must-Visit Places`. Informational entries retrieved via `?includeInformational=true` render in a distinct, non-promotional `aside#dpl-informational-references` list linking directly to their advisory detail page.

## 2. Advisory Presentation, Map Guards & Closed Accommodation Safety
- **Summary DTO Propagation:** Added `physical_accessibility`, `public_access_status`, `travel_advisory_status`, and `publication_status` to `PLACE_SUMMARY_ENRICHED_COLS` in `Place.js` and `District.js`, moved those 4 scalar enums out of `PLACE_DETAIL_ONLY_FIELDS` into `serializePlaceSummary` (`backend/src/utils/serializer.js`), and exposed governance + routing metadata on `serializeExploreItem` / `serializeTopPlaceItem`. Heavy detail narrative/JSON fields remain strictly in `PLACE_DETAIL_ONLY_FIELDS`.
- **Card & Modal Map Safety:** Replaced unconditional `spot.mapUrl || ...` links in `DistrictPlaces.jsx`, `DistrictDetail.jsx`, `AttractionModal.jsx`, and `DestinationModal.jsx` with `buildGoogleMapsDestinationUrl(...)` so `directionsEnabled === false` and `map_search_only` destinations consistently fall back to search-only Google Maps links (`data-map-mode="search-only"`). External cards keep zero restriction-badge clutter in compliance with the existing placement invariant; `AttractionModal.jsx` and `DestinationModal.jsx` render inline `RestrictionBadge` notes inside modals alongside `SpotDetail.jsx`.
- **Non-Operational Accommodations (Hollong Guard):** Added `isClosedOrUnverifiedAccommodation` to `frontend/src/utils/spotDetailViewModel.js` inside `formatHotelCards` so closed, under-reconstruction, unverified, or rejected accommodations (e.g., Hollong Forest Bungalow under post-2024 fire reconstruction) cannot appear as active bookable stays.

## 3. Legacy Identity Reconciliation (`ID 3`, `ID 34`, `ID 35`)
Documented in [legacy-identity-reconciliation-plan.json](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/database/research/batch-01-step3a/legacy-identity-reconciliation-plan.json) and verified offline against `reconcileManifestWithDb` using synthetic DB identities (zero live DB queries):
- **ID 3 (`jayanti-river-mahakal-cave`):** Preserves legacy DB ID `3`, slug `jayanti-river-mahakal-cave`, and `source_id` anchored to `Jayanti`, separates trek-only `mahakal-cave` (`directionsEnabled: false`), and queues CIMS primary image replacement for Phase 6.
- **ID 34 (`murti-river`):** Preserves legacy DB ID `34`, slug `murti-river`, and `source_id` anchored to `Murti River` in Jalpaiguri (`district_id = 9`), separating `chapramari-wildlife-sanctuary` as an independent Top Rated record.
- **ID 35 (`samsing`):** Preserves legacy DB ID `35`, slug `samsing`, and `source_id` in Matiali CD Block / Jalpaiguri (`district_id = 9`), separating `suntalekhola` and `rocky-island` cleanly under Gorubathan CD Block / Kalimpong (`district_id = 11`).

## 4. Verification Summary (Requirement-Based, Zero Live DB Execution)
- `node --test backend/tests/unit/batch01Step3a.test.js backend/tests/unit/stage04Search.test.js frontend/tests/districtPlaces.test.mjs frontend/tests/spotDetailViewModel.test.mjs`: **29/29 PASS** (`4/4`, `7/7`, `10/10`, `8/8`)
- `node --permission --allow-fs-read=backend backend/tests/unit/batch01Technical.test.js`: **10/10 PASS** (confirms zero tampering with Step 2/3 artifacts)
- `npm --prefix frontend run build`: **PASS** (`68` modules transformed cleanly)
- `node --test backend/tests/integration/ctdmsPhase5Unit.test.js`: **24/25 PASS** (tests `#1`–`#22`, `#24`–`#25` pass including `PlaceSummaryDTO` / directions / security headers; pre-existing `#23` fails solely because `.env` targets `explore_india` while `NODE_ENV=test` forbids live DB config resolution in `databasePolicy.js`)
- Live database / Stage 4 / Stage 5 / Step 4 apply / Git writes: **NOT EXECUTED** (`STAGE_04_VERIFICATION_DEFERRED` preserved).
