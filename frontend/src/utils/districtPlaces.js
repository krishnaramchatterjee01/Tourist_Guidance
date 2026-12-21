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

const UNCONFIRMED_RESTRICTION_RE = /^(?:current visitor access should be confirmed|not confirmed|not verified|unknown)/i;
const EXPLICIT_SEASONAL_RESTRICTION_RE =
  /\b(?:only during|monsoon\s+closure|wildlife\s+sanctuary\s+monsoon|ban|bans|prohibit(?:ed|s|ion)?|restrict(?:ed|s|ion|ions)?|flash-flood|entry restriction|closed\s+(?:june|jun|july|jul|aug|sep|monsoon|during))\b/i;
const ROUTINE_OPERATIONAL_ONLY_RE =
  /^(?:closed\s+(?:sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?)(?:\s*(?:&|and)\s*(?:sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?))?|active\s+manufacturing\s+closed)/i;
const ROUTINE_RESERVATION_ONLY_RE = /\b(?:irctc\s+reservation|ticket\s+booking)\b/i;
const SPECIAL_PERMIT_WORD_RE = /\b(?:permit|pass|token|clearance|permission|checkpost|entry\s+fee|authority)\b/i;

function pickConciseRestrictionLabel(text, fallbackLabel) {
  if (!text || typeof text !== 'string') return fallbackLabel;
  const trimmed = text.trim();
  if (!trimmed || UNCONFIRMED_RESTRICTION_RE.test(trimmed)) return fallbackLabel;
  if (trimmed.length <= 68 && !/verify|confirm locally/i.test(trimmed)) {
    return trimmed;
  }
  return fallbackLabel;
}

function hasGenuineSeasonalRestriction(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed || UNCONFIRMED_RESTRICTION_RE.test(trimmed)) return false;
  if (ROUTINE_OPERATIONAL_ONLY_RE.test(trimmed) && !SPECIAL_PERMIT_WORD_RE.test(trimmed)) {
    return false;
  }
  return EXPLICIT_SEASONAL_RESTRICTION_RE.test(trimmed) || /\bclosed\b/i.test(trimmed) && /\b(?:june|july|aug|sep|monsoon|sanctuary|national park|breeding)\b/i.test(trimmed);
}

