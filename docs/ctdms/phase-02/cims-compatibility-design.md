# CTDMS Phase 2 — CIMS Compatibility Design

## 1. Preserved CIMS Contracts
CTDMS treats existing CIMS tables (`images`, `entity_images`, `image_quality_assessments`, `image_replacement_history`, `image_verification_logs`, `image_jobs`) as **stable downstream dependencies**:
- **`entity_images.entity_type`:** Remains strictly `ENUM('state', 'district', 'tourist_place')`. **No accommodation entity type is added.**
- **Accommodations Contract:** Continues reading/writing `accommodations.image_url` cleanly (`serializeAccommodation` in `backend/src/utils/serializer.js`), keeping `NULL` for unverified/copyrighted stays (`41/53` currently) so neutral dark-gradient cards render honestly.
- **Legacy Fallback Field (`tourist_places.image_url`):** Preserves `'/images/destination-placeholder.svg'` or validated short HTTPS display URLs (`<= 500` chars) only after primary `entity_images` resolution (`resolveEntityImageContract`).

## 2. CTDMS-to-CIMS Integration Boundary

```mermaid
flowchart LR
    M["CTDMS Manifest image-candidates.json"] --> V["License & SSRF Validator"]
    V -->|"Unapproved / Pending Activation"| B["Keep Placeholder & Image Backlog"]
    V -->|"Explicitly Approved CIMS Promotion"| R["Register / Reuse images Row (content_hash / provider_image_id)"]
    R --> E["Deactivate Old entity_images (is_active=0) & Insert Active Primary"]
    E --> H["Write image_replacement_history"]
```

## 3. Compatibility Rules & Future CIMS Dependencies
1. **No Unrequested CIMS Activation:** CTDMS ingestion of destination metadata MUST support keeping `cimsActivationStatus: "staged_research_only_not_activated"` (rendering neutral placeholder) until CIMS promotion is separately approved.
2. **Idempotent Reuse:** Lookup existing `images` by `(provider_name, provider_image_id)` or `original_url` before inserting so re-running CTDMS never duplicates `images` rows or creates >1 active `primary` mapping per entity.
3. **Predicate Index Dependency (`FIND-CIMS-01`):** Phase 3's `idx_ei_place_lookup` / `idx_ei_district_lookup` / `idx_ei_state_lookup` indexes are required before scaling CIMS joins across 784 districts.
4. **Deferred Post-CTDMS Work:** Fixing the 28 existing `status = 'broken'` CIMS rows, extending CIMS verification workflows to `accommodations`, and implementing regional local image mirroring remain explicitly deferred to a separate CIMS Phase after CTDMS foundation.
