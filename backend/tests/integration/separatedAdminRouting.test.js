import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

const ISO_DB = 'explore_india_phase5_test';
const ISO_USER = 'phase5_test_user';
const ISO_PASS = process.env.PHASE5_TEST_DB_PASSWORD || 'phase5_isolated_test_pass_2026!';

const ENV_FILE_PATH = path.resolve('backend/.env');
const ALT_ENV_PATH = path.resolve('.env');
const rawEnvCfg = fs.existsSync(ENV_FILE_PATH)
  ? dotenv.parse(fs.readFileSync(ENV_FILE_PATH))
  : fs.existsSync(ALT_ENV_PATH)
    ? dotenv.parse(fs.readFileSync(ALT_ENV_PATH))
    : {};

const DB_HOST = '127.0.0.1';
const DB_PORT = Number(rawEnvCfg.DB_PORT || process.env.DB_PORT || 3306);

process.env.DB_HOST = DB_HOST;
process.env.DB_PORT = String(DB_PORT);
process.env.DB_USER = ISO_USER;
process.env.DB_PASSWORD = ISO_PASS;
process.env.DB_NAME = ISO_DB;
process.env.NODE_ENV = 'test';
process.env.ENABLE_READ_CACHE = 'true';
process.env.CSP_MODE = 'enforce';
process.env.DISABLE_CIMS_SCHEDULER = 'true';
process.env.DISABLE_CIMS_BACKGROUND_RECOVERY = 'true';

const [
  { default: imageService },
  { default: imageVerifier },
  { default: imageRecovery },
  { flushPendingOutbox, hasOutboxTable },
  { createAdminSessionToken, ADMIN_SESSION_COOKIE }
] = await Promise.all([
  import('../../src/services/images/imageService.js'),
  import('../../src/services/images/imageVerifier.js'),
  import('../../src/services/images/imageRecovery.js'),
  import('../../src/cache/invalidationOutbox.js'),
  import('../../src/middleware/adminAuth.js')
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
  for (const k of stripEnvKeys) {
    delete cleanEnv[k];
  }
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

function startSameOriginGateway({ port, getPublicPort, getCimsPort, distDir }) {
  const server = http.createServer((req, res) => {
    const reqUrl = req.url || '/';
    const urlPath = reqUrl.split('?')[0];

    // Strict routing precedence: /api/admin -> cims_worker; /api -> public_api; else SPA static/fallback
    let targetPort = null;
    if (urlPath === '/api/admin' || urlPath.startsWith('/api/admin/')) {
      targetPort = typeof getCimsPort === 'function' ? getCimsPort() : getCimsPort;
    } else if (urlPath === '/api' || urlPath.startsWith('/api/')) {
      targetPort = typeof getPublicPort === 'function' ? getPublicPort() : getPublicPort;
    }

    if (targetPort !== null) {
      const headers = { ...req.headers };
      delete headers['x-forwarded-host'];
      headers.host = `127.0.0.1:${targetPort}`;
      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: targetPort,
          path: reqUrl,
          method: req.method,
          headers
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
        }
        res.end(JSON.stringify({ success: false, code: 'UPSTREAM_UNAVAILABLE', message: 'Upstream service unavailable' }));
      });
      req.pipe(proxyReq);
      return;
    }

    // Serve built static SPA dist or delegate HTML fallback
    const safeRel = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
    const staticCandidate = path.join(distDir, safeRel === '/' ? 'index.html' : safeRel);
    if (fs.existsSync(staticCandidate) && fs.statSync(staticCandidate).isFile()) {
      const ext = path.extname(staticCandidate).toLowerCase();
      const mimeMap = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.ico': 'image/x-icon',
        '.json': 'application/json'
      };
      res.writeHead(200, { 'Content-Type': mimeMap[ext] || 'application/octet-stream' });
      fs.createReadStream(staticCandidate).pipe(res);
      return;
    }

    const indexPath = path.join(distDir, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(indexPath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server));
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
      // try next
    }
  }
  throw new Error('Unable to acquire isolated test-admin MySQL connection to provision Stage 2 restricted users.');
}

