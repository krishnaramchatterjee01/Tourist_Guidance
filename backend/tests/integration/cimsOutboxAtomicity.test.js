import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { configureIsolatedPhase5Env, createEphemeralTestAdminKey } from '../helpers/isolatedTestEnv.js';

const S1_DEFAULT_ADMIN_KEY = createEphemeralTestAdminKey('p5-s1-admin');
const S1_WORKER_ADMIN_KEY = createEphemeralTestAdminKey('s1-cims-worker');
const {
  ISO_DB,
  ISO_USER,
  ISO_PASS,
  DB_HOST,
  DB_PORT,
  rawEnvCfg
} = configureIsolatedPhase5Env({
  enableReadCache: 'true',
  cspMode: 'enforce',
  nodeEnv: 'test',
  cimsAdminKey: S1_DEFAULT_ADMIN_KEY
});

const [
  { getPool, closePool },
  { BoundedReadCache, CACHE_KEYS },
  { CtdmsInvalidationConsumer },
  {
    hasOutboxTable,
    enqueueOutboxEvent,
    flushPendingOutbox,
    reconcileOperationOutcome
  },
  { buildEntityInvalidationTags, finalizeCimsPostCommit },
  { default: imageVerifier },
  { default: imageRecovery },
  { default: imageCollector },
  { recoverPendingOutboxOnWorkerStart }
] = await Promise.all([
  import('../../src/config/db.js'),
  import('../../src/cache/readCache.js'),
  import('../../src/cache/invalidationConsumer.js'),
  import('../../src/cache/invalidationOutbox.js'),
  import('../../src/cache/cimsInvalidation.js'),
  import('../../src/services/images/imageVerifier.js'),
  import('../../src/services/images/imageRecovery.js'),
  import('../../src/services/images/imageCollector.js'),
  import('../../src/cimsWorker.js')
]);

const SERVER_ENTRY = fs.existsSync(path.resolve('backend/src/server.js'))
  ? path.resolve('backend/src/server.js')
  : path.resolve('src/server.js');
const CIMS_WORKER_ENTRY = fs.existsSync(path.resolve('backend/src/cimsWorker.js'))
  ? path.resolve('backend/src/cimsWorker.js')
  : path.resolve('src/cimsWorker.js');
const VERIFIER_PATH_URL = new URL('../../src/services/images/imageVerifier.js', import.meta.url).href;

async function waitForReady(url, logs = [], timeoutMs = 12000) {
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
  const child = spawn(process.execPath, [entryPath], {
    env: { ...process.env, ...envOverrides },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => logs.push(d.toString()));
  child.stderr.on('data', (d) => logs.push(d.toString()));
  return { child, logs };
}

async function stopNodeService(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch { resolve(); }
  });
}

async function getAdminConnectionForTest() {
  const attempts = [];
  if (rawEnvCfg.DB_USER && rawEnvCfg.DB_PASSWORD) {
    attempts.push({ host: DB_HOST, port: DB_PORT, user: rawEnvCfg.DB_USER, password: rawEnvCfg.DB_PASSWORD });
  }
  attempts.push({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS });

  for (const cfg of attempts) {
    try {
      const c = await mysql.createConnection(cfg);
      const [u] = await c.query('SHOW GRANTS FOR CURRENT_USER');
      if (u.some((r) => Object.values(r)[0].includes('CREATE USER') || Object.values(r)[0].includes('ALL PRIVILEGES'))) {
        return c;
      }
      await c.end();
    } catch {
      // try next credential candidate
    }
  }
  throw new Error('Unable to acquire isolated test-admin MySQL connection to provision restricted Stage 1 users.');
}

async function provisionStage1Users(adminConn) {
  const defs = [
    { user: 'p5_s1_api', pass: 'S1_ApiRuntime_2026!', role: 'api' },
    { user: 'p5_s1_cims', pass: 'S1_CimsAdmin_2026!', role: 'cims' }
  ];

  for (const d of defs) {
    await adminConn.query(`CREATE USER IF NOT EXISTS '${d.user}'@'127.0.0.1' IDENTIFIED BY ?`, [d.pass]);
    await adminConn.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM '${d.user}'@'127.0.0.1'`);
    if (d.role === 'api') {
      for (const tbl of [
        'states', 'districts', 'tourist_places', 'accommodations',
        'tourist_place_accommodations', 'tourist_place_sources',
        'destination_collections', 'collection_items', 'images', 'entity_images',
        'cache_invalidation_outbox'
      ]) {
        await adminConn.query(`GRANT SELECT ON \`${ISO_DB}\`.\`${tbl}\` TO '${d.user}'@'127.0.0.1'`);
      }
      await adminConn.query(`GRANT SELECT, INSERT ON \`${ISO_DB}\`.image_jobs TO '${d.user}'@'127.0.0.1'`);
    } else if (d.role === 'cims') {
      for (const tbl of ['states', 'districts', 'tourist_places']) {
        await adminConn.query(`GRANT SELECT ON \`${ISO_DB}\`.\`${tbl}\` TO '${d.user}'@'127.0.0.1'`);
      }
      for (const tbl of ['images', 'entity_images', 'image_jobs', 'image_provider_usage']) {
        await adminConn.query(`GRANT SELECT, INSERT, UPDATE ON \`${ISO_DB}\`.\`${tbl}\` TO '${d.user}'@'127.0.0.1'`);
      }
      for (const tbl of ['image_quality_assessments', 'image_replacement_history', 'image_verification_logs']) {
        await adminConn.query(`GRANT SELECT, INSERT ON \`${ISO_DB}\`.\`${tbl}\` TO '${d.user}'@'127.0.0.1'`);
      }
      await adminConn.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON \`${ISO_DB}\`.cache_invalidation_outbox TO '${d.user}'@'127.0.0.1'`);
    }
  }
  await adminConn.query('FLUSH PRIVILEGES');
  return Object.fromEntries(defs.map((d) => [d.role, d]));
}

