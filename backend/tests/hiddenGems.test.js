import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  HIDDEN_GEMS_MAX_LIMIT,
  DESTINATION_PLACEHOLDER_PATH,
  sanitizePublicSources,
  isEligibleHiddenGemRow,
  normalizeHiddenGemRecord,
  buildHiddenGemsCatalog,
  parseHiddenGemsQuery,
  filterHiddenGems,
  paginateHiddenGems,
  buildHiddenGemsFacets
} from '../src/services/hiddenGemsService.js';
import { INTEREST_OPTIONS, SEASON_OPTIONS } from '../src/services/destinationTaxonomy.js';
import { BoundedReadCache, CACHE_KEYS } from '../src/cache/readCache.js';
import { HIDDEN_GEMS_CACHE_TAGS } from '../src/controllers/hiddenGemsController.js';
import { RECOMMENDATION_CACHE_TAGS } from '../src/controllers/recommendationController.js';

function makeRow(overrides = {}) {
  return {
    id: 1001,
    state_id: 28,
    district_id: 20,
    state_name: 'West Bengal',
    state_slug: 'west-bengal',
    district_name: 'Darjeeling',
    district_slug: 'darjeeling',
    name: 'Test Meadow Ridge',
    slug: 'test-meadow-ridge',
    category: 'Offbeat Hill Village',
    secondary_categories: JSON.stringify(['Nature Viewpoint', 'Tea Estate']),
    location: 'Darjeeling Hills',
    nearest_town_village: 'Kurseong',
    description: 'A quiet hillside settlement overlooking terraced valleys and forested slopes.',
    about_text: 'Known for terraced paths and rural views.',
    highlights: 'Panoramic ridge walk, heritage tea garden proximity',
    cultural_natural_significance: 'Small agrarian hamlet bordering older tea estates.',
    things_to_do: JSON.stringify(['Walk along the ridge trail', 'Visit nearby tea slopes']),
    nearby_attractions_json: JSON.stringify([]),
    best_time_to_visit: 'October to May',
    publication_status: 'publishable',
    public_access_status: 'open',
    travel_advisory_status: 'none_identified',
    physical_accessibility: 'easy',
    safety_notes: null,
    decision_reason: 'INTERNAL REVIEW RATIONALE: must never appear in public output',
    visitor_info_json: JSON.stringify({
      recommendedDuration: '2–3 hours',
      entryFeeStatus: 'confirmed_free',
      openingHours: 'Sunrise to sunset',
      openingHoursConfirmed: true,
      requiredPermissions: null,
      seasonalRestrictions: null,
      internalReviewerSecret: 'DO_NOT_LEAK'
    }),
    accessibility_details_json: JSON.stringify({
      familySuitability: 'suitable',
      seniorSuitability: 'suitable_with_precautions',
      wheelchairAccessible: 'limited',
      internalFlag: 'DO_NOT_LEAK'
    }),
    is_popular: 0,
    is_offbeat: 1,
    is_top_rated: 0,
    local_image_url: null,
    online_image_id: 501,
    online_image_url: 'https://upload.wikimedia.org/wikipedia/commons/sample.jpg',
    online_thumbnail_url: 'https://upload.wikimedia.org/wikipedia/commons/sample-thumb.jpg',
    image_provider: 'wikimedia',
    image_photographer: 'Sample Author',
    image_license: 'CC BY-SA 4.0',
    image_license_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    image_attribution: 'Sample by Sample Author (CC BY-SA 4.0)',
    image_source_url: 'https://commons.wikimedia.org/wiki/File:Sample.jpg',
    ...overrides
  };
}

function makeSource(placeId, overrides = {}) {
  return {
    id: 1,
    place_id: placeId,
    source_title: 'Official Tourism Directory',
    source_url: 'https://example.gov.in/tourism',
    publisher: 'State Tourism Department',
    source_type: 'official_government',
    publication_date: '2026-01-01',
    accessed_at: '2026-12-06',
    last_verified_at: '2026-12-06',
    supported_fields_json: JSON.stringify(['description']),
    limitations: 'INTERNAL WORKSTATION NOTE: Direct HTTP fetch failed due to TLS',
    ...overrides
  };
}

