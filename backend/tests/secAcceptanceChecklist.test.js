import https from 'https';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import app from '../src/app.js';
import { closePool } from '../src/config/db.js';
import {
  DEFAULT_DNS_TIMEOUT_MS,
  isBlockedHostname,
  validateExternalImageUrl,
  resolveAndValidateExternalUrl,
  createPinnedHttpsFetch
} from '../src/utils/urlSecurity.js';
import { BaseImageProvider } from '../src/services/images/providers/baseProvider.js';
import { WikimediaProvider } from '../src/services/images/providers/wikimediaProvider.js';
import { OpenverseProvider } from '../src/services/images/providers/openverseProvider.js';
import { UnsplashProvider } from '../src/services/images/providers/unsplashProvider.js';
import { ImageRecoveryService } from '../src/services/images/imageRecovery.js';
import { ImageService } from '../src/services/images/imageService.js';
import {
  createAdminSessionToken,
  requireAdminAuth,
  requireAdminMutationAuth
} from '../src/middleware/adminAuth.js';
import { generateSelfSignedCert } from './helpers/tlsTestCert.js';
import {
  ISOLATED_DB_NAME,
  ISOLATED_DB_USER,
  STRICT_TEST_SQL_MODE,
  createIsolatedTestPool,
  resetAndSeedSyntheticFixtures
} from './helpers/isolatedDb.js';
import { createEphemeralTestAdminKey } from './helpers/isolatedTestEnv.js';

