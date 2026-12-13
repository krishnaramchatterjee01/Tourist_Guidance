# CTDMS Phase 2 — Backend & API Design

## 1. Frontend Consumer Field Audit (Preserving Zero-Breakage Compatibility)
Verified directly against [DistrictPlaces.jsx](file:///C:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/DistrictPlaces.jsx), [DistrictLanding.jsx](file:///C:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/DistrictLanding.jsx), and [districtPlaces.js](file:///C:/Desktop/coding/Tourist_guide%202.0/frontend/src/utils/districtPlaces.js):
- **`DistrictLanding.jsx`** uses `district.attractions` purely for case-insensitive client-side autocomplete (`name`, `bengaliName`, `alternativeNames`, `administrativeBlock`, `location`, `category`, `highlights`).
- **`DistrictPlaces.jsx`** renders cards using strictly: `id`, `slug`, `sourceId`, `name`, `bengaliName`, `alternativeNames`, `administrativeBlock`, `location`, `description`, `category`, `badge`, `isOffbeat`, `isTopRated`, `isPopular`, `ratingValue`, `ratingScale`, `ratingReviewCount`, `mapUrl`, `mapQuery`, `latitude`, `longitude`, `mapVerificationStatus`, `directionsEnabled`, and CIMS primary/backup fields (`image`, `onlineImageId`, `provider`, `photographer`, `license`, `attribution`, `sourcePageUrl`, `backupImage`, `backupOnlineImageId`, `backupImageMeta`).
- **Excluded Safely From Listing Summary DTO:** `aboutText`, `historyText`, `culturalNaturalSignificance`, `localLegends`, `thingsToDo`, `localFoodCulture`, `visitorInfo`, `transportInfo`, `accessibilityDetails`, `safetyNotes`, `budgetInfo`, `verificationMetadata` (kept exclusively in full **`PlaceDetailDTO`** returned by `/api/places/:id` and `/api/states/:state/districts/:district/places/:spotSlug`!).
- *Edge-case Note:* `AttractionModal` fallback triggers ONLY when `spot.slug` is null (`!spotDetailUrl`). Since all valid DB places require non-null slugs, `PlaceDetailDTO` loads seamlessly on `Explore` click. Adding `?fields=full` opt-in preserves 100% legacy fallback compatibility if ever needed.

## 2. API DTO Separation & Compatibility Contract (`REC-02`)
| Endpoint | Proposed DTO Projection | Pagination Strategy (Decision 2) | Target Improvement |
|---|---|---|---|
| `GET /api/states/:stateSlug/districts/:districtSlug` | `DistrictDTO` + `attractions: PlaceSummaryDTO[]` | Full attractions summary list preserved for DistrictLanding autocomplete | Removes ~60–70% heavy narrative/JSON payload |
| `GET /api/states/:stateSlug/districts/:districtSlug/places` | `places: PlaceSummaryDTO[]` | Optional `?page=&limit=` (`limit=all` or high transition default `200`, returning `pagination: { totalCount, page, limit, totalPages, hasMore }`) — never silently truncates! | Cuts `455,967` bytes toward `< 180,000` bytes on Darjeeling |
| `GET /api/states/:stateSlug/districts/:districtSlug/places/:spotSlug` | `PlaceDetailDTO` + `accommodations` + `sources` + `nearbyAttractions` (`PlaceSummaryDTO[]`) | N/A | Full rich detail payload preserved |

## 3. Boot-Time Schema Capability Detection & Lightweight State Lookup (`REC-03`)
- **Boot Capability Cache (`schemaCapabilities.js`):** Replace per-request `SHOW COLUMNS FROM tourist_places LIKE 'publication_status'` inside `DistrictModel.hasEnrichmentColumns(pool)` and `PlaceModel` with a cached async singleton (`Promise`-memoized once per process with a `resetSchemaCapabilityCache()` test helper for isolated DB suites).
- **Lightweight `StateModel.getIdentityBySlug(stateSlug)`:** District controllers (`getDistrictsByState`, `getDistrictDetails`, `getDistrictPlaces`, `getDistrictPlaceDetail`) currently call full `StateModel.getBySlug` (joining `entity_images` + `images` **3 times**: primary, backup, hero) just to validate parent state existence and read `id, name, slug, capital`. Replacing those 4 checks with `SELECT id, name, slug, capital FROM states WHERE slug = ? LIMIT 1` removes 6 unnecessary LEFT JOINs per district page load!

## 4. Validation, Error Handling & Search Deferral
- Enforce strict integer bounds on optional `page` (`>= 1`) and `limit` (`1..200` or `'all'`), rejecting malformed negative/non-numeric pagination values cleanly with `400 Bad Request`.
- Search engine redesign (9-column `LOWER/LIKE/REPLACE` in `District.js`) remains explicitly deferred until final project stage per Section 13; listing DTO projection cleanly isolates filter SQL while keeping identical response shapes.
