# Batch 01 Step 3 final delta

**BATCH_01_STEP3_FINAL_PARTIAL** · Seven blockers closed. One requires evidence or qualified wording. Offline review only. STAGE_04_VERIFICATION_DEFERRED.

Reviewed the successor handoff, report, eight-blocker matrix, relevant registers and three application/test deltas on `mcp-and-ctdims-integration` at `be1abe7c3b0f22776cc06e264412090c168f3918`. No application or dataset edits in this review.

## Acceptance matrix

|#|Decision|Evidence|
|---|---|---|
|1|Pass|Bengal Safari matches the previously checked [official rate chart](https://www.northbengalwildanimalspark.in/entrance-fee.php). Zoo-only ₹50 across the four categories, under five free. Entry-inclusive ₹250/₹450 separated from ₹200/₹400. Seasonal closing times and Monday closure preserved.|
|2|Pass|Dr. Graham's Homes has null visiting hours, unconfirmed status and a false confirmation flag. The weekday office window, approval and refundable deposit appear as [access instructions](https://drgrahamshomes.net/visitors-guidelines-2/). No visiting-hours tile.|
|3|Pass|All 95 records use entryFeeText. Only Bengal Safari emitted a fee and hours. Unknowns stayed hidden. Confirmed legacy notes, canonical precedence, blank fallback, confirmed free and legitimate legacy hours passed. Both fields rejected fabricated free and zero fees under unconfirmed status.|
|4|Pass by fallback|Bengal Safari, Gorumara and Jaldapara have null coordinates, search-only text, directions off and no driving relationships. Registry and data agree. No public gate or legal access certification.|
|5|Pass|All 162 non-driving rows have explicit false radius flags and null road distances. All 65 driving radius flags agree with distance. 29 former drives became unknown. Deolo removed from zeroes. Morgan House alone retains same-building zero, not a measured road journey.|
|6|Pass by fallback|16 stay pins and 10 search-only, no conflicting statuses. All ten tested through serialization and stay cards. Hollong remains excluded. [Sinclairs node](https://www.openstreetmap.org/node/13959019401) matches rounded coordinates and hotel identity at [Chalsa](https://www.sinclairshotels.com/hotels/dooars). Its street tag says Chalsa to Mateli road. Do not infer an NH17 entrance from the source label.|
|7|Partial|Jhalong now refers to Jaldhaka. Morgan House cites WBTDCL and retains its hold. Mouchuki stays informational. Khuttimari uses local confirmation. Baikunthapur distinguishes the [WBFDC lodging cutoff](https://wbfdc.net/wbfdcl_policy) from a legal transit ban. The two Buxa requirements below remain unsupported.|
|8|Pass|Kalimpong 28 candidates / 25 backlog, Jalpaiguri 14 / 11, Alipurduar 11 / 6. Both count fields match each array. All 53 inactive candidates match Step 3B exactly. Candidates and backlog partition 95 destinations. Prior visual review retained.|

## Mandatory handoff for Gemini

In `alipurduar/alipurduar-destinations.json` review `lepchakha.visitorInfo.requiredPermissions` and `raymatang.visitorInfo.requiredPermissions` by slug. The former requires a guide from Santalabari and the latter a local escort. The cited district index and Wikimedia Commons plus the generic division reference in the correction register do not substantiate those requirements. [District guidance](https://alipurduar.gov.in/tourist-place/rajabhatkhawa/) supports the permit location. It does not establish a compulsory guide for these journeys. [Secondary sources disagree](https://offbeatpeak.com/destination/lepchakha-village-guide/). Absence of proof does not imply unrestricted access.

Provide dated, route-specific authority evidence for each rule or state that visitors should confirm current guide and escort requirements with the Forest Department before travel. Retain permit precautions, monsoon warnings and disabled directions. Align linked sources, requiredPermissions, safety text and any exact checkpoint or seasonal claims. Use a separately versioned successor, regenerate hashes and independently recheck the changed records through strict validation and detail presentation.

## Verification and residual gaps

The [verified staging register](inventory.json) records paths and hashes. Successor SHA-256 `2f3294b5dca337e520ead4e4356bd7115843b7e83d8a7cc0374a47b5f53e81df` and all 33 sizes and hashes matched. The prior pinned acceptance inventory matched, with 117/119 entries unchanged and only the two authorized frontend files differing. The validator is the additional tracked delta. Original 57 tracked research files remain clean. The remediation report's 0C1D… digest identifies the prior checkpoint, not its report.

[Verification details](verification.json) identify the three exact successor inputs. Each explicitly supersedes the reconciled, technical and Step 3B variants. All 18 declared input hashes checked including the intentionally shared boundary rules. Three strict loads with legacy compatibility off gave zero errors and warnings. Selection is explicit. The loader does not enforce supersession or pinning automatically.

* 95 destinations, 26 stays and 227 unchanged relationship keys. 65 driving, 12 trek-only, 150 unknown. Stable destination IDs, anchors and publication classes.
* Nine frontend view-model tests passed. The unchanged modal harness returned 3/3/0 notices for informational, restricted and open cases. Both modal hashes matched. Additional offline assertions covered strict fee rejection, UI fallback and projection, route flags, map guards, manifests and image partition. No duplicate test totals. Scoped whitespace check passed. Test 23 unchanged. No SQLite suites, SQL, database connections, runtime changes, activation, Git writes or Step 4 work.
* Optional cleanup in the next research revision. 27 downgraded links retain historical snapped endpoints and 26 retain a positive plausibility flag. The planner uses the unknown mode and null road distance, never these snaps. Separate obsolete geometry from active fields and keep editorial distance notes out of public copy. Exact visitor gates, additional routing and independent image clearance remain outside this delta.

## Step 4 prerequisites

Close item 7 and independently check the successor hashes and affected projections. Pin the approved manifest paths explicitly. Obtain separate owner authorization for read-only target, schema and identity checks. Confirm enriched publication and access fields, preserve protected IDs 3, 34 and 35 and legacy URLs, reconcile collisions and verify actual stay links. Obtain a target-bound dry run, preimages, tested rollback and explicit owner approval before any write. No database authorization follows from this review.
