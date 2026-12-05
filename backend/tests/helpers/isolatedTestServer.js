import express from 'express';
import http from 'http';
import https from 'https';

const ISOLATED_DB_HOST = '127.0.0.1';
const ISOLATED_DB_USER = 'cims_test_user';
const ISOLATED_DB_PASSWORD = process.env.CIMS_TEST_DB_PASSWORD || 'cims_isolated_test_pass_2026!';
const ISOLATED_DB_NAME = 'explore_india_cims_test';

// Force environment variables BEFORE dynamically importing env / app / db / services
process.env.DB_HOST = ISOLATED_DB_HOST;
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = ISOLATED_DB_USER;
process.env.DB_PASSWORD = ISOLATED_DB_PASSWORD;
process.env.DB_NAME = ISOLATED_DB_NAME;
process.env.DISABLE_CIMS_SCHEDULER = 'true';
process.env.DISABLE_CIMS_BACKGROUND_RECOVERY = 'true';

const TEST_ADMIN_KEY = process.env.CIMS_ADMIN_KEY || 'cims-browser-verify-key-2026';
process.env.CIMS_ADMIN_KEY = TEST_ADMIN_KEY;

const [
  { STRICT_TEST_SQL_MODE, createIsolatedTestPool, resetAndSeedSyntheticFixtures },
  { generateSelfSignedCert },
  { default: app },
  { getPool, testConnection, closePool },
  { createAdminSessionToken },
  { default: providerManager },
  { default: imageCollector },
  { BaseImageProvider }
] = await Promise.all([
  import('./isolatedDb.js'),
  import('./tlsTestCert.js'),
  import('../../src/app.js'),
  import('../../src/config/db.js'),
  import('../../src/middleware/adminAuth.js'),
  import('../../src/services/images/imageProviderManager.js'),
  import('../../src/services/images/imageCollector.js'),
  import('../../src/services/images/providers/baseProvider.js')
]);

// Spin up controlled local HTTPS responder so Admin Verify never hits external Wikimedia/Internet
const testHost = 'cims-pinning-test.example';
const { cert, key } = generateSelfSignedCert({ commonName: testHost });
const localImageServer = https.createServer({ cert, key }, (req, res) => {
  res.writeHead(200, {
    'content-type': 'image/jpeg',
    'content-length': '2048'
  });
  res.end('SYNTHETIC_JPEG_HEADER');
});
await new Promise((resolve) => localImageServer.listen(0, '127.0.0.1', resolve));
const localPort = localImageServer.address().port;

const controlledProvider = new BaseImageProvider('wikimedia', {
  ca: cert,
  addressBlockCheck: (addr) => addr !== '127.0.0.1' && addr !== testHost,
  dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }]
});

// Override provider verification in isolated test harness ONLY to route synthetic URLs to controlled local TLS server
providerManager.getProvider = () => ({
  name: 'wikimedia',
  async verifyUrl(url) {
    if (String(url).includes('broken')) {
      return {
        isAccessible: false,
        status: 404,
        responseTimeMs: 12,
        isTransient: false,
        error: 'HTTP 404: Controlled synthetic broken asset'
      };
    }
    return controlledProvider.verifyUrl(`https://${testHost}:${localPort}/synthetic-verified.jpg`);
  },
  async search() {
    return [];
  }
});

