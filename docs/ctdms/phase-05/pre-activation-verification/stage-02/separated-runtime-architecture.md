# Separated Runtime Architecture (Stage 2)

## 1. Two-Service Separated Runtime Topology

```text
Browser (Same-Origin https://domain or http://localhost:3000)
   │
   ├── GET /admin/images + static assets ──► Frontend SPA / Static dist (or public_api static serving)
   │
   ├── /api/admin/* (Rule 1 — exact & prefix match BEFORE /api)
   │      └──► CIMS Worker (`backend/src/cimsWorker.js`, CIMS_PORT=5001, APP_ROLE=cims_worker)
   │             • Explicit CIMS_DB_* (`explore_cims_admin`: SELECT/INSERT/UPDATE CIMS + outbox)
   │             • Explicit `CIMS_ADMIN_KEY`
   │             • Atomic Stage 1 outbox writes (`cache_invalidation_outbox`)
   │             • Boot outbox recovery (`recoverPendingOutboxOnWorkerStart`)
   │
   └── /api/* (Rule 2 — remaining public API endpoints)
          └──► Public API (`backend/src/server.js`, PORT=5000, APP_ROLE=public_api)
                 • Public DB_* ONLY (`explore_api_runtime`: SELECT catalog + outbox; INSERT image_jobs)
                 • ZERO `CIMS_DB_*`, ZERO `CIMS_ADMIN_KEY`
                 • `/api/admin/*` hard-blocked (`503 CIMS_SEPARATED_PROCESS_REQUIRED`)
                 • `getCimsPool()` throws `CIMS_POOL_FORBIDDEN_IN_PUBLIC_API`
                 • Polls handoff artifacts + `cache_invalidation_outbox` (`SELECT` only)
```

## 2. Environment Isolation Guarantees

- **Frontend Bundle:** Imports only `API_BASE = import.meta.env.VITE_API_BASE_URL || '/api'` (`api.js`). Zero database credentials, admin keys, or server proxy targets are exposed via `VITE_*` variables.
- **Public API Process (`public_api`):** Does not receive `CIMS_DB_USER`, `CIMS_DB_PASSWORD`, `CIMS_DB_NAME`, or `CIMS_ADMIN_KEY`. Even if misrouted `/api/admin/*` requests reach `public_api`, `requireCimsRoleEnabled` rejects them with HTTP `503`.
- **CIMS Worker Process (`cims_worker`):** Strictly fails startup if `CIMS_DB_*` or `CIMS_ADMIN_KEY` are absent/invalid (`validateRuntimeConfiguration`). Public catalog routes (`/api/states*`, `/api/places*`, `/api/home`) are not mounted (`404`).
- **Per-Replica Cache Checkpointing:** `CtdmsInvalidationConsumer` supports `CTDMS_CONSUMER_ID` so horizontal `public_api` replicas sharing `CTDMS_INVALIDATION_DIR` maintain independent `consumer-checkpoint-<id>.json` files and never suppress sibling cache invalidations.
