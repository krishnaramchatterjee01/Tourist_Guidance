# Frontend & Backend Test Results (Completion Run)

- **Date:** `2026-12-30`

| Suite / Check | Result | Details |
|---|---|---|
| Prior Manifests SHA-256 | **PASS** | `phase-1` `12/12`, `phase-2` `16/16`, `phase-3` `11/11`, `final` `15/15`, `ultimate-final` `16/16` (`0` mismatches) |
| Frontend full test suite | **PASS (`124/124`, `21` suites)** | Includes new `collectionCredits.test.mjs` (`3/3`) |
| Safe backend unit suites | **PASS (`22/22`, `4` suites)** | `collectionImageOverrides` `4/4`, `panIndiaSearchAliases` `4/4`, `perfectMatch` `7/7`, `placesGeo` `7/7` |
| `phase01CoreInfrastructure.test.js` | **BLOCKED_BY_ENV_AND_DB_POLICY** | Fails in sandbox due to `public_api` CIMS isolation (`503`), no sandboxed DB loopback (`500`), and `DB_POLICY: historical CIMS test pool disabled` |
| Production Vite build | **PASS** | `6.12s`, `101` modules, `dist/assets/index-OqKyKGBk.js` `429.80 kB`, `index-N9DpoSwC.css` `220.04 kB` |
| `git diff --check` | **PASS (exit `0`)** | LF/CRLF notices only |
| Live HTTP API verification | **PASS** | `9/9` shared/credits endpoints HTTP `200`; `24/24` search aliases (`0` `.html`); `21/21` district APIs HTTP `200` (`Darjeeling=78`, 15 legacy=`0`) |
