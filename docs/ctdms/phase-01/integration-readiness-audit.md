# CTDMS Phase 1A — Data Integration Readiness Audit

## 1. Existing Assets & Reference Pipelines
- **Reference Integrations:** Purulia (`56` live spots, `validatePuruliaDataset.js`, `importPuruliaPilot.js`) and Darjeeling (`78` live spots, `validateDarjeelingDataset.js`, `importDarjeelingDistrict.js`).
- **Staged Batch 01 Datasets (Not Imported):** `backend/database/research/batch-01/` — Kalimpong (`53` approved), Jalpaiguri (`25` approved), Alipurduar (`17` approved), validated via `validateBatch01Datasets.js` (`errors: 0`).

## 2. Findings
- **FIND-INT-01 (High — District-Specific Importer Scripts Instead of Reusable CTDMS Engine):**
  - **Affected component:** `backend/scripts/importPuruliaPilot.js`, `backend/scripts/importDarjeelingDistrict.js`, `backend/scripts/`
  - **Evidence reference:** `backend/scripts/importDarjeelingDistrict.js` L18–60 and directory listing (`140+` ad-hoc migration/curation/sync scripts)
  - **Current observed behavior:** Each district uses a bespoke standalone Node script with hardcoded district lookups, manual dry-run builders, and custom JSON loaders rather than a declarative CTDMS schema-driven importer.
  - **Severity:** High
  - **Potential impact:** Scaling to 784 Indian districts via per-district scripts is error-prone and unmaintainable.
  - **Verification status:** Verified via `backend/scripts/` inspection and `importDarjeelingDistrict.js`.
  - **Relevant limitations:** Read-only inspection; Batch 01 importer not yet authored.

- **FIND-INT-02 (Medium — Legacy Live Seed Defects Pending Cross-District Pipeline):**
  - **Affected component:** Pre-existing `tourist_places` seed records (`id=3` Alipurduar caterpillar image; `id=35` Jalpaiguri/Kalimpong `samsing-suntalekhola` overlap)
  - **Evidence reference:** Batch 01 reconciliation artifacts & live DB `tourist_places`
  - **Current observed behavior:** Legacy rows remain in `explore_india` with cross-district/image issues requiring controlled upsert/split rules in CTDMS ingestion.
  - **Severity:** Medium
  - **Potential impact:** Without cross-district reconciliation enforcement, importing Batch 01 can create duplicate/conflicting slugs.
  - **Verification status:** Verified via Batch 01 research artifacts & live DB.
  - **Relevant limitations:** Excluded from Phase 1A modification per strict read-only rules.
