/**
 * Pure frontend helpers for Hidden Gems (WP2 Contextual Exploration,
 * WP4 Trustworthy Information, WP3 Meaningful Discovery).
 * Zero DOM/network side effects so every rule is unit-testable in Node.
 */

export const HIDDEN_GEMS_PAGE_SIZE = 12;

const ALLOWED_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseHiddenGemsSearchParams(searchString = '') {
  const params = new URLSearchParams(searchString || '');

  const rawInterests = params.get('interests') || '';
  const interestSet = new Set();
  const interests = [];
  for (const token of rawInterests.split(',')) {
    const clean = token.trim().toLowerCase();
    if (!clean || !ALLOWED_SLUG_RE.test(clean) || interestSet.has(clean)) continue;
    interestSet.add(clean);
    interests.push(clean);
  }
  interests.sort();

  const rawState = (params.get('state') || '').trim().toLowerCase();
  const state = ALLOWED_SLUG_RE.test(rawState) ? rawState : '';

  const rawDistrict = (params.get('district') || '').trim().toLowerCase();
  // Enforce dependent District invariant: discard district if no valid state is selected
  const district = state && ALLOWED_SLUG_RE.test(rawDistrict) ? rawDistrict : '';

  const rawSeason = (params.get('season') || '').trim().toLowerCase();
  const season = ALLOWED_SLUG_RE.test(rawSeason) ? rawSeason : '';

  const rawPage = params.get('page');
  const parsedPage = rawPage && /^\d+$/.test(rawPage.trim()) ? Number(rawPage.trim()) : 1;
  const page = Number.isSafeInteger(parsedPage) && parsedPage >= 1 && parsedPage <= 100000 ? parsedPage : 1;

  return {
    interests,
    state,
    district,
    season,
    page,
    hasInvalidDistrictWithoutState: Boolean(!state && rawDistrict)
  };
}

export function buildHiddenGemsSearchParams({ interests = [], state = '', district = '', season = '', page = 1 } = {}) {
  const params = new URLSearchParams();
  const cleanInterests = Array.from(
    new Set(
      (Array.isArray(interests) ? interests : [])
        .map((s) => String(s || '').trim().toLowerCase())
        .filter((s) => ALLOWED_SLUG_RE.test(s))
    )
  ).sort();
  if (cleanInterests.length > 0) {
    params.set('interests', cleanInterests.join(','));
  }
  if (state && ALLOWED_SLUG_RE.test(state)) {
    params.set('state', state);
    if (district && ALLOWED_SLUG_RE.test(district)) {
      params.set('district', district);
    }
  }
  if (season && ALLOWED_SLUG_RE.test(season)) {
    params.set('season', season);
  }
  if (Number.isSafeInteger(page) && page > 1) {
    params.set('page', String(page));
  }
  return params;
}

export function toggleInterestSelection(currentInterests = [], slug) {
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean) return [...currentInterests];
  const exists = currentInterests.includes(clean);
  if (exists) {
    return currentInterests.filter((s) => s !== clean);
  }
  return [...currentInterests, clean].sort();
}

export function hasActiveHiddenGemsFilters(filters = {}) {
  return Boolean(
    (Array.isArray(filters.interests) && filters.interests.length > 0) ||
    filters.state ||
    filters.district ||
    filters.season
  );
}

/**
 * Formats an honest contextual summary strictly from matched facet labels.
 * Never treats untrusted raw URL slugs as trusted display labels.
 */
export function buildContextualSummaryText(filters = {}, facets = null) {
  const parts = [];
  const interestMap = new Map((facets?.interests || []).map((o) => [o.slug, o.label]));
  const seasonMap = new Map((facets?.seasons || []).map((o) => [o.slug, o.label]));
  const stateMap = new Map((facets?.states || []).map((o) => [o.slug, o.name]));
  const distMap = new Map((facets?.districts || []).map((o) => [o.slug, o.name]));

  const interestLabels = (filters.interests || [])
    .map((slug) => interestMap.get(slug))
    .filter(Boolean);
  if (interestLabels.length === 1) {
    parts.push(`${interestLabels[0]} discoveries`);
  } else if (interestLabels.length > 1) {
    const last = interestLabels[interestLabels.length - 1];
    const head = interestLabels.slice(0, -1).join(', ');
    parts.push(`${head} or ${last} discoveries`);
  } else {
    parts.push('offbeat destinations');
  }

  const distLabel = filters.district ? distMap.get(filters.district) : null;
  const stateLabel = filters.state ? stateMap.get(filters.state) : null;
  if (distLabel && stateLabel) {
    parts.push(`in ${distLabel}, ${stateLabel}`);
  } else if (distLabel) {
    parts.push(`in ${distLabel}`);
  } else if (stateLabel) {
    parts.push(`in ${stateLabel}`);
  }

  const seasonLabel = filters.season ? seasonMap.get(filters.season) : null;
  if (seasonLabel) {
    parts.push(`with recorded ${seasonLabel.toLowerCase()} guidance`);
  }

  return `Showing ${parts.join(' ')}.`;
}

