# CTDMS Phase 1A — Architecture Inventory

- **Workspace:** `C:\Desktop\coding\Tourist_guide 2.0`
- **Git Branch:** `mcp-setup` (`git status -s` clean prior to creating `docs/ctdms/phase-01/`)
- **Runtime Stack:** React `18.3.1` (`react-router-dom@^6.28.0`, Vite `6.x`), Node.js `v24.20.0`, Express `4.21.2`, MySQL `8.0.46` (`InnoDB`, `utf8mb4_unicode_ci`).

## 1. Backend Component Layout (`backend/src/`)
- **Entry & HTTP App:** `server.js`, `app.js` (Helmet with `contentSecurityPolicy: false`, CORS whitelist, `express.json({ limit: '1mb' })`, `requestLogger`, `apiLimiter`, `/api` router, static public/dist fallback, `errorHandler`).
- **Database Config:** `config/db.js` (`mysql2/promise` pool: `connectionLimit: 15`, `maxIdle: 10`, `idleTimeout: 60000`, `queueLimit: 0`), `config/env.js`.
- **Routing & Middleware:** `routes/api.js`, `middleware/adminAuth.js`, `middleware/rateLimiter.js`, `middleware/requestLogger.js`, `middleware/errorHandler.js`.
- **Models & Controllers:** `State` (`stateController`), `District` (`districtController`), `Place` (`placeController`), `Collection` (`collectionController`), `Search` (`searchController`), `imageController`.
- **CIMS Services & Datasets:** `services/images/imageService.js`, `imageVerifier.js`, `imageRecovery.js`, `imageCollector.js`, `imageDeduplicator.js`, `imageEnhancer.js`, `aiQualityAssessor.js`, `imageProviderManager.js`, `imageScheduler.js`, `providers/{wikimediaProvider,openverseProvider,unsplashProvider,baseProvider}.js`, plus **38 static JSON files** (`verifiedWbDataset.json`, `verifiedTouristPlacesDataset.json`, etc.).
- **Migrations (`backend/database/migrations/`):** `001_initial_schema.sql` through `005_purulia_pilot_enrichment.sql` (all 5 recorded in `schema_migrations`).

## 2. Representative Data Flow (Observed)
1. **Browser -> API:** `http://localhost:3000/district/darjeeling/places` triggers `GET /api/states/west-bengal/districts/darjeeling/places?category=all` (React 18 StrictMode in dev aborts the initial fetch with `net::ERR_ABORTED` before the second succeeds `[200]`).
2. **Backend -> MySQL:** `districtController.getDistrictPlaces` calls `StateModel.getBySlug`, `DistrictModel.getBySlug`, and `DistrictModel.getAttractionsFiltered` (`SHOW COLUMNS` probe + `SELECT p.*` with 4 CIMS LEFT JOINs).
3. **Serialization -> Response:** `serializer.js` maps DB columns + JSON text fields (`visitor_info_json`, `accessibility_details_json`, etc.) + CIMS image metadata into a `455,967`-byte JSON response with `Cache-Control: null`.

## 3. Source-of-Truth & Data Duplication Findings
- **FIND-ARCH-01**
  - **Affected component:** `backend/src/services/images/*.json` & `backend/database/research/` vs MySQL (`explore_india`)
  - **Evidence reference:** Directory listing of `backend/src/services/images/` (`38` static JSON datasets) and `backend/database/research/` (`purulia/`, `darjeeling/`, `batch-01/`)
  - **Current observed behavior:** Static JSON datasets coexist in both application service folders (`services/images/`) and database research folders (`database/research/`), alongside live MySQL tables (`tourist_places`, `images`, `entity_images`).
  - **Severity:** Medium
  - **Potential impact:** Risk of stale static snapshots drifting from live MySQL records as more districts are onboarded without a unified CTDMS ingestion pipeline.
  - **Verification status:** Verified via filesystem inspection.
  - **Relevant limitations:** Read-only audit did not inspect contents of all 38 state JSON files beyond filenames.
