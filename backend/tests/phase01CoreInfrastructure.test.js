import https from 'https';
import { EventEmitter } from 'events';
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import app from '../src/app.js';
import { closePool } from '../src/config/db.js';
import {
  validateExternalImageUrl,
  resolveAndValidateExternalUrl,
  createPinnedLookup,
  createPinnedHttpsFetch,
  normalizeImageUrl
} from '../src/utils/urlSecurity.js';
import {
  CANONICAL_FALLBACK_IMAGE,
  resolveEntityImageContract
} from '../src/utils/imageContract.js';
import {
  serializeState,
  serializeDistrict,
  serializePlace,
  serializeExploreItem,
  serializeSliderItem
} from '../src/utils/serializer.js';
import { BaseImageProvider } from '../src/services/images/providers/baseProvider.js';
import { WikimediaProvider } from '../src/services/images/providers/wikimediaProvider.js';
import { OpenverseProvider } from '../src/services/images/providers/openverseProvider.js';
import { UnsplashProvider } from '../src/services/images/providers/unsplashProvider.js';
import { ImageVerifier } from '../src/services/images/imageVerifier.js';
import { ImageService } from '../src/services/images/imageService.js';
import { ImageRecoveryService } from '../src/services/images/imageRecovery.js';
import {
  requireAdminMutationAuth,
  createAdminSessionToken
} from '../src/middleware/adminAuth.js';
import { generateSelfSignedCert } from './helpers/tlsTestCert.js';
import {
  createIsolatedTestPool,
  resetAndSeedSyntheticFixtures,
  ISOLATED_DB_NAME,
  STRICT_TEST_SQL_MODE
} from './helpers/isolatedDb.js';
import { createEphemeralTestAdminKey } from './helpers/isolatedTestEnv.js';

const P01_READ_KEY = createEphemeralTestAdminKey('p01-read');
const P01_MUTATION_KEY = createEphemeralTestAdminKey('p01-mutation');
const P01_LOCK_KEY = createEphemeralTestAdminKey('p01-lock');
const P01_SESSION_KEY = createEphemeralTestAdminKey('p01-session');

function createMockConnection(handler) {
  const queries = [];
  let committed = false;
  let rolledBack = false;
  let released = false;

  return {
    queries,
    get committed() {
      return committed;
    },
    get rolledBack() {
      return rolledBack;
    },
    get released() {
      return released;
    },
    async beginTransaction() {},
    async commit() {
      committed = true;
    },
    async rollback() {
      rolledBack = true;
    },
    release() {
      released = true;
    },
    async query(sql, params = []) {
      queries.push({ sql, params });
      return handler(sql, params, queries);
    }
  };
}

