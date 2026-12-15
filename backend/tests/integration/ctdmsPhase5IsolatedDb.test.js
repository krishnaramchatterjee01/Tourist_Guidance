import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import mysql from 'mysql2/promise';
import { configureIsolatedPhase5Env, createEphemeralTestAdminKey } from '../helpers/isolatedTestEnv.js';

const ISOLATED_TEST_ADMIN_KEY = process.env.CIMS_ADMIN_KEY || createEphemeralTestAdminKey('p5-iso');
const {
  ISO_DB: ISOLATED_PHASE5_DB,
  ISO_USER: ISOLATED_PHASE5_USER,
  ISO_PASS: ISOLATED_PHASE5_PASS
} = configureIsolatedPhase5Env({
  enableReadCache: 'true',
  cspMode: 'enforce',
  nodeEnv: 'test',
  cimsAdminKey: ISOLATED_TEST_ADMIN_KEY
});

const [
  { default: app },
  { getPool, closePool, queryWithTimeout },
  { default: readCache },
  { resetSchemaCapabilityCache },
  { StateModel },
  { DistrictModel },
  { PLACE_DETAIL_ONLY_FIELDS },
  { CtdmsInvalidationConsumer },
  { emitInvalidationHandoff },
  { default: imageVerifier },
  { default: imageRecovery },
  { default: imageCollector }
] = await Promise.all([
  import('../../src/app.js'),
  import('../../src/config/db.js'),
  import('../../src/cache/readCache.js'),
  import('../../src/config/schemaCapabilities.js'),
  import('../../src/models/State.js'),
  import('../../src/models/District.js'),
  import('../../src/utils/serializer.js'),
  import('../../src/cache/invalidationConsumer.js'),
  import('../../src/ctdms/cacheInvalidationHandoff.js'),
  import('../../src/services/images/imageVerifier.js'),
  import('../../src/services/images/imageRecovery.js'),
  import('../../src/services/images/imageCollector.js')
]);