/**
 * WP3 Content Priority Hierarchy (no fabricated copy, no decision_reason):
 *   1. Genuine highlights -> "Why discover this place?"
 *   2. Cultural / natural significance -> "Why discover this place?"
 *   3. About text -> "About this place"
 *   4. General description -> "About this place"
 */
export function resolveDiscoveryNarrative(place) {
  if (!place) return null;
  const highlights = typeof place.highlights === 'string' ? place.highlights.trim() : '';
  if (highlights) {
    return {
      heading: 'Why discover this place?',
      text: highlights,
      source: 'highlights',
      isEditorialHighlight: true
    };
  }
  const significance = typeof place.culturalNaturalSignificance === 'string'
    ? place.culturalNaturalSignificance.trim()
    : '';
  if (significance) {
    return {
      heading: 'Why discover this place?',
      text: significance,
      source: 'culturalNaturalSignificance',
      isEditorialHighlight: true
    };
  }
  const about = typeof place.aboutText === 'string' ? place.aboutText.trim() : '';
  if (about) {
    return {
      heading: 'About this place',
      text: about,
      source: 'aboutText',
      isEditorialHighlight: false
    };
  }
  const desc = typeof place.description === 'string' ? place.description.trim() : '';
  if (desc) {
    return {
      heading: 'About this place',
      text: desc,
      source: 'description',
      isEditorialHighlight: false
    };
  }
  return null;
}

/**
 * Computes honest, non-misleading Information Availability Indicators
 * distinguishing verified values, advisories, unconfirmed states, and missing data.
 */
export function buildInformationIndicators(place) {
  if (!place) return [];
  const items = [];
  const access = place.publicAccessStatus || 'unconfirmed';
  const advisory = place.travelAdvisoryStatus || 'insufficient_info';
  const feeStatus = place.entryFeeStatus || 'unconfirmed';

  if (access === 'open') {
    items.push({ key: 'access', tone: 'available', label: 'Public access recorded: Open' });
  } else if (access === 'permission_required') {
    items.push({ key: 'access', tone: 'advisory', label: 'Permission or permit required' });
  } else if (access === 'seasonal') {
    items.push({ key: 'access', tone: 'advisory', label: 'Seasonal access window' });
  } else if (access === 'restricted') {
    items.push({ key: 'access', tone: 'hazard', label: 'Access restricted' });
  } else if (access === 'temporarily_closed') {
    items.push({ key: 'access', tone: 'hazard', label: 'Temporarily closed' });
  } else {
    items.push({ key: 'access', tone: 'unconfirmed', label: 'Access status unconfirmed' });
  }

  if (advisory === 'significant_hazards') {
    items.push({ key: 'advisory', tone: 'hazard', label: 'Significant hazard advisory recorded' });
  } else if (advisory === 'precautions_required') {
    items.push({ key: 'advisory', tone: 'advisory', label: 'Travel precautions recorded' });
  } else if (advisory === 'visit_not_recommended') {
    items.push({ key: 'advisory', tone: 'hazard', label: 'Visit not recommended' });
  } else if (advisory === 'none_identified') {
    items.push({
      key: 'advisory',
      tone: 'neutral',
      label: 'No specific advisory recorded'
    });
  } else {
    items.push({ key: 'advisory', tone: 'unconfirmed', label: 'Safety advisory data incomplete' });
  }

  if (feeStatus === 'confirmed_free') {
    items.push({ key: 'fee', tone: 'available', label: 'Entry fee: Free (recorded)' });
  } else if (feeStatus === 'confirmed_paid') {
    items.push({ key: 'fee', tone: 'available', label: 'Entry fee: Paid (recorded)' });
  } else {
    items.push({ key: 'fee', tone: 'unconfirmed', label: 'Entry fee unconfirmed' });
  }

  if (place.availability?.hasSeasonalInfo || place.bestTimeToVisit) {
    items.push({ key: 'season', tone: 'available', label: 'Seasonal guidance recorded' });
  } else {
    items.push({ key: 'season', tone: 'missing', label: 'Seasonal information unavailable' });
  }

  if (place.availability?.hasSourceProvenance || (place.sourceCount || 0) > 0) {
    items.push({
      key: 'sources',
      tone: 'available',
      label: `${place.sourceCount || place.sources?.length || 1} reference ${
        (place.sourceCount || place.sources?.length || 1) === 1 ? 'source' : 'sources'
      }`
    });
  } else {
    items.push({ key: 'sources', tone: 'missing', label: 'Source references unavailable' });
  }

  if (!place.image?.hasActivePrimaryImage || place.image?.isPlaceholder) {
    items.push({ key: 'image', tone: 'missing', label: 'Destination image unavailable' });
  }

  return items;
}

