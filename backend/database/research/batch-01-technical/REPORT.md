# Batch 01 independent technical validation

**BATCH_01_TECHNICAL_VALIDATION_PARTIAL**. Step 3 stops before database activity. STAGE_04_VERIFICATION_DEFERRED.

## Evidence and reproducibility

Branch `mcp-and-ctdims-integration`, HEAD `be1abe7c3b0f22776cc06e264412090c168f3918`. The supplied output manifest SHA-256 matched `cf1d7e557abc57dc083a1b7814fdba827365e7b7cf4102ecc34fa666c67fc37d`. All 37 payloads matched sizes and hashes. Including the manifest there were exactly 38 files. No extra handoff files or obvious secret markers were found. Original research was clean against HEAD. Hashes establish consistency with the supplied evidence, not the truth of research claims.

Run from the repository root with `node --permission --allow-fs-read=backend backend/tests/unit/batch01Technical.test.js`. Final run passed 10/10 with zero skips. Read-only Node permissions and synthetic repository context keep planning offline. Git diff whitespace checks passed. See [inventory](inventory.json) for the exact owner staging candidates and separate Step 2 dependencies. Preserve relative paths. Never stage the entire research tree indiscriminately.

|District|Destinations|Stays|Links|Top / Offbeat|Public / advisory / info|Raw errors|Reconciled / technical errors|
|---|---:|---:|---:|---|---|---:|---|
|Kalimpong|53|11|126|15 / 38|24 / 27 / 2|452|0 / 0|
|Jalpaiguri|25|9|61|10 / 15|10 / 15 / 0|218|0 / 0|
|Alipurduar|17|6|40|6 / 11|1 / 15 / 1|148|0 / 0|
|Total|95|26|227|31 / 64|35 / 57 / 3|818|0 / 0|

The real loader and schema validator ran with legacy compatibility disabled. All six reconciled and technical manifest loads had zero warnings. Original datasets used the same district context. Stable IDs, slugs and legacy references survived. Technical manifests reference preserved inputs, local directions overrides and [explicit district exclusions](boundary-rules.json). The planner enforces slug exclusions. Narrative split decisions still need owner review.

## Publication and geographic limits

[Per-record review](review.json) retains the research classifications. All 35 ordinary records declare open access and no identified advisory. Preserve the 57 advisory classifications and keep Mouchuki, Todey-Tangta and Bakla Beel informational only. Do not infer safe access from missing safety notes (64 records). All 95 fee statuses and 94 opening schedules are unconfirmed. One recorded schedule still needs a freshness check. Require current operator or authority confirmation for permits, wildlife entry, forest closures, monsoon landslides, flash floods, guide requirements and trekking before enabling travel guidance. No live conditions certified.

**Integration blocker.** Inspect backend/src/models/Place.js, District.js and Search.js and backend/src/utils/serializer.js summary projection. Informational records can surface alongside ordinary listings and access, publication and advisory fields do not reliably reach summary cards. frontend/src/utils/districtPlaces.js cannot show badges without the inputs. SpotDetail.jsx and spotDetailViewModel.js check disabled directions, but every map link and search/list surface must honor restrictions before release. No runtime changes in this step.

41 destination pins and 54 search-only destinations, 20 pinned stays and six search-only stays match the recorded split. All numeric points fit the validator's district rectangles. Rectangles overlap and cannot establish exact administrative membership or entrance precision. Null coordinates have directions disabled. Technical copies disable directions on 13 additional destinations listed in review.json and on Hollong Bungalow (under reconstruction, no linked routes). Keep Hollong out of booking guidance. Pin labels remain source claims.

* Bengal Safari Park (26.79, 88.445). The [park master plan](https://www.northbengalwildanimalspark.in/master-plan.php) supports the Salugara location. The rounded point lacks entrance confirmation.
* Chilapata (26.550556, 89.379722). The [district description](https://alipurduar.gov.in/tourist-place/chilapata/) identifies a forest area. Decimal precision does not establish the permitted entry gate.
* Buxa Fort (26.7551, 89.5803). Keep trek-only access and directions off. The [reserve description](https://alipurduar.gov.in/tourist-place/buxa-tiger-reserve/) cannot verify an approach road to the fort. Keep ID 2 distinct from the separate reserve record.

All 227 unique stay-to-place pairs match the declared links. The 113 reported road rows include 16 same-premises zeroes and four requiring plausibility review. Only 93 remain without those flags. No external routing was repeated. [Routing backlog](osrm-backlog.json) separates these 20 from 102 unknown and 12 trek-only rows. Resolve entrance pins first, check same-premises claims separately and never route a vehicle to a trek endpoint. No road value was substituted for unknown or trek-only travel.

## Corrections and images

backend/scripts/validateBatch01Datasets.js now uses purulia/purulia-tourist-spots.json and fails closed for missing or unusable mandatory Purulia or Darjeeling references. Report writing is opt-in. Tests cover loading, malformed and missing references, slug collisions and no default writes.

backend/src/services/images/aiQualityAssessor.js previously matched manga inside Mangal. Only the manga check now ignores the standalone name token. Real manga and unrelated unsuitable styles remain rejected. File:Mangal Dham Temple - Kalimpong (1).jpg was the single baseline failure. CIMS metadata compatibility rose from 50/51 to 51/51.

All candidates have matching destination IDs and slugs, distinct titles and display URLs, Commons source and media hosts, matching filename text, photographer and license fields. These checks do not certify rights, remote availability or depicted subjects. Keep all 51 inactive pending visual and attribution review. The 44 other destinations partition the 95 with no overlap. Lava Monastery retains its candidate and Lava stays in backlog. ID 3 stays in backlog. Reject the caterpillar association, hold the watermarked alternative and do not transfer the Jayanti river image from Buxa. Review generic or ambiguous subjects including Lepcha Museum, Jhandi, Panbu Viewpoint and Bhutan Ghat.

## Identity and Step 4 proposal

Synthetic IDs 1–4, 33–36 and 41–44 produced 12 matches and 83 additions (49, 21, 13). Default protection still blocks three. The test-only override was confined to synthetic planning. ID 3 must preserve Jayanti River and Mahakal Cave identity. For 34 preserve the Murti legacy URL and distinguish Chapramari. For 35 preserve Samsing's legacy URL and distinguish Suntalekhola and Rocky Island. Existing slugs survived synthetic planning. Confirm actual aliases, district assignments and collision handling before any split. Synthetic contexts cannot establish actual database matches.

The planner produced repeatable hashes, complete stay links and staging-only image decisions. Transactional applier review was static only. No approval hash, live target authority, rollback execution or import readiness is implied.

1. Resolve publication visibility, access text, ambiguous pins, stay availability, rights and protected identities. Require independent review of any further Gemini changes.
2. Obtain separate Step 4 authorization for read-only identity and schema reconciliation. Revalidate fingerprints, snapshot preimages and route aliases, regenerate district plans, check all dependent links and obtain explicit approval bound to the exact plans. Keep live-target protections intact.
3. Rehearse on a separately authorized disposable target first. Verify transaction, evidence and rollback prerequisites. Reject stale fingerprints or unsupported schema fields. Keep CIMS and deferred features disabled.
4. If separately approved, apply one district at a time and independently verify counts, preserved IDs, visibility, routes and evidence. Roll back uncommitted changes on failure. Reconcile uncertain outcomes before any retry. For committed changes use a reviewed inverse in reverse dependency order with preimage and current-state guards. Verify restoration and stop on drift.
