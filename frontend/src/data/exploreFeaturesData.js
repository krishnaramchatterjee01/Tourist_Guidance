/**
 * Explore India — Phase 1 Cinematic Feature Card Catalogue & Pure Coverflow Geometry Helpers
 * Note: Business logic for Phases 2–6 is intentionally deferred; targetPhase & futureRoute
 * preserve clean destination mapping without exposing dead links in Phase 1.
 */

export const EXPLORE_FEATURES = Object.freeze([
  Object.freeze({
    id: 'perfect-match',
    number: '01',
    targetPhase: 2,
    futureRoute: '/explore/perfect-match',
    isAvailable: true,
    kicker: 'Personalized Discovery',
    title: 'Perfect Match',
    locationLabel: 'Taj Mahal · Agra',
    description:
      'Match with Indian destinations shaped around your budget, preferred travel style, and personal interests.',
    highlights: Object.freeze([
      'Personalized Destination Discovery',
      'Budget-based Exploration',
      'Travel Preference Selection',
      'Interest-based Recommendations'
    ]),
    image: Object.freeze({
      src: 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/79/When_taj_rises.jpg/1280px-When_taj_rises.jpg',
      alt: 'Taj Mahal rising through soft morning mist at sunrise in Agra, Uttar Pradesh',
      onlineImageId: 1877,
      provider: 'wikimedia',
      photographer: 'Sunil109097',
      license: 'CC BY-SA 4.0',
      attribution: 'When taj rises by Sunil109097 (CC BY-SA 4.0) via Wikimedia Commons',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:When_taj_rises.jpg',
      backupImage: '/kashmir-poster.jpg'
    })
  }),
  Object.freeze({
    id: 'hidden-gems',
    number: '02',
    targetPhase: 3,
    futureRoute: '/explore/hidden-gems',
    isAvailable: true,
    kicker: 'Offbeat Sanctuaries',
    title: 'Hidden Gems',
    locationLabel: 'Offbeat Discovery',
    description:
      'Explore publicly eligible offbeat destinations with recorded seasonal guidance, access advisories, and transparent source notes.',
    highlights: Object.freeze([
      'Lesser-known Destinations',
      'Offbeat Tourist Experiences',
      'Hidden Natural Attractions',
      'Less-explored Places'
    ]),
    image: Object.freeze({
      src: 'https://upload.wikimedia.org/wikipedia/commons/thumb/5/54/Living_root_bridges_of_Nongriat_village_in_East_Khasi_Hills_district%2C_Meghalaya_JEG7422.jpg/1280px-Living_root_bridges_of_Nongriat_village_in_East_Khasi_Hills_district%2C_Meghalaya_JEG7422.jpg',
      alt: 'Ancient living root bridge across emerald streams at Nongriat village, Meghalaya',
      onlineImageId: 1834,
      provider: 'wikimedia',
      photographer: 'PJeganathan',
      license: 'CC BY-SA 4.0',
      attribution:
        'Living root bridges of Nongriat village in East Khasi Hills district, Meghalaya JEG7422 by PJeganathan (CC BY-SA 4.0) via Wikimedia Commons',
      sourcePageUrl:
        'https://commons.wikimedia.org/wiki/File:Living_root_bridges_of_Nongriat_village_in_East_Khasi_Hills_district,_Meghalaya_JEG7422.jpg',
      backupImage: '/himalayan-meadow.jpg'
    })
  }),
  Object.freeze({
    id: 'travel-passport',
    number: '03',
    targetPhase: 4,
    futureRoute: '/explore/travel-passport',
    isAvailable: true,
    kicker: 'Journey Journal',
    title: 'Travel Passport',
    locationLabel: 'Journey Log',
    description:
      'Record your journeys, collect destination-inspired digital stamps, and preserve your personal travel history across India.',
    highlights: Object.freeze([
      'Visited Places',
      'Travel History',
      'Personal Travel Milestones',
      'Achievement Collection'
    ]),
    image: Object.freeze({
      src: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/46/Sun_Temple_Main_Structure%2C_Konark%2C_Orissa.jpg/1280px-Sun_Temple_Main_Structure%2C_Konark%2C_Orissa.jpg',
      alt: 'Sun Temple sandstone structure at Konark, Odisha',
      onlineImageId: 1870,
      provider: 'wikimedia',
      photographer: 'Subhrajyoti07',
      license: 'CC BY-SA 4.0',
      attribution:
        'Sun Temple Main Structure, Konark, Orissa by Subhrajyoti07 (CC BY-SA 4.0) via Wikimedia Commons',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Sun_Temple_Main_Structure,_Konark,_Orissa.jpg',
      backupImage: '/kashmir-poster.jpg'
    })
  }),
  Object.freeze({
    id: 'seasonal-explorer',
    number: '04',
    targetPhase: 5,
    futureRoute: '/explore/seasonal-explorer',
    kicker: 'Season Windows',
    title: 'Seasonal Explorer',
    locationLabel: 'Temi · Sikkim',
    description:
      'Discover regions at their climatic best across cool Himalayan summers, festive winters, and lush monsoons.',
    highlights: Object.freeze([
      'Summer Destinations',
      'Winter Travel',
      'Monsoon Experiences',
      'Seasonal Highlights'
    ]),
    image: Object.freeze({
      src: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/8b/Temi_tea_garden_sikkim.jpg/1280px-Temi_tea_garden_sikkim.jpg',
      alt: 'Misty terraced slopes of Temi Tea Garden in Namchi, Sikkim',
      onlineImageId: 2249,
      provider: 'wikimedia',
      photographer: 'Prayashbista64',
      license: 'CC BY-SA 4.0',
      attribution: 'Temi tea garden sikkim by Prayashbista64 (CC BY-SA 4.0) via Wikimedia Commons',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Temi_tea_garden_sikkim.jpg',
      backupImage: '/himalayan-meadow.jpg'
    })
  }),
  Object.freeze({
    id: 'offline-guide',
    number: '05',
    targetPhase: 6,
    futureRoute: '/explore/offline-guide',
    kicker: 'Field Companion',
    title: 'Offline Guide',
    locationLabel: 'Ellora · Maharashtra',
    description:
      'Save verified district travel guides, saved sights, and essential reference notes for low-signal journeys.',
    highlights: Object.freeze([
      'District-wise Travel Guides',
      'Downloadable Travel Information',
      'Saved Tourist Attractions',
      'Offline Reference Content'
    ]),
    image: Object.freeze({
      src: 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/29/Ellora_caves_-_Kailasa_Temple_%28cave_16%29_vrvbajel0924_%28480%29.jpg/1280px-Ellora_caves_-_Kailasa_Temple_%28cave_16%29_vrvbajel0924_%28480%29.jpg',
      alt: 'Monolithic rock-cut Kailasa Temple carved into basalt cliff at Ellora Caves, Maharashtra',
      onlineImageId: 1833,
      provider: 'wikimedia',
      photographer: 'Vinayaraj',
      license: 'CC BY-SA 4.0',
      attribution:
        'Ellora caves - Kailasa Temple (cave 16) vrvbajel0924 (480) by Vinayaraj (CC BY-SA 4.0) via Wikimedia Commons',
      sourcePageUrl:
        'https://commons.wikimedia.org/wiki/File:Ellora_caves_-_Kailasa_Temple_(cave_16)_vrvbajel0924_(480).jpg',
      backupImage: '/kashmir-poster.jpg'
    })
  })
]);

