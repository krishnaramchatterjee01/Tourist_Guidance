import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  isVerifiedDisplayText,
  extractVisitorInfoItems,
  buildGoogleMapsDestinationUrl,
  extractTravelAndSafetyData,
  extractTransportItems,
  formatHotelCards,
  dedupeNearbyAttractions
} from '../src/utils/spotDetailViewModel.js';
import { applyPhase1ReferencePreview } from '../src/data/puruliaReferencePreview.js';

describe('SpotDetail ViewModel & Verification Policy Suite', () => {
  test('Rejects all unverified placeholder messages from public display', () => {
    for (const bad of [
      'Not confirmed',
      'Opening hours not confirmed.',
      'Entry fee not confirmed.',
      'Unknown (unverified)',
      'Information unavailable',
      'Verification pending',
      'Contact authorities for confirmation',
      'Visitor accessibility not confirmed',
      'Verify locally',
      '',
      null
    ]) {
      assert.equal(isVerifiedDisplayText(bad), false, `Expected '${bad}' to be rejected`);
    }
    assert.equal(isVerifiedDisplayText('October to March (Palash blooms Feb–Mar)'), true);
  });

  test('Visitor Information hides unverified fields, never guesses Free Entry or 24h hours, and hides section when empty', () => {
    const emptySpot = {
      name: 'Empty Spot',
      bestTime: null,
      visitorInfo: {
        openingHours: 'Opening hours not confirmed.',
        openingHoursConfirmed: false,
        entryFeeStatus: 'unconfirmed',
        entryFeeText: 'Entry fee not confirmed.',
        parkingConfirmed: false,
        parkingFeeText: 'Not confirmed'
      }
    };
    assert.deepEqual(extractVisitorInfoItems(emptySpot), []);

    const partialSpot = {
      name: 'Ayodhya Hills (Ajodhya Hills)',
      bestTime: 'October to March (Palash blooms Feb–Mar)',
      visitorInfo: {
        openingHoursConfirmed: false,
        openingHours: null,
        entryFeeStatus: 'confirmed_free',
        entryFeeText: 'Free Entry (open plateau roads and viewpoints)',
        parkingConfirmed: false,
        parkingFeeText: 'Not confirmed',
        recommendedDuration: '1–2 Days'
      }
    };
    const items = extractVisitorInfoItems(partialSpot);
    assert.deepEqual(
      items.map((i) => i.key),
      ['entryFee', 'bestTime', 'recommendedDuration']
    );
    assert.equal(items.find((i) => i.key === 'entryFee').value, 'Free Entry (open plateau roads and viewpoints)');
  });

  test('Google Maps destination builder prefers verified coordinates and falls back cleanly when missing', () => {
    const verifiedSpot = {
      name: 'Ayodhya Hills (Ajodhya Hills)',
      latitude: 23.19818,
      longitude: 86.0956,
      mapVerificationStatus: 'verified_pin'
    };
    assert.equal(
      buildGoogleMapsDestinationUrl(verifiedSpot, 'Purulia', 'West Bengal'),
      'https://www.google.com/maps/search/?api=1&query=23.19818,86.0956'
    );

    const noCoordSpot = {
      name: 'Joychandi Pahar',
      latitude: null,
      longitude: null,
      mapQuery: 'Joychandi+Pahar+Purulia+West+Bengal',
      mapVerificationStatus: 'map_search_only'
    };
    assert.equal(
      buildGoogleMapsDestinationUrl(noCoordSpot, 'Purulia', 'West Bengal'),
      'https://www.google.com/maps/search/?api=1&query=Joychandi%20Pahar%20Purulia%20West%20Bengal'
    );
  });

  test('Travel & Safety hides empty/unknown records and exposes only verified advisories & access details', () => {
    const unverifiedSpot = {
      safetyNotes: 'Safety information not independently confirmed; verify local weather.',
      accessibilityDetails: {
        roadCondition: 'Not confirmed',
        vehicleSuitability: 'Unknown / verify locally',
        walkingRequirement: 'Not confirmed',
        wheelchairAccessible: 'unknown',
        familySuitability: 'unknown',
        seniorSuitability: 'unknown',
        mobileNetwork: 'Unknown'
      }
    };
    assert.equal(extractTravelAndSafetyData(unverifiedSpot), null);

    const verifiedSafety = extractTravelAndSafetyData({
      safetyNotes: 'Steep ghat bends; avoid forest drives after dark.',
      accessibilityDetails: {
        roadCondition: 'Paved hill road',
        wheelchairAccessible: 'unknown',
        familySuitability: 'suitable_with_precautions'
      }
    });
    assert.ok(verifiedSafety);
    assert.equal(verifiedSafety.advisoryNote, 'Steep ghat bends; avoid forest drives after dark.');
    assert.deepEqual(
      verifiedSafety.detailFields.map((f) => f.key),
      ['roadCondition', 'familySuitability']
    );
  });

  test('Hotel cards omit unverified images/ratings/distances and avoid zone fallback clutter', () => {
    assert.deepEqual(formatHotelCards([]), []);
    const cards = formatHotelCards([
      {
        sourceId: 'acc_test_1',
        name: 'Kushal Pally Resort',
        accommodationType: 'Luxury Hilltop Resort',
        address: 'Ajodhya Hill Top, Purulia',
        pincode: '723152',
        distanceNotes: '~3.3 km from central pin',
        officialWebsite: 'https://www.kushalpalli.in/',
        googleMapsUrl: 'https://maps.app.goo.gl/pu8wbsZzwR6dnUmx7',
        imageUrl: null,
        ratingValue: 4.5,
        ratingSource: null
      },
      {
        sourceId: 'acc_test_2',
        name: 'Maa Lakshi Homestay',
        accommodationType: 'Registered Rural Homestay',
        address: 'Ajodhya, Purulia',
        officialWebsite: 'https://purulia.gov.in/accommodation/',
        bookingUrl: null,
        googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=Maa%20Lakshi%20Homestay',
        imageUrl: '/images/destination-placeholder.svg'
      }
    ]);
    assert.equal(cards.length, 2);
    assert.equal(cards[0].imageUrl, null);
    assert.equal(cards[0].ratingText, null);
    assert.equal(cards[0].distanceText, '~3.3 km from central pin');
    assert.equal(cards[1].imageUrl, null);
    assert.equal(cards[1].officialWebsiteUrl, null);
  });

  test('Nearby attractions exclude active spot and deduplicate entries', () => {
    const nearby = dedupeNearbyAttractions(
      [
        { id: 78, name: 'Ayodhya Hills (Ajodhya Hills)', slug: 'ayodhya-hills-ajodhya-hills' },
        { id: 79, name: 'Garhpanchkot Ruins & Panchet Dam', slug: 'garhpanchkot-ruins-panchet-dam' },
        { id: 79, name: 'Garhpanchkot Ruins & Panchet Dam', slug: 'garhpanchkot-ruins-panchet-dam' },
        { id: 80, name: 'Joychandi Pahar', slug: 'joychandi-pahar' }
      ],
      { id: 78, slug: 'ayodhya-hills-ajodhya-hills' }
    );
    assert.deepEqual(
      nearby.map((n) => n.slug),
      ['garhpanchkot-ruins-panchet-dam', 'joychandi-pahar']
    );
  });

  test('Phase 1 Reference Preview enriches only Ayodhya Hills on unmigrated DB without altering other spots', () => {
    const rawOther = {
      place: { id: 80, slug: 'joychandi-pahar', name: 'Joychandi Pahar', bestTime: null },
      accommodations: []
    };
    assert.equal(applyPhase1ReferencePreview(rawOther).place.bestTime, null);

    const rawAyodhya = {
      place: {
        id: 78,
        slug: 'ayodhya-hills-ajodhya-hills',
        name: 'Ayodhya Hills (Ajodhya Hills)',
        bestTime: null,
        latitude: null,
        longitude: null,
        mapVerificationStatus: 'map_search_only'
      },
      accommodations: []
    };
    const enriched = applyPhase1ReferencePreview(rawAyodhya);
    assert.equal(enriched.place.bestTime, 'October to March (Palash blooms Feb–Mar)');
    assert.equal(enriched.place.mapVerificationStatus, 'verified_pin');
    assert.equal(
      buildGoogleMapsDestinationUrl(enriched.place, 'Purulia', 'West Bengal'),
      'https://www.google.com/maps/search/?api=1&query=23.19818,86.0956'
    );
    assert.equal(enriched.accommodations.length, 5);
    assert.equal(
      enriched.accommodations.filter((a) => Boolean(a.imageUrl)).length,
      3
    );
    assert.equal(
      enriched.accommodations.find((a) => a.sourceId === 'acc_maa_lakshi').imageUrl,
      null
    );
  });
});