async function dropStage1Users(adminConn) {
  for (const u of ['p5_s1_api', 'p5_s1_cims']) {
    await adminConn.query(`DROP USER IF EXISTS '${u}'@'127.0.0.1'`).catch(() => {});
  }
  await adminConn.query('FLUSH PRIVILEGES').catch(() => {});
}

describe('CTDMS Phase 5 Stage 1 — CIMS Transactional Outbox Atomicity (Isolated DB)', () => {
  let isoConn;
  let adminConn;
  let tmpDir;
  let restrictedCreds;
  let puruliaDistrictId;
  let darjeelingDistrictId;
  let wbStateId;
  let darjeelingSpotSlug;
  const createdPlaceIds = [];
  const createdImageIds = [];
  const createdDistrictIds = [];
  const createdStateIds = [];
  const createdOutboxOpPrefixes = ['s1-'];

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p5-stage1-cims-'));
    isoConn = await mysql.createConnection({
      host: DB_HOST,
      port: DB_PORT,
      user: ISO_USER,
      password: ISO_PASS,
      database: ISO_DB
    });

    const [[dbCheck]] = await isoConn.query('SELECT DATABASE() AS db');
    assert.equal(dbCheck.db, ISO_DB, 'Stage 1 tests must run strictly on explore_india_phase5_test');
    assert.equal(await hasOutboxTable(isoConn), true, 'Migration 010 cache_invalidation_outbox must exist on isolated test DB');

    const [[wbRow]] = await isoConn.query("SELECT id FROM states WHERE slug = 'west-bengal' LIMIT 1");
    const [[puruliaRow]] = await isoConn.query("SELECT id FROM districts WHERE slug = 'purulia' LIMIT 1");
    const [[darjRow]] = await isoConn.query("SELECT id FROM districts WHERE slug = 'darjeeling' LIMIT 1");
    wbStateId = wbRow.id;
    puruliaDistrictId = puruliaRow.id;
    darjeelingDistrictId = darjRow.id;

    const [[darjSpot]] = await isoConn.query(
      "SELECT slug FROM tourist_places WHERE district_id = ? AND publication_status IN ('publishable', 'publishable_with_advisory') ORDER BY id ASC LIMIT 1",
      [darjeelingDistrictId]
    );
    darjeelingSpotSlug = darjSpot.slug;

    adminConn = await getAdminConnectionForTest();
    restrictedCreds = await provisionStage1Users(adminConn);
  });

  after(async () => {
    try {
      for (const opPrefix of createdOutboxOpPrefixes) {
        await isoConn.query('DELETE FROM cache_invalidation_outbox WHERE operation_id LIKE ?', [`${opPrefix}%`]).catch(() => {});
      }
      for (const imgId of createdImageIds) {
        await isoConn.query('DELETE FROM cache_invalidation_outbox WHERE operation_id LIKE ? OR operation_id LIKE ?', [
          `cims-verify:${imgId}:%`,
          `cims-recover:${imgId}:%`
        ]).catch(() => {});
      }
      if (createdPlaceIds.length > 0) {
        const ph = createdPlaceIds.map(() => '?').join(',');
        await isoConn.query(`DELETE FROM image_replacement_history WHERE entity_type = 'tourist_place' AND entity_id IN (${ph})`, createdPlaceIds).catch(() => {});
        await isoConn.query(`DELETE FROM entity_images WHERE entity_type = 'tourist_place' AND place_id IN (${ph})`, createdPlaceIds).catch(() => {});
        await isoConn.query(`DELETE FROM tourist_places WHERE id IN (${ph})`, createdPlaceIds).catch(() => {});
      }
      if (createdDistrictIds.length > 0) {
        const dh = createdDistrictIds.map(() => '?').join(',');
        await isoConn.query(`DELETE FROM entity_images WHERE entity_type = 'district' AND district_id IN (${dh})`, createdDistrictIds).catch(() => {});
        await isoConn.query(`DELETE FROM districts WHERE id IN (${dh})`, createdDistrictIds).catch(() => {});
      }
      if (createdStateIds.length > 0) {
        const sh = createdStateIds.map(() => '?').join(',');
        await isoConn.query(`DELETE FROM entity_images WHERE entity_type = 'state' AND state_id IN (${sh})`, createdStateIds).catch(() => {});
        await isoConn.query(`DELETE FROM states WHERE id IN (${sh})`, createdStateIds).catch(() => {});
      }
      if (createdImageIds.length > 0) {
        const ih = createdImageIds.map(() => '?').join(',');
        await isoConn.query(`DELETE FROM image_jobs WHERE image_id IN (${ih})`, createdImageIds).catch(() => {});
        await isoConn.query(`DELETE FROM image_verification_logs WHERE image_id IN (${ih})`, createdImageIds).catch(() => {});
        await isoConn.query(`DELETE FROM image_replacement_history WHERE old_image_id IN (${ih}) OR new_image_id IN (${ih})`, [...createdImageIds, ...createdImageIds]).catch(() => {});
        await isoConn.query(`DELETE FROM entity_images WHERE image_id IN (${ih})`, createdImageIds).catch(() => {});
        await isoConn.query(`DELETE FROM images WHERE id IN (${ih})`, createdImageIds).catch(() => {});
      }
      if (adminConn) {
        await dropStage1Users(adminConn);
        await adminConn.end().catch(() => {});
      }
      await isoConn?.end().catch(() => {});
      await closePool().catch(() => {});
      if (tmpDir && fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup failures
    }
  });

  async function seedPlaceWithPrimaryAndBackup(slugSuffix, districtId = puruliaDistrictId) {
    const [pRes] = await isoConn.query(
      `INSERT INTO tourist_places (
         state_id, district_id, name, slug, category, location,
         description, publication_status, map_verification_status, directions_enabled, display_order
       ) VALUES (
         ?, ?, ?, ?, 'Scenic Peak', 'Purulia',
         'Stage 1 probe narrative', 'publishable', 'map_search_only', 0, 999
       )`,
      [wbStateId, districtId, `Stage1 Probe ${slugSuffix}`, `s1-probe-${slugSuffix}`]
    );
    const placeId = pRes.insertId;
    createdPlaceIds.push(placeId);

    const [pImg] = await isoConn.query(
      `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, consecutive_failures, geographic_confidence)
       VALUES ('wikimedia', ?, ?, ?, ?, 'verified', 'auto_approved', 0, 'verified_monument')`,
      [`s1-pri-${slugSuffix}`, `https://upload.wikimedia.org/s1/${slugSuffix}-pri.jpg`, `https://upload.wikimedia.org/s1/${slugSuffix}-pri.jpg`, `https://upload.wikimedia.org/s1/${slugSuffix}-pri.jpg`]
    );
    const [bImg] = await isoConn.query(
      `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, consecutive_failures, geographic_confidence)
       VALUES ('wikimedia', ?, ?, ?, ?, 'verified', 'auto_approved', 0, 'verified_monument')`,
      [`s1-bkp-${slugSuffix}`, `https://upload.wikimedia.org/s1/${slugSuffix}-bkp.jpg`, `https://upload.wikimedia.org/s1/${slugSuffix}-bkp.jpg`, `https://upload.wikimedia.org/s1/${slugSuffix}-bkp.jpg`]
    );
    createdImageIds.push(pImg.insertId, bImg.insertId);

    await isoConn.query(
      `INSERT INTO entity_images (entity_type, place_id, image_id, image_role, is_active) VALUES
       ('tourist_place', ?, ?, 'primary', TRUE),
       ('tourist_place', ?, ?, 'backup', TRUE)`,
      [placeId, pImg.insertId, placeId, bImg.insertId]
    );

    return { placeId, placeSlug: `s1-probe-${slugSuffix}`, primaryImgId: pImg.insertId, backupImgId: bImg.insertId };
  }

  test('Scenarios 1-3: CIMS verification, backup recovery, replacement & collector commit atomically and roll back on mutation or outbox failure', async () => {
    const pool = getPool();
    const s1HandoffDir = path.join(tmpDir, 's1-handoff');

    // Scenario 1A: verifyImage commits log + image status + cims_mutation outbox row together
    const f1 = await seedPlaceWithPrimaryAndBackup('atomic-1');
    const opVerifyOk = 's1-verify-ok-1';
    const resVerifyOk = await imageVerifier.verifyImage(f1.primaryImgId, 'manual', {
      pool,
      operationId: opVerifyOk,
      handoffDir: s1HandoffDir,
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 9, error: 'HTTP 404' }) })
      }
    });
    assert.equal(resVerifyOk.success, true);
    assert.equal(resVerifyOk.outboxCommitted, true);
    assert.equal(resVerifyOk.invalidationDelivery.allDelivered, true);

    const [[vImg]] = await isoConn.query('SELECT status, consecutive_failures FROM images WHERE id = ?', [f1.primaryImgId]);
    assert.equal(vImg.status, 'temporarily_unavailable');
    assert.equal(Number(vImg.consecutive_failures), 1);
    const [[vOutbox]] = await isoConn.query('SELECT operation_type, delivery_status, district_slug FROM cache_invalidation_outbox WHERE operation_id = ?', [opVerifyOk]);
    assert.equal(vOutbox.operation_type, 'cims_mutation');
    assert.equal(vOutbox.delivery_status, 'published');
    assert.equal(vOutbox.district_slug, 'purulia');

    // Scenario 1B: recoverEntityImage Phase 2 backup promotion commits promotion + history + outbox row together
    const opPromoteOk = 's1-promote-ok-1';
    const resPromoteOk = await imageRecovery.recoverEntityImage('tourist_place', f1.placeId, f1.primaryImgId, 'S1 404 recovery', {
      pool,
      operationId: opPromoteOk,
      handoffDir: s1HandoffDir,
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({
          verifyUrl: async (u) => ({ isAccessible: u.includes('-bkp.jpg'), status: u.includes('-bkp.jpg') ? 200 : 404, responseTimeMs: 5 }),
          search: async () => []
        })
      }
    });
    assert.equal(resPromoteOk.recovered, true);
    assert.equal(resPromoteOk.promotedBackup, true);
    assert.equal(resPromoteOk.newImageId, f1.backupImgId);
    assert.equal(resPromoteOk.outboxCommitted, true);

    const [[pOutbox]] = await isoConn.query('SELECT operation_type, delivery_status, district_slug FROM cache_invalidation_outbox WHERE operation_id = ?', [opPromoteOk]);
    assert.equal(pOutbox.operation_type, 'cims_mutation');
    assert.equal(pOutbox.delivery_status, 'published');
    assert.equal(pOutbox.district_slug, 'purulia');

    // Scenario 1C: recoverEntityImage Phase 4B verified replacement commits new image + entity_images + outbox row together
    const f1c = await seedPlaceWithPrimaryAndBackup('atomic-4b');
    await isoConn.query(
      "UPDATE entity_images SET is_active = FALSE WHERE entity_type = 'tourist_place' AND place_id = ? AND image_role = 'backup'",
      [f1c.placeId]
    );
    const opReplaceOk = 's1-replace-ok-1';
    const resReplaceOk = await imageRecovery.recoverEntityImage('tourist_place', f1c.placeId, f1c.primaryImgId, 'S1 provider search replacement', {
      pool,
      operationId: opReplaceOk,
      handoffDir: s1HandoffDir,
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({
          verifyUrl: async (u) => ({ isAccessible: u.includes('fresh-scenic-purulia'), status: u.includes('fresh-scenic-purulia') ? 200 : 404, responseTimeMs: 5 }),
          search: async () => [{
            providerName: 'wikimedia',
            providerImageId: `File:Stage1_${f1c.placeId}.jpg`,
            originalUrl: `https://upload.wikimedia.org/s1/fresh-scenic-purulia-${f1c.placeId}.jpg`,
            displayUrl: `https://upload.wikimedia.org/s1/fresh-scenic-purulia-${f1c.placeId}.jpg`,
            thumbnailUrl: `https://upload.wikimedia.org/s1/fresh-scenic-purulia-${f1c.placeId}.jpg`,
            sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Stage1.jpg',
            title: `Stage1 Probe atomic-4b Purulia West Bengal`,
            description: 'Scenic landscape view in Purulia, West Bengal',
            altText: 'Purulia hills vista',
            photographerName: 'Stage 1 QA',
            licenseName: 'CC-BY-SA-4.0',
            width: 1280,
            height: 853,
            format: 'image/jpeg'
          }]
        })
      },
      assessor: {
        assess: () => ({ isEligible: true, score: 95, scores: { geo: 25 } })
      }
    });
    assert.equal(resReplaceOk.recovered, true);
    assert.equal(resReplaceOk.replacementFound, true);
    createdImageIds.push(resReplaceOk.newImageId);
    const [[rOutbox]] = await isoConn.query('SELECT operation_type, delivery_status FROM cache_invalidation_outbox WHERE operation_id = ?', [opReplaceOk]);
    assert.equal(rOutbox.operation_type, 'cims_mutation');
    assert.equal(rOutbox.delivery_status, 'published');

    // Scenario 1D: imageCollector enqueues state outbox inside its transaction cleanly on synthetic state/district
    const opCollectOk = 's1-collect-ok-1';
    const [synStateRes] = await isoConn.query(
      "INSERT INTO states (name, slug, region_type, description) VALUES ('Stage1 Synth State', 's1-synth-state', 'state', 'Synthetic Stage 1 collector test')"
    );
    const synStateId = synStateRes.insertId;
    createdStateIds.push(synStateId);
    const [synDistRes] = await isoConn.query(
      "INSERT INTO districts (state_id, name, slug, short_description, display_order) VALUES (?, 'Stage1 Synth Dist', 's1-synth-dist', 'Synthetic district', 999)",
      [synStateId]
    );
    createdDistrictIds.push(synDistRes.insertId);
    const synImgId = `s1-col-img-${synStateId}`;
    const synUrl = `https://upload.wikimedia.org/s1/collector-synth-${synStateId}.jpg`;
    const colRes = await imageCollector.collectGenericStatePilot(
      's1-synth-state',
      'Stage1 Synth State',
      {
        districts: {
          's1-synth-dist': {
            primary: {
              providerImageId: synImgId,
              originalUrl: synUrl,
              displayUrl: synUrl,
              thumbnailUrl: synUrl,
              title: 'Stage1 Synth Dist View',
              photographerName: 'Stage1 QA',
              licenseName: 'CC-BY-SA-4.0'
            }
          }
        }
      },
      { pool, operationId: opCollectOk, handoffDir: s1HandoffDir }
    );
    const [[colCreatedImg]] = await isoConn.query('SELECT id FROM images WHERE provider_image_id = ? LIMIT 1', [synImgId]);
    if (colCreatedImg?.id) createdImageIds.push(colCreatedImg.id);
    assert.equal(colRes.success, true);
    assert.equal(colRes.outboxCommitted, true);
    const [[cOutbox]] = await isoConn.query('SELECT state_slug, delivery_status FROM cache_invalidation_outbox WHERE operation_id = ?', [opCollectOk]);
    assert.equal(cOutbox.state_slug, 's1-synth-state');
    assert.equal(cOutbox.delivery_status, 'published');

    // Scenario 2: Mutation failure produces no committed outbox event
    const f2 = await seedPlaceWithPrimaryAndBackup('mut-fail');
    const opMutFail = 's1-mut-fail-1';
    await assert.rejects(
      () => imageVerifier.verifyImage(f2.primaryImgId, 'manual', {
        pool,
        operationId: opMutFail,
        handoffDir: s1HandoffDir,
        beforeMutationHook: async () => { throw new Error('SYNTHETIC_CIMS_MUTATION_FAILURE'); },
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 3 }) })
        }
      }),
      /SYNTHETIC_CIMS_MUTATION_FAILURE/
    );
    const [[mutFailOutbox]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM cache_invalidation_outbox WHERE operation_id = ?', [opMutFail]);
    assert.equal(mutFailOutbox.cnt, 0);

    // Scenario 3: Outbox insertion failure rolls back associated CIMS mutation across verifier, recovery, & collector
    const f3 = await seedPlaceWithPrimaryAndBackup('outbox-fail');
    const opOutboxFailVerify = 's1-outbox-fail-verify-1';
    await assert.rejects(
      () => imageVerifier.verifyImage(f3.primaryImgId, 'manual', {
        pool,
        operationId: opOutboxFailVerify,
        handoffDir: s1HandoffDir,
        beforeOutboxHook: async () => { throw new Error('SYNTHETIC_OUTBOX_INSERT_FAILURE'); },
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 3 }) })
        }
      }),
      /SYNTHETIC_OUTBOX_INSERT_FAILURE/
    );
    const [[imgAfterRb]] = await isoConn.query('SELECT status, consecutive_failures FROM images WHERE id = ?', [f3.primaryImgId]);
    assert.equal(imgAfterRb.status, 'verified', 'Image status must roll back when outbox insert fails');
    assert.equal(Number(imgAfterRb.consecutive_failures), 0);
    const [[logCntRb]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM image_verification_logs WHERE image_id = ?', [f3.primaryImgId]);
    assert.equal(logCntRb.cnt, 0, 'Verification log insert inside same tx must roll back');
    const [[outboxCntRb]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM cache_invalidation_outbox WHERE operation_id = ?', [opOutboxFailVerify]);
    assert.equal(outboxCntRb.cnt, 0);

    // Scenario 3B: recoverEntityImage backup promotion rolls back when outbox insert fails
    const opOutboxFailPromo = 's1-outbox-fail-promo-1';
    const failPromoRes = await imageRecovery.recoverEntityImage('tourist_place', f3.placeId, f3.primaryImgId, 'S1 outbox fail rollback', {
      pool,
      operationId: opOutboxFailPromo,
      handoffDir: s1HandoffDir,
      beforeOutboxHook: async () => { throw new Error('SYNTHETIC_PROMO_OUTBOX_FAIL'); },
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({
          verifyUrl: async (u) => ({ isAccessible: u.includes('-bkp.jpg'), status: u.includes('-bkp.jpg') ? 200 : 404, responseTimeMs: 4 }),
          search: async () => []
        })
      }
    });
    assert.equal(failPromoRes.recovered, false);
    const [[activeAfterPromoRb]] = await isoConn.query(
      "SELECT image_id FROM entity_images WHERE entity_type = 'tourist_place' AND place_id = ? AND image_role = 'primary' AND is_active = TRUE",
      [f3.placeId]
    );
    assert.equal(activeAfterPromoRb.image_id, f3.primaryImgId, 'Primary image must stay intact after outbox failure rollback');
    const [[histCntRb]] = await isoConn.query(
      "SELECT COUNT(*) AS cnt FROM image_replacement_history WHERE entity_type = 'tourist_place' AND entity_id = ?",
      [f3.placeId]
    );
    assert.equal(histCntRb.cnt, 0);

    // Scenario 3C: imageCollector rolls back on outbox insert failure without adding an outbox row
    const opCollectFail = 's1-collect-fail-1';
    const failColRes = await imageCollector.collectWestBengalPilot({
      pool,
      operationId: opCollectFail,
      handoffDir: s1HandoffDir,
      beforeOutboxHook: async () => { throw new Error('SYNTHETIC_COLLECT_OUTBOX_FAIL'); }
    });
    assert.equal(failColRes.success, false);
    const [[collectOutboxCntRb]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM cache_invalidation_outbox WHERE operation_id = ?', [opCollectFail]);
    assert.equal(collectOutboxCntRb.cnt, 0);
  });

  test('Scenarios 4-9: Crash pre/post commit, post-commit FS failure, worker restart recovery, duplicate delivery, and ambiguous commit reconciliation', async () => {
    const pool = getPool();

    // Scenario 4: Child process terminates BEFORE commit -> neither image update nor outbox row committed
    const f4 = await seedPlaceWithPrimaryAndBackup('crash-pre');
    const opPreCrash = 's1-pre-crash-1';
    const preExitCode = await new Promise((resolve) => {
      const code = `
        import * as mod from ${JSON.stringify(VERIFIER_PATH_URL)};
        const v = mod.default;
        await v.verifyImage(${f4.primaryImgId}, 'manual', {
          operationId: ${JSON.stringify(opPreCrash)},
          afterMutationHook: async () => { process.exit(99); },
          providerManager: {
            trackUsage: async () => {},
            getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 3 }) })
          }
        });
      `;
      const ch = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env }, stdio: 'ignore' });
      ch.once('exit', (c) => resolve(c));
    });
    assert.equal(preExitCode, 99);
    const [[preImg]] = await isoConn.query('SELECT status, consecutive_failures FROM images WHERE id = ?', [f4.primaryImgId]);
    assert.equal(preImg.status, 'verified');
    assert.equal(Number(preImg.consecutive_failures), 0);
    const [[preOutbox]] = await isoConn.query('SELECT COUNT(*) AS cnt FROM cache_invalidation_outbox WHERE operation_id = ?', [opPreCrash]);
    assert.equal(preOutbox.cnt, 0);

    // Scenario 5: Child process terminates IMMEDIATELY AFTER commit -> mutation & pending outbox event survive
    const f5 = await seedPlaceWithPrimaryAndBackup('crash-post');
    const opPostCrash = 's1-post-crash-1';
    const postCrashDir = path.join(tmpDir, 's1-post-crash-handoff');
    const postExitCode = await new Promise((resolve) => {
      const code = `
        import * as mod from ${JSON.stringify(VERIFIER_PATH_URL)};
        const v = mod.default;
        await v.verifyImage(${f5.primaryImgId}, 'manual', {
          operationId: ${JSON.stringify(opPostCrash)},
          handoffDir: ${JSON.stringify(postCrashDir)},
          afterCommitHook: async () => { process.exit(98); },
          providerManager: {
            trackUsage: async () => {},
            getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 3 }) })
          }
        });
      `;
      const ch = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env }, stdio: 'ignore' });
      ch.once('exit', (c) => resolve(c));
    });
    assert.equal(postExitCode, 98);
    const [[postImg]] = await isoConn.query('SELECT status, consecutive_failures FROM images WHERE id = ?', [f5.primaryImgId]);
    assert.equal(postImg.status, 'temporarily_unavailable');
    assert.equal(Number(postImg.consecutive_failures), 1);
    const [[postOutbox]] = await isoConn.query('SELECT delivery_status, event_id FROM cache_invalidation_outbox WHERE operation_id = ?', [opPostCrash]);
    assert.equal(postOutbox.delivery_status, 'pending');
    assert.equal(fs.existsSync(postCrashDir), false, 'Crash happened before handoff directory creation');

    // Scenario 6: Post-commit filesystem EEXIST/ENOTDIR publication failure keeps committed mutation & leaves retryable pending event
    const blockerFile = path.join(tmpDir, 'eexist-blocker');
    fs.writeFileSync(blockerFile, 'not-a-directory');
    const f6 = await seedPlaceWithPrimaryAndBackup('post-fs-fail');
    const opFsFail = 's1-fs-fail-1';
    const resFsFail = await imageVerifier.verifyImage(f6.primaryImgId, 'manual', {
      pool,
      operationId: opFsFail,
      handoffDir: blockerFile,
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 4 }) })
      }
    });
    assert.equal(resFsFail.success, true, 'Committed mutation must NOT report failure when post-commit delivery fails');
    assert.equal(resFsFail.outboxCommitted, true);
    assert.equal(resFsFail.invalidationDelivery.allDelivered, false);
    assert.equal(resFsFail.invalidationDelivery.pendingCount, 1);

    const [[fsOutbox]] = await isoConn.query('SELECT delivery_status, attempt_count, last_error FROM cache_invalidation_outbox WHERE operation_id = ?', [opFsFail]);
    assert.equal(fsOutbox.delivery_status, 'pending');
    assert.equal(Number(fsOutbox.attempt_count), 1);
    assert.ok(fsOutbox.last_error);

    // Scenario 7: CIMS Worker restart recovers pending outbox events left behind by Scenario 5 & Scenario 6
    const recoveryRes = await recoverPendingOutboxOnWorkerStart({
      pool,
      targetDatabase: ISO_DB,
      handoffDir: postCrashDir,
      ignoreRetrySchedule: true
    });
    assert.equal(recoveryRes.outboxAvailable, true);
    assert.ok(recoveryRes.publishedCount >= 2);
    const [[postRecRow]] = await isoConn.query('SELECT delivery_status FROM cache_invalidation_outbox WHERE operation_id = ?', [opPostCrash]);
    const [[fsRecRow]] = await isoConn.query('SELECT delivery_status FROM cache_invalidation_outbox WHERE operation_id = ?', [opFsFail]);
    assert.equal(postRecRow.delivery_status, 'published');
    assert.equal(fsRecRow.delivery_status, 'published');

    // Scenario 8: Duplicate delivery does not corrupt DB (CTDMS_DUPLICATE_OPERATION) or cache consumer state
    await assert.rejects(
      () => imageVerifier.verifyImage(f6.primaryImgId, 'manual', {
        pool,
        operationId: opFsFail,
        handoffDir: postCrashDir,
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 4 }) })
        }
      }),
      { code: 'CTDMS_DUPLICATE_OPERATION' }
    );
    const consumer8 = new CtdmsInvalidationConsumer({
      handoffDir: postCrashDir,
      cache: new BoundedReadCache({ enabled: true }),
      targetDatabase: ISO_DB
    });
    const firstConsume = await consumer8.consumeAllPending(pool);
    assert.ok(firstConsume.processedCount >= 1);
    const secondConsume = await consumer8.consumeAllPending(pool);
    assert.equal(secondConsume.fileStats.duplicateSkippedCount >= 1, true);
    assert.equal(secondConsume.processedCount, 0);

    // Scenario 9: Ambiguous commit outcomes (committed vs rolled back) reconciled safely without repeating mutation
    const f9a = await seedPlaceWithPrimaryAndBackup('ambig-committed');
    const opAmbigCommitted = 's1-ambig-committed-1';
    let ambigErr = null;
    try {
      await imageVerifier.verifyImage(f9a.primaryImgId, 'manual', {
        pool,
        operationId: opAmbigCommitted,
        commitHook: async (conn) => {
          await conn.commit();
          throw new Error('ETIMEDOUT: socket dropped right after server commit');
        },
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 4 }) })
        }
      });
    } catch (e) {
      ambigErr = e;
    }
    assert.ok(ambigErr && ambigErr.ambiguousCommit === true && ambigErr.code === 'COMMIT_OUTCOME_AMBIGUOUS');
    const reconA = await reconcileOperationOutcome(isoConn, {
      operationId: ambigErr.operationId,
      targetDatabase: ISO_DB,
      handoffDir: postCrashDir
    });
    assert.equal(reconA.outcome, 'OUTCOME_UNKNOWN');
    assert.equal(reconA.committedInDb, null);
    assert.equal(reconA.dispatchResult, null);
    // The fixture independently observed COMMIT. Exercise publication separately.
    await flushPendingOutbox(isoConn, { targetDatabase:ISO_DB, handoffDir:postCrashDir, ignoreRetrySchedule:true });
    const [delivered] = await isoConn.query('SELECT delivery_status FROM cache_invalidation_outbox WHERE operation_id=?',[opAmbigCommitted]);
    assert.deepEqual(delivered.map(r => r.delivery_status), ['published']);
    // Notice consecutive_failures stayed 1 (reconciled without repeating verification!)
    const [[f9aImg]] = await isoConn.query('SELECT consecutive_failures FROM images WHERE id = ?', [f9a.primaryImgId]);
    assert.equal(Number(f9aImg.consecutive_failures), 1);

    const f9b = await seedPlaceWithPrimaryAndBackup('ambig-rb');
    const opAmbigRb = 's1-ambig-rb-1';
    const recAmbigRb = await imageRecovery.recoverEntityImage('tourist_place', f9b.placeId, f9b.primaryImgId, 'S1 ambig rollback', {
      pool,
      operationId: opAmbigRb,
      handoffDir: postCrashDir,
      commitHook: async (conn) => {
        await conn.rollback();
        throw new Error('ER_LOCK_DEADLOCK during commit');
      },
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({
          verifyUrl: async (u) => ({ isAccessible: u.includes('-bkp.jpg'), status: u.includes('-bkp.jpg') ? 200 : 404, responseTimeMs: 4 }),
          search: async () => []
        })
      }
    });
    assert.equal(recAmbigRb.recovered, false);
    assert.equal(recAmbigRb.ambiguousCommit, true);
    assert.equal(recAmbigRb.code, 'COMMIT_OUTCOME_AMBIGUOUS');
    const reconB = await reconcileOperationOutcome(isoConn, {
      operationId: recAmbigRb.operationId,
      targetDatabase: ISO_DB,
      handoffDir: postCrashDir
    });
    assert.equal(reconB.outcome, 'OUTCOME_UNKNOWN');
    assert.equal(reconB.committedInDb, null);
    const [remaining] = await isoConn.query('SELECT id FROM cache_invalidation_outbox WHERE operation_id=?',[opAmbigRb]);
    assert.equal(remaining.length,0);
  });

  test('Scenarios 10-14: Separate Public API + CIMS Worker cross-process invalidation, targeted vs sibling Darjeeling isolation, in-flight anti-stale protection & restricted CIMS credentials', async () => {
    const f10 = await seedPlaceWithPrimaryAndBackup('cross-proc');
    const apiPort = 15068;
    const cimsPort = 15069;
    const apiBase = `http://127.0.0.1:${apiPort}`;
    const cimsBase = `http://127.0.0.1:${cimsPort}`;
    const crossHandoffDir = path.join(tmpDir, 'cross-handoff');
    fs.mkdirSync(crossHandoffDir, { recursive: true });

    const cimsPool = mysql.createPool({
      host: DB_HOST,
      port: DB_PORT,
      user: restrictedCreds.cims.user,
      password: restrictedCreds.cims.pass,
      database: ISO_DB,
      connectionLimit: 4
    });

    const pubProc = spawnNodeService(SERVER_ENTRY, {
      PORT: String(apiPort),
      NODE_ENV: 'production',
      APP_ROLE: 'public_api',
      DB_HOST,
      DB_PORT: String(DB_PORT),
      DB_USER: restrictedCreds.api.user,
      DB_PASSWORD: restrictedCreds.api.pass,
      DB_NAME: ISO_DB,
      FRONTEND_URL: apiBase,
      ENABLE_READ_CACHE: 'true',
      CSP_MODE: 'enforce',
      CTDMS_INVALIDATION_DIR: crossHandoffDir,
      CTDMS_INVALIDATION_POLL_MS: '200'
    });
    const cimsProc = spawnNodeService(CIMS_WORKER_ENTRY, {
      CIMS_PORT: String(cimsPort),
      NODE_ENV: 'production',
      APP_ROLE: 'cims_worker',
      DB_HOST,
      DB_PORT: String(DB_PORT),
      DB_USER: restrictedCreds.api.user,
      DB_PASSWORD: restrictedCreds.api.pass,
      DB_NAME: ISO_DB,
      CIMS_DB_HOST: DB_HOST,
      CIMS_DB_PORT: String(DB_PORT),
      CIMS_DB_USER: restrictedCreds.cims.user,
      CIMS_DB_PASSWORD: restrictedCreds.cims.pass,
      CIMS_DB_NAME: ISO_DB,
      CIMS_ADMIN_KEY: S1_WORKER_ADMIN_KEY,
      FRONTEND_URL: cimsBase,
      CSP_MODE: 'enforce',
      CTDMS_INVALIDATION_DIR: crossHandoffDir
    });

    try {
      await waitForReady(apiBase, pubProc.logs);
      await waitForReady(cimsBase, cimsProc.logs);

      // Scenario 14: Verify restricted CIMS credentials cannot touch elevated / out-of-scope objects
      await assert.rejects(() => cimsPool.query('UPDATE tourist_places SET name = "x" WHERE id = ?', [f10.placeId]), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
      await assert.rejects(() => cimsPool.query('DELETE FROM images WHERE id = ?', [f10.primaryImgId]), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
      await assert.rejects(() => cimsPool.query('SELECT COUNT(*) FROM explore_india.states'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });

      // Scenarios 11 & 12: Warm affected Purulia / global / district lists + unrelated Darjeeling caches
      const warmUrls = [
        `${apiBase}/api/states/west-bengal/districts`,
        `${apiBase}/api/states/west-bengal/districts/purulia`,
        `${apiBase}/api/states/west-bengal/districts/purulia/places`,
        `${apiBase}/api/states/west-bengal/districts/purulia/places/${f10.placeSlug}`,
        `${apiBase}/api/places/${f10.placeId}`,
        `${apiBase}/api/featured`,
        `${apiBase}/api/states/west-bengal/districts/darjeeling`,
        `${apiBase}/api/states/west-bengal/districts/darjeeling/places`,
        `${apiBase}/api/states/west-bengal/districts/darjeeling/places/${darjeelingSpotSlug}`
      ];
      for (const u of warmUrls) {
        const r1 = await fetch(u);
        assert.equal(r1.status, 200, `Warm pass 1 expected 200 on ${u}`);
        const r2 = await fetch(u);
        assert.equal(r2.headers.get('x-cache'), 'HIT', `Warm pass 2 expected HIT on ${u}`);
      }

      // Trigger atomic CIMS verification + recovery using RESTRICTED CIMS pool!
      const opRestrictedVerify = 's1-restricted-verify-1';
      const verRes = await imageVerifier.verifyImage(f10.primaryImgId, 'manual', {
        pool: cimsPool,
        operationId: opRestrictedVerify,
        handoffDir: crossHandoffDir,
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 4 }) })
        }
      });
      assert.equal(verRes.success, true);
      assert.equal(verRes.outboxCommitted, true);

      const opRestrictedPromote = 's1-restricted-promote-1';
      const recRes = await imageRecovery.recoverEntityImage('tourist_place', f10.placeId, f10.primaryImgId, 'Restricted CIMS recovery', {
        pool: cimsPool,
        operationId: opRestrictedPromote,
        handoffDir: crossHandoffDir,
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({
            verifyUrl: async (u) => ({ isAccessible: u.includes('-bkp.jpg'), status: u.includes('-bkp.jpg') ? 200 : 404, responseTimeMs: 4 }),
            search: async () => []
          })
        }
      });
      assert.equal(recRes.recovered, true);
      assert.equal(recRes.promotedBackup, true);
      assert.equal(recRes.outboxCommitted, true);

      // Scenario 10 & 11: Public API observes invalidation across processes and serves updated backup image URL
      let refreshedPlace = false;
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const pd = await fetch(`${apiBase}/api/states/west-bengal/districts/purulia/places/${f10.placeSlug}`);
        if (pd.headers.get('x-cache') === 'MISS') {
          const j = await pd.json();
          if (j?.data?.place?.image?.includes('-bkp.jpg')) {
            refreshedPlace = true;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.equal(refreshedPlace, true, 'Public API place detail must invalidate and show promoted backup image');

      for (const affectedUrl of [
        `${apiBase}/api/states/west-bengal/districts`,
        `${apiBase}/api/states/west-bengal/districts/purulia`,
        `${apiBase}/api/states/west-bengal/districts/purulia/places`,
        `${apiBase}/api/places/${f10.placeId}`,
        `${apiBase}/api/featured`
      ]) {
        const resA = await fetch(affectedUrl);
        assert.equal(resA.headers.get('x-cache'), 'MISS', `Affected endpoint ${affectedUrl} must be invalidated`);
      }

      // Scenario 12: Unrelated sibling district Darjeeling stays HIT!
      for (const siblingUrl of [
        `${apiBase}/api/states/west-bengal/districts/darjeeling`,
        `${apiBase}/api/states/west-bengal/districts/darjeeling/places`,
        `${apiBase}/api/states/west-bengal/districts/darjeeling/places/${darjeelingSpotSlug}`
      ]) {
        const resS = await fetch(siblingUrl);
        assert.equal(resS.headers.get('x-cache'), 'HIT', `Unrelated sibling district cache ${siblingUrl} must remain HIT`);
      }

      // Also verify HTTP manual verify endpoint on separated cims_worker returns 200 with session + CSRF
      const loginRes = await fetch(`${cimsBase}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminKey: S1_WORKER_ADMIN_KEY })
      });
      assert.equal(loginRes.status, 200);
      const cookiePair = loginRes.headers.get('set-cookie').split(';')[0];
      const csrfToken = (await loginRes.json()).csrfToken;
      const manualVerify = await fetch(`${cimsBase}/api/admin/images/${f10.backupImgId}/verify`, {
        method: 'POST',
        headers: { Cookie: cookiePair, 'x-csrf-token': csrfToken }
      });
      assert.equal(manualVerify.status, 200);
    } finally {
      await stopNodeService(pubProc.child);
      await stopNodeService(cimsProc.child);
      await cimsPool.end().catch(() => {});
    }

    // Scenario 13: In-flight cache load cannot repopulate invalidated entries with stale image data
    const localCache = new BoundedReadCache({ enabled: true });
    const f13 = await seedPlaceWithPrimaryAndBackup('inflight-stale');
    const cacheKey13 = CACHE_KEYS.placeDetail('west-bengal', 'purulia', f13.placeSlug);
    const tags13 = buildEntityInvalidationTags({
      entityType: 'tourist_place',
      stateSlug: 'west-bengal',
      districtSlug: 'purulia',
      placeId: f13.placeId,
      placeSlug: f13.placeSlug
    });

    let releaseLoader;
    const loaderGate = new Promise((r) => { releaseLoader = r; });
    let loaderEntered;
    const enteredGate = new Promise((r) => { loaderEntered = r; });

    const inFlightPromise = localCache.getOrLoad(
      cacheKey13,
      async () => {
        // Simulates DB read that occurred BEFORE CIMS mutation committed
        const [[oldRow]] = await isoConn.query(
          `SELECT i.display_url FROM entity_images ei JOIN images i ON ei.image_id = i.id
            WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE`,
          [f13.placeId]
        );
        loaderEntered();
        await loaderGate;
        return { success: true, data: { place: { id: f13.placeId, image: oldRow.display_url } } };
      },
      { tags: tags13 }
    );

    await enteredGate;

    // While in-flight request is suspended, CIMS commits backup promotion and invalidates cache
    const consumer13 = new CtdmsInvalidationConsumer({
      handoffDir: crossHandoffDir,
      cache: localCache,
      targetDatabase: ISO_DB
    });
    const opInflight = 's1-inflight-1';
    const rec13 = await imageRecovery.recoverEntityImage('tourist_place', f13.placeId, f13.primaryImgId, 'In-flight race test', {
      pool: getPool(),
      operationId: opInflight,
      handoffDir: crossHandoffDir,
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({
          verifyUrl: async (u) => ({ isAccessible: u.includes('-bkp.jpg'), status: u.includes('-bkp.jpg') ? 200 : 404, responseTimeMs: 4 }),
          search: async () => []
        })
      }
    });
    assert.equal(rec13.recovered, true);
    await consumer13.consumeAllPending(getPool());

    // Now finish the delayed stale flight
    releaseLoader();
    const staleFlightResult = await inFlightPromise;
    assert.match(staleFlightResult.entry.value.data.place.image, /-pri\.jpg$/);
    assert.equal(localCache.getStats().staleFlightPrevented >= 1, true, 'Stale in-flight repopulation must be blocked');
    assert.equal(localCache.get(cacheKey13), null, 'Cache entry must remain empty instead of holding stale image');

    // Subsequent load fetches fresh promoted image from DB and caches it cleanly
    const freshLoad = await localCache.getOrLoad(
      cacheKey13,
      async () => {
        const [[newRow]] = await isoConn.query(
          `SELECT i.display_url FROM entity_images ei JOIN images i ON ei.image_id = i.id
            WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE`,
          [f13.placeId]
        );
        return { success: true, data: { place: { id: f13.placeId, image: newRow.display_url } } };
      },
      { tags: tags13 }
    );
    assert.equal(freshLoad.cacheHit, false);
    assert.match(freshLoad.entry.value.data.place.image, /-bkp\.jpg$/);
  });
});