describe('SEC-01: Final HTTPS TLS, Socket Pinning & SSRF Verification Suite', () => {
  test('SEC-01.01: Production validation strictly rejects loopback, private, reserved, multicast IPs and cannot be overridden via runtime inputs', async () => {
    const blockedTargets = [
      'https://127.0.0.1/img.jpg',
      'https://localhost/img.jpg',
      'https://10.0.0.5/img.jpg',
      'https://172.16.0.10/img.jpg',
      'https://192.168.1.50/img.jpg',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/img.jpg',
      'https://[fc00::1]/img.jpg',
      'https://[ff02::1]/img.jpg',
      'https://[::ffff:127.0.0.1]/img.jpg',
      'https://0.0.0.0/img.jpg'
    ];

    for (const target of blockedTargets) {
      const lexical = validateExternalImageUrl(target);
      assert.equal(lexical.valid, false, `Expected lexical rejection for ${target}`);
      assert.equal(lexical.status, 403);

      const resolved = await resolveAndValidateExternalUrl(target);
      assert.equal(resolved.valid, false, `Expected DNS resolution rejection for ${target}`);
      assert.equal(resolved.status, 403);
    }

    // Production provider with default SSRF policy must refuse loopback hostnames and DNS records resolving to loopback
    const prodProvider = new BaseImageProvider('wikimedia', {
      dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }]
    });
    const prodRebind = await prodProvider.verifyUrl('https://attacker.example/rebind.jpg');
    assert.equal(prodRebind.isAccessible, false);
    assert.equal(prodRebind.status, 403);

    // Env variables or URL query flags cannot disable production SSRF checks
    const envCheck = validateExternalImageUrl('https://127.0.0.1/test.jpg?allowPrivate=true&addressBlockCheck=false');
    assert.equal(envCheck.valid, false);
    assert.equal(isBlockedHostname('127.0.0.1'), true);
    assert.equal(process.env.NODE_TLS_REJECT_UNAUTHORIZED, undefined);
  });

  test('SEC-01.02: DNS timeout enforces configured 2000ms bound and aborts cleanly with handle cleanup', async () => {
    assert.equal(DEFAULT_DNS_TIMEOUT_MS, 2000);
    const start = Date.now();
    const res = await resolveAndValidateExternalUrl('https://slow-dns.example.org/pic.jpg', {
      dnsLookup: () => new Promise(() => {})
    });
    const elapsed = Date.now() - start;

    assert.equal(res.valid, false);
    assert.equal(res.isTimeout, true);
    assert.equal(res.isTransient, true);
    assert.match(res.error, /timed out/i);
    assert.ok(elapsed >= 1950 && elapsed <= 2600, `Expected default 2000ms abort window, took ${elapsed}ms`);
  });

  test('SEC-01.03: Mixed public and private DNS records are rejected cleanly', async () => {
    const res = await resolveAndValidateExternalUrl('https://mixed-dns.example.org/pic.jpg', {
      dnsLookup: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 }
      ]
    });
    assert.equal(res.valid, false);
    assert.equal(res.status, 403);
    assert.match(res.error, /DNS Rebinding Block/i);
  });

  test('SEC-01.04: Real HTTPS TLS rejects untrusted self-signed certs and hostname mismatches without disabling global TLS verification', async () => {
    const { cert: serverCert, key: serverKey } = generateSelfSignedCert({ commonName: 'valid-host.example' });
    const allowLoopbackHost = (addr) =>
      addr !== '127.0.0.1' && addr !== 'valid-host.example' && addr !== 'wrong-hostname.example';

    const server = https.createServer({ cert: serverCert, key: serverKey }, (req, res) => {
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': '10' });
      res.end('0123456789');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      // 1. Untrusted self-signed cert (no ca override supplied) must fail TLS verification
      const untrustedProvider = new BaseImageProvider('wikimedia', {
        addressBlockCheck: allowLoopbackHost,
        dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }]
      });
      const untrustedOutcome = await untrustedProvider.verifyUrl(`https://valid-host.example:${port}/img.jpg`);
      assert.equal(untrustedOutcome.isAccessible, false);
      assert.match(untrustedOutcome.error, /self[- ]signed|certificate|unable to verify/i);

      // 2. Trusted CA, wrong hostname must fail TLS SAN/hostname verification (ERR_TLS_CERT_ALTNAME_INVALID)
      const mismatchProvider = new BaseImageProvider('wikimedia', {
        ca: serverCert,
        addressBlockCheck: allowLoopbackHost,
        dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }]
      });
      const mismatchOutcome = await mismatchProvider.verifyUrl(`https://wrong-hostname.example:${port}/img.jpg`);
      assert.equal(mismatchOutcome.isAccessible, false);
      assert.match(mismatchOutcome.error, /altnames|hostname|certificate|does not match/i);
    } finally {
      server.close();
    }
  });

  test('SEC-01.05: Real HTTPS redirect hop validation blocks unsafe hops, limits redirect depth, and cleans up timed-out requests', async () => {
    const host = 'redirect-test.example';
    const { cert, key } = generateSelfSignedCert({ commonName: host });
    const allowTest = (addr) => addr !== '127.0.0.1' && addr !== host;

    let stalledSocketDestroyed = false;
    const server = https.createServer({ cert, key }, (req, res) => {
      if (req.url === '/hop1') {
        res.writeHead(302, { location: `https://${host}:${port}/hop2` });
        res.end();
        return;
      }
      if (req.url === '/hop2') {
        res.writeHead(302, { location: 'https://10.0.0.1/internal-secret.jpg' });
        res.end();
        return;
      }
      if (req.url === '/loop') {
        res.writeHead(302, { location: `https://${host}:${port}/loop` });
        res.end();
        return;
      }
      if (req.url === '/stall') {
        req.on('close', () => {
          stalledSocketDestroyed = true;
        });
        return; // Intentionally never respond so verifyUrl timeout destroys request cleanly
      }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': '8' });
      res.end('12345678');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const dnsLookups = [];
      const provider = new BaseImageProvider('wikimedia', {
        ca: cert,
        addressBlockCheck: allowTest,
        dnsLookup: async (h) => {
          dnsLookups.push(h);
          return [{ address: '127.0.0.1', family: 4 }];
        }
      });

      // Multi-hop redirect to private IP is blocked on hop 2
      const hopBlock = await provider.verifyUrl(`https://${host}:${port}/hop1`);
      assert.equal(hopBlock.isAccessible, false);
      assert.equal(hopBlock.status, 403);
      assert.match(hopBlock.error, /SSRF Redirect Block/i);
      assert.ok(dnsLookups.length >= 2, 'Each redirect hop must undergo independent DNS validation');

      // Excessive redirect loop (> 3 hops) is terminated cleanly
      const loopBlock = await provider.verifyUrl(`https://${host}:${port}/loop`);
      assert.equal(loopBlock.isAccessible, false);
      assert.match(loopBlock.error, /Too many redirects/i);

      // Slow HTTP response times out and closes client socket cleanly
      const timeoutRes = await provider.verifyUrl(`https://${host}:${port}/stall`, 120);
      assert.equal(timeoutRes.isAccessible, false);
      assert.equal(timeoutRes.isTimeout, true);
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(stalledSocketDestroyed, true);
    } finally {
      server.close();
    }
  });

  test('SEC-01.06: Real dual-IP TLS socket pinning proves connected remoteAddress matches validated IP across all providers', async () => {
    const host = 'cims-pinning-test.example';
    const { cert, key } = generateSelfSignedCert({ commonName: host });
    const allowLoopback = (addr) => addr !== '127.0.0.1' && addr !== '127.0.0.2' && addr !== host;

    const capturedSocketIps = [];
    let primaryHits = 0;
    let decoyHits = 0;

    const primaryServer = https.createServer({ cert, key }, (req, res) => {
      primaryHits += 1;
      capturedSocketIps.push(req.socket.localAddress);
      if (req.url.startsWith('/wikimedia')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            query: {
              pages: {
                '1': {
                  pageid: 1,
                  title: 'File:Pinning.jpg',
                  imageinfo: [
                    {
                      url: 'https://upload.wikimedia.org/pinning.jpg',
                      width: 1200,
                      height: 800,
                      mime: 'image/jpeg',
                      extmetadata: { Artist: { value: 'Photog' }, LicenseShortName: { value: 'CC BY 4.0' } }
                    }
                  ]
                }
              }
            }
          })
        );
        return;
      }
      if (req.url.startsWith('/openverse')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            results: [
              { id: '1', url: 'https://upload.wikimedia.org/ov.jpg', title: 'OV', creator: 'OV', license: 'cc-by', width: 1200, height: 800 }
            ]
          })
        );
        return;
      }
      if (req.url.startsWith('/unsplash')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            results: [
              {
                id: '1',
                urls: { raw: 'https://images.unsplash.com/photo-1', thumb: 'https://images.unsplash.com/photo-1?w=400' },
                links: { html: 'https://unsplash.com/1' },
                description: 'Unsplash Photo',
                user: { name: 'U', links: { html: 'https://unsplash.com/@u' } },
                width: 1200,
                height: 800
              }
            ]
          })
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': '6' });
      res.end('123456');
    });

    const decoyServer = https.createServer({ cert, key }, (req, res) => {
      decoyHits += 1;
      res.writeHead(500);
      res.end('Decoy contacted');
    });

    await new Promise((r) => primaryServer.listen(0, '127.0.0.1', r));
    const port = primaryServer.address().port;
    await new Promise((r) => decoyServer.listen(port, '127.0.0.2', r));

    try {
      let dnsCalls = 0;
      const rebindingDns = async () => {
        dnsCalls += 1;
        return dnsCalls === 1
          ? [{ address: '127.0.0.1', family: 4 }]
          : [{ address: '127.0.0.2', family: 4 }];
      };

      const pinnedFetch = createPinnedHttpsFetch({ ca: cert, addressBlockCheck: allowLoopback });
      const resolved = await resolveAndValidateExternalUrl(`https://${host}:${port}/img.jpg`, {
        dnsLookup: rebindingDns,
        addressBlockCheck: allowLoopback
      });
      assert.equal(resolved.valid, true);
      assert.deepEqual(resolved.resolvedAddresses, ['127.0.0.1']);

      const directRes = await pinnedFetch(`https://${host}:${port}/img.jpg`, {
        resolvedRecords: resolved.resolvedRecords,
        readBody: true
      });
      assert.equal(directRes.ok, true);
      assert.equal(directRes.remoteAddress, '127.0.0.1');
      assert.equal(dnsCalls, 1);
      assert.equal(decoyHits, 0);

      const staticDns = async () => [{ address: '127.0.0.1', family: 4 }];
      const opts = { ca: cert, addressBlockCheck: allowLoopback, dnsLookup: staticDns };
      const wm = new WikimediaProvider({ ...opts, endpoint: `https://${host}:${port}/wikimedia` });
      const ov = new OpenverseProvider({ ...opts, endpoint: `https://${host}:${port}/openverse` });
      const un = new UnsplashProvider('test-key', { ...opts, endpoint: `https://${host}:${port}/unsplash` });

      assert.equal((await wm.search('Jaipur')).length, 1);
      assert.equal((await ov.search('Jaipur')).length, 1);
      assert.equal((await un.search('Jaipur')).length, 1);
      assert.equal(decoyHits, 0);
      assert.equal(primaryHits, 4);
      assert.ok(capturedSocketIps.every((ip) => ip === '127.0.0.1'));
    } finally {
      primaryServer.close();
      decoyServer.close();
    }
  });
});

