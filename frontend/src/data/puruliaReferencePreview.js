/**
 * Phase 1 Reference Preview Data for Ayodhya Hills (Ajodhya Hills), Purulia.
 *
 * Used strictly on the frontend reference preview when reading from an
 * unmigrated live database (`explore_india`) so the refined Phase 1 layout and
 * researched facts can be inspected and tested without performing any live
 * database writes.
 */
export const AYODHYA_HILLS_PHASE1_PREVIEW = {
  slug: 'ayodhya-hills-ajodhya-hills',
  bestTime: 'October to March (Palash blooms Feb–Mar)',
  latitude: 23.19818,
  longitude: 86.0956,
  mapVerificationStatus: 'verified_pin',
  mapUrl: 'https://www.google.com/maps/search/?api=1&query=23.19818,86.0956',
  directionsEnabled: true,
  aboutText:
    'Ayodhya Hills (Ajodhya Pahar) forms the premier forested granite-gneiss highland plateau of western Purulia, spanning Baghmundi, Arsha, and Jhalda II blocks along the eastern Chota Nagpur Plateau fringe. Rising near 700 metres around Chemtaburu, the region brings together scenic ghat roads, cascading waterfalls, pumped-storage reservoirs, natural springs, and living Santhal, Munda, and Kurmi heritage.',
  culturalNaturalSignificance:
    'Recognized in geological surveys as a Proterozoic granite-gneiss geomorphosite belt featuring residual hills, lateritic plateau crests, and perennial spring lines supporting sal and mahua forest ecosystems.',
  localLegends:
    'According to regional folklore, Lord Rama and Sita rested in these forested hills during their Vanvas exile—associations reflected locally at sites such as Sita Kund and Bamni gorge.',
  visitorInfo: {
    openingHoursConfirmed: false,
    openingHours: null,
    entryFeeStatus: 'confirmed_free',
    entryFeeText: 'Free Entry (open plateau roads and viewpoints)',
    parkingConfirmed: false,
    parkingFeeText: null,
    recommendedDuration: '1–2 Days',
    seasonalRestrictions:
      'Interior waterfall gorges (including Bamni Falls, Turga Falls, Machkanda, and Dauri Khal) are subject to monsoon flash-flood entry restrictions.',
    requiredPermissions: null
  },
  transportInfo: {
    nearestRailwayStation: 'Purulia Junction (PRR) (~42–48 km) or Barabhum (BBM)',
    byTrain:
      'Direct Express trains run from Kolkata (Howrah / Santragachi) to Purulia Junction (PRR) and Barabhum (BBM), followed by local cab or bus uphill.',
    byBus: 'Regular state & private buses run from Purulia Town to Baghmundi and Sirkabad foothills.',
    byCar: 'Well-connected tarred hill ghat highways climb to Ajodhya Hill Top via Baghmundi (west) or Sirkabad (east).',
    nearestAirport: 'Netaji Subhas Chandra Bose International Airport, Kolkata (~250 km to Purulia Town)'
  },
  accessibilityDetails: {
    roadCondition: 'Paved hill ghat roads via Sirkabad and Baghmundi; interior feeder tracks vary.',
    vehicleSuitability: 'Cars, SUVs, and two-wheelers on main hill highways',
    wheelchairAccessible: 'unknown',
    familySuitability: 'suitable_with_precautions',
    seniorSuitability: 'unknown'
  },
  safetyNotes:
    'Drive cautiously along steep ghat hairpin bends and avoid isolated forest routes after dark due to occasional wild elephant movement along forest fringes. Always heed active local police and forest advisories near waterfalls during monsoon rains.',
  thingsToDo: [
    'Drive the scenic Baghmundi and Sirkabad hill ghat routes across the forested plateau',
    'Explore nearby waterfalls and reservoirs including Bamni Falls, Turga Falls, and Upper & Lower Dams',
    'Visit Charida Village in the foothills to meet traditional Purulia Chhau mask artisans'
  ],
  localFoodCulture:
    'Simple home-style Bengali meals and seasonal Purulia village produce are available at guesthouses around Ajodhya Hill Top and Baghmundi.',
  accommodations: [
    {
      sourceId: 'acc_kushal_pally',
      zoneName: 'Ajodhya Hill Top',
      name: 'Kushal Pally Resort (PearlTree Hotels & Resorts)',
      accommodationType: 'Luxury Hilltop Resort',
      address: 'Kachuirekha Hill, Ajodhya Hill Top, Purulia',
      pincode: '723152',
      distanceKm: 3.3,
      distanceNotes: '~3.3 km from central plateau pin (Hill Top zone)',
      officialWebsite: 'https://www.kushalpalli.in/',
      googleMapsUrl: 'https://maps.app.goo.gl/pu8wbsZzwR6dnUmx7',
      imageUrl: 'https://www.kushalpalli.in/_next/static/media/kp-home-banner.3f4403a7.webp'
    },
    {
      sourceId: 'acc_wbcadc_ajodhya',
      zoneName: 'Ajodhya Hill Top',
      name: 'WBCADC Ajodhya Hills Guest House',
      accommodationType: 'Government Tourist Guest House',
      address: 'Village & P.O. Ajodhya, Baghmundi, Purulia',
      pincode: '723152',
      distanceKm: null,
      distanceNotes: 'Located on Ajodhya Hill Top campus',
      officialWebsite: 'https://prdtourism.wb.gov.in/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=WBCADC+Ajodhya+Hills+Guest+House+Purulia',
      imageUrl: 'https://wbcadc.com/wp-content/uploads/2019/07/Malabika-Guest-House-6.jpg'
    },
    {
      sourceId: 'acc_ajodhya_flame_tree',
      zoneName: 'Ajodhya Hill Top',
      name: 'Ajodhya Flame Tree',
      accommodationType: 'Hilltop Cottage Resort',
      address: 'Ajodhya Hill Top, Baghmundi, Purulia',
      pincode: '723152',
      distanceKm: null,
      distanceNotes: 'Ajodhya Hill Top area',
      officialWebsite: 'https://ajodhyaflametree.com/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=Ajodhya%20Flame%20Tree%20Resort%2C%20Ajodhya%20Hills%2C%20Purulia',
      imageUrl: 'https://ajodhyaflametree.com/assets/img/cottages-row.webp'
    },
    {
      sourceId: 'acc_akash_hilltop',
      zoneName: 'Ajodhya Hills',
      name: 'Akash Hilltop Resort',
      accommodationType: 'Hilltop Resort',
      address: 'Baghmundi–Purulia Road, Ajodhya Hills, Purulia',
      pincode: '723152',
      distanceKm: null,
      distanceNotes: null,
      officialWebsite: 'https://akashhilltop.in/',
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=Akash+Hilltop+Resort+Ajodhya+Hills+Purulia',
      imageUrl: null
    },
    {
      sourceId: 'acc_maa_lakshi',
      zoneName: 'Ajodhya Village',
      name: 'Maa Lakshi Homestay',
      accommodationType: 'Registered Rural Homestay',
      address: 'Village & P.O. Ajodhya, Baghmundi, Purulia',
      pincode: '723152',
      distanceKm: null,
      distanceNotes: 'Registered community homestay in Ajodhya',
      officialWebsite: null,
      bookingUrl: null,
      googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=Maa%20Lakshi%20Homestay%2C%20Ajodhya%2C%20Baghmundi%2C%20Purulia',
      imageUrl: null
    }
  ]
};