// Override WB dataset in isolated test harness ONLY with 2 synthetic districts in explore_india_cims_test
imageCollector.getVerifiedDataset = () => ({
  state: {
    hero: {
      providerImageId: 'syn-wb-hero',
      originalUrl: 'https://upload.wikimedia.org/synthetic/wb-hero.jpg',
      displayUrl: 'https://upload.wikimedia.org/synthetic/wb-hero.jpg',
      thumbnailUrl: 'https://upload.wikimedia.org/synthetic/wb-hero.jpg',
      title: 'West Bengal Synthetic State Hero',
      photographerName: 'Synthetic Photog',
      licenseName: 'CC BY-SA 4.0',
      width: 1600,
      height: 900
    },
    card: {
      providerImageId: 'syn-wb-card',
      originalUrl: 'https://upload.wikimedia.org/synthetic/wb-card.jpg',
      displayUrl: 'https://upload.wikimedia.org/synthetic/wb-card.jpg',
      thumbnailUrl: 'https://upload.wikimedia.org/synthetic/wb-card.jpg',
      title: 'West Bengal Synthetic State Card',
      photographerName: 'Synthetic Photog',
      licenseName: 'CC BY-SA 4.0',
      width: 1200,
      height: 800
    }
  },
  districts: {
    darjeeling: {
      primary: {
        providerImageId: 'syn-wb-darjeeling-1',
        originalUrl: 'https://upload.wikimedia.org/synthetic/darjeeling-1.jpg',
        displayUrl: 'https://upload.wikimedia.org/synthetic/darjeeling-1.jpg',
        thumbnailUrl: 'https://upload.wikimedia.org/synthetic/darjeeling-1.jpg',
        title: 'Darjeeling Synthetic Primary',
        photographerName: 'Synthetic Photog',
        licenseName: 'CC BY-SA 4.0',
        width: 1200,
        height: 800
      },
      backup: {
        providerImageId: 'syn-wb-darjeeling-bkp',
        originalUrl: 'https://upload.wikimedia.org/synthetic/darjeeling-bkp.jpg',
        displayUrl: 'https://upload.wikimedia.org/synthetic/darjeeling-bkp.jpg',
        thumbnailUrl: 'https://upload.wikimedia.org/synthetic/darjeeling-bkp.jpg',
        title: 'Darjeeling Synthetic Backup',
        photographerName: 'Synthetic Photog',
        licenseName: 'CC BY-SA 4.0',
        width: 1200,
        height: 800
      }
    },
    howrah: {
      primary: {
        providerImageId: 'syn-wb-howrah-1',
        originalUrl: 'https://upload.wikimedia.org/synthetic/howrah-1.jpg',
        displayUrl: 'https://upload.wikimedia.org/synthetic/howrah-1.jpg',
        thumbnailUrl: 'https://upload.wikimedia.org/synthetic/howrah-1.jpg',
        title: 'Howrah Synthetic Primary',
        photographerName: 'Synthetic Photog',
        licenseName: 'CC BY-SA 4.0',
        width: 1200,
        height: 800
      }
    }
  }
});

// Verify strict isolation before starting HTTP server
const bootPool = await createIsolatedTestPool();
await bootPool.query(`SET SESSION sql_mode = '${STRICT_TEST_SQL_MODE}'`);
const seeded = await resetAndSeedSyntheticFixtures(bootPool);
await bootPool.end();

const activePool = getPool();
const [dbIdentity] = await activePool.query('SELECT DATABASE() AS db, CURRENT_USER() AS usr');
if (dbIdentity[0]?.db !== ISOLATED_DB_NAME) {
  throw new Error(`FATAL: Expected isolated DB ${ISOLATED_DB_NAME}, got ${dbIdentity[0]?.db}`);
}

// Wrap app with test-harness-only session expiration simulator route (never present in production app.js)
const harnessApp = express();
const expireCookieHandler = (req, res) => {
  const expiredToken = createAdminSessionToken(TEST_ADMIN_KEY, -5000);
  res.setHeader(
    'Set-Cookie',
    `cims_admin_session=${encodeURIComponent(expiredToken)}; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=28800`
  );
  if (req.method === 'GET') {
    return res.redirect(302, '/admin/images');
  }
  return res.json({ success: true, expiredCookieIssued: true });
};
harnessApp.get('/api/__test/expire-session', expireCookieHandler);
harnessApp.post('/api/__test/expire-session', expireCookieHandler);
harnessApp.get('/api/__test/db-check', async (req, res) => {
  const [rows] = await activePool.query(
    `SELECT DATABASE() AS db,
            (SELECT COUNT(*) FROM image_verification_logs) AS verificationLogs,
            (SELECT COUNT(*) FROM entity_images WHERE is_active = TRUE) AS activeMappings,
            (SELECT COUNT(*) FROM entity_images ei
             LEFT JOIN districts d ON ei.district_id = d.id
             LEFT JOIN states s ON COALESCE(ei.state_id, d.state_id) = s.id
             WHERE ei.is_active = TRUE AND s.slug = 'west-bengal') AS wbSyncedMappings`
  );
  res.json({ success: true, data: rows[0] });
});
harnessApp.use(app);

const PORT = Number(process.env.PORT || 5000);
const server = http.createServer(harnessApp);
server.listen(PORT, '127.0.0.1', async () => {
  const ready = await testConnection();
  console.log('====================================================');
  console.log(`Isolated CIMS Test Harness running on port ${PORT}`);
  console.log(`Connected DB: ${dbIdentity[0].db} as ${dbIdentity[0].usr} (connected=${ready.connected})`);
  console.log(`Controlled local HTTPS verifier listening on 127.0.0.1:${localPort}`);
  console.log(`Seeded synthetic images: 28+ (broken=${seeded.images.brokenHawaImgId}, healthy=${seeded.images.healthyIdukkiImgId})`);
  console.log('[CIMS Scheduler] Disabled (DISABLE_CIMS_SCHEDULER=true)');
  console.log('====================================================');
});

function shutdown() {
  localImageServer.close();
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
