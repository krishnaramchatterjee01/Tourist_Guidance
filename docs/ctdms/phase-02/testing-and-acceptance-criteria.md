# CTDMS — Testing & Acceptance Criteria (Phases 3–7)

## 1. Per-Phase Verification Gates (No Postponing Everything to Phase 7)
- **Phase 3 (Database Optimization):**
  - Run `EXPLAIN FORMAT=JSON` on `DistrictModel.getAttractionsFiltered(6)`, `DistrictModel.getBySlug`, and `StateModel.getAll` against `explore_india` clone before and after `006_`.
  - Verify `key` selects new `idx_ei_*` indexes (`rows_examined` proportional to returned district places, **0** multiplicative `17 × 17` CIMS scan) and rollback script cleanly restores prior index state.
- **Phase 4 (CTDMS Engine):**
  - Automated unit + isolated-DB integration tests validating: cross-district slug collision rejection, `map_search_only` invariants, road vs trek distance separation, `ratingValue === null`, rollback restoration, and strict idempotency (`Added: 0, Updated: 0` on repeat apply).
- **Phase 5 (API, Caching & Security):**
  - Measure `/api/states/west-bengal/districts/darjeeling/places` payload bytes (`< 180,000 B`, `>= 60%` reduction from `455,967 B` baseline) while asserting every card field required by [DistrictPlaces.jsx](file:///C:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/DistrictPlaces.jsx) & [DistrictLanding.jsx](file:///C:/Desktop/coding/Tourist_guide%202.0/frontend/src/pages/DistrictLanding.jsx) is present.
  - Measure cold vs warm vs cached (`304 Not Modified` ETag & TTL cache hit) latency cleanly; test cache invalidation immediately upon admin/import mutation.
  - Verify bounded `mysql2` pool handles simulated DB saturation cleanly (`503 Service Unavailable`) instead of unbounded heap growth.
  - Verify CSP `reportOnly: true` -> enforced mode across Home, District, SpotDetail, and Admin pages using Chrome DevTools MCP (`0` CSP violations).
- **Phase 6–7 (Pilot Integration & Larger-Dataset Workload Suite):**
  - Verify cold, warm, cached, and moderate concurrent read benchmarks across expanded multi-district DB (`400+` places locally, extrapolated cautiously without fabricating production guarantees).
  - Run Playwright E2E regression (`1440×900` & `390×844`) across Purulia (`56`), Darjeeling (`78`), Kalimpong, Jalpaiguri, and Alipurduar confirming intact `5/4/3/2/2` grids, categories, filtering, detail-page compact notes, hotel images, and `0` console errors.