/**
 * Merges verified Phase 1 preview metadata into the Ayodhya Hills reference spot
 * when running against unmigrated `explore_india`, preserving live CIMS hero/nearby images.
 */
export function applyPhase1ReferencePreview(detail) {
  if (!detail?.place) return detail;
  const spot = detail.place;
  if (String(spot.slug).toLowerCase() !== AYODHYA_HILLS_PHASE1_PREVIEW.slug) {
    return detail;
  }

  const alreadyMigrated =
    Array.isArray(detail.accommodations) &&
    detail.accommodations.length > 0 &&
    Boolean(spot.safetyNotes);

  if (alreadyMigrated) {
    return detail;
  }

  return {
    ...detail,
    place: {
      ...spot,
      bestTime: spot.bestTime || AYODHYA_HILLS_PHASE1_PREVIEW.bestTime,
      latitude: spot.latitude ?? AYODHYA_HILLS_PHASE1_PREVIEW.latitude,
      longitude: spot.longitude ?? AYODHYA_HILLS_PHASE1_PREVIEW.longitude,
      mapVerificationStatus:
        spot.latitude != null && spot.longitude != null && spot.mapVerificationStatus
          ? spot.mapVerificationStatus
          : AYODHYA_HILLS_PHASE1_PREVIEW.mapVerificationStatus,
      mapUrl: AYODHYA_HILLS_PHASE1_PREVIEW.mapUrl,
      directionsEnabled: true,
      aboutText: spot.aboutText || AYODHYA_HILLS_PHASE1_PREVIEW.aboutText,
      culturalNaturalSignificance:
        spot.culturalNaturalSignificance || AYODHYA_HILLS_PHASE1_PREVIEW.culturalNaturalSignificance,
      localLegends: spot.localLegends || AYODHYA_HILLS_PHASE1_PREVIEW.localLegends,
      visitorInfo: spot.visitorInfo || AYODHYA_HILLS_PHASE1_PREVIEW.visitorInfo,
      transportInfo: spot.transportInfo || AYODHYA_HILLS_PHASE1_PREVIEW.transportInfo,
      accessibilityDetails: spot.accessibilityDetails || AYODHYA_HILLS_PHASE1_PREVIEW.accessibilityDetails,
      safetyNotes: spot.safetyNotes || AYODHYA_HILLS_PHASE1_PREVIEW.safetyNotes,
      thingsToDo: Array.isArray(spot.thingsToDo) && spot.thingsToDo.length > 0
        ? spot.thingsToDo
        : AYODHYA_HILLS_PHASE1_PREVIEW.thingsToDo,
      localFoodCulture: spot.localFoodCulture || AYODHYA_HILLS_PHASE1_PREVIEW.localFoodCulture
    },
    accommodations:
      Array.isArray(detail.accommodations) && detail.accommodations.length > 0
        ? detail.accommodations
        : AYODHYA_HILLS_PHASE1_PREVIEW.accommodations
  };
}
