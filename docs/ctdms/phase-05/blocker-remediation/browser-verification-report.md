# Browser & Isolated Server Verification Report (Stage R6)

**Status:** PASS (All isolated QA server checks and Playwright Chromium verifications passed; all temporary QA servers shut down cleanly after testing)

## 1. Temporary QA Process Topologies Verified

| Port | Role (`APP_ROLE`) | CSP Mode (`CSP_MODE`) | Database | Readiness & Role Boundary Results |
|---|---|---|---|---|
| `5055` | `public_api` | `report-only` | `explore_india_phase5_test` | `/api/ready` -> `200`, `Content-Security-Policy-Report-Only` header present, `ETag` `304` PASS, `/api/admin/images` -> `503 CIMS_SEPARATED_PROCESS_REQUIRED` |
| `5056` | `public_api` | `enforce` | `explore_india_phase5_test` | `/api/ready` -> `200`, `Content-Security-Policy` header present, `ETag` `304` PASS, `X-Cache: MISS -> HIT` verified, `/api/admin/images` -> `503 CIMS_SEPARATED_PROCESS_REQUIRED` |
| `15057` | `cims_worker` | `enforce` | `explore_india_phase5_test` (`CIMS_DB_*`) | `/api/ready` -> `200` (`role: "cims_worker"`, `database: "CONNECTED"`), `/api/home` -> `404`, `/api/admin/images` unauth -> `403`, authenticated (`x-admin-key`) -> `200` (`3` rows) |
| `5058` | `combined` (Admin UI QA) | `enforce` | `explore_india_phase5_test` | `/admin/images` login via `Unlock Dashboard` -> `200` (`csrfToken` issued), table rows `25`, UI row `Verify` -> `200`, cookie POST without `x-csrf-token` -> `403` (`"Forbidden: invalid or missing CSRF token"`) |

## 2. Playwright Chromium Responsive & Functional Checks (`http://127.0.0.1:5056` & `5055` / `5058`)

- **Homepage (`5055` `1440x900`):** Hero video rendered (`hasVideo: true`, `videoReadyState: 4`), `overflowX: false`, admin probe blocked cleanly (`503 CIMS_SEPARATED_PROCESS_REQUIRED`).
- **Purulia Destination Grid (`/states/west-bengal/purulia/places`, CSP `enforce`):**
  - `1440x900`: **`5` columns**, `56` cards, `overflowX: false`
  - `1200x800`: **`4` columns**, `56` cards, `overflowX: false`
  - `1024x768`: **`3` columns**, `56` cards, `overflowX: false`
  - `390x844`: **`2` columns**, `56` cards, `overflowX: false`
  - `320x700`: **`2` columns**, `56` cards, `overflowX: false`
  - Tabs & Search: `Top Rated` (`19`), `Offbeat` (`37`), `56 = 19 + 37`, Search `"Dam"` (`21` matching cards), `0` banned restriction labels (`Permit Required`, `Safety Advisory`, `Restricted Access`, `Access Unconfirmed`, `Temporarily Closed`, `Seasonal Restriction`), `57/57` page images loaded after scroll (`0` broken).
- **Khairabera Dam (`/states/west-bengal/purulia/places/khairabera-dam`):** `data-map-mode="search-only"`, label `"Search on Google Maps"`, `overflowX: false`.
- **Ayodhya Hills (`/states/west-bengal/purulia/places/ayodhya-hills-ajodhya-hills`):** `3/3` nearby stay `.sd-acc-bg-img` images loaded cleanly under enforced CSP (`nw: 1600, 1920, 706`), `0` broken images, `overflowX: false`.
- **Darjeeling Destination Grid (`/states/west-bengal/darjeeling/places` at `320x700`):** `78 = 32 Top Rated + 46 Offbeat`, **`2` columns**, `overflowX: false`, `0` banned restriction labels, Chatakpur overlay badges non-overlapping (`overlaps: false`; category `bottom: 6839` vs offbeat `top: 6843`).
- **Batasia Loop & War Memorial (`/states/west-bengal/darjeeling/places/batasia-loop-war-memorial` at `1440x900`):** `9` detail sections, `4` nearby attractions, `3/3` nearby stay `.sd-acc-bg-img` images (`912, 1280, 1280`), all `9/9` page images loaded cleanly after scroll (`0` broken, `0` console errors).

## 3. Clean Teardown Verified

- Playwright browser closed cleanly (`browser_close`).
- All temporary QA background tasks (`task-16470`, `task-16471`, `task-16472`) terminated and `manage_task list` confirmed zero running tasks.
- Port check confirmed ports `5055`, `5056`, `5058`, `15057` are all closed (`openPorts: []`).
