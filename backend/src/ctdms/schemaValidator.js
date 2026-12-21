import { isBlockedHostname, validateExternalImageUrl } from '../utils/urlSecurity.js';

export const ALLOWED_PUBLICATION_STATUSES = new Set([
  'publishable',
  'publishable_with_advisory',
  'informational_only',
  'pending_verification',
  'rejected_merged'
]);

export const ALLOWED_PHYSICAL_ACCESSIBILITY = new Set(['easy', 'moderate', 'difficult', 'unknown']);

export const ALLOWED_PUBLIC_ACCESS_STATUS = new Set([
  'open',
  'permission_required',
  'seasonal',
  'temporarily_closed',
  'restricted',
  'unconfirmed'
]);

export const ALLOWED_TRAVEL_ADVISORY_STATUS = new Set([
  'none_identified',
  'precautions_required',
  'significant_hazards',
  'visit_not_recommended',
  'insufficient_info'
]);

export const ALLOWED_MAP_VERIFICATION_STATUS = new Set([
  'verified_pin',
  'verified_entrance',
  'map_search_only',
  'unverified'
]);

export const ALLOWED_FEE_STATUSES = new Set(['confirmed_free', 'confirmed_paid', 'free', 'paid', 'unconfirmed']);
export const ALLOWED_HOURS_STATUSES = new Set(['verified_schedule', 'daylight_only', 'unconfirmed']);
export const ALLOWED_IMAGE_LICENSES = /^(CC[\s-]*(?:BY(?:-SA)?|0)|Public\s*domain|PD)$/i;

export const DEFAULT_DISTRICT_BBOXES = {
  purulia: { minLat: 22.65, maxLat: 23.85, minLon: 85.75, maxLon: 86.95 },
  darjeeling: { minLat: 26.65, maxLat: 27.25, minLon: 87.95, maxLon: 88.55 },
  kalimpong: { minLat: 26.84, maxLat: 27.22, minLon: 88.42, maxLon: 88.92 },
  jalpaiguri: { minLat: 26.40, maxLat: 27.04, minLon: 88.35, maxLon: 89.15 },
  alipurduar: { minLat: 26.38, maxLat: 26.88, minLon: 89.05, maxLon: 89.88 }
};

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function getSourceIdKey(src) {
  return src?.id || src?.sourceId || null;
}

function getAccommodationDistrictSlug(acc, defaultSlug) {
  return acc?.districtSlug || defaultSlug;
}

function normalizeHighlights(val) {
  if (val == null) return null;
  if (Array.isArray(val)) return val.map(String).join(', ');
  return String(val);
}

function validateMapUrlContract(spot) {
  if (!isNonEmptyString(spot.mapUrl)) return false;
  try {
    const parsed = new URL(spot.mapUrl);
    if (parsed.protocol !== 'https:') return false;
    if (spot.mapVerificationStatus === 'map_search_only') {
      return spot.mapUrl.includes('google.com/maps/search/');
    }
    return parsed.hostname.includes('google.');
  } catch {
    return false;
  }
}

/**
 * Validates an image candidate object against Stage 10 CIMS provenance & security rules.
 */
