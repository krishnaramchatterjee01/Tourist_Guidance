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

export function filterDistrictAttractions(attractions = [], query = '') {
  if (!Array.isArray(attractions)) return [];
  const trimmed = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!trimmed) return attractions;

  return attractions.filter((spot) => {
    const haystack = [
      spot?.name,
      spot?.location,
      spot?.highlights,
      spot?.description,
      spot?.category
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