/**
 * Formats recorded physical accessibility honestly without inferring family/senior suitability.
 */
export function formatAccessibilityLabel(value) {
  switch (String(value || '').toLowerCase()) {
    case 'easy':
      return 'Easy terrain (recorded)';
    case 'moderate':
      return 'Moderate effort (recorded)';
    case 'difficult':
      return 'Difficult / steep (recorded)';
    default:
      return 'Physical accessibility not confirmed';
  }
}

/**
 * Reconciles a Hidden Gems place record into the shape expected by shared `RestrictionBadge`.
 */
export function selectPrimaryRestrictionNote(place) {
  if (!place) return null;
  const advs = Array.isArray(place.advisories) ? place.advisories : [];
  if (place.travelAdvisoryStatus === 'significant_hazards') {
    const hazard = advs.find((a) => a.code === 'significant_hazards');
    return {
      level: 'hazard',
      badgeType: 'safety',
      icon: '⚠️',
      detailNote: hazard?.label || 'Significant hazard advisory',
      label: hazard?.detail || place.safetyNotes || 'Significant safety hazards recorded.'
    };
  }
  if (place.publicAccessStatus === 'temporarily_closed') {
    return {
      level: 'hazard',
      badgeType: 'closed',
      icon: '⛔',
      detailNote: 'Temporarily closed — verify official notices before travelling.',
      label: 'Temporarily closed'
    };
  }
  if (place.publicAccessStatus === 'restricted') {
    return {
      level: 'hazard',
      badgeType: 'restricted',
      icon: '⛔',
      detailNote: 'Restricted public access — verify authorization before visiting.',
      label: 'Restricted access'
    };
  }
  if (place.publicAccessStatus === 'permission_required') {
    return {
      level: 'caution',
      badgeType: 'permit',
      icon: '⚠️',
      detailNote: place.visitorInfo?.requiredPermissions || 'Prior permission or permit may be required.',
      label: 'Permission / permit required'
    };
  }
  if (place.publicAccessStatus === 'seasonal') {
    return {
      level: 'caution',
      badgeType: 'restriction',
      icon: '⚠️',
      detailNote: place.visitorInfo?.seasonalRestrictions || 'Seasonal access restrictions apply.',
      label: 'Seasonal access'
    };
  }
  if (place.travelAdvisoryStatus === 'precautions_required') {
    return {
      level: 'caution',
      badgeType: 'safety',
      icon: '⚠️',
      detailNote: 'Travel precautions advised — expand safety notes before visiting.',
      label: 'Travel precautions advised'
    };
  }
  if (place.publicAccessStatus === 'unconfirmed') {
    return {
      level: 'informational',
      badgeType: 'unconfirmed',
      icon: 'i',
      detailNote: 'Access status has not been confirmed in current records.',
      label: 'Access status unconfirmed'
    };
  }
  return null;
}

export function truncateExcerpt(text, maxChars = 170) {
  const clean = typeof text === 'string' ? text.trim().replace(/\s+/g, ' ') : '';
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > maxChars * 0.6 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

export default {
  HIDDEN_GEMS_PAGE_SIZE,
  parseHiddenGemsSearchParams,
  buildHiddenGemsSearchParams,
  toggleInterestSelection,
  hasActiveHiddenGemsFilters,
  buildContextualSummaryText,
  resolveDiscoveryNarrative,
  buildInformationIndicators,
  formatAccessibilityLabel,
  selectPrimaryRestrictionNote,
  truncateExcerpt
};
