# Batch 01 combined critical review

**Research accepted offline. Development mappings accepted after corrections. Integration and rollback clearance withheld.** STAGE_04_VERIFICATION_DEFERRED. No target reconciliation, write authorization or production readiness.

Reviewed the development handoff, report, prerequisites, offline summary, compatibility assessment and affected contracts on mcp-and-ctdims-integration at be1abe7c3b0f22776cc06e264412090c168f3918. The [register](inventory.json) records the final working tree. The [synthetic results](synthetic-checks.json) distinguish the supplied plan hashes from the corrected offline hashes. None is an approval hash for a real target.

## Acceptance evidence

* SHA-256 2091757328e6fb3cba54e63b0b2b509ad654e9d39e4a4ed66ac4966d845dfab7 and all 36 payload names, byte counts and hashes matched. The previous delta inventory matched its pin. Only the expected frontend utility and test differed among its entries. The planner was an additional tracked modification.
* Reused the seven accepted findings. Only Raymatang and Lepchakha changed among destinations, limited to visitor information, safety notes and source IDs. Both now require confirmation of escort or trekking-guide requirements with the Forest Department. Permit precautions, June–September warnings, permission-required advisory publication and disabled search-only directions remain. The [district source](https://alipurduar.gov.in/tourist-place/rajabhatkhawa/) supports the permit hub. No compulsory-guide inference or live access guarantee.
* The three development manifests explicitly supersede the remediation versions. All declared inputs matched their hashes. Strict validation with legacy compatibility off returned zero errors and warnings. Use only the three district-specific *.development-manifest.json files under batch-01-development. Keep older plans as history.

|District|Destinations|Synthetic new / matched|Stays|Links|Inactive candidates|Default protected IDs|
|---|---:|---:|---:|---:|---:|---|
|Kalimpong|53|49 / 4|11|126|28|None|
|Jalpaiguri|25|21 / 4|9|61|14|34, 35|
|Alipurduar|17|13 / 4|6|40|11|3|
|Total|95|83 / 12|26|227|53|3|

## Review corrections and tests

1. The supplied planner turned every unstructured route into byCar, including a trek from Santalabari. The planner and view model now use the existing neutral lastMileRoute / Approach Route convention for all 93 strings. Structured modes retain their labels. Two absent descriptions remain absent.
2. All 12 trek-only final segments used a hybrid route type and lost the intended public note. The planner now checks the final travel mode too. Unknown links keep both public fields null (150). All 65 drives preserve their distances. Audit text stays out of public notes. The successor still contains routePlausible=true on 33 unknown rows despite the cleanup claim. The planner ignores that flag. Treat it as obsolete metadata.
3. A retained combined legacy slug could leave nearby links pointing to a nonexistent short slug. The new fallback maps nearbyAttractionSlugs through matched row slugs. Tested all 95 lists and alternate seeded slugs. The older nearbyAttractions field retains precedence.
4. Direct operational status could mask a closure in safetyEvidence. Either closure now excludes a stay. Checked JSON round-trips through the planner and serializer for all 26 stays, including operational notes, map status and directions. Hollong has no links and no rendered card.

**Fresh tests** — 3/3 [planner tests](planner.test.cjs) and 10/10 frontend view-model tests. Scoped diff whitespace check passed. From the repository root run the following separately.

```powershell
node --permission --allow-fs-read=backend/database/research --allow-fs-read=backend/src --allow-fs-read=frontend/src/utils backend/database/research/batch-01-development-acceptance/planner.test.cjs
node --permission --allow-fs-read=frontend frontend/tests/spotDetailViewModel.test.mjs
```

Independent in-memory comparisons with the committed planner returned identical full plans for the reference manifests using seeded anchors, including 78 Darjeeling and 56 Purulia destinations. Repository reads were replaced with fixture objects only. An initial baseline module hook missed a query suffix and stopped on a plain object with no query method. No connection or statement execution occurred. Gemini's 42/42, historical 10/10, modal checks and build are prior evidence only. No aggregate double counting, fresh full build or rerun of test 23. Retest the final build before release.

## Plan and inverse findings

All three original hashes reproduced before correction. The corrected plans were each generated twice and matched. Restoring just the former transport shape and missing trek notes in memory reproduced the supplied plan bodies on their original synthetic seeds. **Retire all supplied plan and inverse hashes from approval use.** The corrected hashes also describe only synthetic fixtures. Default fences worked. A test-only planning override allowed inspection of projected updates, never database execution.

* Destination IDs, slugs, stay IDs, image titles and relationship keys were unique within their respective input sets. Duplicate manifest rows failed validation. Foreign slug collisions blocked new local slugs. An existing local match suppresses GLOBAL_SLUG_COLLISION even with an additional foreign match (reconciliationEngine.js near line 156). Thus global uniqueness needs an independent target check. The collisions arrays in the results compare existing and new slugs respectively.
* Seeded names, slugs, descriptions, categories and image URLs survived. This is not general data preservation. A synthetic ID 34 rating of 4.5 was planned as null (dryRunPlanner.js near line 167). Other rating fields, structured fields, links and citations can be cleared or replaced. Require a loss report and reject unintended changes before approving a plan. Retaining an old image also retains any existing image defect.
* The handoff contains rollback digests and counts, not the original snapshot bodies, expectation lists or complete inverses. Those exact inverse claims cannot be reproduced from the handoff alone. Independent calls to the pure rollback builder used synthetic district preimages, seeded place identities, initially empty dependent tables, mock created IDs and no real backup. Repeated core hashes matched. Created-ID coverage was 83 places and 26 stays, all 12 existing updates had scalar expectations and before rows, and the prior district descriptions were captured. This verifies artifact shape and scope only. No physical restoration, foreign-key behavior or real postimage verification.
* **Confirmed inverse gap.** With scalar fields already equal and no prior links or sources, the planner produced UPDATED with empty diffs and both child changes. transactionalApplier.js adds updatedPlacePostExpectations only inside the changed-column branch, then writes children separately. rollbackGenerator.js near line 245 derives restoration IDs from old child rows and those expectations. The place can be absent from both, leaving new children behind. Record every changed parent, including child-only updates, and test empty and nonempty preimages before accepting this path. Do not rely on the current limited stale checks for full preservation. The executor can also rewrite child IDs. This review did not change transaction or rollback execution.

## Next authorization and mandatory gates

1. **Next request only** — owner to identify and authorize a pinned local endpoint, schema, expected UUID and data directory, verified TLS trust and dedicated existing read-only principal. Limit activity to identity, effective grants, migration history and structural metadata, then catalog identities, affected rows and dependencies. No provisioning, dump, application startup, staging writes or test override. Verify the reader and target independently before catalog reads. If privileges or a supported read-only path are absent, stop.
2. Reconcile state and district ownership, global source IDs, all slugs and aliases, fuzzy matches, IDs 1–4, 33–36, 41–44 and existing stays, links, sources and image references. Resolve Jayanti/Mahakal, Murti/Chapramari and Samsing/Suntalekhola/Rocky Island explicitly. Confirm enriched visibility, permissions, JSON fields, uniqueness and foreign keys. Compare full preimages and identify every destructive diff and child-only change. The live migration level and 83 additions remain unverified.
3. **Writes blocked independently of owner intent.** dbSafety.js rejects live explore_india, disables historical Phase 4 connection/provisioning and live snapshot helpers. The public API role is read-only. A separately approved supported execution and backup path is mandatory. Neither a test alias nor the optional legacy outbox fallback authorizes integration. Verify ordered schema history including 005–009, applicable URL evolution, 010 outbox and 011 evidence requirements. Resolve deferred Stage 4 producer, recovery and activation gates before relying on them. No migration, hold change or activation is authorized here.
4. Before any separately authorized apply, correct and test inverse coverage, guard every affected postimage against drift, verify rollback material is recoverable through commit ambiguity, and reconcile the target-specific evidence path. Require a verified restorable backup and isolated forward/inverse rehearsal including failed child writes, restoration of old values and relations, and no blind replay. Rebuild district plans against fresh fingerprints, review each diff and obtain explicit target-bound approval. Keep CIMS inactive. Production requires separate release authorization and applicable security, recovery and runtime verification.
