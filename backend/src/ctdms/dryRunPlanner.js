import crypto from 'node:crypto';
import {
  canonicalJson,
  computeDatabaseFingerprint,
  fetchDistrictContext,
  formatDbDate,
  normalizeDecimal,
  parseDbJson
} from './ctdmsRepository.js';
import { assertAllowedTargetDatabaseName } from './dbSafety.js';
import { loadManifest } from './manifestLoader.js';
import { reconcileManifestWithDb } from './reconciliationEngine.js';
import { validateLoadedDataset } from './schemaValidator.js';

export const PLACE_PLACEHOLDER = '/images/destination-placeholder.svg';

function normalizeHighlightsValue(val) {
  if (val == null || val === '') return null;
  return Array.isArray(val) ? val.map(String).join(', ') : String(val);
}

function buildTargetAccommodationFields(acc, stateId, districtId, existingAcc, policyFlags = {}) {
  const preserveNonNullImg = policyFlags.preserveExistingNonNullAccImages !== false;
  const targetImageUrl =
    acc.imageUrl != null
      ? acc.imageUrl
      : (preserveNonNullImg && existingAcc?.image_url ? existingAcc.image_url : null);

  const verificationStatus = ['verified_operational', 'operator_listed', 'unverified'].includes(acc.verificationStatus)
    ? acc.verificationStatus
    : 'operator_listed';

  const safetyPayload =
    acc.safetyEvidence && typeof acc.safetyEvidence === 'object'
      ? acc.safetyEvidence
      : {
          note: acc.safetyEvidence || null,
          coordVerificationStatus: acc.coordVerificationStatus || null
        };

  return {
    source_id: acc.sourceId,
    state_id: stateId,
    district_id: districtId,
    zone_name: acc.zoneName,
    name: acc.name,
    accommodation_type: acc.accommodationType,
    operator_name: acc.operatorName ?? existingAcc?.operator_name ?? null,
    registration_info: acc.registrationInfo ?? existingAcc?.registration_info ?? null,
    address: acc.address ?? existingAcc?.address ?? null,
    pincode: acc.pincode ?? existingAcc?.pincode ?? null,
    phone: acc.phone ?? existingAcc?.phone ?? null,
    email: acc.email ?? existingAcc?.email ?? null,
    official_website: acc.officialWebsite ?? existingAcc?.official_website ?? null,
    booking_url: acc.bookingUrl ?? existingAcc?.booking_url ?? null,
    google_maps_url: acc.googleMapsUrl ?? existingAcc?.google_maps_url ?? null,
    image_url: targetImageUrl,
    latitude: acc.latitude !== undefined ? normalizeDecimal(acc.latitude) : normalizeDecimal(existingAcc?.latitude),
    longitude: acc.longitude !== undefined ? normalizeDecimal(acc.longitude) : normalizeDecimal(existingAcc?.longitude),
    tariff_range: acc.tariffRange ?? existingAcc?.tariff_range ?? null,
    published_facilities_json: acc.publishedFacilities || [],
    safety_evidence_json: safetyPayload,
    verification_status: verificationStatus,
    last_verified_at: acc.lastVerifiedAt ? formatDbDate(acc.lastVerifiedAt) : null
  };
}

function serializeDbAccForCompare(row) {
  return {
    source_id: row.source_id,
    state_id: row.state_id,
    district_id: row.district_id,
    zone_name: row.zone_name,
    name: row.name,
    accommodation_type: row.accommodation_type,
    operator_name: row.operator_name ?? null,
    registration_info: row.registration_info ?? null,
    address: row.address ?? null,
    pincode: row.pincode ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    official_website: row.official_website ?? null,
    booking_url: row.booking_url ?? null,
    google_maps_url: row.google_maps_url ?? null,
    image_url: row.image_url ?? null,
    latitude: normalizeDecimal(row.latitude),
    longitude: normalizeDecimal(row.longitude),
    tariff_range: row.tariff_range ?? null,
    published_facilities_json: parseDbJson(row.published_facilities_json, []),
    safety_evidence_json: parseDbJson(row.safety_evidence_json, {}),
    verification_status: row.verification_status,
    last_verified_at: formatDbDate(row.last_verified_at)
  };
}

