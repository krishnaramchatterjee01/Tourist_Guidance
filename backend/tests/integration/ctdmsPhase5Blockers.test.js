import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { configureIsolatedPhase5Env, createEphemeralTestAdminKey } from '../helpers/isolatedTestEnv.js';

const P5_BLOCKERS_ADMIN_KEY = createEphemeralTestAdminKey('p5-blockers');
const P5_WORKER_ADMIN_KEY = createEphemeralTestAdminKey('r4-worker');
const {
  ISO_DB,
  ISO_USER,
  ISO_PASS,
  rawEnvCfg
} = configureIsolatedPhase5Env({
  enableReadCache: 'true',
  cspMode: 'enforce',
  nodeEnv: 'test',
  cimsAdminKey: P5_BLOCKERS_ADMIN_KEY
});

const [
  { default: app },
  { getPool, getCimsPool, closePool },
  { BoundedReadCache, CACHE_KEYS },
  { CtdmsInvalidationConsumer, verifyHandoffEventIntegrity },
  {
    hasOutboxTable,
    computeRetryDelayMs,
    enqueueOutboxEvent,
    flushPendingOutbox,
    reconcileOperationOutcome,
    cleanupOutboxAndHandoffArtifacts
  },
  {
    resolveAppRole,
    resolveReadCacheEnabled,
    resolveSafeCspMode,
    resolveCimsSchedulerDisabled,
    resolveCimsBackgroundRecoveryDisabled,
    validateRuntimeConfiguration
  },
  { generateDryRunPlan },
  { applyApprovedPlan },
  { executeScopedRollback },
  { ImageScheduler },
  { default: imageVerifier },
  { default: imageRecovery }
] = await Promise.all([
  import('../../src/app.js'),
  import('../../src/config/db.js'),
  import('../../src/cache/readCache.js'),
  import('../../src/cache/invalidationConsumer.js'),
  import('../../src/cache/invalidationOutbox.js'),
  import('../../src/config/runtimeConfig.js'),
  import('../../src/ctdms/dryRunPlanner.js'),
  import('../../src/ctdms/transactionalApplier.js'),
  import('../../src/ctdms/rollbackGenerator.js'),
  import('../../src/services/images/imageScheduler.js'),
  import('../../src/services/images/imageVerifier.js'),
  import('../../src/services/images/imageRecovery.js')
]);

const SERVER_ENTRY = fs.existsSync(path.resolve('backend/src/server.js'))
  ? path.resolve('backend/src/server.js')
  : path.resolve('src/server.js');
const CIMS_WORKER_ENTRY = fs.existsSync(path.resolve('backend/src/cimsWorker.js'))
  ? path.resolve('backend/src/cimsWorker.js')
  : path.resolve('src/cimsWorker.js');

async function waitForReady(url, logs = [], timeoutMs = 20000) {
  const start = Date.now();
  let lastDetail = 'none';
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.status === 200) return true;
      lastDetail = `HTTP ${r.status}`;
    } catch (e) {
      lastDetail = e?.cause?.code || e.message;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}/api/health (last=${lastDetail}). Logs:\n${logs.join('')}`);
}

function spawnNodeService(entryPath, envOverrides = {}) {
  const logs = [];
  const cleanEnv = { ...process.env };
  delete cleanEnv.APP_ROLE;
  delete cleanEnv.ENABLE_READ_CACHE;
  delete cleanEnv.CSP_MODE;
  delete cleanEnv.DISABLE_CIMS_SCHEDULER;
  delete cleanEnv.DISABLE_CIMS_BACKGROUND_RECOVERY;
  delete cleanEnv.CIMS_DB_USER;
  delete cleanEnv.CIMS_DB_PASSWORD;
  delete cleanEnv.CIMS_DB_NAME;
  delete cleanEnv.CIMS_ADMIN_KEY;

  const child = spawn(process.execPath, [entryPath], {
    env: {
      ...cleanEnv,
      DB_HOST: '127.0.0.1',
      DB_PORT: String(rawEnvCfg.DB_PORT || 3306),
      ...envOverrides
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => logs.push(d.toString()));
  child.stderr.on('data', (d) => logs.push(d.toString()));
  return { child, logs };
}

async function stopNodeService(child) {
  if (!child || child.exitCode !== null) return child?.exitCode ?? 0;
  return new Promise((resolve) => {
    child.once('exit', (code) => resolve(code));
    child.kill('SIGTERM');
    setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, 5000).unref();
  });
}

function writeSyntheticFixture(dir, synDistrictId, spotSuffixes) {
  const spots = spotSuffixes.map((sfx, idx) => ({
    sourceId: `west-bengal-phase5-rem-dist-spot-${idx + 1}`,
    stateSlug: 'west-bengal',
    districtSlug: 'phase5-rem-dist',
    districtIdReference: synDistrictId,
    name: `Phase5 Remediation Spot ${sfx}`,
    slug: `phase5-rem-spot-${idx + 1}`,
    administrativeBlock: 'Rem Block',
    category: 'Hilltop',
    badge: 'Offbeat Discovery',
    isPopular: false,
    isOffbeat: true,
    isTopRated: false,
    ratingValue: null,
    location: 'Rem Block',
    description: `Synthetic blocker test place ${sfx}.`,
    aboutText: 'Synthetic about narrative.',
    latitude: null,
    longitude: null,
    mapQuery: `Phase5 Remediation Spot ${sfx}`,
    mapUrl: `https://www.google.com/maps/search/?api=1&query=Phase5+Rem+Spot+${idx + 1}`,
    mapVerificationStatus: 'map_search_only',
    directionsEnabled: false,
    physicalAccessibility: 'unknown',
    publicAccessStatus: 'unconfirmed',
    travelAdvisoryStatus: 'none_identified',
    publicationStatus: 'publishable',
    displayOrder: idx + 1,
    visitorInfo: { entryFeeStatus: 'unconfirmed', openingHoursStatus: 'unconfirmed' },
    transportInfo: {},
    accessibilityDetails: {},
    sourceIds: ['src_rem_1']
  }));

  fs.writeFileSync(path.join(dir, 'rem-places.json'), JSON.stringify(spots));
  fs.writeFileSync(path.join(dir, 'rem-acc.json'), JSON.stringify([]));
  fs.writeFileSync(path.join(dir, 'rem-distances.json'), JSON.stringify([]));
  fs.writeFileSync(path.join(dir, 'rem-cims.json'), JSON.stringify([]));
  fs.writeFileSync(path.join(dir, 'rem-sources.json'), JSON.stringify([{
    id: 'src_rem_1',
    title: 'Remediation Test Ref',
    url: 'https://wb.gov.in',
    publisher: 'Internal QA',
    sourceType: 'official_government',
    accessedAt: '2026-12-13'
  }]));
  fs.writeFileSync(path.join(dir, 'rem-reconciliation.json'), JSON.stringify({
    districtSlug: 'phase5-rem-dist',
    specialBoundaryResolutions: []
  }));

  const manifestPath = path.join(dir, 'rem.manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    manifestVersion: '1.0.0',
    stateSlug: 'west-bengal',
    districtSlug: 'phase5-rem-dist',
    districtIdExpected: synDistrictId,
    districtAbout: 'Phase5 Remediation synthetic district.',
    inputs: {
      destinations: 'rem-places.json',
      accommodations: 'rem-acc.json',
      distances: 'rem-distances.json',
      imageCandidates: 'rem-cims.json',
      sources: 'rem-sources.json',
      reconciliationRules: 'rem-reconciliation.json'
    },
    legacyReconciliation: [],
    policyFlags: {
      allowNewDistrictInsertion: false,
      allowSchemaMigration: false,
      activateCimsMappings: false,
      requireDryRunApproval: true,
      legacyCompatibilityMode: false
    }
  }));

  return manifestPath;
}