export const FEATURE_CARDS_COUNT = EXPLORE_FEATURES.length;

/**
 * Computes signed modular circular offset in [-2, +2] for a 5-card symmetric coverflow ring.
 */
export function resolveCircularOffset(index, activeIndex, total = FEATURE_CARDS_COUNT) {
  if (!total || total <= 0) return 0;
  const norm = (((index - activeIndex) % total) + total) % total;
  const half = Math.floor(total / 2);
  return norm > half ? norm - total : norm;
}

/**
 * Computes responsive tiered 3D deck geometry (card dimensions & stepped horizontal offsets)
 * matching Reference A proportions while guaranteeing zero horizontal page overflow across 320px..1920px.
 */
export function computeFeatureDeckMetrics(viewportWidth = 1440) {
  const vw = Math.max(300, Math.round(Number(viewportWidth) || 1440));

  if (vw <= 359) {
    return {
      tier: 'xs-mobile',
      cardWidth: 214,
      cardHeight: 340,
      step1: 66,
      step2: 78,
      stageHeight: 394,
      isMobileTier: true
    };
  }
  if (vw <= 389) {
    return {
      tier: 'sm-mobile',
      cardWidth: 226,
      cardHeight: 342,
      step1: 76,
      step2: 94,
      stageHeight: 398,
      isMobileTier: true
    };
  }
  if (vw <= 480) {
    return {
      tier: 'mobile',
      cardWidth: 238,
      cardHeight: 356,
      step1: 84,
      step2: 104,
      stageHeight: 416,
      isMobileTier: true
    };
  }
  if (vw <= 768) {
    return {
      tier: 'tablet-sm',
      cardWidth: 266,
      cardHeight: 394,
      step1: 126,
      step2: 224,
      stageHeight: 458,
      isMobileTier: true
    };
  }
  if (vw <= 1024) {
    return {
      tier: 'tablet-lg',
      cardWidth: 288,
      cardHeight: 428,
      step1: 148,
      step2: 268,
      stageHeight: 498,
      isMobileTier: false
    };
  }
  return {
    tier: 'desktop',
    cardWidth: 320,
    cardHeight: 468,
    step1: 166,
    step2: 304,
    stageHeight: 544,
    isMobileTier: false
  };
}

/**
 * Resolves exact slot transform, z-index, brightness, and opacity for a signed offset in [-2, +2].
 */
export function getDeckSlotTransform(offset, metrics) {
  const abs = Math.abs(offset);
  const sign = offset < 0 ? -1 : offset > 0 ? 1 : 0;

  if (abs === 0) {
    return { x: 0, scale: 1, rotateY: 0, zIndex: 20, opacity: 1, brightness: 1 };
  }
  if (abs === 1) {
    return {
      x: sign * metrics.step1,
      scale: 0.87,
      rotateY: sign * -4.5,
      zIndex: 14,
      opacity: 0.96,
      brightness: 0.78
    };
  }
  return {
    x: sign * metrics.step2,
    scale: 0.74,
    rotateY: sign * -8,
    zIndex: 8,
    opacity: 0.84,
    brightness: 0.62
  };
}

/**
 * Pure decision helper determining how a card click/tap/Enter activation should behave.
 * Protects drag, swipe, autoplay-wrap, and pre-ready states from unintended navigation,
 * and allows navigation exclusively for live features (currently Card 01: Perfect Match).
 */
export function resolveFeatureCardAction({
  feature,
  offset = 0,
  stage = 'ready',
  isDragging = false,
  isWrappingBack = false,
  clickSuppressed = false
} = {}) {
  if (!feature || clickSuppressed || isDragging || isWrappingBack) {
    return { type: 'ignore', route: null };
  }
  if (offset !== 0) {
    return { type: 'focus', route: null };
  }
  if (feature.isAvailable && feature.futureRoute && stage === 'ready') {
    return { type: 'navigate', route: feature.futureRoute };
  }
  return { type: 'toggle-preview', route: null };
}
