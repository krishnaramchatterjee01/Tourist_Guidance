import { EventEmitter } from 'events';
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import app from '../src/app.js';
import { getPool, closePool } from '../src/config/db.js';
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
import { ImageVerifier } from '../src/services/images/imageVerifier.js';
import { ImageService } from '../src/services/images/imageService.js';
import { ImageRecoveryService } from '../src/services/images/imageRecovery.js';
import { requireAdminMutationAuth } from '../src/middleware/adminAuth.js';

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
    const res = await request(app).get('/api/admin/images/overview');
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
  });

  test('Admin filter options return all 36 States/UTs and scoped cascading Districts & Tourist Places', async () => {
    const allRes = await request(app).get('/api/admin/images/filters');
    assert.equal(allRes.status, 200);
    assert.equal(allRes.body.data.states.length, 36);

    const rajasthanRes = await request(app).get('/api/admin/images/filters?stateSlug=rajasthan');
    assert.equal(rajasthanRes.status, 200);
    assert.equal(rajasthanRes.body.data.districts.length, 41);
    assert.ok(rajasthanRes.body.data.districts.every((d) => d.stateSlug === 'rajasthan'));
  });

  test('Admin images endpoint supports nationwide filtering, server pagination, search, and zero duplicate rowKeys', async () => {
    const keralaRes = await request(app).get('/api/admin/images?stateSlug=kerala&page=1&limit=10');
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

    const searchRes = await request(app).get('/api/admin/images?search=Darjeeling&page=1&limit=5');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.body.data.some((row) => /darjeeling/i.test(`${row.entityName} ${row.title}`)));

    const brokenRes = await request(app).get('/api/admin/images?status=broken&page=1&limit=10');
    assert.equal(brokenRes.status, 200);
    assert.ok(brokenRes.body.total >= 1);
    assert.ok(brokenRes.body.data.every((row) => row.status === 'broken'));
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
      process.env.CIMS_ADMIN_KEY = 'super-secret-cims-key';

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
        { ip: '127.0.0.1', get: (h) => (h.toLowerCase() === 'x-admin-key' ? 'super-secret-cims-key' : '') },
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
      process.env.CIMS_ADMIN_KEY = 'phase01-lock-key';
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

  test('SEC-02: ImageRecoveryService ENUM values succeed under live MySQL strict mode (rolled back cleanly)', async () => {
    const pool = getPool();
    const conn = await pool.getConnection();

    try {
      await conn.beginTransaction();

      // Test state / tourist_place geographic_confidence + manual_review/pending_review ENUMs inside real MySQL
      await conn.query(
        `INSERT INTO images (
          provider_name, provider_image_id, original_url, display_url, thumbnail_url,
          country, state, district, geographic_confidence, status, review_status
        ) VALUES ('wikimedia', 'p0-test-state', 'https://upload.wikimedia.org/p0s.jpg', 'https://upload.wikimedia.org/p0s.jpg', 'https://upload.wikimedia.org/p0s.jpg',
          'India', 'Rajasthan', NULL, 'regional_landscape', 'verified', 'auto_approved')`
      );

      await conn.query(
        `INSERT INTO images (
          provider_name, provider_image_id, original_url, display_url, thumbnail_url,
          country, state, district, geographic_confidence, status, review_status
        ) VALUES ('wikimedia', 'p0-test-place', 'https://upload.wikimedia.org/p0p.jpg', 'https://upload.wikimedia.org/p0p.jpg', 'https://upload.wikimedia.org/p0p.jpg',
          'India', 'Rajasthan', 'Jaipur', 'verified_monument', 'manual_review', 'pending_review')`
      );

      // Verify ImageRecoveryService against transaction-scoped wrapper that never commits
      const txPool = {
        async getConnection() {
          return {
            beginTransaction: async () => {},
            commit: async () => {},
            rollback: async () => {},
            release: () => {},
            query: (sql, params) => conn.query(sql, params)
          };
        }
      };

      const recovery = new ImageRecoveryService();
      const [rajState] = await conn.query("SELECT id FROM states WHERE slug = 'rajasthan' LIMIT 1");
      assert.ok(rajState[0]?.id);

      const stateResult = await recovery.recoverEntityImage('state', rajState[0].id, null, 'P0 strict check', {
        pool: txPool,
        dryRun: true,
        providerManager: {
          getProvider: () => ({
            search: async () => ([{
              providerName: 'wikimedia',
              providerImageId: 'File:Rajasthan_Fort_India.jpg',
              originalUrl: 'https://upload.wikimedia.org/raj.jpg',
              displayUrl: 'https://upload.wikimedia.org/raj.jpg',
              title: 'Rajasthan India heritage fort landscape',
              photographerName: 'Photographer',
              licenseName: 'CC BY 4.0',
              width: 1200
            }]),
            verifyUrl: async () => ({ isAccessible: true, status: 200 })
          })
        }
      });
      assert.equal(stateResult.context.geographicConfidence, 'regional_landscape');

      await conn.rollback();
    } finally {
      await conn.rollback().catch(() => {});
      conn.release();
    }
  });

  test('SEC-03: Proxy headers cannot bypass unset CIMS_ADMIN_KEY, and cookie session login/logout works end-to-end', async () => {
    const prevKey = process.env.CIMS_ADMIN_KEY;

    try {
      // 1. With CIMS_ADMIN_KEY unset, proxied requests must be rejected on both read & mutation routes
      delete process.env.CIMS_ADMIN_KEY;
      const proxiedRead = await request(app)
        .get('/api/admin/images/overview')
        .set('X-Forwarded-For', '203.0.113.99');
      assert.equal(proxiedRead.status, 403);

      const proxiedMutation = await request(app)
        .post('/api/admin/images/1/verify')
        .set('Forwarded', 'for=203.0.113.99');
      assert.equal(proxiedMutation.status, 403);

      // 2. With CIMS_ADMIN_KEY configured, read & write require x-admin-key or signed session cookie
      process.env.CIMS_ADMIN_KEY = 'p0-session-secret-key';

      const unauthOverview = await request(app).get('/api/admin/images/overview');
      assert.equal(unauthOverview.status, 403);

      const unauthFilters = await request(app).get('/api/admin/images/filters');
      assert.equal(unauthFilters.status, 403);

      const badLogin = await request(app)
        .post('/api/admin/auth/login')
        .send({ adminKey: 'wrong-key' });
      assert.equal(badLogin.status, 403);

      const goodLogin = await request(app)
        .post('/api/admin/auth/login')
        .send({ adminKey: 'p0-session-secret-key' });
      assert.equal(goodLogin.status, 200);
      assert.equal(goodLogin.body.authenticated, true);

      const setCookies = goodLogin.headers['set-cookie'];
      assert.ok(Array.isArray(setCookies) && setCookies.length > 0);
      assert.match(setCookies[0], /HttpOnly/i);
      assert.match(setCookies[0], /SameSite=Strict/i);
      const cookiePair = setCookies[0].split(';')[0];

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

      const logoutRes = await request(app)
        .post('/api/admin/auth/logout')
        .set('Cookie', cookiePair);
      assert.equal(logoutRes.status, 200);
      assert.equal(logoutRes.body.authenticated, false);
    } finally {
      if (prevKey !== undefined) process.env.CIMS_ADMIN_KEY = prevKey;
      else delete process.env.CIMS_ADMIN_KEY;
    }
  });
});