function buildTargetPlaceFields(spot, stateId, districtId, idx, existingPlace, { preserveCoreIdentity = false } = {}) {
  const preserveField = (existingVal, candidateVal) => {
    if (!preserveCoreIdentity) return candidateVal ?? null;
    if (existingVal !== null && existingVal !== undefined && String(existingVal).trim() !== '') {
      return existingVal;
    }
    return candidateVal ?? null;
  };

  // Preserve verified live image_url if DB already holds a valid non-placeholder URL
  const hasExistingImageUrl =
    existingPlace?.image_url &&
    existingPlace.image_url !== PLACE_PLACEHOLDER;

  const fallbackImageUrl = hasExistingImageUrl ? existingPlace.image_url : PLACE_PLACEHOLDER;

  return {
    source_id: spot.sourceId,
    state_id: stateId,
    district_id: districtId,
    administrative_block: spot.administrativeBlock ?? existingPlace?.administrative_block ?? null,
    name: preserveCoreIdentity && existingPlace ? existingPlace.name : spot.name,
    bengali_name: spot.bengaliName ?? existingPlace?.bengali_name ?? null,
    alternative_names: spot.alternativeNames || [],
    slug: existingPlace ? existingPlace.slug : spot.slug,
    category: preserveCoreIdentity && existingPlace ? existingPlace.category : spot.category,
    secondary_categories: spot.secondaryCategories || [],
    location: preserveField(existingPlace?.location, spot.location),
    nearest_town_village: spot.nearestTownVillage ?? existingPlace?.nearest_town_village ?? null,
    parent_place_slug: spot.parentPlaceSlug ?? existingPlace?.parent_place_slug ?? null,
    description: preserveField(existingPlace?.description, spot.description),
    about_text: spot.aboutText ?? existingPlace?.about_text ?? null,
    history_text: spot.historyText ?? existingPlace?.history_text ?? null,
    cultural_natural_significance:
      spot.culturalNaturalSignificance ?? existingPlace?.cultural_natural_significance ?? null,
    local_legends: spot.localLegends ?? existingPlace?.local_legends ?? null,
    image_url: existingPlace ? existingPlace.image_url : fallbackImageUrl,
    map_query: preserveField(existingPlace?.map_query, spot.mapQuery),
    map_url: preserveField(existingPlace?.map_url, spot.mapUrl),
    latitude: normalizeDecimal(spot.latitude),
    longitude: normalizeDecimal(spot.longitude),
    map_verification_status: spot.mapVerificationStatus,
    google_place_id: spot.googlePlaceId ?? existingPlace?.google_place_id ?? null,
    directions_enabled: spot.directionsEnabled ? 1 : 0,
    physical_accessibility: spot.physicalAccessibility || 'unknown',
    public_access_status: spot.publicAccessStatus || 'unconfirmed',
    travel_advisory_status: spot.travelAdvisoryStatus || 'insufficient_info',
    publication_status: spot.publicationStatus,
    decision_reason: spot.decisionReason ?? existingPlace?.decision_reason ?? null,
    highlights: preserveField(existingPlace?.highlights, normalizeHighlightsValue(spot.highlights)),
    things_to_do: spot.thingsToDo || [],
    local_food_culture: spot.localFoodCulture ?? existingPlace?.local_food_culture ?? null,
    nearby_attractions_json: spot.nearbyAttractions || [],
    best_time_to_visit: spot.bestTimeToVisit ?? existingPlace?.best_time_to_visit ?? null,
    visitor_info_json: spot.visitorInfo || {},
    transport_info_json: spot.transportInfo || {},
    accessibility_details_json: spot.accessibilityDetails || {},
    safety_notes: spot.safetyNotes ?? existingPlace?.safety_notes ?? null,
    budget_info_json: spot.budgetInfo ?? null,
    verification_metadata_json: spot.verificationMetadata || {},
    badge: preserveField(existingPlace?.badge, spot.badge || 'Attraction'),
    is_popular: spot.isPopular ? 1 : 0,
    is_offbeat: spot.isOffbeat ? 1 : 0,
    is_top_rated: spot.isTopRated ? 1 : 0,
    rating_value: null,
    rating_scale: spot.ratingValue != null && spot.ratingScale != null ? Number(spot.ratingScale) : null,
    rating_source: spot.ratingValue != null ? (spot.ratingSource ?? null) : null,
    rating_review_count: spot.ratingValue != null ? (spot.ratingReviewCount ?? null) : null,
    rating_last_checked: spot.ratingValue != null ? formatDbDate(spot.ratingLastChecked) : null,
    display_order: existingPlace?.display_order ?? idx + 1
  };
}