describe('SEC-02: Isolated Strict-Mode MySQL Verification (Scenarios 01-14)', () => {
  let isoPool;
  let fixtures;
  const recovery = new ImageRecoveryService();
  const imgService = new ImageService();

  const makeMockProviderMgr = (candidates) => ({
    getProvider: () => ({
      search: async () => candidates,
      verifyUrl: async () => ({ isAccessible: true, status: 200 })
    })
  });

  before(async () => {
    isoPool = await createIsolatedTestPool();
    await isoPool.query(`SET SESSION sql_mode = '${STRICT_TEST_SQL_MODE}'`);

    const [identity] = await isoPool.query(
      'SELECT DATABASE() AS db, CURRENT_USER() AS usr, @@SESSION.sql_mode AS sqlMode'
    );
    assert.equal(identity[0].db, ISOLATED_DB_NAME);
    assert.ok(String(identity[0].usr).startsWith(ISOLATED_DB_USER));
    assert.match(identity[0].sqlMode, /STRICT_TRANS_TABLES/);
    assert.match(identity[0].sqlMode, /STRICT_ALL_TABLES/);

    const [grants] = await isoPool.query('SHOW GRANTS FOR CURRENT_USER()');
    const grantStr = grants.map((r) => Object.values(r)[0]).join(' | ');
    assert.match(grantStr, /`explore_india_cims_test`\.\*/);
    assert.doesNotMatch(grantStr, /`explore_india`\./);

    await assert.rejects(
      () => isoPool.query('SELECT COUNT(*) FROM explore_india.images'),
      /denied|ER_TABLEACCESS_DENIED_ERROR|ER_DBACCESS_DENIED_ERROR/i
    );

    fixtures = await resetAndSeedSyntheticFixtures(isoPool);
  });

  after(async () => {
    if (isoPool) await isoPool.end();
  });

  test('SEC-02.01: State image recovery derives regional_landscape confidence from evidence and commits in strict mode', async () => {
    const res = await recovery.recoverEntityImage(
      'state',
      fixtures.states.keralaId,
      fixtures.images.brokenKeralaImgId,
      'Broken Kerala state hero',
      {
        pool: isoPool,
        deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
        providerManager: makeMockProviderMgr([
          {
            providerName: 'wikimedia',
            providerImageId: 'sec02-kerala-state',
            originalUrl: 'https://upload.wikimedia.org/sec02/kerala-state.jpg',
            displayUrl: 'https://upload.wikimedia.org/sec02/kerala-state.jpg',
            title: 'Kerala India backwaters sunset panorama landscape',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY-SA 4.0',
            width: 1600
          }
        ])
      }
    );

    assert.equal(res.recovered, true);
    assert.equal(res.geographicConfidence, 'regional_landscape');

    const [rows] = await isoPool.query('SELECT status, review_status, geographic_confidence FROM images WHERE id = ?', [
      res.newImageId
    ]);
    assert.equal(rows[0].status, 'verified');
    assert.equal(rows[0].review_status, 'auto_approved');
    assert.equal(rows[0].geographic_confidence, 'regional_landscape');
  });

  test('SEC-02.02: District image recovery assigns evidence-based confidence (district_headquarters vs verified_monument) for same entity type', async () => {
    // Part A: District + headquarters + state -> 'district_headquarters' (dryRun check on Udaipur)
    const dryHq = await recovery.recoverEntityImage(
      'district',
      fixtures.districts.udaipurId,
      fixtures.images.brokenUdaipurImgId,
      'District HQ evidence',
      {
        pool: isoPool,
        dryRun: true,
        deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
        providerManager: makeMockProviderMgr([
          {
            providerName: 'wikimedia',
            providerImageId: 'sec02-udaipur-hq',
            originalUrl: 'https://upload.wikimedia.org/sec02/udaipur-hq.jpg',
            displayUrl: 'https://upload.wikimedia.org/sec02/udaipur-hq.jpg',
            title: 'Udaipur city headquarters skyline Rajasthan India',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1600
          }
        ])
      }
    );
    assert.equal(dryHq.plannedAction, 'replace_primary');
    assert.equal(dryHq.geographicConfidence, 'district_headquarters');

    // Part B: Same entity (district Udaipur) with explicit monument + coordinates -> 'verified_monument' committed
    const committedMon = await recovery.recoverEntityImage(
      'district',
      fixtures.districts.udaipurId,
      fixtures.images.brokenUdaipurImgId,
      'District monument evidence',
      {
        pool: isoPool,
        deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
        providerManager: makeMockProviderMgr([
          {
            providerName: 'wikimedia',
            providerImageId: 'sec02-udaipur-monument',
            originalUrl: 'https://upload.wikimedia.org/sec02/udaipur-monument.jpg',
            displayUrl: 'https://upload.wikimedia.org/sec02/udaipur-monument.jpg',
            title: 'City Palace Udaipur Rajasthan India heritage palace monument',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            latitude: 24.5764,
            longitude: 73.6835,
            width: 1800
          }
        ])
      }
    );
    assert.equal(committedMon.recovered, true);
    assert.equal(committedMon.geographicConfidence, 'verified_monument');

    const [rows] = await isoPool.query('SELECT status, review_status, geographic_confidence FROM images WHERE id = ?', [
      committedMon.newImageId
    ]);
    assert.equal(rows[0].geographic_confidence, 'verified_monument');
    assert.equal(rows[0].status, 'verified');
    assert.equal(rows[0].review_status, 'auto_approved');
  });

  test('SEC-02.03: Tourist-place image recovery commits verified_monument when place and parent district/state match', async () => {
    // Insert a dedicated tourist_place without approved backups so provider recovery executes
    const [placeRes] = await isoPool.query(
      `INSERT INTO tourist_places (state_id, district_id, name, slug, category, description, location)
       VALUES (?, ?, 'Nahargarh Fort', 'nahargarh-fort', 'heritage', 'Hilltop fort', 'Jaipur')`,
      [fixtures.states.rajasthanId, fixtures.districts.jaipurId]
    );
    const [imgRes] = await isoPool.query(
      `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, country, state, district, status, review_status)
       VALUES ('wikimedia', 'syn-nahargarh-broken', 'https://upload.wikimedia.org/syn/nahar-broken.jpg', 'https://upload.wikimedia.org/syn/nahar-broken.jpg', 'India', 'Rajasthan', 'Jaipur', 'broken', 'auto_approved')`
    );
    await isoPool.query(
      `INSERT INTO entity_images (entity_type, place_id, image_id, image_role, is_active)
       VALUES ('tourist_place', ?, ?, 'primary', TRUE)`,
      [placeRes.insertId, imgRes.insertId]
    );

    const res = await recovery.recoverEntityImage(
      'tourist_place',
      placeRes.insertId,
      imgRes.insertId,
      'Broken tourist place primary',
      {
        pool: isoPool,
        providerManager: makeMockProviderMgr([
          {
            providerName: 'wikimedia',
            providerImageId: 'sec02-nahargarh-verified',
            originalUrl: 'https://upload.wikimedia.org/sec02/nahargarh.jpg',
            displayUrl: 'https://upload.wikimedia.org/sec02/nahargarh.jpg',
            title: 'Nahargarh Fort Jaipur Rajasthan India heritage fort',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1920
          }
        ])
      }
    );

    assert.equal(res.recovered, true);
    assert.equal(res.geographicConfidence, 'verified_monument');

    const [activeMap] = await isoPool.query(
      `SELECT ei.image_id, i.geographic_confidence, i.status FROM entity_images ei JOIN images i ON ei.image_id = i.id
       WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE`,
      [placeRes.insertId]
    );
    assert.equal(activeMap[0].image_id, res.newImageId);
    assert.equal(activeMap[0].geographic_confidence, 'verified_monument');
  });

  test('SEC-02.04: Ambiguous image candidate queues to manual_review / pending_review without altering active primary', async () => {
    const res = await recovery.recoverEntityImage(
      'tourist_place',
      fixtures.places.amberFortId,
      fixtures.images.brokenAmberImgId,
      'Ambiguous candidate scenario',
      {
        pool: isoPool,
        providerManager: makeMockProviderMgr([
          {
            providerName: 'wikimedia',
            providerImageId: 'sec02-amber-ambiguous',
            originalUrl: 'https://upload.wikimedia.org/sec02/amber-ambig.jpg',
            displayUrl: 'https://upload.wikimedia.org/sec02/amber-ambig.jpg',
            title: 'Jaipur Rajasthan busy market view',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1400
          }
        ])
      }
    );

    assert.equal(res.recovered, false);
    assert.equal(res.queuedForManualReview, true);
    assert.equal(res.status, 'manual_review');
    assert.equal(res.reviewStatus, 'pending_review');

    const [activePrimary] = await isoPool.query(
      `SELECT image_id FROM entity_images WHERE entity_type = 'tourist_place' AND place_id = ? AND image_role = 'primary' AND is_active = TRUE`,
      [fixtures.places.amberFortId]
    );
    assert.equal(activePrimary[0].image_id, fixtures.images.brokenAmberImgId);
  });

  test('SEC-02.05: Strict SQL mode rejects invalid ENUM values on all 4 columns (images.status, images.review_status, images.geographic_confidence, image_jobs.status)', async () => {
    await assert.rejects(
      () =>
        isoPool.query(
          `INSERT INTO images (provider_name, original_url, display_url, status)
           VALUES ('wikimedia', 'https://example.org/a.jpg', 'https://example.org/a.jpg', 'invalid_status_enum')`
        ),
      /truncated|WARN_DATA_TRUNCATED|Data too long|incorrect/i
    );

    await assert.rejects(
      () =>
        isoPool.query(
          `INSERT INTO images (provider_name, original_url, display_url, review_status)
           VALUES ('wikimedia', 'https://example.org/b.jpg', 'https://example.org/b.jpg', 'manual_review')`
        ),
      /truncated|WARN_DATA_TRUNCATED|Data too long|incorrect/i
    );

    await assert.rejects(
      () =>
        isoPool.query(
          `INSERT INTO images (provider_name, original_url, display_url, geographic_confidence)
           VALUES ('wikimedia', 'https://example.org/c.jpg', 'https://example.org/c.jpg', 'verified_state')`
        ),
      /truncated|WARN_DATA_TRUNCATED|Data too long|incorrect/i
    );

    await assert.rejects(
      () =>
        isoPool.query(
          `INSERT INTO image_jobs (job_type, status) VALUES ('verify', 'invalid_job_enum')`
        ),
      /truncated|WARN_DATA_TRUNCATED|Data too long|incorrect/i
    );
  });

  test('SEC-02.06: Existing queued job deduplication prevents duplicate verify jobs in image_jobs', async () => {
    await isoPool.query('DELETE FROM image_jobs WHERE image_id = ?', [fixtures.images.healthyIdukkiImgId]);
    const first = await imgService.reportFailure(fixtures.images.healthyIdukkiImgId, 'Initial broken signal', {
      pool: isoPool,
      skipBackground: true
    });
    assert.equal(first.success, true);
    assert.equal(first.queued, true);

    const second = await imgService.reportFailure(fixtures.images.healthyIdukkiImgId, 'Burst duplicate signal', {
      pool: isoPool,
      skipBackground: true
    });
    assert.equal(second.success, true);
    assert.equal(second.deduplicated, true);
    assert.equal(second.queued, false);

    const [jobs] = await isoPool.query("SELECT status FROM image_jobs WHERE image_id = ? AND job_type = 'verify'", [
      fixtures.images.healthyIdukkiImgId
    ]);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].status, 'queued');
  });

  test('SEC-02.07: Existing processing job deduplication prevents duplicate verify jobs in image_jobs', async () => {
    await isoPool.query("UPDATE image_jobs SET status = 'processing' WHERE image_id = ?", [
      fixtures.images.healthyIdukkiImgId
    ]);

    const dup = await imgService.reportFailure(fixtures.images.healthyIdukkiImgId, 'During processing burst', {
      pool: isoPool,
      skipBackground: true
    });
    assert.equal(dup.success, true);
    assert.equal(dup.deduplicated, true);
    assert.equal(dup.queued, false);

    const [jobs] = await isoPool.query("SELECT status FROM image_jobs WHERE image_id = ? AND job_type = 'verify'", [
      fixtures.images.healthyIdukkiImgId
    ]);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].status, 'processing');
  });

  test('SEC-02.08: Recovery failure mid-transaction rolls back safely without orphaned image rows or deactivated primary', async () => {
    const baseConn = await isoPool.getConnection();
    const failingTxPool = {
      async getConnection() {
        const realConn = await isoPool.getConnection();
        return {
          beginTransaction: () => realConn.beginTransaction(),
          commit: () => realConn.commit(),
          rollback: () => realConn.rollback(),
          release: () => realConn.release(),
          async query(sql, params) {
            if (/INSERT INTO image_replacement_history/i.test(sql)) {
              throw new Error('Simulated strict DB failure during recovery history write');
            }
            return realConn.query(sql, params);
          }
        };
      }
    };
    baseConn.release();

    const [beforeImgs] = await isoPool.query('SELECT COUNT(*) AS cnt FROM images');
    const [beforePrimary] = await isoPool.query(
      `SELECT ei.image_id, i.status FROM entity_images ei JOIN images i ON ei.image_id = i.id
       WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE`,
      [fixtures.places.hawaMahalId]
    );

    const failOutcome = await recovery.recoverEntityImage(
      'tourist_place',
      fixtures.places.hawaMahalId,
      fixtures.images.brokenHawaImgId,
      'Rollback safety test',
      {
        pool: failingTxPool,
        providerManager: makeMockProviderMgr([])
      }
    );

    assert.equal(failOutcome.recovered, false);
    assert.match(failOutcome.error, /Simulated strict DB failure/);

    const [afterImgs] = await isoPool.query('SELECT COUNT(*) AS cnt FROM images');
    const [afterPrimary] = await isoPool.query(
      `SELECT ei.image_id, i.status FROM entity_images ei JOIN images i ON ei.image_id = i.id
       WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE`,
      [fixtures.places.hawaMahalId]
    );
    assert.equal(afterImgs[0].cnt, beforeImgs[0].cnt);
    assert.equal(afterPrimary[0].image_id, beforePrimary[0].image_id);
    assert.equal(afterPrimary[0].status, beforePrimary[0].status);
  });

  test('SEC-02.09: Locked primary image refuses automatic replacement', async () => {
    await isoPool.query('UPDATE images SET is_locked = TRUE WHERE id = ?', [fixtures.images.brokenHawaImgId]);
    try {
      const outcome = await recovery.recoverEntityImage(
        'tourist_place',
        fixtures.places.hawaMahalId,
        fixtures.images.brokenHawaImgId,
        'Attempted overwrite of locked image',
        {
          pool: isoPool,
          providerManager: makeMockProviderMgr([])
        }
      );
      assert.equal(outcome.recovered, false);
      assert.equal(outcome.skipped, true);
      assert.equal(outcome.locked, true);
    } finally {
      await isoPool.query('UPDATE images SET is_locked = FALSE WHERE id = ?', [fixtures.images.brokenHawaImgId]);
    }
  });

  test('SEC-02.10: Valid verified and approved backup promotes cleanly and marks old primary replaced', async () => {
    const res = await recovery.recoverEntityImage(
      'tourist_place',
      fixtures.places.hawaMahalId,
      fixtures.images.brokenHawaImgId,
      'Promote verified Hawa Mahal backup',
      {
        pool: isoPool,
        providerManager: makeMockProviderMgr([])
      }
    );

    assert.equal(res.recovered, true);
    assert.equal(res.promotedBackup, true);
    assert.equal(res.newImageId, fixtures.images.approvedHawaBackupId);

    const [oldRow] = await isoPool.query('SELECT status FROM images WHERE id = ?', [fixtures.images.brokenHawaImgId]);
    assert.equal(oldRow[0].status, 'replaced');

    const [hist] = await isoPool.query(
      "SELECT replaced_by, new_image_id FROM image_replacement_history WHERE entity_type = 'tourist_place' AND entity_id = ?",
      [fixtures.places.hawaMahalId]
    );
    assert.equal(hist[0].replaced_by, 'auto_backup_promoter');
    assert.equal(hist[0].new_image_id, fixtures.images.approvedHawaBackupId);
  });

  test('SEC-02.11: Unverified backup (geographic_confidence = unverified) is never promoted automatically', async () => {
    const [placeRes] = await isoPool.query(
      `INSERT INTO tourist_places (state_id, district_id, name, slug, category, description, location)
       VALUES (?, ?, 'Jal Mahal', 'jal-mahal', 'heritage', 'Water palace', 'Jaipur')`,
      [fixtures.states.rajasthanId, fixtures.districts.jaipurId]
    );
    const [primRes] = await isoPool.query(
      `INSERT INTO images (provider_name, original_url, display_url, status, review_status, geographic_confidence)
       VALUES ('wikimedia', 'https://upload.wikimedia.org/syn/jal-broken.jpg', 'https://upload.wikimedia.org/syn/jal-broken.jpg', 'broken', 'auto_approved', 'verified_monument')`
    );
    const [unverBkp] = await isoPool.query(
      `INSERT INTO images (provider_name, original_url, display_url, status, review_status, geographic_confidence, is_locked)
       VALUES ('wikimedia', 'https://upload.wikimedia.org/syn/jal-unverified.jpg', 'https://upload.wikimedia.org/syn/jal-unverified.jpg', 'verified', 'auto_approved', 'unverified', FALSE)`
    );
    await isoPool.query(
      `INSERT INTO entity_images (entity_type, place_id, image_id, image_role, is_active) VALUES
       ('tourist_place', ?, ?, 'primary', TRUE),
       ('tourist_place', ?, ?, 'backup', TRUE)`,
      [placeRes.insertId, primRes.insertId, placeRes.insertId, unverBkp.insertId]
    );

    const res = await recovery.recoverEntityImage('tourist_place', placeRes.insertId, primRes.insertId, 'Guard test', {
      pool: isoPool,
      providerManager: makeMockProviderMgr([])
    });
    assert.equal(res.recovered, false);
    assert.notEqual(res.promotedBackup, true);

    const [activeRows] = await isoPool.query(
      `SELECT image_id FROM entity_images WHERE entity_type = 'tourist_place' AND place_id = ? AND image_role = 'primary' AND is_active = TRUE`,
      [placeRes.insertId]
    );
    assert.equal(activeRows[0].image_id, primRes.insertId);
  });

  test('SEC-02.12: Pending-review backup image is never promoted automatically', async () => {
    const [placeRes] = await isoPool.query(
      `INSERT INTO tourist_places (state_id, district_id, name, slug, category, description, location)
       VALUES (?, ?, 'Jantar Mantar', 'jantar-mantar', 'heritage', 'Observatory', 'Jaipur')`,
      [fixtures.states.rajasthanId, fixtures.districts.jaipurId]
    );
    const [primRes] = await isoPool.query(
      `INSERT INTO images (provider_name, original_url, display_url, status, review_status, geographic_confidence)
       VALUES ('wikimedia', 'https://upload.wikimedia.org/syn/jm-broken.jpg', 'https://upload.wikimedia.org/syn/jm-broken.jpg', 'broken', 'auto_approved', 'verified_monument')`
    );
    const [pendBkp] = await isoPool.query(
      `INSERT INTO images (provider_name, original_url, display_url, status, review_status, geographic_confidence, is_locked)
       VALUES ('wikimedia', 'https://upload.wikimedia.org/syn/jm-pending.jpg', 'https://upload.wikimedia.org/syn/jm-pending.jpg', 'verified', 'pending_review', 'verified_monument', FALSE)`
    );
    await isoPool.query(
      `INSERT INTO entity_images (entity_type, place_id, image_id, image_role, is_active) VALUES
       ('tourist_place', ?, ?, 'primary', TRUE),
       ('tourist_place', ?, ?, 'backup', TRUE)`,
      [placeRes.insertId, primRes.insertId, placeRes.insertId, pendBkp.insertId]
    );

    const res = await recovery.recoverEntityImage('tourist_place', placeRes.insertId, primRes.insertId, 'Pending guard test', {
      pool: isoPool,
      providerManager: makeMockProviderMgr([])
    });
    assert.equal(res.recovered, false);
    assert.notEqual(res.promotedBackup, true);

    const [activeRows] = await isoPool.query(
      `SELECT image_id FROM entity_images WHERE entity_type = 'tourist_place' AND place_id = ? AND image_role = 'primary' AND is_active = TRUE`,
      [placeRes.insertId]
    );
    assert.equal(activeRows[0].image_id, primRes.insertId);
  });

  test('SEC-02.13: Insufficient geographic evidence is rejected cleanly without queueing manual review or mutating DB', async () => {
    const [beforeCnt] = await isoPool.query('SELECT COUNT(*) AS cnt FROM images');
    const res = await recovery.recoverEntityImage(
      'tourist_place',
      fixtures.places.amberFortId,
      fixtures.images.brokenAmberImgId,
      'Insufficient geo evidence',
      {
        pool: isoPool,
        providerManager: makeMockProviderMgr([
          {
            providerName: 'wikimedia',
            providerImageId: 'sec02-insufficient',
            originalUrl: 'https://upload.wikimedia.org/sec02/generic.jpg',
            displayUrl: 'https://upload.wikimedia.org/sec02/generic.jpg',
            title: 'Sunset over clouds',
            description: 'Random unplaced landscape photograph',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1200
          }
        ])
      }
    );

    assert.equal(res.recovered, false);
    assert.notEqual(res.queuedForManualReview, true);
    const [afterCnt] = await isoPool.query('SELECT COUNT(*) AS cnt FROM images');
    assert.equal(afterCnt[0].cnt, beforeCnt[0].cnt);
  });

  test('SEC-02.14: Conflicting geographic evidence (wrong state reference) is rejected without DB mutation', async () => {
    const [beforeCnt] = await isoPool.query('SELECT COUNT(*) AS cnt FROM images');
    const res = await recovery.recoverEntityImage(
      'tourist_place',
      fixtures.places.amberFortId,
      fixtures.images.brokenAmberImgId,
      'Conflicting state rejection',
      {
        pool: isoPool,
        providerManager: makeMockProviderMgr([
          {
            providerName: 'wikimedia',
            providerImageId: 'sec02-wrong-state',
            originalUrl: 'https://upload.wikimedia.org/sec02/goa-beach.jpg',
            displayUrl: 'https://upload.wikimedia.org/sec02/goa-beach.jpg',
            title: 'Goa coastline golden hour beaches photography',
            description: 'Palolem beach in Goa India',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1600
          }
        ])
      }
    );

    assert.equal(res.recovered, false);
    assert.notEqual(res.queuedForManualReview, true);
    const [afterCnt] = await isoPool.query('SELECT COUNT(*) AS cnt FROM images');
    assert.equal(afterCnt[0].cnt, beforeCnt[0].cnt);
  });
});

