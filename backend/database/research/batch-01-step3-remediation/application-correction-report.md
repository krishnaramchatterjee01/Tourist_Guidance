# Step 3 Remediation — Limited Application & Test Correction Report

In strict accordance with Section 5 (*Limited Application Corrections*), edits outside `backend/database/research/batch-01-step3-remediation/` were strictly limited to resolving **Blocker 3 (`entryFeeNote` vs `entryFeeText`)** and enforcing safe **Blocker 2 (`openingHoursStatus: 'unconfirmed'`)** suppression:

1. **`backend/src/ctdms/schemaValidator.js` (line 334):**
   - Extended the `unconfirmed` anti-fabrication guard to inspect `d.visitorInfo.entryFeeText` and legacy `d.visitorInfo.entryFeeNote` together so unconfirmed fees containing `Free` / `₹0` cannot bypass validation through either key.
2. **`frontend/src/utils/spotDetailViewModel.js` (lines 41–68):**
   - Updated `extractVisitorInfoItems` to check `visitorInfo.openingHoursStatus !== 'unconfirmed'` alongside `visitorInfo.openingHoursConfirmed !== false` before emitting an Opening Hours tile.
   - Normalized `entryFeeText` (with safe fallback to legacy `entryFeeNote`) ONLY when `entryFeeStatus === 'confirmed_free'` or `'confirmed_paid'`; `unconfirmed` fees never display.
3. **`frontend/tests/spotDetailViewModel.test.mjs` (lines 259–293):**
   - Added targeted regression coverage verifying Bengal Safari's corrected `₹50` tariff (and absence of `₹25`), legacy `entryFeeNote` fallback, suppression of `unconfirmed` fees even if containing the word `"free"`, and suppression of Dr. Graham's Homes `unconfirmed` schedule while retaining `requiredPermissions`.

**Preserved Codex Edits:** `frontend/src/components/AttractionModal.jsx`, `frontend/src/components/DestinationModal.jsx`, and `backend/database/research/batch-01-final-acceptance/modal-render.cjs` were NOT modified and pass `modal-render.cjs` (`3 / 3 / 0` restriction checks) identically after all edits.