describe('Hidden Gems Phase 2 — Backend Service, Eligibility, Facets & Isolation', () => {
  let sampleCatalog;

  beforeEach(() => {
    const rawRows = [
      makeRow({ id: 1, name: 'Alpha Ridge', slug: 'alpha-ridge', category: 'Hill Village', secondary_categories: JSON.stringify(['Nature Viewpoint']), best_time_to_visit: 'October to May', nearby_attractions_json: JSON.stringify(['beta-monastery']) }),
      makeRow({ id: 2, name: 'Beta Monastery', slug: 'beta-monastery', category: 'Buddhist Monastery', secondary_categories: JSON.stringify(['Heritage']), best_time_to_visit: 'Year-round', public_access_status: 'permission_required', publication_status: 'publishable_with_advisory', visitor_info_json: JSON.stringify({ entryFeeStatus: 'unconfirmed', requiredPermissions: 'Prior monastery permission required' }) }),
      makeRow({ id: 3, name: 'Gamma Forest', slug: 'gamma-forest', district_id: 21, district_name: 'Purulia', district_slug: 'purulia', category: 'Eco Forest', secondary_categories: JSON.stringify(['Wildlife', 'Trek Trail']), best_time_to_visit: 'October to March (Palash blooms Feb–Mar)', physical_accessibility: 'moderate', publication_status: 'publishable_with_advisory', public_access_status: 'open', travel_advisory_status: 'precautions_required', safety_notes: 'Carry water on trail.', about_text: null, highlights: null, cultural_natural_significance: null, things_to_do: JSON.stringify([]), online_image_id: null, online_image_url: null }),
      makeRow({ id: 4, name: 'Delta Falls', slug: 'delta-falls', district_id: 21, district_name: 'Purulia', district_slug: 'purulia', category: 'Waterfall', secondary_categories: JSON.stringify(['Nature']), best_time_to_visit: 'July to September', physical_accessibility: 'difficult', publication_status: 'publishable_with_advisory', public_access_status: 'seasonal', travel_advisory_status: 'significant_hazards', safety_notes: 'Flash-flood risk during monsoon.', visitor_info_json: JSON.stringify({ entryFeeStatus: 'confirmed_paid', seasonalRestrictions: 'Closed during peak monsoon surges' }), online_image_id: null, online_image_url: null }),
      makeRow({ id: 5, name: 'Epsilon Craft Hamlet', slug: 'epsilon-craft', district_id: 21, district_name: 'Purulia', district_slug: 'purulia', category: 'Chhau Craft Village', secondary_categories: JSON.stringify(['Tribal Culture', 'Rural']), best_time_to_visit: 'October to March (Palash blooms Feb–Mar)', nearby_attractions_json: JSON.stringify(['conflict-81', 'info-206']) }),
      makeRow({ id: 6, name: 'Zeta Tea Estate', slug: 'zeta-tea', category: 'Tea Estate', secondary_categories: JSON.stringify(['Leisure Park']), best_time_to_visit: 'March to May' }),
      makeRow({ id: 7, name: 'Eta Coastal Test', slug: 'eta-coastal', state_id: 2, state_name: 'Andhra Pradesh', state_slug: 'andhra-pradesh', district_id: 50, district_name: 'Visakhapatnam', district_slug: 'visakhapatnam', category: 'Beach', secondary_categories: JSON.stringify([]), best_time_to_visit: 'November to February' }),
      makeRow({ id: 8, name: 'Theta Gateway', slug: 'theta-gateway', category: 'Singalila Gateway Town', secondary_categories: JSON.stringify(['Offbeat Darjeeling']), best_time_to_visit: 'October to May', nearby_attractions_json: JSON.stringify(['beta-monastery', 'conflict-81', 'info-206']) }),
      // Excluded rows (must NEVER enter catalog):
      makeRow({ id: 81, name: 'Muruguma Dam & Lake', slug: 'conflict-81', is_offbeat: 0, is_popular: 1, is_top_rated: 1, category: 'Dam & Offbeat Lake', badge: 'Offbeat' }),
      makeRow({ id: 177, name: 'Khairabera Dam', slug: 'conflict-177', is_offbeat: 0, is_popular: 1, is_top_rated: 1, category: 'Dam & Offbeat Lake' }),
      makeRow({ id: 178, name: 'Pakhi Pahar', slug: 'conflict-178', is_offbeat: 0, is_popular: 1, category: 'Offbeat Art Hill' }),
      makeRow({ id: 182, name: 'Mayur Pahar', slug: 'conflict-182', is_offbeat: 0, is_top_rated: 1, secondary_categories: JSON.stringify(['Offbeat']) }),
      makeRow({ id: 184, name: 'Deulghata', slug: 'conflict-184', is_offbeat: 0, badge: 'Offbeat Heritage' }),
      makeRow({ id: 186, name: 'Pakbirra', slug: 'conflict-186', is_offbeat: 0, badge: 'Offbeat' }),
      makeRow({ id: 187, name: 'Sita Kund', slug: 'conflict-187', is_offbeat: 0, badge: 'Offbeat' }),
      makeRow({ id: 206, name: 'Telkupi', slug: 'info-206', is_offbeat: 1, publication_status: 'informational_only', public_access_status: 'restricted', travel_advisory_status: 'significant_hazards' }),
      makeRow({ id: 215, name: 'Bhuigara Spring', slug: 'info-215', is_offbeat: 1, publication_status: 'informational_only', public_access_status: 'unconfirmed', travel_advisory_status: 'insufficient_info' }),
      makeRow({ id: 901, name: 'Pending Spot', slug: 'pending-spot', is_offbeat: 1, publication_status: 'pending_verification' }),
      makeRow({ id: 902, name: 'Rejected Spot', slug: 'rejected-spot', is_offbeat: 1, publication_status: 'rejected_merged' })
    ];
    const sources = [
      makeSource(1),
      makeSource(2, { source_url: 'javascript:alert(1)' }),
      makeSource(4, { id: 4, source_title: 'District Advisory Portal' })
    ];
    sampleCatalog = buildHiddenGemsCatalog(rawRows, sources);
  });

  test('Enforces strict is_offbeat = 1 and public publication_status allow-list; excludes all 7 Purulia conflicts and non-public rows', () => {
    const ids = sampleCatalog.map((i) => i.id).sort((a, b) => a - b);
    assert.deepEqual(ids, [1, 2, 3, 4, 5, 6, 7, 8]);
    for (const conflictId of [81, 177, 178, 182, 184, 186, 187, 206, 215, 901, 902]) {
      assert.equal(ids.includes(conflictId), false, `Excluded ID ${conflictId} must never appear`);
    }
    assert.equal(isEligibleHiddenGemRow({ is_offbeat: 0, publication_status: 'publishable' }), false);
    assert.equal(isEligibleHiddenGemRow({ is_offbeat: 1, publication_status: 'informational_only' }), false);
    assert.equal(isEligibleHiddenGemRow({ is_offbeat: 1, publication_status: 'pending_verification' }), false);
    assert.equal(isEligibleHiddenGemRow({ is_offbeat: 1, publication_status: 'rejected_merged' }), false);
    assert.equal(isEligibleHiddenGemRow({ is_offbeat: 1, publication_status: 'publishable_with_advisory' }), true);
    assert.equal(isEligibleHiddenGemRow({ is_offbeat: 1, publication_status: '' }), false);
  });

  test('Sanitizes public response projection: excludes decision_reason, internal source limitations, unknown JSON keys, and unsafe URLs', () => {
    const alpha = sampleCatalog.find((i) => i.id === 1);
    const beta = sampleCatalog.find((i) => i.id === 2);

    assert.equal('decision_reason' in alpha, false);
    assert.equal('decisionReason' in alpha, false);
    assert.equal('internalReviewerSecret' in (alpha.visitorInfo || {}), false);
    assert.equal('internalFlag' in (alpha.accessibilityDetails || {}), false);
    assert.equal('_nearbySlugs' in alpha, false);

    assert.equal(alpha.sources.length, 1);
    assert.equal('limitations' in alpha.sources[0], false);
    assert.equal('supported_fields_json' in alpha.sources[0], false);
    assert.equal(alpha.sources[0].url, 'https://example.gov.in/tourism');
    assert.equal(alpha.sources[0].lastVerifiedAt, '2026-12-06');

    // javascript: URLs must be stripped to null
    assert.equal(beta.sources[0].url, null);
    assert.deepEqual(sanitizePublicSources([{ source_title: 'Bad', source_url: 'data:text/html,x', publisher: 'X' }])[0].url, null);
  });

  test('Preserves access status, advisories, entry-fee uncertainty, missing image fallback, and attribution metadata', () => {
    const beta = sampleCatalog.find((i) => i.id === 2);
    const gamma = sampleCatalog.find((i) => i.id === 3);
    const delta = sampleCatalog.find((i) => i.id === 4);

    assert.equal(beta.publicAccessStatus, 'permission_required');
    assert.equal(beta.entryFeeStatus, 'unconfirmed');
    assert.equal(beta.entryFee, 'unknown');
    assert.equal(beta.availability.entryFeeConfirmed, false);
    assert.ok(beta.advisories.some((a) => a.code === 'permission_required'));

    assert.equal(gamma.image.isPlaceholder, true);
    assert.equal(gamma.image.url, DESTINATION_PLACEHOLDER_PATH);
    assert.equal(gamma.image.hasActivePrimaryImage, false);
    assert.equal(gamma.availability.hasActivePrimaryImage, false);
    assert.equal(gamma.availability.hasHighlights, false);
    assert.equal(gamma.availability.hasAboutText, false);
    assert.equal(gamma.availability.hasSourceProvenance, false);

    assert.equal(delta.publicAccessStatus, 'seasonal');
    assert.equal(delta.travelAdvisoryStatus, 'significant_hazards');
    assert.ok(delta.advisories.some((a) => a.code === 'seasonal_access'));
    assert.ok(delta.advisories.some((a) => a.code === 'significant_hazards'));
    assert.equal(delta.entryFeeStatus, 'confirmed_paid');
    assert.equal(delta.availability.hasSafetyNotes, true);
    assert.equal(delta.image.visualRelevanceVerified, false);

    // Ambiguous/unconfirmed access must never claim verified open
    const unconfirmed = normalizeHiddenGemRecord(
      makeRow({ id: 50, public_access_status: 'unconfirmed', travel_advisory_status: 'insufficient_info' })
    );
    assert.equal(unconfirmed.publicAccessStatus, 'unconfirmed');
    assert.equal(unconfirmed.availability.accessStatusVerified, false);
  });

  test('Validates all 11 canonical interests, all 6 seasons, sorting rejection, array param rejection, and State/District rules', () => {
    for (const iOpt of INTEREST_OPTIONS) {
      const parsed = parseHiddenGemsQuery({ interests: iOpt.slug }, { catalog: sampleCatalog });
      assert.equal(parsed.valid, true, `Expected ${iOpt.slug} valid`);
    }
    for (const sOpt of SEASON_OPTIONS) {
      const parsed = parseHiddenGemsQuery({ season: sOpt.slug }, { catalog: sampleCatalog });
      assert.equal(parsed.valid, true, `Expected ${sOpt.slug} valid`);
    }

    // Deduplicates & sorts comma-separated interests
    const deduped = parseHiddenGemsQuery(
      { interests: 'wildlife-eco, nature-scenic, wildlife-eco' },
      { catalog: sampleCatalog }
    );
    assert.equal(deduped.valid, true);
    assert.deepEqual(deduped.filters.interests, ['nature-scenic', 'wildlife-eco']);

    // Invalid interest, season, sort, unknown param, array pollution
    assert.equal(parseHiddenGemsQuery({ interests: 'not-real' }, { catalog: sampleCatalog }).valid, false);
    assert.equal(parseHiddenGemsQuery({ season: 'freezing' }, { catalog: sampleCatalog }).valid, false);
    assert.equal(parseHiddenGemsQuery({ sort: 'popular' }, { catalog: sampleCatalog }).valid, false);
    assert.equal(parseHiddenGemsQuery({ foo: 'bar' }, { catalog: sampleCatalog }).valid, false);
    assert.equal(parseHiddenGemsQuery({ state: ['west-bengal', 'other'] }, { catalog: sampleCatalog }).valid, false);

    // District without State rejected
    assert.equal(parseHiddenGemsQuery({ district: 'purulia' }, { catalog: sampleCatalog }).valid, false);
    // District belonging to wrong State rejected
    assert.equal(
      parseHiddenGemsQuery({ state: 'andhra-pradesh', district: 'purulia' }, { catalog: sampleCatalog }).valid,
      false
    );
    // Unknown State rejected unless confirmed existing outside catalog
    assert.equal(parseHiddenGemsQuery({ state: 'atlantis' }, { catalog: sampleCatalog }).valid, false);
    assert.equal(
      parseHiddenGemsQuery(
        { state: 'kerala' },
        { catalog: sampleCatalog, knownStateExists: (s) => s === 'kerala' }
      ).valid,
      true
    );
    // Valid State/District combo accepted
    assert.equal(
      parseHiddenGemsQuery({ state: 'west-bengal', district: 'purulia' }, { catalog: sampleCatalog }).valid,
      true
    );
  });

  test('Applies OR within interests and AND across Interest, State, District, and Season', () => {
    // OR across two interests
    const orRes = filterHiddenGems(sampleCatalog, {
      interests: ['waterfalls-lakes', 'beaches-coast']
    });
    assert.deepEqual(orRes.map((i) => i.slug).sort(), ['delta-falls', 'eta-coastal']);

    // Combined AND across dimensions
    const combined = filterHiddenGems(sampleCatalog, {
      interests: ['wildlife-eco', 'waterfalls-lakes'],
      state: 'west-bengal',
      district: 'purulia',
      season: 'winter'
    });
    assert.deepEqual(combined.map((i) => i.slug), ['gamma-forest']);

    // Empty result for valid non-matching combo (does not silently drop filters)
    const empty = filterHiddenGems(sampleCatalog, {
      interests: ['beaches-coast'],
      state: 'west-bengal'
    });
    assert.equal(empty.length, 0);
  });

  test('Computes exact contextual facets without self-filtering alternative choices and tracks accessibility counts accurately', () => {
    const facets = buildHiddenGemsFacets(sampleCatalog, {
      interests: ['waterfalls-lakes'],
      state: 'west-bengal',
      district: 'purulia',
      season: 'monsoon'
    });

    assert.equal(facets.totalEligible, 8);
    assert.equal(facets.matchedCount, 1);
    assert.deepEqual(facets.accessibilitySummary, { easy: 6, moderate: 1, difficult: 1, unknown: 0 });
    assert.equal(facets.meta.featuredSectionDeferred, true);
    assert.equal(facets.meta.imageVisualRelevanceVerified, false);

    // State facet omits state/district, keeping Andhra Pradesh visible? Wait: season='monsoon' filters to monsoon places!
    // In sampleCatalog only delta-falls (Purulia) matches monsoon + waterfalls-lakes, so WB = 1, AP = 0
    assert.equal(facets.states.find((s) => s.slug === 'west-bengal').count, 1);
    assert.equal(facets.states.find((s) => s.slug === 'andhra-pradesh').count, 0);

    // Global facets show multi-label interest availability (sum can exceed unique total)
    const globalFacets = buildHiddenGemsFacets(sampleCatalog, {});
    const interestSum = globalFacets.interests.reduce((acc, o) => acc + o.count, 0);
    assert.ok(interestSum > globalFacets.totalEligible);
    assert.equal(globalFacets.districts.length, 0, 'Districts remain empty when no State selected');
    assert.equal(globalFacets.populatedRegions.length, 2);

    // Selecting State reveals dependent Districts even when District filter is active
    const wbFacets = buildHiddenGemsFacets(sampleCatalog, { state: 'west-bengal', district: 'purulia' });
    assert.deepEqual(wbFacets.districts.map((d) => d.slug).sort(), ['darjeeling', 'purulia']);
  });

  test('Enforces pagination max limit of 60, rejects limit=all, preserves stability with no duplicates across pages', () => {
    assert.equal(parseHiddenGemsQuery({ limit: 'all' }, { catalog: sampleCatalog }).valid, false);
    assert.equal(parseHiddenGemsQuery({ limit: String(HIDDEN_GEMS_MAX_LIMIT + 1) }, { catalog: sampleCatalog }).valid, false);
    assert.equal(parseHiddenGemsQuery({ limit: '0' }, { catalog: sampleCatalog }).valid, false);
    assert.equal(parseHiddenGemsQuery({ page: '0' }, { catalog: sampleCatalog }).valid, false);
    assert.equal(parseHiddenGemsQuery({ page: 'abc' }, { catalog: sampleCatalog }).valid, false);

    const p1 = paginateHiddenGems(sampleCatalog, { enabled: true, page: 1, limit: 3, limitAll: false });
    const p2 = paginateHiddenGems(sampleCatalog, { enabled: true, page: 2, limit: 3, limitAll: false });
    const p3 = paginateHiddenGems(sampleCatalog, { enabled: true, page: 3, limit: 3, limitAll: false });
    const p4 = paginateHiddenGems(sampleCatalog, { enabled: true, page: 4, limit: 3, limitAll: false });

    assert.equal(p1.pagination.totalCount, 8);
    assert.equal(p1.pagination.totalPages, 3);
    assert.equal(p1.pagination.hasMore, true);
    assert.equal(p3.pagination.hasMore, false);
    assert.equal(p4.items.length, 0);

    const allIds = [...p1.items, ...p2.items, ...p3.items].map((i) => i.id);
    assert.equal(allIds.length, 8);
    assert.equal(new Set(allIds).size, 8);
  });

  test('Computes deterministic, eligible-only related destinations without linking excluded IDs', () => {
    const epsilon = sampleCatalog.find((i) => i.id === 5);
    assert.ok(epsilon.relatedDestinations.every((r) => ![81, 206].includes(r.id)));
    assert.ok(epsilon.relatedDestinations.every((r) => r.id !== 5));
    const alpha = sampleCatalog.find((i) => i.id === 1);
    assert.ok(alpha.relatedDestinations.length <= 3);
    assert.ok(alpha.relatedDestinations.every((r) => r.id !== 1));
    assert.ok(alpha.relatedDestinations.some((r) => r.reasonCode === 'same-state-interest'));
    // Priority 3: eligible nearby slug resolves cleanly while excluded conflict/info IDs are omitted
    const theta = sampleCatalog.find((i) => i.id === 8);
    assert.deepEqual(
      theta.relatedDestinations.map((r) => [r.slug, r.reasonCode]),
      [['beta-monastery', 'nearby-eligible']]
    );
  });

  test('Isolates cache keys across filters/pages and avoids invalidating Perfect Match tags', () => {
    const cache = new BoundedReadCache({ enabled: true });
    const k1 = CACHE_KEYS.hiddenGemsList({ interests: ['nature-scenic'], state: 'west-bengal', page: 1, limit: 12 });
    const k2 = CACHE_KEYS.hiddenGemsList({ interests: ['nature-scenic'], state: 'west-bengal', page: 2, limit: 12 });
    const kf1 = CACHE_KEYS.hiddenGemsFacets({ state: 'west-bengal' });
    const kf2 = CACHE_KEYS.hiddenGemsFacets({ state: 'west-bengal', district: 'purulia' });
    const pmKey = CACHE_KEYS.recommendationFacets();

    assert.notEqual(k1, k2);
    assert.notEqual(kf1, kf2);
    assert.equal(HIDDEN_GEMS_CACHE_TAGS.includes('recommendations'), false);
    assert.equal(RECOMMENDATION_CACHE_TAGS.includes('hidden_gems'), false);

    cache.set(k1, { page: 1 }, { tags: [...HIDDEN_GEMS_CACHE_TAGS] });
    cache.set(pmKey, { pm: true }, { tags: [...RECOMMENDATION_CACHE_TAGS] });

    // Invalidating hidden_gems clears Hidden Gems without touching Perfect Match
    cache.invalidateTags(['hidden_gems']);
    assert.equal(cache.get(k1), null);
    assert.deepEqual(cache.get(pmKey).value, { pm: true });
  });
});