export function validateImageCandidateRecord(cand, knownPlaceRefs = new Set()) {
  const errors = [];
  const warnings = [];
  const slug = cand?.spotSlug || cand?.destinationSlug || cand?.commonsTitle || 'unknown-image';

  const provider = cand?.providerName || cand?.imageSource || '';
  const hasProviderIdentity = isNonEmptyString(cand?.commonsTitle) || isNonEmptyString(cand?.altTitle) || isNonEmptyString(cand?.providerImageId);
  if (!isNonEmptyString(provider) || !hasProviderIdentity) {
    errors.push(`Image candidate '${slug}' missing providerName/imageSource or commonsTitle/providerImageId.`);
  }

  const displayUrl = cand?.displayUrl || cand?.candidateDisplayUrl;
  const displayCheck = validateExternalImageUrl(displayUrl, { allowHttp: false });
  if (!displayCheck.valid) {
    errors.push(`Image candidate '${slug}' invalid/unsafe displayUrl: ${displayCheck.error}`);
  }

  const sourcePageUrl = cand?.sourcePageUrl;
  const sourceCheck = validateExternalImageUrl(sourcePageUrl, { allowHttp: false });
  if (!sourceCheck.valid) {
    errors.push(`Image candidate '${slug}' invalid/unsafe sourcePageUrl: ${sourceCheck.error}`);
  }

  if (cand?.thumbnailUrl) {
    const thumbCheck = validateExternalImageUrl(cand.thumbnailUrl, { allowHttp: false });
    if (!thumbCheck.valid) {
      errors.push(`Image candidate '${slug}' invalid thumbnailUrl: ${thumbCheck.error}`);
    }
  }

  const photographer = cand?.photographerName || cand?.photographer || cand?.attributionText || cand?.attribution;
  if (!isNonEmptyString(photographer)) {
    errors.push(`Image candidate '${slug}' missing photographer or attribution.`);
  }

  const license = (cand?.licenseName || cand?.license || '').trim();
  const isAllowedLicense =
    ALLOWED_IMAGE_LICENSES.test(license) ||
    /^CC[\s-]*(?:BY(?:-SA)?|0)\s*\d/i.test(license);
  if (!isAllowedLicense) {
    errors.push(`Image candidate '${slug}' uses unsupported or unapproved license '${license}'.`);
  }

  const isVerifiedAuth =
    cand?.authenticityVerified === true ||
    cand?.verificationStatus === 'verified' ||
    cand?.cimsAction === 'preserve_existing_cims';
  if (!isVerifiedAuth) {
    errors.push(`Image candidate '${slug}' lacks verified authenticity evidence.`);
  }

  const placeRef = cand?.spotSourceId || cand?.destinationSourceId;
  if (knownPlaceRefs.size > 0 && placeRef && !knownPlaceRefs.has(placeRef)) {
    errors.push(`Image candidate '${slug}' references unknown destination '${placeRef}'.`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Validates all destinations, accommodations, distances, sources, and image candidates
 * loaded by manifestLoader according to Stage 5 & Stage 10 contracts.
 */
export function validateLoadedDataset(loadedManifest, options = {}) {
  const {
    customBbox = null,
    legacyCompatibilityMode = Boolean(loadedManifest?.policyFlags?.legacyCompatibilityMode)
  } = options;

  const errors = [];
  const warnings = [];
  const legacyDifferences = [];

  const {
    stateSlug,
    districtSlug,
    districtIdExpected,
    datasets
  } = loadedManifest;

  const {
    destinations = [],
    accommodations = [],
    distances = [],
    imageCandidates = [],
    sources = []
  } = datasets;

  const bbox = customBbox || loadedManifest.policyFlags?.districtBbox || DEFAULT_DISTRICT_BBOXES[districtSlug] || null;

  // 1. Validate Sources
  const srcIdSet = new Set();
  for (const s of sources) {
    const sId = getSourceIdKey(s);
    if (!isNonEmptyString(sId) || !isNonEmptyString(s.title)) {
      errors.push(`Source entry missing id/sourceId or title.`);
      continue;
    }
    if (srcIdSet.has(sId)) {
      errors.push(`Duplicate research source ID '${sId}'.`);
    }
    srcIdSet.add(sId);
  }

  // 2. Validate Accommodations
  const accIdSet = new Set();
  for (const a of accommodations) {
    if (!isNonEmptyString(a.sourceId) || !isNonEmptyString(a.name) || !isNonEmptyString(a.zoneName) || !isNonEmptyString(a.accommodationType)) {
      errors.push(`Accommodation missing required identity field (sourceId/name/zoneName/accommodationType).`);
      continue;
    }
    if (accIdSet.has(a.sourceId)) {
      errors.push(`Duplicate accommodation sourceId '${a.sourceId}'.`);
    }
    accIdSet.add(a.sourceId);

    const accDistrict = getAccommodationDistrictSlug(a, districtSlug);
    if (accDistrict !== districtSlug) {
      errors.push(`Accommodation '${a.sourceId}' belongs to '${accDistrict}', expected '${districtSlug}'.`);
    }
    if (a.stateSlug && a.stateSlug !== stateSlug) {
      errors.push(`Accommodation '${a.sourceId}' stateSlug '${a.stateSlug}' != '${stateSlug}'.`);
    }
    if (a.imageUrl != null) {
      if (String(a.imageUrl).length > 500) {
        errors.push(`Accommodation '${a.sourceId}' imageUrl exceeds 500 chars.`);
      }
      const imgCheck = validateExternalImageUrl(a.imageUrl, { allowHttp: false });
      if (!imgCheck.valid) {
        errors.push(`Accommodation '${a.sourceId}' invalid/unsafe imageUrl: ${imgCheck.error}`);
      }
    }
  }

  // 3. Validate Destinations
  const destSourceIds = new Set();
  const destSlugs = new Set();

  for (const d of destinations) {
    const label = d?.slug || d?.sourceId || d?.name || 'unknown-spot';

    if (!isNonEmptyString(d.sourceId) || !isNonEmptyString(d.slug) || !isNonEmptyString(d.name)) {
      errors.push(`[${districtSlug}] Destination missing required identity (sourceId/slug/name): ${label}`);
      continue;
    }
    if (d.name.length > 150 || d.slug.length > 150 || d.sourceId.length > 100) {
      errors.push(`[${districtSlug}] Destination '${label}' exceeds database VARCHAR column length limits.`);
    }
    if (!isNonEmptyString(d.description)) {
      errors.push(`[${districtSlug}] Destination '${label}' missing description.`);
    }
    if (!isNonEmptyString(d.category)) {
      errors.push(`[${districtSlug}] Destination '${label}' missing category.`);
    }
    if (d.stateSlug !== stateSlug) {
      errors.push(`[${districtSlug}] Hierarchy mismatch on '${label}': stateSlug '${d.stateSlug}' != '${stateSlug}'.`);
    }
    if (d.districtSlug !== districtSlug) {
      errors.push(`[${districtSlug}] Hierarchy mismatch on '${label}': districtSlug '${d.districtSlug}' != '${districtSlug}'.`);
    }
    if (d.districtIdReference != null && d.districtIdReference !== districtIdExpected) {
      errors.push(`[${districtSlug}] Expected districtId ${districtIdExpected} mismatch on '${label}': got ${d.districtIdReference}.`);
    }

    if (destSourceIds.has(d.sourceId)) {
      errors.push(`[${districtSlug}] Duplicate sourceId in manifest: '${d.sourceId}'.`);
    }
    destSourceIds.add(d.sourceId);

    if (destSlugs.has(d.slug)) {
      errors.push(`[${districtSlug}] Duplicate slug in manifest: '${d.slug}'.`);
    }
    destSlugs.add(d.slug);

    if (d.alternativeNames != null && !Array.isArray(d.alternativeNames)) {
      errors.push(`[${districtSlug}] alternativeNames must be an array on '${label}'.`);
    }

    // Editorial Classification Contract
    if (Boolean(d.isTopRated) === Boolean(d.isOffbeat)) {
      errors.push(`[${districtSlug}] Editorial classification error on '${label}': isTopRated XOR isOffbeat violated.`);
    }
    if (!isNonEmptyString(d.badge)) {
      errors.push(`[${districtSlug}] Missing editorial badge on '${label}'.`);
    }
    if (d.ratingValue !== null && d.ratingValue !== undefined) {
      errors.push(`[${districtSlug}] ratingValue must remain null (anti-fabrication rule) on '${label}'.`);
    }

    // Enum contracts (strict MySQL schema values)
    const pubStatus = d.publicationStatus;
    if (!ALLOWED_PUBLICATION_STATUSES.has(pubStatus)) {
      errors.push(`[${districtSlug}] Unsupported publicationStatus '${pubStatus}' on '${label}'.`);
    }
    if (!ALLOWED_PHYSICAL_ACCESSIBILITY.has(d.physicalAccessibility || 'unknown')) {
      errors.push(`[${districtSlug}] Invalid physicalAccessibility '${d.physicalAccessibility}' on '${label}'.`);
    }
    if (!ALLOWED_PUBLIC_ACCESS_STATUS.has(d.publicAccessStatus || 'unconfirmed')) {
      errors.push(`[${districtSlug}] Invalid publicAccessStatus '${d.publicAccessStatus}' on '${label}'.`);
    }
    if (!ALLOWED_TRAVEL_ADVISORY_STATUS.has(d.travelAdvisoryStatus || 'insufficient_info')) {
      errors.push(`[${districtSlug}] Invalid travelAdvisoryStatus '${d.travelAdvisoryStatus}' on '${label}'.`);
    }
    if (!ALLOWED_MAP_VERIFICATION_STATUS.has(d.mapVerificationStatus)) {
      errors.push(`[${districtSlug}] Invalid mapVerificationStatus '${d.mapVerificationStatus}' on '${label}'.`);
    }

    // Coordinate & Maps contract
    if (d.mapVerificationStatus === 'map_search_only') {
      if (d.latitude !== null && d.latitude !== undefined) {
        errors.push(`[${districtSlug}] map_search_only invariant broken on '${label}': latitude must be null.`);
      }
      if (d.longitude !== null && d.longitude !== undefined) {
        errors.push(`[${districtSlug}] map_search_only invariant broken on '${label}': longitude must be null.`);
      }
      if (d.directionsEnabled !== false) {
        if (legacyCompatibilityMode && loadedManifest.policyFlags?.allowLegacyDirectionsTrue) {
          legacyDifferences.push(
            `[LEGACY_DIFF] Spot '${label}' has mapVerificationStatus='map_search_only' with directionsEnabled=true (preserved in read-only legacy JSON).`
          );
        } else {
          errors.push(`[${districtSlug}] map_search_only invariant broken on '${label}': directionsEnabled must be false.`);
        }
      }
      if (!validateMapUrlContract(d)) {
        errors.push(`[${districtSlug}] map_search_only spot '${label}' must supply a valid https Google Maps search URL.`);
      }
    } else if (d.mapVerificationStatus === 'verified_pin' || d.mapVerificationStatus === 'verified_entrance') {
      if (typeof d.latitude !== 'number' || !Number.isFinite(d.latitude) || typeof d.longitude !== 'number' || !Number.isFinite(d.longitude)) {
        errors.push(`[${districtSlug}] Verified pin '${label}' must provide finite numeric latitude and longitude.`);
      } else {
        if (d.latitude < -90 || d.latitude > 90 || d.longitude < -180 || d.longitude > 180) {
          errors.push(`[${districtSlug}] Out-of-range WGS84 coordinates (${d.latitude}, ${d.longitude}) on '${label}'.`);
        } else if (bbox && (d.latitude < bbox.minLat || d.latitude > bbox.maxLat || d.longitude < bbox.minLon || d.longitude > bbox.maxLon)) {
          errors.push(`[${districtSlug}] Coordinates (${d.latitude}, ${d.longitude}) outside district bbox on '${label}'.`);
        }
      }
      if (!validateMapUrlContract(d)) {
        errors.push(`[${districtSlug}] Verified coordinate spot '${label}' has invalid mapUrl.`);
      }
    }

    // Visitor info anti-fabrication checks
    if (d.visitorInfo) {
      if (d.visitorInfo.entryFeeStatus && !ALLOWED_FEE_STATUSES.has(d.visitorInfo.entryFeeStatus)) {
        errors.push(`[${districtSlug}] Invalid visitorInfo.entryFeeStatus '${d.visitorInfo.entryFeeStatus}' on '${label}'.`);
      }
      if (d.visitorInfo.openingHoursStatus && !ALLOWED_HOURS_STATUSES.has(d.visitorInfo.openingHoursStatus)) {
        errors.push(`[${districtSlug}] Invalid visitorInfo.openingHoursStatus '${d.visitorInfo.openingHoursStatus}' on '${label}'.`);
      }
      const feeTextCombined = `${d.visitorInfo.entryFeeText || ''} ${d.visitorInfo.entryFeeNote || ''}`.trim();
      if (d.visitorInfo.entryFeeStatus === 'unconfirmed' && /₹\s*0|\bfree\b/i.test(feeTextCombined)) {
        errors.push(`[${districtSlug}] Unconfirmed entry fee fabricated as Free/₹0 on '${label}'.`);
      }
    }

    // Foreign-key reference integrity within manifest
    for (const accId of d.accommodationIds || []) {
      if (!accIdSet.has(accId)) {
        errors.push(`[${districtSlug}] Spot '${label}' references unknown accommodation '${accId}'.`);
      }
    }
    for (const stDist of d.verifiedStayDistances || []) {
      if (!accIdSet.has(stDist.accommodationId)) {
        errors.push(`[${districtSlug}] Spot '${label}' verifiedStayDistances references unknown accommodation '${stDist.accommodationId}'.`);
      }
    }
    for (const sId of d.sourceIds || []) {
      if (!srcIdSet.has(sId)) {
        errors.push(`[${districtSlug}] Spot '${label}' references unknown research source '${sId}'.`);
      }
    }

    // Highlights string/array normalization sanity
    if (d.highlights != null && normalizeHighlights(d.highlights).length > 65535) {
      errors.push(`[${districtSlug}] highlights too long on '${label}'.`);
    }
  }

  // 4. Validate Distances (road vs trek separation)
  for (const distRow of distances) {
    const slugRef = distRow.destinationSlug || distRow.spotSlug;
    const srcRef = distRow.destinationSourceId;
    const accRef = distRow.accommodationSourceId || distRow.accommodationId;

    if (slugRef && !destSlugs.has(slugRef)) {
      errors.push(`[${districtSlug}] Distance references unknown destination slug '${slugRef}'.`);
    }
    if (srcRef && !destSourceIds.has(srcRef)) {
      errors.push(`[${districtSlug}] Distance references unknown destination sourceId '${srcRef}'.`);
    }
    if (!accRef || !accIdSet.has(accRef)) {
      errors.push(`[${districtSlug}] Distance references unknown accommodation '${accRef}'.`);
    }

    const mode = distRow.routeSegmentType || distRow.distanceMode || distRow.travelMode;
    const status = distRow.verificationStatus || '';

    if (mode === 'trek_only_final_segment' || mode === 'trek_trail_and_road_hybrid' || status === 'trek_only_final_segment') {
      const roadVal = distRow.roadDistanceKm ?? null;
      if (roadVal !== null) {
        errors.push(`[${districtSlug}] Trek segment '${slugRef}->${accRef}' illegally populates roadDistanceKm=${roadVal} (must be null).`);
      }
    }
    if (status === 'unknown_coordinates_unpinned' || mode === 'unknown') {
      const roadVal = distRow.roadDistanceKm ?? distRow.distanceKm ?? null;
      if (roadVal !== null) {
        errors.push(`[${districtSlug}] Unpinned record '${slugRef}->${accRef}' must keep road/distanceKm null.`);
      }
    }
    if (mode === 'road_driving' || status === 'verified_osrm_road_driving') {
      const dKm = distRow.roadDistanceKm !== undefined ? distRow.roadDistanceKm : distRow.distanceKm;
      if (typeof dKm !== 'number' || !Number.isFinite(dKm) || dKm < 0) {
        errors.push(`[${districtSlug}] Driving distance invalid on '${slugRef}->${accRef}': ${dKm}.`);
      }
    }
  }

  // 5. Validate Image Candidates
  for (const cand of imageCandidates) {
    const res = validateImageCandidateRecord(cand, destSourceIds);
    errors.push(...res.errors);
    warnings.push(...res.warnings);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    legacyDifferences,
    counts: {
      destinations: destinations.length,
      accommodations: accommodations.length,
      distances: distances.length,
      imageCandidates: imageCandidates.length,
      sources: sources.length
    }
  };
}

export default {
  ALLOWED_PUBLICATION_STATUSES,
  ALLOWED_PHYSICAL_ACCESSIBILITY,
  ALLOWED_PUBLIC_ACCESS_STATUS,
  ALLOWED_TRAVEL_ADVISORY_STATUS,
  ALLOWED_MAP_VERIFICATION_STATUS,
  ALLOWED_FEE_STATUSES,
  ALLOWED_HOURS_STATUSES,
  DEFAULT_DISTRICT_BBOXES,
  validateImageCandidateRecord,
  validateLoadedDataset
};
