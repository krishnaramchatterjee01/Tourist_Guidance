# Legacy Explore Retirement Gate Report (Completion Run)

## Gate Decision: **`RETIREMENT_GATE = BLOCKED`**

- All **`15/15` non-Darjeeling legacy destinations** still return **`0` eligible live `tourist_places`** (live MySQL + live HTTP API verified `2026-12-30`).
- Reference check: **Darjeeling (`west-bengal/darjeeling`, `id=6`)** has **`78`** eligible live `tourist_places`.
- Because sanctioned live write credentials (`explore_ctdms_importer` and `explore_cims_admin`) are unavailable in this environment, **Legacy Explore (`/explore`, `Explore.jsx`, `16` cards, `DestinationModal type="explore"`) remains fully operational and NOT redirected to `/states`**.

## What Was Completed Independently
- **6 `collection_items` (`18, 19, 23, 29, 48, 49`)** resolved safely via code-managed Wikimedia Commons sidecar + `GET /api/credits/collection-items` + visible `/credits` section + automated tests + live Playwright QA (zero schema changes, zero CIMS ENUM changes, zero DB writes).

## Exact Owner Actions Required to Unblock Retirement
1. Run `phase-2/phase2_batch_validation/batch_01..04.json` (`60` candidates + `140` source reconciliation) and the `10` targeted District HQ updates in a sanctioned `explore_ctdms_importer` session (do not paste passwords in chat).
2. Remediate `tourist_places.id = 47` (`Indian Museum, Kolkata`) via CIMS using `explore_cims_admin` with `File:Indian_Museum,_Kolkata,_India.jpg` (`CC BY 4.0`, `Vyacheslav Argenberg`, pageid `101340128`).
3. Re-run retirement verification; once all `15/15` destinations expose `>= 3` eligible live `tourist_places`, retire the 16-card Directory, remove legacy-only modal branch/CSS/unused data, and redirect `/explore -> /states`.
