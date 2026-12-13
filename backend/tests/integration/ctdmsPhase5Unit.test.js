import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  PLACE_DETAIL_ONLY_FIELDS,
  serializePlaceSummary,
  serializePlace
} from '../../src/utils/serializer.js';
import {
  parseFieldsMode,
  parsePaginationParams,
  applyPagination
} from '../../src/utils/pagination.js';
import {
  getSchemaCapabilities,
  resetSchemaCapabilityCache,
  isSchemaMismatchError,
  withSchemaRetry
} from '../../src/config/schemaCapabilities.js';
import { BoundedReadCache, CACHE_KEYS } from '../../src/cache/readCache.js';
import { matchesIfNoneMatch } from '../../src/middleware/cacheHeaders.js';
import {
  CtdmsInvalidationConsumer,
  verifyHandoffEventIntegrity
} from '../../src/cache/invalidationConsumer.js';
import { buildInvalidationHandoffEvent, emitInvalidationHandoff } from '../../src/ctdms/cacheInvalidationHandoff.js';
import {
  getPoolConfig,
  applyMaxExecutionTimeHint
} from '../../src/config/db.js';
import {
  isOverloadOrDbUnavailableError,
  errorHandler
} from '../../src/middleware/errorHandler.js';
import {
  buildCspDirectives,
  createSecurityHeadersMiddleware,
  resolveCspMode
} from '../../src/middleware/securityHeaders.js';

const TMP_DIRS = [];
function makeTmpDir(prefix = 'phase5-unit-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TMP_DIRS.push(dir);
  return dir;
}