function serializeDbPlaceForCompare(row) {
  return {
    source_id: row.source_id,
    state_id: row.state_id,
    district_id: row.district_id,
    administrative_block: row.administrative_block ?? null,
    name: row.name,
    bengali_name: row.bengali_name ?? null,
    alternative_names: parseDbJson(row.alternative_names, []),
    slug: row.slug,
    category: row.category ?? null,
    secondary_categories: parseDbJson(row.secondary_categories, []),
    location: row.location ?? null,
    nearest_town_village: row.nearest_town_village ?? null,
    parent_place_slug: row.parent_place_slug ?? null,
    description: row.description ?? null,
    about_text: row.about_text ?? null,
    history_text: row.history_text ?? null,
    cultural_natural_significance: row.cultural_natural_significance ?? null,
    local_legends: row.local_legends ?? null,
    image_url: row.image_url ?? null,
    map_query: row.map_query ?? null,
    map_url: row.map_url ?? null,
    latitude: normalizeDecimal(row.latitude),
    longitude: normalizeDecimal(row.longitude),
    map_verification_status: row.map_verification_status,
    google_place_id: row.google_place_id ?? null,
    directions_enabled: Number(row.directions_enabled) ? 1 : 0,
    physical_accessibility: row.physical_accessibility,
    public_access_status: row.public_access_status,
    travel_advisory_status: row.travel_advisory_status,
    publication_status: row.publication_status,
    decision_reason: row.decision_reason ?? null,
    highlights: row.highlights ?? null,
    things_to_do: parseDbJson(row.things_to_do, []),
    local_food_culture: row.local_food_culture ?? null,
    nearby_attractions_json: parseDbJson(row.nearby_attractions_json, []),
    best_time_to_visit: row.best_time_to_visit ?? null,
    visitor_info_json: parseDbJson(row.visitor_info_json, {}),
    transport_info_json: parseDbJson(row.transport_info_json, {}),
    accessibility_details_json: parseDbJson(row.accessibility_details_json, {}),
    safety_notes: row.safety_notes ?? null,
    budget_info_json: parseDbJson(row.budget_info_json, null),
    verification_metadata_json: parseDbJson(row.verification_metadata_json, {}),
    badge: row.badge ?? null,
    is_popular: Number(row.is_popular) ? 1 : 0,
    is_offbeat: Number(row.is_offbeat) ? 1 : 0,
    is_top_rated: Number(row.is_top_rated) ? 1 : 0,
    rating_value: normalizeDecimal(row.rating_value),
    rating_scale: row.rating_scale != null ? Number(row.rating_scale) : null,
    rating_source: row.rating_source ?? null,
    rating_review_count: row.rating_review_count ?? null,
    rating_last_checked: formatDbDate(row.rating_last_checked),
    display_order: row.display_order
  };
}

function computeFieldDiffs(beforeObj, afterObj) {
  const diffs = {};
  for (const key of Object.keys(afterObj)) {
    const bCanon = canonicalJson(beforeObj[key]);
    const aCanon = canonicalJson(afterObj[key]);
    if (bCanon !== aCanon) {
      diffs[key] = { before: beforeObj[key], after: afterObj[key] };
    }
  }
  return diffs;
}

