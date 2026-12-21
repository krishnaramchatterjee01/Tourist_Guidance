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

function isEmptyPreservationValue(val) {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string') return val.trim() === '';
  if (Array.isArray(val)) return val.length === 0;
  if (typeof val === 'object' && !(val instanceof Date)) return Object.keys(val).length === 0;
  return false;
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date);
}

export function computePreservationPreimageDigest(val) {
  return crypto.createHash('sha256').update(canonicalJson(val ?? null)).digest('hex');
}

function getRequestedClearFields(entity, policyFlags = {}) {
  return [
    ...(Array.isArray(entity?.authorizedClears) ? entity.authorizedClears : []),
    ...(Array.isArray(entity?.authorizedClearFields) ? entity.authorizedClearFields : []),
    ...(Array.isArray(policyFlags?.authorizedClearFields) ? policyFlags.authorizedClearFields : [])
  ].filter((f) => typeof f === 'string' && f.trim().length > 0);
}

function isWildcardToken(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim().toLowerCase();
  return trimmed === '*' || trimmed === 'all' || trimmed.includes('*');
}

function validateAndMatchOwnerClearApprovals({
  entity,
  existingRow = null,
  policyFlags = {},
  entityType,
  entityKey,
  approvedOwnerClears = null,
  existingValuesByField = null,
  conflicts = []
}) {
  const requested = getRequestedClearFields(entity, policyFlags);
  if (requested.length === 0 && !approvedOwnerClears) {
    return new Set();
  }

  // Reject any wildcards in manifest clear declarations immediately
  for (const r of requested) {
    if (isWildcardToken(r)) {
      conflicts.push({
        code: 'AMBIGUOUS_APPROVAL_REJECTED',
        detail: `${entityType} '${entityKey}' specified forbidden wildcard clear field '${r}'.`
      });
    }
  }

  if (approvedOwnerClears != null && !Array.isArray(approvedOwnerClears)) {
    conflicts.push({
      code: 'AMBIGUOUS_APPROVAL_REJECTED',
      detail: 'approvedOwnerClears must be an explicit array of identity- and preimage-bound approval records.'
    });
    return new Set();
  }

  const list = Array.isArray(approvedOwnerClears) ? approvedOwnerClears : [];
  const blockContradiction = Boolean(policyFlags?.blockAmbiguousOverwrites || entity?.rejectDestructiveOverwrites);

  const authorized = new Set();
  const seenFieldEntries = new Map();

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') {
      conflicts.push({ code: 'AMBIGUOUS_APPROVAL_REJECTED', detail: 'Malformed owner clear entry rejected.' });
      continue;
    }
    if (entry.allowAll === true || isWildcardToken(entry.target) || isWildcardToken(entry.field) || isWildcardToken(entry.slug) || isWildcardToken(entry.sourceId)) {
      conflicts.push({ code: 'AMBIGUOUS_APPROVAL_REJECTED', detail: 'Wildcard or allowAll owner clear entry is forbidden.' });
      continue;
    }
    const matchesEntity =
      entry.entityType === entityType &&
      Number.isInteger(entry.existingId) &&
      existingRow &&
      entry.existingId === existingRow.id &&
      typeof entry.sourceId === 'string' &&
      entry.sourceId === existingRow.source_id &&
      (entityType !== 'tourist_place' || (typeof entry.slug === 'string' && entry.slug === existingRow.slug));

    if (!matchesEntity) {
      if (entry.slug === entityKey || entry.sourceId === entityKey) {
        conflicts.push({
          code: 'UNAUTHORIZED_CLEAR_REQUEST',
          detail: `${entityType} '${entityKey}' clear approval missing exact DB identity binding (entityType, existingId, sourceId, slug).`
        });
      }
      continue;
    }

    const fields = Array.isArray(entry.fields) ? entry.fields : (typeof entry.field === 'string' ? [entry.field] : []);
    if (fields.length !== 1 || !fields[0] || isWildcardToken(fields[0])) {
      conflicts.push({
        code: 'AMBIGUOUS_APPROVAL_REJECTED',
        detail: `${entityType} '${entityKey}' clear approval must bind exactly one specific field per preimageDigest.`
      });
      continue;
    }
    const f = fields[0];
    if (typeof entry.preimageDigest !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.preimageDigest)) {
      conflicts.push({
        code: 'UNAUTHORIZED_CLEAR_REQUEST',
        detail: `${entityType} '${entityKey}' clear approval for '${f}' missing 64-hex preimageDigest.`
      });
      continue;
    }
    if (seenFieldEntries.has(f) && seenFieldEntries.get(f) !== entry.preimageDigest) {
      conflicts.push({
        code: 'CONTRADICTORY_APPROVAL_CONFLICT',
        detail: `${entityType} '${entityKey}' has contradictory clear approvals for '${f}'.`
      });
      continue;
    }
    seenFieldEntries.set(f, entry.preimageDigest);

    const existingVal = existingValuesByField && Object.hasOwn(existingValuesByField, f)
      ? existingValuesByField[f]
      : existingRow[f];
    const actualDigest = computePreservationPreimageDigest(existingVal);
    if (actualDigest !== entry.preimageDigest.toLowerCase()) {
      conflicts.push({
        code: 'PREIMAGE_MISMATCH_APPROVAL_REJECTED',
        detail: `${entityType} '${entityKey}' field '${f}' preimageDigest does not match current DB value.`
      });
      continue;
    }
    if (blockContradiction) {
      conflicts.push({
        code: 'CONTRADICTORY_APPROVAL_CONFLICT',
        detail: `${entityType} '${entityKey}' sets rejectDestructiveOverwrites/blockAmbiguousOverwrites while requesting clear of '${f}'.`
      });
      continue;
    }
    authorized.add(f);
  }

  const unauthorized = requested.filter((f) => !isWildcardToken(f) && !authorized.has(f));
  if (unauthorized.length > 0) {
    conflicts.push({
      code: 'UNAUTHORIZED_CLEAR_REQUEST',
      detail: `${entityType} '${entityKey}' requested clear of [${unauthorized.join(', ')}] without bound owner approval.`
    });
  }
  return authorized;
}

