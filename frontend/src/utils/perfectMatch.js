/**
 * Pure frontend helpers for Explore India — Phase 2: Perfect Match.
 * Keeps state transitions, preference payload construction, confidence labels,
 * and canonical URL resolution testable independent of React rendering.
 */

import { buildDistrictSpotDetailUrl } from './districtPlaces.js';
import { CANONICAL_INTEREST_SLUGS } from '../data/homeDiscoveryCategories.js';

export const PERFECT_MATCH_STEPS = Object.freeze([
  Object.freeze({ id: 1, key: 'interests', label: 'Interests', optional: false }),
  Object.freeze({ id: 2, key: 'suitability', label: 'Suitability', optional: true }),
  Object.freeze({ id: 3, key: 'location', label: 'Location & Entry', optional: true })
]);

const CANONICAL_INTEREST_SET = new Set(CANONICAL_INTEREST_SLUGS);

/**
 * Safely parses and validates the `?interest=<slug>` query parameter.
 * Repeated parameters are accepted only when every value normalizes to the
 * exact same canonical slug; conflicting or invalid values fall back safely.
 */
export function parseInitialInterestFromSearch(search = '', allowedSlugs = CANONICAL_INTEREST_SET) {
  const allowed = allowedSlugs instanceof Set ? allowedSlugs : new Set(allowedSlugs);
  const params = new URLSearchParams(search || '');
  const rawValues = params.getAll('interest');

  if (rawValues.length === 0) {
    return { interestSlug: null, hasParam: false, isValid: false };
  }

  const normalizedValues = rawValues.map((v) => String(v || '').trim().toLowerCase());
  const first = normalizedValues[0];
  const allIdentical = normalizedValues.every((v) => v === first);
  if (!allIdentical || !first || !allowed.has(first)) {
    return { interestSlug: null, hasParam: true, isValid: false };
  }

  return { interestSlug: first, hasParam: true, isValid: true };
}

export function createInitialPreferences(initialInterestSlug = null) {
  const validInterest =
    typeof initialInterestSlug === 'string' &&
    CANONICAL_INTEREST_SET.has(initialInterestSlug.trim().toLowerCase())
      ? [initialInterestSlug.trim().toLowerCase()]
      : [];

  return {
    interests: validInterest,
    seasons: [],
    familyFriendly: false,
    seniorFriendly: false,
    pace: [],
    durations: [],
    entryFee: 'no-preference',
    stateSlug: '',
    districtSlug: '',
    preferOffbeat: false
  };
}

export function toggleArraySelection(list = [], slug, maxLen = 6) {
  const safeList = Array.isArray(list) ? list : [];
  if (safeList.includes(slug)) {
    return safeList.filter((item) => item !== slug);
  }
  if (safeList.length >= maxLen) {
    return safeList;
  }
  return [...safeList, slug];
}

export function hasMeaningfulPreference(prefs) {
  if (!prefs) return false;
  return (
    (Array.isArray(prefs.interests) && prefs.interests.length > 0) ||
    (Array.isArray(prefs.seasons) && prefs.seasons.length > 0) ||
    Boolean(prefs.familyFriendly) ||
    Boolean(prefs.seniorFriendly) ||
    (Array.isArray(prefs.pace) && prefs.pace.length > 0) ||
    (Array.isArray(prefs.durations) && prefs.durations.length > 0) ||
    prefs.entryFee === 'free' ||
    prefs.entryFee === 'paid' ||
    Boolean(prefs.preferOffbeat)
  );
}

export function buildMatchPayload(prefs, { page = 1, limit = 12 } = {}) {
  const payload = {
    page,
    limit
  };
  if (Array.isArray(prefs?.interests) && prefs.interests.length > 0) {
    payload.interests = [...prefs.interests];
  }
  if (Array.isArray(prefs?.seasons) && prefs.seasons.length > 0) {
    payload.seasons = [...prefs.seasons];
  }
  if (prefs?.familyFriendly) {
    payload.familyFriendly = true;
  }
  if (prefs?.seniorFriendly) {
    payload.seniorFriendly = true;
  }
  if (Array.isArray(prefs?.pace) && prefs.pace.length > 0) {
    payload.pace = [...prefs.pace];
  }
  if (Array.isArray(prefs?.durations) && prefs.durations.length > 0) {
    payload.durations = [...prefs.durations];
  }
  if (prefs?.entryFee === 'free' || prefs?.entryFee === 'paid') {
    payload.entryFee = prefs.entryFee;
  }
  if (prefs?.stateSlug) {
    payload.stateSlug = prefs.stateSlug;
    if (prefs?.districtSlug) {
      payload.districtSlug = prefs.districtSlug;
    }
  }
  if (prefs?.preferOffbeat) {
    payload.preferOffbeat = true;
  }
  return payload;
}