function buildDesiredStayLinksForPlace(spot, distancesList) {
  const map = new Map();
  // Priority 1: verifiedStayDistances embedded inside spot (Darjeeling pattern)
  if (Array.isArray(spot.verifiedStayDistances) && spot.verifiedStayDistances.length > 0) {
    for (const dRow of spot.verifiedStayDistances) {
      const isKnown = dRow.distanceMode !== 'unknown' && dRow.distanceKm != null;
      const distKm = isKnown ? Number(Number(dRow.distanceKm).toFixed(2)) : null;
      const distNotes = isKnown
        ? dRow.distanceMode === 'local_same_locality'
          ? 'Located in immediate locality'
          : `~${Number(dRow.distanceKm).toFixed(1).replace(/\.0$/, '')} km by road`
        : null;
      map.set(dRow.accommodationId, {
        accommodationSourceId: dRow.accommodationId,
        distance_km: distKm,
        distance_notes: distNotes
      });
    }
  } else {
    // Priority 2: explicit accommodationIds + external distance register rows (Purulia / Batch 01 pattern)
    const distByAcc = new Map();
    for (const dRow of distancesList || []) {
      const dSlug = dRow.destinationSlug || dRow.spotSlug;
      const dSrc = dRow.destinationSourceId;
      if (dSrc === spot.sourceId || dSlug === spot.slug) {
        distByAcc.set(dRow.accommodationSourceId || dRow.accommodationId, dRow);
      }
    }
    for (const accSrcId of spot.accommodationIds || []) {
      const dr = distByAcc.get(accSrcId);
      const mode = dr?.routeSegmentType || dr?.distanceMode;
      const rawKm = dr?.roadDistanceKm !== undefined ? dr.roadDistanceKm : dr?.distanceKm;
      const isRoadKnown =
        dr &&
        mode !== 'trek_only_final_segment' &&
        mode !== 'trek_trail_and_road_hybrid' &&
        mode !== 'unknown' &&
        rawKm != null;
      map.set(accSrcId, {
        accommodationSourceId: accSrcId,
        distance_km: isRoadKnown ? Number(Number(rawKm).toFixed(2)) : null,
        distance_notes:
          dr?.distanceNotes ??
          (isRoadKnown ? `~${Number(rawKm).toFixed(1).replace(/\.0$/, '')} km by road` : null)
      });
    }
  }
  return [...map.values()].sort((a, b) => a.accommodationSourceId.localeCompare(b.accommodationSourceId));
}

function buildDesiredSourcesForPlace(spot, srcById, districtSlug) {
  const desired = [];
  for (const sId of spot.sourceIds || []) {
    const src = srcById.get(sId);
    if (!src) continue;
    desired.push({
      source_title: src.title,
      source_url: src.url || null,
      publisher: src.publisher || 'Explore India Verified Source Register',
      source_type: src.sourceType || src.type || 'verified_reference',
      publication_date: src.publicationDate ?? null,
      accessed_at: formatDbDate(src.accessedAt || src.accessedDate || '2026-12-06'),
      last_verified_at: formatDbDate(src.lastVerifiedAt || src.accessedDate || src.accessedAt || '2026-12-06'),
      supported_fields_json: districtSlug === 'darjeeling'
        ? ['identity', 'geography_and_access']
        : ['identity', 'geography_or_context'],
      limitations: src.limitations ?? null
    });
  }
  return desired.sort((a, b) =>
    `${a.source_title}|${a.source_url}`.localeCompare(`${b.source_title}|${b.source_url}`)
  );
}

/**
 * Generates a pure zero-write deterministic dry-run plan and human-readable summary.
 */