function resolvePreservedNestedJsonObject({
  field,
  existingObj,
  incomingObj,
  hasExisting,
  authorizedClears = new Set(),
  blockAmbiguousOverwrites = false,
  auditEvents = null,
  conflicts = null,
  entityLabel = 'place',
  pathPrefix = ''
}) {
  const prefix = pathPrefix || field;
  if (!hasExisting || !isPlainObject(existingObj) || Object.keys(existingObj).length === 0) {
    if (hasExisting && existingObj != null && !isEmptyPreservationValue(existingObj) && incomingObj != null && !isEmptyPreservationValue(incomingObj)) {
      if ((Array.isArray(existingObj) !== Array.isArray(incomingObj)) || (typeof existingObj !== typeof incomingObj)) {
        conflicts?.push({
          code: 'JSON_TYPE_MISMATCH_CONFLICT',
          detail: `${entityLabel} field '${field}' attempted destructive metadata type change.`
        });
        return existingObj;
      }
    }
    return isPlainObject(incomingObj) ? incomingObj : existingObj;
  }
  if (authorizedClears.has(field)) {
    return isPlainObject(incomingObj) ? incomingObj : {};
  }
  if (incomingObj !== undefined && incomingObj !== null && !isEmptyPreservationValue(incomingObj) && !isPlainObject(incomingObj)) {
    conflicts?.push({
      code: 'JSON_TYPE_MISMATCH_CONFLICT',
      detail: `${entityLabel} field '${field}' cannot replace JSON object with ${Array.isArray(incomingObj) ? 'array' : typeof incomingObj}.`
    });
    return existingObj;
  }
  if (!isPlainObject(incomingObj) || Object.keys(incomingObj).length === 0) {
    return existingObj;
  }

  const merged = { ...existingObj };
  const keys = new Set([...Object.keys(existingObj), ...Object.keys(incomingObj)]);
  for (const key of keys) {
    const nestedPath = `${prefix}.${key}`;
    const hasKeyInExisting = Object.hasOwn(existingObj, key);
    const hasKeyInIncoming = Object.hasOwn(incomingObj, key);
    const exVal = existingObj[key];
    const inVal = incomingObj[key];

    if (hasKeyInExisting && (!hasKeyInIncoming || isEmptyPreservationValue(inVal)) && !isEmptyPreservationValue(exVal)) {
      if (authorizedClears.has(nestedPath)) {
        merged[key] = inVal ?? null;
        auditEvents?.push({
          field: nestedPath,
          classification: 'AUTHORIZED_CLEAR',
          existingValue: exVal,
          incomingValue: inVal ?? null,
          plannedValue: merged[key],
          action: 'CLEARED_BY_AUTHORIZATION'
        });
      } else {
        merged[key] = exVal;
        auditEvents?.push({
          field: nestedPath,
          classification: !hasKeyInIncoming || inVal === undefined
            ? 'MISSING_NESTED_KEY'
            : (inVal === null ? 'EXPLICIT_NULL_NESTED_KEY' : 'EMPTY_NESTED_KEY'),
          existingValue: exVal,
          incomingValue: inVal,
          plannedValue: exVal,
          action: 'PRESERVED_EXISTING'
        });
        if (blockAmbiguousOverwrites && (inVal === null || isEmptyPreservationValue(inVal)) && hasKeyInIncoming) {
          conflicts?.push({
            code: 'DATA_PRESERVATION_CONFLICT',
            detail: `${entityLabel} nested key '${nestedPath}' attempted unauthorized overwrite of existing value.`
          });
        }
      }
      continue;
    }

    // Prevent destructive nested metadata type changes when both keys are non-empty
    if (hasKeyInExisting && hasKeyInIncoming && !isEmptyPreservationValue(exVal) && !isEmptyPreservationValue(inVal)) {
      const sameShape =
        (isPlainObject(exVal) && isPlainObject(inVal)) ||
        (Array.isArray(exVal) && Array.isArray(inVal)) ||
        (!isPlainObject(exVal) && !Array.isArray(exVal) && !isPlainObject(inVal) && !Array.isArray(inVal) && typeof exVal === typeof inVal);
      if (!sameShape && !authorizedClears.has(nestedPath)) {
        merged[key] = exVal;
        conflicts?.push({
          code: 'JSON_TYPE_MISMATCH_CONFLICT',
          detail: `${entityLabel} nested key '${nestedPath}' attempted destructive type change.`
        });
        continue;
      }
    }

    if (isPlainObject(exVal) && isPlainObject(inVal)) {
      merged[key] = resolvePreservedNestedJsonObject({
        field,
        existingObj: exVal,
        incomingObj: inVal,
        hasExisting,
        authorizedClears,
        blockAmbiguousOverwrites,
        auditEvents,
        conflicts,
        entityLabel,
        pathPrefix: nestedPath
      });
    } else if (hasKeyInIncoming) {
      merged[key] = inVal;
    }
  }
  return merged;
}

function getAuthorizedOverwriteSet(entity, policyFlags = {}) {
  const fields = [
    ...(Array.isArray(entity?.authorizedOverwrites) ? entity.authorizedOverwrites : []),
    ...(Array.isArray(policyFlags?.authorizedOverwrites) ? policyFlags.authorizedOverwrites : [])
  ];
  return new Set(fields);
}

function approxDistanceKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function resolvePreservedField({
  field,
  existingVal,
  incomingVal,
  hasExisting,
  defaultForNew = null,
  authorizedClears = new Set(),
  isCoreIdentityField = false,
  preserveCoreIdentity = false,
  blockAmbiguousOverwrites = false,
  auditEvents = null,
  conflicts = null,
  entityLabel = 'place'
}) {
  if (!hasExisting) {
    return incomingVal !== undefined && incomingVal !== null ? incomingVal : defaultForNew;
  }

  const normalizedExisting = existingVal === undefined ? null : existingVal;
  const existingNonEmpty = !isEmptyPreservationValue(normalizedExisting);
  const isClearAuthorized = authorizedClears.has(field);

  if (isClearAuthorized) {
    const resolved = incomingVal !== undefined && incomingVal !== null ? incomingVal : defaultForNew;
    if (canonicalJson(normalizedExisting) !== canonicalJson(resolved)) {
      auditEvents?.push({
        field,
        classification: 'AUTHORIZED_CLEAR',
        existingValue: normalizedExisting,
        incomingValue: incomingVal ?? null,
        plannedValue: resolved,
        action: 'CLEARED_BY_AUTHORIZATION'
      });
    }
    return resolved;
  }

  if (incomingVal === undefined) {
    if (existingNonEmpty) {
      auditEvents?.push({
        field,
        classification: 'MISSING_FIELD',
        existingValue: normalizedExisting,
        incomingValue: undefined,
        plannedValue: normalizedExisting,
        action: 'PRESERVED_EXISTING'
      });
      return normalizedExisting;
    }
    return normalizedExisting ?? defaultForNew;
  }

  if (incomingVal === null) {
    if (existingNonEmpty) {
      auditEvents?.push({
        field,
        classification: 'EXPLICIT_NULL',
        existingValue: normalizedExisting,
        incomingValue: null,
        plannedValue: normalizedExisting,
        action: 'PRESERVED_EXISTING'
      });
      if (blockAmbiguousOverwrites) {
        conflicts?.push({
          code: 'DATA_PRESERVATION_CONFLICT',
          detail: `${entityLabel} field '${field}' attempted unauthorized null overwrite of existing value.`
        });
      }
      return normalizedExisting;
    }
    return normalizedExisting ?? defaultForNew;
  }

  if (isEmptyPreservationValue(incomingVal)) {
    if (existingNonEmpty) {
      auditEvents?.push({
        field,
        classification: 'EMPTY_VALUE',
        existingValue: normalizedExisting,
        incomingValue: incomingVal,
        plannedValue: normalizedExisting,
        action: 'PRESERVED_EXISTING'
      });
      if (blockAmbiguousOverwrites) {
        conflicts?.push({
          code: 'DATA_PRESERVATION_CONFLICT',
          detail: `${entityLabel} field '${field}' attempted unauthorized empty overwrite of existing value.`
        });
      }
      return normalizedExisting;
    }
    return incomingVal;
  }

  if (isCoreIdentityField && preserveCoreIdentity && existingNonEmpty) {
    if (canonicalJson(normalizedExisting) !== canonicalJson(incomingVal)) {
      auditEvents?.push({
        field,
        classification: 'CORE_IDENTITY_LOCKED',
        existingValue: normalizedExisting,
        incomingValue: incomingVal,
        plannedValue: normalizedExisting,
        action: 'PRESERVED_CORE_IDENTITY'
      });
    }
    return normalizedExisting;
  }

  if (existingNonEmpty && canonicalJson(normalizedExisting) !== canonicalJson(incomingVal)) {
    auditEvents?.push({
      field,
      classification: 'VERIFIED_REPLACEMENT',
      existingValue: normalizedExisting,
      incomingValue: incomingVal,
      plannedValue: incomingVal,
      action: 'UPDATED_WITH_VERIFIED_VALUE'
    });
  }

  return incomingVal;
}

