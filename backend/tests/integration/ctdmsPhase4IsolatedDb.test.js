import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ISOLATED_PHASE4_DB,
  ISOLATED_PHASE4_USER,
  resolveIsolatedPhase4Password,
  createIsolatedPhase4Connection
} from '../../src/ctdms/dbSafety.js';

resolveIsolatedPhase4Password();
import { DEFAULT_RESEARCH_ROOT, loadManifest } from '../../src/ctdms/manifestLoader.js';
import { computeDatabaseFingerprint } from '../../src/ctdms/ctdmsRepository.js';
import { generateDryRunPlan } from '../../src/ctdms/dryRunPlanner.js';
import { applyApprovedPlan } from '../../src/ctdms/transactionalApplier.js';
import { executeScopedRollback } from '../../src/ctdms/rollbackGenerator.js';
import { auditCimsCompatibilityInDb } from '../../src/ctdms/cimsCompatibility.js';
import { runCtdmsCli } from '../../src/ctdms/cli.js';

const TMP_DIRS = [];
function makeTmpDir(prefix = 'ctdms-iso-db-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TMP_DIRS.push(dir);
  return dir;
}

describe('CTDMS Phase 4 — Isolated Database Integration (explore_india_phase4_test)', () => {
  let conn;
  let initialBaseline;
  let puruliaManifestPath;
  let darjeelingManifestPath;
  let artifactDir;

  before(async () => {
    conn = await createIsolatedPhase4Connection({ database: ISOLATED_PHASE4_DB });
    initialBaseline = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, null);
    puruliaManifestPath = path.join(DEFAULT_RESEARCH_ROOT, 'manifests/purulia.test-manifest.json');
    darjeelingManifestPath = path.join(DEFAULT_RESEARCH_ROOT, 'manifests/darjeeling.test-manifest.json');
    artifactDir = makeTmpDir('ctdms-artifacts-');
  });

  after(async () => {
    try {
      if (conn) await conn.end().catch(() => {});
    } finally {
      for (const d of TMP_DIRS) {
        fs.rmSync(d, { recursive: true, force: true });
      }
    }
  });

  test('Stage 2 Isolation Guard: isolated user scoped exclusively to explore_india_phase4_test and blocks live explore_india', async () => {
    const [[dbRow]] = await conn.query('SELECT DATABASE() AS db');
    assert.equal(dbRow.db, ISOLATED_PHASE4_DB);

    const [grants] = await conn.query('SHOW GRANTS FOR CURRENT_USER()');
    const grantStr = grants.map((r) => Object.values(r)[0]).join('\n');
    assert.match(grantStr, new RegExp(ISOLATED_PHASE4_DB));
    assert.match(grantStr, new RegExp(ISOLATED_PHASE4_USER));
    assert.doesNotMatch(grantStr, /`explore_india`\./);

    await assert.rejects(
      () => conn.query('SELECT COUNT(*) FROM explore_india.states'),
      { code: 'ER_TABLEACCESS_DENIED_ERROR' }
    );
  });

  test('16, 17, 18, 20 & 21. Dry-run performs zero DB writes, while CLI blocks unapproved apply, tampered plans, --yes, and explore_india', async () => {
    const fpBefore = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, 21);

    const dryCli = await runCtdmsCli(
      [
        '--manifest', puruliaManifestPath,
        '--database', ISOLATED_PHASE4_DB,
        '--out-dir', artifactDir
      ],
      { conn }
    );
    assert.equal(dryCli.mode, 'DRY_RUN');
    assert.equal(dryCli.plan.canApply, true);
    assert.equal(fs.existsSync(dryCli.planFilePath), true);

    const fpAfterDry = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, 21);
    assert.equal(fpAfterDry.fingerprintSha256, fpBefore.fingerprintSha256);

    // Reject missing approval / wrong hash / --yes / live DB target
    await assert.rejects(
      () => runCtdmsCli(['--manifest', puruliaManifestPath, '--database', 'explore_india'], { conn }),
      /CTDMS_SAFETY_BLOCKED/
    );
    await assert.rejects(
      () => runCtdmsCli(['--manifest', puruliaManifestPath, '--database', ISOLATED_PHASE4_DB, '--yes'], { conn }),
      /CTDMS_POLICY_BLOCKED/
    );
    await assert.rejects(
      () => runCtdmsCli(['--manifest', puruliaManifestPath, '--database', ISOLATED_PHASE4_DB, '--apply'], { conn }),
      /CTDMS_APPROVAL_REQUIRED/
    );
    await assert.rejects(
      () => runCtdmsCli(
        [
          '--manifest', puruliaManifestPath,
          '--database', ISOLATED_PHASE4_DB,
          '--apply', '--confirm-approval',
          '--plan', dryCli.planFilePath,
          '--approval-hash', '0000000000000000000000000000000000000000'
        ],
        { conn }
      ),
      /CTDMS_APPROVAL_MISMATCH/
    );

    // Tampered plan file checksum must be rejected
    const tamperedPlanPath = path.join(artifactDir, 'tampered-plan.json');
    const tampered = { ...dryCli.plan, districtId: 999 };
    fs.writeFileSync(tamperedPlanPath, JSON.stringify(tampered));
    await assert.rejects(
      () => runCtdmsCli(
        [
          '--manifest', puruliaManifestPath,
          '--database', ISOLATED_PHASE4_DB,
          '--apply', '--confirm-approval',
          '--plan', tamperedPlanPath,
          '--approval-hash', tampered.planHash
        ],
        { conn }
      ),
      /CTDMS_PLAN_TAMPERED/
    );
  });

  test('Purulia (56) & Darjeeling (78): dry-run -> apply -> repeat idempotency (Added: 0, Updated: 0), CIMS audit & route preservation', async () => {
    const prePuruliaFp = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, 21);
    const preDarjeelingFp = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, 6);
    const [[preAlipurduar]] = await conn.query('SELECT id, name, slug FROM tourist_places WHERE id = 3');
    const [[preJalpaiguri35]] = await conn.query('SELECT id, name, slug FROM tourist_places WHERE id = 35');

    // Purulia full cycle
    const purDry = await generateDryRunPlan(conn, {
      manifestPath: puruliaManifestPath,
      targetDatabase: ISOLATED_PHASE4_DB
    });
    assert.equal(purDry.places.length, 56);
    assert.equal(purDry.canApply, true);

    const purPlanPath = path.join(artifactDir, 'pur-plan.json');
    fs.writeFileSync(purPlanPath, JSON.stringify(purDry));

    const purApply1 = await applyApprovedPlan(conn, {
      manifestPath: puruliaManifestPath,
      planFilePath: purPlanPath,
      approvalHash: purDry.planHash,
      confirmApproval: true,
      targetDatabase: ISOLATED_PHASE4_DB,
      artifactDir
    });
    assert.equal(purApply1.added, 0);

    const purDry2 = await generateDryRunPlan(conn, {
      manifestPath: puruliaManifestPath,
      targetDatabase: ISOLATED_PHASE4_DB
    });
    const purPlan2Path = path.join(artifactDir, 'pur-plan2.json');
    fs.writeFileSync(purPlan2Path, JSON.stringify(purDry2));
    const purApply2 = await applyApprovedPlan(conn, {
      manifestPath: puruliaManifestPath,
      planFilePath: purPlan2Path,
      approvalHash: purDry2.planHash,
      confirmApproval: true,
      targetDatabase: ISOLATED_PHASE4_DB,
      artifactDir
    });
    assert.equal(purApply2.added, 0);
    assert.equal(purApply2.updated, 0);
    assert.equal(purApply2.unchanged, 56);
    assert.equal(purApply2.accommodationsUpdated, 0);

    // Darjeeling full cycle
    const darDry = await generateDryRunPlan(conn, {
      manifestPath: darjeelingManifestPath,
      targetDatabase: ISOLATED_PHASE4_DB
    });
    assert.equal(darDry.places.length, 78);
    assert.equal(darDry.canApply, true);

    const darPlanPath = path.join(artifactDir, 'dar-plan.json');
    fs.writeFileSync(darPlanPath, JSON.stringify(darDry));
    const darApply1 = await applyApprovedPlan(conn, {
      manifestPath: darjeelingManifestPath,
      planFilePath: darPlanPath,
      approvalHash: darDry.planHash,
      confirmApproval: true,
      targetDatabase: ISOLATED_PHASE4_DB,
      artifactDir
    });
    assert.equal(darApply1.added, 0);

    const darDry2 = await generateDryRunPlan(conn, {
      manifestPath: darjeelingManifestPath,
      targetDatabase: ISOLATED_PHASE4_DB
    });
    const darPlan2Path = path.join(artifactDir, 'dar-plan2.json');
    fs.writeFileSync(darPlan2Path, JSON.stringify(darDry2));
    const darApply2 = await applyApprovedPlan(conn, {
      manifestPath: darjeelingManifestPath,
      planFilePath: darPlan2Path,
      approvalHash: darDry2.planHash,
      confirmApproval: true,
      targetDatabase: ISOLATED_PHASE4_DB,
      artifactDir
    });
    assert.equal(darApply2.added, 0);
    assert.equal(darApply2.updated, 0);
    assert.equal(darApply2.unchanged, 78);
    assert.equal(darApply2.accommodationsUpdated, 0);

    // CIMS compatibility audit on both districts without mutating active CIMS mappings
    const purLoaded = loadManifest(puruliaManifestPath);
    const purCimsAudit = await auditCimsCompatibilityInDb(conn, ISOLATED_PHASE4_DB, purLoaded.datasets.imageCandidates, {
      stateName: 'West Bengal',
      districtName: 'Purulia'
    });
    assert.equal(purCimsAudit.totalCandidates, 27);
    assert.equal(purCimsAudit.incompatibleCount, 0);

    const darLoaded = loadManifest(darjeelingManifestPath);
    const darCimsAudit = await auditCimsCompatibilityInDb(conn, ISOLATED_PHASE4_DB, darLoaded.datasets.imageCandidates, {
      stateName: 'West Bengal',
      districtName: 'Darjeeling'
    });
    assert.equal(darCimsAudit.totalCandidates, 52);
    assert.equal(darCimsAudit.incompatibleCount, 0);

    // Existing DB counts, IDs, slugs, and Batch 01 anchors completely untouched
    const postPurFp = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, 21);
    const postDarFp = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, 6);
    assert.equal(postPurFp.fingerprintSha256, prePuruliaFp.fingerprintSha256);
    assert.equal(postDarFp.fingerprintSha256, preDarjeelingFp.fingerprintSha256);

    const [[postAlipurduar]] = await conn.query('SELECT id, name, slug FROM tourist_places WHERE id = 3');
    const [[postJalpaiguri35]] = await conn.query('SELECT id, name, slug FROM tourist_places WHERE id = 35');
    assert.deepEqual(postAlipurduar, preAlipurduar);
    assert.deepEqual(postJalpaiguri35, preJalpaiguri35);
  });

  test('19, 22, 23, 24, 25 & 26. Controlled synthetic fixture exercises INSERT + UPDATE, repeat idempotency, stale baseline, concurrent lock, mid-tx rollback & scoped post-commit rollback', async () => {
    const fixDir = makeTmpDir('ctdms-synth-');

    // Use existing Bankura district (lookup cleanly in DB) so no district insertion occurs!
    const [[bankuraRow]] = await conn.query(
      "SELECT d.id, d.name, d.slug, s.slug AS state_slug FROM districts d JOIN states s ON s.id = d.state_id WHERE s.slug = 'west-bengal' AND d.slug = 'bankura' LIMIT 1"
    );
    const [bankuraExisting] = await conn.query(
      'SELECT id, source_id, slug, name, category, badge, location, description, is_popular, is_top_rated, is_offbeat, map_verification_status, map_url, directions_enabled, publication_status FROM tourist_places WHERE district_id = ? ORDER BY id ASC LIMIT 1',
      [bankuraRow.id]
    );
    assert.ok(bankuraExisting.length === 1, 'Bankura must hold at least 1 seed spot in explore_india_phase4_test');
    const anchorPlace = bankuraExisting[0];

    const baselineBeforeSynthetic = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, bankuraRow.id);

    const synthSources = [{
      id: 'src-synth-1',
      title: 'Bankura Synthetic Verified Register',
      url: 'https://bankura.gov.in/',
      publisher: 'NIC Bankura',
      sourceType: 'official_government',
      accessedAt: '2026-12-13',
      lastVerifiedAt: '2026-12-13'
    }];
    const synthAccs = [{
      sourceId: 'acc-synth-bankura-stay',
      stateSlug: 'west-bengal',
      districtSlug: 'bankura',
      zoneName: 'Bishnupur Zone',
      name: 'CTDMS Synthetic Heritage Lodge',
      accommodationType: 'Tourist Lodge',
      imageUrl: null,
      verificationStatus: 'operator_listed',
      lastVerifiedAt: '2026-12-13'
    }];
    const synthDests = [
      {
        sourceId: anchorPlace.source_id || 'west-bengal-bankura-anchor-test',
        existingDbPlaceId: anchorPlace.id,
        stateSlug: 'west-bengal',
        districtSlug: 'bankura',
        slug: anchorPlace.slug,
        name: anchorPlace.name,
        category: anchorPlace.category || 'Heritage',
        badge: 'Top Rated',
        isTopRated: true,
        isOffbeat: false,
        isPopular: Boolean(anchorPlace.is_popular),
        ratingValue: null,
        description: `${anchorPlace.description || anchorPlace.name} [PHASE4_SYNTH_ENRICHED]`,
        aboutText: 'Synthetic non-destructive update check.',
        highlights: 'Updated in isolated Phase 4 synthetic test',
        mapVerificationStatus: 'map_search_only',
        latitude: null,
        longitude: null,
        directionsEnabled: false,
        mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(anchorPlace.name)}`,
        publicationStatus: 'publishable',
        physicalAccessibility: 'easy',
        publicAccessStatus: 'open',
        travelAdvisoryStatus: 'none_identified',
        accommodationIds: ['acc-synth-bankura-stay'],
        sourceIds: ['src-synth-1']
      },
      {
        sourceId: 'west-bengal-bankura-ctdms-synthetic-point',
        stateSlug: 'west-bengal',
        districtSlug: 'bankura',
        slug: 'ctdms-synthetic-hill-viewpoint',
        name: 'CTDMS Synthetic Viewpoint',
        category: 'Scenic Attraction',
        badge: 'Offbeat',
        isTopRated: false,
        isOffbeat: true,
        isPopular: false,
        ratingValue: null,
        description: 'Synthetic newly inserted offbeat spot verifying INSERT pipeline.',
        aboutText: 'Validates transactional insert + stay distance + source provenance.',
        highlights: 'Terracotta Ridge, Sunset View',
        latitude: 23.08,
        longitude: 87.32,
        mapVerificationStatus: 'verified_pin',
        directionsEnabled: true,
        mapUrl: 'https://www.google.com/maps/search/?api=1&query=23.08,87.32',
        publicationStatus: 'publishable',
        physicalAccessibility: 'easy',
        publicAccessStatus: 'open',
        travelAdvisoryStatus: 'none_identified',
        accommodationIds: ['acc-synth-bankura-stay'],
        sourceIds: ['src-synth-1']
      }
    ];
    const synthDistances = [
      {
        destinationSlug: 'ctdms-synthetic-hill-viewpoint',
        destinationSourceId: 'west-bengal-bankura-ctdms-synthetic-point',
        accommodationSourceId: 'acc-synth-bankura-stay',
        routeSegmentType: 'road_driving',
        roadDistanceKm: 8.2,
        distanceNotes: '~8.2 km by road',
        verificationStatus: 'verified_osrm_road_driving'
      }
    ];

    fs.writeFileSync(path.join(fixDir, 'dest.json'), JSON.stringify(synthDests, null, 2));
    fs.writeFileSync(path.join(fixDir, 'acc.json'), JSON.stringify(synthAccs, null, 2));
    fs.writeFileSync(path.join(fixDir, 'dist.json'), JSON.stringify(synthDistances, null, 2));
    fs.writeFileSync(path.join(fixDir, 'img.json'), JSON.stringify([], null, 2));
    fs.writeFileSync(path.join(fixDir, 'src.json'), JSON.stringify(synthSources, null, 2));
    fs.writeFileSync(path.join(fixDir, 'rules.json'), JSON.stringify({ specialBoundaryResolutions: [] }, null, 2));

    const synthManifestPath = path.join(fixDir, 'bankura.synth-manifest.json');
    fs.writeFileSync(synthManifestPath, JSON.stringify({
      manifestVersion: '1.0.0',
      stateSlug: 'west-bengal',
      districtSlug: 'bankura',
      districtIdExpected: bankuraRow.id,
      districtAbout: null,
      inputs: {
        destinations: './dest.json',
        accommodations: './acc.json',
        distances: './dist.json',
        imageCandidates: './img.json',
        sources: './src.json',
        reconciliationRules: './rules.json'
      },
      legacyReconciliation: [{ sourceId: synthDests[0].sourceId, existingDbPlaceId: anchorPlace.id }],
      policyFlags: {
        allowNewDistrictInsertion: false,
        allowSchemaMigration: false,
        activateCimsMappings: false,
        requireDryRunApproval: true
      }
    }, null, 2));

    const synthPlan = await generateDryRunPlan(conn, {
      manifestPath: synthManifestPath,
      targetDatabase: ISOLATED_PHASE4_DB,
      approvedRoots: [fixDir],
      customBbox: { minLat: 22.6, maxLat: 23.6, minLon: 86.7, maxLon: 87.8 }
    });
    assert.equal(synthPlan.canApply, true);
    assert.equal(synthPlan.summaryCounts.addedPlaces, 1);
    assert.equal(synthPlan.summaryCounts.updatedPlaces, 1);
    assert.equal(synthPlan.summaryCounts.addedAccommodations, 1);

    const synthPlanFile = path.join(artifactDir, 'synth-plan.json');
    fs.writeFileSync(synthPlanFile, JSON.stringify(synthPlan));

    // Scenario 25: Concurrent advisory lock blocks parallel apply cleanly
    const lockConn = await createIsolatedPhase4Connection({ database: ISOLATED_PHASE4_DB });
    try {
      const lockName = `ctdms_${ISOLATED_PHASE4_DB}_west-bengal_bankura`.slice(0, 64);
      await lockConn.query('SELECT GET_LOCK(?, 2)', [lockName]);
      await assert.rejects(
        () => applyApprovedPlan(conn, {
          manifestPath: synthManifestPath,
          planFilePath: synthPlanFile,
          approvalHash: synthPlan.planHash,
          confirmApproval: true,
          targetDatabase: ISOLATED_PHASE4_DB,
          approvedRoots: [fixDir],
          artifactDir,
          lockTimeoutSec: 0
        }),
        /CTDMS_CONCURRENT_EXECUTION_BLOCKED/
      );
      await lockConn.query('SELECT RELEASE_LOCK(?)', [lockName]);
    } finally {
      await lockConn.end();
    }

    // Scenario 23: Mid-transaction failure rolls back completely leaving 0 synthetic rows
    await assert.rejects(
      () => applyApprovedPlan(conn, {
        manifestPath: synthManifestPath,
        planFilePath: synthPlanFile,
        approvalHash: synthPlan.planHash,
        confirmApproval: true,
        targetDatabase: ISOLATED_PHASE4_DB,
        approvedRoots: [fixDir],
        artifactDir,
        beforeCommitHook: async () => {
          throw new Error('SIMULATED_MID_TRANSACTION_FAILURE');
        }
      }),
      /SIMULATED_MID_TRANSACTION_FAILURE/
    );
    const afterMidFail = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, bankuraRow.id);
    assert.equal(afterMidFail.fingerprintSha256, baselineBeforeSynthetic.fingerprintSha256);

    // Scenario 22: Actual transactional apply (INSERT 1 + UPDATE 1 + 1 Stay)
    const applied = await applyApprovedPlan(conn, {
      manifestPath: synthManifestPath,
      planFilePath: synthPlanFile,
      approvalHash: synthPlan.planHash,
      confirmApproval: true,
      targetDatabase: ISOLATED_PHASE4_DB,
      approvedRoots: [fixDir],
      artifactDir
    });
    assert.equal(applied.added, 1);
    assert.equal(applied.updated, 1);
    assert.equal(applied.accommodationsAdded, 1);
    assert.equal(applied.createdPlaceIds.length, 1);
    assert.equal(applied.createdAccIds.length, 1);

    // Scenario 26: Immediate repeat apply yields strict Added: 0, Updated: 0!
    // (Use created/updated row's source_id match seamlessly)
    const repeatPlan = await generateDryRunPlan(conn, {
      manifestPath: synthManifestPath,
      targetDatabase: ISOLATED_PHASE4_DB,
      approvedRoots: [fixDir],
      customBbox: { minLat: 22.6, maxLat: 23.6, minLon: 86.7, maxLon: 87.8 }
    });
    assert.equal(repeatPlan.summaryCounts.addedPlaces, 0);
    assert.equal(repeatPlan.summaryCounts.updatedPlaces, 0);
    assert.equal(repeatPlan.summaryCounts.unchangedPlaces, 2);
    assert.equal(repeatPlan.summaryCounts.addedAccommodations, 0);
    assert.equal(repeatPlan.summaryCounts.updatedAccommodations, 0);

    const repeatPlanFile = path.join(artifactDir, 'synth-repeat.json');
    fs.writeFileSync(repeatPlanFile, JSON.stringify(repeatPlan));
    const repeatApplied = await applyApprovedPlan(conn, {
      manifestPath: synthManifestPath,
      planFilePath: repeatPlanFile,
      approvalHash: repeatPlan.planHash,
      confirmApproval: true,
      targetDatabase: ISOLATED_PHASE4_DB,
      approvedRoots: [fixDir],
      artifactDir
    });
    assert.equal(repeatApplied.added, 0);
    assert.equal(repeatApplied.updated, 0);
    assert.equal(repeatApplied.unchanged, 2);

    // Scenario 19: Stale database baseline is rejected cleanly when DB changed after plan generation
    await assert.rejects(
      () => applyApprovedPlan(conn, {
        manifestPath: synthManifestPath,
        planFilePath: synthPlanFile,
        approvalHash: synthPlan.planHash,
        confirmApproval: true,
        targetDatabase: ISOLATED_PHASE4_DB,
        approvedRoots: [fixDir],
        artifactDir
      }),
      /CTDMS_STALE_DATABASE_BASELINE/
    );

    // Scenario 24: Scoped rollback rejects stale overwrite first, then cleanly restores exact baseline!
    const rollbackArtifact = JSON.parse(fs.readFileSync(applied.rollbackFilePath, 'utf8'));
    await conn.query("UPDATE tourist_places SET name = 'External Tamper' WHERE id = ?", [anchorPlace.id]);
    await assert.rejects(
      () => executeScopedRollback(conn, rollbackArtifact),
      /CTDMS_ROLLBACK_STALE_CONFLICT/
    );
    await conn.query('UPDATE tourist_places SET name = ? WHERE id = ?', [anchorPlace.name, anchorPlace.id]);

    const rbResult = await executeScopedRollback(conn, rollbackArtifact);
    assert.equal(rbResult.rolledBack, true);
    assert.equal(rbResult.deletedPlaces, 1);
    assert.equal(rbResult.deletedAccommodations, 1);
    assert.equal(rbResult.restoredPlaces, 1);

    // Confirm exact logical row restoration back to pre-synthetic digest & global table counts!
    const finalBankuraFp = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, bankuraRow.id);
    assert.equal(finalBankuraFp.districtDigest, baselineBeforeSynthetic.districtDigest);
    assert.deepEqual(finalBankuraFp.globalCounts, baselineBeforeSynthetic.globalCounts);

    const finalGlobalFp = await computeDatabaseFingerprint(conn, ISOLATED_PHASE4_DB, null);
    assert.deepEqual(finalGlobalFp.globalCounts, initialBaseline.globalCounts);
  });
});