export async function generateDryRunPlan(conn, {
  manifestPath,
  manifestLoaded = null,
  targetDatabase,
  approvedRoots,
  customBbox = null,
  allowProtectedLegacyIdsInTest = false
}) {
  const safeTargetDb = assertAllowedTargetDatabaseName(targetDatabase);
  const loaded = manifestLoaded || loadManifest(manifestPath, { approvedRoots });

  const dbContext = await fetchDistrictContext(conn, safeTargetDb, loaded.stateSlug, loaded.districtSlug);
  const baselineFingerprint = await computeDatabaseFingerprint(conn, safeTargetDb, dbContext.district?.id);

  const validation = validateLoadedDataset(loaded, { customBbox });
  const reconciliation = reconcileManifestWithDb(loaded, dbContext, {
    allowProtectedLegacyIdsInTest: allowProtectedLegacyIdsInTest || Boolean(loaded.policyFlags?.allowProtectedLegacyIdsInTest)
  });

  const stateId = dbContext.state?.id || null;
  const districtId = dbContext.district?.id || null;

  // District about_description diff (preserve existing non-null when preserveCore or check exact)
  let districtUpdate = null;
  if (dbContext.district && loaded.districtAbout != null) {
    const currentAbout = dbContext.district.about_description;
    if (!currentAbout && loaded.districtAbout !== currentAbout) {
      districtUpdate = {
        districtId,
        field: 'about_description',
        before: currentAbout,
        after: loaded.districtAbout
      };
    }
  }

  // Classify Accommodations
  const accOperations = [];
  for (const res of reconciliation.accommodationResults) {
    const acc = res.accommodation;
    if (res.blocked) {
      accOperations.push({
        operation: 'BLOCKED',
        sourceId: acc.sourceId,
        name: acc.name,
        existingId: res.matchedAccId,
        reasons: res.conflicts,
        fields: null,
        diffs: {}
      });
      continue;
    }
    if (!stateId || !districtId) {
      accOperations.push({
        operation: 'REJECTED',
        sourceId: acc.sourceId,
        name: acc.name,
        existingId: null,
        reasons: [{ code: 'MISSING_PARENT_ADMIN', detail: 'Target state or district missing.' }],
        fields: null,
        diffs: {}
      });
      continue;
    }
    const targetFields = buildTargetAccommodationFields(acc, stateId, districtId, res.matchedAcc, loaded.policyFlags);
    if (!res.matchedAcc) {
      accOperations.push({
        operation: 'ADDED',
        sourceId: acc.sourceId,
        name: acc.name,
        existingId: null,
        fields: targetFields,
        diffs: targetFields
      });
    } else {
      const before = serializeDbAccForCompare(res.matchedAcc);
      const diffs = computeFieldDiffs(before, targetFields);
      accOperations.push({
        operation: Object.keys(diffs).length > 0 ? 'UPDATED' : 'UNCHANGED',
        sourceId: acc.sourceId,
        name: acc.name,
        existingId: res.matchedAcc.id,
        fields: targetFields,
        diffs
      });
    }
  }

  // Build existing child relation lookup maps for idempotent link/source diffing
  const existingLinksByPlace = new Map();
  for (const row of dbContext.stayLinks || []) {
    if (!existingLinksByPlace.has(row.place_id)) existingLinksByPlace.set(row.place_id, []);
    existingLinksByPlace.get(row.place_id).push({
      accommodationSourceId: row.accommodation_source_id,
      distance_km: row.distance_km != null ? Number(Number(row.distance_km).toFixed(2)) : null,
      distance_notes: row.distance_notes ?? null
    });
  }
  for (const list of existingLinksByPlace.values()) {
    list.sort((a, b) => a.accommodationSourceId.localeCompare(b.accommodationSourceId));
  }

  const existingSourcesByPlace = new Map();
  for (const row of dbContext.placeSources || []) {
    if (!existingSourcesByPlace.has(row.place_id)) existingSourcesByPlace.set(row.place_id, []);
    existingSourcesByPlace.get(row.place_id).push({
      source_title: row.source_title,
      source_url: row.source_url ?? null,
      publisher: row.publisher,
      source_type: row.source_type,
      publication_date: row.publication_date ?? null,
      accessed_at: formatDbDate(row.accessed_at),
      last_verified_at: formatDbDate(row.last_verified_at),
      supported_fields_json: parseDbJson(row.supported_fields_json, []),
      limitations: row.limitations ?? null
    });
  }
  for (const list of existingSourcesByPlace.values()) {
    list.sort((a, b) =>
      `${a.source_title}|${a.source_url}`.localeCompare(`${b.source_title}|${b.source_url}`)
    );
  }

  const srcById = new Map((loaded.datasets.sources || []).map((s) => [s.id || s.sourceId, s]));
  const placeOperations = [];

  for (let idx = 0; idx < reconciliation.destinationResults.length; idx += 1) {
    const res = reconciliation.destinationResults[idx];
    const spot = res.destination;

    if (spot.publicationStatus === 'rejected_merged' || spot.publicationStatus === 'pending_verification') {
      placeOperations.push({
        operation: 'REJECTED',
        sourceId: spot.sourceId,
        slug: spot.slug,
        name: spot.name,
        existingId: res.matchedPlaceId,
        reasons: [{ code: 'NON_PUBLICABLE_STATUS', detail: `publicationStatus='${spot.publicationStatus}' excluded from catalog.` }],
        fields: null,
        diffs: {},
        stayLinksChanged: false,
        desiredStayLinks: [],
        sourcesChanged: false,
        desiredSources: []
      });
      continue;
    }

    if (res.blocked || reconciliation.globalBlocks.length > 0 || !validation.valid) {
      const reasons = [
        ...reconciliation.globalBlocks,
        ...res.conflicts
      ];
      if (!validation.valid && reasons.length === 0) {
        reasons.push({ code: 'VALIDATION_FAILED', detail: validation.errors.join(' | ') });
      }
      placeOperations.push({
        operation: res.blocked || reconciliation.globalBlocks.length > 0 ? 'BLOCKED' : 'REJECTED',
        sourceId: spot.sourceId,
        slug: spot.slug,
        name: spot.name,
        existingId: res.matchedPlaceId,
        reasons,
        fields: null,
        diffs: {},
        stayLinksChanged: false,
        desiredStayLinks: [],
        sourcesChanged: false,
        desiredSources: []
      });
      continue;
    }

    const desiredStayLinks = buildDesiredStayLinksForPlace(spot, loaded.datasets.distances);
    const desiredSources = buildDesiredSourcesForPlace(spot, srcById, loaded.districtSlug);
    const targetFields = buildTargetPlaceFields(spot, stateId, districtId, idx, res.matchedPlace, {
      preserveCoreIdentity: res.preserveCoreIdentity
    });

    if (!res.matchedPlace) {
      placeOperations.push({
        operation: 'ADDED',
        sourceId: spot.sourceId,
        slug: spot.slug,
        name: spot.name,
        existingId: null,
        matchMethod: null,
        fields: targetFields,
        diffs: targetFields,
        stayLinksChanged: desiredStayLinks.length > 0,
        desiredStayLinks,
        sourcesChanged: desiredSources.length > 0,
        desiredSources
      });
    } else {
      const before = serializeDbPlaceForCompare(res.matchedPlace);
      const diffs = computeFieldDiffs(before, targetFields);
      const existingLinks = existingLinksByPlace.get(res.matchedPlace.id) || [];
      const existingSources = existingSourcesByPlace.get(res.matchedPlace.id) || [];

      const stayLinksChanged = canonicalJson(existingLinks) !== canonicalJson(desiredStayLinks);
      const sourcesChanged = canonicalJson(existingSources) !== canonicalJson(desiredSources);
      const isChanged = Object.keys(diffs).length > 0 || stayLinksChanged || sourcesChanged;

      placeOperations.push({
        operation: isChanged ? 'UPDATED' : 'UNCHANGED',
        sourceId: spot.sourceId,
        slug: spot.slug,
        name: targetFields.name,
        existingId: res.matchedPlace.id,
        matchMethod: res.matchMethod,
        fields: targetFields,
        diffs,
        stayLinksChanged,
        desiredStayLinks,
        sourcesChanged,
        desiredSources
      });
    }
  }

  // Stage CIMS decisions cleanly (never mutating CIMS during Phase 4)
  const existingCimsByPlaceId = new Map();
  for (const row of dbContext.entityImages || []) {
    if (row.image_role === 'primary' && row.is_active) {
      existingCimsByPlaceId.set(row.place_id, row);
    }
  }
  const placeOpBySourceId = new Map(placeOperations.map((p) => [p.sourceId, p]));
  const cimsStaging = (loaded.datasets.imageCandidates || []).map((cand) => {
    const srcId = cand.spotSourceId || cand.destinationSourceId;
    const op = placeOpBySourceId.get(srcId);
    const activeRow = op?.existingId ? existingCimsByPlaceId.get(op.existingId) : null;
    return {
      spotSourceId: srcId,
      spotSlug: cand.spotSlug || cand.destinationSlug,
      decision: 'STAGED_ONLY_NO_CIMS_MUTATION',
      hasExistingActivePrimary: Boolean(activeRow),
      existingDisplayUrl: activeRow?.display_url || null,
      candidateDisplayUrl: cand.displayUrl || cand.candidateDisplayUrl
    };
  });

  const summaryCounts = {
    addedPlaces: placeOperations.filter((o) => o.operation === 'ADDED').length,
    updatedPlaces: placeOperations.filter((o) => o.operation === 'UPDATED').length,
    unchangedPlaces: placeOperations.filter((o) => o.operation === 'UNCHANGED').length,
    rejectedPlaces: placeOperations.filter((o) => o.operation === 'REJECTED').length,
    blockedPlaces: placeOperations.filter((o) => o.operation === 'BLOCKED').length,
    addedAccommodations: accOperations.filter((o) => o.operation === 'ADDED').length,
    updatedAccommodations: accOperations.filter((o) => o.operation === 'UPDATED').length,
    unchangedAccommodations: accOperations.filter((o) => o.operation === 'UNCHANGED').length,
    blockedAccommodations: accOperations.filter((o) => o.operation === 'BLOCKED').length,
    cimsStaged: cimsStaging.length,
    districtAboutUpdates: districtUpdate ? 1 : 0
  };

  const canApply =
    validation.valid &&
    !reconciliation.hasBlockingConflicts &&
    summaryCounts.rejectedPlaces === 0 &&
    summaryCounts.blockedPlaces === 0 &&
    summaryCounts.blockedAccommodations === 0;

  // Deterministic core plan payload (hashed for strict --approval-hash verification!)
  const deterministicPayload = {
    planSchemaVersion: '1.0.0',
    targetDatabase: safeTargetDb,
    stateSlug: loaded.stateSlug,
    districtSlug: loaded.districtSlug,
    districtId,
    manifestVersion: loaded.manifestVersion,
    compositeInputChecksum: loaded.compositeInputChecksum,
    baselineFingerprintSha256: baselineFingerprint.fingerprintSha256,
    validationValid: validation.valid,
    hasBlockingConflicts: reconciliation.hasBlockingConflicts,
    districtUpdate,
    accommodations: accOperations,
    places: placeOperations,
    cimsStaging,
    summaryCounts
  };

  const planHash = crypto
    .createHash('sha256')
    .update(canonicalJson(deterministicPayload))
    .digest('hex');

  return {
    ...deterministicPayload,
    planHash,
    canApply,
    validation,
    globalBlocks: reconciliation.globalBlocks,
    fuzzyAdvisories: reconciliation.fuzzyAdvisories,
    inputChecksums: loaded.inputChecksums,
    baselineFingerprint
  };
}

