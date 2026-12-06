/**
 * Pure utilities for District Landing & Category-Based Tourist Spot Listing pages.
 * Keeps routing, category validation, CIMS hero resolution, and district-scoped
 * search helpers reusable across all Indian districts without hardcoding.
 */

const CANONICAL_PLACEHOLDER_URL = '/images/destination-placeholder.svg';

function isUsableUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return (
    trimmed.length > 0 &&
    trimmed !== CANONICAL_PLACEHOLDER_URL &&
    (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/'))
  );
}

export const DISTRICT_CATEGORY_OPTIONS = [
  { key: 'all', label: 'All' },
  { key: 'top-rated', label: 'Top Rated' },
  { key: 'offbeat', label: 'Offbeat' }
];

const VALID_CATEGORY_KEYS = new Set(DISTRICT_CATEGORY_OPTIONS.map((c) => c.key));

export function normalizeSlug(raw, fallback = '') {
  if (!raw || typeof raw !== 'string') return fallback;
  return raw.toLowerCase().trim().replace(/_/g, '-');
}

export function normalizeDistrictCategory(rawCategory, { hasSearch = false } = {}) {
  const cleaned = typeof rawCategory === 'string' ? rawCategory.trim().toLowerCase() : '';
  if (!cleaned) {
    return {
      valid: true,
      category: hasSearch ? '' : 'all',
      requestedCategory: ''
    };
  }
  if (VALID_CATEGORY_KEYS.has(cleaned)) {
    return {
      valid: true,
      category: cleaned,
      requestedCategory: cleaned
    };
  }
  return {
    valid: false,
    category: '',
    requestedCategory: cleaned
  };
}

export function buildDistrictLandingPath(stateSlug, districtSlug) {
  const safeState = normalizeSlug(stateSlug, 'west-bengal');
  const safeDistrict = normalizeSlug(districtSlug, '');
  if (!safeDistrict) return `/west-bengal.html?state=${encodeURIComponent(safeState)}`;
  return `/states/${encodeURIComponent(safeState)}/${encodeURIComponent(safeDistrict)}`;
}

export function buildDistrictPlacesUrl(stateSlug, districtSlug, { category, search } = {}) {
  const basePath = `${buildDistrictLandingPath(stateSlug, districtSlug)}/places`;
  const params = new URLSearchParams();
  const trimmedSearch = typeof search === 'string' ? search.trim() : '';

  if (category && VALID_CATEGORY_KEYS.has(category)) {
    params.set('category', category);
  }
  if (trimmedSearch) {
    params.set('search', trimmedSearch);
  }
  if (!params.toString()) {
    params.set('category', 'all');
  }
  return `${basePath}?${params.toString()}`;
}

const CURATED_DISTRICT_ABOUT = {
  purulia:
    'Discover Purulia, a scenic district in western West Bengal, known for its rolling hills, waterfalls, ancient temples, red soil landscapes and traditional Chhau dance. From famous attractions to lesser-known villages and hidden natural wonders, Purulia offers a unique blend of nature, history and culture.'
};

export function resolveDistrictAboutText(district) {
  if (!district) return '';
  const slug = normalizeSlug(district.slug, '');
  if (district.aboutDescription && String(district.aboutDescription).trim()) {
    return String(district.aboutDescription).trim();
  }
  if (CURATED_DISTRICT_ABOUT[slug]) {
    return CURATED_DISTRICT_ABOUT[slug];
  }
  const dbShort = typeof district.shortDescription === 'string' ? district.shortDescription.trim() : '';
  if (dbShort) return dbShort;
  const dbFull = typeof district.fullDescription === 'string' ? district.fullDescription.trim() : '';
  if (dbFull) return dbFull;
  return `Discover ${district.name || 'this district'}, explore verified landmarks, natural retreats, heritage sites, and lesser-known trails.`;
}

export function filterDistrictAttractions(attractions = [], query = '') {
  if (!Array.isArray(attractions)) return [];
  const trimmed = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!trimmed) return attractions;

  return attractions.filter((spot) => {
    const aliasText = Array.isArray(spot?.alternativeNames)
      ? spot.alternativeNames.join(' ')
      : spot?.alternativeNames || '';
    const secondaryCatText = Array.isArray(spot?.secondaryCategories)
      ? spot.secondaryCategories.join(' ')
      : spot?.secondaryCategories || '';
    const haystack = [
      spot?.name,
      spot?.bengaliName,
      aliasText,
      spot?.administrativeBlock,
      spot?.location,
      spot?.highlights,
      spot?.description,
      spot?.category,
      secondaryCatText
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(trimmed);
  });
}

