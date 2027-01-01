import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import app from '../src/app.js';
import PlaceModel from '../src/models/Place.js';
import readCache, { CACHE_KEYS } from '../src/cache/readCache.js';
import {
  PASSPORT_DESTINATIONS_MAX_LIMIT,
  PASSPORT_DESTINATIONS_CACHE_TAGS,
  escapeSqlLikePattern,
  parsePassportPickerQuery,
  serializePassportDestination
} from '../src/controllers/passportController.js';

const MOCK_ROWS = [
  {
    id: 1,
    name: 'Ahaldara Viewpoint',
    slug: 'ahaldara-viewpoint',
    category: 'Mountain Viewpoint',
    state_id: 28,
    state_name: 'West Bengal',
    state_slug: 'west-bengal',
    district_id: 20,
    district_name: 'Darjeeling',
    district_slug: 'darjeeling',
    display_order: 1,
    publication_status: 'publishable_with_advisory',
    is_offbeat: 1,
    decision_reason: 'INTERNAL_SECRET',
    source_id: 'src-secret-1',
    verification_metadata_json: '{"internal":true}'
  },
  {
    id: 2,
    name: 'Victoria Memorial',
    slug: 'victoria-memorial',
    category: 'Heritage Monument',
    state_id: 28,
    state_name: 'West Bengal',
    state_slug: 'west-bengal',
    district_id: 1,
    district_name: 'Kolkata',
    district_slug: 'kolkata',
    display_order: 1,
    publication_status: 'publishable',
    is_offbeat: 0,
    decision_reason: 'INTERNAL_SECRET'
  },
  {
    id: 3,
    name: 'Victoria Memorial',
    slug: 'victoria-memorial-dup-name',
    category: 'Heritage',
    state_id: 28,
    state_name: 'West Bengal',
    state_slug: 'west-bengal',
    district_id: 21,
    district_name: 'Purulia',
    district_slug: 'purulia',
    display_order: 1,
    publication_status: 'publishable',
    is_offbeat: 0
  },
  {
    id: 4,
    name: 'RK Beach',
    slug: 'rk-beach',
    category: 'Beach',
    state_id: 2,
    state_name: 'Andhra Pradesh',
    state_slug: 'andhra-pradesh',
    district_id: 50,
    district_name: 'Visakhapatnam',
    district_slug: 'visakhapatnam',
    display_order: 2,
    publication_status: 'publishable',
    is_offbeat: 0
  },
  {
    id: 206,
    name: 'Telkupi Submerged Temple',
    slug: 'telkupi',
    category: 'Heritage',
    state_id: 28,
    state_name: 'West Bengal',
    state_slug: 'west-bengal',
    district_id: 21,
    district_name: 'Purulia',
    district_slug: 'purulia',
    display_order: 3,
    publication_status: 'informational_only',
    is_offbeat: 1
  }
];

function eligibleMatches(q) {
  const pub = MOCK_ROWS.filter((r) =>
    ['publishable', 'publishable_with_advisory'].includes(r.publication_status)
  );
  const filtered = q
    ? pub.filter((r) => {
        const needle = q.toLowerCase();
        return [r.name, r.slug, r.district_name, r.district_slug, r.state_name, r.state_slug]
          .some((f) => String(f || '').toLowerCase().includes(needle));
      })
    : pub;
  // Deterministic ordering: display_order ASC, name ASC, id ASC
  return filtered.sort((a, b) => {
    if (a.display_order !== b.display_order) return a.display_order - b.display_order;
    const nc = a.name.localeCompare(b.name, 'en');
    if (nc !== 0) return nc;
    return a.id - b.id;
  });
}