async function provisionStage2Users(adminConn) {
  const defs = [
    { user: 'p5_s2_api', pass: 'S2_ApiRuntime_2026!', role: 'api' },
    { user: 'p5_s2_cims', pass: 'S2_CimsAdmin_2026!', role: 'cims' }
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

async function dropStage2Users(adminConn) {
  for (const u of ['p5_s2_api', 'p5_s2_cims']) {
    await adminConn.query(`DROP USER IF EXISTS '${u}'@'127.0.0.1'`).catch(() => {});
  }
  await adminConn.query('FLUSH PRIVILEGES').catch(() => {});
}

describe('CTDMS Phase 5 Stage 2 — Separated Admin Routing & Security Verification (Isolated DB)', () => {
  let isoConn;
  let adminConn;
  let tmpDir;
  let restrictedCreds;
  let wbStateId;
  let puruliaDistrictId;
  const createdPlaceIds = [];
  const createdImageIds = [];

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p5-stage2-routing-'));
    isoConn = await mysql.createConnection({
      host: DB_HOST,
      port: DB_PORT,
      user: ISO_USER,
      password: ISO_PASS,
      database: ISO_DB
    });
    const [[dbCheck]] = await isoConn.query('SELECT DATABASE() AS db');
    assert.equal(dbCheck.db, ISO_DB);
    assert.equal(await hasOutboxTable(isoConn), true);

    const [[wbRow]] = await isoConn.query("SELECT id FROM states WHERE slug = 'west-bengal' LIMIT 1");
    const [[puruliaRow]] = await isoConn.query("SELECT id FROM districts WHERE slug = 'purulia' LIMIT 1");
    wbStateId = wbRow.id;
    puruliaDistrictId = puruliaRow.id;

    // Clean any leftover synthetic Stage 2 fixtures from prior aborted runs
    await isoConn.query("DELETE FROM cache_invalidation_outbox WHERE operation_id LIKE 's2-%' OR payload_json LIKE '%s2-probe-%'").catch(() => {});
    const [stalePlaces] = await isoConn.query("SELECT id FROM tourist_places WHERE slug LIKE 's2-probe-%'");
    if (stalePlaces.length > 0) {
      const ph = stalePlaces.map(() => '?').join(',');
      const ids = stalePlaces.map((r) => r.id);
      await isoConn.query(`DELETE FROM image_replacement_history WHERE entity_type = 'tourist_place' AND entity_id IN (${ph})`, ids).catch(() => {});
      await isoConn.query(`DELETE FROM entity_images WHERE entity_type = 'tourist_place' AND place_id IN (${ph})`, ids).catch(() => {});
      await isoConn.query(`DELETE FROM tourist_places WHERE id IN (${ph})`, ids).catch(() => {});
    }
    const [staleImgs] = await isoConn.query("SELECT id FROM images WHERE provider_image_id LIKE 's2-img-%'");
    if (staleImgs.length > 0) {
      const ih = staleImgs.map(() => '?').join(',');
      const iIds = staleImgs.map((r) => r.id);
      await isoConn.query(`DELETE FROM image_jobs WHERE image_id IN (${ih})`, iIds).catch(() => {});
      await isoConn.query(`DELETE FROM image_verification_logs WHERE image_id IN (${ih})`, iIds).catch(() => {});
      await isoConn.query(`DELETE FROM entity_images WHERE image_id IN (${ih})`, iIds).catch(() => {});
      await isoConn.query(`DELETE FROM images WHERE id IN (${ih})`, iIds).catch(() => {});
    }

    adminConn = await getAdminConnectionForTest();
    restrictedCreds = await provisionStage2Users(adminConn);
  });

  after(async () => {
    try {
      await isoConn.query("DELETE FROM cache_invalidation_outbox WHERE operation_id LIKE 's2-%' OR payload_json LIKE '%s2-probe-%'").catch(() => {});
      if (createdPlaceIds.length > 0) {
        const ph = createdPlaceIds.map(() => '?').join(',');
        await isoConn.query(`DELETE FROM image_replacement_history WHERE entity_type = 'tourist_place' AND entity_id IN (${ph})`, createdPlaceIds).catch(() => {});
        await isoConn.query(`DELETE FROM entity_images WHERE entity_type = 'tourist_place' AND place_id IN (${ph})`, createdPlaceIds).catch(() => {});
        await isoConn.query(`DELETE FROM tourist_places WHERE id IN (${ph})`, createdPlaceIds).catch(() => {});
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
        await dropStage2Users(adminConn);
        await adminConn.end().catch(() => {});
      }
      await isoConn?.end().catch(() => {});
      if (tmpDir && fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup failures
    }
  });

  async function seedProbePlace(suffix) {
    const [pRes] = await isoConn.query(
      `INSERT INTO tourist_places (
         state_id, district_id, name, slug, category, location,
         description, publication_status, map_verification_status, directions_enabled, display_order
       ) VALUES (?, ?, ?, ?, 'Scenic Peak', 'Purulia', 'Stage 2 probe', 'publishable', 'map_search_only', 0, 999)`,
      [wbStateId, puruliaDistrictId, `Stage2 Probe ${suffix}`, `s2-probe-${suffix}`]
    );
    const placeId = pRes.insertId;
    createdPlaceIds.push(placeId);

    // Points to localhost HTTP or unreachable URL handled cleanly on verify; or reuse valid https test fixture URL
    const imgUrl = `https://upload.wikimedia.org/s2/${suffix}.jpg`;
    const [iRes] = await isoConn.query(
      `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, status, review_status, consecutive_failures, geographic_confidence)
       VALUES ('wikimedia', ?, ?, ?, ?, 'verified', 'auto_approved', 0, 'verified_monument')`,
      [`s2-img-${suffix}`, imgUrl, imgUrl, imgUrl]
    );
    createdImageIds.push(iRes.insertId);
    await isoConn.query(
      `INSERT INTO entity_images (entity_type, place_id, image_id, image_role, is_active) VALUES ('tourist_place', ?, ?, 'primary', TRUE)`,
      [placeId, iRes.insertId]
    );
    return { placeId, placeSlug: `s2-probe-${suffix}`, imageId: iRes.insertId };
  }

  test('Stage 2C: Auth, session cookies (dev/prod), CSRF, origin, proxy-spoofing, rate-limit, and no-store cache enforcement across separated gateway', async () => {
    const gatewayPort = 15070;
    const pubPort = 15071;
    const cimsPort = 15072;
    const gatewayBase = `http://127.0.0.1:${gatewayPort}`;
    const pubBase = `http://127.0.0.1:${pubPort}`;
    const cimsBase = `http://127.0.0.1:${cimsPort}`;
    const adminSecret = 's2-gateway-admin-key-2026';
    const handoffDir = path.join(tmpDir, 's2c-handoff');
    fs.mkdirSync(handoffDir, { recursive: true });

    const probe = await seedProbePlace('sec-check');

    let pubProc = spawnIsolatedService(
      SERVER_ENTRY,
      {
        PORT: String(pubPort),
        NODE_ENV: 'production',
        APP_ROLE: 'public_api',
        DB_HOST,
        DB_PORT: String(DB_PORT),
        DB_USER: restrictedCreds.api.user,
        DB_PASSWORD: restrictedCreds.api.pass,
        DB_NAME: ISO_DB,
        FRONTEND_URL: gatewayBase,
        ENABLE_READ_CACHE: 'true',
        CSP_MODE: 'enforce',
        CTDMS_INVALIDATION_DIR: handoffDir
      },
      ['CIMS_DB_HOST', 'CIMS_DB_PORT', 'CIMS_DB_USER', 'CIMS_DB_PASSWORD', 'CIMS_DB_NAME', 'CIMS_ADMIN_KEY']
    );

    let cimsProc = spawnIsolatedService(CIMS_WORKER_ENTRY, {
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
      CIMS_ADMIN_KEY: adminSecret,
      FRONTEND_URL: gatewayBase,
      CIMS_FRONTEND_URL: gatewayBase,
      CSP_MODE: 'enforce',
      CTDMS_INVALIDATION_DIR: handoffDir
    });

    const gateway = await startSameOriginGateway({
      port: gatewayPort,
      getPublicPort: () => pubPort,
      getCimsPort: () => cimsPort,
      distDir: FRONTEND_DIST_DIR
    });

    try {
      await waitForReady(pubBase, pubProc.logs);
      await waitForReady(cimsBase, cimsProc.logs);

      // 1-2. Admin HTML loads and unauthenticated /api/admin/images rejects with no-store
      const htmlRes = await fetch(`${gatewayBase}/admin/images`);
      assert.equal(htmlRes.status, 200);
      assert.match(await htmlRes.text(), /<!doctype html/i);

      for (const p of ['/api/admin/images', '/api/admin/images/overview', '/api/admin/images/filters']) {
        const unauth = await fetch(`${gatewayBase}${p}`);
        assert.equal(unauth.status, 403);
        assert.match(unauth.headers.get('cache-control') || '', /no-store/);
      }

      const statusPre = await fetch(`${gatewayBase}/api/admin/auth/status`);
      assert.equal(statusPre.status, 200);
      assert.match(statusPre.headers.get('cache-control') || '', /no-store/);
      assert.deepEqual(await statusPre.json(), { success: true, authRequired: true, authenticated: false });

      // 3 & 10 & 17. Invalid login & cross-origin/spoofed proxy forwarding rejected
      const badOriginLogin = await fetch(`${gatewayBase}/api/admin/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil-attacker.example',
          'X-Forwarded-Host': 'evil-attacker.example',
          'X-Forwarded-For': '203.0.113.55'
        },
        body: JSON.stringify({ adminKey: adminSecret })
      });
      assert.equal(badOriginLogin.status, 403);

      const badKeyLogin = await fetch(`${gatewayBase}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: gatewayBase },
        body: JSON.stringify({ adminKey: 'wrong-key' })
      });
      assert.equal(badKeyLogin.status, 403);

      // 4-6. Valid login issues HttpOnly, SameSite=Strict, Path=/api/admin, Secure cookie in production
      const goodLogin = await fetch(`${gatewayBase}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: gatewayBase },
        body: JSON.stringify({ adminKey: adminSecret })
      });
      assert.equal(goodLogin.status, 200);
      assert.match(goodLogin.headers.get('cache-control') || '', /no-store/);
      const setCookie = goodLogin.headers.get('set-cookie') || '';
      assert.match(setCookie, new RegExp(`${ADMIN_SESSION_COOKIE}=`));
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Strict/i);
      assert.match(setCookie, /Path=\/api\/admin/i);
      assert.match(setCookie, /Secure/i);
      const cookiePair = setCookie.split(';')[0];
      const loginJson = await goodLogin.json();
      assert.ok(loginJson.csrfToken);

      // Verify cookie-authenticated admin GET + no-store cache headers
      const listRes = await fetch(`${gatewayBase}/api/admin/images?limit=5`, {
        headers: { Cookie: cookiePair }
      });
      assert.equal(listRes.status, 200);
      assert.match(listRes.headers.get('cache-control') || '', /no-store/);
      assert.equal((await listRes.json()).success, true);

      // 7-10 & 12. CSRF missing, invalid, cross-origin, expired/forged cookie rejected
      const noCsrf = await fetch(`${gatewayBase}/api/admin/images/${probe.imageId}/verify`, {
        method: 'POST',
        headers: { Cookie: cookiePair, Origin: gatewayBase }
      });
      assert.equal(noCsrf.status, 403);

      const badCsrf = await fetch(`${gatewayBase}/api/admin/images/${probe.imageId}/verify`, {
        method: 'POST',
        headers: { Cookie: cookiePair, Origin: gatewayBase, 'x-csrf-token': 'forged-csrf-token' }
      });
      assert.equal(badCsrf.status, 403);

      const crossOriginPost = await fetch(`${gatewayBase}/api/admin/images/${probe.imageId}/verify`, {
        method: 'POST',
        headers: { Cookie: cookiePair, Origin: 'https://evil-attacker.example', 'x-csrf-token': loginJson.csrfToken }
      });
      assert.equal(crossOriginPost.status, 403);

      const expiredCookie = `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(createAdminSessionToken(adminSecret, -10000))}`;
      const expiredRes = await fetch(`${gatewayBase}/api/admin/images`, {
        headers: { Cookie: expiredCookie }
      });
      assert.equal(expiredRes.status, 403);

      // 11. Logout revokes session server-side & clears cookie
      const logoutRes = await fetch(`${gatewayBase}/api/admin/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookiePair, Origin: gatewayBase, 'x-csrf-token': loginJson.csrfToken }
      });
      assert.equal(logoutRes.status, 200);
      assert.match(logoutRes.headers.get('set-cookie') || '', /Max-Age=0/i);

      const afterLogout = await fetch(`${gatewayBase}/api/admin/images`, {
        headers: { Cookie: cookiePair }
      });
      assert.equal(afterLogout.status, 403);

      // 13. Direct Public API /api/admin/* remains hard-blocked (503) & has no CIMS DB access
      const directPubAdmin = await fetch(`${pubBase}/api/admin/auth/status`);
      assert.equal(directPubAdmin.status, 503);
      assert.equal((await directPubAdmin.json()).code, 'CIMS_SEPARATED_PROCESS_REQUIRED');

      const directPubLogout = await fetch(`${pubBase}/api/admin/auth/logout`, { method: 'POST' });
      assert.equal(directPubLogout.status, 503);

      // 16 & 17. Rate limiter enforced on repeated invalid logins despite spoofed X-Forwarded-For headers
      let got429 = false;
      for (let i = 0; i < 6; i += 1) {
        const r = await fetch(`${gatewayBase}/api/admin/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: gatewayBase,
            'X-Forwarded-For': `198.51.100.${10 + i}`
          },
          body: JSON.stringify({ adminKey: 'bad-attempt' })
        });
        if (r.status === 429) {
          got429 = true;
          break;
        }
      }
      assert.equal(got429, true, 'Admin login rate limiter must trigger 429 even with rotating X-Forwarded-For');

      // 14 & 15. Verify live restricted DB privilege boundaries
      const apiDb = await mysql.createConnection({
        host: DB_HOST, port: DB_PORT, user: restrictedCreds.api.user, password: restrictedCreds.api.pass, database: ISO_DB
      });
      const cimsDb = await mysql.createConnection({
        host: DB_HOST, port: DB_PORT, user: restrictedCreds.cims.user, password: restrictedCreds.cims.pass, database: ISO_DB
      });
      try {
        await assert.rejects(() => apiDb.query('UPDATE images SET status = "verified" WHERE id = ?', [probe.imageId]), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
        await assert.rejects(() => apiDb.query('INSERT INTO cache_invalidation_outbox VALUES ()'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
        await assert.rejects(() => cimsDb.query('UPDATE tourist_places SET name = "x" WHERE id = ?', [probe.placeId]), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
        await assert.rejects(() => cimsDb.query('DROP TABLE image_jobs'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
        await assert.rejects(() => cimsDb.query('SELECT COUNT(*) FROM explore_india.states'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
      } finally {
        await apiDb.end();
        await cimsDb.end();
      }
    } finally {
      gateway.closeAllConnections?.();
      gateway.close();
      await stopNodeService(pubProc.child);
      await stopNodeService(cimsProc.child);
    }
  });

  test('Stage 2D: Failure reporting queue, fault degradation (CIMS down, Public down, misconfigured proxy), and worker restart recovery', async () => {
    const gatewayPort = 15073;
    const pubPort = 15074;
    const cimsPort = 15075;
    const gatewayBase = `http://127.0.0.1:${gatewayPort}`;
    const pubBase = `http://127.0.0.1:${pubPort}`;
    const cimsBase = `http://127.0.0.1:${cimsPort}`;
    const handoffDir = path.join(tmpDir, 's2d-handoff');
    fs.mkdirSync(handoffDir, { recursive: true });

    const probe = await seedProbePlace('degrade-queue');

    let currentPubPort = pubPort;
    let currentCimsPort = cimsPort;

    const pubProc = spawnIsolatedService(
      SERVER_ENTRY,
      {
        PORT: String(pubPort),
        NODE_ENV: 'development',
        APP_ROLE: 'public_api',
        DB_HOST,
        DB_PORT: String(DB_PORT),
        DB_USER: restrictedCreds.api.user,
        DB_PASSWORD: restrictedCreds.api.pass,
        DB_NAME: ISO_DB,
        FRONTEND_URL: gatewayBase,
        ENABLE_READ_CACHE: 'true',
        CSP_MODE: 'report-only',
        CTDMS_INVALIDATION_DIR: handoffDir,
        CTDMS_POLL_INTERVAL_MS: '200'
      },
      ['CIMS_DB_HOST', 'CIMS_DB_PORT', 'CIMS_DB_USER', 'CIMS_DB_PASSWORD', 'CIMS_DB_NAME', 'CIMS_ADMIN_KEY']
    );

    let cimsProc = spawnIsolatedService(CIMS_WORKER_ENTRY, {
      CIMS_PORT: String(cimsPort),
      NODE_ENV: 'development',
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
      CIMS_ADMIN_KEY: 's2d-secret-2026',
      FRONTEND_URL: gatewayBase,
      CSP_MODE: 'report-only',
      CTDMS_INVALIDATION_DIR: handoffDir
    });

    const gateway = await startSameOriginGateway({
      port: gatewayPort,
      getPublicPort: () => currentPubPort,
      getCimsPort: () => currentCimsPort,
      distDir: FRONTEND_DIST_DIR
    });

    const apiPool = mysql.createPool({ host: DB_HOST, port: DB_PORT, user: restrictedCreds.api.user, password: restrictedCreds.api.pass, database: ISO_DB });
    const cimsPool = mysql.createPool({ host: DB_HOST, port: DB_PORT, user: restrictedCreds.cims.user, password: restrictedCreds.cims.pass, database: ISO_DB });

    try {
      await waitForReady(pubBase, pubProc.logs);
      await waitForReady(cimsBase, cimsProc.logs);

      // Development cookie attribute check (NODE_ENV=development omits Secure cleanly so plain non-localhost dev proxies work too)
      const devLogin = await fetch(`${gatewayBase}/api/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: gatewayBase },
        body: JSON.stringify({ adminKey: 's2d-secret-2026' })
      });
      assert.equal(devLogin.status, 200);
      const devSetCookie = devLogin.headers.get('set-cookie') || '';
      assert.match(devSetCookie, /HttpOnly/i);
      assert.match(devSetCookie, /SameSite=Strict/i);
      assert.doesNotMatch(devSetCookie, /;\s*Secure/i);

      // Public failure report queues into image_jobs cleanly via public_api -> picked up by separated cimsPool workflow
      const repRes = await fetch(`${gatewayBase}/api/images/report-failure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageId: probe.imageId, reason: 'Stage 2 synthetic broken report' })
      });
      assert.equal(repRes.status, 200);
      const repJson = await repRes.json();
      assert.equal(repJson.queued, true);

      const [[jobRow]] = await isoConn.query('SELECT id, image_id, status FROM image_jobs WHERE id = ?', [repJson.jobId]);
      assert.equal(jobRow.image_id, probe.imageId);
      assert.equal(jobRow.status, 'queued');

      // Explicit CIMS background processing test via separated service pools (mocked provider, real DB pools)
      let bgResolved;
      const bgDone = new Promise((r) => { bgResolved = r; });
      const bgRes = await imageService.reportFailure(probe.imageId, 'Stage 2 bg process test', {
        pool: apiPool,
        cimsPool,
        forceBackground: true,
        verifier: {
          verifyImage: async (id, type, deps) => {
            const out = await imageVerifier.verifyImage(id, type, {
              ...deps,
              operationId: 's2-bg-verify-1',
              handoffDir,
              providerManager: {
                trackUsage: async () => {},
                getProvider: () => ({ verifyUrl: async () => ({ isAccessible: false, status: 404, responseTimeMs: 4 }) })
              }
            });
            bgResolved(out);
            return out;
          }
        },
        recovery: imageRecovery
      });
      assert.equal(bgRes.deduplicated, true, 'Duplicate burst failure report within 5m should deduplicate cleanly');

      // Also verify direct background recovery job execution updates status -> 'completed' when not deduplicated
      await isoConn.query("UPDATE image_jobs SET created_at = DATE_SUB(NOW(), INTERVAL 10 MINUTE) WHERE image_id = ?", [probe.imageId]);
      const bgRes2 = await imageService.reportFailure(probe.imageId, 'Stage 2 bg process execute', {
        pool: apiPool,
        cimsPool,
        forceBackground: true,
        verifier: {
          verifyImage: async (id, type, deps) => {
            const out = await imageVerifier.verifyImage(id, type, {
              ...deps,
              operationId: 's2-bg-verify-2',
              handoffDir,
              providerManager: {
                trackUsage: async () => {},
                getProvider: () => ({ verifyUrl: async () => ({ isAccessible: true, status: 200, responseTimeMs: 4 }) })
              }
            });
            bgResolved(out);
            return out;
          }
        },
        recovery: imageRecovery
      });
      assert.equal(bgRes2.queued, true);
      await bgDone;
      await new Promise((r) => setTimeout(r, 250));
      const [[completedJob]] = await isoConn.query('SELECT status FROM image_jobs WHERE id = ?', [bgRes2.jobId]);
      assert.equal(completedJob.status, 'completed');

      // Degradation 1: CIMS Worker unavailable -> /api/admin fails cleanly (502) while Public catalog keeps serving 200
      await stopNodeService(cimsProc.child);
      const adminWhenCimsDown = await fetch(`${gatewayBase}/api/admin/auth/status`);
      assert.equal(adminWhenCimsDown.status, 502);
      const catalogWhenCimsDown = await fetch(`${gatewayBase}/api/states/west-bengal/districts/purulia/places`);
      assert.equal(catalogWhenCimsDown.status, 200);

      // Degradation 2: Misconfigured proxy sending /api/admin -> public_api fails closed with 503 CIMS_SEPARATED_PROCESS_REQUIRED
      currentCimsPort = pubPort;
      const misroutedAdmin = await fetch(`${gatewayBase}/api/admin/images`);
      assert.equal(misroutedAdmin.status, 503);
      assert.equal((await misroutedAdmin.json()).code, 'CIMS_SEPARATED_PROCESS_REQUIRED');
      currentCimsPort = cimsPort;

      // Degradation 3: Pending outbox event + CIMS Worker restart -> automatically flushes pending outbox row to published!
      await imageVerifier.verifyImage(probe.imageId, 'manual', {
        pool: cimsPool,
        operationId: 's2-restart-pending-1',
        handoffDir: path.join(tmpDir, 'nonexistent-file-blocker-missing'),
        afterCommitHook: null,
        providerManager: {
          trackUsage: async () => {},
          getProvider: () => ({ verifyUrl: async () => ({ isAccessible: true, status: 200, responseTimeMs: 3 }) })
        }
      });
      // Force one pending row cleanly to simulate crash before handoff
      await isoConn.query(
        "UPDATE cache_invalidation_outbox SET delivery_status = 'pending', published_at = NULL WHERE operation_id = 's2-restart-pending-1'"
      );
      cimsProc = spawnIsolatedService(CIMS_WORKER_ENTRY, {
        CIMS_PORT: String(cimsPort),
        NODE_ENV: 'development',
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
        CIMS_ADMIN_KEY: 's2d-secret-2026',
        FRONTEND_URL: gatewayBase,
        CSP_MODE: 'report-only',
        CTDMS_INVALIDATION_DIR: handoffDir
      });
      await waitForReady(cimsBase, cimsProc.logs);
      await new Promise((r) => setTimeout(r, 400));
      const [[flushedRow]] = await isoConn.query(
        "SELECT delivery_status FROM cache_invalidation_outbox WHERE operation_id = 's2-restart-pending-1'"
      );
      assert.equal(flushedRow.delivery_status, 'published', 'CIMS worker restart must flush pending outbox rows automatically');

      // Degradation 4: Public API unavailable -> CIMS Worker admin /ready & /auth/status remain UP independently
      await stopNodeService(pubProc.child);
      const pubDownCatalog = await fetch(`${gatewayBase}/api/states/west-bengal/districts/purulia/places`);
      assert.equal(pubDownCatalog.status, 502);
      const cimsUpStatus = await fetch(`${gatewayBase}/api/admin/auth/status`);
      assert.equal(cimsUpStatus.status, 200);
    } finally {
      gateway.closeAllConnections?.();
      gateway.close();
      await stopNodeService(pubProc.child);
      await stopNodeService(cimsProc.child);
      await apiPool.end().catch(() => {});
      await cimsPool.end().catch(() => {});
    }
  });
});
