import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import mysql from 'mysql2/promise';
import { configureIsolatedPhase5Env, createEphemeralTestAdminKey } from '../helpers/isolatedTestEnv.js';

const {
  ISO_DB,
  ISO_USER,
  ISO_PASS,
  DB_HOST,
  DB_PORT
} = configureIsolatedPhase5Env({
  enableReadCache: 'false',
  cspMode: 'enforce',
  nodeEnv: 'test'
});

const [
  { default: app },
  { createCimsWorkerApp },
  { default: readCache },
  { appendVaryHeader },
  { default: StateModel },
  { default: SearchModel },
  { getPool, closePool },
  { hasOutboxTable },
  { generateDryRunPlan },
  { applyApprovedPlan },
  { executeScopedRollback },
  { default: imageRecovery }
] = await Promise.all([
  import('../../src/app.js'),
  import('../../src/cimsWorker.js'),
  import('../../src/cache/readCache.js'),
  import('../../src/middleware/cacheHeaders.js'),
  import('../../src/models/State.js'),
  import('../../src/models/Search.js'),
  import('../../src/config/db.js'),
  import('../../src/cache/invalidationOutbox.js'),
  import('../../src/ctdms/dryRunPlanner.js'),
  import('../../src/ctdms/transactionalApplier.js'),
  import('../../src/ctdms/rollbackGenerator.js'),
  import('../../src/services/images/imageRecovery.js')
]);

const SERVER_ENTRY = fs.existsSync(path.resolve('backend/src/server.js'))
  ? path.resolve('backend/src/server.js')
  : path.resolve('src/server.js');
const CIMS_WORKER_ENTRY = fs.existsSync(path.resolve('backend/src/cimsWorker.js'))
  ? path.resolve('backend/src/cimsWorker.js')
  : path.resolve('src/cimsWorker.js');
const FRONTEND_DIST_DIR = fs.existsSync(path.resolve('frontend/dist'))
  ? path.resolve('frontend/dist')
  : path.resolve('../frontend/dist');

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

function spawnIsolatedService(entryPath, envOverrides = {}, stripEnvKeys = []) {
  const cleanEnv = { ...process.env };
  for (const k of stripEnvKeys) delete cleanEnv[k];
  Object.assign(cleanEnv, envOverrides);
  const logs = [];
  const child = spawn(process.execPath, [entryPath], {
    env: cleanEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', (d) => logs.push(d.toString()));
  child.stderr.on('data', (d) => logs.push(d.toString()));
  return { child, logs };
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

function startGatewayServer(port, { publicTarget, cimsTarget }) {
  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url, `http://127.0.0.1:${port}`);
    if (parsed.pathname.startsWith('/api/')) {
      const upstreamBase = parsed.pathname.startsWith('/api/admin') ? cimsTarget : publicTarget;
      const headers = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (k.toLowerCase() === 'host' || k.toLowerCase() === 'connection') continue;
        headers[k] = v;
      }
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const upstream = await fetch(`${upstreamBase}${parsed.pathname}${parsed.search}`, {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body
      });
      const outHeaders = {};
      upstream.headers.forEach((v, k) => {
        if (k.toLowerCase() === 'content-encoding' || k.toLowerCase() === 'transfer-encoding') return;
        outHeaders[k] = v;
      });
      res.writeHead(upstream.status, outHeaders);
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.end(req.method === 'HEAD' ? undefined : buf);
      return;
    }

    const indexPath = path.join(FRONTEND_DIST_DIR, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.existsSync(indexPath) ? fs.readFileSync(indexPath) : '<html><body>dist</body></html>');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

function startRfcIntermediaryProxy(port, originBase) {
  const store = new Map();
  let originFetches = 0;
  let proxyHits = 0;

  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url, `http://127.0.0.1:${port}`);
    const key = `${req.method}:${parsed.pathname}${parsed.search}`;

    if (req.method === 'GET' && store.has(key)) {
      const cached = store.get(key);
      if (Date.now() < cached.expiresAt) {
        proxyHits += 1;
        res.writeHead(cached.status, { ...cached.headers, 'x-proxy-cache': 'HIT' });
        return res.end(cached.body);
      }
      store.delete(key);
    }

    originFetches += 1;
    const passHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.toLowerCase() === 'host' || k.toLowerCase() === 'connection') continue;
      passHeaders[k] = v;
    }
    const upstream = await fetch(`${originBase}${parsed.pathname}${parsed.search}`, {
      method: req.method,
      headers: passHeaders
    });
    const outHeaders = {};
    upstream.headers.forEach((v, k) => {
      if (k.toLowerCase() === 'content-encoding' || k.toLowerCase() === 'transfer-encoding') return;
      outHeaders[k] = v;
    });
    const body = Buffer.from(await upstream.arrayBuffer());

    const cc = String(outHeaders['cache-control'] || '').toLowerCase();
    const maxAgeMatch = cc.match(/max-age=(\d+)/);
    const canCache =
      req.method === 'GET' &&
      upstream.status === 200 &&
      !cc.includes('no-store') &&
      !cc.includes('private') &&
      maxAgeMatch &&
      Number(maxAgeMatch[1]) > 0;

    if (canCache) {
      store.set(key, {
        status: upstream.status,
        headers: outHeaders,
        body,
        expiresAt: Date.now() + Number(maxAgeMatch[1]) * 1000
      });
    }

    res.writeHead(upstream.status, { ...outHeaders, 'x-proxy-cache': 'MISS' });
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({
        server,
        getStats: () => ({ originFetches, proxyHits, storedKeys: store.size }),
        clear: () => store.clear()
      });
    });
  });
}