function normalizeHighlightsValue(val) {
  if (val == null || val === '') return null;
  return Array.isArray(val) ? val.map(String).join(', ') : String(val);
}

function buildTargetAccommodationFields(acc, stateId, districtId, existingAcc, policyFlags = {}, approvedOwnerClears = null) {
  const preserveNonNullImg = policyFlags.preserveExistingNonNullAccImages !== false;
  const blockAmbiguousOverwrites = Boolean(policyFlags.blockAmbiguousOverwrites || acc?.rejectDestructiveOverwrites);
  const hasExisting = Boolean(existingAcc);
  const auditEvents = [];
  const conflicts = [];
  const existingSafety = parseDbJson(existingAcc?.safety_evidence_json, null);
  const existingFacilities = parseDbJson(existingAcc?.published_facilities_json, []);
  const authorizedClears = validateAndMatchOwnerClearApprovals({
    entity: acc,
    existingRow: existingAcc,
    policyFlags,
    entityType: 'accommodation',
    entityKey: acc.sourceId,
    approvedOwnerClears,
    existingValuesByField: existingAcc ? {
      rating_value: existingAcc.rating_value,
      safety_evidence_json: existingSafety,
      published_facilities_json: existingFacilities
    } : null,
    conflicts
  });

  const resolveAcc = (field, existingVal, incomingVal, defaultForNew = null) =>
    resolvePreservedField({
      field,
      existingVal,
      incomingVal,
      hasExisting,
      defaultForNew,
      authorizedClears,
      blockAmbiguousOverwrites,
      auditEvents,
      conflicts,
      entityLabel: 'accommodation'
    });

  const targetImageUrl = authorizedClears.has('image_url')
    ? (acc.imageUrl ?? null)
    : (!isEmptyPreservationValue(acc.imageUrl)
        ? acc.imageUrl
        : (preserveNonNullImg && !isEmptyPreservationValue(existingAcc?.image_url) ? existingAcc.image_url : null));
  if (hasExisting && !authorizedClears.has('image_url') && isEmptyPreservationValue(acc.imageUrl) && !isEmptyPreservationValue(existingAcc?.image_url)) {
    auditEvents.push({
      field: 'image_url',
      classification: acc.imageUrl === undefined ? 'MISSING_FIELD' : (acc.imageUrl === null ? 'EXPLICIT_NULL' : 'EMPTY_VALUE'),
      existingValue: existingAcc.image_url,
      incomingValue: acc.imageUrl ?? null,
      plannedValue: existingAcc.image_url,
      action: 'PRESERVED_EXISTING'
    });
  }

  let verificationStatus = ['verified_operational', 'operator_listed', 'unverified'].includes(acc.verificationStatus)
    ? acc.verificationStatus
    : 'operator_listed';
  if (
    hasExisting &&
    !authorizedClears.has('verification_status') &&
    existingAcc.verification_status === 'verified_operational' &&
    (!acc.verificationStatus || acc.verificationStatus === 'operator_listed' || acc.verificationStatus === 'unverified') &&
    acc.operationalStatus !== 'closed' &&
    acc.operationalStatus !== 'under_reconstruction'
  ) {
    verificationStatus = existingAcc.verification_status;
    auditEvents.push({
      field: 'verification_status',
      classification: 'STATUS_DOWNGRADE_PREVENTED',
      existingValue: existingAcc.verification_status,
      incomingValue: acc.verificationStatus ?? null,
      plannedValue: existingAcc.verification_status,
      action: 'PRESERVED_EXISTING'
    });
  }

  const incomingSafetyPayload =
    acc.safetyEvidence && typeof acc.safetyEvidence === 'object'
      ? { ...acc.safetyEvidence }
      : (acc.safetyEvidence ? { note: acc.safetyEvidence, coordVerificationStatus: acc.coordVerificationStatus || null } : {});
  if (acc.coordVerificationStatus !== undefined && incomingSafetyPayload.coordVerificationStatus === undefined) {
    incomingSafetyPayload.coordVerificationStatus = acc.coordVerificationStatus || null;
  }
  if (acc.operationalStatus !== undefined) incomingSafetyPayload.operationalStatus = acc.operationalStatus;
  if (acc.operationalNote !== undefined) incomingSafetyPayload.operationalNote = acc.operationalNote;
  if (acc.mapVerificationStatus !== undefined) incomingSafetyPayload.mapVerificationStatus = acc.mapVerificationStatus;
  if (acc.directionsEnabled !== undefined) incomingSafetyPayload.directionsEnabled = Boolean(acc.directionsEnabled);

  const safetyPayload = hasExisting && existingSafety && typeof existingSafety === 'object' && !authorizedClears.has('safety_evidence_json')
    ? resolvePreservedNestedJsonObject({
        field: 'safety_evidence_json',
        existingObj: existingSafety,
        incomingObj: incomingSafetyPayload,
        hasExisting,
        authorizedClears,
        blockAmbiguousOverwrites,
        auditEvents,
        conflicts,
        entityLabel: 'accommodation'
      })
    : (Object.keys(incomingSafetyPayload).length > 0
        ? incomingSafetyPayload
        : { note: null, coordVerificationStatus: acc.coordVerificationStatus || null });

  const publishedFacilities = resolveAcc('published_facilities_json', existingFacilities, acc.publishedFacilities, []);

  const incomingLat = acc.latitude !== undefined ? normalizeDecimal(acc.latitude) : undefined;
  const incomingLon = acc.longitude !== undefined ? normalizeDecimal(acc.longitude) : undefined;
  const targetLat = resolveAcc('latitude', normalizeDecimal(existingAcc?.latitude), incomingLat, null);
  const targetLon = resolveAcc('longitude', normalizeDecimal(existingAcc?.longitude), incomingLon, null);

  const existingLastVerified = formatDbDate(existingAcc?.last_verified_at);
  const incomingLastVerified = acc.lastVerifiedAt !== undefined ? formatDbDate(acc.lastVerifiedAt) : undefined;
  const targetLastVerified = resolveAcc('last_verified_at', existingLastVerified, incomingLastVerified, null);

  return {
    fields: {
      source_id: acc.sourceId,
      state_id: stateId,
      district_id: districtId,
      zone_name: resolveAcc('zone_name', existingAcc?.zone_name, acc.zoneName, acc.zoneName ?? null),
      name: resolveAcc('name', existingAcc?.name, acc.name, acc.name),
      accommodation_type: resolveAcc('accommodation_type', existingAcc?.accommodation_type, acc.accommodationType, acc.accommodationType),
      operator_name: resolveAcc('operator_name', existingAcc?.operator_name, acc.operatorName, null),
      registration_info: resolveAcc('registration_info', existingAcc?.registration_info, acc.registrationInfo, null),
      address: resolveAcc('address', existingAcc?.address, acc.address, null),
      pincode: resolveAcc('pincode', existingAcc?.pincode, acc.pincode, null),
      phone: resolveAcc('phone', existingAcc?.phone, acc.phone, null),
      email: resolveAcc('email', existingAcc?.email, acc.email, null),
      official_website: resolveAcc('official_website', existingAcc?.official_website, acc.officialWebsite, null),
      booking_url: resolveAcc('booking_url', existingAcc?.booking_url, acc.bookingUrl, null),
      google_maps_url: resolveAcc('google_maps_url', existingAcc?.google_maps_url, acc.googleMapsUrl, null),
      image_url: targetImageUrl,
      latitude: targetLat,
      longitude: targetLon,
      tariff_range: resolveAcc('tariff_range', existingAcc?.tariff_range, acc.tariffRange, null),
      published_facilities_json: publishedFacilities,
      safety_evidence_json: safetyPayload,
      verification_status: verificationStatus,
      last_verified_at: targetLastVerified
    },
    auditEvents,
    conflicts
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

function buildTargetPlaceFields(
  spot,
  stateId,
  districtId,
  idx,
  existingPlace,
  { preserveCoreIdentity = false, retainedSlugs = new Map(), policyFlags = {}, approvedOwnerClears = null } = {}
) {
  const hasExisting = Boolean(existingPlace);
  const authorizedOverwrites = getAuthorizedOverwriteSet(spot, policyFlags);
  const blockAmbiguousOverwrites = Boolean(policyFlags.blockAmbiguousOverwrites || spot?.rejectDestructiveOverwrites);
  const auditEvents = [];
  const conflicts = [];
  const authorizedClears = validateAndMatchOwnerClearApprovals({
    entity: spot,
    existingRow: existingPlace,
    policyFlags,
    entityType: 'tourist_place',
    entityKey: spot.slug || spot.sourceId,
    approvedOwnerClears,
    existingValuesByField: existingPlace ? {
      rating_value: normalizeDecimal(existingPlace.rating_value),
      visitor_info_json: parseDbJson(existingPlace.visitor_info_json, {}),
      transport_info_json: parseDbJson(existingPlace.transport_info_json, {}),
      accessibility_details_json: parseDbJson(existingPlace.accessibility_details_json, {}),
      budget_info_json: parseDbJson(existingPlace.budget_info_json, null),
      verification_metadata_json: parseDbJson(existingPlace.verification_metadata_json, {})
    } : null,
    conflicts
  });

  const resolvePlace = (field, existingVal, incomingVal, defaultForNew = null, isCore = false) =>
    resolvePreservedField({
      field,
      existingVal,
      incomingVal,
      hasExisting,
      defaultForNew,
      authorizedClears,
      isCoreIdentityField: isCore,
      preserveCoreIdentity,
      blockAmbiguousOverwrites,
      auditEvents,
      conflicts,
      entityLabel: 'tourist_place'
    });

  // Preserve verified live image_url if DB already holds a valid non-placeholder URL,
  // and preserve null image_url on existing rows when incoming supplies none (Darjeeling/Purulia compatibility).
  const existingImg = existingPlace?.image_url ?? null;
  const hasExistingRealImage =
    !isEmptyPreservationValue(existingImg) && existingImg !== PLACE_PLACEHOLDER;
  let targetImageUrl = existingPlace ? existingImg : PLACE_PLACEHOLDER;
  if (!hasExisting) {
    targetImageUrl = !isEmptyPreservationValue(spot.imageUrl) ? spot.imageUrl : PLACE_PLACEHOLDER;
  } else if (authorizedClears.has('image_url')) {
    targetImageUrl = spot.imageUrl ?? PLACE_PLACEHOLDER;
    auditEvents.push({
      field: 'image_url',
      classification: 'AUTHORIZED_CLEAR',
      existingValue: existingImg,
      incomingValue: spot.imageUrl ?? null,
      plannedValue: targetImageUrl,
      action: 'CLEARED_BY_AUTHORIZATION'
    });
  } else if (!isEmptyPreservationValue(spot.imageUrl)) {
    if (!hasExistingRealImage) {
      targetImageUrl = spot.imageUrl;
    } else if (spot.imageUrl === PLACE_PLACEHOLDER) {
      auditEvents.push({
        field: 'image_url',
        classification: 'PLACEHOLDER_DOWNGRADE_PREVENTED',
        existingValue: existingImg,
        incomingValue: spot.imageUrl,
        plannedValue: existingImg,
        action: 'PRESERVED_EXISTING'
      });
    } else if (spot.imageUrl !== existingImg) {
      if (authorizedOverwrites.has('image_url')) {
        targetImageUrl = spot.imageUrl;
      } else {
        targetImageUrl = existingImg;
        conflicts.push({
          code: 'IMAGE_OVERWRITE_CONFLICT',
          detail: `Existing non-placeholder image_url ('${existingImg}') cannot be silently overwritten by '${spot.imageUrl}'.`
        });
      }
    }
  } else if (hasExistingRealImage && spot.imageUrl === null) {
    auditEvents.push({
      field: 'image_url',
      classification: 'EXPLICIT_NULL',
      existingValue: existingImg,
      incomingValue: null,
      plannedValue: existingImg,
      action: 'PRESERVED_EXISTING'
    });
  }

  // Coordinates & map fields preservation + authoritative C1 disabled-directions & search-only overrides
  const existingLat = normalizeDecimal(existingPlace?.latitude);
  const existingLon = normalizeDecimal(existingPlace?.longitude);
  const incomingLat = spot.latitude !== undefined ? normalizeDecimal(spot.latitude) : undefined;
  const incomingLon = spot.longitude !== undefined ? normalizeDecimal(spot.longitude) : undefined;

  const isSearchOnlyPolicyLock =
    spot.directionsEnabled === false &&
    (spot.mapVerificationStatus === 'map_search_only' ||
      spot.coordinatePurpose === 'unconfirmed_authorized_gate_search_only');
  const isDirectionsExplicitlyDisabled = spot.directionsEnabled === false;

  let targetLat;
  let targetLon;
  let targetMapStatus;

  if (!hasExisting) {
    targetLat = incomingLat ?? null;
    targetLon = incomingLon ?? null;
    targetMapStatus = spot.mapVerificationStatus;
  } else if (isSearchOnlyPolicyLock) {
    // Explicit search-only + disabled directions policy overrides stale DB coordinates and pin status for every destination.
    targetLat = incomingLat ?? null;
    targetLon = incomingLon ?? null;
    targetMapStatus = spot.mapVerificationStatus || 'map_search_only';
    auditEvents.push({
      field: 'coordinates',
      classification: 'SAFETY_SEARCH_ONLY_ENFORCED',
      existingValue: existingLat != null && existingLon != null ? [existingLat, existingLon] : null,
      incomingValue: incomingLat != null && incomingLon != null ? [incomingLat, incomingLon] : null,
      plannedValue: targetLat != null && targetLon != null ? [targetLat, targetLon] : null,
      action: 'OVERRIDDEN_BY_SEARCH_ONLY_POLICY'
    });
  } else {
    const clearCoords = authorizedClears.has('coordinates') || authorizedClears.has('latitude') || authorizedClears.has('longitude');
    const existingHasCoords = existingLat != null && existingLon != null;
    const incomingHasCoords = incomingLat != null && incomingLon != null;

    if (clearCoords) {
      targetLat = incomingLat ?? null;
      targetLon = incomingLon ?? null;
      targetMapStatus = spot.mapVerificationStatus || existingPlace.map_verification_status;
      auditEvents.push({
        field: 'coordinates',
        classification: 'AUTHORIZED_CLEAR',
        existingValue: existingHasCoords ? [existingLat, existingLon] : null,
        incomingValue: incomingHasCoords ? [incomingLat, incomingLon] : null,
        plannedValue: targetLat != null && targetLon != null ? [targetLat, targetLon] : null,
        action: 'CLEARED_BY_AUTHORIZATION'
      });
    } else if (existingHasCoords && !incomingHasCoords) {
      targetLat = existingLat;
      targetLon = existingLon;
      targetMapStatus = existingPlace.map_verification_status || spot.mapVerificationStatus;
      auditEvents.push({
        field: 'coordinates',
        classification: spot.latitude === null || spot.longitude === null ? 'EXPLICIT_NULL' : 'MISSING_FIELD',
        existingValue: [existingLat, existingLon],
        incomingValue: null,
        plannedValue: [existingLat, existingLon],
        action: 'PRESERVED_EXISTING'
      });
    } else if (existingHasCoords && incomingHasCoords && (existingLat !== incomingLat || existingLon !== incomingLon)) {
      const shiftKm = approxDistanceKm(existingLat, existingLon, incomingLat, incomingLon);
      if (shiftKm > 25 && !authorizedOverwrites.has('coordinates')) {
        targetLat = existingLat;
        targetLon = existingLon;
        targetMapStatus = existingPlace.map_verification_status || spot.mapVerificationStatus;
        conflicts.push({
          code: 'AMBIGUOUS_COORDINATE_OVERWRITE_CONFLICT',
          detail: `Incoming coordinates shift by ${shiftKm.toFixed(2)} km from verified DB coordinates without authorization.`
        });
      } else {
        targetLat = incomingLat;
        targetLon = incomingLon;
        targetMapStatus = spot.mapVerificationStatus || existingPlace.map_verification_status;
        auditEvents.push({
          field: 'coordinates',
          classification: 'VERIFIED_REPLACEMENT',
          existingValue: [existingLat, existingLon],
          incomingValue: [incomingLat, incomingLon],
          plannedValue: [targetLat, targetLon],
          action: 'UPDATED_WITH_VERIFIED_VALUE'
        });
      }
    } else {
      targetLat = resolvePlace('latitude', existingLat, incomingLat, null);
      targetLon = resolvePlace('longitude', existingLon, incomingLon, null);
      targetMapStatus = spot.mapVerificationStatus || existingPlace.map_verification_status;
    }
  }

  // Authoritative disabled-directions policy: explicit directionsEnabled === false always wins; preserve only when omitted (`undefined`).
  let targetDirectionsEnabled = spot.directionsEnabled ? 1 : 0;
  if (hasExisting && isDirectionsExplicitlyDisabled && Number(existingPlace.directions_enabled) === 1) {
    targetDirectionsEnabled = 0;
    auditEvents.push({
      field: 'directions_enabled',
      classification: 'EXPLICIT_DIRECTIONS_DISABLED',
      existingValue: 1,
      incomingValue: 0,
      plannedValue: 0,
      action: 'OVERRIDDEN_BY_DISABLED_DIRECTIONS_POLICY'
    });
  } else if (
    hasExisting &&
    Number(existingPlace.directions_enabled) === 1 &&
    spot.directionsEnabled === undefined &&
    !authorizedClears.has('directions_enabled') &&
    targetLat != null &&
    targetLon != null
  ) {
    targetDirectionsEnabled = 1;
    auditEvents.push({
      field: 'directions_enabled',
      classification: 'VERIFIED_PIN_DIRECTIONS_PRESERVED',
      existingValue: 1,
      incomingValue: undefined,
      plannedValue: 1,
      action: 'PRESERVED_EXISTING'
    });
  }

  // Rating preservation group (prevents wiping e.g. rating_value: 4.5 to null)
  const existingRatingVal = hasExisting ? normalizeDecimal(existingPlace.rating_value) : null;
  const existingRatingScale = hasExisting && existingPlace.rating_scale != null ? Number(existingPlace.rating_scale) : null;
  const existingRatingSource = hasExisting ? (existingPlace.rating_source ?? null) : null;
  const existingRatingReviewCount = hasExisting ? (existingPlace.rating_review_count ?? null) : null;
  const existingRatingLastChecked = hasExisting ? formatDbDate(existingPlace.rating_last_checked) : null;

  let targetRatingValue = null;
  let targetRatingScale = null;
  let targetRatingSource = null;
  let targetRatingReviewCount = null;
  let targetRatingLastChecked = null;

  if (hasExisting && authorizedClears.has('rating_value')) {
    targetRatingValue = null;
    targetRatingScale = null;
    targetRatingSource = null;
    targetRatingReviewCount = null;
    targetRatingLastChecked = null;
    auditEvents.push({
      field: 'rating_value',
      classification: 'AUTHORIZED_CLEAR',
      existingValue: existingRatingVal,
      incomingValue: null,
      plannedValue: null,
      action: 'CLEARED_BY_AUTHORIZATION'
    });
  } else if (spot.ratingValue != null) {
    targetRatingValue = normalizeDecimal(spot.ratingValue);
    targetRatingScale = spot.ratingScale != null ? Number(spot.ratingScale) : existingRatingScale;
    targetRatingSource = spot.ratingSource ?? existingRatingSource ?? null;
    targetRatingReviewCount = spot.ratingReviewCount ?? existingRatingReviewCount ?? null;
    targetRatingLastChecked = spot.ratingLastChecked != null ? formatDbDate(spot.ratingLastChecked) : existingRatingLastChecked;
    if (hasExisting && existingRatingVal != null && existingRatingVal !== targetRatingValue) {
      auditEvents.push({
        field: 'rating_value',
        classification: 'VERIFIED_REPLACEMENT',
        existingValue: existingRatingVal,
        incomingValue: targetRatingValue,
        plannedValue: targetRatingValue,
        action: 'UPDATED_WITH_VERIFIED_VALUE'
      });
    }
  } else if (hasExisting) {
    targetRatingValue = existingRatingVal;
    targetRatingScale = existingRatingScale;
    targetRatingSource = existingRatingSource;
    targetRatingReviewCount = existingRatingReviewCount;
    targetRatingLastChecked = existingRatingLastChecked;
    if (existingRatingVal != null) {
      auditEvents.push({
        field: 'rating_value',
        classification: spot.ratingValue === null ? 'EXPLICIT_NULL' : 'MISSING_FIELD',
        existingValue: existingRatingVal,
        incomingValue: spot.ratingValue ?? null,
        plannedValue: existingRatingVal,
        action: 'PRESERVED_EXISTING'
      });
      if (blockAmbiguousOverwrites && spot.ratingValue === null) {
        conflicts.push({
          code: 'DATA_PRESERVATION_CONFLICT',
          detail: `tourist_place field 'rating_value' attempted unauthorized null overwrite of existing value (${existingRatingVal}).`
        });
      }
    }
  }

  // Parse existing JSON fields cleanly for empty-overwrite protection
  const existingAltNames = parseDbJson(existingPlace?.alternative_names, []);
  const existingSecondaryCats = parseDbJson(existingPlace?.secondary_categories, []);
  const existingThingsToDo = parseDbJson(existingPlace?.things_to_do, []);
  const existingNearby = parseDbJson(existingPlace?.nearby_attractions_json, []);
  const existingVisitorInfo = parseDbJson(existingPlace?.visitor_info_json, {});
  const existingTransportInfo = parseDbJson(existingPlace?.transport_info_json, {});
  const existingAccessibilityDetails = parseDbJson(existingPlace?.accessibility_details_json, {});
  const existingBudgetInfo = parseDbJson(existingPlace?.budget_info_json, null);
  const existingVerificationMeta = parseDbJson(existingPlace?.verification_metadata_json, {});

  const incomingNearby = spot.nearbyAttractions ||
    (spot.nearbyAttractionSlugs || []).map((slug) => retainedSlugs.get(slug) ?? slug);
  const incomingTransport =
    typeof spot.transportInfo === 'string'
      ? (spot.transportInfo.trim() ? { lastMileRoute: spot.transportInfo.trim() } : {})
      : (spot.transportInfo === undefined ? undefined : (spot.transportInfo || {}));
  const resolvedIncomingParentSlug =
    spot.parentPlaceSlug != null
      ? (retainedSlugs.get(spot.parentPlaceSlug) ?? spot.parentPlaceSlug)
      : spot.parentPlaceSlug;

  // Preserve confirmed enum values when incoming only passes unconfirmed/unknown default
  const targetPhysicalAcc =
    hasExisting &&
    !authorizedClears.has('physical_accessibility') &&
    (!spot.physicalAccessibility || spot.physicalAccessibility === 'unknown') &&
    existingPlace.physical_accessibility &&
    existingPlace.physical_accessibility !== 'unknown'
      ? existingPlace.physical_accessibility
      : (spot.physicalAccessibility || 'unknown');

  const targetPublicAccess =
    hasExisting &&
    !authorizedClears.has('public_access_status') &&
    (!spot.publicAccessStatus || spot.publicAccessStatus === 'unconfirmed') &&
    existingPlace.public_access_status &&
    existingPlace.public_access_status !== 'unconfirmed'
      ? existingPlace.public_access_status
      : (spot.publicAccessStatus || 'unconfirmed');

  const targetTravelAdvisory =
    hasExisting &&
    !authorizedClears.has('travel_advisory_status') &&
    (!spot.travelAdvisoryStatus || spot.travelAdvisoryStatus === 'insufficient_info') &&
    existingPlace.travel_advisory_status &&
    existingPlace.travel_advisory_status !== 'insufficient_info'
      ? existingPlace.travel_advisory_status
      : (spot.travelAdvisoryStatus || 'insufficient_info');

  const incomingVisitorInfo =
    spot.visitorInfo != null && !isEmptyPreservationValue(spot.visitorInfo)
      ? resolvePreservedNestedJsonObject({
          field: 'visitor_info_json',
          existingObj: existingVisitorInfo,
          incomingObj: spot.visitorInfo,
          hasExisting,
          authorizedClears,
          blockAmbiguousOverwrites,
          auditEvents,
          conflicts,
          entityLabel: 'tourist_place'
        })
      : spot.visitorInfo;
  const mergedTransportInfo =
    incomingTransport != null && !isEmptyPreservationValue(incomingTransport)
      ? resolvePreservedNestedJsonObject({
          field: 'transport_info_json',
          existingObj: existingTransportInfo,
          incomingObj: incomingTransport,
          hasExisting,
          authorizedClears,
          blockAmbiguousOverwrites,
          auditEvents,
          conflicts,
          entityLabel: 'tourist_place'
        })
      : incomingTransport;
  const incomingAccessibilityDetails =
    spot.accessibilityDetails != null && !isEmptyPreservationValue(spot.accessibilityDetails)
      ? resolvePreservedNestedJsonObject({
          field: 'accessibility_details_json',
          existingObj: existingAccessibilityDetails,
          incomingObj: spot.accessibilityDetails,
          hasExisting,
          authorizedClears,
          blockAmbiguousOverwrites,
          auditEvents,
          conflicts,
          entityLabel: 'tourist_place'
        })
      : spot.accessibilityDetails;
  const incomingBudgetInfo =
    spot.budgetInfo != null && !isEmptyPreservationValue(spot.budgetInfo)
      ? resolvePreservedNestedJsonObject({
          field: 'budget_info_json',
          existingObj: existingBudgetInfo,
          incomingObj: spot.budgetInfo,
          hasExisting,
          authorizedClears,
          blockAmbiguousOverwrites,
          auditEvents,
          conflicts,
          entityLabel: 'tourist_place'
        })
      : spot.budgetInfo;
  const incomingVerificationMeta =
    spot.verificationMetadata != null && !isEmptyPreservationValue(spot.verificationMetadata)
      ? resolvePreservedNestedJsonObject({
          field: 'verification_metadata_json',
          existingObj: existingVerificationMeta,
          incomingObj: spot.verificationMetadata,
          hasExisting,
          authorizedClears,
          blockAmbiguousOverwrites,
          auditEvents,
          conflicts,
          entityLabel: 'tourist_place'
        })
      : spot.verificationMetadata;

  const targetMapUrl = isSearchOnlyPolicyLock && !isEmptyPreservationValue(spot.mapUrl)
    ? spot.mapUrl
    : resolvePlace('map_url', existingPlace?.map_url, spot.mapUrl, null, true);

  return {
    fields: {
      source_id: existingPlace?.source_id || spot.sourceId,
      state_id: stateId,
      district_id: districtId,
      administrative_block: resolvePlace('administrative_block', existingPlace?.administrative_block, spot.administrativeBlock, null),
      name: preserveCoreIdentity && existingPlace && !authorizedClears.has('name')
        ? existingPlace.name
        : resolvePlace('name', existingPlace?.name, spot.name, spot.name, true),
      bengali_name: resolvePlace('bengali_name', existingPlace?.bengali_name, spot.bengaliName, null),
      alternative_names: resolvePlace('alternative_names', existingAltNames, spot.alternativeNames, []),
      slug: existingPlace ? existingPlace.slug : spot.slug,
      category: preserveCoreIdentity && existingPlace && !authorizedClears.has('category')
        ? existingPlace.category
        : resolvePlace('category', existingPlace?.category, spot.category, spot.category, true),
      secondary_categories: resolvePlace('secondary_categories', existingSecondaryCats, spot.secondaryCategories, []),
      location: resolvePlace('location', existingPlace?.location, spot.location, null, true),
      nearest_town_village: resolvePlace('nearest_town_village', existingPlace?.nearest_town_village, spot.nearestTownVillage, null),
      parent_place_slug: resolvePlace('parent_place_slug', existingPlace?.parent_place_slug, resolvedIncomingParentSlug, null),
      description: resolvePlace('description', existingPlace?.description, spot.description, null, true),
      about_text: resolvePlace('about_text', existingPlace?.about_text, spot.aboutText, null),
      history_text: resolvePlace('history_text', existingPlace?.history_text, spot.historyText, null),
      cultural_natural_significance: resolvePlace(
        'cultural_natural_significance',
        existingPlace?.cultural_natural_significance,
        spot.culturalNaturalSignificance,
        null
      ),
      local_legends: resolvePlace('local_legends', existingPlace?.local_legends, spot.localLegends, null),
      image_url: targetImageUrl,
      map_query: resolvePlace('map_query', existingPlace?.map_query, spot.mapQuery, null, true),
      map_url: targetMapUrl,
      latitude: targetLat,
      longitude: targetLon,
      map_verification_status: targetMapStatus,
      google_place_id: resolvePlace('google_place_id', existingPlace?.google_place_id, spot.googlePlaceId, null),
      directions_enabled: targetDirectionsEnabled,
      physical_accessibility: targetPhysicalAcc,
      public_access_status: targetPublicAccess,
      travel_advisory_status: targetTravelAdvisory,
      publication_status: resolvePlace('publication_status', existingPlace?.publication_status, spot.publicationStatus, spot.publicationStatus),
      decision_reason: resolvePlace('decision_reason', existingPlace?.decision_reason, spot.decisionReason, null),
      highlights: resolvePlace('highlights', existingPlace?.highlights, normalizeHighlightsValue(spot.highlights), null, true),
      things_to_do: resolvePlace('things_to_do', existingThingsToDo, spot.thingsToDo, []),
      local_food_culture: resolvePlace('local_food_culture', existingPlace?.local_food_culture, spot.localFoodCulture, null),
      nearby_attractions_json: resolvePlace(
        'nearby_attractions_json',
        existingNearby,
        spot.nearbyAttractions === undefined && spot.nearbyAttractionSlugs === undefined ? undefined : incomingNearby,
        []
      ),
      best_time_to_visit: resolvePlace('best_time_to_visit', existingPlace?.best_time_to_visit, spot.bestTimeToVisit, null),
      visitor_info_json: resolvePlace('visitor_info_json', existingVisitorInfo, incomingVisitorInfo, {}),
      transport_info_json: resolvePlace('transport_info_json', existingTransportInfo, mergedTransportInfo, {}),
      accessibility_details_json: resolvePlace('accessibility_details_json', existingAccessibilityDetails, incomingAccessibilityDetails, {}),
      safety_notes: resolvePlace('safety_notes', existingPlace?.safety_notes, spot.safetyNotes, null),
      budget_info_json: resolvePlace('budget_info_json', existingBudgetInfo, incomingBudgetInfo, null),
      verification_metadata_json: resolvePlace('verification_metadata_json', existingVerificationMeta, incomingVerificationMeta, {}),
      badge: resolvePlace('badge', existingPlace?.badge, spot.badge || 'Attraction', 'Attraction', true),
      is_popular: spot.isPopular === undefined && hasExisting ? (Number(existingPlace.is_popular) ? 1 : 0) : (spot.isPopular ? 1 : 0),
      is_offbeat: spot.isOffbeat === undefined && hasExisting ? (Number(existingPlace.is_offbeat) ? 1 : 0) : (spot.isOffbeat ? 1 : 0),
      is_top_rated: spot.isTopRated === undefined && hasExisting ? (Number(existingPlace.is_top_rated) ? 1 : 0) : (spot.isTopRated ? 1 : 0),
      rating_value: targetRatingValue,
      rating_scale: targetRatingScale,
      rating_source: targetRatingSource,
      rating_review_count: targetRatingReviewCount,
      rating_last_checked: targetRatingLastChecked,
      display_order: existingPlace?.display_order ?? idx + 1
    },
    auditEvents,
    conflicts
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
      // A hybrid approach can still require a trek for the final segment.
      const trekOnly = mode === 'trek_only_final_segment' ||
        (mode === 'trek_trail_and_road_hybrid' && dr.travelMode === 'trek_only_final_segment');
      const isRoadKnown =
        dr &&
        !trekOnly &&
        mode !== 'trek_trail_and_road_hybrid' &&
        mode !== 'unknown' &&
        rawKm != null;
      const distanceNotes = isRoadKnown
        ? (dr?.publicDistanceNote ?? dr?.distanceNotes ?? `~${Number(rawKm).toFixed(1).replace(/\.0$/, '')} km by road`)
        : (trekOnly
            ? (dr?.publicDistanceNote ?? 'Trek-only final segment (confirm route access locally)')
            : null);
      map.set(accSrcId, {
        accommodationSourceId: accSrcId,
        distance_km: isRoadKnown ? Number(Number(rawKm).toFixed(2)) : null,
        distance_notes: distanceNotes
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
  allowProtectedLegacyIdsInTest = false,
  approvedOwnerClears = null,
  approvedOwnerChildRemovals = null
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
  // Nearby lookups use the actual district slug retained for each matched place.
  const retainedSlugs = new Map(reconciliation.destinationResults
    .filter(r => !r.blocked && r.matchedPlace?.slug)
    .map(r => [r.destination.slug, r.matchedPlace.slug]));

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
  const lossReportEntries = [];
  const childDrops = [];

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
    const builtAcc = buildTargetAccommodationFields(
      acc,
      stateId,
      districtId,
      res.matchedAcc,
      loaded.policyFlags,
      approvedOwnerClears
    );
    const targetFields = builtAcc.fields;
    for (const evt of builtAcc.auditEvents) {
      lossReportEntries.push({ entityType: 'accommodation', sourceId: acc.sourceId, id: res.matchedAcc?.id ?? null, ...evt });
    }
    if (builtAcc.conflicts.length > 0) {
      accOperations.push({
        operation: 'BLOCKED',
        sourceId: acc.sourceId,
        name: acc.name,
        existingId: res.matchedAcc?.id ?? null,
        reasons: builtAcc.conflicts,
        fields: null,
        diffs: {}
      });
      continue;
    }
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

    let desiredStayLinks = buildDesiredStayLinksForPlace(spot, loaded.datasets.distances);
    let desiredSources = buildDesiredSourcesForPlace(spot, srcById, loaded.districtSlug);
    const builtPlace = buildTargetPlaceFields(spot, stateId, districtId, idx, res.matchedPlace, {
      preserveCoreIdentity: res.preserveCoreIdentity,
      retainedSlugs,
      policyFlags: loaded.policyFlags,
      approvedOwnerClears
    });
    const targetFields = builtPlace.fields;
    for (const evt of builtPlace.auditEvents) {
      lossReportEntries.push({
        entityType: 'tourist_place',
        sourceId: spot.sourceId,
        slug: spot.slug,
        id: res.matchedPlace?.id ?? null,
        ...evt
      });
    }

    const placePreservationConflicts = [...builtPlace.conflicts];

    const isChildRemovalApproved = (existingPlace, relation, droppedKeys, existingPreimageRows) => {
      if (loaded.policyFlags?.blockAmbiguousOverwrites || spot?.rejectDestructiveOverwrites) {
        return false;
      }
      if (!Array.isArray(approvedOwnerChildRemovals)) return false;
      const preimageDigest = computePreservationPreimageDigest(existingPreimageRows);
      const matchingEntries = approvedOwnerChildRemovals.filter((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        if (entry.allowAll === true || isWildcardToken(entry.removedIds)) return false;
        if (entry.entityType && entry.entityType !== 'tourist_place') return false;
        if (!Number.isInteger(entry.existingId) || entry.existingId !== existingPlace.id) return false;
        if (typeof entry.sourceId !== 'string' || entry.sourceId !== existingPlace.source_id) return false;
        if (typeof entry.slug !== 'string' || entry.slug !== existingPlace.slug) return false;
        return entry.relation === relation;
      });
      if (matchingEntries.length !== 1) return false;
      const entry = matchingEntries[0];
      if (typeof entry.preimageDigest !== 'string' || entry.preimageDigest.toLowerCase() !== preimageDigest) {
        return false;
      }
      if (!Array.isArray(entry.removedItemKeys) || entry.removedItemKeys.length === 0 || entry.removedItemKeys.some(isWildcardToken)) {
        return false;
      }
      const approvedSet = new Set(entry.removedItemKeys);
      return droppedKeys.every((k) => approvedSet.has(k));
    };

    if (res.matchedPlace) {
      const existingLinks = existingLinksByPlace.get(res.matchedPlace.id) || [];
      const existingSources = existingSourcesByPlace.get(res.matchedPlace.id) || [];
      const spotAuthorizedClears = validateAndMatchOwnerClearApprovals({
        entity: spot,
        existingRow: res.matchedPlace,
        policyFlags: loaded.policyFlags,
        entityType: 'tourist_place',
        entityKey: spot.slug || spot.sourceId,
        approvedOwnerClears,
        existingValuesByField: {
          desiredStayLinks: existingLinks,
          desiredSources: existingSources
        },
        conflicts: placePreservationConflicts
      });
      const blockChildDrops = true;

      if (existingLinks.length > 0 && desiredStayLinks.length === 0 && !spotAuthorizedClears.has('desiredStayLinks')) {
        desiredStayLinks = existingLinks;
        lossReportEntries.push({
          entityType: 'tourist_place',
          sourceId: spot.sourceId,
          slug: spot.slug,
          id: res.matchedPlace.id,
          field: 'desiredStayLinks',
          classification: spot.accommodationIds === undefined ? 'MISSING_FIELD' : 'EMPTY_VALUE',
          existingValue: existingLinks.length,
          incomingValue: 0,
          plannedValue: existingLinks.length,
          action: 'PRESERVED_EXISTING'
        });
        if (loaded.policyFlags?.blockAmbiguousOverwrites) {
          placePreservationConflicts.push({
            code: 'DATA_PRESERVATION_CONFLICT',
            detail: `tourist_place '${spot.slug}' attempted unauthorized clear of ${existingLinks.length} existing stay links.`
          });
        }
      } else if (existingLinks.length > 0) {
        const nextAccIds = new Set(desiredStayLinks.map((l) => l.accommodationSourceId));
        const droppedLinks = existingLinks.filter((l) => !nextAccIds.has(l.accommodationSourceId));
        if (droppedLinks.length > 0) {
          const droppedKeys = droppedLinks.map((l) => l.accommodationSourceId);
          const approvedAll = isChildRemovalApproved(
            res.matchedPlace,
            'tourist_place_accommodations',
            droppedKeys,
            existingLinks
          );
          childDrops.push({
            placeId: res.matchedPlace.id,
            slug: spot.slug,
            relation: 'tourist_place_accommodations',
            droppedItems: droppedLinks,
            approvedByOwner: approvedAll
          });
          if (blockChildDrops && !approvedAll) {
            placePreservationConflicts.push({
              code: 'CHILD_LINK_DROP_CONFLICT',
              detail: `tourist_place '${spot.slug}' would drop ${droppedLinks.length} existing stay link(s) without exact identity- and preimage-bound owner removal approval.`
            });
          }
        }
      }

      if (existingSources.length > 0 && desiredSources.length === 0 && !spotAuthorizedClears.has('desiredSources')) {
        desiredSources = existingSources;
        lossReportEntries.push({
          entityType: 'tourist_place',
          sourceId: spot.sourceId,
          slug: spot.slug,
          id: res.matchedPlace.id,
          field: 'desiredSources',
          classification: spot.sourceIds === undefined ? 'MISSING_FIELD' : 'EMPTY_VALUE',
          existingValue: existingSources.length,
          incomingValue: 0,
          plannedValue: existingSources.length,
          action: 'PRESERVED_EXISTING'
        });
        if (loaded.policyFlags?.blockAmbiguousOverwrites) {
          placePreservationConflicts.push({
            code: 'DATA_PRESERVATION_CONFLICT',
            detail: `tourist_place '${spot.slug}' attempted unauthorized clear of ${existingSources.length} existing source citations.`
          });
        }
      } else if (existingSources.length > 0) {
        const nextSrcKeys = new Set(desiredSources.map((s) => `${s.source_title}|${s.source_url ?? ''}`));
        const droppedSources = existingSources.filter((s) => !nextSrcKeys.has(`${s.source_title}|${s.source_url ?? ''}`));
        if (droppedSources.length > 0) {
          const droppedKeys = droppedSources.map((s) => `${s.source_title}|${s.source_url ?? ''}`);
          const approvedAll = isChildRemovalApproved(
            res.matchedPlace,
            'tourist_place_sources',
            droppedKeys,
            existingSources
          );
          childDrops.push({
            placeId: res.matchedPlace.id,
            slug: spot.slug,
            relation: 'tourist_place_sources',
            droppedItems: droppedSources,
            approvedByOwner: approvedAll
          });
          if (blockChildDrops && !approvedAll) {
            placePreservationConflicts.push({
              code: 'CHILD_SOURCE_DROP_CONFLICT',
              detail: `tourist_place '${spot.slug}' would drop ${droppedSources.length} existing citation(s) without exact identity- and preimage-bound owner removal approval.`
            });
          }
        }
      }
    }

    if (placePreservationConflicts.length > 0) {
      placeOperations.push({
        operation: 'BLOCKED',
        sourceId: spot.sourceId,
        slug: spot.slug,
        name: spot.name,
        existingId: res.matchedPlaceId,
        reasons: placePreservationConflicts,
        fields: null,
        diffs: {},
        stayLinksChanged: false,
        desiredStayLinks: [],
        sourcesChanged: false,
        desiredSources: []
      });
      continue;
    }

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
    approvedOwnerClears: approvedOwnerClears ?? null,
    approvedOwnerChildRemovals: approvedOwnerChildRemovals ?? null,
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

  const lossReport = {
    preservedCount: lossReportEntries.filter((e) => e.action.startsWith('PRESERVED')).length,
    verifiedReplacementCount: lossReportEntries.filter((e) => e.action === 'UPDATED_WITH_VERIFIED_VALUE').length,
    authorizedClearCount: lossReportEntries.filter((e) => e.action === 'CLEARED_BY_AUTHORIZATION').length,
    childDropCount: childDrops.length,
    blockedPreservationConflicts: [
      ...accOperations.filter((o) => o.operation === 'BLOCKED').flatMap((o) => o.reasons || []),
      ...placeOperations.filter((o) => o.operation === 'BLOCKED').flatMap((o) => o.reasons || [])
    ].filter((r) => [
      'DATA_PRESERVATION_CONFLICT',
      'UNAUTHORIZED_CLEAR_REQUEST',
      'AMBIGUOUS_APPROVAL_REJECTED',
      'CONTRADICTORY_APPROVAL_CONFLICT',
      'PREIMAGE_MISMATCH_APPROVAL_REJECTED',
      'JSON_TYPE_MISMATCH_CONFLICT',
      'IMAGE_OVERWRITE_CONFLICT',
      'AMBIGUOUS_COORDINATE_OVERWRITE_CONFLICT',
      'CHILD_LINK_DROP_CONFLICT',
      'CHILD_SOURCE_DROP_CONFLICT'
    ].includes(r.code)),
    entries: lossReportEntries,
    childDrops
  };

  return {
    ...deterministicPayload,
    planHash,
    canApply,
    validation,
    globalBlocks: reconciliation.globalBlocks,
    fuzzyAdvisories: reconciliation.fuzzyAdvisories,
    lossReport,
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
  computePreservationPreimageDigest,
  generateDryRunPlan,
  formatDryRunHumanReport
};
