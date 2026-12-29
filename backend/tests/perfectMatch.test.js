import { describe, test, beforeEach, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import app from '../src/app.js';
import PlaceModel from '../src/models/Place.js';
import readCache from '../src/cache/readCache.js';
import { buildEntityInvalidationTags } from '../src/cache/controlled/imageScopes.js';
import { buildInvalidationHandoffEvent } from '../src/ctdms/cacheInvalidationHandoff.js';
import { CtdmsInvalidationConsumer } from '../src/cache/invalidationConsumer.js';
import { normalizeDestinationRecord } from '../src/services/destinationTaxonomy.js';
import {
  MATCHING_WEIGHTS,
  validateMatchPreferences,
  scoreDestination,
  matchDestinations,
  buildRecommendationFacets
} from '../src/services/perfectMatchEngine.js';
import { closePool } from '../src/config/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function makeRow(overrides = {}) {
  return {
    id: 1,
    state_id: 1,
    state_name: 'West Bengal',
    state_slug: 'west-bengal',
    district_id: 10,
    district_name: 'Darjeeling',
    district_slug: 'darjeeling',
    name: 'Test Peak',
    slug: 'test-peak',
    category: 'Scenic Attraction',
    secondary_categories: '[]',
    description: 'Scenic hill viewpoint.',
    best_time_to_visit: 'October to March',
    publication_status: 'publishable',
    public_access_status: 'open',
    travel_advisory_status: 'none_identified',
    physical_accessibility: 'easy',
    safety_notes: null,
    visitor_info_json: JSON.stringify({ entryFeeStatus: 'confirmed_free', recommendedDuration: '1–3 Hours' }),
    accessibility_details_json: JSON.stringify({ familySuitability: 'suitable', seniorSuitability: 'suitable' }),
    is_popular: 0,
    is_offbeat: 0,
    is_top_rated: 0,
    local_image_url: '/images/test.jpg',
    online_image_id: null,
    online_image_url: null,
    online_thumbnail_url: null,
    backup_image_url: null,
    backup_thumbnail_url: null,
    ...overrides
  };
}

