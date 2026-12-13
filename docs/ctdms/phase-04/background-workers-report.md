# CTDMS Phase 4 — Offline Background Workers Report (Stage 11)

- **Modules:** [workerRunner.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/workers/workerRunner.js), [osrmWorker.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/workers/osrmWorker.js), [nominatimWorker.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/workers/nominatimWorker.js), [wikimediaWorker.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/workers/wikimediaWorker.js), [checkpointManager.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/checkpointManager.js)
- **Request-Path Isolation:** Executed strictly offline via worker helpers/CLI — zero background network calls inside Express HTTP request paths.

## Implemented Worker Policies
| Worker | Concurrency | Min Request Interval | Timeout | Key Safeguards |
|---|---:|---:|---:|---|
| `osrmWorker` | `1` | `250 ms` | `9000 ms` | Pair route cache `(oLat,oLon->dLat,dLon)`, forces `roadDistanceKm = null` on `trek_only_final_segment` / unpinned records |
| `nominatimWorker` | `1` | `1100 ms` | `9000 ms` | Mandatory identifiable `User-Agent`, strict district bbox validation |
| `wikimediaWorker` | `2` | `250 ms` | `9000 ms` | SSRF/HTTPS URL enforcement, open license & attribution validation |

## Reliability, Retries & `image_jobs` Enum Mapping
- **Retry Classification:** Retries `1s -> 3s -> 9s` (max `3` attempts, honoring `Retry-After` headers) strictly on transient `429`, `5xx`, timeout, or socket errors; classifies `400`/`404`/invalid-license/SSRF errors as `failed_permanent`.
- **Checkpoints & Cancellation:** Supports deduplication by key, `AbortController` graceful stop, and atomic JSON checkpoint flush at least every `10` records for restart resume.
- **Schema Preservation:** `mapWorkerStateToImageJobStatus()` maps lifecycle states (`queued`, `running`, `retry_scheduled`, `succeeded`, `failed_permanent`) cleanly onto existing `image_jobs.status` (`queued`, `processing`, `completed`, `failed`) without DDL.