/**
 * Renders a concise human-readable dry-run plan report alongside the JSON artifact.
 */
export function formatDryRunHumanReport(plan) {
  const s = plan.summaryCounts;
  const lines = [
    `CTDMS DRY-RUN PLAN REPORT`,
    `Target Database : ${plan.targetDatabase}`,
    `District        : ${plan.stateSlug} / ${plan.districtSlug} (id=${plan.districtId ?? 'N/A'})`,
    `Input Checksum  : ${plan.compositeInputChecksum}`,
    `Baseline Hash   : ${plan.baselineFingerprintSha256}`,
    `Plan Hash       : ${plan.planHash}`,
    `Validation Pass : ${plan.validationValid}`,
    `Can Apply       : ${plan.canApply}`,
    `Places          : ADDED=${s.addedPlaces}, UPDATED=${s.updatedPlaces}, UNCHANGED=${s.unchangedPlaces}, REJECTED=${s.rejectedPlaces}, BLOCKED=${s.blockedPlaces}`,
    `Accommodations  : ADDED=${s.addedAccommodations}, UPDATED=${s.updatedAccommodations}, UNCHANGED=${s.unchangedAccommodations}, BLOCKED=${s.blockedAccommodations}`,
    `CIMS Staged     : ${s.cimsStaged} (staged_only_no_mutation)`
  ];
  return lines.join('\n');
}

export default {
  PLACE_PLACEHOLDER,
  generateDryRunPlan,
  formatDryRunHumanReport
};
