import { beforeEach, afterEach, test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const dbUrl = new URL('../../src/config/db.js', import.meta.url).href;
const envUrl = new URL('../../src/config/env.js', import.meta.url).href;
const guard = registerHooks({
  load(url, context, next) {
    const mod = (source) => ({ format: 'module', source, shortCircuit: true });
    if (url === envUrl) return mod('export const env = { DB_HOST: "127.0.0.1", DB_PORT: 3306, DB_NAME: "synthetic_step3a" }');
    if (url === dbUrl) {
      return mod(`
        export const pool = {};
        export const getPool = () => pool;
        export const queryWithTimeout = (...args) => pool.query(...args);
      `);
    }
    return next(url, context);
  }
});

const { pool } = await import('../../src/config/db.js');
const { resetSchemaCapabilityCache } = await import('../../src/config/schemaCapabilities.js');
const { PlaceModel } = await import('../../src/models/Place.js');
const { DistrictModel } = await import('../../src/models/District.js');
const { CollectionModel } = await import('../../src/models/Collection.js');
const { SearchModel } = await import('../../src/models/Search.js');
const {
  serializePlaceSummary,
  serializePlace,
  serializeExploreItem,
  serializeTopPlaceItem,
  PLACE_DETAIL_ONLY_FIELDS
} = await import('../../src/utils/serializer.js');
const { getDistrictPlaces, getDistrictDetails } = await import('../../src/controllers/districtController.js');
const { reconcileManifestWithDb } = await import('../../src/ctdms/reconciliationEngine.js');
const { loadManifest } = await import('../../src/ctdms/manifestLoader.js');
guard.deregister();

function makeSyntheticDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE states (
      id INTEGER PRIMARY KEY,
      name TEXT,
      slug TEXT,
      region_type TEXT,
      capital TEXT,
      total_districts INTEGER DEFAULT 23,
      short_description TEXT,
      button_url TEXT,
      image_url TEXT,
      description TEXT,
      display_order INTEGER DEFAULT 1
    );
    CREATE TABLE districts (
      id INTEGER PRIMARY KEY,
      state_id INTEGER,
      name TEXT,
      slug TEXT,
      headquarters TEXT,
      tagline TEXT,
      short_description TEXT,
      description TEXT,
      known_for TEXT,
      best_time_to_visit TEXT,
      image_url TEXT,
      display_order INTEGER DEFAULT 1
    );
    CREATE TABLE tourist_places (
      id INTEGER PRIMARY KEY,
      state_id INTEGER,
      district_id INTEGER,
      source_id TEXT,
      nearest_town_village TEXT,
      parent_place_slug TEXT,
      administrative_block TEXT,
      name TEXT,
      bengali_name TEXT,
      alternative_names TEXT,
      slug TEXT,
      category TEXT,
      secondary_categories TEXT,
      location TEXT,
      description TEXT,
      map_query TEXT,
      map_url TEXT,
      latitude REAL,
      longitude REAL,
      map_verification_status TEXT,
      directions_enabled INTEGER,
      physical_accessibility TEXT,
      public_access_status TEXT,
      travel_advisory_status TEXT,
      publication_status TEXT,
      decision_reason TEXT,
      google_place_id TEXT,
      highlights TEXT,
      best_time_to_visit TEXT,
      badge TEXT,
      is_popular INTEGER DEFAULT 0,
      is_offbeat INTEGER DEFAULT 0,
      is_top_rated INTEGER DEFAULT 0,
      rating_value REAL,
      rating_scale REAL,
      rating_review_count INTEGER,
      rating_source TEXT,
      rating_last_checked TEXT,
      about_text TEXT,
      history_text TEXT,
      cultural_natural_significance TEXT,
      local_legends TEXT,
      things_to_do TEXT,
      local_food_culture TEXT,
      nearby_attractions_json TEXT,
      visitor_info_json TEXT,
      transport_info_json TEXT,
      accessibility_details_json TEXT,
      safety_notes TEXT,
      budget_info_json TEXT,
      verification_metadata_json TEXT,
      image_url TEXT,
      display_order INTEGER DEFAULT 1
    );
    CREATE TABLE entity_images (
      entity_type TEXT, state_id INTEGER, district_id INTEGER, place_id INTEGER,
      image_role TEXT, is_active INTEGER, image_id INTEGER
    );
    CREATE TABLE images (
      id INTEGER PRIMARY KEY, status TEXT, provider_image_id TEXT, display_url TEXT, thumbnail_url TEXT,
      provider_name TEXT, photographer_name TEXT, license_name TEXT, license_url TEXT,
      attribution_text TEXT, source_page_url TEXT
    );
    CREATE TABLE destination_collections (
      id INTEGER PRIMARY KEY, slug TEXT, title TEXT
    );
    CREATE TABLE collection_items (
      id INTEGER PRIMARY KEY, collection_id INTEGER, place_id INTEGER, category TEXT,
      destination_name TEXT, state_name TEXT, location TEXT, image_url TEXT, best_time TEXT,
      highlights TEXT, map_query TEXT, badge TEXT, alt_text TEXT, description TEXT,
      button_url TEXT, button_text TEXT, display_order INTEGER DEFAULT 1
    );
    CREATE TABLE accommodations (
      id INTEGER PRIMARY KEY, source_id TEXT, zone_name TEXT, name TEXT, accommodation_type TEXT,
      verification_status TEXT, google_maps_url TEXT, official_website TEXT, booking_url TEXT
    );
    CREATE TABLE tourist_place_accommodations (
      id INTEGER PRIMARY KEY, place_id INTEGER, accommodation_id INTEGER, distance_km REAL, distance_notes TEXT
    );
    CREATE TABLE tourist_place_sources (
      id INTEGER PRIMARY KEY, place_id INTEGER, source_title TEXT, source_url TEXT, publisher TEXT
    );
  `);

  db.exec(`
    INSERT INTO states (id, name, slug, region_type, capital) VALUES (1, 'West Bengal', 'west-bengal', 'state', 'Kolkata');
    INSERT INTO districts (id, state_id, name, slug, headquarters) VALUES (1, 1, 'Alipurduar', 'alipurduar', 'Alipurduar');
    INSERT INTO districts (id, state_id, name, slug, headquarters) VALUES (9, 1, 'Jalpaiguri', 'jalpaiguri', 'Jalpaiguri');

    INSERT INTO tourist_places (
      id, state_id, district_id, name, slug, category, location, description,
      map_query, latitude, longitude, map_verification_status, directions_enabled,
      physical_accessibility, public_access_status, travel_advisory_status, publication_status,
      is_top_rated, is_offbeat, safety_notes, about_text, display_order
    ) VALUES
    (101, 1, 1, 'Buxa Fort', 'buxa-fort-tiger-reserve', 'Heritage', 'Alipurduar', 'Historic fort inside Buxa Tiger Reserve',
      'Buxa Fort Alipurduar', 26.7551, 89.5803, 'verified_pin', 1,
      'moderate_trek', 'permission_required', 'precautions_required', 'publishable_with_advisory',
      1, 0, 'Buxa Tiger Reserve forest entry permit required.', 'Full Buxa Fort narrative', 1),
    (102, 1, 1, 'Sikijhora Forest', 'sikijhora-forest', 'Nature', 'Alipurduar', 'Core buffer woodland',
      'Sikijhora Forest Alipurduar', NULL, NULL, 'map_search_only', 0,
      'restricted', 'restricted', 'significant_hazards', 'informational_only',
      0, 1, 'Public entry restricted; prior forest clearance required.', 'Informational dossier only', 2),
    (103, 1, 1, 'Raimatang River Valley', 'raimatang-river-valley', 'Offbeat', 'Alipurduar', 'Scenic Dooars valley village',
      'Raimatang Alipurduar', 26.78, 89.52, 'verified_pin', 1,
      'easy', 'open', 'none_identified', 'publishable',
      0, 1, NULL, 'Raimatang visitor narrative', 3),
    (104, 1, 1, 'Draft Pending Site', 'draft-pending-site', 'Offbeat', 'Alipurduar', 'Unverified draft',
      'Draft Alipurduar', NULL, NULL, 'map_search_only', 0,
      'unknown', 'unconfirmed', 'insufficient_info', 'pending_verification',
      0, 1, NULL, 'Pending narrative', 4);

    INSERT INTO destination_collections (id, slug, title) VALUES (1, 'top-places', 'Top Places');
    INSERT INTO collection_items (id, collection_id, place_id, category, destination_name, location, display_order) VALUES
      (1, 1, 101, 'Heritage', 'Buxa Fort', 'Alipurduar', 1),
      (2, 1, 102, 'Forest', 'Sikijhora Forest', 'Alipurduar', 2),
      (3, 1, NULL, 'State', 'Darjeeling Ridge', 'Darjeeling', 3);
  `);

  return db;
}

describe('Batch 01 Step 3A — Visibility, Advisory, Search & Legacy Reconciliation', () => {
  let db;

  beforeEach(() => {
    resetSchemaCapabilityCache();
    db = makeSyntheticDb();
    pool.query = async (sql, args = []) => {
      if (sql.includes('information_schema.COLUMNS')) {
        const columns = new Set(db.prepare('PRAGMA table_info(tourist_places)').all().map((c) => c.name));
        return [[
          { cap_key: 'col_publication_status', present: Number(columns.has('publication_status')) },
          { cap_key: 'col_public_access_status', present: Number(columns.has('public_access_status')) },
          { cap_key: 'tbl_accommodations', present: 1 },
          { cap_key: 'tbl_sources', present: 1 }
        ]];
      }
      return [db.prepare(sql).all(...args)];
    };
  });

  afterEach(() => db.close());

  test('Ordinary listings, nearby recommendations, Top Rated, and Offbeat exclude informational_only', async () => {
    const allPlaces = await PlaceModel.getAll({ limit: 50 });
    assert.deepEqual(allPlaces.map((p) => p.slug), ['buxa-fort-tiger-reserve', 'raimatang-river-valley']);
    assert.equal(await PlaceModel.countAll(), 2);

    const byDistrict = await PlaceModel.getByDistrictId(1);
    assert.deepEqual(byDistrict.map((p) => p.slug), ['buxa-fort-tiger-reserve', 'raimatang-river-valley']);

    const byState = await PlaceModel.getByStateSlug('west-bengal');
    assert.deepEqual(byState.map((p) => p.slug), ['buxa-fort-tiger-reserve', 'raimatang-river-valley']);

    const nearby = await PlaceModel.getNearbyInDistrict(1, 101, ['sikijhora-forest', 'raimatang-river-valley'], 6);
    assert.deepEqual(nearby.map((p) => p.slug), ['raimatang-river-valley']);

    assert.equal(await DistrictModel.countPublishedAttractions(1), 2);
    const filteredDefault = await DistrictModel.getAttractionsFiltered(1);
    assert.deepEqual(filteredDefault.map((p) => p.slug), ['buxa-fort-tiger-reserve', 'raimatang-river-valley']);

    const infoOnly = await DistrictModel.getAttractionsFiltered(1, { publicationStatuses: ['informational_only'] });
    assert.deepEqual(infoOnly.map((p) => p.slug), ['sikijhora-forest']);
  });

  test('Featured Collections and Search exclude informational_only while canonicalizing Search URLs', async () => {
    const collectionRows = await CollectionModel.getItems('top-places');
    assert.deepEqual(
      collectionRows.map((r) => r.destination_name),
      ['Buxa Fort', 'Darjeeling Ridge']
    );
    const buxaItem = serializeTopPlaceItem(collectionRows[0]);
    assert.equal(buxaItem.spotUrl, '/state/west-bengal/alipurduar/places/buxa-fort-tiger-reserve');
    assert.equal(buxaItem.publicAccessStatus, 'permission_required');
    assert.equal(buxaItem.travelAdvisoryStatus, 'precautions_required');
    assert.equal(buxaItem.publicationStatus, 'publishable_with_advisory');

    const exploreBuxa = serializeExploreItem(collectionRows[0]);
    assert.equal(exploreBuxa.spotUrl, '/state/west-bengal/alipurduar/places/buxa-fort-tiger-reserve');

    const searchRes = await SearchModel.search('Forest', 10);
    assert.equal(searchRes.some((r) => r.slug === 'sikijhora-forest'), false);

    const buxaSearch = await SearchModel.search('Buxa', 10);
    assert.equal(buxaSearch.length, 1);
    assert.equal(buxaSearch[0].url, '/state/west-bengal/alipurduar/places/buxa-fort-tiger-reserve');
    assert.equal(buxaSearch[0].publicAccessStatus, 'permission_required');
    assert.equal(buxaSearch[0].travelAdvisoryStatus, 'precautions_required');
  });

  test('Direct SpotDetail preserves legitimate informational_only access while PlaceSummaryDTO exposes governance flags safely', async () => {
    const infoById = await PlaceModel.getById(102);
    assert.equal(infoById?.slug, 'sikijhora-forest');
    const infoDetailDto = serializePlace(infoById);
    assert.equal(infoDetailDto.publicationStatus, 'informational_only');
    assert.equal(infoDetailDto.directionsEnabled, false);

    const infoBySlug = await PlaceModel.getByDistrictAndSlug(1, 'sikijhora-forest');
    assert.equal(infoBySlug?.id, 102);

    const pendingRejected = await PlaceModel.getById(104);
    assert.equal(pendingRejected, null);

    // Controller contract: ordinary listing & district detail exclude informational_only; opt-in keeps separated
    const invokeController = async (fn, req) => {
      let statusCode = 200;
      let body = null;
      const res = {
        status(code) { statusCode = code; return this; },
        json(payload) { body = payload; return this; },
        send(payload) { body = typeof payload === 'string' ? JSON.parse(payload) : payload; return this; },
        setHeader() {},
        vary() {},
        getHeader() { return undefined; },
        end() { return this; }
      };
      await fn(req, res, (err) => { if (err) throw err; });
      return { statusCode, body };
    };

    const distDetail = await invokeController(getDistrictDetails, {
      params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
      query: {},
      headers: {}
    });
    assert.equal(distDetail.statusCode, 200);
    assert.deepEqual(distDetail.body.data.attractions.map((a) => a.slug), ['buxa-fort-tiger-reserve', 'raimatang-river-valley']);

    const defaultList = await invokeController(getDistrictPlaces, {
      params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
      query: { category: 'all' },
      headers: {}
    });
    assert.deepEqual(defaultList.body.data.places.map((p) => p.slug), ['buxa-fort-tiger-reserve', 'raimatang-river-valley']);
    assert.equal('informationalPlaces' in defaultList.body.data, false);
    const buxaSummary = defaultList.body.data.places[0];
    assert.equal(buxaSummary.publicationStatus, 'publishable_with_advisory');
    assert.equal(buxaSummary.publicAccessStatus, 'permission_required');
    assert.equal(buxaSummary.travelAdvisoryStatus, 'precautions_required');
    assert.equal(buxaSummary.physicalAccessibility, 'moderate_trek');
    for (const k of PLACE_DETAIL_ONLY_FIELDS) {
      assert.equal(Object.prototype.hasOwnProperty.call(buxaSummary, k), false, `Detail field '${k}' leaked`);
    }

    const optInList = await invokeController(getDistrictPlaces, {
      params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
      query: { category: 'all', includeInformational: 'true' },
      headers: {}
    });
    assert.deepEqual(optInList.body.data.places.map((p) => p.slug), ['buxa-fort-tiger-reserve', 'raimatang-river-valley']);
    assert.deepEqual(optInList.body.data.informationalPlaces.map((p) => p.slug), ['sikijhora-forest']);

    const offbeatList = await invokeController(getDistrictPlaces, {
      params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
      query: { category: 'offbeat', includeInformational: 'true' },
      headers: {}
    });
    assert.deepEqual(offbeatList.body.data.places.map((p) => p.slug), ['raimatang-river-valley']);
    assert.equal('informationalPlaces' in offbeatList.body.data, false);
  });

  test('Synthetic legacy identity reconciliation preserves protected IDs 3, 34, 35 without DB execution', () => {
    const base = 'backend/database/research/batch-01-reconciled';
    const alipurduar = loadManifest(`${base}/alipurduar/alipurduar.reconciled-manifest.json`);
    const jalpaiguri = loadManifest(`${base}/jalpaiguri/jalpaiguri.reconciled-manifest.json`);
    const kalimpong = loadManifest(`${base}/kalimpong/kalimpong.reconciled-manifest.json`);

    const legacyDbIdentities = [
      { id: 3, district_id: 1, slug: 'jayanti-river-mahakal-cave', source_id: 'west-bengal-alipurduar-jayanti-river-mahakal-cave', name: 'Jayanti River & Mahakal Cave' },
      { id: 34, district_id: 9, slug: 'murti-river', source_id: 'west-bengal-jalpaiguri-murti-river', name: 'Murti River & Chapramari Wildlife Sanctuary' },
      { id: 35, district_id: 9, slug: 'samsing', source_id: 'west-bengal-jalpaiguri-samsing', name: 'Samsing & Suntalekhola' }
    ];

    const state = { id: 1, slug: 'west-bengal' };

    // 1. Live guard blocks legacy IDs 3, 34, 35 unless explicit reconciliation pass authorizes them
    const fencedAlipurduar = reconcileManifestWithDb(alipurduar, {
      state,
      district: { id: 1, slug: 'alipurduar' },
      districtPlaces: legacyDbIdentities.filter((r) => r.district_id === 1),
      allPlaceIdentities: legacyDbIdentities
    }, { allowProtectedLegacyIdsInTest: false });
    const id3Fenced = fencedAlipurduar.destinationResults.find((r) => r.matchedPlaceId === 3);
    assert.ok(id3Fenced);
    assert.equal(id3Fenced.blocked, true);
    assert.ok(id3Fenced.conflicts.some((c) => c.code === 'LEGACY_BATCH01_ANCHOR_PROTECTED'));

    // 2. Authorized reconciliation preserves ID 3, ID 34, ID 35 routes and separates Mahakal Cave, Chapramari, Suntalekhola & Rocky Island cleanly
    const apd = reconcileManifestWithDb(alipurduar, {
      state,
      district: { id: 1, slug: 'alipurduar' },
      districtPlaces: legacyDbIdentities.filter((r) => r.district_id === 1),
      allPlaceIdentities: legacyDbIdentities
    }, { allowProtectedLegacyIdsInTest: true });
    const id3Res = apd.destinationResults.find((r) => r.matchedPlaceId === 3);
    assert.equal(id3Res.blocked, false);
    assert.equal(id3Res.preserveCoreIdentity, true);
    assert.equal(id3Res.destination.slug, 'jayanti-river-mahakal-cave');
    assert.ok(apd.destinationResults.some((r) => r.destination.slug === 'mahakal-cave' && r.matchedPlaceId === null));

    const jpg = reconcileManifestWithDb(jalpaiguri, {
      state,
      district: { id: 9, slug: 'jalpaiguri' },
      districtPlaces: legacyDbIdentities.filter((r) => r.district_id === 9),
      allPlaceIdentities: legacyDbIdentities
    }, { allowProtectedLegacyIdsInTest: true });
    const id34Res = jpg.destinationResults.find((r) => r.matchedPlaceId === 34);
    const id35Res = jpg.destinationResults.find((r) => r.matchedPlaceId === 35);
    assert.equal(id34Res.blocked, false);
    assert.equal(id34Res.destination.slug, 'murti-river');
    assert.equal(id35Res.blocked, false);
    assert.equal(id35Res.destination.slug, 'samsing');
    assert.ok(jpg.destinationResults.some((r) => r.destination.slug === 'chapramari-wildlife-sanctuary' && r.matchedPlaceId === null));

    const klp = reconcileManifestWithDb(kalimpong, {
      state,
      district: { id: 11, slug: 'kalimpong' },
      districtPlaces: [],
      allPlaceIdentities: legacyDbIdentities
    }, { allowProtectedLegacyIdsInTest: true });
    assert.ok(klp.destinationResults.some((r) => r.destination.slug === 'suntalekhola' && !r.blocked && r.matchedPlaceId === null));
    assert.ok(klp.destinationResults.some((r) => r.destination.slug === 'rocky-island' && !r.blocked && r.matchedPlaceId === null));

    // Also confirm step 3a reconciliation plan JSON references protected IDs 3, 34, 35 accurately
    const plan = JSON.parse(fs.readFileSync('backend/database/research/batch-01-step3a/legacy-identity-reconciliation-plan.json', 'utf8'));
    assert.deepEqual(plan.protectedIds.map((x) => x.existingDbPlaceId), [3, 34, 35]);
  });

  test('District API controller contracts (replaces historical districtPlaces.test.js cleanly offline): scoping, unpopulated top-rated/offbeat honesty, search isolation, 400 invalidCategory & 404 unknown district', async () => {
    const invokeController = async (fn, req) => {
      let statusCode = 200;
      let body = null;
      const res = {
        status(code) { statusCode = code; return this; },
        json(payload) { body = payload; return this; },
        send(payload) { body = typeof payload === 'string' ? JSON.parse(payload) : payload; return this; },
        setHeader() {},
        vary() {},
        getHeader() { return undefined; },
        end() { return this; }
      };
      await fn(req, res, (err) => { if (err) throw err; });
      return { statusCode, body };
    };

    // 1. Scoped listing returns only requested district places (zero cross-district Darjeeling leak)
    const scoped = await invokeController(getDistrictPlaces, {
      params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
      query: { category: 'all' },
      headers: {}
    });
    assert.equal(scoped.statusCode, 200);
    assert.equal(scoped.body.success, true);
    assert.equal(scoped.body.data.classificationAvailable, true);
    assert.equal(scoped.body.data.places.every((p) => p.slug !== 'darjeeling-ridge'), true);

    // 2. Unpopulated top-rated & offbeat metadata honestly reports classificationAvailable: false without fabricating ratings
    const prevTopRated = db.prepare('SELECT id FROM tourist_places').all();
    assert.ok(prevTopRated.length >= 1);
    const { DistrictModel: DM } = await import('../../src/models/District.js');
    const origGetAttractions = DM.getAttractionsFiltered;
    DM.getAttractionsFiltered = async () => [
      { id: 999, name: 'Unclassified Spot', slug: 'unclassified-spot', badge: 'Attraction', category: 'Scenic' }
    ];
    try {
      const topUnpop = await invokeController(getDistrictPlaces, {
        params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
        query: { category: 'top-rated' },
        headers: {}
      });
      assert.equal(topUnpop.statusCode, 200);
      assert.equal(topUnpop.body.data.classificationAvailable, false);
      assert.equal(topUnpop.body.data.places.length, 0);
      assert.ok(topUnpop.body.data.unavailableReason.length > 10);

      const offUnpop = await invokeController(getDistrictPlaces, {
        params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
        query: { category: 'offbeat' },
        headers: {}
      });
      assert.equal(offUnpop.statusCode, 200);
      assert.equal(offUnpop.body.data.classificationAvailable, false);
      assert.equal(offUnpop.body.data.places.length, 0);
      assert.ok(offUnpop.body.data.unavailableReason.length > 10);
    } finally {
      DM.getAttractionsFiltered = origGetAttractions;
    }

    // 3. Whitespace-trimmed case-insensitive partial search isolates Alipurduar from Darjeeling
    const matchSearch = await invokeController(getDistrictPlaces, {
      params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
      query: { search: '  BUXA  ' },
      headers: {}
    });
    assert.equal(matchSearch.statusCode, 200);
    assert.equal(matchSearch.body.data.places.length, 1);
    assert.equal(matchSearch.body.data.places[0].slug, 'buxa-fort-tiger-reserve');

    const crossDistrictSearch = await invokeController(getDistrictPlaces, {
      params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
      query: { search: 'Darjeeling Ridge' },
      headers: {}
    });
    assert.equal(crossDistrictSearch.statusCode, 200);
    assert.equal(crossDistrictSearch.body.data.places.length, 0);

    // 4. Invalid category returns 400 with invalidCategory: true; unknown district returns 404
    const badCat = await invokeController(getDistrictPlaces, {
      params: { stateSlug: 'west-bengal', districtSlug: 'alipurduar' },
      query: { category: 'luxury-hotels' },
      headers: {}
    });
    assert.equal(badCat.statusCode, 400);
    assert.equal(badCat.body.invalidCategory, true);

    const missingDist = await invokeController(getDistrictPlaces, {
      params: { stateSlug: 'west-bengal', districtSlug: 'non-existent-district' },
      query: { category: 'all' },
      headers: {}
    });
    assert.equal(missingDist.statusCode, 404);
  });
});
