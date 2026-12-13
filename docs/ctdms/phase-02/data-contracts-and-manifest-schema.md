# CTDMS Phase 2 — Data Contracts & Manifest Schema

## 1. Declarative District Manifest (`manifest.json`)
Every CTDMS integration unit (starting with Batch 01 districts) declares a single canonical manifest rather than hardcoding file paths in scripts:

```json
{
  "$schema": "https://explore-india.internal/schemas/ctdms-manifest-v1.json",
  "manifestVersion": "1.0.0",
  "stateSlug": "west-bengal",
  "districtSlug": "kalimpong",
  "districtIdExpected": 11,
  "districtAbout": "Verified administrative district overview...",
  "inputs": {
    "destinations": "kalimpong-destinations.json",
    "accommodations": "kalimpong-accommodations.json",
    "distances": "kalimpong-distances.json",
    "imageCandidates": "kalimpong-image-candidates.json",
    "sources": "kalimpong-source-register.json",
    "reconciliationRules": "../batch-01-cross-district-reconciliation.json"
  },
  "legacyReconciliation": [],
  "policyFlags": {
    "allowNewDistrictInsertion": false,
    "allowSchemaMigration": false,
    "activateCimsMappings": false,
    "requireDryRunApproval": true
  }
}
```

## 2. Canonical Destination Record Contract (Preserving Verified & Unknown Invariants)
- **Identity & Hierarchy:** `sourceId` (immutable `<state>-<district>-<slug>`), `stateSlug`, `districtSlug`, `slug`, `name`, `bengaliName`, `alternativeNames[]`, `administrativeBlock`.
- **Classification (Editorial Only):** `isTopRated` XOR `isOffbeat`, `badge` (`Top Rated` | `Offbeat`), `ratingValue: null` (never fabricated!).
- **Location Invariant:**
  - Verified pin: numeric `latitude`, `longitude` within district bbox, `mapVerificationStatus` (`osm_verified` | `official_verified` | `google_maps_verified`), `mapUrl: "https://www.google.com/maps?q=lat,lon"`.
  - Search-only fallback: `latitude: null`, `longitude: null`, `directionsEnabled: false`, `mapVerificationStatus: "map_search_only"`, `mapUrl: "https://www.google.com/maps/search/?api=1&query=..."`.
- **Verification Invariants:** `visitorInfo.entryFeeStatus` & `openingHoursStatus` (`free` | `paid` | `verified_schedule` | `daylight_only` | `unconfirmed`), `publicationStatus` (`publishable` | `publishable_with_advisory` | `informational_only` | `pending_verification` | `rejected_merged`).
- **Distance Mode Separation:** `roadDistanceKm` (driving routes ONLY via OSRM) MUST remain `null` on `trek_only_final_segment` records (`trekDistanceKm` populated separately); missing endpoints MUST retain `verificationStatus: "unknown_coordinates_unpinned"`.

## 3. Source & Image Provenance Contract
- Every external photo staged for CIMS MUST declare `imageSource`, `commonsTitle` / provider ID, `candidateDisplayUrl` (HTTPS only, SSRF-checked), `sourcePageUrl`, `photographer`, `license` (`CC BY*`, `CC0`, `Public domain`), and `authenticityVerified: true`.
- Destinations without verified open photography stay in `<d>-image-backlog.json` and resolve to `'/images/destination-placeholder.svg'`.