export function countActivePreferenceGroups(prefs) {
  if (!prefs) return 0;
  let count = 0;
  if (prefs.interests?.length) count += 1;
  if (prefs.seasons?.length) count += 1;
  if (prefs.familyFriendly) count += 1;
  if (prefs.seniorFriendly) count += 1;
  if (prefs.pace?.length) count += 1;
  if (prefs.durations?.length) count += 1;
  if (prefs.entryFee === 'free' || prefs.entryFee === 'paid') count += 1;
  if (prefs.stateSlug) count += 1;
  if (prefs.preferOffbeat) count += 1;
  return count;
}

export function formatGeographicScopeText(facets) {
  const count = Number(facets?.totalEligibleDestinations || 0);
  const states = Array.isArray(facets?.availableStates) ? facets.availableStates : [];
  if (!count) {
    return 'Explore destinations based on currently available public catalog data.';
  }
  const names = states.map((s) => s.name).filter(Boolean);
  let regionLabel = 'integrated regions';
  if (names.length === 1) {
    regionLabel = names[0];
  } else if (names.length === 2) {
    regionLabel = `${names[0]} and ${names[1]}`;
  } else if (names.length > 2) {
    regionLabel = `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
  }
  return `Searching ${count} publicly available destination${count === 1 ? '' : 's'} across ${regionLabel} as more regions are integrated.`;
}

export function formatConfidenceMeta(confidenceLevel) {
  if (confidenceLevel === 'high') {
    return {
      key: 'high',
      label: 'Strong data coverage',
      notice: null
    };
  }
  if (confidenceLevel === 'moderate') {
    return {
      key: 'moderate',
      label: 'Moderate data coverage',
      notice: null
    };
  }
  return {
    key: 'limited',
    label: 'Limited data available',
    notice: 'Limited data available for this recommendation.'
  };
}

export function resolveResultDestinationUrl(item) {
  if (item?.canonicalUrl && typeof item.canonicalUrl === 'string' && item.canonicalUrl.startsWith('/')) {
    return item.canonicalUrl;
  }
  return buildDistrictSpotDetailUrl(item?.stateSlug, item?.districtSlug, item?.slug);
}

export function formatAppliedSummaryItems(prefs, facets) {
  if (!prefs) return [];
  const items = [];
  const interestMap = new Map((facets?.availableInterests || []).map((o) => [o.slug, o.label]));
  const seasonMap = new Map((facets?.availableSeasons || []).map((o) => [o.slug, o.label]));
  const paceMap = new Map((facets?.availablePaceOptions || []).map((o) => [o.slug, o.label]));
  const durMap = new Map((facets?.availableDurationOptions || []).map((o) => [o.slug, o.label]));
  const stateMap = new Map((facets?.availableStates || []).map((o) => [o.slug, o.name]));
  const distMap = new Map(
    (facets?.availableDistricts || []).map((o) => [`${o.stateSlug}:${o.slug}`, o.name])
  );

  for (const slug of prefs.interests || []) {
    items.push({ key: `interest:${slug}`, label: interestMap.get(slug) || slug });
  }
  for (const slug of prefs.seasons || []) {
    items.push({ key: `season:${slug}`, label: seasonMap.get(slug) || slug });
  }
  if (prefs.familyFriendly) items.push({ key: 'family', label: 'Family-Suitable' });
  if (prefs.seniorFriendly) items.push({ key: 'senior', label: 'Senior-Suitable' });
  for (const slug of prefs.pace || []) {
    items.push({ key: `pace:${slug}`, label: paceMap.get(slug) || slug });
  }
  for (const slug of prefs.durations || []) {
    items.push({ key: `dur:${slug}`, label: durMap.get(slug) || slug });
  }
  if (prefs.entryFee === 'free') items.push({ key: 'fee', label: 'Free Entry' });
  if (prefs.entryFee === 'paid') items.push({ key: 'fee', label: 'Paid Entry' });
  if (prefs.preferOffbeat) items.push({ key: 'offbeat', label: 'Prefer Offbeat' });
  if (prefs.stateSlug) {
    const stateLabel = stateMap.get(prefs.stateSlug) || prefs.stateSlug;
    if (prefs.districtSlug) {
      const distLabel = distMap.get(`${prefs.stateSlug}:${prefs.districtSlug}`) || prefs.districtSlug;
      items.push({ key: 'location', label: `${distLabel}, ${stateLabel}` });
    } else {
      items.push({ key: 'location', label: stateLabel });
    }
  }
  return items;
}
