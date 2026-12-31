/**
 * Hidden Gems Read-Only Discovery Service
 *
 * Builds an isolated, allow-listed public discovery projection over
 * authoritative `tourist_places` rows (`is_offbeat = 1` AND
 * `publication_status IN ('publishable', 'publishable_with_advisory')`).
 * Reuses pure taxonomy normalizers from `destinationTaxonomy.js` without
 * modifying Perfect Match loading, caching, or scoring.
 */

import {
  INTEREST_OPTIONS,
  SEASON_OPTIONS,
  INTEREST_LABEL_MAP,
  SEASON_LABEL_MAP,
  normalizeInterests,
  normalizeSeason,
  normalizePace,
  normalizeTravelSuitability,
  normalizeDuration,
  normalizeEntryFee,
  normalizeDiscoveryFlags,
  normalizeAdvisories,
  resolveCanonicalDestinationUrl
} from './destinationTaxonomy.js';
import { PUBLIC_VISITABLE_STATUSES } from '../models/Place.js';
import { parsePaginationParams, applyPagination } from '../utils/pagination.js';

export const HIDDEN_GEMS_DEFAULT_LIMIT = 12;
export const HIDDEN_GEMS_MAX_LIMIT = 60;
export const DESTINATION_PLACEHOLDER_PATH = '/images/destination-placeholder.svg';

const ALLOWED_PUBLICATION_STATUS_SET = new Set(PUBLIC_VISITABLE_STATUSES);
const ALLOWED_INTEREST_SLUGS = new Set(INTEREST_OPTIONS.map((o) => o.slug));
const ALLOWED_SEASON_SLUGS = new Set(SEASON_OPTIONS.map((o) => o.slug));
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UNSUPPORTED_SORT_KEYS = new Set(['sort', 'sortBy', 'sort_by', 'order', 'orderBy', 'order_by']);
const ALLOWED_QUERY_KEYS = new Set(['interests', 'state', 'district', 'season', 'page', 'limit']);
const ALLOWED_FACET_QUERY_KEYS = new Set(['interests', 'state', 'district', 'season']);

function safeParseJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function cleanText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanStringArray(value) {
  const parsed = safeParseJson(value, null);
  if (!Array.isArray(parsed)) return [];
  const seen = new Set();
  const out = [];
  for (const item of parsed) {
    const clean = cleanText(typeof item === 'string' ? item : null);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function sanitizePublicUrl(rawUrl) {
  const clean = cleanText(rawUrl);
  if (!clean) return null;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeIsoDate(rawDate) {
  if (!rawDate) return null;
  if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
    return rawDate.toISOString().slice(0, 10);
  }
  const str = String(rawDate).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function sanitizeVisitorInfo(rawVisitorInfo) {
  const obj = safeParseJson(rawVisitorInfo, null);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const entryFeeStatus = cleanText(obj.entryFeeStatus)?.toLowerCase() || null;
  const sanitized = {
    recommendedDuration: cleanText(obj.recommendedDuration),
    entryFeeStatus:
      entryFeeStatus === 'confirmed_free' || entryFeeStatus === 'confirmed_paid' || entryFeeStatus === 'unconfirmed'
        ? entryFeeStatus
        : null,
    entryFeeText: cleanText(obj.entryFeeText),
    openingHours: cleanText(obj.openingHours),
    openingHoursConfirmed:
      typeof obj.openingHoursConfirmed === 'boolean' ? obj.openingHoursConfirmed : null,
    parkingConfirmed:
      typeof obj.parkingConfirmed === 'boolean' ? obj.parkingConfirmed : null,
    parkingFeeText: cleanText(obj.parkingFeeText),
    photographyRestrictions: cleanText(obj.photographyRestrictions),
    requiredPermissions: cleanText(obj.requiredPermissions),
    seasonalRestrictions: cleanText(obj.seasonalRestrictions),
    facilities: Array.isArray(obj.facilities)
      ? obj.facilities.map((f) => cleanText(f)).filter(Boolean)
      : cleanText(obj.facilities)
  };

  const hasAny = Object.values(sanitized).some(
    (v) => v !== null && v !== undefined && (!Array.isArray(v) || v.length > 0)
  );
  return hasAny ? sanitized : null;
}

function sanitizeAccessibilityDetails(rawAccessibility) {
  const obj = safeParseJson(rawAccessibility, null);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const altitudeNum = obj.altitudeMeters !== null && obj.altitudeMeters !== undefined && obj.altitudeMeters !== ''
    ? Number(obj.altitudeMeters)
    : NaN;

  const sanitized = {
    altitudeMeters: Number.isFinite(altitudeNum) && altitudeNum >= 0 && altitudeNum <= 9000 ? altitudeNum : null,
    emergencyAccessNotes: cleanText(obj.emergencyAccessNotes),
    familySuitability: cleanText(obj.familySuitability),
    fourByFourRequired:
      typeof obj.fourByFourRequired === 'boolean' ? obj.fourByFourRequired : cleanText(obj.fourByFourRequired),
    guideRequired:
      typeof obj.guideRequired === 'boolean' ? obj.guideRequired : cleanText(obj.guideRequired),
    mobileNetwork: cleanText(obj.mobileNetwork),
    roadCondition: cleanText(obj.roadCondition),
    seniorSuitability: cleanText(obj.seniorSuitability),
    trekkingDifficulty: cleanText(obj.trekkingDifficulty),
    vehicleSuitability: cleanText(obj.vehicleSuitability),
    walkingRequirement: cleanText(obj.walkingRequirement),
    wheelchairAccessible: cleanText(obj.wheelchairAccessible)
  };

  const hasAny = Object.values(sanitized).some((v) => v !== null && v !== undefined);
  return hasAny ? sanitized : null;
}

/**
 * Projects strictly public source provenance fields.
 * Excludes internal `limitations` notes and `supported_fields_json`.
 */
export function sanitizePublicSources(sourceRows = []) {
  if (!Array.isArray(sourceRows)) return [];
  const seen = new Set();
  const out = [];
  for (const row of sourceRows) {
    const title = cleanText(row?.source_title);
    const publisher = cleanText(row?.publisher);
    if (!title && !publisher) continue;
    const url = sanitizePublicUrl(row?.source_url);
    const dedupeKey = `${(title || '').toLowerCase()}::${(url || '').toLowerCase()}::${(publisher || '').toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      title: title || publisher,
      url,
      publisher,
      sourceType: cleanText(row?.source_type),
      publicationDate: cleanText(row?.publication_date),
      lastVerifiedAt: normalizeIsoDate(row?.last_verified_at)
    });
  }
  return out;
}

function buildImageMeta(row) {
  const hasActivePrimaryImage = Boolean(row.online_image_id && sanitizePublicUrl(row.online_image_url));
  const primaryUrl = hasActivePrimaryImage ? sanitizePublicUrl(row.online_image_url) : null;
  const backupOnlineUrl = row.backup_online_image_id ? sanitizePublicUrl(row.backup_image_url) : null;
  const localUrl = cleanText(row.local_image_url);
  const safeLocalUrl =
    localUrl && (localUrl.startsWith('/') || sanitizePublicUrl(localUrl))
      ? localUrl
      : null;

  const displayUrl = primaryUrl || backupOnlineUrl || safeLocalUrl || DESTINATION_PLACEHOLDER_PATH;
  const isPlaceholder = displayUrl === DESTINATION_PLACEHOLDER_PATH;
  const backupImage =
    (backupOnlineUrl && backupOnlineUrl !== displayUrl ? backupOnlineUrl : null) ||
    (safeLocalUrl && safeLocalUrl !== displayUrl ? safeLocalUrl : null) ||
    null;

  const activeIsPrimary = Boolean(primaryUrl && displayUrl === primaryUrl);
  const activeIsBackup = Boolean(!activeIsPrimary && backupOnlineUrl && displayUrl === backupOnlineUrl);

  return {
    url: displayUrl,
    thumbnailUrl: activeIsPrimary
      ? sanitizePublicUrl(row.online_thumbnail_url) || displayUrl
      : activeIsBackup
        ? sanitizePublicUrl(row.backup_thumbnail_url) || displayUrl
        : displayUrl,
    backupImage,
    hasActivePrimaryImage,
    isPlaceholder,
    visualRelevanceVerified: false,
    onlineImageId: activeIsPrimary
      ? Number(row.online_image_id)
      : activeIsBackup
        ? Number(row.backup_online_image_id)
        : null,
    provider: activeIsPrimary
      ? cleanText(row.image_provider)
      : activeIsBackup
        ? cleanText(row.backup_image_provider)
        : null,
    photographer: activeIsPrimary
      ? cleanText(row.image_photographer)
      : activeIsBackup
        ? cleanText(row.backup_image_photographer)
        : null,
    license: activeIsPrimary
      ? cleanText(row.image_license)
      : activeIsBackup
        ? cleanText(row.backup_image_license)
        : null,
    licenseUrl: activeIsPrimary
      ? sanitizePublicUrl(row.image_license_url)
      : activeIsBackup
        ? sanitizePublicUrl(row.backup_image_license_url)
        : null,
    attribution: activeIsPrimary
      ? cleanText(row.image_attribution)
      : activeIsBackup
        ? cleanText(row.backup_image_attribution)
        : null,
    sourcePageUrl: activeIsPrimary
      ? sanitizePublicUrl(row.image_source_url)
      : activeIsBackup
        ? sanitizePublicUrl(row.backup_image_source_url)
        : null
  };
}

/**
 * Authoritative eligibility predicate enforced inside the service as defense-in-depth
 * even when called directly with mocked rows in unit tests.
 */
export function isEligibleHiddenGemRow(row) {
  if (!row) return false;
  const offbeatFlag = row.is_offbeat === 1 || row.is_offbeat === true;
  if (!offbeatFlag) return false;
  const status = String(row.publication_status || '').trim().toLowerCase();
  return ALLOWED_PUBLICATION_STATUS_SET.has(status);
}

/**
 * Normalizes a raw `tourist_places` row + its public sources into the
 * allow-listed Hidden Gems public record. Excludes `decision_reason`,
 * internal source notes, and non-allow-listed database columns.
 */
export function normalizeHiddenGemRecord(row, sourceRows = []) {
  if (!isEligibleHiddenGemRow(row)) return null;

  const secondaryCategories = safeParseJson(row.secondary_categories, []);
  const visitorInfo = sanitizeVisitorInfo(row.visitor_info_json);
  const accessibilityDetails = sanitizeAccessibilityDetails(row.accessibility_details_json);
  const rawVisitorForNorm = safeParseJson(row.visitor_info_json, null);
  const rawAccessForNorm = safeParseJson(row.accessibility_details_json, null);

  const interestsBundle = normalizeInterests(row.category, secondaryCategories);
  const seasonBundle = normalizeSeason(row.best_time_to_visit);
  const paceBundle = normalizePace(row.physical_accessibility);
  const suitabilityBundle = normalizeTravelSuitability(rawAccessForNorm);
  const durationBundle = normalizeDuration(rawVisitorForNorm?.recommendedDuration);
  const entryFeeBundle = normalizeEntryFee(rawVisitorForNorm?.entryFeeStatus);
  const discoveryBundle = normalizeDiscoveryFlags(row);
  const advisoryBundle = normalizeAdvisories(row);

  const stateSlug = cleanText(row.state_slug)?.toLowerCase() || null;
  const districtSlug = cleanText(row.district_slug)?.toLowerCase() || null;
  const slug = cleanText(row.slug)?.toLowerCase() || null;

  const description = cleanText(row.description);
  const aboutText = cleanText(row.about_text);
  const highlights = cleanText(row.highlights);
  const culturalNaturalSignificance = cleanText(row.cultural_natural_significance);
  const thingsToDo = cleanStringArray(row.things_to_do);
  const bestTimeToVisit = cleanText(row.best_time_to_visit);
  const sources = sanitizePublicSources(sourceRows);
  const image = buildImageMeta(row);
  const nearbySlugs = cleanStringArray(row.nearby_attractions_json).map((s) => s.toLowerCase());

  return {
    id: Number(row.id),
    name: cleanText(row.name) || '',
    slug,
    stateName: cleanText(row.state_name),
    stateSlug,
    districtName: cleanText(row.district_name),
    districtSlug,
    location: cleanText(row.location),
    nearestTownVillage: cleanText(row.nearest_town_village),
    canonicalUrl: resolveCanonicalDestinationUrl(stateSlug, districtSlug, slug),
    description,
    aboutText,
    highlights,
    culturalNaturalSignificance,
    thingsToDo,
    bestTimeToVisit,
    publicationStatus: advisoryBundle.publicationStatus,
    publicAccessStatus: advisoryBundle.publicAccessStatus,
    travelAdvisoryStatus: advisoryBundle.travelAdvisoryStatus,
    physicalAccessibility: paceBundle.value,
    safetyNotes: advisoryBundle.safetyNotes,
    advisories: advisoryBundle.items,
    visitorInfo,
    accessibilityDetails,
    interests: interestsBundle.values,
    interestLabels: interestsBundle.values.map((s) => INTEREST_LABEL_MAP[s] || s),
    seasons: seasonBundle.values,
    seasonLabels: seasonBundle.values.map((s) => SEASON_LABEL_MAP[s] || s),
    entryFeeStatus: entryFeeBundle.rawStatus || 'unconfirmed',
    entryFee: entryFeeBundle.value,
    recommendedDuration: durationBundle.value,
    suitability: {
      family: suitabilityBundle.family,
      senior: suitabilityBundle.senior,
      accessibility: suitabilityBundle.accessibility
    },
    isOffbeat: discoveryBundle.isOffbeat,
    image,
    sources,
    sourceCount: sources.length,
    availability: {
      hasDescription: Boolean(description),
      hasAboutText: Boolean(aboutText),
      hasHighlights: Boolean(highlights),
      hasCulturalNaturalSignificance: Boolean(culturalNaturalSignificance),
      hasThingsToDo: thingsToDo.length > 0,
      hasSeasonalInfo: Boolean(bestTimeToVisit),
      hasSafetyNotes: Boolean(advisoryBundle.safetyNotes),
      hasSourceProvenance: sources.length > 0,
      hasActivePrimaryImage: image.hasActivePrimaryImage,
      accessStatusVerified: advisoryBundle.publicAccessStatus !== 'unconfirmed',
      entryFeeConfirmed: entryFeeBundle.value === 'free' || entryFeeBundle.value === 'paid'
    },
    // Internal slug list used strictly to resolve eligible related destinations; stripped before HTTP return
    _nearbySlugs: nearbySlugs
  };
}

function compareAlphabetically(a, b) {
  const nameCmp = (a.name || '').localeCompare(b.name || '', 'en', { sensitivity: 'base' });
  if (nameCmp !== 0) return nameCmp;
  return (a.id || 0) - (b.id || 0);
}

/**
 * Attaches up to `maxRelated` deterministic, explainable related Hidden Gems
 * links per destination:
 *   1. Same district + shared canonical interest
 *   2. Same state + shared canonical interest
 *   3. Resolvable nearby_attractions_json slug matching an eligible Hidden Gem
 * Strictly excludes self, duplicates, and ineligible destinations.
 */
export function attachDeterministicRelatedDestinations(catalog = [], maxRelated = 3) {
  const bySlug = new Map();
  for (const item of catalog) {
    if (item?.slug && !bySlug.has(item.slug)) {
      bySlug.set(item.slug, item);
    }
  }

  return catalog.map((current) => {
    const currentInterests = new Set(current.interests || []);
    const picked = [];
    const seenIds = new Set([current.id]);

    const addCandidate = (cand, reasonCode, reasonLabel) => {
      if (!cand || seenIds.has(cand.id) || picked.length >= maxRelated) return;
      seenIds.add(cand.id);
      picked.push({
        id: cand.id,
        name: cand.name,
        slug: cand.slug,
        districtName: cand.districtName,
        districtSlug: cand.districtSlug,
        stateName: cand.stateName,
        stateSlug: cand.stateSlug,
        canonicalUrl: cand.canonicalUrl,
        reasonCode,
        reasonLabel
      });
    };

    if (currentInterests.size > 0) {
      const sameDistrictShared = [];
      const sameStateShared = [];

      for (const other of catalog) {
        if (other.id === current.id) continue;
        const shared = (other.interests || []).filter((s) => currentInterests.has(s));
        if (shared.length === 0) continue;
        const sharedLabel = INTEREST_LABEL_MAP[shared[0]] || shared[0];

        if (current.districtSlug && other.districtSlug === current.districtSlug && other.stateSlug === current.stateSlug) {
          sameDistrictShared.push({ cand: other, sharedLabel });
        } else if (current.stateSlug && other.stateSlug === current.stateSlug) {
          sameStateShared.push({ cand: other, sharedLabel });
        }
      }

      sameDistrictShared.sort((a, b) => compareAlphabetically(a.cand, b.cand));
      for (const entry of sameDistrictShared) {
        if (picked.length >= maxRelated) break;
        addCandidate(
          entry.cand,
          'same-district-interest',
          `Same district · ${entry.sharedLabel}`
        );
      }

      sameStateShared.sort((a, b) => compareAlphabetically(a.cand, b.cand));
      for (const entry of sameStateShared) {
        if (picked.length >= maxRelated) break;
        addCandidate(
          entry.cand,
          'same-state-interest',
          `Same state · ${entry.sharedLabel}`
        );
      }
    }

    if (picked.length < maxRelated && Array.isArray(current._nearbySlugs)) {
      const nearbyMatches = current._nearbySlugs
        .map((s) => bySlug.get(s))
        .filter((cand) => cand && cand.id !== current.id)
        .sort(compareAlphabetically);

      for (const cand of nearbyMatches) {
        if (picked.length >= maxRelated) break;
        addCandidate(cand, 'nearby-eligible', 'Listed nearby offbeat site');
      }
    }

    const { _nearbySlugs, ...publicItem } = current;
    return {
      ...publicItem,
      relatedDestinations: picked
    };
  });
}

/**
 * Normalizes a batch of raw DB rows and source rows into the sorted,
 * publicly safe Hidden Gems catalog with deterministic related destinations.
 */
export function buildHiddenGemsCatalog(rawRows = [], rawSourceRows = []) {
  const sourcesByPlace = new Map();
  for (const sRow of rawSourceRows || []) {
    const pid = Number(sRow?.place_id);
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    if (!sourcesByPlace.has(pid)) sourcesByPlace.set(pid, []);
    sourcesByPlace.get(pid).push(sRow);
  }

  const deduped = new Map();
  for (const row of rawRows || []) {
    const normalized = normalizeHiddenGemRecord(row, sourcesByPlace.get(Number(row?.id)) || []);
    if (!normalized) continue;
    if (!deduped.has(normalized.id)) {
      deduped.set(normalized.id, normalized);
    }
  }

  const sorted = Array.from(deduped.values()).sort(compareAlphabetically);
  return attachDeterministicRelatedDestinations(sorted, 3);
}

/**
 * Validates and canonicalizes query parameters for `/api/hidden-gems` and `/api/hidden-gems/facets`.
 */
export function parseHiddenGemsQuery(
  query = {},
  {
    includePagination = true,
    catalog = [],
    knownStateExists = null,
    knownDistrictBelongsToState = null
  } = {}
) {
  const errors = [];
  const allowedKeys = includePagination ? ALLOWED_QUERY_KEYS : ALLOWED_FACET_QUERY_KEYS;

  for (const key of Object.keys(query || {})) {
    if (UNSUPPORTED_SORT_KEYS.has(key)) {
      errors.push(`Unsupported sorting parameter '${key}'. Results use deterministic alphabetical order.`);
    } else if (!allowedKeys.has(key)) {
      errors.push(`Unsupported query parameter '${key}'.`);
    }
  }

  // Interests: optional comma-separated canonical slugs, deduplicated and sorted
  let interests = [];
  if (query.interests !== undefined && query.interests !== null && String(query.interests).trim() !== '') {
    const rawList = Array.isArray(query.interests)
      ? query.interests.flatMap((v) => String(v).split(','))
      : String(query.interests).split(',');
    const deduped = new Set();
    for (const token of rawList) {
      const clean = String(token || '').trim().toLowerCase();
      if (!clean) continue;
      if (!ALLOWED_INTEREST_SLUGS.has(clean)) {
        errors.push(`Invalid interest slug '${clean}'.`);
      } else {
        deduped.add(clean);
      }
    }
    interests = Array.from(deduped).sort();
  }

  // Season: optional single canonical slug (reject repeated query param arrays)
  let season = null;
  if (Array.isArray(query.season)) {
    errors.push("Parameter 'season' must be a single canonical slug.");
  } else if (query.season !== undefined && query.season !== null && String(query.season).trim() !== '') {
    const clean = String(query.season).trim().toLowerCase();
    if (!ALLOWED_SEASON_SLUGS.has(clean)) {
      errors.push(`Invalid season slug '${clean}'.`);
    } else {
      season = clean;
    }
  }

  // State & dependent District validation
  let state = null;
  if (Array.isArray(query.state)) {
    errors.push("Parameter 'state' must be a single slug.");
  } else if (query.state !== undefined && query.state !== null && String(query.state).trim() !== '') {
    const clean = String(query.state).trim().toLowerCase();
    if (!SLUG_PATTERN.test(clean)) {
      errors.push(`Invalid state slug '${clean}'.`);
    } else {
      state = clean;
    }
  }

  let district = null;
  if (Array.isArray(query.district)) {
    errors.push("Parameter 'district' must be a single slug.");
  } else if (query.district !== undefined && query.district !== null && String(query.district).trim() !== '') {
    const clean = String(query.district).trim().toLowerCase();
    if (!SLUG_PATTERN.test(clean)) {
      errors.push(`Invalid district slug '${clean}'.`);
    } else if (!state) {
      errors.push("Parameter 'district' requires a valid 'state' parameter.");
    } else {
      district = clean;
    }
  }

  // Validate state/district existence & relationship against catalog and optional DB resolver
  const catalogStates = new Set(catalog.map((c) => c.stateSlug).filter(Boolean));
  const catalogDistrictsByState = new Map();
  for (const item of catalog) {
    if (!item.stateSlug || !item.districtSlug) continue;
    if (!catalogDistrictsByState.has(item.stateSlug)) {
      catalogDistrictsByState.set(item.stateSlug, new Set());
    }
    catalogDistrictsByState.get(item.stateSlug).add(item.districtSlug);
  }

  if (state && !catalogStates.has(state)) {
    const existsExternally = typeof knownStateExists === 'function' ? Boolean(knownStateExists(state)) : false;
    if (!existsExternally) {
      errors.push(`Unknown state slug '${state}'.`);
    }
  }

  if (state && district) {
    const stateDists = catalogDistrictsByState.get(state);
    const matchesCatalog = Boolean(stateDists && stateDists.has(district));
    if (!matchesCatalog) {
      const belongsExternally =
        typeof knownDistrictBelongsToState === 'function'
          ? Boolean(knownDistrictBelongsToState(state, district))
          : false;
      if (!belongsExternally) {
        errors.push(`District '${district}' does not belong to state '${state}' or does not exist.`);
      }
    }
  }

  let pagination = null;
  if (includePagination) {
    if (Array.isArray(query.page) || Array.isArray(query.limit)) {
      errors.push("Parameters 'page' and 'limit' must each be a single value.");
    } else {
      const parsedPage = parsePaginationParams(
        {
          page: query.page !== undefined ? query.page : '1',
          limit: query.limit !== undefined ? query.limit : String(HIDDEN_GEMS_DEFAULT_LIMIT)
        },
        {
          defaultLimit: HIDDEN_GEMS_DEFAULT_LIMIT,
          maxLimit: HIDDEN_GEMS_MAX_LIMIT
        }
      );
      if (!parsedPage.valid) {
        errors.push(parsedPage.message);
      } else if (parsedPage.limitAll) {
        errors.push(`Invalid 'limit' value 'all'. Maximum allowed limit for Hidden Gems is ${HIDDEN_GEMS_MAX_LIMIT}.`);
      } else {
        pagination = parsedPage;
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, filters: null, pagination: null };
  }

  return {
    valid: true,
    errors: [],
    filters: {
      interests,
      state,
      district,
      season
    },
    pagination
  };
}

function matchesItem(item, filters, { omitDimension = null } = {}) {
  if (omitDimension !== 'interests' && filters.interests?.length > 0) {
    const itemInterests = item.interests || [];
    const hasAny = filters.interests.some((slug) => itemInterests.includes(slug));
    if (!hasAny) return false;
  }
  if (omitDimension !== 'state' && omitDimension !== 'district' && filters.state) {
    if (item.stateSlug !== filters.state) return false;
  }
  if (omitDimension !== 'district' && filters.district) {
    if (item.districtSlug !== filters.district) return false;
  }
  if (omitDimension !== 'season' && filters.season) {
    if (!(item.seasons || []).includes(filters.season)) return false;
  }
  return true;
}

export function filterHiddenGems(catalog = [], filters = {}) {
  const safeFilters = {
    interests: Array.isArray(filters.interests) ? filters.interests : [],
    state: filters.state || null,
    district: filters.district || null,
    season: filters.season || null
  };
  return catalog.filter((item) => matchesItem(item, safeFilters));
}

export function paginateHiddenGems(items = [], paginationParsed) {
  return applyPagination(items, paginationParsed);
}

/**
 * Computes context-aware facets strictly from the live normalized eligible catalog.
 * Each dimension ignores its own active selection so alternative choices stay visible.
 */
export function buildHiddenGemsFacets(catalog = [], filters = {}) {
  const safeFilters = {
    interests: Array.isArray(filters.interests) ? filters.interests : [],
    state: filters.state || null,
    district: filters.district || null,
    season: filters.season || null
  };

  const matchedItems = filterHiddenGems(catalog, safeFilters);
  const forInterests = catalog.filter((item) => matchesItem(item, safeFilters, { omitDimension: 'interests' }));
  const forStates = catalog.filter((item) => matchesItem(item, safeFilters, { omitDimension: 'state' }));
  const forDistricts = safeFilters.state
    ? catalog.filter((item) => matchesItem(item, safeFilters, { omitDimension: 'district' }))
    : [];
  const forSeasons = catalog.filter((item) => matchesItem(item, safeFilters, { omitDimension: 'season' }));

  const interestCounts = Object.fromEntries(INTEREST_OPTIONS.map((o) => [o.slug, 0]));
  for (const item of forInterests) {
    for (const slug of new Set(item.interests || [])) {
      if (interestCounts[slug] !== undefined) interestCounts[slug] += 1;
    }
  }

  const seasonCounts = Object.fromEntries(SEASON_OPTIONS.map((o) => [o.slug, 0]));
  for (const item of forSeasons) {
    for (const slug of new Set(item.seasons || [])) {
      if (seasonCounts[slug] !== undefined) seasonCounts[slug] += 1;
    }
  }

  // Known states and districts from the live eligible catalog
  const stateMap = new Map();
  const regionsMap = new Map();
  const accessibilitySummary = { easy: 0, moderate: 0, difficult: 0, unknown: 0 };

  for (const item of catalog) {
    const paceKey = accessibilitySummary[item.physicalAccessibility] !== undefined
      ? item.physicalAccessibility
      : 'unknown';
    accessibilitySummary[paceKey] += 1;

    if (item.stateSlug && !stateMap.has(item.stateSlug)) {
      stateMap.set(item.stateSlug, { slug: item.stateSlug, name: item.stateName || item.stateSlug, count: 0 });
    }
    if (item.stateSlug) {
      if (!regionsMap.has(item.stateSlug)) {
        regionsMap.set(item.stateSlug, {
          stateSlug: item.stateSlug,
          stateName: item.stateName || item.stateSlug,
          count: 0,
          districts: new Map()
        });
      }
      const rState = regionsMap.get(item.stateSlug);
      rState.count += 1;
      if (item.districtSlug) {
        if (!rState.districts.has(item.districtSlug)) {
          rState.districts.set(item.districtSlug, {
            districtSlug: item.districtSlug,
            districtName: item.districtName || item.districtSlug,
            count: 0
          });
        }
        rState.districts.get(item.districtSlug).count += 1;
      }
    }
  }

  for (const item of forStates) {
    if (item.stateSlug && stateMap.has(item.stateSlug)) {
      stateMap.get(item.stateSlug).count += 1;
    }
  }

  const districtMap = new Map();
  if (safeFilters.state) {
    const catalogRegion = regionsMap.get(safeFilters.state);
    if (catalogRegion) {
      for (const dist of catalogRegion.districts.values()) {
        districtMap.set(dist.districtSlug, {
          slug: dist.districtSlug,
          name: dist.districtName,
          stateSlug: safeFilters.state,
          count: 0
        });
      }
    }
    for (const item of forDistricts) {
      if (item.stateSlug === safeFilters.state && item.districtSlug && districtMap.has(item.districtSlug)) {
        districtMap.get(item.districtSlug).count += 1;
      }
    }
  }

  const regions = Array.from(regionsMap.values())
    .sort((a, b) => a.stateName.localeCompare(b.stateName, 'en'))
    .map((r) => ({
      stateSlug: r.stateSlug,
      stateName: r.stateName,
      count: r.count,
      districts: Array.from(r.districts.values()).sort((a, b) =>
        a.districtName.localeCompare(b.districtName, 'en')
      )
    }));

  const stateCount = regions.length;
  const districtCount = regions.reduce((sum, r) => sum + r.districts.length, 0);
  const coverageNote =
    stateCount === 0
      ? 'No publicly eligible offbeat destinations are currently available.'
      : stateCount === 1
        ? `Currently covers ${regions[0].stateName} (${districtCount} ${districtCount === 1 ? 'district' : 'districts'}). Coverage grows automatically as additional eligible destinations are added.`
        : `Currently covers ${stateCount} states/UTs (${districtCount} districts). Coverage grows automatically as additional eligible destinations are added.`;

  const globalImageStats = {
    withActivePrimaryImage: catalog.filter((c) => c.image?.hasActivePrimaryImage).length,
    withoutActivePrimaryImage: catalog.filter((c) => !c.image?.hasActivePrimaryImage).length
  };

  return {
    totalEligible: catalog.length,
    matchedCount: matchedItems.length,
    appliedFilters: safeFilters,
    interests: INTEREST_OPTIONS.map((o) => ({
      slug: o.slug,
      label: o.label,
      count: interestCounts[o.slug] || 0,
      available: (interestCounts[o.slug] || 0) > 0
    })),
    seasons: SEASON_OPTIONS.map((o) => ({
      slug: o.slug,
      label: o.label,
      count: seasonCounts[o.slug] || 0,
      available: (seasonCounts[o.slug] || 0) > 0
    })),
    states: Array.from(stateMap.values())
      .sort((a, b) => a.name.localeCompare(b.name, 'en'))
      .map((s) => ({ ...s, available: s.count > 0 })),
    districts: Array.from(districtMap.values())
      .sort((a, b) => a.name.localeCompare(b.name, 'en'))
      .map((d) => ({ ...d, available: d.count > 0 })),
    populatedRegions: regions,
    accessibilitySummary,
    imageSummary: globalImageStats,
    meta: {
      multiLabelInterestsNote:
        'Destinations may belong to multiple interests, so interest counts can add up to more than the total number of unique destinations.',
      multiLabelSeasonsNote:
        'Seasons are normalized from recorded best-time-to-visit guidance; individual destinations may span multiple seasons.',
      coverageNote,
      featuredSectionDeferred: true,
      imageVisualRelevanceVerified: false
    }
  };
}

export default {
  HIDDEN_GEMS_DEFAULT_LIMIT,
  HIDDEN_GEMS_MAX_LIMIT,
  DESTINATION_PLACEHOLDER_PATH,
  sanitizePublicSources,
  isEligibleHiddenGemRow,
  normalizeHiddenGemRecord,
  attachDeterministicRelatedDestinations,
  buildHiddenGemsCatalog,
  parseHiddenGemsQuery,
  filterHiddenGems,
  paginateHiddenGems,
  buildHiddenGemsFacets
};
