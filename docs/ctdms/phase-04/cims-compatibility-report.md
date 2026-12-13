# CTDMS Phase 4 — CIMS Compatibility Report (Stage 10)

- **Module:** [cimsCompatibility.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/cimsCompatibility.js)

## Verified Architecture Compatibility
1. **Supported Entity Types:** Strictly restricted to `state`, `district`, and `tourist_place`. Attempting to evaluate or stage `accommodation` as a CIMS entity type returns `REJECTED_UNSUPPORTED_ENTITY_TYPE`, preserving `accommodations.image_url`.
2. **Provenance & Security Gates:** Every candidate requires HTTPS `displayUrl` and `sourcePageUrl` validated through SSRF rules ([urlSecurity.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/utils/urlSecurity.js)), provider identity (`providerName` + `commonsTitle`/`providerImageId`), photographer/attribution, whitelisted license (`CC BY*`, `CC0`, `Public domain`), `authenticityVerified` evidence, and `AIQualityAssessor` compatibility check.
3. **Duplicate & Active-Image Preservation:** Detects duplicate `images` rows via `display_url`, `original_url`, or `(provider_name, provider_image_id)` and preserves any existing `is_active = TRUE` primary mapping unless explicit authorized replacement is invoked.
4. **Phase 4 Freeze Compliance:** Live CIMS mutations, automatic image activation, live `image_jobs` writes, and broken-image backlog corrections remain disabled (`STAGED_ONLY_NO_CIMS_MUTATION`).