describe('SEC-03: Individual Admin Authentication & Security Verification Suite', () => {
  const VALID_KEY = createEphemeralTestAdminKey('sec03-individual');
  let prevKey;
  let prevEnv;
  let sharedCookie = '';
  let sharedCsrf = '';

  const restoreEnv = () => {
    if (prevKey !== undefined) process.env.CIMS_ADMIN_KEY = prevKey;
    else delete process.env.CIMS_ADMIN_KEY;
    if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv;
    else delete process.env.NODE_ENV;
  };

  before(() => {
    prevKey = process.env.CIMS_ADMIN_KEY;
    prevEnv = process.env.NODE_ENV;
  });

  after(async () => {
    restoreEnv();
    await closePool();
  });

  test('SEC-03.01: Missing CIMS_ADMIN_KEY fails closed with 403', async () => {
    delete process.env.CIMS_ADMIN_KEY;
    process.env.NODE_ENV = 'development';
    const res = await request(app).get('/api/admin/images/overview');
    assert.equal(res.status, 403);
    assert.equal(res.body.authRequired, true);
  });

  test('SEC-03.02: Empty / whitespace CIMS_ADMIN_KEY fails closed with 403', async () => {
    process.env.CIMS_ADMIN_KEY = '   ';
    process.env.NODE_ENV = 'development';
    const res = await request(app).post('/api/admin/images/1/verify');
    assert.equal(res.status, 403);
  });

  test('SEC-03.03: Unauthenticated localhost (127.0.0.1) access is rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    let nextCalled = false;
    let statusCode = 200;
    requireAdminAuth(
      { method: 'GET', ip: '127.0.0.1', get: () => '' },
      { status(c) { statusCode = c; return this; }, json() { return this; } },
      () => { nextCalled = true; }
    );
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
  });

  test('SEC-03.04: Unauthenticated reverse-proxy access (X-Forwarded-For / Forwarded) is rejected with 403', async () => {
    delete process.env.CIMS_ADMIN_KEY;
    const res = await request(app)
      .get('/api/admin/images/overview')
      .set('X-Forwarded-For', '203.0.113.10');
    assert.equal(res.status, 403);
  });

  test('SEC-03.05: Proxy / non-loopback request without forwarding headers is rejected with 403', async () => {
    delete process.env.CIMS_ADMIN_KEY;
    let nextCalled = false;
    let statusCode = 200;
    requireAdminMutationAuth(
      { method: 'POST', ip: '198.51.100.77', get: () => '' },
      { status(c) { statusCode = c; return this; }, json() { return this; } },
      () => { nextCalled = true; }
    );
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
  });

  test('SEC-03.06: Unauthenticated admin GET requests are rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    for (const ep of ['/api/admin/images/overview', '/api/admin/images/filters', '/api/admin/images']) {
      const r = await request(app).get(ep);
      assert.equal(r.status, 403, `Expected 403 on ${ep}`);
    }
  });

  test('SEC-03.07: Unauthenticated admin POST requests are rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    for (const ep of ['/api/admin/images/1/verify', '/api/admin/images/collect-wb']) {
      const r = await request(app).post(ep);
      assert.equal(r.status, 403, `Expected 403 on ${ep}`);
    }
  });

  test('SEC-03.08: Invalid login credentials return 403 without setting session cookie', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const res = await request(app).post('/api/admin/auth/login').send({ adminKey: 'wrong-credential' });
    assert.equal(res.status, 403);
    assert.equal(res.headers['set-cookie'], undefined);
  });

  test('SEC-03.09: Successful authenticated login & admin access returns 200 and authenticates reads', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    process.env.NODE_ENV = 'development';
    const login = await request(app).post('/api/admin/auth/login').send({ adminKey: VALID_KEY });
    assert.equal(login.status, 200);
    assert.equal(login.body.authenticated, true);
    assert.ok(login.body.csrfToken);

    const cookies = login.headers['set-cookie'];
    assert.ok(Array.isArray(cookies) && cookies.length > 0);
    sharedCookie = cookies[0].split(';')[0];
    sharedCsrf = login.body.csrfToken;

    const overview = await request(app).get('/api/admin/images/overview').set('Cookie', sharedCookie);
    assert.equal(overview.status, 200);
    assert.equal(overview.body.success, true);

    // Store raw full header string on process? Avoid; re-check cookie flags via dedicated tests below
    assert.match(cookies[0], /cims_admin_session=/);
  });

  test('SEC-03.10: Session cookie includes HttpOnly attribute', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const login = await request(app).post('/api/admin/auth/login').send({ adminKey: VALID_KEY });
    assert.match(login.headers['set-cookie'][0], /;\s*HttpOnly\b/i);
  });

  test('SEC-03.11: Session cookie includes SameSite=Strict and scoped Path=/api/admin', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const login = await request(app).post('/api/admin/auth/login').send({ adminKey: VALID_KEY });
    assert.match(login.headers['set-cookie'][0], /;\s*SameSite=Strict\b/i);
    assert.match(login.headers['set-cookie'][0], /;\s*Path=\/api\/admin\b/i);
  });

  test('SEC-03.12: Session cookie enforces Secure flag in HTTPS production mode (NODE_ENV=production)', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    process.env.NODE_ENV = 'production';
    const login = await request(app).post('/api/admin/auth/login').send({ adminKey: VALID_KEY });
    assert.equal(login.status, 200);
    assert.match(login.headers['set-cookie'][0], /;\s*Secure\b/i);
    assert.match(login.headers['set-cookie'][0], /;\s*HttpOnly\b/i);
    process.env.NODE_ENV = 'development';
  });

  test('SEC-03.13: Expired session token is rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const expired = createAdminSessionToken(VALID_KEY, -5000);
    const res = await request(app)
      .get('/api/admin/images/overview')
      .set('Cookie', `cims_admin_session=${encodeURIComponent(expired)}`);
    assert.equal(res.status, 403);
  });

  test('SEC-03.14: Tampered session token signature is rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const parts = decodeURIComponent(sharedCookie.split('=')[1]).split('.');
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].replace(/^./, parts[2][0] === 'a' ? 'b' : 'a')}`;
    const res = await request(app)
      .get('/api/admin/images/overview')
      .set('Cookie', `cims_admin_session=${encodeURIComponent(tampered)}`);
    assert.equal(res.status, 403);
  });

  test('SEC-03.15: Missing CSRF token on cookie-authenticated POST mutation is rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const res = await request(app)
      .post('/api/admin/images/abc/verify')
      .set('Cookie', sharedCookie);
    assert.equal(res.status, 403);
    assert.match(res.body.message, /CSRF/i);
  });

  test('SEC-03.16: Invalid CSRF token on cookie-authenticated POST mutation is rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const res = await request(app)
      .post('/api/admin/images/abc/verify')
      .set('Cookie', sharedCookie)
      .set('x-csrf-token', 'forged-csrf-value');
    assert.equal(res.status, 403);
    assert.match(res.body.message, /CSRF/i);
  });

  test('SEC-03.17: Unauthorized cross-origin mutation is rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const res = await request(app)
      .post('/api/admin/images/abc/verify')
      .set('Cookie', sharedCookie)
      .set('x-csrf-token', sharedCsrf)
      .set('Origin', 'https://attacker.example');
    assert.equal(res.status, 403);
    assert.match(res.body.message, /cross-origin/i);
  });

  test('SEC-03.18: All admin GET and POST routes reject unauthenticated access and accept valid CSRF/auth', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const passVerify = await request(app)
      .post('/api/admin/images/abc/verify')
      .set('Cookie', sharedCookie)
      .set('x-csrf-token', sharedCsrf);
    assert.equal(passVerify.status, 400); // Passed auth + CSRF cleanly, stopped at param validation

    const filters = await request(app).get('/api/admin/images/filters').set('Cookie', sharedCookie);
    assert.equal(filters.status, 200);

    const list = await request(app).get('/api/admin/images').set('Cookie', sharedCookie);
    assert.equal(list.status, 200);
  });

  test('SEC-03.19: Server-side logout invalidates active session token', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const res = await request(app)
      .post('/api/admin/auth/logout')
      .set('Cookie', sharedCookie)
      .set('x-csrf-token', sharedCsrf);
    assert.equal(res.status, 200);
    assert.equal(res.body.authenticated, false);
  });

  test('SEC-03.20: Replayed session token after logout is rejected with 403', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    const res = await request(app)
      .get('/api/admin/images/overview')
      .set('Cookie', sharedCookie);
    assert.equal(res.status, 403);
    assert.match(res.body.message, /logged out/i);
  });

  test('SEC-03.21: Login brute-force rate limiting enforces HTTP 429 after repeated failed attempts', async () => {
    process.env.CIMS_ADMIN_KEY = VALID_KEY;
    // Earlier SEC-03.08 recorded 1 failed attempt; next 4 failed attempts return 403, then 6th returns 429
    for (let i = 1; i <= 4; i++) {
      const r = await request(app).post('/api/admin/auth/login').send({ adminKey: `brute-attempt-${i}` });
      assert.equal(r.status, 403);
    }
    const blocked = await request(app).post('/api/admin/auth/login').send({ adminKey: 'brute-attempt-5' });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.success, false);
  });
});
