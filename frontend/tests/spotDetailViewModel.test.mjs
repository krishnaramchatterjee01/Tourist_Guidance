import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  isVerifiedDisplayText,
  extractVisitorInfoItems,
  buildGoogleMapsDestinationUrl,
  extractTravelAndSafetyData,
  extractTransportItems,
  formatHotelCards,
  isClosedOrUnverifiedAccommodation,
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

  test('Hollong and other closed, under-reconstruction, or unverified accommodations are excluded from active stays', () => {
    const hollongClosed = {
      sourceId: 'acc-apd-hollong-bungalow',
      name: 'Hollong Forest Bungalow (Jaldapara — Under Reconstruction)',
      accommodationType: 'Historic Forest Bungalow (Closed)',
      address: 'Jaldapara National Park, Alipurduar',
      operationalStatus: 'under_reconstruction',
      tariffRange: 'Closed — under post-2024 fire reconstruction (not accepting bookings)',
      verificationStatus: 'unverified',
      officialWebsite: 'https://wbtdcl.wbtourismgov.in/'
    };
    const verifiedStay = {
      sourceId: 'acc-apd-jaldapara-lodge',
      name: 'Jaldapara Tourist Lodge (Tilabari)',
      accommodationType: 'WBTDCL Government Lodge',
      address: 'Madarihat, Alipurduar',
      verificationStatus: 'verified',
      officialWebsite: 'https://wbtdcl.wbtourismgov.in/'
    };

    assert.equal(isClosedOrUnverifiedAccommodation(hollongClosed), true);
    assert.equal(isClosedOrUnverifiedAccommodation(verifiedStay), false);

    const cards = formatHotelCards([hollongClosed, verifiedStay]);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].id, 'acc-apd-jaldapara-lodge');

    // Also verifies search-only directions guard with directionsEnabled === false
    assert.equal(
      buildGoogleMapsDestinationUrl(
        {
          name: 'Mahakal Cave',
          latitude: 26.71,
          longitude: 89.62,
          mapVerificationStatus: 'verified_pin',
          directionsEnabled: false,
          mapQuery: 'Mahakal Cave Buxa Tiger Reserve Alipurduar'
        },
        'Alipurduar',
        'West Bengal'
      ),
      'https://www.google.com/maps/search/?api=1&query=Mahakal%20Cave%20Buxa%20Tiger%20Reserve%20Alipurduar'
    );
  });

  test('Visitor info renders verified entryFeeText, safely falls back to entryFeeNote, never leaks unconfirmed fees/hours, and renders approval workflow separately', () => {
    const bengalSafari = {
      name: 'Bengal Safari Park',
      visitorInfo: {
        entryFeeStatus: 'confirmed_paid',
        entryFeeText: 'Zoo Entry Only: ₹50 (Adult 12+, Child 5–12, Senior, Divyang; under 5 free). Safaris including entry: Combo ₹250, Grand ₹450.',
        openingHoursStatus: 'verified_schedule',
        openingHours: '9:30 AM – 4:30 PM (Normal) / 9:30 AM – 4:00 PM (Winter); Closed Mondays.'
      }
    };
    const safariItems = extractVisitorInfoItems(bengalSafari);
    assert.deepEqual(safariItems.map((i) => i.key), ['openingHours', 'entryFee']);
    assert.equal(safariItems[1].value.includes('₹50'), true);
    assert.equal(/₹25\b/.test(safariItems[1].value), false);

    // Compatibility fallback for legacy entryFeeNote when verified
    const legacyPaid = extractVisitorInfoItems({
      name: 'Legacy Spot',
      visitorInfo: { entryFeeStatus: 'confirmed_paid', entryFeeNote: '₹50 entry ticket' }
    });
    assert.equal(legacyPaid.find((i) => i.key === 'entryFee')?.value, '₹50 entry ticket');

    // Unconfirmed fees/hours must NEVER emit tiles even if string mentions "free" or office hours
    const dghUnconfirmed = extractVisitorInfoItems({
      name: "Dr. Graham's Homes",
      visitorInfo: {
        entryFeeStatus: 'unconfirmed',
        entryFeeText: 'Under 5 free or verify locally',
        openingHoursStatus: 'unconfirmed',
        openingHours: 'Admin Office 9:00 AM – 3:00 PM',
        requiredPermissions: 'Prior School Executive approval required via email or Main Admin Office (Mon–Fri 9:00 AM – 3:00 PM); refundable ₹100 badge deposit.'
      }
    });
    assert.deepEqual(dghUnconfirmed.map((i) => i.key), ['requiredPermissions']);

    // String transportInfo & DB-persisted safetyEvidence operationalStatus round-trip checks
    assert.deepEqual(
      extractTransportItems({ transportInfo: 'Approx. 17 km north of Kalchini.' }),
      [{ key: 'lastMileRoute', label: 'Approach Route', value: 'Approx. 17 km north of Kalchini.' }]
    );
    assert.equal(
      isClosedOrUnverifiedAccommodation({
        name: 'Hollong Roundtrip',
        verificationStatus: 'operator_listed',
        safetyEvidence: { operationalStatus: 'under_reconstruction', operationalNote: 'Not accepting bookings.' }
      }),
      true
    );
  });
  test('Neutral approaches preserve trek text and explicit car travel keeps its own label', () => {
    const trek = 'Trek from Santalabari';
    for (const transportInfo of [trek, { lastMileRoute: trek }]) {
      assert.deepEqual(extractTransportItems({ transportInfo }), [
        { key: 'lastMileRoute', label: 'Approach Route', value: trek }
      ]);
    }
    assert.equal(extractTransportItems({ transportInfo: { byCar: 'Taxi' } })[0].label, 'By Road / Car');
    assert.equal(isClosedOrUnverifiedAccommodation({
      operationalStatus: 'verified_operational', safetyEvidence: { operationalStatus: 'closed' }
    }), true);
  });
});