describe('Perfect Match Engine, API, Future Fixtures, Cache & Scalability (Phase 2 Step B)', () => {
  const origGetCandidates = PlaceModel.getRecommendationCandidates;
  let origCacheEnabled;

  beforeEach(() => {
    origCacheEnabled = readCache.enabled;
    readCache.clear();
  });

  afterEach(() => {
    PlaceModel.getRecommendationCandidates = origGetCandidates;
    readCache.setEnabled(origCacheEnabled);
    readCache.clear();
  });

  after(async () => {
    await closePool();
  });

  test('1. Validation rejects empty, unsupported, budget, solo, romantic, rating, malformed, and over-limit payloads', () => {
    assert.equal(validateMatchPreferences({}).valid, false);
    assert.equal(validateMatchPreferences({ entryFee: 'no-preference' }).valid, false);
    assert.equal(validateMatchPreferences({ budget: 'low' }).valid, false);
    assert.equal(validateMatchPreferences({ solo: true }).valid, false);
    assert.equal(validateMatchPreferences({ romantic: true }).valid, false);
    assert.equal(validateMatchPreferences({ minRating: 4 }).valid, false);
    assert.equal(validateMatchPreferences({ interests: 'mountains-hills' }).valid, false);
    assert.equal(validateMatchPreferences({ interests: ['nonexistent-slug'] }).valid, false);
    assert.equal(validateMatchPreferences({ districtSlug: 'darjeeling' }).valid, false);
    assert.equal(
      validateMatchPreferences({
        interests: ['nature-scenic', 'mountains-hills', 'waterfalls-lakes', 'beaches-coast', 'heritage-history', 'spiritual-pilgrimage', 'wildlife-eco']
      }).valid,
      false
    );

    const ok = validateMatchPreferences({
      interests: ['mountains-hills', 'mountains-hills'],
      seasons: ['winter'],
      familyFriendly: true,
      entryFee: 'free'
    });
    assert.equal(ok.valid, true);
    assert.deepEqual(ok.preferences.interests, ['mountains-hills']);
  });

  test('2. Dynamic denominator, partial interest match, incomplete mapping protection, and confidence cap', () => {
    const partialCat = normalizeDestinationRecord(
      makeRow({
        id: 2,
        category: 'Heritage & Quantum Pavilion',
        best_time_to_visit: null,
        physical_accessibility: 'unknown',
        visitor_info_json: null,
        accessibility_details_json: null
      })
    );
    const { preferences } = validateMatchPreferences({
      interests: ['mountains-hills', 'waterfalls-lakes'],
      seasons: ['winter'],
      pace: ['easy']
    });
    const scoredPartial = scoreDestination(partialCat, preferences);
    // Incomplete category with 0 hits must NOT be treated as a confirmed negative mismatch!
    assert.equal(scoredPartial.evaluatedCriteriaCount, 0);
    assert.equal(scoredPartial.matchScore, null);
    assert.equal(scoredPartial.confidenceLevel, 'limited');
    assert.ok(scoredPartial.missingDataNotes.some((n) => /incomplete/i.test(n)));

    const rich = normalizeDestinationRecord(
      makeRow({
        id: 3,
        category: 'Mountains & Waterfall',
        secondary_categories: '["Scenic Attraction"]',
        best_time_to_visit: 'October to March',
        physical_accessibility: 'easy'
      })
    );
    const scoredRich = scoreDestination(rich, preferences);
    assert.equal(scoredRich.matchScore, 100);
    assert.equal(scoredRich.weightedDataCoverage, 100);
    assert.equal(scoredRich.confidenceLevel, 'high');

    // Single criterion requested -> NEVER high confidence
    const singlePref = validateMatchPreferences({ interests: ['mountains-hills'] }).preferences;
    const singleScored = scoreDestination(rich, singlePref);
    assert.equal(singleScored.matchScore, 100);
    assert.equal(singleScored.confidenceLevel, 'moderate');
    assert.equal(singleScored.scoreBasisLabel, 'Based on Travel Interests only');

    // Multi-interest partial match math: 2 of 3 interests = (2/3)*35 / 35 = 67%
    const threeInterests = validateMatchPreferences({
      interests: ['mountains-hills', 'waterfalls-lakes', 'beaches-coast']
    }).preferences;
    const partialMatch = scoreDestination(rich, threeInterests);
    assert.equal(partialMatch.matchScore, Math.round(((2 / 3) * MATCHING_WEIGHTS.interests / MATCHING_WEIGHTS.interests) * 100));
  });

  test('3. Conflict exclusion vs unknown neutrality, advisory preservation, and informational_only exclusion', () => {
    const infoOnly = normalizeDestinationRecord(
      makeRow({ id: 10, name: 'Info Spring', slug: 'info-spring', publication_status: 'informational_only', is_offbeat: 1 })
    );
    const familyConflict = normalizeDestinationRecord(
      makeRow({
        id: 11,
        name: 'Cliff Hazard',
        slug: 'cliff-hazard',
        category: 'Mountains & Cliff',
        accessibility_details_json: JSON.stringify({ familySuitability: 'not_recommended', seniorSuitability: 'not_recommended' })
      })
    );
    const unknownFamily = normalizeDestinationRecord(
      makeRow({
        id: 12,
        name: 'New District Hill',
        slug: 'new-district-hill',
        state_id: 2,
        state_name: 'Sikkim',
        state_slug: 'sikkim',
        district_id: 99,
        district_name: 'Namchi',
        district_slug: 'namchi',
        category: 'Mountains & Hills',
        accessibility_details_json: null,
        visitor_info_json: null,
        best_time_to_visit: null,
        physical_accessibility: 'unknown'
      })
    );
    const advisoryAllowed = normalizeDestinationRecord(
      makeRow({
        id: 13,
        name: 'Permit Sanctuary',
        slug: 'permit-sanctuary',
        category: 'Mountains & Wildlife',
        publication_status: 'publishable_with_advisory',
        public_access_status: 'permission_required',
        travel_advisory_status: 'precautions_required',
        safety_notes: 'Checkpost permit mandatory.'
      })
    );

    const { preferences } = validateMatchPreferences({
      interests: ['mountains-hills'],
      familyFriendly: true
    });
    const out = matchDestinations([infoOnly, familyConflict, unknownFamily, advisoryAllowed], preferences);

    assert.equal(out.meta.totalEligibleCatalog, 3);
    assert.equal(out.meta.excludedBySuitabilityConflict, 1);
    const ids = out.results.map((r) => r.id);
    assert.equal(ids.includes(10), false); // informational_only excluded
    assert.equal(ids.includes(11), false); // explicit family not_recommended excluded
    assert.equal(ids.includes(12), true);  // unknown suitability NOT falsely excluded!
    assert.equal(ids.includes(13), true);  // advisory destination included with advisories preserved

    const advItem = out.results.find((r) => r.id === 13);
    assert.ok(advItem.advisories.some((a) => a.code === 'permission_required'));

    const unknownItem = out.results.find((r) => r.id === 12);
    assert.equal(unknownItem.confidenceLevel, 'limited');
    assert.ok(unknownItem.missingDataNotes.some((n) => /Family suitability/i.test(n)));
    assert.equal(unknownItem.canonicalUrl, '/states/sikkim/namchi/places/new-district-hill');
  });

  test('4. Deterministic ranking & tie-breaking (identical repeats produce identical ordering; preferOffbeat breaks ties)', () => {
    const a = normalizeDestinationRecord(makeRow({ id: 201, name: 'Alpha Hill', slug: 'alpha-hill', category: 'Hills', is_offbeat: 0, is_popular: 1 }));
    const b = normalizeDestinationRecord(makeRow({ id: 202, name: 'Beta Hill', slug: 'beta-hill', category: 'Hills', is_offbeat: 1, is_popular: 0 }));

    const prefs = validateMatchPreferences({ interests: ['mountains-hills'], preferOffbeat: true }).preferences;
    const run1 = matchDestinations([a, b], prefs);
    const run2 = matchDestinations([b, a], prefs);
    assert.deepEqual(run1.results.map((r) => r.id), [202, 201]);
    assert.deepEqual(run2.results.map((r) => r.id), [202, 201]);
  });

  test('5. HTTP API contract: GET /api/recommendations/facets, POST /api/recommendations/match, minimal SQL without geo gate', async () => {
    const placeSrc = fs.readFileSync(path.join(__dirname, '../src/models/Place.js'), 'utf8');
    const methodBlock = placeSrc.slice(placeSrc.indexOf('static async getRecommendationCandidates'));
    assert.equal(/SELECT p\.\*/.test(methodBlock), false);
    assert.equal(/verified_pin|verified_entrance|latitude|longitude/.test(methodBlock), false);
    assert.match(methodBlock, /PUBLIC_VISITABLE_STATUSES/);

    PlaceModel.getRecommendationCandidates = async () => [
      makeRow({
        id: 501,
        name: 'Future District Waterfall',
        slug: 'future-district-waterfall',
        state_id: 99,
        state_name: 'Meghalaya',
        state_slug: 'meghalaya',
        district_id: 999,
        district_name: 'East Khasi Hills',
        district_slug: 'east-khasi-hills',
        category: 'Waterfall',
        best_time_to_visit: 'June to September',
        visitor_info_json: JSON.stringify({ entryFeeStatus: 'confirmed_free', recommendedDuration: '1–3 Hours' }),
        // Geo-independent: no latitude/longitude or verified_pin required!
        latitude: null,
        longitude: null,
        map_verification_status: 'map_search_only'
      }),
      makeRow({
        id: 502,
        name: 'Unmapped Future Site',
        slug: 'unmapped-future-site',
        category: 'Astral Observatory Alpha',
        best_time_to_visit: null,
        visitor_info_json: null,
        accessibility_details_json: null,
        physical_accessibility: 'unknown'
      })
    ];

    const facetsRes = await request(app).get('/api/recommendations/facets');
    assert.equal(facetsRes.status, 200);
    assert.equal(facetsRes.body.success, true);
    assert.equal(facetsRes.body.data.totalEligibleDestinations, 2);
    assert.equal(facetsRes.body.data.wholeTripBudgetAvailability.available, false);
    assert.ok(facetsRes.body.data.availableStates.some((s) => s.slug === 'meghalaya'));
    assert.equal(facetsRes.body.data.metadataCoverage.interestsUnmapped, 1);

    const badRes = await request(app)
      .post('/api/recommendations/match')
      .send({ budget: 'cheap' });
    assert.equal(badRes.status, 400);
    assert.equal(badRes.body.success, false);
    assert.equal(badRes.headers['cache-control'], 'no-store');

    const matchRes = await request(app)
      .post('/api/recommendations/match')
      .send({ interests: ['waterfalls-lakes'], seasons: ['monsoon'], entryFee: 'free' });
    assert.equal(matchRes.status, 200);
    assert.equal(matchRes.body.success, true);
    assert.equal(matchRes.headers['cache-control'], 'no-store');
    assert.equal(matchRes.body.data.pagination.totalCount, 1);
    assert.equal(matchRes.body.data.results[0].id, 501);
    assert.equal(
      matchRes.body.data.results[0].canonicalUrl,
      '/states/meghalaya/east-khasi-hills/places/future-district-waterfall'
    );
  });

  test('6. Cache invalidation refreshes both catalog and facets through real CIMS & CTDMS tag contracts', async () => {
    readCache.setEnabled(true);
    let callCount = 0;
    PlaceModel.getRecommendationCandidates = async () => {
      callCount += 1;
      return [
        makeRow({ id: 700 + callCount, name: `Spot V${callCount}`, slug: `spot-v${callCount}`, category: 'Waterfall' })
      ];
    };

    const r1 = await request(app).get('/api/recommendations/facets');
    assert.equal(r1.status, 200);
    assert.equal(r1.headers['x-cache'], 'MISS');
    assert.equal(callCount, 1);

    const r2 = await request(app).get('/api/recommendations/facets');
    assert.equal(r2.headers['x-cache'], 'HIT');
    assert.equal(callCount, 1);

    // Real CIMS invalidation tag set
    const cimsTags = buildEntityInvalidationTags({
      entityType: 'tourist_place',
      stateSlug: 'west-bengal',
      districtSlug: 'darjeeling',
      placeId: 701,
      placeSlug: 'spot-v1'
    });
    assert.ok(cimsTags.includes('places_list'));
    readCache.invalidateTags(cimsTags);

    const r3 = await request(app).get('/api/recommendations/facets');
    assert.equal(r3.headers['x-cache'], 'MISS');
    assert.equal(callCount, 2);

    // Real CTDMS handoff event -> InvalidationConsumer.buildTagsFromEvent
    const handoffEvent = buildInvalidationHandoffEvent({
      targetDatabase: 'explore_india',
      planHash: 'test-hash-001',
      stateSlug: 'west-bengal',
      districtSlug: 'purulia',
      affectedPlaceIds: [702],
      affectedPlaceSlugs: ['spot-v2']
    });
    const consumer = new CtdmsInvalidationConsumer({ cache: readCache });
    const ctdmsTags = consumer.buildTagsFromEvent(handoffEvent);
    assert.ok(ctdmsTags.includes('places_list'));
    readCache.invalidateTags(ctdmsTags);

    const r4 = await request(app).get('/api/recommendations/facets');
    assert.equal(r4.headers['x-cache'], 'MISS');
    assert.equal(callCount, 3);
  });

  test('7. Scalability check on 5,000 mocked destinations stays fast and deterministic', () => {
    const categories = ['Scenic Attraction', 'Waterfall', 'Heritage Fort', 'Buddhist Monastery', 'Tea Estate', 'Beaches & Coastline'];
    const bestTimes = ['October to March', 'March to May', 'June to September', 'Year-round', null];
    const paces = ['easy', 'moderate', 'difficult', 'unknown'];

    const t0 = performance.now();
    const dataset = [];
    for (let i = 1; i <= 5000; i += 1) {
      dataset.push(
        normalizeDestinationRecord(
          makeRow({
            id: i,
            name: `Destination ${i}`,
            slug: `destination-${i}`,
            state_id: (i % 28) + 1,
            state_name: `State ${(i % 28) + 1}`,
            state_slug: `state-${(i % 28) + 1}`,
            district_id: (i % 200) + 1,
            district_name: `District ${(i % 200) + 1}`,
            district_slug: `district-${(i % 200) + 1}`,
            category: categories[i % categories.length],
            best_time_to_visit: bestTimes[i % bestTimes.length],
            physical_accessibility: paces[i % paces.length],
            is_offbeat: i % 5 === 0 ? 1 : 0,
            is_top_rated: i % 7 === 0 ? 1 : 0
          })
        )
      );
    }
    const tNorm = performance.now();

    const prefs = validateMatchPreferences({
      interests: ['waterfalls-lakes', 'heritage-history'],
      seasons: ['winter', 'autumn'],
      familyFriendly: true,
      pace: ['easy', 'moderate'],
      entryFee: 'free',
      limit: 24
    }).preferences;

    const facets = buildRecommendationFacets(dataset);
    const out1 = matchDestinations(dataset, prefs);
    const tMatch = performance.now();
    const out2 = matchDestinations(dataset, prefs);

    assert.equal(facets.totalEligibleDestinations, 5000);
    assert.equal(out1.results.length, 24);
    assert.deepEqual(
      out1.results.map((r) => r.id),
      out2.results.map((r) => r.id)
    );
    assert.ok(tMatch - t0 < 2000, `5,000-spot pipeline exceeded 2s: ${(tMatch - t0).toFixed(1)}ms`);

    const heapMb = (process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1);
    console.log(
      `[Scalability 5000] normalize=${(tNorm - t0).toFixed(1)}ms facets+match=${(tMatch - tNorm).toFixed(1)}ms heapUsed=${heapMb}MB totalMatches=${out1.pagination.totalCount}`
    );
  });
});
