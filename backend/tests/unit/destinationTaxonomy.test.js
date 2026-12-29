import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROVENANCE_STATES,
  normalizeInterests,
  normalizeSeason,
  normalizePace,
  normalizeTravelSuitability,
  normalizeDuration,
  normalizeEntryFee,
  normalizeDiscoveryFlags,
  normalizeAdvisories,
  resolveCanonicalDestinationUrl,
  normalizeDestinationRecord
} from '../../src/services/destinationTaxonomy.js';

describe('Destination Taxonomy Normalizer (Phase 2 Step B)', () => {
  test('1. Normalizes primary and secondary categories deterministically with deduplication and spelling variants', () => {
    const res = normalizeInterests('Dam & Offbeat Lake', ['Geoheritage', 'Ecotourism', 'View Point', 'Lake & Reservoir']);
    assert.deepEqual(res.values, ['nature-scenic', 'waterfalls-lakes', 'wildlife-eco']);
    assert.equal(res.completeness, 'complete');
    assert.equal(res.state, PROVENANCE_STATES.DERIVED);
    assert.equal(res.source, 'category+secondary_categories');
    assert.deepEqual(res.unmappedValues, []);
  });

  test('2. Ignores editorial/regional qualifiers without marking them as unmapped errors', () => {
    const res = normalizeInterests('Scenic Attraction', ['Offbeat Darjeeling', 'Top Rated Darjeeling', 'Offbeat', 'Informational Only']);
    assert.deepEqual(res.values, ['nature-scenic']);
    assert.equal(res.completeness, 'complete');
    assert.deepEqual(res.unmappedValues, []);
    assert.ok(res.ignoredQualifiers.includes('offbeat darjeeling'));
    assert.ok(res.ignoredQualifiers.includes('top rated darjeeling'));
  });

  test('3. Keeps genuinely unknown raw categories unmapped and flags partial completeness honestly', () => {
    const unmappedOnly = normalizeInterests('Passenger Cable Car', []);
    assert.deepEqual(unmappedOnly.values, []);
    assert.equal(unmappedOnly.state, PROVENANCE_STATES.UNKNOWN);
    assert.equal(unmappedOnly.completeness, 'unmapped');
    assert.deepEqual(unmappedOnly.unmappedValues, ['passenger cable car']);

    const partial = normalizeInterests('Heritage & Quantum Pavilion', []);
    assert.deepEqual(partial.values, ['heritage-history']);
    assert.equal(partial.completeness, 'partial');
    assert.deepEqual(partial.unmappedValues, ['quantum pavilion']);
  });

  test('4. Does not misclassify National Park / Zoological Park / Eco Park as urban-leisure', () => {
    assert.equal(normalizeInterests('Protected National Park').values.includes('urban-leisure'), false);
    assert.equal(normalizeInterests('Zoological Park & Conservation Centre').values.includes('urban-leisure'), false);
    assert.equal(normalizeInterests('Wildlife & Eco Park').values.includes('urban-leisure'), false);
    assert.equal(normalizeInterests('Town Park').values.includes('urban-leisure'), true);
    assert.equal(normalizeInterests('Castle Amusement & Water Park').values.includes('urban-leisure'), true);
  });

  test('5. Parses season ranges, year-crossing windows, year-round, caveats, and ambiguous strings', () => {
    const octMar = normalizeSeason('October to March (Palash blooms Feb–Mar)');
    assert.equal(octMar.state, PROVENANCE_STATES.DERIVED);
    assert.deepEqual(octMar.months, [1, 2, 3, 10, 11, 12]);
    assert.deepEqual(octMar.values, ['winter', 'spring', 'autumn']);
    assert.equal(octMar.isYearRound, false);

    const decFeb = normalizeSeason('December to February');
    assert.deepEqual(decFeb.months, [1, 2, 12]);
    assert.deepEqual(decFeb.values, ['winter']);

    const split = normalizeSeason('March to May, October to December');
    assert.deepEqual(split.months, [3, 4, 5, 10, 11, 12]);
    assert.deepEqual(split.values, ['winter', 'spring', 'summer', 'autumn']);

    const yr = normalizeSeason('Year-round (best Oct–May)');
    assert.equal(yr.isYearRound, true);
    assert.equal(yr.months.length, 12);
    assert.ok(yr.values.includes('year-round'));

    const caveat = normalizeSeason('September to February (avoid heavy downpours)');
    assert.deepEqual(caveat.months, [1, 2, 9, 10, 11, 12]);

    const ambiguous = normalizeSeason('Maha Shivaratri festival days only');
    assert.equal(ambiguous.state, PROVENANCE_STATES.UNKNOWN);
    assert.deepEqual(ambiguous.values, []);
    assert.equal(ambiguous.monthBitmap, 0);

    const empty = normalizeSeason('');
    assert.equal(empty.state, PROVENANCE_STATES.UNKNOWN);
  });

  test('6. Normalizes pace, family/senior suitability nuances, and separates wheelchair accessibility', () => {
    assert.deepEqual(normalizePace('easy'), {
      value: 'easy',
      state: PROVENANCE_STATES.VERIFIED,
      source: 'physical_accessibility',
      rawValue: 'easy'
    });
    assert.equal(normalizePace('unknown').state, PROVENANCE_STATES.UNKNOWN);

    const suit = normalizeTravelSuitability({
      familySuitability: 'suitable_with_supervision',
      seniorSuitability: 'challenging_stairs',
      wheelchairAccessible: 'no'
    });
    assert.equal(suit.family.value, 'suitable_with_precautions');
    assert.equal(suit.family.state, PROVENANCE_STATES.DERIVED);
    assert.equal(suit.senior.value, 'conditionally_suitable');
    assert.equal(suit.senior.state, PROVENANCE_STATES.DERIVED);
    assert.equal(suit.accessibility.wheelchairAccessible, 'not_accessible');
    assert.equal(suit.accessibility.state, PROVENANCE_STATES.DERIVED);
    assert.equal('solo' in suit, false);
    assert.equal('romantic' in suit, false);

    const verifiedNeg = normalizeTravelSuitability({
      familySuitability: 'not_recommended',
      seniorSuitability: 'some_unmapped_value'
    });
    assert.equal(verifiedNeg.family.value, 'not_recommended');
    assert.equal(verifiedNeg.family.state, PROVENANCE_STATES.VERIFIED);
    assert.equal(verifiedNeg.senior.value, 'unknown');
    assert.equal(verifiedNeg.senior.state, PROVENANCE_STATES.UNKNOWN);
  });

  test('7. Normalizes recommended durations and preserves ambiguous mixed values as unknown', () => {
    assert.equal(normalizeDuration('30–45 minutes').value, 'quick-stop');
    assert.equal(normalizeDuration('45–60 minutes').value, 'quick-stop');
    assert.equal(normalizeDuration('1–3 Hours').value, 'half-day');
    assert.equal(normalizeDuration('1.5–2 hours including step climb').value, 'half-day');
    assert.equal(normalizeDuration('5–7 hours').value, 'full-day');
    assert.equal(normalizeDuration('1–4 Days (trek circuit)').value, 'multi-day');
    assert.equal(normalizeDuration('1–2 days to cover full circuit').value, 'multi-day');

    const ambiguous = normalizeDuration('2–3 hours or overnight eco-stay');
    assert.equal(ambiguous.value, 'unknown');
    assert.equal(ambiguous.state, PROVENANCE_STATES.UNKNOWN);
    assert.equal(ambiguous.rawValue, '2–3 hours or overnight eco-stay');
  });

  test('8. Normalizes entryFee independently of whole-trip budget and preserves discovery/advisories', () => {
    assert.equal(normalizeEntryFee('confirmed_free').value, 'free');
    assert.equal(normalizeEntryFee('confirmed_free').state, PROVENANCE_STATES.VERIFIED);
    assert.equal(normalizeEntryFee('confirmed_paid').value, 'paid');
    assert.equal(normalizeEntryFee('unconfirmed').value, 'unknown');
    assert.equal(normalizeEntryFee('unconfirmed').rawStatus, 'unconfirmed');
    assert.equal(normalizeEntryFee(null).value, 'unknown');

    const disc = normalizeDiscoveryFlags({ is_popular: 1, is_top_rated: 0, is_offbeat: 1 });
    assert.deepEqual(disc.values, ['popular', 'offbeat']);
    assert.equal(disc.isTopRated, false);

    const adv = normalizeAdvisories({
      publication_status: 'publishable_with_advisory',
      public_access_status: 'permission_required',
      travel_advisory_status: 'significant_hazards',
      safety_notes: 'Forest checkpost permit mandatory.'
    });
    assert.equal(adv.items.length, 2);
    assert.equal(adv.items[0].code, 'permission_required');
    assert.equal(adv.items[1].code, 'significant_hazards');

    const url = resolveCanonicalDestinationUrl('West-Bengal', 'Darjeeling', 'Tiger-Hill');
    assert.equal(url, '/states/west-bengal/darjeeling/places/tiger-hill');

    const fullRec = normalizeDestinationRecord({
      id: 20,
      name: 'Tiger Hill',
      slug: 'tiger-hill',
      state_id: 1,
      state_name: 'West Bengal',
      state_slug: 'west-bengal',
      district_id: 10,
      district_name: 'Darjeeling',
      district_slug: 'darjeeling',
      category: 'Viewpoint & Mountain Sunrise',
      description: 'Sunrise viewpoint.',
      best_time_to_visit: 'October to December, March to May',
      publication_status: 'publishable_with_advisory',
      public_access_status: 'permission_required',
      travel_advisory_status: 'precautions_required',
      physical_accessibility: 'moderate',
      visitor_info_json: { entryFeeStatus: 'confirmed_paid', recommendedDuration: '1–3 Hours' },
      accessibility_details_json: { familySuitability: 'suitable_with_precautions', seniorSuitability: 'suitable_with_precautions' },
      is_popular: 1,
      is_top_rated: 1,
      is_offbeat: 0
    });
    assert.equal(fullRec.taxonomy.tripBudget.available, false);
    assert.equal(fullRec.taxonomy.tripBudget.state, PROVENANCE_STATES.NOT_APPLICABLE);
    assert.equal(fullRec.canonicalUrl, '/states/west-bengal/darjeeling/places/tiger-hill');
  });
});