describe('Phase 01 Core Infrastructure Repair - Comprehensive Regression Suite', () => {
  after(async () => {
    await closePool();
  });

  // =========================================================================
  // 1. Admin Dashboard Nationwide API Contract, Filters, Pagination, Uniqueness
  // =========================================================================
  test('Admin overview exposes nationwide metrics across all 36 States/UTs without WB-only cap', async () => {
    const prevKey = process.env.CIMS_ADMIN_KEY;
    process.env.CIMS_ADMIN_KEY = P01_READ_KEY;
    try {
      const res = await request(app)
        .get('/api/admin/images/overview')
        .set('x-admin-key', P01_READ_KEY);
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);

      const overview = res.body.data;
      assert.ok(overview.totalImages >= 2000);
      assert.ok(overview.activeEntityImages >= 1500);
      assert.equal(overview.coverage.statesTotal, 36);
      assert.equal(overview.coverage.statesCovered, 36);
      assert.equal(overview.coverage.districtsTotal, 784);
      assert.ok(overview.statusCounts && typeof overview.statusCounts.verified === 'number');
      assert.ok(typeof overview.statusCounts.broken === 'number');
    } finally {
      if (prevKey !== undefined) process.env.CIMS_ADMIN_KEY = prevKey;
      else delete process.env.CIMS_ADMIN_KEY;
    }
  });

  test('Admin filter options return all 36 States/UTs and scoped cascading Districts & Tourist Places', async () => {
    const prevKey = process.env.CIMS_ADMIN_KEY;
    process.env.CIMS_ADMIN_KEY = P01_READ_KEY;
    try {
      const allRes = await request(app)
        .get('/api/admin/images/filters')
        .set('x-admin-key', P01_READ_KEY);
      assert.equal(allRes.status, 200);
      assert.equal(allRes.body.data.states.length, 36);

      const rajasthanRes = await request(app)
        .get('/api/admin/images/filters?stateSlug=rajasthan')
        .set('x-admin-key', P01_READ_KEY);
      assert.equal(rajasthanRes.status, 200);
      assert.equal(rajasthanRes.body.data.districts.length, 41);
      assert.ok(rajasthanRes.body.data.districts.every((d) => d.stateSlug === 'rajasthan'));
    } finally {
      if (prevKey !== undefined) process.env.CIMS_ADMIN_KEY = prevKey;
      else delete process.env.CIMS_ADMIN_KEY;
    }
  });

  test('Admin images endpoint supports nationwide filtering, server pagination, search, and zero duplicate rowKeys', async () => {
    const prevKey = process.env.CIMS_ADMIN_KEY;
    process.env.CIMS_ADMIN_KEY = P01_READ_KEY;
    try {
      const keralaRes = await request(app)
        .get('/api/admin/images?stateSlug=kerala&page=1&limit=10')
        .set('x-admin-key', P01_READ_KEY);
      assert.equal(keralaRes.status, 200);
      assert.equal(keralaRes.body.success, true);
      assert.ok(keralaRes.body.total > 0);
      assert.equal(keralaRes.body.limit, 10);
      assert.ok(keralaRes.body.data.length <= 10);

      const rowKeys = new Set();
      for (const item of keralaRes.body.data) {
        assert.ok(item.rowKey, 'Missing unique rowKey');
        assert.ok(!rowKeys.has(item.rowKey), `Duplicate rowKey detected: ${item.rowKey}`);
        rowKeys.add(item.rowKey);

        assert.equal(item.stateName, 'Kerala');
        assert.ok(item.thumbnailUrl, 'thumbnailUrl must never be undefined');
        assert.ok(item.url, 'url must never be undefined');
        assert.ok(!String(item.thumbnailUrl).includes('/assets/images/destination-placeholder.svg'));
      }

      const searchRes = await request(app)
        .get('/api/admin/images?search=Darjeeling&page=1&limit=5')
        .set('x-admin-key', P01_READ_KEY);
      assert.equal(searchRes.status, 200);
      assert.ok(searchRes.body.data.some((row) => /darjeeling/i.test(`${row.entityName} ${row.title}`)));

      const brokenRes = await request(app)
        .get('/api/admin/images?status=broken&page=1&limit=10')
        .set('x-admin-key', P01_READ_KEY);
      assert.equal(brokenRes.status, 200);
      assert.ok(brokenRes.body.total >= 1);
      assert.ok(brokenRes.body.data.every((row) => row.status === 'broken'));
    } finally {
      if (prevKey !== undefined) process.env.CIMS_ADMIN_KEY = prevKey;
      else delete process.env.CIMS_ADMIN_KEY;
    }
  });

  // =========================================================================
  // 2. Unified API Contract, Serializer Attribution, & Fallback Path Integrity
  // =========================================================================
  test('Public endpoints propagate onlineImageId, attribution, and backups across States, Districts, Places, Search', async () => {
    const stateRes = await request(app).get('/api/states/rajasthan');
    assert.equal(stateRes.status, 200);
    const raj = stateRes.body.data;
    assert.ok(raj.onlineImageId, 'State should include onlineImageId');
    assert.ok(raj.heroOnlineImageId, 'State should include heroOnlineImageId');
    assert.ok(raj.photographer);
    assert.ok(raj.license);
    assert.ok(!String(raj.image).includes('/assets/images/destination-placeholder.svg'));

    const distRes = await request(app).get('/api/states/west-bengal/districts/darjeeling');
    assert.equal(distRes.status, 200);
    const darj = distRes.body.data;
    assert.ok(darj.onlineImageId);
    assert.ok(darj.attribution);
    assert.ok(Array.isArray(darj.attractions) && darj.attractions.length > 0);
    const attrWithOnline = darj.attractions.find((a) => a.onlineImageId);
    assert.ok(attrWithOnline, 'District attractions should propagate CIMS onlineImageId');
    assert.ok(attrWithOnline.license);

    const searchRes = await request(app).get('/api/search?q=Jaipur');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.body.data.length > 0);
    const jaipurResult = searchRes.body.data.find((r) => r.name === 'Jaipur');
    assert.ok(jaipurResult?.onlineImageId, 'Search result should use CIMS onlineImageId');
  });

  test('Serializer promotes backup ID & attribution when primary missing, and clears ID/attribution on SVG placeholder', () => {
    const backupOnlyRow = {
      id: 42,
      name: 'Test District',
      slug: 'test-district',
      state_slug: 'rajasthan',
      state_name: 'Rajasthan',
      online_image_id: null,
      online_image_url: null,
      backup_online_image_id: 777,
      backup_image_url: 'https://upload.wikimedia.org/wikipedia/commons/backup.jpg',
      backup_thumbnail_url: 'https://thumb.wikimedia.org/wikipedia/commons/backup-thumb.jpg',
      backup_image_provider: 'wikimedia',
      backup_image_photographer: 'Backup Photographer',
      backup_image_license: 'CC BY 4.0',
      backup_image_attribution: 'Photo by Backup Photographer (CC BY 4.0)',
      backup_image_source_url: 'https://commons.wikimedia.org/wiki/File:Backup.jpg',
      image_url: '/assets/images/destination-placeholder.svg'
    };

    const withBackup = serializeDistrict(backupOnlyRow);
    assert.equal(withBackup.image, 'https://upload.wikimedia.org/wikipedia/commons/backup.jpg');
    assert.equal(withBackup.onlineImageId, 777);
    assert.equal(withBackup.photographer, 'Backup Photographer');
    assert.equal(withBackup.license, 'CC BY 4.0');
    assert.equal(withBackup.isPlaceholder, false);

    const placeholderOnlyRow = {
      id: 43,
      name: 'Missing District',
      slug: 'missing-district',
      state_slug: 'kerala',
      state_name: 'Kerala',
      image_url: '/assets/images/destination-placeholder.svg',
      image_photographer: 'Stale Primary Photographer'
    };

    const withPlaceholder = serializeDistrict(placeholderOnlyRow);
    assert.equal(withPlaceholder.image, CANONICAL_FALLBACK_IMAGE);
    assert.equal(withPlaceholder.image, '/images/destination-placeholder.svg');
    assert.equal(withPlaceholder.onlineImageId, null);
    assert.equal(withPlaceholder.photographer, null);
    assert.equal(withPlaceholder.license, null);
    assert.equal(withPlaceholder.attribution, null);
    assert.equal(withPlaceholder.isPlaceholder, true);

    const sliderLegacy = serializeSliderItem({
      destination_name: 'Sample',
      image_url: '/assets/images/destination-placeholder.svg'
    });
    assert.equal(sliderLegacy.image, '/images/destination-placeholder.svg');

    const stateSerialized = serializeState({ id: 1, name: 'Goa', slug: 'goa', region_type: 'state', image_url: 'https://upload.wikimedia.org/a.jpg?width=800&token=123', online_image_id: 99 });
    assert.equal(stateSerialized.image, 'https://upload.wikimedia.org/a.jpg?width=800&token=123');

    const placeSerialized = serializePlace({ id: 5, name: 'Spot', image_url: '/assets/images/destination-placeholder.svg' });
    assert.equal(placeSerialized.image, '/images/destination-placeholder.svg');

    const exploreSerialized = serializeExploreItem({ destination_name: 'Spot', image_url: '/images/custom.jpg' });
    assert.equal(exploreSerialized.img, '/images/custom.jpg');
  });

  // =========================================================================
  // 3. URL Normalization, SSRF Protection, Redirect Blocking, & MIME Validation
  // =========================================================================
  test('URL security preserves query params and rejects SSRF, private IPs, credentials, and insecure HTTP', () => {
    const validWithQuery = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Test.jpg?width=1280&utm_source=test';
    assert.equal(normalizeImageUrl(validWithQuery), validWithQuery);

    const blockedUrls = [
      'http://upload.wikimedia.org/test.jpg',
      'https://localhost/image.jpg',
      'https://127.0.0.1:8080/secret.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://192.168.1.1/cam.jpg',
      'https://172.16.0.1/internal.jpg',
      'https://10.0.0.5/internal.jpg',
      'https://[::1]/loopback.jpg',
      'https://[::ffff:127.0.0.1]/mapped.jpg',
      'https://user:pass@upload.wikimedia.org/test.jpg'
    ];

    for (const bad of blockedUrls) {
      const check = validateExternalImageUrl(bad);
      assert.equal(check.valid, false, `Expected URL to be blocked: ${bad}`);
    }
  });

  test('BaseImageProvider.verifyUrl blocks SSRF redirects and invalid MIME types while classifying HTTP 429 as transient', async () => {
    const redirectProvider = new BaseImageProvider('wikimedia', {
      fetchImpl: async () => ({
        status: 302,
        ok: false,
        headers: new Headers({ location: 'http://127.0.0.1:5000/admin' })
      })
    });
    const ssrfRedirect = await redirectProvider.verifyUrl('https://example.com/photo.jpg');
    assert.equal(ssrfRedirect.isAccessible, false);
    assert.equal(ssrfRedirect.status, 403);
    assert.match(ssrfRedirect.error, /SSRF/i);

    const htmlProvider = new BaseImageProvider('wikimedia', {
      fetchImpl: async () => ({
        status: 200,
        ok: true,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8', 'content-length': '2048' })
      })
    });
    const invalidMime = await htmlProvider.verifyUrl('https://upload.wikimedia.org/fake.jpg');
    assert.equal(invalidMime.isAccessible, false);
    assert.equal(invalidMime.isTransient, false);

    const rateLimitProvider = new BaseImageProvider('wikimedia', {
      fetchImpl: async () => ({
        status: 429,
        ok: false,
        headers: new Headers({ 'content-type': 'text/plain' })
      })
    });
    const rlCheck = await rateLimitProvider.verifyUrl('https://upload.wikimedia.org/ratelimit.jpg');
    assert.equal(rlCheck.isAccessible, false);
    assert.equal(rlCheck.isRateLimited, true);
    assert.equal(rlCheck.isTransient, true);
  });

  // =========================================================================
  // 4. Verifier Transient vs Permanent Status Transitions (Mocked DB)
  // =========================================================================
  test('ImageVerifier preserves verified status on HTTP 429 and only marks broken after 3 permanent failures', async () => {
    const updates = [];
    const mockPool = {
      async query(sql, params) {
        if (sql.includes('SELECT * FROM images')) {
          return [[{ id: 10, provider_name: 'wikimedia', display_url: 'https://upload.wikimedia.org/test.jpg', consecutive_failures: 2, status: 'verified' }]];
        }
        updates.push({ sql, params });
        return [{ insertId: 1 }];
      }
    };

    const verifier = new ImageVerifier();

    // Case 1: Transient HTTP 429 should NOT increment consecutive_failures or mark broken
    const rateLimitResult = await verifier.verifyImage(10, 'manual', {
      pool: mockPool,
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({
          verifyUrl: async () => ({ isAccessible: false, status: 429, isRateLimited: true, isTransient: true, error: 'Rate limited' })
        })
      }
    });
    assert.equal(rateLimitResult.isRateLimited, true);
    assert.equal(rateLimitResult.imageStatus, 'verified');

    // Case 2: 3rd permanent HTTP 404 transitions to 'broken'
    const permanentResult = await verifier.verifyImage(10, 'manual', {
      pool: mockPool,
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({
          verifyUrl: async () => ({ isAccessible: false, status: 404, isRateLimited: false, isTransient: false, error: 'HTTP 404' })
        })
      }
    });
    assert.equal(permanentResult.imageStatus, 'broken');
    assert.ok(updates.some((u) => u.params?.[0] === 'broken'));
  });

  // =========================================================================
  // 5. Report Failure Security, Validation, & Deduplication
  // =========================================================================
  test('POST /api/images/report-failure rejects invalid IDs and nonexistent DB IDs without mutations', async () => {
    const invalidRes = await request(app)
      .post('/api/images/report-failure')
      .send({ imageId: -5 });
    assert.equal(invalidRes.status, 400);

    const notFoundRes = await request(app)
      .post('/api/images/report-failure')
      .send({ imageId: 999999999 });
    assert.equal(notFoundRes.status, 404);
  });

  test('ImageService.reportFailure deduplicates queued jobs and ignores placeholder failures', async () => {
    let insertedJobs = 0;
    const mockPool = {
      async query(sql) {
        if (sql.includes('SELECT id, status')) {
          return [[{ id: 55, status: 'verified', display_url: 'https://upload.wikimedia.org/a.jpg' }]];
        }
        if (sql.includes('SELECT id FROM image_jobs')) {
          return insertedJobs === 0 ? [[]] : [[{ id: 500 }]];
        }
        if (sql.includes('INSERT INTO image_jobs')) {
          insertedJobs += 1;
          return [{ insertId: 500 }];
        }
        return [[]];
      }
    };

    const svc = new ImageService();
    const placeholderIgnore = await svc.reportFailure(55, 'destination-placeholder.svg failed', { pool: mockPool, skipBackground: true });
    assert.equal(placeholderIgnore.ignored, true);
    assert.equal(insertedJobs, 0);

    const firstReport = await svc.reportFailure(55, 'Client load error', { pool: mockPool, skipBackground: true });
    assert.equal(firstReport.queued, true);
    assert.equal(insertedJobs, 1);

    const dupeReport = await svc.reportFailure(55, 'Client load error', { pool: mockPool, skipBackground: true });
    assert.equal(dupeReport.deduplicated, true);
    assert.equal(insertedJobs, 1);
  });

  // =========================================================================
  // 6. Admin Mutation Authentication Guard
  // =========================================================================
  test('requireAdminMutationAuth enforces CIMS_ADMIN_KEY when configured and fails closed in production', () => {
    const prevKey = process.env.CIMS_ADMIN_KEY;
    const prevEnv = process.env.NODE_ENV;

    try {
      process.env.CIMS_ADMIN_KEY = P01_MUTATION_KEY;

      const makeRes = () => {
        const state = { statusCode: 200, body: null };
        return {
          state,
          status(code) {
            state.statusCode = code;
            return this;
          },
          json(payload) {
            state.body = payload;
            return this;
          }
        };
      };

      let nextCalled = false;
      const unauthRes = makeRes();
      requireAdminMutationAuth(
        { ip: '127.0.0.1', get: () => '' },
        unauthRes,
        () => { nextCalled = true; }
      );
      assert.equal(nextCalled, false);
      assert.equal(unauthRes.state.statusCode, 403);

      const authRes = makeRes();
      requireAdminMutationAuth(
        { ip: '127.0.0.1', get: (h) => (h.toLowerCase() === 'x-admin-key' ? P01_MUTATION_KEY : '') },
        authRes,
        () => { nextCalled = true; }
      );
      assert.equal(nextCalled, true);

      delete process.env.CIMS_ADMIN_KEY;
      process.env.NODE_ENV = 'production';
      let prodNext = false;
      const prodRes = makeRes();
      requireAdminMutationAuth(
        { ip: '127.0.0.1', get: () => '' },
        prodRes,
        () => { prodNext = true; }
      );
      assert.equal(prodNext, false);
      assert.equal(prodRes.state.statusCode, 403);
    } finally {
      if (prevKey !== undefined) process.env.CIMS_ADMIN_KEY = prevKey;
      else delete process.env.CIMS_ADMIN_KEY;
      if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv;
      else delete process.env.NODE_ENV;
    }
  });

  // =========================================================================
  // 7. Location-Aware Image Recovery (Dynamic Geo, Rejections, Manual Review, Dry-Run, Concurrency)
  // =========================================================================
  test('ImageRecoveryService builds dynamic queries for non-WB entities, never hardcodes West Bengal, and supports dryRun', async () => {
    const recovery = new ImageRecoveryService();
    const searchQueriesSeen = [];
    let writeExecuted = false;

    const mockPool = {
      async getConnection() {
        return createMockConnection(async (sql) => {
          if (sql.includes('FROM districts d')) {
            return [[{ id: 501, name: 'Jaipur', slug: 'jaipur', headquarters: 'Jaipur', known_for: 'Hawa Mahal', state_id: 21, state_name: 'Rajasthan', state_slug: 'rajasthan', region_type: 'state' }]];
          }
          if (sql.includes('FOR UPDATE')) {
            return [[{ id: 90, image_id: 1001 }]];
          }
          if (sql.includes('image_role = \'backup\'')) {
            return [[]];
          }
          if (sql.startsWith('INSERT') || sql.startsWith('UPDATE')) {
            writeExecuted = true;
          }
          return [[]];
        });
      }
    };

    const result = await recovery.recoverEntityImage('district', 501, 1001, 'Broken test', {
      dryRun: true,
      pool: mockPool,
      deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
      providerManager: {
        getProvider: () => ({
          search: async (q) => {
            searchQueriesSeen.push(q);
            return [
              {
                providerName: 'wikimedia',
                providerImageId: 'File:Hawa_Mahal_Jaipur_Rajasthan.jpg',
                originalUrl: 'https://upload.wikimedia.org/wikipedia/commons/hawa.jpg',
                displayUrl: 'https://upload.wikimedia.org/wikipedia/commons/hawa.jpg',
                thumbnailUrl: 'https://thumb.wikimedia.org/wikipedia/commons/hawa.jpg',
                sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Hawa_Mahal_Jaipur_Rajasthan.jpg',
                title: 'Hawa Mahal in Jaipur, Rajasthan, India',
                description: 'Historic Pink City landmark in Jaipur Rajasthan',
                photographerName: 'Rajesh Sharma',
                licenseName: 'CC BY-SA 4.0',
                width: 1600,
                height: 1000
              }
            ];
          },
          verifyUrl: async () => ({ isAccessible: true, status: 200 })
        })
      },
      delayFn: async () => {}
    });

    assert.equal(result.dryRun, true);
    assert.equal(result.plannedAction, 'replace_primary');
    assert.equal(writeExecuted, false);
    assert.ok(searchQueriesSeen.length >= 1);
    assert.ok(searchQueriesSeen.every((q) => !/west bengal/i.test(q)));
    assert.match(searchQueriesSeen[0], /Jaipur Rajasthan India/i);
  });

  test('ImageRecoveryService rejects wrong-state candidates and routes ambiguous matches to manual_review', async () => {
    const recovery = new ImageRecoveryService();
    const insertedImages = [];

    const makeMockPool = () => ({
      async getConnection() {
        return createMockConnection(async (sql, params) => {
          if (sql.includes('FROM districts d')) {
            return [[{ id: 502, name: 'Udaipur', slug: 'udaipur', headquarters: 'Udaipur', state_id: 21, state_name: 'Rajasthan', state_slug: 'rajasthan', region_type: 'state' }]];
          }
          if (sql.includes('FOR UPDATE')) {
            return [[{ id: 91, image_id: 1002 }]];
          }
          if (sql.includes('image_role = \'backup\'')) {
            return [[]];
          }
          if (sql.includes('INSERT INTO images')) {
            insertedImages.push({ sql, params });
            return [{ insertId: 7001 }];
          }
          return [[]];
        });
      }
    });

    // Candidate 1 has conflicting state ("West Bengal"), Candidate 2 is ambiguous (mentions "Udaipur" without state/strong evidence)
    const outcome = await recovery.recoverEntityImage('district', 502, 1002, 'Broken', {
      pool: makeMockPool(),
      deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
      providerManager: {
        getProvider: () => ({
          search: async () => [
            {
              providerName: 'wikimedia',
              providerImageId: 'File:Wrong_State.jpg',
              originalUrl: 'https://upload.wikimedia.org/wrong.jpg',
              displayUrl: 'https://upload.wikimedia.org/wrong.jpg',
              title: 'Udaipur Temple in West Bengal',
              photographerName: 'UserA',
              licenseName: 'CC BY 4.0',
              width: 1200
            },
            {
              providerName: 'wikimedia',
              providerImageId: 'File:Ambiguous_Udaipur.jpg',
              originalUrl: 'https://upload.wikimedia.org/ambiguous.jpg',
              displayUrl: 'https://upload.wikimedia.org/ambiguous.jpg',
              title: 'Lake Palace view in Udaipur',
              photographerName: 'UserB',
              licenseName: 'CC BY 4.0',
              width: 1200
            }
          ],
          verifyUrl: async () => ({ isAccessible: true, status: 200 })
        })
      },
      delayFn: async () => {}
    });

    assert.equal(outcome.recovered, false);
    assert.equal(outcome.queuedForManualReview, true);
    assert.equal(outcome.status, 'manual_review');
    assert.equal(outcome.reviewStatus, 'pending_review');
    assert.equal(insertedImages.length, 1);
    assert.match(insertedImages[0].sql, /'manual_review', 'pending_review'/);
    assert.equal(insertedImages[0].params.includes('Rajasthan'), true);
    assert.equal(insertedImages[0].params.includes('West Bengal'), false);
  });

  test('ImageRecoveryService enforces per-entity concurrency locking and atomic replacement writes', async () => {
    const recovery = new ImageRecoveryService();
    let providerCalls = 0;

    const mockPool = {
      async getConnection() {
        return createMockConnection(async (sql) => {
          if (sql.includes('FROM tourist_places p')) {
            return [[{ id: 300, name: 'Charminar', slug: 'charminar', district_id: 77, district_name: 'Hyderabad', state_id: 31, state_name: 'Telangana', state_slug: 'telangana', region_type: 'state' }]];
          }
          if (sql.includes('FOR UPDATE')) {
            return [[{ id: 120, image_id: 4001 }]];
          }
          if (sql.includes('image_role = \'backup\'')) {
            return [[]];
          }
          if (sql.includes('INSERT INTO images')) {
            return [{ insertId: 8888 }];
          }
          return [{ affectedRows: 1 }];
        });
      }
    };

    const deps = {
      pool: mockPool,
      deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
      providerManager: {
        getProvider: () => ({
          search: async () => {
            providerCalls += 1;
            await new Promise((r) => setTimeout(r, 25));
            return [
              {
                providerName: 'wikimedia',
                providerImageId: 'File:Charminar_Hyderabad_Telangana.jpg',
                originalUrl: 'https://upload.wikimedia.org/charminar.jpg',
                displayUrl: 'https://upload.wikimedia.org/charminar.jpg',
                thumbnailUrl: 'https://thumb.wikimedia.org/charminar.jpg',
                sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Charminar.jpg',
                title: 'Charminar monument in Hyderabad, Telangana, India',
                photographerName: 'Srinivas',
                licenseName: 'CC BY 4.0',
                width: 1400,
                height: 900
              }
            ];
          },
          verifyUrl: async () => ({ isAccessible: true, status: 200 })
        })
      },
      delayFn: async () => {}
    };

    const [resA, resB] = await Promise.all([
      recovery.recoverEntityImage('tourist_place', 300, 4001, 'Test lock', deps),
      recovery.recoverEntityImage('tourist_place', 300, 4001, 'Test lock duplicate', deps)
    ]);

    assert.equal(providerCalls, 1, 'Concurrent calls for same entity must share in-flight lock');
    assert.equal(resA.recovered, true);
    assert.equal(resA.newImageId, 8888);
    assert.equal(resB, resA);
  });

  // =========================================================================
  // 8. DNS Rebinding, Provider Timeouts, DB Concurrency & Backup Promotion,
  //    Unauthorized Route Mutations, & Public Collection Compatibility
  // =========================================================================
  test('DNS rebinding validation blocks domains resolving to private/loopback/metadata IPs', async () => {
    const reboundIpv4 = await resolveAndValidateExternalUrl('https://evil.example.com/photo.jpg', {
      dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }]
    });
    assert.equal(reboundIpv4.valid, false);
    assert.equal(reboundIpv4.status, 403);
    assert.match(reboundIpv4.error, /Rebinding/i);

    const reboundMetadata = await resolveAndValidateExternalUrl('https://rebind.example.org/img.png', {
      dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }]
    });
    assert.equal(reboundMetadata.valid, false);
    assert.equal(reboundMetadata.status, 403);

    const safeDnsProvider = new BaseImageProvider('wikimedia', {
      dnsLookup: async () => [{ address: '10.0.0.1', family: 4 }],
      fetchImpl: async () => {
        throw new Error('fetchImpl should never be invoked when DNS resolves to private IP');
      }
    });
    const blockedFetch = await safeDnsProvider.verifyUrl('https://evil-dns.example.com/a.jpg');
    assert.equal(blockedFetch.isAccessible, false);
    assert.equal(blockedFetch.status, 403);
    assert.match(blockedFetch.error, /Rebinding/i);
  });

  test('BaseImageProvider & ImageVerifier classify provider timeouts and HTTP 503 as transient without demoting verified status', async () => {
    const timeoutProvider = new BaseImageProvider('wikimedia', {
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'AbortError';
        throw err;
      }
    });
    const timeoutCheck = await timeoutProvider.verifyUrl('https://upload.wikimedia.org/slow.jpg');
    assert.equal(timeoutCheck.isAccessible, false);
    assert.equal(timeoutCheck.isTransient, true);
    assert.equal(timeoutCheck.isTimeout, true);

    const unavailableProvider = new BaseImageProvider('wikimedia', {
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () => ({
        status: 503,
        ok: false,
        headers: new Headers({ 'content-type': 'text/plain' })
      })
    });
    const check503 = await unavailableProvider.verifyUrl('https://upload.wikimedia.org/503.jpg');
    assert.equal(check503.isTransient, true);
    assert.equal(check503.status, 503);

    let updatedSqls = [];
    const verifier = new ImageVerifier();
    const res503 = await verifier.verifyImage(22, 'manual', {
      pool: {
        async query(sql, params) {
          if (sql.includes('SELECT * FROM images')) {
            return [[{ id: 22, provider_name: 'wikimedia', display_url: 'https://upload.wikimedia.org/503.jpg', consecutive_failures: 2, status: 'verified' }]];
          }
          updatedSqls.push({ sql, params });
          return [{ insertId: 1 }];
        }
      },
      providerManager: {
        trackUsage: async () => {},
        getProvider: () => ({ verifyUrl: async () => check503 })
      }
    });
    assert.equal(res503.isTransient, true);
    assert.equal(res503.imageStatus, 'verified');
    assert.equal(updatedSqls.some((u) => /status = 'broken'/.test(u.sql)), false);
  });

  test('Unauthorized HTTP requests to POST /api/admin/images mutations are rejected with 403 when CIMS_ADMIN_KEY is configured', async () => {
    const prevKey = process.env.CIMS_ADMIN_KEY;
    try {
      process.env.CIMS_ADMIN_KEY = P01_LOCK_KEY;
      const verifyRes = await request(app).post('/api/admin/images/1/verify');
      assert.equal(verifyRes.status, 403);
      assert.equal(verifyRes.body.success, false);

      const collectRes = await request(app).post('/api/admin/images/collect-wb');
      assert.equal(collectRes.status, 403);
      assert.equal(collectRes.body.success, false);
    } finally {
      if (prevKey !== undefined) process.env.CIMS_ADMIN_KEY = prevKey;
      else delete process.env.CIMS_ADMIN_KEY;
    }
  });

  test('ImageRecoveryService promotes verified active backup cleanly and aborts stale concurrent DB replacements', async () => {
    const recovery = new ImageRecoveryService();

    // Case 1: Active backup promotion deactivates old primary cleanly
    const promoQueries = [];
    const promoPool = {
      async getConnection() {
        return createMockConnection(async (sql, params) => {
          promoQueries.push({ sql, params });
          if (sql.includes('FROM districts d')) {
            return [[{ id: 601, name: 'Jodhpur', slug: 'jodhpur', state_id: 21, state_name: 'Rajasthan', state_slug: 'rajasthan', region_type: 'state' }]];
          }
          if (sql.includes('FOR UPDATE')) {
            return [[{ id: 10, image_id: 700 }]];
          }
          if (sql.includes("ei.image_role = 'backup'")) {
            return [[{ id: 11, image_id: 701, display_url: 'https://upload.wikimedia.org/jodhpur-backup.jpg', provider_name: 'wikimedia' }]];
          }
          return [{ affectedRows: 1 }];
        });
      }
    };

    const promoted = await recovery.recoverEntityImage('district', 601, 700, 'Broken primary', {
      pool: promoPool,
      providerManager: {
        getProvider: () => ({ verifyUrl: async () => ({ isAccessible: true, status: 200 }) })
      }
    });
    assert.equal(promoted.recovered, true);
    assert.equal(promoted.promotedBackup, true);
    assert.equal(promoted.newImageId, 701);
    assert.ok(promoQueries.some((q) => /SET is_active = FALSE/i.test(q.sql)));
    assert.ok(promoQueries.some((q) => /auto_backup_promoter/.test(q.sql)));

    // Case 2: DB FOR UPDATE lock detects primary was already updated by another worker
    let selectUpdateCount = 0;
    const stalePool = {
      async getConnection() {
        return createMockConnection(async (sql) => {
          if (sql.includes('FROM districts d')) {
            return [[{ id: 602, name: 'Bikaner', slug: 'bikaner', state_id: 21, state_name: 'Rajasthan', state_slug: 'rajasthan', region_type: 'state' }]];
          }
          if (sql.includes('FOR UPDATE')) {
            selectUpdateCount += 1;
            return [[{ id: 12, image_id: selectUpdateCount === 1 ? 800 : 999 }]];
          }
          if (sql.includes("ei.image_role = 'backup'")) {
            return [[]];
          }
          return [{ affectedRows: 1 }];
        });
      }
    };

    const raceOutcome = await recovery.recoverEntityImage('district', 602, 800, 'Race test', {
      pool: stalePool,
      deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
      providerManager: {
        getProvider: () => ({
          search: async () => ([{
            providerName: 'wikimedia',
            providerImageId: 'File:Bikaner_Rajasthan.jpg',
            originalUrl: 'https://upload.wikimedia.org/bikaner.jpg',
            displayUrl: 'https://upload.wikimedia.org/bikaner.jpg',
            title: 'Junagarh Fort Bikaner Rajasthan India',
            photographerName: 'Photographer',
            licenseName: 'CC BY 4.0',
            width: 1200
          }]),
          verifyUrl: async () => ({ isAccessible: true, status: 200 })
        })
      },
      delayFn: async () => {}
    });
    assert.equal(raceOutcome.recovered, false);
    assert.equal(raceOutcome.skipped, true);
  });

  test('Public API backward compatibility verified across states, collections, places, and featured endpoints', async () => {
    const [statesRes, destRes, topRes, featRes, placesRes] = await Promise.all([
      request(app).get('/api/states'),
      request(app).get('/api/destinations'),
      request(app).get('/api/top-places'),
      request(app).get('/api/featured'),
      request(app).get('/api/places?limit=5')
    ]);

    assert.equal(statesRes.status, 200);
    assert.equal(statesRes.body.data.length, 36);
    assert.ok(statesRes.body.data[0].image);
    assert.ok(statesRes.body.data[0].heroImage);
    assert.ok(statesRes.body.data[0].buttonUrl);

    assert.equal(destRes.status, 200);
    assert.ok(destRes.body.data.length > 0);
    assert.ok(destRes.body.data[0].img);
    assert.ok(destRes.body.data[0].image);

    assert.equal(topRes.status, 200);
    assert.ok(topRes.body.data.length > 0);
    assert.ok(topRes.body.data[0].img);

    assert.equal(featRes.status, 200);
    assert.ok(Array.isArray(featRes.body.data.explore));
    assert.ok(Array.isArray(featRes.body.data.topPlaces));

    assert.equal(placesRes.status, 200);
    assert.ok(placesRes.body.data.length > 0);
    assert.ok(placesRes.body.data[0].image);
  });

  // =========================================================================
  // 9. P0 Security & Strict-Mode DB Integrity Verification Tests
  // =========================================================================
  test('SEC-01: DNS lookup timeout, mixed public/private records, IPv6 multicast, and socket IP pinning', async () => {
    // 1. IPv6 multicast blocked cleanly
    assert.equal(validateExternalImageUrl('https://[ff02::1]/a.jpg').valid, false);

    // 2. Mixed public + private DNS record must reject
    const mixed = await resolveAndValidateExternalUrl('https://mixed.example.com/a.jpg', {
      dnsLookup: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 }
      ]
    });
    assert.equal(mixed.valid, false);
    assert.equal(mixed.status, 403);

    // 3. Slow DNS lookup enforces timeout cleanly
    const timedOut = await resolveAndValidateExternalUrl('https://slow-dns.example.com/a.jpg', {
      dnsTimeoutMs: 25,
      dnsLookup: () => new Promise(() => {})
    });
    assert.equal(timedOut.valid, false);
    assert.equal(timedOut.isTimeout, true);
    assert.equal(timedOut.isTransient, true);

    // 4. Socket lookup pinning prevents TOCTOU DNS rebinding
    const capturedLookups = [];
    const mockHttps = {
      request(reqOpts, cb) {
        capturedLookups.push({ servername: reqOpts.servername, lookup: reqOpts.lookup });
        // Simulate net.Socket invoking reqOpts.lookup
        reqOpts.lookup('photos.example.org', { all: false }, (err, ip, fam) => {
          assert.ifError(err);
          assert.equal(ip, '93.184.216.34');
          assert.equal(fam, 4);
        });
        // Reject unexpected hostname during connect
        reqOpts.lookup('evil.internal', { all: false }, (err) => {
          assert.ok(err && /SSRF Pinning Block/i.test(err.message));
        });

        const reqEmitter = new EventEmitter();
        reqEmitter.end = () => {
          const resEmitter = new EventEmitter();
          resEmitter.statusCode = 200;
          resEmitter.headers = { 'content-type': 'image/jpeg', 'content-length': '2048' };
          resEmitter.destroy = () => {};
          cb(resEmitter);
        };
        reqEmitter.destroy = () => {};
        return reqEmitter;
      }
    };

    const pinnedProvider = new BaseImageProvider('wikimedia', {
      httpsModule: mockHttps,
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }]
    });

    const verifyRes = await pinnedProvider.verifyUrl('https://photos.example.org/pic.jpg');
    assert.equal(verifyRes.isAccessible, true);
    assert.equal(capturedLookups.length, 1);
    assert.equal(capturedLookups[0].servername, 'photos.example.org');
  });

  test('SEC-01B: Real HTTPS TLS servers prove socket-level IP pinning, zero second DNS lookup, and hardened Wikimedia/Openverse/Unsplash transports', async () => {
    const testHost = 'cims-pinning-test.example';
    const { cert, key } = generateSelfSignedCert({ commonName: testHost });
    const allowLoopbackTestHost = (addr) =>
      addr !== '127.0.0.1' && addr !== '127.0.0.2' && addr !== testHost;

    let primaryHits = 0;
    let decoyHits = 0;

    const primaryServer = https.createServer({ cert, key }, (req, res) => {
      primaryHits += 1;
      if (req.url.startsWith('/photo.jpg')) {
        res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': '12' });
        res.end('JPEG_BYTES__');
        return;
      }
      if (req.url.startsWith('/redirect-ssrf')) {
        res.writeHead(302, { location: 'https://169.254.169.254/latest/meta-data/' });
        res.end();
        return;
      }
      if (req.url.startsWith('/wikimedia')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            query: {
              pages: {
                '101': {
                  pageid: 101,
                  title: 'File:Hawa_Mahal_Jaipur_Rajasthan.jpg',
                  imageinfo: [
                    {
                      url: 'https://upload.wikimedia.org/wikipedia/commons/hawa.jpg',
                      thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/hawa.jpg',
                      descriptionurl: 'https://commons.wikimedia.org/wiki/File:Hawa_Mahal.jpg',
                      width: 1600,
                      height: 1000,
                      mime: 'image/jpeg',
                      extmetadata: {
                        Artist: { value: 'Synthetic Photographer' },
                        LicenseShortName: { value: 'CC BY-SA 4.0' }
                      }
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
              {
                id: 'ov-1',
                url: 'https://upload.wikimedia.org/ov/hawa.jpg',
                thumbnail: 'https://upload.wikimedia.org/ov/hawa-thumb.jpg',
                foreign_landing_url: 'https://openverse.org/image/ov-1',
                title: 'Hawa Mahal Jaipur facade',
                creator: 'Openverse Photog',
                license: 'cc-by',
                width: 1400,
                height: 900
              }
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
                id: 'un-1',
                urls: {
                  raw: 'https://images.unsplash.com/photo-1',
                  thumb: 'https://images.unsplash.com/photo-1?w=400'
                },
                links: { html: 'https://unsplash.com/photos/un-1' },
                description: 'Amber Fort Jaipur Rajasthan',
                user: { name: 'Unsplash Creator', links: { html: 'https://unsplash.com/@creator' } },
                width: 1920,
                height: 1080
              }
            ]
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const decoyServer = https.createServer({ cert, key }, (req, res) => {
      decoyHits += 1;
      res.writeHead(500);
      res.end('Decoy IP should never receive socket connections');
    });

    await new Promise((resolve) => primaryServer.listen(0, '127.0.0.1', resolve));
    const port = primaryServer.address().port;
    await new Promise((resolve) => decoyServer.listen(port, '127.0.0.2', resolve));

    try {
      // 1. Socket IP pinning against real fluctuating DNS: call #1 returns 127.0.0.1; subsequent calls would return 127.0.0.2
      let dnsLookupCalls = 0;
      const rebindingDns = async () => {
        dnsLookupCalls += 1;
        return dnsLookupCalls === 1
          ? [{ address: '127.0.0.1', family: 4 }]
          : [{ address: '127.0.0.2', family: 4 }];
      };

      const provider = new BaseImageProvider('wikimedia', {
        ca: cert,
        addressBlockCheck: allowLoopbackTestHost,
        dnsLookup: rebindingDns
      });

      const verifyRes = await provider.verifyUrl(`https://${testHost}:${port}/photo.jpg`);
      assert.equal(verifyRes.isAccessible, true);
      assert.equal(verifyRes.status, 200);
      assert.equal(primaryHits, 1);
      assert.equal(decoyHits, 0, 'Decoy IP 127.0.0.2 must receive zero packets');
      assert.equal(dnsLookupCalls, 1, 'Pinned socket lookup must not trigger a second DNS resolution');

      // 2. Real redirect to internal metadata IP is blocked by redirect SSRF guard
      const staticTestDns = async () => [{ address: '127.0.0.1', family: 4 }];
      const safeRedirectProvider = new BaseImageProvider('wikimedia', {
        ca: cert,
        addressBlockCheck: allowLoopbackTestHost,
        dnsLookup: staticTestDns
      });
      const ssrfRedirect = await safeRedirectProvider.verifyUrl(`https://${testHost}:${port}/redirect-ssrf`);
      assert.equal(ssrfRedirect.isAccessible, false);
      assert.equal(ssrfRedirect.status, 403);
      assert.match(ssrfRedirect.error, /SSRF Redirect Block/i);
      assert.equal(decoyHits, 0);

      // 3. Real HTTPS search calls across Wikimedia, Openverse, and Unsplash all route through pinned HTTPS transport
      const wikimedia = new WikimediaProvider({
        endpoint: `https://${testHost}:${port}/wikimedia`,
        ca: cert,
        addressBlockCheck: allowLoopbackTestHost,
        dnsLookup: staticTestDns
      });
      const wmResults = await wikimedia.search('Hawa Mahal Jaipur');
      assert.equal(wmResults.length, 1);
      assert.equal(wmResults[0].providerName, 'wikimedia');

      const openverse = new OpenverseProvider({
        endpoint: `https://${testHost}:${port}/openverse`,
        ca: cert,
        addressBlockCheck: allowLoopbackTestHost,
        dnsLookup: staticTestDns
      });
      const ovResults = await openverse.search('Hawa Mahal Jaipur');
      assert.equal(ovResults.length, 1);
      assert.equal(ovResults[0].providerName, 'openverse');

      const unsplash = new UnsplashProvider('test-unsplash-key', {
        endpoint: `https://${testHost}:${port}/unsplash`,
        ca: cert,
        addressBlockCheck: allowLoopbackTestHost,
        dnsLookup: staticTestDns
      });
      const unResults = await unsplash.search('Amber Fort Jaipur');
      assert.equal(unResults.length, 1);
      assert.equal(unResults[0].providerName, 'unsplash');

      assert.equal(decoyHits, 0);
      assert.equal(primaryHits, 5);
    } finally {
      primaryServer.close();
      decoyServer.close();
    }
  });

  test('SEC-02: Isolated strict MySQL test DB (restricted credentials) verifies ENUMs, evidence-based confidence, and lock/unverified promotion guards', async () => {
    const isoPool = await createIsolatedTestPool();

    try {
      // 1. Confirm connection runs strictly in isolated DB with zero access to live explore_india
      const [dbInfo] = await isoPool.query('SELECT DATABASE() AS db, @@SESSION.sql_mode AS sqlMode');
      assert.equal(dbInfo[0].db, ISOLATED_DB_NAME);
      assert.match(dbInfo[0].sqlMode, /STRICT_TRANS_TABLES/i);
      assert.match(dbInfo[0].sqlMode, /STRICT_ALL_TABLES/i);

      await assert.rejects(
        () => isoPool.query('SELECT COUNT(*) FROM explore_india.images'),
        /denied|ER_TABLEACCESS_DENIED_ERROR|ER_DBACCESS_DENIED_ERROR/i
      );

      const fixtures = await resetAndSeedSyntheticFixtures(isoPool);

      // 2. Verify strict-mode compatibility across all 4 ENUM columns in isolated schema
      await isoPool.query(`SET SESSION sql_mode = '${STRICT_TEST_SQL_MODE}'`);
      for (const confidence of ['verified_monument', 'district_headquarters', 'regional_landscape', 'unverified']) {
        const [ins] = await isoPool.query(
          `INSERT INTO images (
             provider_name, provider_image_id, original_url, display_url, thumbnail_url,
             country, state, geographic_confidence, status, review_status
           ) VALUES ('wikimedia', ?, 'https://upload.wikimedia.org/e.jpg', 'https://upload.wikimedia.org/e.jpg', 'https://upload.wikimedia.org/e.jpg',
             'India', 'Rajasthan', ?, 'manual_review', 'pending_review')`,
          [`enum-conf-${confidence}`, confidence]
        );
        assert.ok(ins.insertId > 0);
      }

      for (const jobStatus of ['queued', 'processing', 'completed', 'failed']) {
        const [jobIns] = await isoPool.query(
          `INSERT INTO image_jobs (job_type, target_entity_type, target_entity_id, status)
           VALUES ('recover', 'district', ?, ?)`,
          [fixtures.districts.jaipurId, jobStatus]
        );
        assert.ok(jobIns.insertId > 0);
      }

      const recovery = new ImageRecoveryService();

      // 3. Prove geographicConfidence is computed from candidate evidence — NOT hardcoded from entityType
      // Same entity (district Udaipur) evaluated with 3 distinct candidate metadata profiles:
      const makeCandidateProvider = (candidate) => ({
        getProvider: () => ({
          search: async () => [candidate],
          verifyUrl: async () => ({ isAccessible: true, status: 200 })
        })
      });

      // 3a. Generic state-only landscape for a district -> routes to manual_review with 'regional_landscape'
      const weakDistrictRes = await recovery.recoverEntityImage(
        'district',
        fixtures.districts.udaipurId,
        fixtures.images.brokenUdaipurImgId,
        'Strict evidence test - weak regional',
        {
          pool: isoPool,
          dryRun: true,
          deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
          providerManager: makeCandidateProvider({
            providerName: 'wikimedia',
            providerImageId: 'File:Raj_Generic.jpg',
            originalUrl: 'https://upload.wikimedia.org/raj-generic.jpg',
            displayUrl: 'https://upload.wikimedia.org/raj-generic.jpg',
            title: 'Rajasthan India desert sunset landscape',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1600
          })
        }
      );
      assert.equal(weakDistrictRes.plannedAction, 'manual_review');
      assert.equal(weakDistrictRes.geographicConfidence, 'regional_landscape');

      // 3b. District + headquarters + state -> 'district_headquarters'
      const hqDistrictRes = await recovery.recoverEntityImage(
        'district',
        fixtures.districts.udaipurId,
        fixtures.images.brokenUdaipurImgId,
        'Strict evidence test - district HQ',
        {
          pool: isoPool,
          dryRun: true,
          deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
          providerManager: makeCandidateProvider({
            providerName: 'wikimedia',
            providerImageId: 'File:Udaipur_HQ.jpg',
            originalUrl: 'https://upload.wikimedia.org/udaipur-hq.jpg',
            displayUrl: 'https://upload.wikimedia.org/udaipur-hq.jpg',
            title: 'Udaipur city headquarters view Rajasthan India',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1600
          })
        }
      );
      assert.equal(hqDistrictRes.plannedAction, 'replace_primary');
      assert.equal(hqDistrictRes.geographicConfidence, 'district_headquarters');

      // 3c. Explicit landmark/monument + coordinates for same district -> 'verified_monument' committed to isolated DB
      const monumentDistrictRes = await recovery.recoverEntityImage(
        'district',
        fixtures.districts.udaipurId,
        fixtures.images.brokenUdaipurImgId,
        'Strict evidence test - monument in district',
        {
          pool: isoPool,
          deduplicator: { isDuplicatePrimaryDistrictImage: async () => false },
          providerManager: makeCandidateProvider({
            providerName: 'wikimedia',
            providerImageId: 'File:City_Palace_Udaipur_Monument.jpg',
            originalUrl: 'https://upload.wikimedia.org/udaipur-palace.jpg',
            displayUrl: 'https://upload.wikimedia.org/udaipur-palace.jpg',
            title: 'City Palace Udaipur Rajasthan India heritage palace monument',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            latitude: 24.5764,
            longitude: 73.6835,
            width: 1920
          })
        }
      );
      assert.equal(monumentDistrictRes.recovered, true);
      assert.equal(monumentDistrictRes.geographicConfidence, 'verified_monument');

      const [persistedImg] = await isoPool.query(
        'SELECT geographic_confidence, status, review_status FROM images WHERE id = ?',
        [monumentDistrictRes.newImageId]
      );
      assert.equal(persistedImg[0].geographic_confidence, 'verified_monument');
      assert.equal(persistedImg[0].status, 'verified');
      assert.equal(persistedImg[0].review_status, 'auto_approved');

      // 4. Ambiguous/unverified/locked backups are NEVER promoted automatically (Amber Fort fixture)
      const amberOutcome = await recovery.recoverEntityImage(
        'tourist_place',
        fixtures.places.amberFortId,
        fixtures.images.brokenAmberImgId,
        'Should not promote pending/locked backup',
        {
          pool: isoPool,
          providerManager: makeCandidateProvider({
            providerName: 'wikimedia',
            providerImageId: 'File:Ambiguous_Amber.jpg',
            originalUrl: 'https://upload.wikimedia.org/amber-ambiguous.jpg',
            displayUrl: 'https://upload.wikimedia.org/amber-ambiguous.jpg',
            title: 'Jaipur Rajasthan busy market view',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1400
          })
        }
      );
      assert.equal(amberOutcome.recovered, false);
      assert.equal(amberOutcome.queuedForManualReview, true);
      assert.equal(amberOutcome.status, 'manual_review');
      assert.equal(amberOutcome.reviewStatus, 'pending_review');
      assert.equal(amberOutcome.geographicConfidence, 'district_headquarters');

      // Verify Amber Fort primary image stayed pointing to brokenAmberImgId (no unapproved/locked backup promoted)
      const [amberPrimaryRows] = await isoPool.query(
        `SELECT image_id FROM entity_images
         WHERE entity_type = 'tourist_place' AND place_id = ? AND image_role = 'primary' AND is_active = TRUE`,
        [fixtures.places.amberFortId]
      );
      assert.equal(amberPrimaryRows[0].image_id, fixtures.images.brokenAmberImgId);

      // 5. Locked primary image refuses automatic replacement; unlocking allows approved backup promotion
      await isoPool.query('UPDATE images SET is_locked = TRUE WHERE id = ?', [fixtures.images.brokenHawaImgId]);
      const lockedAttempt = await recovery.recoverEntityImage(
        'tourist_place',
        fixtures.places.hawaMahalId,
        fixtures.images.brokenHawaImgId,
        'Locked primary guard check',
        {
          pool: isoPool,
          providerManager: makeCandidateProvider({
            providerName: 'wikimedia',
            providerImageId: 'File:Hawa_Ignore.jpg',
            originalUrl: 'https://upload.wikimedia.org/hawa-ignore.jpg',
            displayUrl: 'https://upload.wikimedia.org/hawa-ignore.jpg',
            title: 'Hawa Mahal Jaipur Rajasthan',
            photographerName: 'Synthetic Photog',
            licenseName: 'CC BY 4.0',
            width: 1600
          })
        }
      );
      assert.equal(lockedAttempt.recovered, false);
      assert.equal(lockedAttempt.locked, true);

      await isoPool.query('UPDATE images SET is_locked = FALSE WHERE id = ?', [fixtures.images.brokenHawaImgId]);
      const unlockedPromotion = await recovery.recoverEntityImage(
        'tourist_place',
        fixtures.places.hawaMahalId,
        fixtures.images.brokenHawaImgId,
        'Promote auto_approved backup',
        {
          pool: isoPool,
          providerManager: {
            getProvider: () => ({ verifyUrl: async () => ({ isAccessible: true, status: 200 }) })
          }
        }
      );
      assert.equal(unlockedPromotion.recovered, true);
      assert.equal(unlockedPromotion.promotedBackup, true);
      assert.equal(unlockedPromotion.newImageId, fixtures.images.approvedHawaBackupId);
    } finally {
      await isoPool.end();
    }
  });

  test('SEC-03: Strict fail-closed admin auth (missing/empty key, HttpOnly cookie, expiry, logout revocation, CSRF, Origin, rate-limit 429)', async () => {
    const prevKey = process.env.CIMS_ADMIN_KEY;
    const prevEnv = process.env.NODE_ENV;

    try {
      // 1. Missing or empty CIMS_ADMIN_KEY MUST fail closed in both development and production (no loopback bypass)
      for (const [mode, badKeyVal] of [
        ['development', undefined],
        ['development', ''],
        ['production', '   ']
      ]) {
        process.env.NODE_ENV = mode;
        if (badKeyVal === undefined) delete process.env.CIMS_ADMIN_KEY;
        else process.env.CIMS_ADMIN_KEY = badKeyVal;

        const statusRes = await request(app).get('/api/admin/auth/status');
        assert.equal(statusRes.status, 200);
        assert.equal(statusRes.body.authRequired, true);
        assert.equal(statusRes.body.authenticated, false);

        if (badKeyVal === undefined) {
          const loginDenied = await request(app)
            .post('/api/admin/auth/login')
            .send({ adminKey: 'anything' });
          assert.equal(loginDenied.status, 403);
        }

        const overviewDenied = await request(app).get('/api/admin/images/overview');
        assert.equal(overviewDenied.status, 403);

        const filtersDenied = await request(app).get('/api/admin/images/filters');
        assert.equal(filtersDenied.status, 403);

        const listDenied = await request(app).get('/api/admin/images');
        assert.equal(listDenied.status, 403);

        const verifyDenied = await request(app).post('/api/admin/images/1/verify');
        assert.equal(verifyDenied.status, 403);

        const collectDenied = await request(app).post('/api/admin/images/collect-wb');
        assert.equal(collectDenied.status, 403);
      }

      // 2. Valid key login issues HttpOnly cookie + session-bound CSRF token
      process.env.NODE_ENV = 'development';
      process.env.CIMS_ADMIN_KEY = P01_SESSION_KEY;

      const goodLogin = await request(app)
        .post('/api/admin/auth/login')
        .send({ adminKey: P01_SESSION_KEY });
      assert.equal(goodLogin.status, 200);
      assert.equal(goodLogin.body.authenticated, true);
      assert.ok(goodLogin.body.csrfToken && goodLogin.body.csrfToken.length >= 32);

      const setCookies = goodLogin.headers['set-cookie'];
      assert.ok(Array.isArray(setCookies) && setCookies.length > 0);
      assert.match(setCookies[0], /HttpOnly/i);
      assert.match(setCookies[0], /SameSite=Strict/i);
      assert.match(setCookies[0], /Path=\/api\/admin/i);
      const cookiePair = setCookies[0].split(';')[0];
      const csrfToken = goodLogin.body.csrfToken;

      // 3. Expired token is rejected
      const expiredToken = createAdminSessionToken(P01_SESSION_KEY, -5000);
      const expiredRes = await request(app)
        .get('/api/admin/images/overview')
        .set('Cookie', `cims_admin_session=${encodeURIComponent(expiredToken)}`);
      assert.equal(expiredRes.status, 403);

      // 4. Valid cookie works on GET read & auth status restores CSRF token
      const authedOverview = await request(app)
        .get('/api/admin/images/overview')
        .set('Cookie', cookiePair);
      assert.equal(authedOverview.status, 200);
      assert.equal(authedOverview.body.success, true);

      const authedStatus = await request(app)
        .get('/api/admin/auth/status')
        .set('Cookie', cookiePair);
      assert.equal(authedStatus.status, 200);
      assert.equal(authedStatus.body.authenticated, true);
      assert.equal(authedStatus.body.csrfToken, csrfToken);

      // 5. CSRF & Origin enforcement on cookie-authenticated POST mutations
      const missingCsrfPost = await request(app)
        .post('/api/admin/images/abc/verify')
        .set('Cookie', cookiePair);
      assert.equal(missingCsrfPost.status, 403);
      assert.match(missingCsrfPost.body.message, /CSRF/i);

      const wrongCsrfPost = await request(app)
        .post('/api/admin/images/abc/verify')
        .set('Cookie', cookiePair)
        .set('x-csrf-token', 'tampered-csrf-token');
      assert.equal(wrongCsrfPost.status, 403);

      const evilOriginPost = await request(app)
        .post('/api/admin/images/abc/verify')
        .set('Cookie', cookiePair)
        .set('x-csrf-token', csrfToken)
        .set('Origin', 'https://evil-attacker.example');
      assert.equal(evilOriginPost.status, 403);
      assert.match(evilOriginPost.body.message, /cross-origin/i);

      // Valid cookie + valid CSRF passes auth & CSRF guard cleanly and hits input validation (zero DB mutation)
      const validCsrfPost = await request(app)
        .post('/api/admin/images/abc/verify')
        .set('Cookie', cookiePair)
        .set('x-csrf-token', csrfToken);
      assert.equal(validCsrfPost.status, 400);
      assert.ok(validCsrfPost.body.message.includes('Invalid image ID'));

      // 6. Server-side session revocation on logout
      const csrfBlockedLogout = await request(app)
        .post('/api/admin/auth/logout')
        .set('Cookie', cookiePair);
      assert.equal(csrfBlockedLogout.status, 403);

      const logoutRes = await request(app)
        .post('/api/admin/auth/logout')
        .set('Cookie', cookiePair)
        .set('x-csrf-token', csrfToken);
      assert.equal(logoutRes.status, 200);
      assert.equal(logoutRes.body.authenticated, false);

      // Replaying old cookie after server-side logout MUST fail with 403
      const replayedAfterLogout = await request(app)
        .get('/api/admin/images/overview')
        .set('Cookie', cookiePair);
      assert.equal(replayedAfterLogout.status, 403);
      assert.match(replayedAfterLogout.body.message, /logged out/i);

      // 7. Login brute-force rate limiter returns HTTP 429 after 5 total failed login attempts
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        const wrongAttempt = await request(app)
          .post('/api/admin/auth/login')
          .send({ adminKey: `wrong-key-${attempt}` });
        assert.equal(wrongAttempt.status, 403);
      }

      const rateLimitedRes = await request(app)
        .post('/api/admin/auth/login')
        .send({ adminKey: 'wrong-key-6' });
      assert.equal(rateLimitedRes.status, 429);
      assert.equal(rateLimitedRes.body.success, false);
    } finally {
      if (prevKey !== undefined) process.env.CIMS_ADMIN_KEY = prevKey;
      else delete process.env.CIMS_ADMIN_KEY;
      if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv;
      else delete process.env.NODE_ENV;
    }
  });
});