describe('Travel Passport — GET /api/passport/destinations Picker API', () => {
  const origGet = PlaceModel.getPassportDestinations;
  const origCount = PlaceModel.countPassportDestinations;
  let lastGetArgs = null;

  beforeEach(() => {
    readCache.setEnabled(true);
    readCache.clear();
    lastGetArgs = null;
    PlaceModel.getPassportDestinations = async (args) => {
      lastGetArgs = args;
      const all = eligibleMatches(args.q);
      return all.slice(args.offset, args.offset + args.limit);
    };
    PlaceModel.countPassportDestinations = async (args) => eligibleMatches(args.q).length;
  });

  afterEach(() => {
    PlaceModel.getPassportDestinations = origGet;
    PlaceModel.countPassportDestinations = origCount;
    readCache.setEnabled(null);
    readCache.clear();
  });

  test('Validates query params strictly, enforces max limit 50, and escapes SQL LIKE wildcards', () => {
    assert.equal(escapeSqlLikePattern('100%_test\\x'), '100\\%\\_test\\\\x');
    assert.equal(parsePassportPickerQuery({}).valid, true);
    assert.deepEqual(parsePassportPickerQuery({}).params, { q: '', page: 1, limit: 20 });
    assert.equal(parsePassportPickerQuery({ limit: String(PASSPORT_DESTINATIONS_MAX_LIMIT + 1) }).valid, false);
    assert.equal(parsePassportPickerQuery({ limit: 'all' }).valid, false);
    assert.equal(parsePassportPickerQuery({ page: '0' }).valid, false);
    assert.equal(parsePassportPickerQuery({ sort: 'name' }).valid, false);
    assert.equal(parsePassportPickerQuery({ q: 'a'.repeat(101) }).valid, false);
    assert.equal(parsePassportPickerQuery({ q: ['a', 'b'] }).valid, false);
  });

  test('Allows browsing empty q, includes non-offbeat public rows, excludes informational_only, and preserves deterministic id tie-break', async () => {
    const res = await request(app).get('/api/passport/destinations?page=1&limit=20');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.pagination, { page: 1, limit: 20, total: 4, totalPages: 1 });
    assert.deepEqual(res.body.data.map((d) => d.id), [1, 2, 3, 4]);
    assert.equal(res.body.data.some((d) => d.id === 206), false);

    // Exact 10-field allow-list — zero internal keys leaked
    const expectedKeys = [
      'category', 'districtId', 'districtName', 'districtSlug',
      'id', 'name', 'slug', 'stateId', 'stateName', 'stateSlug'
    ];
    for (const item of res.body.data) {
      assert.deepEqual(Object.keys(item).sort(), expectedKeys);
    }
    assert.equal('decisionReason' in serializePassportDestination(MOCK_ROWS[0]), false);
    assert.equal('sourceId' in serializePassportDestination(MOCK_ROWS[0]), false);
  });

  test('Supports search by name, slug, district, and state, plus pagination and empty results', async () => {
    const byName = await request(app).get('/api/passport/destinations?q=Ahaldara');
    assert.equal(byName.status, 200);
    assert.deepEqual(byName.body.data.map((d) => d.id), [1]);

    const bySlug = await request(app).get('/api/passport/destinations?q=rk-beach');
    assert.equal(bySlug.status, 200);
    assert.deepEqual(bySlug.body.data.map((d) => d.id), [4]);

    const byDist = await request(app).get('/api/passport/destinations?q=Kolkata');
    assert.equal(byDist.status, 200);
    assert.deepEqual(byDist.body.data.map((d) => d.id), [2]);

    const byState = await request(app).get('/api/passport/destinations?q=Andhra');
    assert.equal(byState.status, 200);
    assert.deepEqual(byState.body.data.map((d) => d.id), [4]);

    const empty = await request(app).get('/api/passport/destinations?q=no-such-place');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.data, []);
    assert.deepEqual(empty.body.pagination, { page: 1, limit: 20, total: 0, totalPages: 0 });

    // Pagination page 2
    const p1 = await request(app).get('/api/passport/destinations?page=1&limit=2');
    const p2 = await request(app).get('/api/passport/destinations?page=2&limit=2');
    assert.deepEqual(p1.body.data.map((d) => d.id), [1, 2]);
    assert.deepEqual(p2.body.data.map((d) => d.id), [3, 4]);
    assert.deepEqual(p2.body.pagination, { page: 2, limit: 2, total: 4, totalPages: 2 });
  });

  test('Rejects invalid parameters with 400 and isolates cache keys by query/page/limit', async () => {
    const badLimit = await request(app).get('/api/passport/destinations?limit=51');
    assert.equal(badLimit.status, 400);
    assert.equal(badLimit.body.success, false);

    const k1 = CACHE_KEYS.passportDestinations({ q: 'darjeeling', page: 1, limit: 20 });
    const k2 = CACHE_KEYS.passportDestinations({ q: 'purulia', page: 1, limit: 20 });
    const k3 = CACHE_KEYS.passportDestinations({ q: 'darjeeling', page: 2, limit: 20 });
    assert.notEqual(k1, k2);
    assert.notEqual(k1, k3);

    const miss = await request(app).get('/api/passport/destinations?q=Victoria&page=1&limit=10');
    assert.equal(miss.headers['x-cache'], 'MISS');
    const hit = await request(app).get('/api/passport/destinations?q=Victoria&page=1&limit=10');
    assert.equal(hit.headers['x-cache'], 'HIT');
    const other = await request(app).get('/api/passport/destinations?q=RK&page=1&limit=10');
    assert.equal(other.headers['x-cache'], 'MISS');
    assert.equal(PASSPORT_DESTINATIONS_CACHE_TAGS.includes('passport_destinations'), true);
    assert.ok(lastGetArgs !== null);
  });
});
