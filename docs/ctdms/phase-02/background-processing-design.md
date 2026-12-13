# CTDMS Phase 2 — Background Processing Design

## 1. Scope & Separation from Request Path (`REC-09`)
External network operations (Wikimedia API metadata & HTTP availability checks, OSRM driving route matrices, OpenStreetMap Nominatim coordinate lookups, dataset schema checks, and data enrichment) MUST execute strictly asynchronously/offline inside worker scripts or admin-triggered background jobs — **never synchronously inside public HTTP `GET` handlers**.

## 2. Asynchronous Job Architecture & `image_jobs` Alignment
- Reuse existing `image_jobs` table (`20` rows currently) for CIMS verification & enhancement jobs alongside persistent checkpoint JSON logs (`checkpoint.json`) for batch CTDMS enrichment workers (`osrmWorker`, `nominatimWorker`, `wikimediaVerifierWorker`).
- **Job Lifecycle States:** `queued` -> `running` -> (`succeeded` | `retry_scheduled` | `failed_permanent`).
- **Concurrency & Rate-Limit Governance:**
  - **OSRM (`router.project-osrm.org`):** Max concurrency `1`, min interval `250 ms` between requests, route deduplication cache `(oLat,oLon->dLat,dLon)`.
  - **OSM Nominatim (`nominatim.openstreetmap.org`):** Max concurrency `1`, min interval `1,100 ms` (strict OSM usage policy compliance), bounded `viewbox` + explicit `User-Agent`.
  - **Wikimedia Commons API / Media Probes:** Max concurrency `2`, min interval `250 ms`, `8–10s` per-request `AbortSignal.timeout`.
- **Retry, Backoff & Idempotency:**
  - Exponential backoff (`1s -> 3s -> 9s`, max `3` attempts) ONLY on transient `429` / `5xx` / network timeouts; never retry `404` or invalid licenses indefinitely.
  - Persistent checkpointing after each batch of `10` items ensures interrupted runs resume from the last verified slug/coordinate without re-hitting completed items.
- **Scheduler Compatibility:** Preserves existing `imageScheduler.js` and `POST /api/admin/images/:id/verify` interfaces untouched while routing heavy maintenance sweeps through bounded queues.
