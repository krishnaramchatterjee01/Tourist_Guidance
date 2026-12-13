# CTDMS Phase 2 — Architecture Blueprint

- **System:** Explore India — Centralized Tourism Data Management System (CTDMS)
- **Workspace:** `C:\Desktop\coding\Tourist_guide 2.0` (`mcp-and-ctdims-integration` branch)
- **Target Scale:** Support clean expansion across all **36** states/UTs and **784** districts (`explore_india`, MySQL `8.0.46`).

## 1. End-to-End Architecture Overview

```mermaid
flowchart TB
    subgraph Client["React 18 + Vite Frontend (CORS + Tested CSP)"]
        Home["Home / States Directory"]
        DL["DistrictLanding (Summary Autocomplete)"]
        DPL["DistrictPlaces (5/4/3/2/2 Grid + Filters)"]
        SD["SpotDetail (Full Detail + Hotels + Maps)"]
    end

    subgraph API["Express 4 Backend (Node.js v24)"]
        MW["Helmet + CORS + RateLimit + ETag/CacheControl"]
        CTRL["Thin Controllers (Validated Params)"]
        CACHE["Bounded In-Process TTL Cache"]
        MOD["Models (Light vs Full Projections + Boot Schema Flags)"]
        AUTH["Admin HMAC + CSRF + Revocation Store"]
    end

    subgraph CTDMS["Offline / Admin CTDMS Pipeline (CLI / Worker)"]
        ENG["Declarative Manifest Engine"]
        VAL["Schema + Geo + Alias + Cross-District Validators"]
        SNAP["Pre-Change Snapshot + Idempotent Tx Importer"]
        BG["Async Verification Workers (Wikimedia / OSRM / Nominatim)"]
    end

    subgraph DB["MySQL 8.0.46 (InnoDB, Least-Privilege Roles)"]
        CORE["states, districts, tourist_places, accommodations, links, sources"]
        CIMS["images, entity_images, image_verification_logs (Preserved Contract)"]
    end

    Client -->|"HTTPS / JSON"| MW --> CTRL --> CACHE --> MOD --> DB
    AUTH --> CTRL
    CTDMS -->|"Dry-Run / Snapshot / Transactional Upsert + Cache Invalidate"| DB
    CTDMS -.->|"Invalidates Catalog Keys"| CACHE
```

## 2. Core Design Principles
1. **Preserve Existing Stack & UI Fidelity:** Keep React 18, Express 4, MySQL 8.0.46, and CIMS `entity_type` (`state`, `district`, `tourist_place`). Zero search-engine changes (deferred to final stage).
2. **Hot vs Cold Data Separation:** Listing routes return lightweight `PlaceSummaryDTO` (stripping narrative/JSON detail blobs), while `SpotDetail` retrieves `PlaceDetailDTO` + accommodations + sources.
3. **Predicate-Aligned Indexing:** Align `entity_images` and `tourist_places` composite indexes to actual query filters/sorts (`REC-01`, `REC-08`), avoiding multiplicative CIMS join fan-out.
4. **Canonical Source of Truth:** MySQL serves live runtime reads; research JSONs serve strictly as versioned ingestion inputs & provenance logs.
5. **Least Privilege & Bounded Resources:** Separate DB accounts for Public API (`SELECT` + log append), Admin CIMS, CTDMS Worker, Schema Migrations, and Read-Only MCP; bound DB pool queueing & timeouts (`REC-07`).