export function formatAccessWarningSummary(spot) {
  if (!spot) return null;

  if (spot.publicationStatus === 'informational_only') {
    if (spot.publicAccessStatus === 'restricted') {
      return {
        level: 'hazard',
        badgeType: 'restricted',
        badgeLabel: 'Restricted Access',
        icon: '⛔',
        category: 'Restricted Access (Informational)',
        label: 'Restricted public access',
        detailNote: 'Note: Public access is restricted.',
        detail:
          spot.safetyNotes ||
          spot.decisionReason ||
          'Public access is restricted due to submergence or preservation hazards. Informational entry only.'
      };
    }
    return {
      level: 'informational',
      badgeType: 'unconfirmed',
      badgeLabel: 'Access Unconfirmed',
      icon: 'ℹ️',
      category: 'Informational Only',
      label: 'Informational site — public access unconfirmed',
      detailNote: 'Note: Public access has not been confirmed.',
      detail:
        spot.decisionReason ||
        'Listed for heritage/educational awareness. Physical travel or navigation is not encouraged unless official access is confirmed.'
    };
  }

  if (spot.publicAccessStatus === 'temporarily_closed') {
    return {
      level: 'hazard',
      badgeType: 'closed',
      badgeLabel: 'Temporarily Closed',
      icon: '⛔',
      category: 'Temporarily Closed',
      label: 'Temporarily Closed',
      detailNote: 'Note: Destination is currently reported temporarily closed.',
      detail: 'Public entry is currently reported closed. Confirm local administrative notices before travelling.'
    };
  }

  if (spot.publicAccessStatus === 'restricted') {
    return {
      level: 'hazard',
      badgeType: 'restricted',
      badgeLabel: 'Restricted Access',
      icon: '⛔',
      category: 'Restricted Public Access',
      label: 'Restricted public access',
      detailNote: 'Note: Public access is restricted.',
      detail: spot.safetyNotes || 'Public entry is restricted. Prior authority clearance or external viewing only applies.'
    };
  }

  const seasonalText = spot.visitorInfo?.seasonalRestrictions;
  const permText = spot.visitorInfo?.requiredPermissions;

  if (spot.publicAccessStatus === 'seasonal') {
    const isActualRestriction =
      hasGenuineSeasonalRestriction(seasonalText) ||
      hasGenuineSeasonalRestriction(permText) ||
      spot.travelAdvisoryStatus === 'significant_hazards';

    if (!isActualRestriction) {
      return null;
    }

    const isHazard = spot.travelAdvisoryStatus === 'significant_hazards';
    const label = pickConciseRestrictionLabel(
      seasonalText,
      isHazard ? 'Seasonal restrictions & safety advisory' : 'Seasonal access restrictions apply'
    );

    const combined = `${seasonalText || ''} ${permText || ''} ${spot.safetyNotes || ''}`;
    let detailNote;
    if (seasonalText && seasonalText.trim().length <= 56 && /\bonly during\b/i.test(seasonalText)) {
      const cleanSeasonal = seasonalText.trim().replace(/\.+$/, '');
      detailNote = `Note: ${cleanSeasonal}.`;
    } else if (/\b(?:forest\s+permit|singalila\s+np|checkpost\s+permit|sanctuary\s+closure|wildlife\s+sanctuary\s+monsoon)\b/i.test(combined)) {
      detailNote = 'Note: Forest permit required. Seasonal closure applies.';
    } else if (/\b(?:salamander|wading|amphibian)\b/i.test(combined)) {
      detailNote = 'Note: Protected wildlife habitat. Entry restrictions apply.';
    } else if (isHazard) {
      detailNote = 'Note: Seasonal safety restrictions apply.';
    } else {
      detailNote = 'Note: Seasonal access restrictions apply.';
    }

    return {
      level: isHazard ? 'hazard' : 'caution',
      badgeType: isHazard ? 'safety' : 'restriction',
      badgeLabel: isHazard ? 'Safety Advisory' : 'Restriction',
      icon: '⚠️',
      category: isHazard ? 'Seasonal Restriction & Significant Hazard' : 'Special Visitor Restriction',
      label,
      detailNote,
      detail: seasonalText || spot.safetyNotes || 'Seasonal entry restrictions apply.'
    };
  }

  if (spot.publicAccessStatus === 'permission_required') {
    if (
      permText &&
      ROUTINE_RESERVATION_ONLY_RE.test(permText) &&
      !SPECIAL_PERMIT_WORD_RE.test(permText)
    ) {
      return null;
    }

    const permitHeadline = permText && /plant|dam/i.test(permText)
      ? 'Restricted plant zones — prior permit required'
      : 'Permit or prior permission required';

    const detailNote =
      permText && /\bvehicle\s+pass|token\b/i.test(permText)
        ? 'Note: Vehicle pass required for regulated access.'
        : 'Note: Prior permission required.';

    return {
      level: 'caution',
      badgeType: 'permit',
      badgeLabel: 'Permit Required',
      icon: '⚠️',
      category: 'Permit / Security Restriction',
      label: permitHeadline,
      detailNote,
      detail: permText || spot.safetyNotes || 'Prior permit or authority clearance required for entry.'
    };
  }

  if (spot.travelAdvisoryStatus === 'significant_hazards') {
    const cliffNoSwim =
      spot.accessibilityDetails?.familySuitability === 'strict_supervision_cliff' ||
      /swimming.*(?:dangerous|prohibited|discouraged)|deep quarry/i.test(spot.safetyNotes || '');
    return {
      level: 'hazard',
      badgeType: 'safety',
      badgeLabel: 'Safety Advisory',
      icon: '⚠️',
      category: 'Significant Safety Hazard',
      label: cliffNoSwim
        ? 'Deep unguarded cliff/water — swimming unsafe'
        : 'Significant hazards — read safety advisories',
      detailNote: cliffNoSwim
        ? 'Note: Deep water and cliff hazards — swimming unsafe.'
        : 'Note: Terrain and safety hazards apply.',
      detail: spot.safetyNotes || 'Significant terrain, wildlife, or other hazards documented. Read advisories carefully.'
    };
  }

  return null;
}

const NON_VISITABLE_PUBLICATION_STATUSES = new Set([
  'informational_only',
  'pending_verification',
  'rejected_merged',
  'rejected'
]);

/**
 * Returns true only when a destination represents a publicly visitable attraction
 * (including advisory-annotated attractions, never informational_only or unpublished records).
 */
export function isVisitablePublicPlace(spot) {
  if (!spot) return false;
  const status = String(spot.publicationStatus || 'publishable').trim().toLowerCase();
  return !NON_VISITABLE_PUBLICATION_STATUSES.has(status);
}

/**
 * Partitions places into ordinary visitable cards vs separated informational references,
 * deduplicating by slug/id and ensuring informational_only never enters ordinary cards.
 */
export function partitionDistrictPlacesByVisibility(places = [], extraInformational = []) {
  const visitablePlaces = [];
  const informationalPlaces = [];
  const seenInfoKeys = new Set();

  if (Array.isArray(places)) {
    for (const spot of places) {
      if (!spot) continue;
      if (isVisitablePublicPlace(spot)) {
        visitablePlaces.push(spot);
      } else if (String(spot.publicationStatus || '').toLowerCase() === 'informational_only') {
        const key = String(spot.slug || spot.id || spot.name || '').toLowerCase();
        if (key && !seenInfoKeys.has(key)) {
          seenInfoKeys.add(key);
          informationalPlaces.push(spot);
        }
      }
    }
  }

  if (Array.isArray(extraInformational)) {
    for (const spot of extraInformational) {
      if (!spot) continue;
      if (String(spot.publicationStatus || 'informational_only').toLowerCase() !== 'informational_only') continue;
      const key = String(spot.slug || spot.id || spot.name || '').toLowerCase();
      if (key && !seenInfoKeys.has(key)) {
        seenInfoKeys.add(key);
        informationalPlaces.push(spot);
      }
    }
  }

  return { visitablePlaces, informationalPlaces };
}
