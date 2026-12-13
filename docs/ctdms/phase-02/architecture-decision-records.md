# CTDMS Phase 2 — Architecture Decision Records (ADRs)

## ADR-01: Legacy Seed Record Reconciliation Strategy (Owner Decision 1)
- **Findings:** `FIND-INT-02` (`EV-DB-COUNTS`)
- **Decision:** Reconcile pre-existing Alipurduar ID `3` (`jayanti-river-mahakal-cave` caterpillar image) and Jalpaiguri ID `35` (`samsing-suntalekhola`) & ID `34` (`murti-river-chapramari-wildlife-sanctuary`) via a staged, pre-backed-up reconciliation step inside the Batch 01 integration workflow rather than ad-hoc manual SQL.
- **Rules:** Preserve existing `id`, `slug`, and inbound route links (`jayanti-river-mahakal-cave`, `samsing-suntalekhola`, `murti-river-chapramari-wildlife-sanctuary`) as canonical or explicitly redirected slugs; never silently `DELETE` historical IDs. Deactivate superseded CIMS `entity_images` rows (`is_active = 0`) and insert `image_replacement_history` rather than mutating old `images` rows in place.
- **Alternatives Considered:** Deleting legacy rows ID `3` / `34` / `35` and re-inserting clean rows. Rejected because existing bookmarks/routes and FK history break.

## ADR-02: Backward-Compatible Pagination & Summary DTOs (Owner Decision 2, REC-02)
- **Findings:** `FIND-API-01`, `FIND-SCALE-01` (`EV-API-PERF`, `EV-CODE-DISTRICT`)
- **Decision:** Split `DistrictModel` projections into a lightweight `PlaceSummaryDTO` for `getDistrictDetails` and `getDistrictPlaces` (dropping `aboutText`, `historyText`, `visitorInfo`, `transportInfo`, `accessibilityDetails`, `safetyNotes`, `budgetInfo`, `verificationMetadata`), while keeping `?limit=all` / default compatible full-district return during transition and introducing optional `?page=&limit=` parameters (`pagination` metadata without silent truncation).
- **Alternatives Considered:** Immediate hard-cap `limit=20` page slicing. Rejected because current `DistrictPlaces.jsx` client UI renders the full 5/4/3/2/2 district grid without a page-switcher bar yet and owner explicitly prohibited breaking existing grids.

## ADR-03: Database Privilege Separation (Owner Decision 3, REC-04, REC-07)
- **Findings:** `FIND-SEC-01` (`EV-DB-GRANTS`, `EV-CODE-DBPOOL`)
- **Decision:** Define five least-privilege MySQL accounts cleanly separated by blast radius:
  1. `explore_api_runtime`: `SELECT` on catalog/CIMS tables + `INSERT/UPDATE` ONLY on failure/job logging (`image_verification_logs`, `image_jobs`, `images` status counters for `reportFailure`) — zero DDL, zero catalog writes.
  2. `explore_cims_admin`: Catalog `SELECT` + `INSERT/UPDATE` on `images`, `entity_images`, `image_replacement_history`, `image_quality_assessments`, `image_verification_logs`.
  3. `explore_ctdms_importer`: Transactional `SELECT/INSERT/UPDATE` on core catalog, accommodations, sources, CIMS mapping tables — zero `DROP/ALTER/GRANT`.
  4. `explore_migrator`: DDL (`CREATE/ALTER/INDEX`) + `schema_migrations` — invoked strictly offline during authorized migration windows.
  5. `mcp_readonly`: Already verified (`SELECT ONLY` on `explore_india.*`).
- **Alternatives Considered:** Single shared `root` or read-write app user for all runtime & scripts. Rejected per defense-in-depth requirements.

## ADR-04: Helmet Content Security Policy Rollout (Owner Decision 4, REC-07)
- **Findings:** `FIND-SEC-01` (`EV-CODE-DBPOOL`)
- **Decision:** Replace `helmet({ contentSecurityPolicy: false })` with an explicit multi-origin CSP initially deployed in `reportOnly: true` mode in staging/dev QA (`default-src 'self'`, `img-src 'self' data: https://upload.wikimedia.org https://thumb.wikimedia.org https://live.staticflickr.com https://pd.w.org https://wbcadc.com https://www.kushalpalli.in https://ajodhyaflametree.com` or vetted HTTPS accommodation origins, `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`, `font-src 'self' https://fonts.gstatic.com`, `connect-src 'self'`), verifying zero Chrome DevTools violations before switching `reportOnly: false`.

## ADR-05: In-Process Bounded TTL Cache Instead of Redis (REC-05)
- **Decision:** Use a zero-dependency in-process LRU/TTL `Map` cache (max entries bounded, e.g., `500` keys) paired with HTTP `ETag` + `Cache-Control` and explicit invalidation hooks inside CTDMS/CIMS mutation paths. Defer Redis unless multi-node horizontal scaling requires shared cache coherence.