export function getDistrictListingHeading({
  districtName = 'District',
  category = 'all',
  search = '',
  validCategory = true
} = {}) {
  if (!validCategory) {
    return `Category Unavailable in ${districtName}`;
  }
  if (typeof search === 'string' && search.trim()) {
    return `Search Results in ${districtName}`;
  }
  if (category === 'top-rated') {
    return `Top Rated Places in ${districtName}`;
  }
  if (category === 'offbeat') {
    return `Discover Offbeat ${districtName}`;
  }
  return `Explore All Places in ${districtName}`;
}

export function resolveDistrictHeroProps(district) {
  if (!district) {
    return {
      src: CANONICAL_PLACEHOLDER_URL,
      backupImage: null,
      onlineImageId: null,
      provider: null,
      photographer: null,
      license: null,
      attribution: null,
      sourcePageUrl: null
    };
  }

  // Prefer verified active CIMS primary image when available; fall back to heroImage cleanly
  const primaryCandidate = isUsableUrl(district.image)
    ? district.image
    : district.heroImage || district.image || CANONICAL_PLACEHOLDER_URL;

  const secondaryHero =
    district.heroImage && district.heroImage !== primaryCandidate && isUsableUrl(district.heroImage)
      ? district.heroImage
      : null;

  return {
    src: primaryCandidate,
    backupImage: district.backupImage || secondaryHero,
    onlineImageId: district.onlineImageId || null,
    provider: district.provider || null,
    photographer: district.photographer || null,
    license: district.license || null,
    attribution: district.attribution || null,
    sourcePageUrl: district.sourcePageUrl || null,
    backupOnlineImageId: district.backupOnlineImageId || null,
    backupImageMeta: district.backupImageMeta || null
  };
}

export function buildDistrictSpotDetailUrl(stateSlug, districtSlug, spotSlug) {
  const safeSpot = encodeURIComponent(normalizeSlug(spotSlug, ''));
  if (!safeSpot) return buildDistrictLandingPath(stateSlug, districtSlug);
  if (stateSlug && districtSlug) {
    return `${buildDistrictLandingPath(stateSlug, districtSlug)}/places/${safeSpot}`;
  }
  return `/places/${safeSpot}`;
}

export function formatAccessWarningSummary(spot) {
  if (!spot) return null;
  if (spot.publicationStatus === 'informational_only') {
    return {
      level: 'informational',
      icon: 'ℹ️',
      label: 'Informational Only — Access Restricted or Unconfirmed',
      detail:
        spot.decisionReason ||
        'Listed for heritage/educational awareness. Physical travel or navigation is not encouraged unless official access is confirmed.'
    };
  }
  if (spot.publicAccessStatus === 'temporarily_closed') {
    return {
      level: 'hazard',
      icon: '⛔',
      label: 'Temporarily Closed',
      detail: 'Public entry is currently reported closed. Confirm local administrative notices before travelling.'
    };
  }
  if (spot.publicAccessStatus === 'restricted') {
    return {
      level: 'hazard',
      icon: '⛔',
      label: 'Restricted Access',
      detail: 'Public entry is restricted. Prior authority clearance or external viewing only applies.'
    };
  }
  if (spot.travelAdvisoryStatus === 'significant_hazards') {
    return {
      level: 'hazard',
      icon: '⚠️',
      label: 'Significant Hazards & Travel Advisory',
      detail: spot.safetyNotes || 'Significant terrain, wildlife, or seasonal hazards documented. Read advisories carefully.'
    };
  }
  if (spot.travelAdvisoryStatus === 'precautions_required' || spot.publicAccessStatus === 'seasonal' || spot.publicAccessStatus === 'permission_required') {
    return {
      level: 'caution',
      icon: '⚠️',
      label: spot.publicAccessStatus === 'seasonal'
        ? 'Seasonal Restrictions Apply'
        : spot.publicAccessStatus === 'permission_required'
          ? 'Partial Permission / Restrictions'
          : 'Travel Precautions Required',
      detail: spot.safetyNotes || 'Difficult approach or seasonal rules apply. Confirm current access locally.'
    };
  }
  return null;
}
