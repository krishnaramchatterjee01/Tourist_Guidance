# CTDMS Phase 4 — Reconciliation Engine Report (Stage 6)

- **Module:** [reconciliationEngine.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/reconciliationEngine.js)
- **Matching Hierarchy (Strict Precedence):**
  1. Authorized `existingDbPlaceId` (from `legacyReconciliation` / manifest entry)
  2. Immutable `source_id`
  3. `(district_id, slug)` within target district

## Conflict Blocking & Protection Behavior
- **Conflicting Identity Block (`CONFLICTING_IDENTITY_MATCH`):** When Priority 1, 2, or 3 resolve to different database place IDs, reconciliation immediately blocks the candidate instead of guessing.
- **Cross-District Ownership Block (`CROSS_DISTRICT_OWNERSHIP_CONFLICT`, `SOURCE_ID_CROSS_DISTRICT_COLLISION`):** Prevents silently reassigning an existing record or accommodation across district boundaries.
- **Global Slug Collision Block (`GLOBAL_SLUG_COLLISION`):** Scans all existing places globally across districts before allowing new slug creation.
- **Legacy Anchor Protection (`LEGACY_BATCH01_ANCHOR_PROTECTED`):** Blocks accidental modification of Batch 01 seed IDs `3`, `34`, and `35` during Phase 4 (reserved for Phase 6).
- **Non-Merging Fuzzy Advisories:** Token-overlap scoring emits informational `fuzzyAdvisories` only and never performs automatic merges or deletes.
