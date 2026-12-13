# CTDMS Phase 5 — Final Automated Regression & Build Report (`Stage 12 Part A`)

**Execution Environment:** Isolated (`DB_NAME=explore_india_phase5_test`, `NODE_ENV=test`, `DISABLE_CIMS_SCHEDULER=true`, `DISABLE_CIMS_BACKGROUND_RECOVERY=true`); live `explore_india` never targeted for writes.  
**Git Baseline Verified:** Branch `mcp-and-ctdims-integration`, HEAD `bc2fe65`, ZERO changes to `backend/package.json`, `frontend/package.json`, or lockfiles.

---

## 1. Execution Summary

| Verification Command | Suites / Modules | Passed | Failed | Skipped | Duration | Exit Code |
|---|---|---:|---:|---:|---:|---:|
| `npm --prefix backend test` (`node --test --test-concurrency=1 tests/**/*.test.js`) | `51` suites | **`292`** | **`0`** | **`0`** | `54,659.40 ms` | **`0`** |
| `node --test frontend/tests/*.test.mjs` | `5` suites | **`35`** | **`0`** | **`0`** | `161.11 ms` | **`0`** |
| `npm --prefix frontend run build` (`vite v6.4.6`) | `68` modules transformed | **Built** | **`0`** | N/A | `1.58 s` | **`0`** |

---

## 2. Production Build Output (`frontend/dist`)

- `dist/index.html`: `1.24 kB` (gzip `0.64 kB`)
- `dist/assets/logo-C3d5Iz3p.png`: `175.35 kB`
- `dist/assets/index-uX1cvYb1.css`: `101.32 kB` (gzip `16.26 kB`)
- `dist/assets/gsap-vendor-DdEiTQuA.js`: `70.90 kB` (gzip `27.95 kB`)
- `dist/assets/react-vendor-BJWXUoq4.js`: `165.15 kB` (gzip `54.06 kB`)
- `dist/assets/index-Be0tDTgo.js`: `221.36 kB` (gzip `64.62 kB`)

---

## 3. Verdict

- **Result:** **VERIFIED** (`292/292` backend tests + `35/35` frontend tests + Vite production build pass with zero failures or skipped assertions).
