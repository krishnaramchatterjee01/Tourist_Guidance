# CTDMS Phase 5 — API DTO Contract & Payload Optimization Report (`REC-02`)

**Verified Isolated Database:** `explore_india_phase5_test` (`phase5_test_user@127.0.0.1`)

## 1. DTO Separation Summary

Listing endpoints now project and return lightweight `PlaceSummaryDTO` objects by default, while full detail endpoints and explicit `?fields=full` requests return the complete `PlaceDetailDTO`:

- **`PlaceSummaryDTO` (`serializePlaceSummary` in `backend/src/utils/serializer.js`):**
  Retains all fields required by `DistrictLanding.jsx` autocomplete, `DistrictPlaces.jsx` card grids, `DistrictDetail.jsx` (`AttractionModal`), and `SpotDetail.jsx` `nearbyAttractions` cards:
  `id`, `name`, `bengaliName`, `alternativeNames`, `slug`, `administrativeBlock`, `category`, `secondaryCategories`, `location`, `description`, `image`, `thumbnailUrl`, `backupImage`, `backupOnlineImageId`, `backupImageMeta`, `onlineImageId`, `provider`, `photographer`, `license`, `attribution`, `sourcePageUrl`, `imageStatus`, `isPlaceholder`, `latitude`, `longitude`, `mapQuery`, `mapUrl`, `mapVerificationStatus`, `directionsEnabled`, `highlights`, `bestTime`, `badge`, `isPopular`, `isOffbeat`, `isTopRated`, `ratingValue`, `ratingScale`, `ratingReviewCount`, `stateId`, `districtId`.
- **`PlaceDetailDTO` (`serializePlace` extending `serializePlaceSummary`):**
  Retains all heavy detail narrative, relational metadata, JSON blocks, and redundant `imageMeta`/`backup*` duplicates (`PLACE_DETAIL_ONLY_FIELDS`):
  `sourceId`, `nearestTownVillage`, `parentPlaceSlug`, `providerImageId`, `licenseUrl`, `backupThumbnailUrl`, `backupPhotographer`, `backupLicense`, `backupLicenseUrl`, `backupAttribution`, `backupSourcePageUrl`, `backupProvider`, `imageMeta`, `googlePlaceId`, `physicalAccessibility`, `publicAccessStatus`, `travelAdvisoryStatus`, `publicationStatus`, `decisionReason`, `ratingSource`, `ratingLastChecked`, `aboutText`, `historyText`, `culturalNaturalSignificance`, `localLegends`, `thingsToDo`, `localFoodCulture`, `nearbyAttractions`, `visitorInfo`, `transportInfo`, `accessibilityDetails`, `safetyNotes`, `budgetInfo`, `verificationMetadata`.

## 2. Measured Uncached Payload Reduction (Baseline vs DTO + SQL Checkpoint)

| Endpoint | Baseline Bytes | Phase 5 DTO Bytes | Reduction | Gzip Before -> After | Target Check |
|---|---:|---:|---:|---:|---|
| `GET /api/states/west-bengal/districts/darjeeling/places` | `455,967 B` | `143,522 B` | **-68.52%** | `45,448 B` -> `19,271 B` | `< 180,000 B` & `>= 60%` MET |
| `GET /api/states/west-bengal/districts/darjeeling` | `455,843 B` | `143,257 B` | **-68.57%** | `45,392 B` -> `19,138 B` | **-68.57%** |
| `GET /api/states/west-bengal/districts/purulia/places` | `316,700 B` | `97,721 B` | **-69.14%** | `36,494 B` -> `15,079 B` | **-69.14%** |
| `GET /api/states/west-bengal/districts/purulia` | `316,576 B` | `97,456 B` | **-69.22%** | `36,442 B` -> `14,958 B` | **-69.22%** |
| `GET /api/states/west-bengal/districts/darjeeling/places/batasia-loop-war-memorial` | `42,676 B` | `25,842 B` | **-39.45%** | `7,303 B` -> `6,195 B` | Full `place` preserved; `nearbyAttractions` compacted |
| `GET /api/states/west-bengal/districts/darjeeling/places?fields=full` | `455,967 B` | `456,105 B` | Compatibility preserved | `45,448 B` -> `45,639 B` | Opt-in legacy contract intact |

## 3. SQL Projection Alignment

`DistrictModel.getAttractionsFiltered` (`backend/src/models/District.js`) and `PlaceModel.getAll` / `PlaceModel.getNearbyInDistrict` (`backend/src/models/Place.js`) select explicit summary columns (`PLACE_SUMMARY_ENRICHED_COLS` / `PLACE_SUMMARY_BASE_COLS`) unless `fields === 'full'`, avoiding reading heavy TEXT/JSON detail columns during listing requests.
