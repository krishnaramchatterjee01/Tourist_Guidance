# CTDMS Phase 4 — CLI Usage Guide & Cache Handoff Contract (Stages 9, 12)

## 1. Dry-Run (Default Safe Read-Only Mode)
Dry-run never writes to the database and outputs a deterministic `planHash` + JSON artifact:

```powershell
node backend/src/ctdms/cli.js `
  --manifest backend/database/research/manifests/purulia.test-manifest.json `
  --database explore_india_phase4_test
```

Optional outputs: `--out-dir <dir>`, `--plan-out <file.json>`.

## 2. Approved Transactional Apply (Isolated DB Only)
Apply requires ALL explicit safety and approval arguments simultaneously; live `explore_india` and generic `--yes` flags are unconditionally rejected:

```powershell
node backend/src/ctdms/cli.js `
  --manifest backend/database/research/manifests/purulia.test-manifest.json `
  --database explore_india_phase4_test `
  --apply `
  --confirm-approval `
  --plan backend/database/backups/ctdms-artifacts/purulia-<hash12>-plan.json `
  --approval-hash <exact-64-char-plan-hash>
```

Optional backup verification flags: `--backup <dump.sql> --backup-sha256 <sha256>`.

## 3. Cache Invalidation Handoff Contract (`Stage 12`)
After a committed apply, [cacheInvalidationHandoff.js](file:///C:/Desktop/coding/Tourist_guide%202.0/backend/src/ctdms/cacheInvalidationHandoff.js) atomically emits JSON events under `backend/database/backups/ctdms-artifacts/invalidation-handoff/` containing `eventId`, `stateId`/`stateSlug`, `districtId`/`districtSlug`, `affectedPlaceIds`/`Slugs`, `affectedAccommodationIds`, and `affectedApiResources`. Phase 5 API cache consumers can poll or subscribe to this stream rather than sharing CLI process memory.