describe('CTDMS Phase 5 — Blocker Remediation Verification (BLK-02, GAP-S6-01, BLK-03, BLK-01)', () => {
  let isoConn;
  let adminConn = null;
  let tmpDir;
  let synDistrictId;
  let wbStateId;
  let baselineSnapshot;

  async function resetSyntheticDistrictAndOutbox() {
    await isoConn.query(
      'DELETE FROM tourist_place_sources WHERE place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)',
      [synDistrictId]
    );
    await isoConn.query(
      'DELETE FROM tourist_place_accommodations WHERE place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)',
      [synDistrictId]
    );
    await isoConn.query('DELETE FROM tourist_places WHERE district_id = ?', [synDistrictId]);
    await isoConn.query(
      "DELETE FROM cache_invalidation_outbox WHERE operation_id LIKE 'op-%' OR district_slug = 'phase5-rem-dist' OR operation_id LIKE 'ctdms-apply:%' OR operation_id LIKE 'ctdms-rb:%'"
    );
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p5-rem-suite-'));
    isoConn = await mysql.createConnection({
      host: '127.0.0.1',
      port: Number(rawEnvCfg.DB_PORT || 3306),
      user: ISO_USER,
      password: ISO_PASS,
      database: ISO_DB
    });

    assert.equal(await hasOutboxTable(isoConn), true, 'Migration 010 must exist on explore_india_phase5_test');

    // Clean any stale synthetic remnants first
    const [oldSyn] = await isoConn.query("SELECT id FROM districts WHERE slug = 'phase5-rem-dist'");
    for (const d of oldSyn) {
      await isoConn.query('DELETE FROM tourist_place_sources WHERE place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [d.id]);
      await isoConn.query('DELETE FROM tourist_place_accommodations WHERE place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [d.id]);
      await isoConn.query('DELETE FROM tourist_places WHERE district_id = ?', [d.id]);
      await isoConn.query('DELETE FROM districts WHERE id = ?', [d.id]);
    }
    await isoConn.query(
      "DELETE FROM cache_invalidation_outbox WHERE operation_id LIKE 'op-%' OR district_slug = 'phase5-rem-dist' OR operation_id LIKE 'ctdms-apply:%' OR operation_id LIKE 'ctdms-rb:%'"
    );

    const [[base]] = await isoConn.query(`
      SELECT
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_ei
    `);
    baselineSnapshot = base;

    const [[wbState]] = await isoConn.query("SELECT id FROM states WHERE slug = 'west-bengal'");
    wbStateId = wbState.id;

    const [insDist] = await isoConn.query(
      `INSERT INTO districts (state_id, name, slug, headquarters, division, short_description, about_description)
       VALUES (?, 'Phase5 Remediation Dist', 'phase5-rem-dist', 'Rem HQ', 'Rem Div', 'Stage R2/R3 synthetic probe', 'Phase5 Remediation synthetic district.')`,
      [wbStateId]
    );
    synDistrictId = insDist.insertId;

    if (rawEnvCfg.DB_USER && rawEnvCfg.DB_PASSWORD) {
      adminConn = await mysql.createConnection({
        host: rawEnvCfg.DB_HOST || '127.0.0.1',
        port: Number(rawEnvCfg.DB_PORT || 3306),
        user: rawEnvCfg.DB_USER,
        password: rawEnvCfg.DB_PASSWORD
      });
    }
  });

  after(async () => {
    try {
      if (isoConn && synDistrictId) {
        await resetSyntheticDistrictAndOutbox();
        await isoConn.query('DELETE FROM districts WHERE id = ?', [synDistrictId]);
        const [[afterCounts]] = await isoConn.query(`
          SELECT
            (SELECT COUNT(*) FROM states) AS states,
            (SELECT COUNT(*) FROM districts) AS districts,
            (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
            (SELECT COUNT(*) FROM images) AS images,
            (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_ei
        `);
        assert.deepEqual(afterCounts, baselineSnapshot, 'Isolated DB baseline must restore cleanly');
      }
      if (adminConn) {
        for (const u of ['p5_r4_api', 'p5_r4_cims', 'p5_r4_imp', 'p5_r4_rb']) {
          await adminConn.query(`DROP USER IF EXISTS '${u}'@'127.0.0.1'`).catch(() => {});
        }
        await adminConn.query('FLUSH PRIVILEGES').catch(() => {});
      }
    } finally {
      await isoConn?.end().catch(() => {});
      await adminConn?.end().catch(() => {});
      await closePool().catch(() => {});
      if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('Stage R5 (BLK-01): Safe startup defaults keep cache off, CSP report-only, scheduler & recovery off, and reject invalid configs', async () => {
    const saved = {
      APP_ROLE: process.env.APP_ROLE,
      ENABLE_READ_CACHE: process.env.ENABLE_READ_CACHE,
      CSP_MODE: process.env.CSP_MODE,
      DISABLE_CIMS_SCHEDULER: process.env.DISABLE_CIMS_SCHEDULER,
      DISABLE_CIMS_BACKGROUND_RECOVERY: process.env.DISABLE_CIMS_BACKGROUND_RECOVERY,
      FRONTEND_URL: process.env.FRONTEND_URL,
      NODE_ENV: process.env.NODE_ENV,
      CIMS_DB_USER: process.env.CIMS_DB_USER,
      CIMS_DB_PASSWORD: process.env.CIMS_DB_PASSWORD,
      CIMS_DB_NAME: process.env.CIMS_DB_NAME,
      CIMS_ADMIN_KEY: process.env.CIMS_ADMIN_KEY
    };

    try {
      delete process.env.APP_ROLE;
      delete process.env.ENABLE_READ_CACHE;
      delete process.env.CSP_MODE;
      delete process.env.DISABLE_CIMS_SCHEDULER;
      delete process.env.DISABLE_CIMS_BACKGROUND_RECOVERY;
      delete process.env.FRONTEND_URL;
      process.env.NODE_ENV = 'production';

      assert.equal(resolveAppRole(), 'public_api');
      assert.equal(resolveReadCacheEnabled(), false);
      assert.equal(resolveSafeCspMode(), 'report-only');
      assert.equal(resolveCimsSchedulerDisabled(), true);
      assert.equal(resolveCimsBackgroundRecoveryDisabled(), true);

      const safeCfg = validateRuntimeConfiguration();
      assert.deepEqual(safeCfg, {
        role: 'public_api',
        readCacheEnabled: false,
        cspMode: 'report-only',
        schedulerDisabled: true,
        recoveryDisabled: true,
        frontendUrl: 'http://localhost:3000',
        cimsFrontendUrl: null
      });

      const cache = new BoundedReadCache();
      assert.equal(cache.isEnabled(), false);
      assert.equal(cache.set('k', { ok: 1 }), null);

      const scheduler = new ImageScheduler();
      assert.equal(scheduler.start(), false);

      // Invalid CSP_MODE, ENABLE_READ_CACHE, APP_ROLE, FRONTEND_URL fail safely
      process.env.CSP_MODE = 'unsafe-mode';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);
      process.env.CSP_MODE = 'report-only';

      process.env.ENABLE_READ_CACHE = 'sometimes';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);
      delete process.env.ENABLE_READ_CACHE;

      process.env.FRONTEND_URL = '*';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);
      process.env.FRONTEND_URL = 'not-a-valid-url';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);
      process.env.FRONTEND_URL = 'http://localhost:3000';

      process.env.APP_ROLE = 'superuser';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);

      // cims_worker must reject missing dedicated CIMS credentials (never silent fallback)
      process.env.APP_ROLE = 'cims_worker';
      delete process.env.CIMS_DB_USER;
      delete process.env.CIMS_DB_PASSWORD;
      delete process.env.CIMS_DB_NAME;
      delete process.env.CIMS_ADMIN_KEY;
      assert.throws(() => validateRuntimeConfiguration(), /CIMS_CONFIG_ERROR/);
      assert.throws(() => getCimsPool({ requireExplicit: true }), /CIMS_CONFIG_ERROR/);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  test('Stage R2 (BLK-02): Fault-injection matrix across transactional outbox, commit failures, retries, reconciliation, foreign DB, & cleanup', async () => {
    const manifestDir = path.join(tmpDir, 'r2-manifests');
    const artDir = path.join(tmpDir, 'r2-artifacts');
    const handoffDir = path.join(artDir, 'invalidation-handoff');
    fs.mkdirSync(manifestDir, { recursive: true });
    fs.mkdirSync(handoffDir, { recursive: true });
    const manifestPath = writeSyntheticFixture(manifestDir, synDistrictId, ['Alpha']);

    // 1. Pre-commit business failure rolls back BOTH place AND outbox atomically
    await resetSyntheticDistrictAndOutbox();
    const [[{ r2StartOutboxId }]] = await isoConn.query('SELECT COALESCE(MAX(id), 0) AS r2StartOutboxId FROM cache_invalidation_outbox');
    const [[preFailTxOutbox]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM cache_invalidation_outbox');
    const planFailTx = await generateDryRunPlan(isoConn, { manifestPath, targetDatabase: ISO_DB, approvedRoots: [manifestDir] });
    await assert.rejects(
      () => applyApprovedPlan(isoConn, {
        manifestPath,
        plan: planFailTx,
        approvalHash: planFailTx.planHash,
        confirmApproval: true,
        targetDatabase: ISO_DB,
        approvedRoots: [manifestDir],
        artifactDir: artDir,
        requireOutbox: true,
        beforeCommitHook: async () => { throw new Error('INJECTED_TX_FAIL'); }
      }),
      /INJECTED_TX_FAIL/
    );
    const [[cntAfterFailTx]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM tourist_places WHERE district_id = ?', [synDistrictId]);
    const [[scopedOutboxAfterFailTx]] = await isoConn.query(
      "SELECT COUNT(*) AS cnt FROM cache_invalidation_outbox WHERE district_slug = 'phase5-rem-dist' OR operation_id LIKE 'ctdms-apply:%'"
    );
    const [[totalOutboxAfterFailTx]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM cache_invalidation_outbox');
    assert.equal(Number(cntAfterFailTx.cnt), 0);
    assert.equal(Number(scopedOutboxAfterFailTx.cnt), 0);
    assert.equal(Number(totalOutboxAfterFailTx.cnt), Number(preFailTxOutbox.cnt));

    // 2. Outbox insert failure before commit rolls back catalog insert atomically too
    const planFailOutbox = await generateDryRunPlan(isoConn, { manifestPath, targetDatabase: ISO_DB, approvedRoots: [manifestDir] });
    await assert.rejects(
      () => applyApprovedPlan(isoConn, {
        manifestPath,
        plan: planFailOutbox,
        approvalHash: planFailOutbox.planHash,
        confirmApproval: true,
        targetDatabase: ISO_DB,
        approvedRoots: [manifestDir],
        artifactDir: artDir,
        requireOutbox: true,
        beforeOutboxHook: async () => { throw new Error('INJECTED_OUTBOX_FAIL'); }
      }),
      /INJECTED_OUTBOX_FAIL/
    );
    const [[cntAfterOutboxFail]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM tourist_places WHERE district_id = ?', [synDistrictId]);
    assert.equal(Number(cntAfterOutboxFail.cnt), 0);

    // 3. Commit followed by handoff EEXIST failure: DB stays committed, NEVER logs APPLY_ROLLED_BACK, stays pending with backoff!
    const artDir3 = path.join(tmpDir, 'r2-artifacts-step3');
    const badHandoffFile = path.join(tmpDir, 'blocking-handoff-file');
    fs.writeFileSync(badHandoffFile, 'BLOCK_MKDIR');
    const opId3 = 'op-r2-eexist-test';
    const plan3 = await generateDryRunPlan(isoConn, { manifestPath, targetDatabase: ISO_DB, approvedRoots: [manifestDir] });
    const applyRes3 = await applyApprovedPlan(isoConn, {
      manifestPath,
      plan: plan3,
      approvalHash: plan3.planHash,
      confirmApproval: true,
      targetDatabase: ISO_DB,
      approvedRoots: [manifestDir],
      artifactDir: artDir3,
      handoffDir: badHandoffFile,
      operationId: opId3,
      requireOutbox: true,
      outboxMaxAttempts: 3,
      outboxRetryBaseMs: 80
    });
    assert.equal(applyRes3.status, 'APPLIED_PENDING_INVALIDATION');
    assert.equal(applyRes3.dbCommitted, true);
    assert.equal(applyRes3.invalidationDeliveryStatus, 'pending');

    const [[committedPlaceRow]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM tourist_places WHERE district_id = ?', [synDistrictId]);
    assert.equal(Number(committedPlaceRow.cnt), 1);

    const [[outboxRow3]] = await isoConn.query('SELECT * FROM cache_invalidation_outbox WHERE operation_id = ?', [opId3]);
    assert.equal(outboxRow3.delivery_status, 'pending');
    assert.equal(Number(outboxRow3.attempt_count), 1);
    assert.ok(outboxRow3.last_error);

    const auditDir3 = path.join(artDir3, 'audit-logs');
    const auditLogs3 = fs.readdirSync(auditDir3).map((f) => fs.readFileSync(path.join(auditDir3, f), 'utf8')).join('\n');
    assert.equal(auditLogs3.includes('APPLY_ROLLED_BACK'), false, 'Must NEVER log APPLY_ROLLED_BACK when DB committed');
    assert.equal(auditLogs3.includes('APPLY_COMMITTED_OUTBOX_PENDING'), true);

    // 4. Duplicate operationId protection refuses re-apply safely
    const planDup = await generateDryRunPlan(isoConn, { manifestPath, targetDatabase: ISO_DB, approvedRoots: [manifestDir] });
    await assert.rejects(
      () => applyApprovedPlan(isoConn, {
        manifestPath,
        plan: planDup,
        approvalHash: planDup.planHash,
        confirmApproval: true,
        targetDatabase: ISO_DB,
        approvedRoots: [manifestDir],
        artifactDir: artDir,
        operationId: opId3
      }),
      /CTDMS_DUPLICATE_OPERATION/
    );

    // 5. Exponential backoff + retry permanently failing at maxAttempts, then flush recovery when cleared!
    assert.equal(computeRetryDelayMs(1, { baseBackoffMs: 100 }), 100);
    assert.equal(computeRetryDelayMs(2, { baseBackoffMs: 100 }), 200);
    assert.equal(computeRetryDelayMs(3, { baseBackoffMs: 100 }), 400);

    const retryRes2 = await flushPendingOutbox(isoConn, {
      targetDatabase: ISO_DB,
      handoffDir: badHandoffFile,
      maxAttempts: 3,
      baseBackoffMs: 50,
      ignoreRetrySchedule: true
    });
    assert.equal(retryRes2.deferredCount, 1);
    const retryRes3 = await flushPendingOutbox(isoConn, {
      targetDatabase: ISO_DB,
      handoffDir: badHandoffFile,
      maxAttempts: 3,
      baseBackoffMs: 50,
      ignoreRetrySchedule: true
    });
    assert.equal(retryRes3.permanentFailedCount, 1);

    // Reset to pending and flush to healthy handoffDir (simulating recovery after temporary fault)
    await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status = 'pending', attempt_count = 0 WHERE operation_id = ?", [opId3]);
    const recFlush = await flushPendingOutbox(isoConn, {
      targetDatabase: ISO_DB,
      handoffDir,
      ignoreRetrySchedule: true
    });
    assert.equal(recFlush.publishedCount, 1);

    // 6. Neither legacy 010 observation proves a producer outcome without independent evidence.
    const recCommitted = await reconcileOperationOutcome(isoConn, {
      operationId: opId3,
      targetDatabase: ISO_DB,
      handoffDir
    });
    assert.equal(recCommitted.committedInDb, null);
    assert.equal(recCommitted.reconciled, false);
    assert.equal(recCommitted.outcome, 'OUTCOME_UNKNOWN');

    const recRolledBack = await reconcileOperationOutcome(isoConn, {
      operationId: 'op-never-committed-999',
      targetDatabase: ISO_DB,
      handoffDir
    });
    assert.equal(recRolledBack.committedInDb, null);
    assert.equal(recRolledBack.reconciled, false);
    assert.equal(recRolledBack.outcome, 'OUTCOME_UNKNOWN');

    // 7. Consumer outbox consumption, foreign DB rejection, duplicate skip & tampered digest rejection
    const cache = new BoundedReadCache({ enabled: true });
    cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'phase5-rem-dist'), { spots: [] }, {
      tags: ['district_places:west-bengal:phase5-rem-dist', 'district:west-bengal:phase5-rem-dist']
    });
    cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling'), { spots: ['darj'] }, {
      tags: ['district_places:west-bengal:darjeeling', 'district:west-bengal:darjeeling']
    });

    // Insert foreign DB event + tampered event
    await enqueueOutboxEvent(isoConn, {
      operationId: 'op-foreign-db',
      operationType: 'ctdms_apply',
      targetDatabase: 'explore_india_phase4_test',
      planHash: 'foreign-1',
      stateSlug: 'west-bengal',
      districtSlug: 'phase5-rem-dist'
    });
    const fakePayload = JSON.stringify({
      contractVersion: '1.0.0',
      eventId: 'ctdms-inv-deadbeef00000000',
      eventDigest: '0'.repeat(64),
      targetDatabase: ISO_DB,
      stateSlug: 'west-bengal',
      districtSlug: 'darjeeling',
      affectedApiResources: ['district_places:west-bengal:darjeeling']
    });
    await isoConn.query(
      `INSERT INTO cache_invalidation_outbox (event_id, operation_id, operation_type, target_database, event_digest, state_slug, district_slug, payload_json, delivery_status)
       VALUES ('ctdms-inv-deadbeef00000000', 'op-tampered', 'ctdms_apply', ?, ?, 'west-bengal', 'darjeeling', ?, 'pending')`,
      [ISO_DB, '0'.repeat(64), fakePayload]
    );

    const consumer = new CtdmsInvalidationConsumer({
      handoffDir: path.join(tmpDir, 'r2-consumer-ckpt'),
      cache,
      targetDatabase: ISO_DB
    });
    consumer.lastOutboxId = Number(r2StartOutboxId || 0);
    const consOut = await consumer.consumePendingOutbox(isoConn);
    assert.equal(consOut.processedCount, 1);
    assert.equal(consOut.foreignDbSkippedCount, 1);
    assert.equal(consOut.rejectedCount, 1);
    assert.equal(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'phase5-rem-dist')), null);
    assert.ok(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling')), 'Unrelated district & tampered event must stay intact');

    // Duplicate replay yields 0 processed, 1 duplicateSkipped
    consumer.lastOutboxId = Number(r2StartOutboxId || 0);
    const replayOut = await consumer.consumePendingOutbox(isoConn);
    assert.equal(replayOut.processedCount, 0);
    assert.equal(replayOut.duplicateSkippedCount, 1);

    // 8. Disk + expired outbox retention cleanup
    await isoConn.query("UPDATE cache_invalidation_outbox SET expires_at = DATE_SUB(NOW(), INTERVAL 1 HOUR) WHERE operation_id = ?", [opId3]);
    fs.writeFileSync(path.join(handoffDir, 'ctdms-inv-old1.json'), '{}');
    fs.writeFileSync(path.join(handoffDir, 'ctdms-inv-old2.json'), '{}');
    const cleaned = await cleanupOutboxAndHandoffArtifacts(isoConn, {
      targetDatabase: ISO_DB,
      handoffDir,
      retainHistoryFiles: 1,
      consumerCheckpoints: [consumer.checkpointFile]
    });
    assert.equal(cleaned.deletedDbRows, 1);
    assert.ok(cleaned.prunedDiskFiles >= 2);

    // 9. Process termination immediately AFTER DB commit BEFORE handoff publication -> restart recovers pending outbox!
    await resetSyntheticDistrictAndOutbox();
    const crashOpId = 'op-r2-crash-postcommit';
    const planCrash1 = await generateDryRunPlan(isoConn, { manifestPath, targetDatabase: ISO_DB, approvedRoots: [manifestDir] });
    await assert.rejects(
      () => applyApprovedPlan(isoConn, {
        manifestPath,
        plan: planCrash1,
        approvalHash: planCrash1.planHash,
        confirmApproval: true,
        targetDatabase: ISO_DB,
        approvedRoots: [manifestDir],
        artifactDir: artDir3,
        handoffDir,
        operationId: crashOpId,
        requireOutbox: true,
        afterCommitBeforePublishHook: async () => {
          throw new Error('SIMULATED_PROCESS_EXIT_AFTER_COMMIT');
        }
      }),
      /SIMULATED_PROCESS_EXIT_AFTER_COMMIT/
    );
    const [[crashDbPlace]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM tourist_places WHERE district_id = ?', [synDistrictId]);
    const [[crashOutbox]] = await isoConn.query('SELECT delivery_status FROM cache_invalidation_outbox WHERE operation_id = ?', [crashOpId]);
    assert.equal(Number(crashDbPlace.cnt), 1);
    assert.equal(crashOutbox.delivery_status, 'pending');

    const crashRecoverFlush = await flushPendingOutbox(isoConn, {
      targetDatabase: ISO_DB,
      handoffDir,
      ignoreRetrySchedule: true
    });
    assert.equal(crashRecoverFlush.publishedCount, 1);

    // 10. Crash AFTER filesystem publish BEFORE DB acknowledgment ('published' update) -> idempotent restart flush & dedup
    await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status = 'pending' WHERE operation_id = ?", [crashOpId]);
    const postAckFlush = await flushPendingOutbox(isoConn, {
      targetDatabase: ISO_DB,
      handoffDir,
      ignoreRetrySchedule: true
    });
    assert.equal(postAckFlush.publishedCount, 1);
    const cacheAck = new BoundedReadCache({ enabled: true });
    cacheAck.set(CACHE_KEYS.districtPlaces('west-bengal', 'phase5-rem-dist'), { v: 1 }, {
      tags: ['district_places:west-bengal:phase5-rem-dist']
    });
    const consAck = new CtdmsInvalidationConsumer({
      handoffDir,
      cache: cacheAck,
      targetDatabase: ISO_DB
    });
    const fileStatsAck = consAck.consumePending();
    assert.ok(fileStatsAck.processedCount >= 1);
    consAck.lastOutboxId = Number(r2StartOutboxId || 0);
    const dbStatsAck = await consAck.consumePendingOutbox(isoConn);
    assert.equal(dbStatsAck.processedCount, 0);
    assert.ok(dbStatsAck.duplicateSkippedCount >= 1);
  });

  test('Stage R3 (GAP-S6-01): Separate-process API cache is invalidated by committed scoped rollback while failed rollback preserves cache', async () => {
    await resetSyntheticDistrictAndOutbox();
    const manifestDir = path.join(tmpDir, 'r3-manifests');
    const artDir = path.join(tmpDir, 'r3-artifacts');
    const handoffDir = path.join(artDir, 'invalidation-handoff');
    fs.mkdirSync(manifestDir, { recursive: true });
    fs.mkdirSync(handoffDir, { recursive: true });

    const manifestPath = writeSyntheticFixture(manifestDir, synDistrictId, ['RollbackProbe']);
    const plan = await generateDryRunPlan(isoConn, { manifestPath, targetDatabase: ISO_DB, approvedRoots: [manifestDir] });
    const applyRes = await applyApprovedPlan(isoConn, {
      manifestPath,
      plan,
      approvalHash: plan.planHash,
      confirmApproval: true,
      targetDatabase: ISO_DB,
      approvedRoots: [manifestDir],
      artifactDir: artDir,
      handoffDir,
      requireOutbox: true
    });
    assert.equal(applyRes.added, 1);

    const apiPort = 15061;
    const apiBase = `http://127.0.0.1:${apiPort}`;
    const apiProc = spawnNodeService(SERVER_ENTRY, {
      PORT: String(apiPort),
      NODE_ENV: 'production',
      APP_ROLE: 'public_api',
      DB_USER: ISO_USER,
      DB_PASSWORD: ISO_PASS,
      DB_NAME: ISO_DB,
      FRONTEND_URL: apiBase,
      ENABLE_READ_CACHE: 'true',
      CSP_MODE: 'report-only',
      DISABLE_CIMS_SCHEDULER: 'true',
      DISABLE_CIMS_BACKGROUND_RECOVERY: 'true',
      CTDMS_INVALIDATION_DIR: path.join(tmpDir, 'r3-api-ckpt'),
      CTDMS_POLL_INTERVAL_MS: '350'
    });

    try {
      await waitForReady(apiBase, apiProc.logs);

      // Warm target synthetic district + unrelated Darjeeling + Featured + Place detail
      await fetch(`${apiBase}/api/states/west-bengal/districts/phase5-rem-dist/places`);
      const warmSyn = await fetch(`${apiBase}/api/states/west-bengal/districts/phase5-rem-dist/places`);
      assert.equal(warmSyn.headers.get('x-cache'), 'HIT');
      const warmSynBody = await warmSyn.json();
      assert.equal(warmSynBody.data.places.length, 1);
      const etagBeforeRollback = warmSyn.headers.get('etag');

      await fetch(`${apiBase}/api/states/west-bengal/districts/phase5-rem-dist/places/phase5-rem-spot-1`);
      const warmSpot = await fetch(`${apiBase}/api/states/west-bengal/districts/phase5-rem-dist/places/phase5-rem-spot-1`);
      assert.equal(warmSpot.headers.get('x-cache'), 'HIT');

      await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
      const warmDarj = await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
      assert.equal(warmDarj.headers.get('x-cache'), 'HIT');

      // Failed rollback BEFORE commit must NOT invalidate cache
      const rollbackArtifact = JSON.parse(fs.readFileSync(applyRes.rollbackFilePath, 'utf8'));
      await assert.rejects(
        () => executeScopedRollback(isoConn, rollbackArtifact, {
          handoffDir,
          requireOutbox: true,
          beforeCommitHook: async () => { throw new Error('INJECTED_ROLLBACK_ABORT'); }
        }),
        /INJECTED_ROLLBACK_ABORT/
      );
      await new Promise((r) => setTimeout(r, 800));
      const stillCached = await fetch(`${apiBase}/api/states/west-bengal/districts/phase5-rem-dist/places`);
      assert.equal(stillCached.headers.get('x-cache'), 'HIT');

      // Committed rollback with blocked filesystem handoffDir still invalidates separate API via durable MySQL outbox!
      const badDir = path.join(tmpDir, 'r3-blocked-handoff');
      fs.writeFileSync(badDir, 'BLOCKED');
      const rbRes = await executeScopedRollback(isoConn, rollbackArtifact, {
        handoffDir: badDir,
        requireOutbox: true
      });
      assert.equal(rbRes.rolledBack, true);
      assert.equal(rbRes.deletedPlaces, 1);
      assert.equal(rbRes.dbCommitted, true);
      assert.equal(rbRes.invalidationDeliveryStatus, 'pending');

      // Separate API process must pick up outbox invalidation within poll interval (< 3s)
      let invalidated = false;
      let freshResp = null;
      const deadline = Date.now() + 4500;
      while (Date.now() < deadline) {
        const probe = await fetch(`${apiBase}/api/states/west-bengal/districts/phase5-rem-dist/places`, {
          headers: { 'If-None-Match': etagBeforeRollback }
        });
        if (probe.status === 200 && probe.headers.get('x-cache') === 'MISS') {
          freshResp = await probe.json();
          if (freshResp.data.places.length === 0) {
            invalidated = true;
            assert.notEqual(probe.headers.get('etag'), etagBeforeRollback);
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.equal(invalidated, true, 'Separate Express API must invalidate stale deleted place from rollback outbox');

      const deletedDetail = await fetch(`${apiBase}/api/states/west-bengal/districts/phase5-rem-dist/places/phase5-rem-spot-1`);
      assert.equal(deletedDetail.status, 404);

      const unrelatedDarj = await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
      assert.equal(unrelatedDarj.headers.get('x-cache'), 'HIT', 'Unrelated district cache must remain warm HIT');
    } finally {
      await stopNodeService(apiProc.child);
    }
  });

  test('Stage R4 (BLK-03): Live isolated least-privilege role enforcement across separated Public API + CIMS Worker + CTDMS accounts', async () => {
    if (!adminConn) {
      throw new Error('Admin bootstrap connection unavailable for isolated Stage R4 privilege verification');
    }
    await resetSyntheticDistrictAndOutbox();

    const pApi = 'p5_r4_api';
    const pCims = 'p5_r4_cims';
    const pImp = 'p5_r4_imp';
    const pRb = 'p5_r4_rb';
    const pw = 'p5_R4_Role_Pass_2026!';

    for (const u of [pApi, pCims, pImp, pRb]) {
      await adminConn.query(`DROP USER IF EXISTS '${u}'@'127.0.0.1'`);
      await adminConn.query(`CREATE USER '${u}'@'127.0.0.1' IDENTIFIED BY ?`, [pw]);
      await adminConn.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM '${u}'@'127.0.0.1'`);
    }

    // Grant exact template privileges scoped strictly to ISO_DB
    for (const t of ['states', 'districts', 'tourist_places', 'accommodations', 'tourist_place_accommodations', 'tourist_place_sources', 'destination_collections', 'collection_items', 'images', 'entity_images', 'cache_invalidation_outbox']) {
      await adminConn.query(`GRANT SELECT ON ${ISO_DB}.${t} TO '${pApi}'@'127.0.0.1'`);
    }
    await adminConn.query(`GRANT SELECT, INSERT ON ${ISO_DB}.image_jobs TO '${pApi}'@'127.0.0.1'`);

    for (const t of ['states', 'districts', 'tourist_places']) {
      await adminConn.query(`GRANT SELECT ON ${ISO_DB}.${t} TO '${pCims}'@'127.0.0.1'`);
    }
    for (const t of ['images', 'entity_images', 'image_jobs', 'image_provider_usage']) {
      await adminConn.query(`GRANT SELECT, INSERT, UPDATE ON ${ISO_DB}.${t} TO '${pCims}'@'127.0.0.1'`);
    }
    for (const t of ['image_quality_assessments', 'image_replacement_history', 'image_verification_logs']) {
      await adminConn.query(`GRANT SELECT, INSERT ON ${ISO_DB}.${t} TO '${pCims}'@'127.0.0.1'`);
    }
    await adminConn.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${ISO_DB}.cache_invalidation_outbox TO '${pCims}'@'127.0.0.1'`);

    await adminConn.query(`GRANT SELECT ON ${ISO_DB}.states TO '${pImp}'@'127.0.0.1'`);
    await adminConn.query(`GRANT SELECT ON ${ISO_DB}.image_jobs TO '${pImp}'@'127.0.0.1'`);
    await adminConn.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${ISO_DB}.tourist_place_accommodations TO '${pImp}'@'127.0.0.1'`);
    await adminConn.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${ISO_DB}.tourist_place_sources TO '${pImp}'@'127.0.0.1'`);
    for (const t of ['districts', 'tourist_places', 'accommodations', 'images', 'entity_images', 'cache_invalidation_outbox']) {
      await adminConn.query(`GRANT SELECT, INSERT, UPDATE ON ${ISO_DB}.${t} TO '${pImp}'@'127.0.0.1'`);
    }
    await adminConn.query(`GRANT SELECT, INSERT ON ${ISO_DB}.image_replacement_history TO '${pImp}'@'127.0.0.1'`);

    await adminConn.query(`GRANT SELECT ON ${ISO_DB}.states TO '${pRb}'@'127.0.0.1'`);
    await adminConn.query(`GRANT SELECT ON ${ISO_DB}.districts TO '${pRb}'@'127.0.0.1'`);
    for (const t of ['tourist_place_accommodations', 'tourist_place_sources', 'entity_images', 'tourist_places', 'accommodations']) {
      await adminConn.query(`GRANT SELECT, UPDATE, DELETE ON ${ISO_DB}.${t} TO '${pRb}'@'127.0.0.1'`);
    }
    await adminConn.query(`GRANT SELECT, UPDATE ON ${ISO_DB}.images TO '${pRb}'@'127.0.0.1'`);
    await adminConn.query(`GRANT SELECT, INSERT, UPDATE ON ${ISO_DB}.cache_invalidation_outbox TO '${pRb}'@'127.0.0.1'`);
    await adminConn.query('FLUSH PRIVILEGES');

    // Insert temporary Darjeeling probe + broken primary + healthy backup for CIMS promotion test
    const [pIns] = await isoConn.query(
      `INSERT INTO tourist_places (state_id, district_id, name, slug, category, location, description, publication_status, map_verification_status, directions_enabled, display_order)
       VALUES (?, 6, 'Stage R4 CIMS Probe', 'stage-r4-cims-probe', 'Hilltop', 'Darjeeling', 'Synthetic R4 probe', 'publishable', 'map_search_only', 0, 998)`,
      [wbStateId]
    );
    const probePlaceId = pIns.insertId;
    const [img1] = await isoConn.query(
      `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, geographic_confidence)
       VALUES ('wikimedia', 'r4-old-broken', 'https://upload.wikimedia.org/r4/old-broken.jpg', 'https://upload.wikimedia.org/r4/old-broken.jpg', 'https://upload.wikimedia.org/r4/old-broken.jpg', 'verified', 'auto_approved', 'verified_monument')`
    );
    const [img2] = await isoConn.query(
      `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, geographic_confidence)
       VALUES ('wikimedia', 'r4-new-backup', 'https://upload.wikimedia.org/r4/new-backup.jpg', 'https://upload.wikimedia.org/r4/new-backup.jpg', 'https://upload.wikimedia.org/r4/new-backup.jpg', 'verified', 'auto_approved', 'verified_monument')`
    );
    const oldImgId = img1.insertId;
    const bkpImgId = img2.insertId;
    await isoConn.query(
      `INSERT INTO entity_images (entity_type, place_id, image_id, image_role, is_active) VALUES
       ('tourist_place', ?, ?, 'primary', 1),
       ('tourist_place', ?, ?, 'backup', 1)`,
      [probePlaceId, oldImgId, probePlaceId, bkpImgId]
    );

    const apiPort = 15063;
    const cimsPort = 15064;
    const apiBase = `http://127.0.0.1:${apiPort}`;
    const cimsBase = `http://127.0.0.1:${cimsPort}`;

    // Verify cimsWorker fails closed immediately when CIMS credentials missing
    const badWorker = spawnNodeService(CIMS_WORKER_ENTRY, { CIMS_PORT: '5065', DB_USER: pApi, DB_PASSWORD: pw, DB_NAME: ISO_DB });
    const badExit = await new Promise((r) => badWorker.child.once('exit', r));
    assert.notEqual(badExit, 0);
    assert.match(badWorker.logs.join(''), /CIMS_CONFIG_ERROR/);

    const pubProc = spawnNodeService(SERVER_ENTRY, {
      PORT: String(apiPort),
      NODE_ENV: 'production',
      APP_ROLE: 'public_api',
      DB_USER: pApi,
      DB_PASSWORD: pw,
      DB_NAME: ISO_DB,
      FRONTEND_URL: apiBase,
      ENABLE_READ_CACHE: 'true',
      CSP_MODE: 'report-only',
      CTDMS_INVALIDATION_DIR: path.join(tmpDir, 'r4-api-ckpt'),
      CTDMS_POLL_INTERVAL_MS: '350'
    });

    const cimsProc = spawnNodeService(CIMS_WORKER_ENTRY, {
      CIMS_PORT: String(cimsPort),
      NODE_ENV: 'production',
      APP_ROLE: 'cims_worker',
      DB_USER: pApi,
      DB_PASSWORD: pw,
      DB_NAME: ISO_DB,
      CIMS_DB_USER: pCims,
      CIMS_DB_PASSWORD: pw,
      CIMS_DB_NAME: ISO_DB,
      CIMS_ADMIN_KEY: P5_WORKER_ADMIN_KEY,
      FRONTEND_URL: cimsBase,
      CSP_MODE: 'enforce',
      DISABLE_CIMS_SCHEDULER: 'true',
      CTDMS_INVALIDATION_DIR: path.join(tmpDir, 'r4-cims-handoff')
    });

    const cimsPool = mysql.createPool({ host: '127.0.0.1', port: Number(rawEnvCfg.DB_PORT || 3306), user: pCims, password: pw, database: ISO_DB, connectionLimit: 2 });
    const apiDirectConn = await mysql.createConnection({ host: '127.0.0.1', port: Number(rawEnvCfg.DB_PORT || 3306), user: pApi, password: pw, database: ISO_DB });
    const impConn = await mysql.createConnection({ host: '127.0.0.1', port: Number(rawEnvCfg.DB_PORT || 3306), user: pImp, password: pw, database: ISO_DB });
    const rbConn = await mysql.createConnection({ host: '127.0.0.1', port: Number(rawEnvCfg.DB_PORT || 3306), user: pRb, password: pw, database: ISO_DB });

    try {
      await Promise.all([waitForReady(apiBase, pubProc.logs), waitForReady(cimsBase, cimsProc.logs)]);

      // Public API works & blocks admin endpoints & live explore_india
      const stRes = await fetch(`${apiBase}/api/states`);
      assert.equal(stRes.status, 200);
      const repRes = await fetch(`${apiBase}/api/images/report-failure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageId: oldImgId, reason: 'r4 queue check' })
      });
      assert.equal(repRes.status, 200);
      assert.equal((await repRes.json()).queued, true);

      const blockedAdmin = await fetch(`${apiBase}/api/admin/auth/status`);
      assert.equal(blockedAdmin.status, 503);
      assert.equal((await blockedAdmin.json()).code, 'CIMS_SEPARATED_PROCESS_REQUIRED');

      await assert.rejects(() => apiDirectConn.query('UPDATE tourist_places SET name = "x" WHERE id = ?', [probePlaceId]), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
      await assert.rejects(() => apiDirectConn.query('SELECT COUNT(*) FROM explore_india.states'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });

      // CIMS Worker: login, CSRF guard, admin images overview, denied catalog write & live DB
      const unauthWorker = await fetch(`${cimsBase}/api/admin/images`);
      assert.ok(unauthWorker.status === 401 || unauthWorker.status === 403);

      const loginRes = await fetch(`${cimsBase}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminKey: P5_WORKER_ADMIN_KEY })
      });
      assert.equal(loginRes.status, 200);
      const setCookie = loginRes.headers.get('set-cookie');
      const cookiePair = setCookie.split(';')[0];
      const loginJson = await loginRes.json();
      assert.ok(loginJson.csrfToken);

      const csrfBlocked = await fetch(`${cimsBase}/api/admin/images/${oldImgId}/verify`, {
        method: 'POST',
        headers: { Cookie: cookiePair }
      });
      assert.equal(csrfBlocked.status, 403);

      const listRes = await fetch(`${cimsBase}/api/admin/images?limit=5`, {
        headers: { Cookie: cookiePair }
      });
      assert.equal(listRes.status, 200);

      await assert.rejects(() => cimsPool.query('UPDATE tourist_places SET name = "x" WHERE id = ?', [probePlaceId]), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
      await assert.rejects(() => cimsPool.query('SELECT COUNT(*) FROM explore_india.states'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });

      // Warm Public API cache BEFORE CIMS mutation
      await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
      const warmDarj = await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
      assert.equal(warmDarj.headers.get('x-cache'), 'HIT');

      // Authorized CIMS verification & backup promotion via restricted pCims pool
      const verRes = await imageVerifier.verifyImage(oldImgId, 'manual', {
        pool: cimsPool,
        providerManager: { trackUsage: async () => {}, getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 4 }) }) }
      });
      assert.equal(verRes.success, true);

      const recRes = await imageRecovery.recoverEntityImage('tourist_place', probePlaceId, oldImgId, 'R4 primary 404', {
        pool: cimsPool,
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({
            verifyUrl: async (u) => ({ isAccessible: u.includes('new-backup'), status: u.includes('new-backup') ? 200 : 404, responseTimeMs: 4 }),
            search: async () => []
          })
        }
      });
      assert.equal(recRes.recovered, true);
      assert.equal(recRes.promotedBackup, true);

      // Public API picks up cims_mutation outbox invalidation within poll interval!
      let publicSawUpdated = false;
      const deadline = Date.now() + 4500;
      while (Date.now() < deadline) {
        const checkDarj = await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
        if (checkDarj.headers.get('x-cache') === 'MISS') {
          const body = await checkDarj.json();
          const probe = body.data.places.find((p) => p.slug === 'stage-r4-cims-probe');
          if (probe?.image === 'https://upload.wikimedia.org/r4/new-backup.jpg') {
            publicSawUpdated = true;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.equal(publicSawUpdated, true, 'Public API process must observe CIMS worker outbox invalidation');

      // CTDMS importer vs rollback role separation + live denial
      await assert.rejects(() => impConn.query('DELETE FROM tourist_places WHERE id = ?', [probePlaceId]), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
      await assert.rejects(() => impConn.query('SELECT COUNT(*) FROM explore_india.states'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
      await assert.rejects(() => rbConn.query('SELECT COUNT(*) FROM explore_india.states'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });

      const manifestDir4 = path.join(tmpDir, 'r4-imp-manifests');
      const artDir4 = path.join(tmpDir, 'r4-imp-art');
      fs.mkdirSync(manifestDir4, { recursive: true });
      const mp4 = writeSyntheticFixture(manifestDir4, synDistrictId, ['RoleSplit']);
      const planImp = await generateDryRunPlan(impConn, { manifestPath: mp4, targetDatabase: ISO_DB, approvedRoots: [manifestDir4] });
      const resImp = await applyApprovedPlan(impConn, {
        manifestPath: mp4,
        plan: planImp,
        approvalHash: planImp.planHash,
        confirmApproval: true,
        targetDatabase: ISO_DB,
        approvedRoots: [manifestDir4],
        artifactDir: artDir4,
        requireOutbox: true
      });
      assert.equal(resImp.added, 1);

      const rbArt4 = JSON.parse(fs.readFileSync(resImp.rollbackFilePath, 'utf8'));
      const resRb4 = await executeScopedRollback(rbConn, rbArt4, { requireOutbox: true, handoffDir: path.join(artDir4, 'invalidation-handoff') });
      assert.equal(resRb4.deletedPlaces, 1);
    } finally {
      await stopNodeService(pubProc.child);
      await stopNodeService(cimsProc.child);
      await cimsPool.end().catch(() => {});
      await apiDirectConn.end().catch(() => {});
      await impConn.end().catch(() => {});
      await rbConn.end().catch(() => {});
      await isoConn.query('DELETE FROM image_jobs WHERE image_id IN (?, ?)', [oldImgId, bkpImgId]);
      await isoConn.query('DELETE FROM image_verification_logs WHERE image_id IN (?, ?)', [oldImgId, bkpImgId]);
      await isoConn.query('DELETE FROM image_replacement_history WHERE entity_type = "tourist_place" AND entity_id = ?', [probePlaceId]);
      await isoConn.query('DELETE FROM entity_images WHERE entity_type = "tourist_place" AND place_id = ?', [probePlaceId]);
      await isoConn.query('DELETE FROM tourist_places WHERE id = ?', [probePlaceId]);
      await isoConn.query('DELETE FROM images WHERE id IN (?, ?)', [oldImgId, bkpImgId]);
      await isoConn.query(
        "DELETE FROM cache_invalidation_outbox WHERE payload_json LIKE '%stage-r4-cims-probe%' OR district_slug = 'phase5-rem-dist' OR operation_id LIKE 'ctdms-apply:%' OR operation_id LIKE 'ctdms-rb:%'"
      );
    }
  });
});
