import { test, describe, beforeEach, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import app from '../src/app.js';
import PlaceModel from '../src/models/Place.js';
import { getPlaces } from '../src/controllers/placeController.js';
import { parseFieldsMode, parsePaginationParams } from '../src/utils/pagination.js';
import { serializePlaceGeo, serializePlaceSummary } from '../src/utils/serializer.js';
import readCache, { CACHE_KEYS } from '../src/cache/readCache.js';
import { closePool } from '../src/config/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Backend Places Geo Projection Suite (Phase 10B)', () => {
  const origGetAll = PlaceModel.getAll;
  const origCountAll = PlaceModel.countAll;
  const origHasSchema = PlaceModel.hasEnrichmentSchema;
  let origCacheEnabled;

  beforeEach(() => {
    origCacheEnabled = readCache.enabled;
    readCache.clear();
  });

  afterEach(() => {
    PlaceModel.getAll = origGetAll;
    PlaceModel.countAll = origCountAll;
    PlaceModel.hasEnrichmentSchema = origHasSchema;
    readCache.setEnabled(origCacheEnabled);
    readCache.clear();
  });

  after(async () => {
    await closePool();
  });

  test('1. parseFieldsMode accepts summary, full, and geo when configured and rejects invalid modes', () => {
    assert.deepEqual(parseFieldsMode({}), { valid: true, fields: 'summary' });
    assert.deepEqual(parseFieldsMode({ fields: 'summary' }), { valid: true, fields: 'summary' });
    assert.deepEqual(parseFieldsMode({ fields: 'full' }), { valid: true, fields: 'full' });
    assert.deepEqual(
      parseFieldsMode({ fields: 'GEO' }, { allowedModes: ['summary', 'full', 'geo'] }),
      { valid: true, fields: 'geo' }
    );
    const badDefault = parseFieldsMode({ fields: 'geo' });
    assert.equal(badDefault.valid, false);
    assert.equal(badDefault.status, 400);
    const badCustom = parseFieldsMode({ fields: 'geojson' }, { allowedModes: ['summary', 'full', 'geo'] });
    assert.equal(badCustom.valid, false);
    assert.equal(badCustom.status, 400);
    assert.equal(parsePaginationParams({ limit: 'all' }).limitAll, true);
  });

  test('2. serializePlaceGeo outputs strictly approved geo fields without image or detail fields', () => {
    const out = serializePlaceGeo({
      id: '42',
      latitude: '23.19818',
      longitude: '86.09560',
      publication_status: 'publishable_with_advisory',
      map_verification_status: 'verified_entrance',
      name: 'Ayodhya Hills',
      description: 'Should not appear',
      image_url: 'https://example.com/pic.jpg',
      state_name: 'West Bengal'
    });
    assert.deepEqual(Object.keys(out).sort(), [
      'id',
      'latitude',
      'longitude',
      'mapVerificationStatus',
      'publicationStatus'
    ]);
    assert.equal(out.id, 42);
    assert.equal(out.latitude, 23.19818);
    assert.equal(out.longitude, 86.0956);
    assert.equal(out.publicationStatus, 'publishable_with_advisory');
    assert.equal(out.mapVerificationStatus, 'verified_entrance');

    // Excludes Null Island, out-of-range, null, and fractional IDs while allowing single-axis zero
    assert.equal(serializePlaceGeo({ id: 1, latitude: 0, longitude: 0 }).latitude, null);
    assert.equal(serializePlaceGeo({ id: 1, latitude: 0, longitude: 77.5 }).latitude, 0);
    assert.equal(serializePlaceGeo({ id: 1, latitude: 91, longitude: 86 }).latitude, null);
    assert.equal(serializePlaceGeo({ id: 0, latitude: 23, longitude: 86 }).id, null);
    assert.equal(serializePlaceGeo({ id: 1.5, latitude: 23, longitude: 86 }).id, null);
    assert.equal(serializePlaceGeo(null), null);
  });

  test('3. Place.js geo SQL avoids image/district/state joins and applies strict SQL verification bounds', () => {
    const placeSrc = fs.readFileSync(path.join(__dirname, '../src/models/Place.js'), 'utf8');
    const geoSelectFn = placeSrc.match(/function buildPlaceGeoSelectSql\(\)[\s\S]*?\}/)?.[0] || '';
    const geoWhereFn = placeSrc.match(/function buildGeoWhereClauses\([\s\S]*?\n\}/)?.[0] || '';

    assert.match(geoSelectFn, /SELECT p\.id,\s+p\.latitude,\s+p\.longitude,\s+p\.publication_status,\s+p\.map_verification_status\s+FROM tourist_places p/);
    assert.equal(/entity_images|\bimages\b|\bdistricts\b|\bstates\b/.test(geoSelectFn), false);
    assert.match(geoWhereFn, /publishable_with_advisory/);
    assert.match(geoWhereFn, /verified_entrance/);
    assert.match(geoWhereFn, /p\.latitude IS NOT NULL/);
    assert.match(geoWhereFn, /p\.longitude IS NOT NULL/);
    assert.match(geoWhereFn, /BETWEEN -90 AND 90/);
    assert.match(geoWhereFn, /BETWEEN -180 AND 180/);
    assert.match(geoWhereFn, /NOT \(p\.latitude = 0 AND p\.longitude = 0\)/);
  });

  test('4. GET /api/places?limit=all&fields=geo returns minimal dataset without COUNT(*) query and preserves summary/full', async () => {
    readCache.setEnabled(false);
    let countCalled = false;
    let lastGetAllArgs = null;

    const sampleRow = {
      id: 22,
      name: 'Ayodhya Hills',
      slug: 'ayodhya-hills',
      category: 'nature',
      location: 'Purulia',
      description: 'Detailed guide description text',
      highlights: 'Hilltop plateau',
      latitude: 23.19818,
      longitude: 86.0956,
      publication_status: 'publishable',
      map_verification_status: 'verified_pin',
      image_url: 'https://example.com/hero.jpg',
      image_attribution: 'Photographer CC-BY'
    };

    PlaceModel.getAll = async (args) => {
      lastGetAllArgs = args;
      if (args.fields === 'geo') {
        return [
          sampleRow,
          { id: 99, latitude: 0, longitude: 0, publication_status: 'publishable', map_verification_status: 'verified_pin' },
          { id: 100, latitude: null, longitude: 86.1, publication_status: 'publishable', map_verification_status: 'verified_pin' }
        ];
      }
      return [sampleRow];
    };
    PlaceModel.countAll = async () => {
      countCalled = true;
      return 1;
    };

    const geoRes = await request(app).get('/api/places?limit=all&fields=geo');
    assert.equal(geoRes.status, 200);
    assert.equal(geoRes.body.success, true);
    assert.equal(countCalled, false);
    assert.deepEqual(lastGetAllArgs, {
      category: null,
      limit: null,
      offset: 0,
      fields: 'geo'
    });
    assert.equal(geoRes.body.data.length, 1);
    assert.deepEqual(geoRes.body.data[0], {
      id: 22,
      latitude: 23.19818,
      longitude: 86.0956,
      publicationStatus: 'publishable',
      mapVerificationStatus: 'verified_pin'
    });
    assert.deepEqual(geoRes.body.pagination, {
      page: 1,
      limit: null,
      count: 1,
      totalCount: 1,
      totalPages: 1,
      hasMore: false
    });

    const sumRes = await request(app).get('/api/places?fields=summary');
    assert.equal(sumRes.status, 200);
    assert.equal(countCalled, true);
    assert.equal(sumRes.body.data[0].name, 'Ayodhya Hills');
    assert.equal(sumRes.body.data[0].description, 'Detailed guide description text');

    const badRes = await request(app).get('/api/places?fields=bogus');
    assert.equal(badRes.status, 400);
    assert.equal(badRes.body.success, false);
    assert.equal(serializePlaceSummary(sampleRow).description, 'Detailed guide description text');
  });

  test('5. Geo cache keys are strictly isolated from summary and full cache entries', async () => {
    readCache.setEnabled(true);
    const geoKey = CACHE_KEYS.placesList({ category: 'all', page: 1, limit: 'all', fields: 'geo' });
    const summaryKey = CACHE_KEYS.placesList({ category: 'all', page: 1, limit: 'all', fields: 'summary' });
    const fullKey = CACHE_KEYS.placesList({ category: 'all', page: 1, limit: 'all', fields: 'full' });

    assert.notEqual(geoKey, summaryKey);
    assert.notEqual(geoKey, fullKey);
    assert.notEqual(summaryKey, fullKey);

    let callCount = 0;
    PlaceModel.getAll = async ({ fields }) => {
      callCount += 1;
      return [{ id: 5, latitude: 23.2, longitude: 86.1, publication_status: 'publishable', map_verification_status: 'verified_pin', name: fields }];
    };
    PlaceModel.countAll = async () => 1;

    const r1 = await request(app).get('/api/places?limit=all&fields=geo');
    const r2 = await request(app).get('/api/places?limit=all&fields=summary');
    const r3 = await request(app).get('/api/places?limit=all&fields=geo');

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    assert.equal(callCount, 2);
    assert.equal(r1.body.data[0].name, undefined);
    assert.equal(r2.body.data[0].name, 'summary');
  });

  test('6. Unmigrated schema without geo verification metadata fails closed with 503 GEO_DATA_UNAVAILABLE', async () => {
    readCache.setEnabled(false);
    PlaceModel.getAll = async () => {
      const err = new Error('Geographic verification metadata is unavailable for the active schema.');
      err.statusCode = 503;
      err.code = 'GEO_DATA_UNAVAILABLE';
      throw err;
    };

    const res = await request(app).get('/api/places?limit=all&fields=geo');
    assert.equal(res.status, 503);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'GEO_DATA_UNAVAILABLE');
    assert.match(res.headers['cache-control'] || '', /no-store/);
  });

  test('7. PlaceModel fails closed without geo columns and schemaCapabilities detects hasGeoColumns', async () => {
    const capSrc = fs.readFileSync(path.join(__dirname, '../src/config/schemaCapabilities.js'), 'utf8');
    assert.match(capSrc, /col_map_verification_status/);
    assert.match(capSrc, /col_latitude/);
    assert.match(capSrc, /col_longitude/);
    assert.match(capSrc, /hasGeoColumns/);

    PlaceModel.hasEnrichmentSchema = async () => ({ enrichedColumns: true, hasGeoColumns: false });
    await assert.rejects(
      () => origGetAll.call(PlaceModel, { fields: 'geo', limit: null, poolOverride: {} }),
      (err) => err?.code === 'GEO_DATA_UNAVAILABLE' && err?.statusCode === 503
    );
    await assert.rejects(
      () => origCountAll.call(PlaceModel, { fields: 'geo', poolOverride: {} }),
      (err) => err?.code === 'GEO_DATA_UNAVAILABLE' && err?.statusCode === 503
    );
    PlaceModel.hasEnrichmentSchema = origHasSchema;

    let forwarded = null;
    PlaceModel.getAll = async () => {
      throw new Error('Synthetic DB failure');
    };
    const mockReq = { query: { limit: 'all', fields: 'geo' }, headers: {} };
    const mockRes = { status: () => mockRes, json: () => mockRes, setHeader: () => {}, locals: {} };
    await getPlaces(mockReq, mockRes, (err) => {
      forwarded = err;
    });
    assert.equal(forwarded?.message, 'Synthetic DB failure');
  });
});