describe('CTDMS Phase 5 — Unit, Contract, Cache, Pool & Security Tests', () => {
  afterEach(() => {
    resetSchemaCapabilityCache();
    delete process.env.CSP_MODE;
    delete process.env.CSP_UPGRADE_INSECURE_REQUESTS;
    delete process.env.DB_POOL_LIMIT;
    delete process.env.DB_QUEUE_LIMIT;
    delete process.env.DB_CONNECT_TIMEOUT_MS;
    delete process.env.DB_QUERY_TIMEOUT_MS;
    delete process.env.ENABLE_READ_CACHE;
    while (TMP_DIRS.length > 0) {
      fs.rmSync(TMP_DIRS.pop(), { recursive: true, force: true });
    }
  });

  const samplePlaceRow = {
    id: 101,
    source_id: 'purulia-bamni',
    name: 'Bamni Falls',
    bengali_name: 'বামনি জলপ্রপাত',
    alternative_names: JSON.stringify(['Bamni Waterfall']),
    slug: 'bamni-falls',
    administrative_block: 'Baghmundi',
    nearest_town_village: 'Baghmundi',
    parent_place_slug: 'ayodhya-hills',
    category: 'Waterfall',
    secondary_categories: JSON.stringify(['Nature']),
    location: 'Baghmundi, Purulia',
    description: 'Tiered cascade inside Ayodhya Hills.',
    about_text: 'Detailed narrative about Bamni Falls.',
    history_text: 'Long geological history.',
    cultural_natural_significance: 'Significant ecotourism cascade.',
    local_legends: 'Local folklore text.',
    highlights: 'Cascading tiers, Forest steps',
    things_to_do: JSON.stringify(['Photography', 'Trekking']),
    local_food_culture: 'Village tea stalls.',
    nearby_attractions_json: JSON.stringify(['turga-falls', 'marble-lake']),
    best_time_to_visit: 'October to March',
    visitor_info_json: JSON.stringify({ entryFeeStatus: 'confirmed_free', openingHours: 'Daylight' }),
    transport_info_json: JSON.stringify({ nearestRailwayStation: 'Barabhum' }),
    accessibility_details_json: JSON.stringify({ familySuitability: 'caution' }),
    safety_notes: 'Slippery boulders; 400 steps.',
    budget_info_json: JSON.stringify({ parkingFee: 'INR 30' }),
    verification_metadata_json: JSON.stringify({ confidence: 'high' }),
    latitude: 23.1972,
    longitude: 86.1325,
    map_query: 'Bamni Falls, Purulia',
    map_url: 'https://www.google.com/maps/search/?api=1&query=23.1972,86.1325',
    map_verification_status: 'verified_pin',
    google_place_id: 'ChIJ_sample',
    directions_enabled: 1,
    physical_accessibility: 'difficult_steps',
    public_access_status: 'open_with_precautions',
    travel_advisory_status: 'significant_hazards',
    publication_status: 'publishable_with_advisory',
    decision_reason: 'Verified falls with terrain caution',
    badge: 'Top Rated',
    is_popular: 1,
    is_offbeat: 0,
    is_top_rated: 1,
    rating_value: 4.5,
    rating_scale: 5,
    rating_source: 'google_editorial_ref',
    rating_review_count: 1200,
    rating_last_checked: '2026-12-01',
    state_id: 28,
    district_id: 21,
    state_slug: 'west-bengal',
    state_name: 'West Bengal',
    district_slug: 'purulia',
    district_name: 'Purulia',
    online_image_id: 2500,
    online_image_url: 'https://upload.wikimedia.org/sample/bamni.jpg',
    online_thumbnail_url: 'https://upload.wikimedia.org/sample/bamni_thumb.jpg',
    image_provider: 'wikimedia',
    image_photographer: 'Photog A',
    image_license: 'CC BY-SA 4.0'
  };

  test('1. PlaceSummaryDTO preserves card/map fields and omits all PlaceDetailDTO heavy fields', () => {
    const summary = serializePlaceSummary(samplePlaceRow);
    assert.equal(summary.id, 101);
    assert.equal(summary.name, 'Bamni Falls');
    assert.equal(summary.slug, 'bamni-falls');
    assert.equal(summary.highlights, 'Cascading tiers, Forest steps');
    assert.equal(summary.isTopRated, true);
    assert.equal(summary.directionsEnabled, true);
    assert.equal(summary.image, 'https://upload.wikimedia.org/sample/bamni.jpg');

    for (const detailKey of PLACE_DETAIL_ONLY_FIELDS) {
      assert.equal(Object.prototype.hasOwnProperty.call(summary, detailKey), false, `Summary must omit ${detailKey}`);
    }
  });

  test('2. PlaceDetailDTO preserves complete narrative, visitor, transport, safety & CIMS metadata', () => {
    const detail = serializePlace(samplePlaceRow);
    assert.equal(detail.aboutText, 'Detailed narrative about Bamni Falls.');
    assert.equal(detail.historyText, 'Long geological history.');
    assert.equal(detail.visitorInfo.entryFeeStatus, 'confirmed_free');
    assert.equal(detail.transportInfo.nearestRailwayStation, 'Barabhum');
    assert.equal(detail.safetyNotes, 'Slippery boulders; 400 steps.');
    assert.equal(detail.verificationMetadata.confidence, 'high');
    assert.ok(detail.imageMeta);
  });

  test('3. Directions safety guard forces directionsEnabled=false on map_search_only even if DB flag=1', () => {
    const legacyRow = {
      ...samplePlaceRow,
      map_verification_status: 'map_search_only',
      directions_enabled: 1,
      latitude: null,
      longitude: null
    };
    assert.equal(serializePlaceSummary(legacyRow).directionsEnabled, false);
    assert.equal(serializePlace(legacyRow).directionsEnabled, false);

    // Even if map_search_only somehow had coordinates, directions remain blocked until pin verified
    const unverifiedCoords = { ...samplePlaceRow, map_verification_status: 'map_search_only', directions_enabled: 1 };
    assert.equal(serializePlaceSummary(unverifiedCoords).directionsEnabled, false);
  });

  test('4. Directions guard enables directions only for verified_pin/verified_entrance with valid coords, plus pre-005 compat', () => {
    assert.equal(serializePlaceSummary({ ...samplePlaceRow, map_verification_status: 'verified_entrance', directions_enabled: 1 }).directionsEnabled, true);
    assert.equal(serializePlaceSummary({ ...samplePlaceRow, map_verification_status: 'verified_pin', latitude: null, directions_enabled: 1 }).directionsEnabled, false);
    const pre005Row = { id: 1, name: 'Legacy Spot', slug: 'legacy', directions_enabled: undefined };
    assert.equal(serializePlaceSummary(pre005Row).directionsEnabled, true);
  });

  test('5. parsePaginationParams defaults to unbounded when page and limit are omitted', () => {
    const parsed = parsePaginationParams({});
    assert.equal(parsed.valid, true);
    assert.equal(parsed.enabled, false);
    assert.equal(parsed.mode, 'unbounded');
    assert.equal(parsed.limitAll, true);
  });

  test('6. parsePaginationParams parses valid page, limit, and limit=all accurately', () => {
    const p1 = parsePaginationParams({ page: '2', limit: '25' });
    assert.equal(p1.valid, true);
    assert.equal(p1.enabled, true);
    assert.equal(p1.page, 2);
    assert.equal(p1.limit, 25);

    const pAll = parsePaginationParams({ limit: 'ALL' });
    assert.equal(pAll.valid, true);
    assert.equal(pAll.limitAll, true);

    const pDefaultLimit = parsePaginationParams({ page: '3' }, { defaultLimit: 50 });
    assert.equal(pDefaultLimit.valid, true);
    assert.equal(pDefaultLimit.limit, 50);
  });

  test('7. parsePaginationParams and parseFieldsMode reject malformed inputs cleanly', () => {
    for (const badQuery of [
      { page: '0' },
      { page: '-3' },
      { page: 'abc' },
      { page: '1.5' },
      { limit: '0' },
      { limit: '201' },
      { limit: '-1' },
      { limit: 'many' }
    ]) {
      const res = parsePaginationParams(badQuery);
      assert.equal(res.valid, false);
      assert.equal(res.status, 400);
    }

    const badFields = parseFieldsMode({ fields: 'raw-sql' });
    assert.equal(badFields.valid, false);
    assert.equal(badFields.status, 400);
  });

  test('8. applyPagination slices windows accurately with deterministic metadata', () => {
    const list = Array.from({ length: 55 }, (_, i) => i + 1);
    const page2 = applyPagination(list, { enabled: true, page: 2, limit: 20, limitAll: false });
    assert.equal(page2.items.length, 20);
    assert.equal(page2.items[0], 21);
    assert.equal(page2.pagination.totalCount, 55);
    assert.equal(page2.pagination.totalPages, 3);
    assert.equal(page2.pagination.hasMore, true);
    assert.equal(page2.pagination.hasPrevious, true);

    const page4 = applyPagination(list, { enabled: true, page: 4, limit: 20, limitAll: false });
    assert.equal(page4.items.length, 0);
    assert.equal(page4.pagination.hasMore, false);
  });

  test('9. schemaCapabilities coalesces concurrent checks and caches process result', async () => {
    let queryCalls = 0;
    const fakePool = {
      pool: { config: { connectionConfig: { host: '127.0.0.1', port: 3306, database: 'cap_test' } } },
      query: async () => {
        queryCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return [[
          { cap_key: 'col_publication_status', present: 1 },
          { cap_key: 'tbl_accommodations', present: 1 },
          { cap_key: 'tbl_sources', present: 1 }
        ]];
      }
    };

    const [a, b, c] = await Promise.all([
      getSchemaCapabilities(fakePool),
      getSchemaCapabilities(fakePool),
      getSchemaCapabilities(fakePool)
    ]);
    assert.equal(queryCalls, 1);
    assert.deepEqual(a, b);
    assert.deepEqual(b, c);
    const cachedHit = await getSchemaCapabilities(fakePool);
    assert.equal(queryCalls, 1);
    assert.equal(cachedHit.enrichedColumns, true);
  });

  test('10. schemaCapabilities never caches transient errors', async () => {
    let attempt = 0;
    const fakePool = {
      pool: { config: { connectionConfig: { host: '127.0.0.1', port: 3306, database: 'err_test' } } },
      query: async () => {
        attempt += 1;
        if (attempt === 1) throw new Error('Simulated startup DB error');
        return [[{ cap_key: 'col_publication_status', present: 1 }]];
      }
    };

    await assert.rejects(() => getSchemaCapabilities(fakePool), /Simulated startup/);
    const recovered = await getSchemaCapabilities(fakePool);
    assert.equal(attempt, 2);
    assert.equal(recovered.enrichedColumns, true);
  });

  test('11. withSchemaRetry detects ER_BAD_FIELD_ERROR / ER_NO_SUCH_TABLE and retries once after cache reset', async () => {
    assert.equal(isSchemaMismatchError({ code: 'ER_BAD_FIELD_ERROR' }), true);
    assert.equal(isSchemaMismatchError({ code: 'ER_NO_SUCH_TABLE' }), true);
    assert.equal(isSchemaMismatchError({ code: 'ER_DUP_ENTRY' }), false);

    let runs = 0;
    const out = await withSchemaRetry(async () => {
      runs += 1;
      if (runs === 1) {
        const err = new Error('Unknown column publication_status');
        err.code = 'ER_BAD_FIELD_ERROR';
        throw err;
      }
      return 'ok-after-reset';
    });
    assert.equal(out, 'ok-after-reset');
    assert.equal(runs, 2);
  });

  test('12. BoundedReadCache enforces maxEntries with true LRU eviction order', () => {
    const cache = new BoundedReadCache({ maxEntries: 3, enabled: true });
    cache.set('k1', { v: 1 }, { ttlMs: 10000 });
    cache.set('k2', { v: 2 }, { ttlMs: 10000 });
    cache.set('k3', { v: 3 }, { ttlMs: 10000 });

    // Touch k1 so k2 becomes least-recently used
    assert.equal(cache.get('k1').value.v, 1);
    cache.set('k4', { v: 4 }, { ttlMs: 10000 });

    assert.ok(cache.get('k1'));
    assert.equal(cache.get('k2'), null);
    assert.ok(cache.get('k3'));
    assert.ok(cache.get('k4'));
    assert.equal(cache.getStats().evictions, 1);
  });

  test('13. BoundedReadCache enforces maxBytes budget and skips oversized entries', () => {
    const cache = new BoundedReadCache({ maxEntries: 50, maxBytes: 2500, maxEntryBytes: 1200, enabled: true });
    assert.equal(cache.set('too-big', { text: 'x'.repeat(1500) }), null);
    assert.equal(cache.getStats().oversizedSkips, 1);

    cache.set('a', { text: 'a'.repeat(900) });
    cache.set('b', { text: 'b'.repeat(900) });
    cache.set('c', { text: 'c'.repeat(900) });
    assert.ok(cache.getStats().totalBytes <= 2500);
    assert.ok(cache.getStats().evictions >= 1);
  });

  test('14. BoundedReadCache expires entries strictly at TTL boundary', async () => {
    const cache = new BoundedReadCache({ maxEntries: 10, enabled: true });
    cache.set('short', { ok: true }, { ttlMs: 35 });
    assert.ok(cache.get('short'));
    await new Promise((r) => setTimeout(r, 55));
    assert.equal(cache.get('short'), null);
    assert.equal(cache.getStats().expirations, 1);
  });

  test('15. ENABLE_READ_CACHE kill switch disables read caching and clears state', () => {
    process.env.ENABLE_READ_CACHE = 'false';
    const cache = new BoundedReadCache({ maxEntries: 10 });
    assert.equal(cache.isEnabled(), false);
    assert.equal(cache.set('x', { ok: 1 }), null);
    assert.equal(cache.get('x'), null);

    cache.setEnabled(true);
    cache.set('x', { ok: 1 });
    assert.ok(cache.get('x'));
    cache.setEnabled(false);
    assert.equal(cache.getStats().size, 0);
  });

  test('16. BoundedReadCache coalesces concurrent cold callers into 1 loader invocation', async () => {
    const cache = new BoundedReadCache({ enabled: true });
    let loads = 0;
    const loader = async () => {
      loads += 1;
      await new Promise((r) => setTimeout(r, 25));
      return { data: 'shared' };
    };

    const res = await Promise.all(
      Array.from({ length: 12 }, () => cache.getOrLoad('key:herd', loader, { tags: ['district:wb:purulia'] }))
    );
    assert.equal(loads, 1);
    assert.equal(cache.getStats().coalesced, 11);
    for (const r of res) assert.equal(r.entry.value.data, 'shared');
  });

  test('17. BoundedReadCache stale-flight epoch guard prevents writing pre-invalidation snapshot into cache', async () => {
    const cache = new BoundedReadCache({ enabled: true });
    let version = 1;
    let resolveStep1;
    const gate = new Promise((r) => { resolveStep1 = r; });

    const pendingRead = cache.getOrLoad(
      'key:race',
      async () => {
        await gate;
        return { version: 1 };
      },
      { tags: ['district:west-bengal:purulia'] }
    );

    // Wait tick so in-flight is active, then invalidate mid-flight!
    await new Promise((r) => setTimeout(r, 10));
    version = 2;
    cache.invalidateTags(['district:west-bengal:purulia']);

    resolveStep1();
    const res1 = await pendingRead;
    assert.equal(res1.entry.value.version, 1);
    assert.equal(cache.getStats().staleFlightPrevented, 1);
    assert.equal(cache.get('key:race'), null);

    const res2 = await cache.getOrLoad('key:race', async () => ({ version }), { tags: ['district:west-bengal:purulia'] });
    assert.equal(res2.entry.value.version, 2);
  });

  test('18. matchesIfNoneMatch parses weak ETags, quoted lists, and wildcards accurately', () => {
    const etag = 'W/"abcdef123456"';
    assert.equal(matchesIfNoneMatch(etag, etag), true);
    assert.equal(matchesIfNoneMatch('"abcdef123456"', etag), true);
    assert.equal(matchesIfNoneMatch('W/"other", W/"abcdef123456"', etag), true);
    assert.equal(matchesIfNoneMatch('*', etag), true);
    assert.equal(matchesIfNoneMatch('W/"wrong"', etag), false);
    assert.equal(matchesIfNoneMatch('', etag), false);
  });

  test('19. CtdmsInvalidationConsumer consumes verified Phase 4 handoff event and invalidates cache tags', async () => {
    const tmpDir = makeTmpDir('handoff-ok-');
    const cache = new BoundedReadCache({ enabled: true });
    cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { ok: 1 }, {
      tags: ['district_places:west-bengal:purulia', 'district:west-bengal:purulia']
    });
    cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling'), { ok: 2 }, {
      tags: ['district_places:west-bengal:darjeeling', 'district:west-bengal:darjeeling']
    });

    await emitInvalidationHandoff({
      targetDatabase: 'explore_india_phase5_test',
      planHash: 'abc123',
      stateId: 28,
      stateSlug: 'west-bengal',
      districtId: 21,
      districtSlug: 'purulia',
      affectedPlaceIds: [78],
      affectedPlaceSlugs: ['ayodhya-hills-ajodhya-hills']
    }, { handoffDir: tmpDir });

    const consumer = new CtdmsInvalidationConsumer({
      handoffDir: tmpDir,
      cache,
      targetDatabase: 'explore_india_phase5_test'
    });
    const out = consumer.consumePending();
    assert.equal(out.processedCount, 1);
    assert.equal(out.rejectedCount, 0);
    assert.equal(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null);
    assert.ok(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling')));
  });

  test('20. CtdmsInvalidationConsumer isolates events across targetDatabase boundaries', async () => {
    const tmpDir = makeTmpDir('handoff-db-iso-');
    const cache = new BoundedReadCache({ enabled: true });
    cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { ok: 1 }, {
      tags: ['district_places:west-bengal:purulia']
    });

    await emitInvalidationHandoff({
      targetDatabase: 'explore_india_phase4_test',
      planHash: 'hash4',
      stateId: 28,
      stateSlug: 'west-bengal',
      districtId: 21,
      districtSlug: 'purulia',
      affectedPlaceIds: [78],
      affectedPlaceSlugs: ['ayodhya-hills-ajodhya-hills']
    }, { handoffDir: tmpDir });

    const consumer = new CtdmsInvalidationConsumer({
      handoffDir: tmpDir,
      cache,
      targetDatabase: 'explore_india_phase5_test'
    });
    const out = consumer.consumePending();
    assert.equal(out.processedCount, 0);
    assert.equal(out.foreignDbSkippedCount, 1);
    assert.ok(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')));
  });

  test('21. CtdmsInvalidationConsumer deduplicates replays, orders out-of-order files, and rejects corrupt events', async () => {
    const tmpDir = makeTmpDir('handoff-resilience-');
    const cache = new BoundedReadCache({ enabled: true });
    const ev1 = buildInvalidationHandoffEvent({
      targetDatabase: 'explore_india_phase5_test',
      planHash: 'p1',
      stateId: 28,
      stateSlug: 'west-bengal',
      districtId: 21,
      districtSlug: 'purulia'
    });
    ev1.emittedAt = '2026-12-13T10:00:00.000Z';

    const tampered = { ...ev1, eventDigest: '0'.repeat(64) };
    assert.equal(verifyHandoffEventIntegrity(tampered).valid, false);

    // Out-of-order filename order vs timestamps
    fs.writeFileSync(path.join(tmpDir, 'ctdms-inv-zzzz.json'), JSON.stringify(ev1));
    fs.writeFileSync(path.join(tmpDir, 'ctdms-inv-corrupt.json'), '{bad json');
    fs.writeFileSync(path.join(tmpDir, 'ctdms-inv-tampered.json'), JSON.stringify(tampered));

    const consumer = new CtdmsInvalidationConsumer({
      handoffDir: tmpDir,
      cache,
      targetDatabase: 'explore_india_phase5_test'
    });

    const first = consumer.consumePending();
    assert.equal(first.processedCount, 1);
    assert.equal(first.rejectedCount, 2);

    const replay = consumer.consumePending();
    assert.equal(replay.processedCount, 0);
    assert.equal(replay.duplicateSkippedCount, 1);
  });

  test('22. CtdmsInvalidationConsumer bounds checkpoint history size safely', () => {
    const tmpDir = makeTmpDir('handoff-prune-');
    const consumer = new CtdmsInvalidationConsumer({
      handoffDir: tmpDir,
      maxProcessedHistory: 10
    });
    const bigHistory = {};
    for (let i = 0; i < 25; i++) {
      bigHistory[`ctdms-inv-${String(i).padStart(4, '0')}`] = `2026-12-13T10:${String(i).padStart(2, '0')}:00.000Z`;
    }
    const saved = consumer.saveCheckpoint({
      lastProcessedAt: '2026-12-13T10:25:00.000Z',
      processedEvents: bigHistory,
      ignoredForeignDbEvents: {},
      rejectedFiles: {}
    });
    assert.equal(Object.keys(saved.processedEvents).length, 10);
    assert.equal(Object.prototype.hasOwnProperty.call(saved.processedEvents, 'ctdms-inv-0024'), true);
    assert.equal(Object.prototype.hasOwnProperty.call(saved.processedEvents, 'ctdms-inv-0000'), false);
  });

  test('23. DB Pool defaults & MAX_EXECUTION_TIME optimizer hint behave safely', () => {
    const cfg = getPoolConfig();
    assert.equal(cfg.connectionLimit, 20);
    assert.equal(cfg.queueLimit, 100);
    assert.equal(cfg.connectTimeout, 5000);
    assert.equal(cfg.queryTimeoutMs, 8000);

    const hinted = applyMaxExecutionTimeHint('SELECT * FROM states', 4500);
    assert.match(hinted, /^SELECT \/\*\+ MAX_EXECUTION_TIME\(4500\) \*\/ \* FROM states/);
    // DML statements must remain untouched
    assert.equal(applyMaxExecutionTimeHint('UPDATE images SET status = ?', 4500), 'UPDATE images SET status = ?');
  });

  test('24. Error handler maps pool saturation/timeout/DB-down to HTTP 503 with Retry-After and hides stacks in prod', () => {
    for (const errObj of [
      { code: 'PROTOCOL_SEQUENCE_TIMEOUT', message: 'Query timeout' },
      { code: 'POOL_ENQUEUELIMIT', message: 'Queue limit reached' },
      { message: 'Queue limit reached.' },
      { errno: 3024, message: 'Query execution was interrupted, maximum statement execution time exceeded' },
      { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' },
      { errno: 1040, message: 'Too many connections' }
    ]) {
      assert.equal(isOverloadOrDbUnavailableError(errObj), true);
      const headers = {};
      let statusCode = 200;
      let jsonBody = null;
      const res = {
        setHeader(k, v) { headers[k.toLowerCase()] = v; },
        status(code) { statusCode = code; return this; },
        json(body) { jsonBody = body; return this; }
      };
      errorHandler(errObj, {}, res, () => {});
      assert.equal(statusCode, 503);
      assert.equal(headers['retry-after'], '5');
      assert.equal(headers['cache-control'], 'no-store');
      assert.equal(jsonBody.code, 'SERVICE_UNAVAILABLE');
      assert.equal(jsonBody.stack, undefined);
    }
  });

  test('25. Security headers module builds strict CSP and toggles off / report-only / enforce cleanly', () => {
    const dirs = buildCspDirectives();
    assert.deepEqual(dirs.scriptSrc, ["'self'"]);
    assert.equal(dirs.imgSrc.includes('https://upload.wikimedia.org'), true);
    assert.equal(dirs.imgSrc.includes('*'), false);
    assert.equal(dirs.upgradeInsecureRequests, null);

    process.env.CSP_MODE = 'report-only';
    assert.equal(resolveCspMode(), 'report-only');
    let capturedHeaders = {};
    const mwReport = createSecurityHeadersMiddleware();
    mwReport({ headers: {} }, {
      setHeader(k, v) { capturedHeaders[k.toLowerCase()] = v; },
      removeHeader() {}
    }, () => {});
    assert.ok(capturedHeaders['content-security-policy-report-only']);
    assert.equal(capturedHeaders['content-security-policy'], undefined);

    process.env.CSP_MODE = 'enforce';
    capturedHeaders = {};
    const mwEnforce = createSecurityHeadersMiddleware();
    mwEnforce({ headers: {} }, {
      setHeader(k, v) { capturedHeaders[k.toLowerCase()] = v; },
      removeHeader() {}
    }, () => {});
    assert.ok(capturedHeaders['content-security-policy']);
    assert.equal(capturedHeaders['content-security-policy'].includes("'unsafe-eval'"), false);
  });
});