describe('CTDMS Phase 5 Stage 3 — HTTP Cache Kill Switch & Emergency Bypass', () => {
  let isoPool;
  let origQuery;
  let sqlCalls = 0;
  let baselineSnapshot;

  before(async () => {
    isoPool = getPool();
    const [[dbRow]] = await isoPool.query('SELECT DATABASE() AS db, CURRENT_USER() AS u');
    assert.equal(dbRow.db, ISO_DB);

    const [[snap]] = await isoPool.query(
      `SELECT
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_ei`
    );
    baselineSnapshot = snap;

    // Confirm cross-schema isolation
    await assert.rejects(
      () => isoPool.query('SELECT COUNT(*) FROM explore_india.states'),
      /denied|ER_TABLEACCESS_DENIED_ERROR/i
    );

    origQuery = isoPool.query.bind(isoPool);
    isoPool.query = (...args) => {
      sqlCalls += 1;
      return origQuery(...args);
    };
  });

  beforeEach(() => {
    process.env.ENABLE_READ_CACHE = 'false';
    readCache.setEnabled(false);
    readCache.clear();
    sqlCalls = 0;
  });

  after(async () => {
    if (isoPool && origQuery) {
      isoPool.query = origQuery;
    }
    process.env.ENABLE_READ_CACHE = 'false';
    readCache.setEnabled(false);
    await closePool();
  });

  test('Group 1A: All eligible catalog & search routes enforce no-store + X-Cache BYPASS + no ETag/Last-Modified when disabled', async () => {
    const endpoints = [
      '/api/states',
      '/api/states/west-bengal',
      '/api/states/west-bengal/districts',
      '/api/states/west-bengal/districts/purulia',
      '/api/states/west-bengal/districts/purulia/places',
      '/api/states/west-bengal/districts/purulia/places?page=1&limit=10',
      '/api/states/west-bengal/districts/darjeeling/places',
      '/api/states/west-bengal/districts/purulia/places/ayodhya-hills-ajodhya-hills',
      '/api/places?limit=10',
      '/api/places/78',
      '/api/destinations',
      '/api/top-places',
      '/api/featured',
      '/api/search?q=purulia'
    ];

    for (const ep of endpoints) {
      const r1 = await request(app).get(ep);
      assert.equal(r1.status, 200, `GET ${ep} expected 200`);
      assert.equal(r1.headers['cache-control'], 'no-store', `GET ${ep} Cache-Control`);
      assert.equal(r1.headers['x-cache'], 'BYPASS', `GET ${ep} X-Cache`);
      assert.equal(r1.headers.etag, undefined, `GET ${ep} must not emit ETag`);
      assert.equal(r1.headers['last-modified'], undefined, `GET ${ep} must not emit Last-Modified`);
      const varyTokens = String(r1.headers.vary || '')
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      assert.ok(varyTokens.includes('accept-encoding'), `GET ${ep} Vary missing Accept-Encoding: ${r1.headers.vary}`);
      assert.ok(varyTokens.includes('origin'), `GET ${ep} Vary missing Origin: ${r1.headers.vary}`);
      assert.equal(varyTokens.length, new Set(varyTokens).size, `GET ${ep} Vary duplicate tokens: ${r1.headers.vary}`);

      const headRes = await request(app).head(ep);
      assert.equal(headRes.status, 200, `HEAD ${ep} expected 200`);
      assert.equal(headRes.headers['cache-control'], 'no-store', `HEAD ${ep} Cache-Control`);
      assert.equal(headRes.headers['x-cache'], 'BYPASS', `HEAD ${ep} X-Cache`);
      assert.equal(headRes.headers.etag, undefined, `HEAD ${ep} must not emit ETag`);
      assert.equal(headRes.headers['last-modified'], undefined, `HEAD ${ep} must not emit Last-Modified`);
    }

    // Repeated request must execute SQL again and keep cache size 0
    sqlCalls = 0;
    const s1 = await request(app).get('/api/states');
    const callsAfterOne = sqlCalls;
    assert.ok(callsAfterOne >= 1, 'Expected DB query on first request');

    sqlCalls = 0;
    const s2 = await request(app).get('/api/states');
    assert.ok(sqlCalls >= 1, 'Expected DB query on second request with cache disabled');
    assert.equal(s2.headers['x-cache'], 'BYPASS');
    assert.equal(s1.text, s2.text);
    assert.equal(readCache.getStats().size, 0);
  });

  test('Group 1B: Error (400/404) & operational (/health, /ready, /admin) responses remain non-cacheable without ETag', async () => {
    const paths = [
      { url: '/api/health', expectedStatus: 200 },
      { url: '/api/ready', expectedStatus: 200 },
      { url: '/api/states/west-bengal/districts/purulia/places?fields=invalid', expectedStatus: 400 },
      { url: '/api/states/west-bengal/districts/purulia/places?category=bogus', expectedStatus: 400 },
      { url: '/api/states/west-bengal/districts/purulia/places/non-existent-spot-xyz', expectedStatus: 404 },
      { url: '/api/nonexistent-endpoint-stage3', expectedStatus: 404 }
    ];

    for (const p of paths) {
      const r = await request(app).get(p.url);
      assert.equal(r.status, p.expectedStatus, `${p.url} status`);
      assert.equal(r.headers['cache-control'], 'no-store', `${p.url} Cache-Control`);
      assert.equal(r.headers.etag, undefined, `${p.url} must not emit ETag`);
      assert.equal(r.headers['last-modified'], undefined, `${p.url} must not emit Last-Modified`);
    }
  });

  test('Group 2: Conditional request immunity guarantees HTTP 200 (never 304) against old ETags, wildcards, and If-Modified-Since', async () => {
    // Obtain real ETags under enabled mode first
    process.env.ENABLE_READ_CACHE = 'true';
    readCache.setEnabled(true);
    const warmStates = await request(app).get('/api/states');
    const warmPlaces = await request(app).get('/api/states/west-bengal/districts/purulia/places');
    const warmSpot = await request(app).get('/api/states/west-bengal/districts/purulia/places/ayodhya-hills-ajodhya-hills');
    const statesEtag = warmStates.headers.etag;
    const placesEtag = warmPlaces.headers.etag;
    const spotEtag = warmSpot.headers.etag;
    assert.ok(statesEtag && placesEtag && spotEtag);

    // Flip kill switch OFF
    process.env.ENABLE_READ_CACHE = 'false';
    readCache.setEnabled(false);

    const matrix = [
      { ep: '/api/states', headers: { 'If-None-Match': statesEtag } },
      { ep: '/api/states', headers: { 'If-None-Match': '*' } },
      { ep: '/api/states', headers: { 'If-None-Match': `W/"fake", ${statesEtag}` } },
      { ep: '/api/states', headers: { 'If-Modified-Since': 'Wed, 21 Oct 2099 07:28:00 GMT' } },
      {
        ep: '/api/states/west-bengal/districts/purulia/places',
        headers: {
          'If-None-Match': placesEtag,
          'If-Modified-Since': 'Wed, 21 Oct 2099 07:28:00 GMT',
          'Cache-Control': 'max-age=600'
        }
      },
      {
        ep: '/api/states/west-bengal/districts/purulia/places/ayodhya-hills-ajodhya-hills',
        headers: { 'If-None-Match': spotEtag }
      },
      { ep: '/api/search?q=purulia', headers: { 'If-None-Match': '*' } }
    ];

    for (const c of matrix) {
      let reqGet = request(app).get(c.ep);
      let reqHead = request(app).head(c.ep);
      for (const [k, v] of Object.entries(c.headers)) {
        reqGet = reqGet.set(k, v);
        reqHead = reqHead.set(k, v);
      }
      const g = await reqGet;
      assert.equal(g.status, 200, `GET ${c.ep} with ${JSON.stringify(c.headers)} must not return 304`);
      assert.equal(g.headers['cache-control'], 'no-store');
      assert.equal(g.headers['x-cache'], 'BYPASS');
      assert.equal(g.headers.etag, undefined);
      assert.ok(g.text.length > 10);

      const h = await reqHead;
      assert.equal(h.status, 200, `HEAD ${c.ep} must not return 304`);
      assert.equal(h.headers['cache-control'], 'no-store');
      assert.equal(h.headers['x-cache'], 'BYPASS');
      assert.equal(h.headers.etag, undefined);
    }
  });

  test('Group 3: Cache-disabled database freshness (Scenarios A-D & DB failure behavior)', async () => {
    const markerSlug = `stage3-temp-freshness-${Date.now()}`;
    const conn = await mysql.createConnection({
      host: DB_HOST,
      port: DB_PORT,
      user: ISO_USER,
      password: ISO_PASS,
      database: ISO_DB
    });

    let syntheticPlaceId = null;
    let syntheticImageId = null;
    let syntheticEiId = null;

    try {
      // Scenario A: Direct DB insert + update visible immediately
      const [ins] = await conn.query(
        `INSERT INTO tourist_places
          (state_id, district_id, name, slug, category, location, description, is_top_rated, is_offbeat, publication_status, map_verification_status, directions_enabled, display_order)
         VALUES (36, 21, 'Stage 3 Initial Name', ?, 'Hill Station', 'Purulia', 'Initial Stage 3 desc', 1, 0, 'publishable', 'map_search_only', 1, 999)`,
        [markerSlug]
      );
      syntheticPlaceId = ins.insertId;

      const list1 = await request(app).get('/api/states/west-bengal/districts/purulia/places');
      assert.equal(list1.status, 200);
      assert.equal(list1.headers['x-cache'], 'BYPASS');
      assert.ok(list1.body.data.places.some((p) => p.slug === markerSlug && p.name === 'Stage 3 Initial Name'));

      await conn.query(
        `UPDATE tourist_places SET name = 'Stage 3 Mutated Name', description = 'Fresh mutated description' WHERE id = ?`,
        [syntheticPlaceId]
      );

      const detailUpdated = await request(app)
        .get(`/api/states/west-bengal/districts/purulia/places/${markerSlug}`)
        .set('If-None-Match', '*');
      assert.equal(detailUpdated.status, 200);
      assert.equal(detailUpdated.headers['cache-control'], 'no-store');
      assert.equal(detailUpdated.headers['x-cache'], 'BYPASS');
      assert.equal(detailUpdated.body.data.place.name, 'Stage 3 Mutated Name');
      assert.equal(detailUpdated.body.data.place.description, 'Fresh mutated description');

      // Scenario B: Category & flag change (top-rated -> offbeat)
      const topBefore = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=top-rated');
      assert.ok(topBefore.body.data.places.some((p) => p.slug === markerSlug));

      await conn.query(`UPDATE tourist_places SET is_top_rated = 0, is_offbeat = 1 WHERE id = ?`, [syntheticPlaceId]);

      const topAfter = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=top-rated');
      const offAfter = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=offbeat');
      assert.equal(topAfter.body.data.places.some((p) => p.slug === markerSlug), false);
      assert.equal(offAfter.body.data.places.some((p) => p.slug === markerSlug), true);

      // Scenario C: CIMS image swap reflected immediately
      const imgUrlA = 'https://upload.wikimedia.org/wikipedia/commons/stage3-img-a.jpg';
      const imgUrlB = 'https://upload.wikimedia.org/wikipedia/commons/stage3-img-b.jpg';
      const [imgRes] = await conn.query(
        `INSERT INTO images (provider_name, original_url, display_url, license_name, status, review_status)
         VALUES ('wikimedia', ?, ?, 'CC BY-SA', 'verified', 'manual_approved')`,
        [imgUrlA, imgUrlA]
      );
      syntheticImageId = imgRes.insertId;

      const [eiRes] = await conn.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
         VALUES ('tourist_place', 36, 21, ?, ?, 'primary', 1)`,
        [syntheticPlaceId, syntheticImageId]
      );
      syntheticEiId = eiRes.insertId;

      const cimsDetailA = await request(app).get(`/api/states/west-bengal/districts/purulia/places/${markerSlug}`);
      assert.equal(cimsDetailA.body.data.place.onlineImageId, syntheticImageId);
      assert.equal(cimsDetailA.body.data.place.image, imgUrlA);
      assert.equal(cimsDetailA.body.data.place.isPlaceholder, false);

      await conn.query(`UPDATE images SET display_url = ?, original_url = ? WHERE id = ?`, [imgUrlB, imgUrlB, syntheticImageId]);

      const cimsDetailB = await request(app).get(`/api/states/west-bengal/districts/purulia/places/${markerSlug}`);
      assert.equal(cimsDetailB.body.data.place.onlineImageId, syntheticImageId);
      assert.equal(cimsDetailB.body.data.place.image, imgUrlB);
      assert.equal(cimsDetailB.headers['x-cache'], 'BYPASS');

      // Scenario D: Direct delete returns immediate 404 no-store and disappears from list
      await conn.query('DELETE FROM entity_images WHERE id = ?', [syntheticEiId]);
      syntheticEiId = null;
      await conn.query('DELETE FROM images WHERE id = ?', [syntheticImageId]);
      syntheticImageId = null;
      await conn.query('DELETE FROM tourist_places WHERE id = ?', [syntheticPlaceId]);
      syntheticPlaceId = null;

      const afterDeleteDetail = await request(app).get(`/api/states/west-bengal/districts/purulia/places/${markerSlug}`);
      assert.equal(afterDeleteDetail.status, 404);
      assert.equal(afterDeleteDetail.headers['cache-control'], 'no-store');
      assert.equal(afterDeleteDetail.headers.etag, undefined);

      const afterDeleteList = await request(app).get('/api/states/west-bengal/districts/purulia/places');
      assert.equal(afterDeleteList.body.data.places.some((p) => p.slug === markerSlug), false);

      // DB Failure behavior: no stale cache served; returns 503 with Cache-Control: no-store
      const prevQuery = isoPool.query;
      isoPool.query = async () => {
        const err = new Error('Simulated DB outage');
        err.code = 'ECONNREFUSED';
        throw err;
      };
      try {
        const failRes = await request(app).get('/api/states');
        assert.equal(failRes.status, 503);
        assert.equal(failRes.headers['cache-control'], 'no-store');
        assert.equal(failRes.headers.etag, undefined);
        assert.equal(failRes.body.code, 'SERVICE_UNAVAILABLE');
      } finally {
        isoPool.query = prevQuery;
      }
    } finally {
      if (syntheticEiId) await conn.query('DELETE FROM entity_images WHERE id = ?', [syntheticEiId]).catch(() => {});
      if (syntheticImageId) await conn.query('DELETE FROM images WHERE id = ?', [syntheticImageId]).catch(() => {});
      if (syntheticPlaceId) await conn.query('DELETE FROM tourist_places WHERE id = ?', [syntheticPlaceId]).catch(() => {});
      await conn.end();
    }
  });

  test('Group 4: ENABLE_READ_CACHE=true preserves public TTLs/ETag/304/coalescing and runtime toggle transitions work cleanly', async () => {
    // 1) Enabled mode
    process.env.ENABLE_READ_CACHE = 'true';
    readCache.setEnabled(true);

    const rMiss = await request(app).get('/api/states');
    assert.equal(rMiss.status, 200);
    assert.equal(rMiss.headers['x-cache'], 'MISS');
    assert.equal(rMiss.headers['cache-control'], 'public, max-age=60, stale-while-revalidate=300');
    assert.ok(rMiss.headers.etag);

    sqlCalls = 0;
    const rHit = await request(app).get('/api/states');
    assert.equal(rHit.status, 200);
    assert.equal(rHit.headers['x-cache'], 'HIT');
    assert.equal(sqlCalls, 0);

    const r304 = await request(app).get('/api/states').set('If-None-Match', rHit.headers.etag);
    assert.equal(r304.status, 304);

    const dMiss = await request(app).get('/api/states/west-bengal/districts/purulia/places');
    assert.equal(dMiss.headers['cache-control'], 'public, max-age=30, stale-while-revalidate=120');
    assert.ok(dMiss.headers.etag);

    // 2) Toggle OFF while cache was populated -> immediately clears cache & bypasses
    process.env.ENABLE_READ_CACHE = 'false';
    readCache.setEnabled(false);
    assert.equal(readCache.getStats().size, 0);

    sqlCalls = 0;
    const rBypass = await request(app).get('/api/states').set('If-None-Match', rHit.headers.etag);
    assert.equal(rBypass.status, 200);
    assert.equal(rBypass.headers['x-cache'], 'BYPASS');
    assert.equal(rBypass.headers['cache-control'], 'no-store');
    assert.equal(rBypass.headers.etag, undefined);
    assert.ok(sqlCalls >= 1);

    // Concurrency check with cache disabled -> zero coalescing, all DB queries execute
    sqlCalls = 0;
    const concurrentDisabled = await Promise.all(
      Array.from({ length: 10 }, () => request(app).get('/api/states'))
    );
    assert.equal(concurrentDisabled.length, 10);
    for (const r of concurrentDisabled) {
      assert.equal(r.status, 200);
      assert.equal(r.headers['x-cache'], 'BYPASS');
      assert.equal(r.headers['cache-control'], 'no-store');
    }
    assert.ok(sqlCalls >= 10, `Expected uncoalesced DB calls >= 10 when disabled, got ${sqlCalls}`);

    // 3) Toggle ON again -> restores MISS -> HIT -> 304 cleanly
    process.env.ENABLE_READ_CACHE = 'true';
    readCache.setEnabled(true);
    const reMiss = await request(app).get('/api/states');
    assert.equal(reMiss.headers['x-cache'], 'MISS');
    assert.equal(reMiss.headers['cache-control'], 'public, max-age=60, stale-while-revalidate=300');
    assert.ok(reMiss.headers.etag);

    const reHit = await request(app).get('/api/states');
    assert.equal(reHit.headers['x-cache'], 'HIT');
    const re304 = await request(app).get('/api/states').set('If-None-Match', reHit.headers.etag);
    assert.equal(re304.status, 304);
  });

  test('Group 5: Separated Public API + CIMS Worker + Gateway + RFC Intermediary Proxy end-to-end verification', async () => {
    const publicPort = 15091;
    const cimsPort = 15092;
    const gatewayPort = 15093;
    const proxyPort = 15094;

    const cimsKey = createEphemeralTestAdminKey('stage3-worker');
    const commonEnv = {
      DB_HOST,
      DB_PORT: String(DB_PORT),
      DB_USER: ISO_USER,
      DB_PASSWORD: ISO_PASS,
      DB_NAME: ISO_DB,
      NODE_ENV: 'production',
      CSP_MODE: 'enforce',
      DISABLE_CIMS_SCHEDULER: 'true',
      DISABLE_CIMS_BACKGROUND_RECOVERY: 'true',
      DISABLE_CTDMS_INVALIDATION_POLLER: 'true',
      FRONTEND_URL: `http://127.0.0.1:${gatewayPort}`,
      CIMS_FRONTEND_URL: `http://127.0.0.1:${gatewayPort}`
    };

    const pub = spawnIsolatedService(
      SERVER_ENTRY,
      {
        ...commonEnv,
        APP_ROLE: 'public_api',
        PORT: String(publicPort),
        ENABLE_READ_CACHE: 'false'
      },
      ['CIMS_DB_USER', 'CIMS_DB_PASSWORD', 'CIMS_DB_NAME', 'CIMS_ADMIN_KEY']
    );

    const worker = spawnIsolatedService(CIMS_WORKER_ENTRY, {
      ...commonEnv,
      APP_ROLE: 'cims_worker',
      CIMS_PORT: String(cimsPort),
      CIMS_DB_HOST: DB_HOST,
      CIMS_DB_PORT: String(DB_PORT),
      CIMS_DB_USER: ISO_USER,
      CIMS_DB_PASSWORD: ISO_PASS,
      CIMS_DB_NAME: ISO_DB,
      CIMS_ADMIN_KEY: cimsKey,
      ENABLE_READ_CACHE: 'false'
    });

    let gateway = null;
    let proxy = null;

    try {
      await waitForReady(`http://127.0.0.1:${publicPort}`, pub.logs);
      await waitForReady(`http://127.0.0.1:${cimsPort}`, worker.logs);

      gateway = await startGatewayServer(gatewayPort, {
        publicTarget: `http://127.0.0.1:${publicPort}`,
        cimsTarget: `http://127.0.0.1:${cimsPort}`
      });
      proxy = await startRfcIntermediaryProxy(proxyPort, `http://127.0.0.1:${gatewayPort}`);

      // Through separated gateway + RFC intermediary proxy when cache disabled:
      const gwRes = await fetch(`http://127.0.0.1:${proxyPort}/api/states/west-bengal/districts/purulia/places`, {
        headers: { 'If-None-Match': 'W/"stale-client-etag"' }
      });
      assert.equal(gwRes.status, 200);
      assert.equal(gwRes.headers.get('cache-control'), 'no-store');
      assert.equal(gwRes.headers.get('x-cache'), 'BYPASS');
      assert.equal(gwRes.headers.get('etag'), null);
      assert.equal(gwRes.headers.get('x-proxy-cache'), 'MISS');

      // Second request through RFC intermediary must NOT serve from intermediary cache because Cache-Control: no-store
      const gwRes2 = await fetch(`http://127.0.0.1:${proxyPort}/api/states/west-bengal/districts/purulia/places`);
      assert.equal(gwRes2.status, 200);
      assert.equal(gwRes2.headers.get('x-proxy-cache'), 'MISS');
      assert.equal(proxy.getStats().storedKeys, 0);
      assert.equal(proxy.getStats().proxyHits, 0);
      assert.equal(proxy.getStats().originFetches, 2);

      // Admin route routed via gateway to cims_worker remains no-store without ETag
      const adminStatus = await fetch(`http://127.0.0.1:${proxyPort}/api/admin/auth/status`);
      assert.equal(adminStatus.status, 200);
      assert.equal(adminStatus.headers.get('cache-control'), 'no-store');
      assert.equal(adminStatus.headers.get('etag'), null);
    } finally {
      if (proxy?.server) await new Promise((r) => proxy.server.close(r));
      if (gateway) await new Promise((r) => gateway.close(r));
      await stopChild(pub.child);
      await stopChild(worker.child);
    }
  });

  test('Group 6: Real CTDMS Apply/Rollback and CIMS Recovery pipelines under cache-disabled and cache-enabled modes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 's3-real-pipe-'));
    const conn = await mysql.createConnection({
      host: DB_HOST,
      port: DB_PORT,
      user: ISO_USER,
      password: ISO_PASS,
      database: ISO_DB
    });

    const synSlug = 'stage3-pipeline-dist';
    let synDistrictId = null;
    let apiProc = null;
    const createdImageIds = [];

    const writePipeManifest = (dir, districtId, spotCode, spotName) => {
      fs.mkdirSync(dir, { recursive: true });
      const spotSlug = `s3-pipe-spot-${spotCode}`;
      fs.writeFileSync(path.join(dir, 'places.json'), JSON.stringify([{
        sourceId: `west-bengal-${synSlug}-spot-${spotCode}`,
        stateSlug: 'west-bengal',
        districtSlug: synSlug,
        districtIdReference: districtId,
        name: spotName,
        slug: spotSlug,
        administrativeBlock: 'Stage3 Block',
        category: 'Scenic Peak',
        badge: 'Offbeat Discovery',
        isPopular: false,
        isOffbeat: true,
        isTopRated: false,
        ratingValue: null,
        location: 'Stage3 Block',
        description: `Real pipeline test spot ${spotName}.`,
        aboutText: 'Stage 3 CTDMS real pipeline verification spot.',
        latitude: null,
        longitude: null,
        mapQuery: spotName,
        mapUrl: `https://www.google.com/maps/search/?api=1&query=Stage3+Pipe+${spotCode}`,
        mapVerificationStatus: 'map_search_only',
        directionsEnabled: false,
        physicalAccessibility: 'unknown',
        publicAccessStatus: 'unconfirmed',
        travelAdvisoryStatus: 'none_identified',
        publicationStatus: 'publishable',
        displayOrder: 1,
        visitorInfo: { entryFeeStatus: 'unconfirmed', openingHoursStatus: 'unconfirmed' },
        transportInfo: {},
        accessibilityDetails: {},
        sourceIds: ['src_s3_1']
      }]));
      fs.writeFileSync(path.join(dir, 'acc.json'), JSON.stringify([]));
      fs.writeFileSync(path.join(dir, 'dist.json'), JSON.stringify([]));
      fs.writeFileSync(path.join(dir, 'cims.json'), JSON.stringify([]));
      fs.writeFileSync(path.join(dir, 'sources.json'), JSON.stringify([{
        id: 'src_s3_1',
        title: 'Stage 3 Real Pipeline Source',
        url: 'https://wb.gov.in',
        publisher: 'Internal QA',
        sourceType: 'official_government',
        accessedAt: '2026-12-14'
      }]));
      fs.writeFileSync(path.join(dir, 'reconcile.json'), JSON.stringify({
        districtSlug: synSlug,
        specialBoundaryResolutions: []
      }));
      const manifestPath = path.join(dir, 's3.manifest.json');
      fs.writeFileSync(manifestPath, JSON.stringify({
        manifestVersion: '1.0.0',
        stateSlug: 'west-bengal',
        districtSlug: synSlug,
        districtIdExpected: districtId,
        districtAbout: 'Stage 3 real pipeline synthetic district.',
        inputs: {
          destinations: 'places.json',
          accommodations: 'acc.json',
          distances: 'dist.json',
          imageCandidates: 'cims.json',
          sources: 'sources.json',
          reconciliationRules: 'reconcile.json'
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
      return { manifestPath, spotSlug };
    };

    try {
      assert.equal(await hasOutboxTable(conn), true);

      // Clean any prior stale district of same slug
      const [existingSyn] = await conn.query('SELECT id FROM districts WHERE slug = ?', [synSlug]);
      for (const d of existingSyn) {
        await conn.query('DELETE FROM entity_images WHERE entity_type = "tourist_place" AND place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [d.id]);
        await conn.query('DELETE FROM tourist_place_sources WHERE place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [d.id]);
        await conn.query('DELETE FROM tourist_place_accommodations WHERE place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [d.id]);
        await conn.query('DELETE FROM tourist_places WHERE district_id = ?', [d.id]);
        await conn.query('DELETE FROM districts WHERE id = ?', [d.id]);
      }

      const [[wbState]] = await conn.query("SELECT id FROM states WHERE slug = 'west-bengal'");
      assert.ok(wbState?.id, 'Expected west-bengal state row');

      const [distIns] = await conn.query(
        `INSERT INTO districts (state_id, name, slug, headquarters, about_description, display_order)
         VALUES (?, 'Stage 3 Pipeline District', ?, 'Stage3 HQ', 'Temporary isolated pipeline verification district.', 998)`,
        [wbState.id, synSlug]
      );
      synDistrictId = distIns.insertId;

      // Capture a valid pre-mutation ETag while enabled, then turn kill switch OFF
      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      const warmEmpty = await request(app).get(`/api/states/west-bengal/districts/${synSlug}/places`);
      const preMutationEtag = warmEmpty.headers.etag;
      assert.ok(preMutationEtag);

      process.env.ENABLE_READ_CACHE = 'false';
      readCache.setEnabled(false);

      // --- 6A.1: Real CTDMS Apply with ENABLE_READ_CACHE=false ---
      const dir6a = path.join(tmpDir, 'm6a');
      const art6a = path.join(tmpDir, 'art6a');
      const handoff6a = path.join(art6a, 'handoff');
      const { manifestPath: man6a, spotSlug: spotSlugA } = writePipeManifest(dir6a, synDistrictId, '6a', 'Stage3 Real CTDMS Spot');

      const planA = await generateDryRunPlan(conn, { manifestPath: man6a, targetDatabase: ISO_DB, approvedRoots: [dir6a] });
      const applyA = await applyApprovedPlan(conn, {
        manifestPath: man6a,
        plan: planA,
        approvalHash: planA.planHash,
        confirmApproval: true,
        targetDatabase: ISO_DB,
        approvedRoots: [dir6a],
        artifactDir: art6a,
        handoffDir: handoff6a,
        requireOutbox: true
      });
      assert.equal(applyA.added, 1);
      assert.equal(applyA.dbCommitted, true);
      assert.ok(applyA.operationId);

      const [applyOutbox] = await conn.query(
        'SELECT operation_type, district_slug, delivery_status FROM cache_invalidation_outbox WHERE operation_id = ?',
        [applyA.operationId]
      );
      assert.equal(applyOutbox.length, 1);
      assert.equal(applyOutbox[0].operation_type, 'ctdms_apply');
      assert.equal(applyOutbox[0].district_slug, synSlug);

      // Immediate visibility on GET with old ETag and wildcard If-None-Match -> 200 (never 304)
      const listAfterApply = await request(app)
        .get(`/api/states/west-bengal/districts/${synSlug}/places`)
        .set('If-None-Match', preMutationEtag);
      assert.equal(listAfterApply.status, 200);
      assert.equal(listAfterApply.headers['cache-control'], 'no-store');
      assert.equal(listAfterApply.headers['x-cache'], 'BYPASS');
      assert.equal(listAfterApply.headers.etag, undefined);
      assert.equal(listAfterApply.headers['last-modified'], undefined);
      assert.equal(listAfterApply.body.data.places.length, 1);
      assert.equal(listAfterApply.body.data.places[0].slug, spotSlugA);

      // --- 6A.2: Real CIMS Image Recovery/Replacement Pipeline with ENABLE_READ_CACHE=false ---
      const [[spotRowA]] = await conn.query('SELECT id FROM tourist_places WHERE district_id = ? AND slug = ?', [synDistrictId, spotSlugA]);
      const brokenUrl = 'https://upload.wikimedia.org/s3/s3-pipe-broken.jpg';
      const recoveredUrl = 'https://upload.wikimedia.org/s3/s3-pipe-recovered.jpg';

      const [priImgIns] = await conn.query(
        `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, consecutive_failures, geographic_confidence)
         VALUES ('wikimedia', 's3-pipe-broken', ?, ?, ?, 'verified', 'auto_approved', 0, 'verified_monument')`,
        [brokenUrl, brokenUrl, brokenUrl]
      );
      const [bkpImgIns] = await conn.query(
        `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, consecutive_failures, geographic_confidence)
         VALUES ('wikimedia', 's3-pipe-recovered', ?, ?, ?, 'verified', 'auto_approved', 0, 'verified_monument')`,
        [recoveredUrl, recoveredUrl, recoveredUrl]
      );
      createdImageIds.push(priImgIns.insertId, bkpImgIns.insertId);

      await conn.query(
        `INSERT INTO entity_images (entity_type, place_id, image_id, image_role, is_active) VALUES
         ('tourist_place', ?, ?, 'primary', 1),
         ('tourist_place', ?, ?, 'backup', 1)`,
        [spotRowA.id, priImgIns.insertId, spotRowA.id, bkpImgIns.insertId]
      );

      const beforeRecDetail = await request(app).get(`/api/states/west-bengal/districts/${synSlug}/places/${spotSlugA}`);
      assert.equal(beforeRecDetail.status, 200);
      assert.equal(beforeRecDetail.body.data.place.image, brokenUrl);
      assert.equal(beforeRecDetail.headers['x-cache'], 'BYPASS');

      const cimsOpA = `s3-pipe-cims-${Date.now()}`;
      const recResA = await imageRecovery.recoverEntityImage('tourist_place', spotRowA.id, priImgIns.insertId, 'Stage 3 pipeline broken image', {
        pool: isoPool,
        operationId: cimsOpA,
        handoffDir: handoff6a,
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({
            verifyUrl: async (u) => ({ isAccessible: u.includes('recovered'), status: u.includes('recovered') ? 200 : 404, responseTimeMs: 5 }),
            search: async () => []
          })
        }
      });
      assert.equal(recResA.recovered, true);
      assert.equal(recResA.promotedBackup, true);
      assert.equal(recResA.outboxCommitted, true);

      const [[cimsOutboxRow]] = await conn.query('SELECT operation_type, district_slug FROM cache_invalidation_outbox WHERE operation_id = ?', [cimsOpA]);
      assert.equal(cimsOutboxRow.operation_type, 'cims_mutation');
      assert.equal(cimsOutboxRow.district_slug, synSlug);

      const afterRecDetail = await request(app)
        .get(`/api/states/west-bengal/districts/${synSlug}/places/${spotSlugA}`)
        .set('If-None-Match', '*');
      assert.equal(afterRecDetail.status, 200);
      assert.equal(afterRecDetail.headers['cache-control'], 'no-store');
      assert.equal(afterRecDetail.headers['x-cache'], 'BYPASS');
      assert.equal(afterRecDetail.headers.etag, undefined);
      assert.equal(afterRecDetail.body.data.place.image, recoveredUrl);
      assert.equal(afterRecDetail.body.data.place.onlineImageId, bkpImgIns.insertId);

      // Clear CIMS bindings for spotA before CTDMS rollback deletes tourist_place row
      await conn.query('DELETE FROM image_replacement_history WHERE entity_type = "tourist_place" AND entity_id = ?', [spotRowA.id]);
      await conn.query('DELETE FROM entity_images WHERE entity_type = "tourist_place" AND place_id = ?', [spotRowA.id]);

      // --- 6A.3: Real CTDMS Rollback with ENABLE_READ_CACHE=false ---
      const rbArtifactA = JSON.parse(fs.readFileSync(applyA.rollbackFilePath, 'utf8'));
      const rbResA = await executeScopedRollback(conn, rbArtifactA, { handoffDir: handoff6a, requireOutbox: true });
      assert.equal(rbResA.rolledBack, true);
      assert.equal(rbResA.deletedPlaces, 1);
      assert.equal(rbResA.dbCommitted, true);

      const [rbOutbox] = await conn.query(
        'SELECT operation_type FROM cache_invalidation_outbox WHERE district_slug = ? ORDER BY id DESC LIMIT 1',
        [synSlug]
      );
      assert.equal(rbOutbox[0].operation_type, 'ctdms_rollback');

      const listAfterRollback = await request(app)
        .get(`/api/states/west-bengal/districts/${synSlug}/places`)
        .set('If-None-Match', preMutationEtag);
      assert.equal(listAfterRollback.status, 200);
      assert.equal(listAfterRollback.headers['cache-control'], 'no-store');
      assert.equal(listAfterRollback.headers['x-cache'], 'BYPASS');
      assert.equal(listAfterRollback.body.data.places.length, 0);

      const detailAfterRollback = await request(app).get(`/api/states/west-bengal/districts/${synSlug}/places/${spotSlugA}`);
      assert.equal(detailAfterRollback.status, 404);
      assert.equal(detailAfterRollback.headers['cache-control'], 'no-store');
      assert.equal(detailAfterRollback.headers.etag, undefined);

      // --- 6B: Enabled-cache mode (MISS, HIT, 304, scoped CTDMS/CIMS invalidation across separated public_api) ---
      const apiPort = 15095;
      const apiBase = `http://127.0.0.1:${apiPort}`;
      const ckptDir = path.join(tmpDir, 'api-ckpt');
      fs.mkdirSync(ckptDir, { recursive: true });
      apiProc = spawnIsolatedService(SERVER_ENTRY, {
        PORT: String(apiPort),
        NODE_ENV: 'production',
        APP_ROLE: 'public_api',
        DB_HOST,
        DB_PORT: String(DB_PORT),
        DB_USER: ISO_USER,
        DB_PASSWORD: ISO_PASS,
        DB_NAME: ISO_DB,
        FRONTEND_URL: apiBase,
        ENABLE_READ_CACHE: 'true',
        CSP_MODE: 'enforce',
        DISABLE_CIMS_SCHEDULER: 'true',
        DISABLE_CIMS_BACKGROUND_RECOVERY: 'true',
        CTDMS_INVALIDATION_DIR: ckptDir,
        CTDMS_POLL_INTERVAL_MS: '250'
      }, ['CIMS_DB_USER', 'CIMS_DB_PASSWORD', 'CIMS_DB_NAME', 'CIMS_ADMIN_KEY']);
      await waitForReady(apiBase, apiProc.logs);

      // Warm target synthetic district + unrelated Darjeeling
      const pCold = await fetch(`${apiBase}/api/states/west-bengal/districts/${synSlug}/places`);
      assert.equal(pCold.headers.get('x-cache'), 'MISS');
      const pWarm = await fetch(`${apiBase}/api/states/west-bengal/districts/${synSlug}/places`);
      assert.equal(pWarm.headers.get('x-cache'), 'HIT');
      const etag6b = pWarm.headers.get('etag');
      assert.ok(etag6b);

      const p304 = await fetch(`${apiBase}/api/states/west-bengal/districts/${synSlug}/places`, {
        headers: { 'If-None-Match': etag6b }
      });
      assert.equal(p304.status, 304);

      await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
      const darjWarm = await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
      assert.equal(darjWarm.headers.get('x-cache'), 'HIT');

      // Apply spot 6B -> scoped outbox invalidation clears synSlug cache while Darjeeling stays HIT
      const dir6b = path.join(tmpDir, 'm6b');
      const art6b = path.join(tmpDir, 'art6b');
      const handoff6b = path.join(art6b, 'handoff');
      const { manifestPath: man6b, spotSlug: spotSlugB } = writePipeManifest(dir6b, synDistrictId, '6b', 'Stage3 Enabled Spot');
      const planB = await generateDryRunPlan(conn, { manifestPath: man6b, targetDatabase: ISO_DB, approvedRoots: [dir6b] });
      const applyB = await applyApprovedPlan(conn, {
        manifestPath: man6b,
        plan: planB,
        approvalHash: planB.planHash,
        confirmApproval: true,
        targetDatabase: ISO_DB,
        approvedRoots: [dir6b],
        artifactDir: art6b,
        handoffDir: handoff6b,
        requireOutbox: true
      });
      assert.equal(applyB.added, 1);

      let applyInvalidated = false;
      const deadline1 = Date.now() + 5000;
      while (Date.now() < deadline1) {
        const probe = await fetch(`${apiBase}/api/states/west-bengal/districts/${synSlug}/places`, {
          headers: { 'If-None-Match': etag6b }
        });
        if (probe.status === 200 && probe.headers.get('x-cache') === 'MISS') {
          const body = await probe.json();
          if (body.data.places.length === 1) {
            applyInvalidated = true;
            assert.notEqual(probe.headers.get('etag'), etag6b);
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.equal(applyInvalidated, true, 'Enabled separated public_api must invalidate after CTDMS apply');

      // Warm spot 6B detail, then run CIMS recovery -> verify detail invalidation while Darjeeling stays HIT
      const [[spotRowB]] = await conn.query('SELECT id FROM tourist_places WHERE district_id = ? AND slug = ?', [synDistrictId, spotSlugB]);
      const [priB] = await conn.query(
        `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, consecutive_failures, geographic_confidence)
         VALUES ('wikimedia', 's3-6b-broken', ?, ?, ?, 'verified', 'auto_approved', 0, 'verified_monument')`,
        [brokenUrl, brokenUrl, brokenUrl]
      );
      const [bkpB] = await conn.query(
        `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, consecutive_failures, geographic_confidence)
         VALUES ('wikimedia', 's3-6b-recovered', ?, ?, ?, 'verified', 'auto_approved', 0, 'verified_monument')`,
        [recoveredUrl, recoveredUrl, recoveredUrl]
      );
      createdImageIds.push(priB.insertId, bkpB.insertId);
      await conn.query(
        `INSERT INTO entity_images (entity_type, place_id, image_id, image_role, is_active) VALUES
         ('tourist_place', ?, ?, 'primary', 1),
         ('tourist_place', ?, ?, 'backup', 1)`,
        [spotRowB.id, priB.insertId, spotRowB.id, bkpB.insertId]
      );

      await fetch(`${apiBase}/api/states/west-bengal/districts/${synSlug}/places/${spotSlugB}`);
      const warmSpotB = await fetch(`${apiBase}/api/states/west-bengal/districts/${synSlug}/places/${spotSlugB}`);
      assert.equal(warmSpotB.headers.get('x-cache'), 'HIT');
      const spotBEtag = warmSpotB.headers.get('etag');

      const cimsOpB = `s3-pipe-cims6b-${Date.now()}`;
      await imageRecovery.recoverEntityImage('tourist_place', spotRowB.id, priB.insertId, 'Stage 3 enabled recovery test', {
        pool: isoPool,
        operationId: cimsOpB,
        handoffDir: handoff6b,
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({
            verifyUrl: async (u) => ({ isAccessible: u.includes('recovered'), status: u.includes('recovered') ? 200 : 404, responseTimeMs: 5 }),
            search: async () => []
          })
        }
      });

      let cimsInvalidated = false;
      const deadline2 = Date.now() + 5000;
      while (Date.now() < deadline2) {
        const probe = await fetch(`${apiBase}/api/states/west-bengal/districts/${synSlug}/places/${spotSlugB}`, {
          headers: { 'If-None-Match': spotBEtag }
        });
        if (probe.status === 200 && probe.headers.get('x-cache') === 'MISS') {
          const body = await probe.json();
          if (body.data.place.image === recoveredUrl) {
            cimsInvalidated = true;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.equal(cimsInvalidated, true, 'Enabled separated public_api must invalidate spot detail after CIMS recovery');

      const darjStillHit = await fetch(`${apiBase}/api/states/west-bengal/districts/darjeeling/places`);
      assert.equal(darjStillHit.headers.get('x-cache'), 'HIT');

      // Clean spotB via real CTDMS rollback
      await conn.query('DELETE FROM image_replacement_history WHERE entity_type = "tourist_place" AND entity_id = ?', [spotRowB.id]);
      await conn.query('DELETE FROM entity_images WHERE entity_type = "tourist_place" AND place_id = ?', [spotRowB.id]);
      const rbArtifactB = JSON.parse(fs.readFileSync(applyB.rollbackFilePath, 'utf8'));
      const rbResB = await executeScopedRollback(conn, rbArtifactB, { handoffDir: handoff6b, requireOutbox: true });
      assert.equal(rbResB.rolledBack, true);
    } finally {
      if (apiProc?.child) await stopChild(apiProc.child);
      if (synDistrictId) {
        await conn.query('DELETE FROM image_replacement_history WHERE entity_type = "tourist_place" AND entity_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [synDistrictId]).catch(() => {});
        await conn.query('DELETE FROM entity_images WHERE entity_type = "tourist_place" AND place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [synDistrictId]).catch(() => {});
        await conn.query('DELETE FROM tourist_place_sources WHERE place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [synDistrictId]).catch(() => {});
        await conn.query('DELETE FROM tourist_place_accommodations WHERE place_id IN (SELECT id FROM tourist_places WHERE district_id = ?)', [synDistrictId]).catch(() => {});
        await conn.query('DELETE FROM tourist_places WHERE district_id = ?', [synDistrictId]).catch(() => {});
        await conn.query('DELETE FROM districts WHERE id = ?', [synDistrictId]).catch(() => {});
      }
      if (createdImageIds.length > 0) {
        const ph = createdImageIds.map(() => '?').join(',');
        await conn.query(`DELETE FROM image_jobs WHERE image_id IN (${ph})`, createdImageIds).catch(() => {});
        await conn.query(`DELETE FROM image_verification_logs WHERE image_id IN (${ph})`, createdImageIds).catch(() => {});
        await conn.query(`DELETE FROM image_replacement_history WHERE old_image_id IN (${ph}) OR new_image_id IN (${ph})`, [...createdImageIds, ...createdImageIds]).catch(() => {});
        await conn.query(`DELETE FROM entity_images WHERE image_id IN (${ph})`, createdImageIds).catch(() => {});
        await conn.query(`DELETE FROM images WHERE id IN (${ph})`, createdImageIds).catch(() => {});
      }
      await conn.query("DELETE FROM cache_invalidation_outbox WHERE district_slug = ? OR operation_id LIKE 's3-pipe-%'", [synSlug]).catch(() => {});
      await conn.end().catch(() => {});
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('Group 7: Disabling Express implicit etag preserves static asset and SPA delivery cleanly', async () => {
    // 1. Static asset from frontend/public/images/
    const svgRes = await request(app).get('/images/destination-placeholder.svg');
    assert.equal(svgRes.status, 200);
    assert.match(svgRes.headers['content-type'] || '', /image\/svg\+xml/);
    assert.ok(svgRes.headers.etag, 'express.static must still emit ETag for static assets');
    const svg304 = await request(app).get('/images/destination-placeholder.svg').set('If-None-Match', svgRes.headers.etag);
    assert.equal(svg304.status, 304);

    // 2. Built bundle asset + SPA fallback from frontend/dist
    const assetsDir = path.join(FRONTEND_DIST_DIR, 'assets');
    if (fs.existsSync(assetsDir)) {
      const jsFile = fs.readdirSync(assetsDir).find((f) => f.endsWith('.js'));
      if (jsFile) {
        const jsRes = await request(app).get(`/assets/${jsFile}`);
        assert.equal(jsRes.status, 200);
        assert.ok(jsRes.headers.etag, 'Built JS asset must retain static ETag');
        const js304 = await request(app).get(`/assets/${jsFile}`).set('If-None-Match', jsRes.headers.etag);
        assert.equal(js304.status, 304);
      }
    }

    const spaRes = await request(app).get('/west-bengal/purulia');
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.headers['content-type'] || '', /text\/html/);
    assert.ok(spaRes.text.length > 50);
    if (spaRes.headers.etag) {
      const spa304 = await request(app).get('/west-bengal/purulia').set('If-None-Match', spaRes.headers.etag);
      assert.equal(spa304.status, 304);
    }

    // Confirm /api remains strictly no-store + BYPASS under ENABLE_READ_CACHE=false
    const apiCheck = await request(app).get('/api/states').set('If-None-Match', svgRes.headers.etag);
    assert.equal(apiCheck.status, 200);
    assert.equal(apiCheck.headers['cache-control'], 'no-store');
    assert.equal(apiCheck.headers['x-cache'], 'BYPASS');
    assert.equal(apiCheck.headers.etag, undefined);
  });

  test('Group 8: CORS Vary header merging preserves Origin & Accept-Encoding across Public API and CIMS Worker', async () => {
    const parseVary = (headerVal) =>
      String(headerVal || '')
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);

    // 1. Unit check on appendVaryHeader: deduplication + wildcard preservation
    const mockHeaders = { Vary: 'Origin' };
    const mockRes = {
      getHeader: (k) => mockHeaders[k],
      setHeader: (k, v) => { mockHeaders[k] = v; }
    };
    appendVaryHeader(mockRes, 'Accept-Encoding');
    appendVaryHeader(mockRes, 'accept-encoding');
    assert.deepEqual(parseVary(mockHeaders.Vary), ['origin', 'accept-encoding']);

    mockHeaders.Vary = '*';
    appendVaryHeader(mockRes, 'Accept-Encoding');
    assert.equal(mockHeaders.Vary, '*');

    // 2. Public API across cache-disabled, cache-enabled, search, health, rejected Origin, no Origin, and OPTIONS preflight
    const allowedOrigin = 'http://localhost:3000';
    for (const modeEnabled of [false, true]) {
      process.env.ENABLE_READ_CACHE = String(modeEnabled);
      readCache.setEnabled(modeEnabled);
      readCache.clear();

      for (const ep of ['/api/states', '/api/search?q=purulia', '/api/health']) {
        const withOrigin = await request(app).get(ep).set('Origin', allowedOrigin);
        assert.equal(withOrigin.status, 200, `${ep} (cache=${modeEnabled}) with allowed Origin`);
        assert.equal(withOrigin.headers['access-control-allow-origin'], allowedOrigin);
        assert.equal(withOrigin.headers['access-control-allow-credentials'], 'true');
        const tokens = parseVary(withOrigin.headers.vary);
        assert.ok(tokens.includes('origin'), `${ep} Vary must preserve Origin: ${withOrigin.headers.vary}`);
        assert.ok(tokens.includes('accept-encoding'), `${ep} Vary must preserve Accept-Encoding: ${withOrigin.headers.vary}`);
        assert.equal(tokens.length, new Set(tokens).size, `${ep} Vary must not contain duplicates: ${withOrigin.headers.vary}`);

        const noOrigin = await request(app).get(ep);
        assert.equal(noOrigin.status, 200);
        const noOrigTokens = parseVary(noOrigin.headers.vary);
        assert.ok(noOrigTokens.includes('origin'));
        assert.ok(noOrigTokens.includes('accept-encoding'));
      }

      const preflight = await request(app)
        .options('/api/states')
        .set('Origin', allowedOrigin)
        .set('Access-Control-Request-Method', 'GET');
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers['access-control-allow-origin'], allowedOrigin);
      assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
      const preTokens = parseVary(preflight.headers.vary);
      assert.ok(preTokens.includes('origin'));
      assert.ok(preTokens.includes('accept-encoding'));

      const rejected = await request(app)
        .get('/api/states')
        .set('Origin', 'https://evil-attacker.example');
      assert.equal(rejected.status, 403);
      assert.equal(rejected.headers['cache-control'], 'no-store');
      assert.equal(rejected.headers['access-control-allow-origin'], undefined);
    }

    // 3. Separated CIMS Worker CORS & Vary preservation
    const prevFrontendUrl = process.env.FRONTEND_URL;
    const prevCimsFrontendUrl = process.env.CIMS_FRONTEND_URL;
    process.env.FRONTEND_URL = allowedOrigin;
    process.env.CIMS_FRONTEND_URL = allowedOrigin;
    try {
      const cimsApp = createCimsWorkerApp();
      const cimsStatus = await request(cimsApp).get('/api/admin/auth/status').set('Origin', allowedOrigin);
      assert.equal(cimsStatus.status, 200);
      assert.equal(cimsStatus.headers['cache-control'], 'no-store');
      assert.equal(cimsStatus.headers['access-control-allow-origin'], allowedOrigin);
      assert.equal(cimsStatus.headers['access-control-allow-credentials'], 'true');
      const cimsTokens = parseVary(cimsStatus.headers.vary);
      assert.ok(cimsTokens.includes('origin'));
      assert.ok(cimsTokens.includes('accept-encoding'));
      assert.equal(cimsTokens.length, new Set(cimsTokens).size);

      const cimsPreflight = await request(cimsApp)
        .options('/api/admin/images')
        .set('Origin', allowedOrigin)
        .set('Access-Control-Request-Method', 'POST');
      assert.equal(cimsPreflight.status, 204);
      assert.equal(cimsPreflight.headers['access-control-allow-origin'], allowedOrigin);
      assert.ok(parseVary(cimsPreflight.headers.vary).includes('origin'));

      const cimsRejected = await request(cimsApp)
        .get('/api/admin/auth/status')
        .set('Origin', 'https://evil-attacker.example');
      assert.equal(cimsRejected.status, 403);
      assert.equal(cimsRejected.headers['cache-control'], 'no-store');
    } finally {
      if (prevFrontendUrl === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = prevFrontendUrl;
      if (prevCimsFrontendUrl === undefined) delete process.env.CIMS_FRONTEND_URL;
      else process.env.CIMS_FRONTEND_URL = prevCimsFrontendUrl;
    }
  });

  test('Group 9: Deterministic barrier tests prove kill-switch race protection across ON->OFF, coalescing, ON->OFF->ON, OFF->ON, and Search', async () => {
    const createBarrier = () => {
      let release;
      const promise = new Promise((resolve) => { release = resolve; });
      return { promise, release };
    };

    const parseVary = (headerVal) =>
      String(headerVal || '')
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);

    // Seed a warm ETag first for conditional request testing during race transitions
    process.env.ENABLE_READ_CACHE = 'true';
    readCache.setEnabled(true);
    const seedWarm = await request(app).get('/api/states');
    const validOldEtag = seedWarm.headers.etag;
    assert.ok(validOldEtag);
    readCache.clear();

    const origGetAll = StateModel.getAll;
    const origGetBySlug = StateModel.getBySlug;
    const origSearch = SearchModel.search;

    try {
      // Scenario 9A: Cache enabled -> request starts -> cache disabled mid-flight -> loader finishes (200)
      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      readCache.clear();

      let entered9a = createBarrier();
      let release9a = createBarrier();
      StateModel.getAll = async (type) => {
        const rows = await origGetAll.call(StateModel, type);
        entered9a.release();
        await release9a.promise;
        return rows;
      };

      const p9a = request(app)
        .get('/api/states')
        .set('Origin', 'http://localhost:3000')
        .set('If-None-Match', validOldEtag)
        .then((r) => r);
      await entered9a.promise;

      // Toggle kill switch OFF while loader is suspended
      process.env.ENABLE_READ_CACHE = 'false';
      readCache.setEnabled(false);
      release9a.release();

      const res9a = await p9a;
      assert.equal(res9a.status, 200);
      assert.equal(res9a.headers['cache-control'], 'no-store');
      assert.equal(res9a.headers['x-cache'], 'BYPASS');
      assert.equal(res9a.headers.etag, undefined);
      assert.equal(res9a.headers['last-modified'], undefined);
      assert.ok(parseVary(res9a.headers.vary).includes('origin'));
      assert.ok(parseVary(res9a.headers.vary).includes('accept-encoding'));
      assert.equal(readCache.getStats().size, 0);

      // Scenario 9B: Multiple coalesced requests during ON -> OFF transition (with wildcard & old ETags)
      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      readCache.clear();

      let entered9b = createBarrier();
      let release9b = createBarrier();
      let loaderCount9b = 0;
      StateModel.getAll = async (type) => {
        loaderCount9b += 1;
        const rows = await origGetAll.call(StateModel, type);
        entered9b.release();
        await release9b.promise;
        return rows;
      };

      const coalescedReqs = [
        request(app).get('/api/states').set('If-None-Match', validOldEtag).then((r) => r),
        request(app).get('/api/states').set('If-None-Match', '*').then((r) => r),
        request(app).get('/api/states').set('If-Modified-Since', 'Wed, 21 Oct 2099 07:28:00 GMT').then((r) => r),
        request(app).get('/api/states').then((r) => r)
      ];
      await entered9b.promise;

      process.env.ENABLE_READ_CACHE = 'false';
      readCache.setEnabled(false);
      release9b.release();

      const coalescedResults = await Promise.all(coalescedReqs);
      assert.equal(loaderCount9b, 1, 'Expected concurrent callers to share one in-flight loader before disable');
      for (const r of coalescedResults) {
        assert.equal(r.status, 200);
        assert.equal(r.headers['cache-control'], 'no-store');
        assert.equal(r.headers['x-cache'], 'BYPASS');
        assert.equal(r.headers.etag, undefined);
        assert.equal(r.headers['last-modified'], undefined);
      }
      assert.equal(readCache.getStats().size, 0);

      // Scenario 9C: ON -> OFF -> ON before original loader completes (no stale cache repopulation & BYPASS headers)
      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      readCache.clear();

      let entered9c = createBarrier();
      let release9c = createBarrier();
      StateModel.getAll = async (type) => {
        const rows = await origGetAll.call(StateModel, type);
        entered9c.release();
        await release9c.promise;
        return rows;
      };

      const p9c = request(app).get('/api/states').set('If-None-Match', validOldEtag).then((r) => r);
      await entered9c.promise;

      // Cross disable AND re-enable before loader finishes
      process.env.ENABLE_READ_CACHE = 'false';
      readCache.setEnabled(false);
      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      release9c.release();

      const res9c = await p9c;
      assert.equal(res9c.status, 200);
      assert.equal(res9c.headers['cache-control'], 'no-store');
      assert.equal(res9c.headers['x-cache'], 'BYPASS');
      assert.equal(res9c.headers.etag, undefined);
      assert.equal(res9c.headers['last-modified'], undefined);
      assert.equal(readCache.getStats().size, 0, 'Pre-transition in-flight load must not repopulate re-enabled cache');

      // Scenario 9D: OFF -> ON before loader completes (started disabled must emit BYPASS & not populate)
      process.env.ENABLE_READ_CACHE = 'false';
      readCache.setEnabled(false);
      readCache.clear();

      let entered9d = createBarrier();
      let release9d = createBarrier();
      StateModel.getAll = async (type) => {
        const rows = await origGetAll.call(StateModel, type);
        entered9d.release();
        await release9d.promise;
        return rows;
      };

      const p9d = request(app).get('/api/states').set('If-None-Match', '*').then((r) => r);
      await entered9d.promise;

      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      release9d.release();

      const res9d = await p9d;
      assert.equal(res9d.status, 200);
      assert.equal(res9d.headers['cache-control'], 'no-store');
      assert.equal(res9d.headers['x-cache'], 'BYPASS');
      assert.equal(res9d.headers.etag, undefined);
      assert.equal(readCache.getStats().size, 0, 'OFF->ON load must not populate cache');

      // Scenario 9E: Missing 404 resource crossing ON -> OFF transition
      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      let entered9e = createBarrier();
      let release9e = createBarrier();
      StateModel.getBySlug = async () => {
        entered9e.release();
        await release9e.promise;
        return null;
      };

      const p9e = request(app).get('/api/states/missing-stage3-race-state').then((r) => r);
      await entered9e.promise;
      process.env.ENABLE_READ_CACHE = 'false';
      readCache.setEnabled(false);
      release9e.release();

      const res9e = await p9e;
      assert.equal(res9e.status, 404);
      assert.equal(res9e.headers['cache-control'], 'no-store');
      assert.equal(res9e.headers['x-cache'], 'BYPASS');
      assert.equal(res9e.headers.etag, undefined);

      // Scenario 9F: Search endpoint during ON -> OFF -> ON transition stays non-cacheable with BYPASS
      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      let entered9f = createBarrier();
      let release9f = createBarrier();
      SearchModel.search = async (q, lim) => {
        const res = await origSearch.call(SearchModel, q, lim);
        entered9f.release();
        await release9f.promise;
        return res;
      };

      const p9f = request(app)
        .get('/api/search?q=purulia')
        .set('Origin', 'http://localhost:3000')
        .set('If-None-Match', '*')
        .then((r) => r);
      await entered9f.promise;
      process.env.ENABLE_READ_CACHE = 'false';
      readCache.setEnabled(false);
      process.env.ENABLE_READ_CACHE = 'true';
      readCache.setEnabled(true);
      release9f.release();

      const res9f = await p9f;
      assert.equal(res9f.status, 200);
      assert.equal(res9f.headers['cache-control'], 'no-store');
      assert.equal(res9f.headers['x-cache'], 'BYPASS');
      assert.equal(res9f.headers.etag, undefined);
      assert.ok(parseVary(res9f.headers.vary).includes('origin'));
      assert.ok(parseVary(res9f.headers.vary).includes('accept-encoding'));

      // Scenario 9G: Once runtime configuration binds setEnabled(bool), direct process.env mutations cannot bypass epoch governance
      readCache.setEnabled(true);
      const lockedEpoch = readCache.getKillSwitchEpoch();
      process.env.ENABLE_READ_CACHE = 'false';
      assert.equal(readCache.isEnabled(), true);
      assert.equal(readCache.getKillSwitchEpoch(), lockedEpoch);
      readCache.setEnabled(false);
      assert.equal(readCache.isEnabled(), false);
      assert.equal(readCache.getKillSwitchEpoch(), lockedEpoch + 1);
    } finally {
      StateModel.getAll = origGetAll;
      StateModel.getBySlug = origGetBySlug;
      SearchModel.search = origSearch;
      process.env.ENABLE_READ_CACHE = 'false';
      readCache.setEnabled(false);
      readCache.clear();
    }
  });

  test('Group 10: Isolated test runner fails closed before DB or app initialization when PHASE5_TEST_DB_PASSWORD is missing or empty', async () => {
    const selfTestPath = fs.existsSync(path.resolve('backend/tests/integration/httpCacheKillSwitch.test.js'))
      ? path.resolve('backend/tests/integration/httpCacheKillSwitch.test.js')
      : path.resolve('tests/integration/httpCacheKillSwitch.test.js');

    for (const badVal of [undefined, '', '   ']) {
      const envCopy = { ...process.env };
      if (badVal === undefined) {
        delete envCopy.PHASE5_TEST_DB_PASSWORD;
      } else {
        envCopy.PHASE5_TEST_DB_PASSWORD = badVal;
      }

      const outcome = await new Promise((resolve) => {
        const child = spawn(process.execPath, [selfTestPath], {
          env: envCopy,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        let out = '';
        let err = '';
        child.stdout.on('data', (d) => { out += d.toString(); });
        child.stderr.on('data', (d) => { err += d.toString(); });
        child.once('exit', (code) => resolve({ code, out, err }));
      });

      assert.notEqual(outcome.code, 0, `Expected non-zero exit when PHASE5_TEST_DB_PASSWORD=${JSON.stringify(badVal)}`);
      assert.match(outcome.err, /PHASE5_ISOLATED_TEST_CONFIG_ERROR/);
    }

    const { assertIsolatedDbTarget, requireIsolatedTestPassword } = await import('../helpers/isolatedTestEnv.js');
    const { resolveIsolatedPhase4Password } = await import('../../src/ctdms/dbSafety.js');

    assert.throws(() => assertIsolatedDbTarget('explore_india', 'phase5_test_user'), /ISOLATED_TEST_CONFIG_ERROR/);
    assert.throws(() => assertIsolatedDbTarget('explore_india_phase5_test', 'root'), /ISOLATED_TEST_CONFIG_ERROR/);

    const prevCims = process.env.CIMS_TEST_DB_PASSWORD;
    const prevP4 = process.env.CTDMS_PHASE4_DB_PASSWORD;
    try {
      delete process.env.CIMS_TEST_DB_PASSWORD;
      assert.throws(
        () => requireIsolatedTestPassword('CIMS_TEST_DB_PASSWORD', { expectedDb: 'explore_india_cims_test', expectedUser: 'cims_test_user', errorPrefix: 'CIMS_ISOLATED_TEST_CONFIG_ERROR' }),
        /CIMS_ISOLATED_TEST_CONFIG_ERROR/
      );
      delete process.env.CTDMS_PHASE4_DB_PASSWORD;
      assert.throws(() => resolveIsolatedPhase4Password(), /CTDMS_PHASE4_CONFIG_ERROR/);
    } finally {
      if (prevCims === undefined) delete process.env.CIMS_TEST_DB_PASSWORD;
      else process.env.CIMS_TEST_DB_PASSWORD = prevCims;
      if (prevP4 === undefined) delete process.env.CTDMS_PHASE4_DB_PASSWORD;
      else process.env.CTDMS_PHASE4_DB_PASSWORD = prevP4;
    }
  });

  test('Integrity: Isolated database counts remain untouched after Stage 3 tests', async () => {
    const [[afterSnap]] = await isoPool.query(
      `SELECT
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_ei`
    );
    assert.deepEqual(afterSnap, baselineSnapshot);
  });
});