describe('CTDMS Phase 5 — Isolated DB Integration Suite (explore_india_phase5_test)', () => {
  let pool;
  let baselineSnapshot;
  let sqlCalls = 0;

  before(async () => {
    pool = getPool();
    const [[idRow]] = await pool.query('SELECT DATABASE() AS db, CURRENT_USER() AS usr');
    assert.equal(idRow.db, ISOLATED_PHASE5_DB);
    assert.equal(idRow.usr.split('@')[0], ISOLATED_PHASE5_USER);

    const origQuery = pool.query.bind(pool);
    pool.query = (...args) => {
      sqlCalls += 1;
      return origQuery(...args);
    };

    const [[counts]] = await origQuery(
      `SELECT
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_ei`
    );
    baselineSnapshot = counts;
  });

  beforeEach(() => {
    readCache.clear();
    resetSchemaCapabilityCache();
    sqlCalls = 0;
  });

  after(async () => {
    await closePool();
  });

  test('26. Isolated user is blocked from accessing live explore_india schema', async () => {
    let denied = false;
    try {
      await pool.query('SELECT COUNT(*) FROM explore_india.states');
    } catch (err) {
      denied = err.code === 'ER_TABLEACCESS_DENIED_ERROR' || /denied/i.test(err.message);
    }
    assert.equal(denied, true);
  });

  test('27. Darjeeling /places payload is < 180,000 B (>= 60% reduction vs 455,967 B) and strips detail fields', async () => {
    const res = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    assert.equal(res.status, 200);
    const bytes = Buffer.byteLength(res.text, 'utf8');
    assert.ok(bytes < 180000, `Expected Darjeeling listing < 180,000 B, got ${bytes}`);
    const pctReduction = ((455967 - bytes) / 455967) * 100;
    assert.ok(pctReduction >= 60, `Expected >= 60% reduction, got ${pctReduction.toFixed(2)}%`);
    assert.equal(res.body.data.places.length, 78);

    const sample = res.body.data.places[0];
    assert.ok(sample.name);
    assert.ok(sample.slug);
    assert.ok(sample.image);
    for (const k of PLACE_DETAIL_ONLY_FIELDS) {
      assert.equal(Object.prototype.hasOwnProperty.call(sample, k), false, `Detail-only field '${k}' leaked`);
    }
  });

  test('28. Darjeeling /places?fields=full preserves full backward-compatible PlaceDetailDTO payload', async () => {
    const res = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?fields=full');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.places.length, 78);
    assert.ok('aboutText' in res.body.data.places[0]);
    assert.ok('visitorInfo' in res.body.data.places[0]);
    assert.ok('imageMeta' in res.body.data.places[0]);
  });

  test('29. Purulia /places preserves 56 places (19 top-rated, 37 offbeat) in lightweight PlaceSummaryDTO', async () => {
    const resAll = await request(app).get('/api/states/west-bengal/districts/purulia/places');
    const resTop = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=top-rated');
    const resOff = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=offbeat');
    assert.equal(resAll.body.data.places.length, 56);
    assert.equal(resTop.body.data.places.length, 19);
    assert.equal(resOff.body.data.places.length, 37);
    assert.equal(Object.prototype.hasOwnProperty.call(resAll.body.data.places[0], 'aboutText'), false);
  });

  test('30. Spot detail endpoints return full PlaceDetailDTO + stays/sources while compacting nearbyAttractions', async () => {
    const res = await request(app).get('/api/states/west-bengal/districts/darjeeling/places/batasia-loop-war-memorial');
    assert.equal(res.status, 200);
    assert.ok(res.body.data.place.aboutText);
    assert.ok(Array.isArray(res.body.data.accommodations));
    assert.ok(Array.isArray(res.body.data.sources));
    assert.ok(res.body.data.nearbyAttractions.length >= 1);
    assert.equal(Object.prototype.hasOwnProperty.call(res.body.data.nearbyAttractions[0], 'aboutText'), false);

    const byId = await request(app).get(`/api/places/${res.body.data.place.id}`);
    assert.equal(byId.status, 200);
    assert.equal(byId.body.data.slug, 'batasia-loop-war-memorial');
    assert.ok(byId.body.data.aboutText);
  });

  test('31. Backward-compatible pagination slices windows, supports limit=all, and rejects invalid params', async () => {
    const p1 = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?page=1&limit=20');
    assert.equal(p1.status, 200);
    assert.equal(p1.body.data.places.length, 20);
    assert.equal(p1.body.data.pagination.totalCount, 78);
    assert.equal(p1.body.data.pagination.totalPages, 4);
    assert.equal(p1.body.data.pagination.hasMore, true);

    const p4 = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?page=4&limit=20');
    assert.equal(p4.status, 200);
    assert.equal(p4.body.data.places.length, 18);
    assert.equal(p4.body.data.pagination.hasMore, false);

    const pAll = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?limit=all');
    assert.equal(pAll.status, 200);
    assert.equal(pAll.body.data.places.length, 78);

    const badPage = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?page=0');
    assert.equal(badPage.status, 400);
    const badLimit = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?limit=500');
    assert.equal(badLimit.status, 400);
  });

  test('32. SQL identity lookup and covering search count eliminate wasted joins', async () => {
    sqlCalls = 0;
    const ident = await StateModel.getIdentityBySlug('west-bengal');
    assert.equal(ident.slug, 'west-bengal');
    assert.equal(sqlCalls, 1);

    sqlCalls = 0;
    const cnt = await DistrictModel.countPublishedAttractions(6);
    assert.equal(cnt, 78);
    assert.equal(sqlCalls, 2); // 1 schema capability + 1 covering count; subsequent calls use 1
  });

  test('33. Batched StateModel.getAll returns all 36 states/UTs cleanly in 2 queries with full image metadata', async () => {
    sqlCalls = 0;
    const allStates = await StateModel.getAll();
    assert.equal(allStates.length, 36);
    assert.equal(sqlCalls, 2);

    const wb = allStates.find((s) => s.slug === 'west-bengal');
    assert.ok(wb.online_image_url);
    assert.ok(wb.hero_online_image_url);
  });

  test('34. Purulia legacy map_search_only spots serialize directionsEnabled=false without DB mutation', async () => {
    const listRes = await request(app).get('/api/states/west-bengal/districts/purulia/places');
    assert.equal(listRes.status, 200);

    const khairabera = listRes.body.data.places.find((p) => p.slug === 'khairabera-dam');
    assert.ok(khairabera);
    assert.equal(khairabera.mapVerificationStatus, 'map_search_only');
    assert.equal(khairabera.directionsEnabled, false);

    const sitaKundDetail = await request(app).get('/api/states/west-bengal/districts/purulia/places/sita-kund');
    assert.equal(sitaKundDetail.status, 200);
    assert.equal(sitaKundDetail.body.data.place.mapVerificationStatus, 'map_search_only');
    assert.equal(sitaKundDetail.body.data.place.directionsEnabled, false);
  });

  test('35. Verified pin Purulia spot (Bamni Falls) retains directionsEnabled=true and coordinates', async () => {
    const listRes = await request(app).get('/api/states/west-bengal/districts/purulia/places');
    const bamni = listRes.body.data.places.find((p) => p.slug === 'bamni-falls');
    assert.equal(bamni.mapVerificationStatus, 'verified_pin');
    assert.equal(bamni.directionsEnabled, true);
    assert.ok(Number.isFinite(bamni.latitude));
  });

  test('36. Cache MISS -> HIT eliminates SQL execution (0 DB queries on warm hit)', async () => {
    sqlCalls = 0;
    const r1 = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    assert.equal(r1.status, 200);
    assert.equal(r1.headers['x-cache'], 'MISS');
    assert.ok(sqlCalls >= 3);

    sqlCalls = 0;
    const r2 = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    assert.equal(r2.status, 200);
    assert.equal(r2.headers['x-cache'], 'HIT');
    assert.equal(sqlCalls, 0);
    assert.equal(r2.headers.etag, r1.headers.etag);
    assert.equal(r2.text, r1.text);
  });

  test('37. HTTP concurrent stampede protection executes only 1 SQL load across 15 parallel cold requests', async () => {
    sqlCalls = 0;
    const responses = await Promise.all(
      Array.from({ length: 15 }, () => request(app).get('/api/states/west-bengal/districts/purulia/places'))
    );
    for (const r of responses) {
      assert.equal(r.status, 200);
      assert.equal(r.body.data.places.length, 56);
    }
    // 1 schema capability + 1 state identity + 1 district + 1 filtered rows = 4 max (vs 45-60 uncoalesced!)
    assert.ok(sqlCalls <= 5, `Expected stampede coalescing to <= 5 SQL calls, got ${sqlCalls}`);
  });

  test('38. HTTP ETag and If-None-Match return 304 Not Modified cleanly', async () => {
    const first = await request(app).get('/api/states');
    assert.equal(first.status, 200);
    assert.match(first.headers['cache-control'], /public, max-age=60/);
    const varyTokens = String(first.headers.vary || '')
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    assert.ok(varyTokens.includes('accept-encoding'), `Expected Accept-Encoding in Vary: ${first.headers.vary}`);
    assert.ok(varyTokens.includes('origin'), `Expected Origin preserved in Vary: ${first.headers.vary}`);
    const etag = first.headers.etag;
    assert.ok(etag);

    const notMod = await request(app).get('/api/states').set('If-None-Match', etag);
    assert.equal(notMod.status, 304);
    assert.equal(notMod.text, '');
  });

  test('39. Sensitive health and admin routes enforce Cache-Control: no-store', async () => {
    const health = await request(app).get('/api/health');
    assert.equal(health.headers['cache-control'], 'no-store');
    const adminAuth = await request(app).get('/api/admin/auth/status');
    assert.equal(adminAuth.headers['cache-control'], 'no-store');
  });

  test('40. CIMS ImageVerifier post-commit invalidation clears affected cached detail', async () => {
    const warm1 = await request(app).get('/api/states/west-bengal/districts/purulia/places/ayodhya-hills-ajodhya-hills');
    const imgId = warm1.body.data.place.onlineImageId;
    assert.ok(imgId);
    const hit1 = await request(app).get('/api/states/west-bengal/districts/purulia/places/ayodhya-hills-ajodhya-hills');
    assert.equal(hit1.headers['x-cache'], 'HIT');

    const test40OpId = `p5-iso-test40-${imgId}`;
    const test40HandoffDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p5-iso-t40-'));
    const [[beforeImg]] = await pool.query('SELECT status, consecutive_failures, next_verification_at FROM images WHERE id = ?', [imgId]);
    try {
      await imageVerifier.verifyImage(imgId, 'manual', {
        pool,
        operationId: test40OpId,
        handoffDir: test40HandoffDir,
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({
            verifyUrl: async () => ({ isAccessible: true, status: 200, responseTimeMs: 5 })
          })
        }
      });
      const afterVerify = await request(app).get('/api/states/west-bengal/districts/purulia/places/ayodhya-hills-ajodhya-hills');
      assert.equal(afterVerify.headers['x-cache'], 'MISS');
    } finally {
      await pool.query(
        'UPDATE images SET status = ?, consecutive_failures = ?, next_verification_at = ? WHERE id = ?',
        [beforeImg.status, beforeImg.consecutive_failures, beforeImg.next_verification_at, imgId]
      );
      await pool.query('DELETE FROM image_verification_logs WHERE image_id = ? AND verification_type = "manual" ORDER BY id DESC LIMIT 1', [imgId]);
      await pool.query('DELETE FROM cache_invalidation_outbox WHERE operation_id = ?', [test40OpId]);
      fs.rmSync(test40HandoffDir, { recursive: true, force: true });
    }
  });

  test('41. ImageRecoveryService rollback / empty candidates preserves healthy cache without false purge', async () => {
    await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    const hitDarj = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    assert.equal(hitDarj.headers['x-cache'], 'HIT');

    await imageRecovery.recoverEntityImage('district', 6, null, 'Test rollback no-op invalidation', {
      pool,
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({
          verifyUrl: async () => ({ isAccessible: false, status: 404 }),
          search: async () => []
        })
      }
    });
    const stillCached = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    assert.equal(stillCached.headers['x-cache'], 'HIT');
  });

  test('42. ImageCollector failure / rollback preserves healthy cache without clearing unrelated state', async () => {
    await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    const hitDarj = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    assert.equal(hitDarj.headers['x-cache'], 'HIT');

    await imageCollector.collectGenericStatePilot('nonexistent-state-slug', 'Fake', {}, {});
    const stillHit = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
    assert.equal(stillHit.headers['x-cache'], 'HIT');
  });

  test('43. End-to-end CTDMS handoff event triggers consumer cache invalidation across Darjeeling', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p5-ctdms-e2e-'));
    try {
      await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
      const hit = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
      assert.equal(hit.headers['x-cache'], 'HIT');

      await emitInvalidationHandoff({
        targetDatabase: ISOLATED_PHASE5_DB,
        planHash: 'p5-e2e-hash',
        stateId: 28,
        stateSlug: 'west-bengal',
        districtId: 6,
        districtSlug: 'darjeeling',
        affectedPlaceIds: [120],
        affectedPlaceSlugs: ['batasia-loop-war-memorial']
      }, { handoffDir: tmpDir });

      const consumer = new CtdmsInvalidationConsumer({
        handoffDir: tmpDir,
        cache: readCache,
        targetDatabase: ISOLATED_PHASE5_DB
      });
      const stats = consumer.consumePending();
      assert.equal(stats.processedCount, 1);

      const postConsume = await request(app).get('/api/states/west-bengal/districts/darjeeling/places');
      assert.equal(postConsume.headers['x-cache'], 'MISS');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('44. Real MySQL MAX_EXECUTION_TIME query timeout interrupts runaway SELECT cleanly', async () => {
    let timeoutErr = null;
    try {
      // Use a multi-way Cartesian aggregation instead of SLEEP(), since MySQL SLEEP()
      // returns 1 cleanly on MAX_EXECUTION_TIME interruption instead of raising errno 3024.
      await queryWithTimeout(
        'SELECT SUM(a.id + b.id + c.id) AS slow_op FROM districts a CROSS JOIN districts b CROSS JOIN districts c',
        [],
        { timeoutMs: 30 }
      );
    } catch (err) {
      timeoutErr = err;
    }
    assert.ok(timeoutErr, 'Expected query timeout or server interruption');
    assert.ok(
      timeoutErr.errno === 3024 || timeoutErr.code === 'PROTOCOL_SEQUENCE_TIMEOUT' || /timeout|exceeded/i.test(timeoutErr.message),
      `Unexpected error: ${timeoutErr.code} ${timeoutErr.errno} ${timeoutErr.message}`
    );
  });

  test('45. Pool queueLimit saturation fails fast with Queue limit reached error', async () => {
    const smallPool = mysql.createPool({
      host: '127.0.0.1',
      port: Number(process.env.DB_PORT) || 3306,
      user: ISOLATED_PHASE5_USER,
      password: ISOLATED_PHASE5_PASS,
      database: ISOLATED_PHASE5_DB,
      waitForConnections: true,
      connectionLimit: 1,
      queueLimit: 1
    });

    try {
      const conn1 = await smallPool.getConnection(); // holds 1/1 active
      const pQueued = smallPool.query('SELECT 1');     // holds 1/1 queue slot
      await assert.rejects(
        () => smallPool.query('SELECT 1'),             // exceeds queueLimit!
        /Queue limit reached/i
      );
      conn1.release();
      await pQueued;
    } finally {
      await smallPool.end();
    }
  });

  test('46. Isolated DB rejects non-whitelisted /api/nonexistent with JSON 404 + no-store', async () => {
    const res = await request(app).get('/api/does-not-exist-p5');
    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  test('47. Express CORS policy rejects unauthorized attacker Origin cleanly with 403', async () => {
    const evilCors = await request(app)
      .get('/api/states')
      .set('Origin', 'https://evil-attacker.example');
    assert.equal(evilCors.status, 403);
  });

  test('48. Helmet CSP enforce headers remain active across API responses without unsafe-eval', async () => {
    const res = await request(app).get('/api/states');
    assert.equal(res.status, 200);
    assert.ok(res.headers['content-security-policy']);
    assert.match(res.headers['content-security-policy'], /script-src 'self'/);
    assert.equal(res.headers['content-security-policy'].includes("'unsafe-eval'"), false);
  });

  test('49. Structured request logger attaches X-Request-Id and logs JSON without query string secrets', async () => {
    const logs = [];
    const origLog = console.log;
    process.env.ENABLE_STRUCTURED_LOGS = 'true';
    console.log = (msg) => logs.push(msg);

    try {
      const res = await request(app).get('/api/health?secret_token=should_not_appear');
      assert.equal(res.status, 200);
      assert.ok(res.headers['x-request-id']);
      const jsonLine = logs.find((l) => typeof l === 'string' && l.includes('"requestId"'));
      assert.ok(jsonLine);
      const parsed = JSON.parse(jsonLine);
      assert.equal(parsed.path, '/api/health');
      assert.equal(jsonLine.includes('should_not_appear'), false);
    } finally {
      console.log = origLog;
      delete process.env.ENABLE_STRUCTURED_LOGS;
    }
  });

  test('50. Isolated database table counts remain completely clean after all integration scenarios', async () => {
    const [[afterCounts]] = await pool.query(
      `SELECT
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_ei`
    );
    assert.deepEqual(afterCounts, baselineSnapshot);
  });
});
