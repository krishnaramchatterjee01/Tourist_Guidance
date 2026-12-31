# Final Removed Files, Dead-File Audit & CSS Report

- **Files Deleted:** **`0`**
- **CSS Selectors Deleted:** **`0`**
- **Routes Redirected:** **`0`**
- **Reason:** **`RETIREMENT_GATE = BLOCKED`** (all `15/15` non-Darjeeling legacy destinations have `0` eligible live `tourist_places` in `explore_india`, and sanctioned live MySQL write credentials remain unavailable).

## Dead-File Candidate Audit (Section 12 — Read-Only, None Deleted)
| Candidate | Frontend Runtime Imports | Test Imports | Backend / Seed Dependencies | Action |
|---|---|---|---|---|
| `frontend/src/data/exploreData.js` | `0` | `0` | Backend copy in `backend/database/source-data/` used by `seed.js` | **RETAINED** (pending post-retirement cleanup) |
| `frontend/src/data/homeSlidersData.js` | `0` | `0` | Backend copy in `backend/database/source-data/` used by `seed.js` | **RETAINED** (pending post-retirement cleanup) |
| `frontend/src/data/searchData.js` | `0` | `0` | None found | **RETAINED** (pending post-retirement cleanup) |
| `frontend/src/data/topPlacesData.js` | `0` | `0` | Backend copy in `backend/database/source-data/` used by `seed.js` | **RETAINED** (pending post-retirement cleanup) |
| `frontend/src/components/SliderSection.jsx` | `0` | `0` | None found | **RETAINED** (pending post-retirement cleanup) |
| `backend/src/services/images/verifiedCollectionsDataset.json` | N/A | N/A | Historical CIMS collections reference dataset | **RETAINED** |

## Shared CSS Retained Intact
- `.directory-hero`, `.directory-badge`, `.directory-title`, `.directory-subtitle`, `.directory-stats-bar`, `.filter-tabs`, `.filter-tab`, `.explore-btn`, `.explore-card` / `.place-card` across `frontend/style.css`, `frontend/src/styles/buttons.css`, `motion.css`, and `typography.css`.
- `DestinationModal.jsx` preserves both `type="explore"` and `type="top-places"`.
