import { AIQualityAssessor } from '../services/images/aiQualityAssessor.js';
import { validateExternalImageUrl } from '../utils/urlSecurity.js';
import { verifyConnectionDatabase } from './dbSafety.js';
import { validateImageCandidateRecord } from './schemaValidator.js';

export const ALLOWED_CIMS_ENTITY_TYPES = new Set(['state', 'district', 'tourist_place']);
export const CANONICAL_PLACEHOLDER_IMAGE = '/images/destination-placeholder.svg';

/**
 * Enforces Stage 10 CIMS entity boundary and provenance contract before deduplication or staging.
 * Strictly prohibits adding 'accommodation' as a CIMS entity type.
 */
export function evaluateCimsCandidateCompatibility(candidate, {
  entityType = 'tourist_place',
  stateName = 'West Bengal',
  districtName = '',
  existingImages = [],
  existingActiveMappings = []
} = {}) {
  if (!ALLOWED_CIMS_ENTITY_TYPES.has(entityType)) {
    return {
      compatible: false,
      action: 'REJECTED_UNSUPPORTED_ENTITY_TYPE',
      errors: [`Unsupported CIMS entity_type '${entityType}'. Accommodations must use accommodations.image_url.`],
      aiAssessment: null,
      duplicateImageId: null
    };
  }

  const schemaCheck = validateImageCandidateRecord(candidate);
  if (!schemaCheck.valid) {
    return {
      compatible: false,
      action: 'REJECTED_INVALID_PROVENANCE',
      errors: schemaCheck.errors,
      aiAssessment: null,
      duplicateImageId: null
    };
  }

  const displayUrl = candidate.displayUrl || candidate.candidateDisplayUrl;
  const ssrfDisplay = validateExternalImageUrl(displayUrl, { allowHttp: false });
  if (!ssrfDisplay.valid) {
    return {
      compatible: false,
      action: 'REJECTED_SECURITY_BLOCKED',
      errors: [ssrfDisplay.error],
      aiAssessment: null,
      duplicateImageId: null
    };
  }

  const providerName = (candidate.providerName || candidate.imageSource || 'wikimedia').toLowerCase().includes('wiki')
    ? 'wikimedia'
    : (candidate.providerName || candidate.imageSource).toLowerCase();
  const providerImageId = candidate.commonsTitle || candidate.altTitle || candidate.providerImageId || null;

  // Duplicate detection matching existing CIMS uniqueness semantics
  const duplicateImage = (existingImages || []).find((img) =>
    img.display_url === ssrfDisplay.normalizedUrl ||
    img.original_url === ssrfDisplay.normalizedUrl ||
    (providerImageId && img.provider_name === providerName && img.provider_image_id === providerImageId)
  );

  // Check if target entity already holds an active primary CIMS image
  const placeRef = candidate.spotSourceId || candidate.destinationSourceId;
  const activeExisting = (existingActiveMappings || []).find(
    (m) => m.is_active && m.image_role === 'primary' && (
      (m.spot_source_id && m.spot_source_id === placeRef) ||
      (candidate.existingPlaceId && m.place_id === candidate.existingPlaceId)
    )
  );

  if (activeExisting && candidate.cimsAction !== 'replace_corrupted_cims') {
    return {
      compatible: true,
      action: 'PRESERVE_EXISTING_VERIFIED_PRIMARY',
      errors: [],
      duplicateImageId: duplicateImage?.id || null,
      existingActiveImageId: activeExisting.image_id,
      aiAssessment: null
    };
  }

  const assessor = new AIQualityAssessor();
  const aiAssessment = assessor.assess(
    {
      title: candidate.commonsTitle || candidate.altTitle || candidate.spotName || candidate.destinationName,
      license: candidate.licenseName || candidate.license,
      license_name: candidate.licenseName || candidate.license,
      provider_name: providerName,
      photographer_name: candidate.photographerName || candidate.photographer,
      attribution_text: candidate.attributionText || candidate.attribution,
      state: stateName,
      district: districtName,
      format: 'jpeg',
      width: candidate.width || 1280,
      height: candidate.height || 800,
      description: `${candidate.spotName || candidate.destinationName || ''} ${districtName} ${stateName}`.trim()
    },
    {
      stateName,
      regionType: entityType,
      role: 'primary',
      landmarkKeywords: [candidate.spotName || candidate.destinationName, districtName].filter(Boolean)
    }
  );

  if (!aiAssessment.isEligible) {
    return {
      compatible: false,
      action: 'REJECTED_AI_ELIGIBILITY',
      errors: [aiAssessment.rejectionReason],
      aiAssessment,
      duplicateImageId: duplicateImage?.id || null
    };
  }

  return {
    compatible: true,
    action: duplicateImage ? 'STAGED_REUSE_EXISTING_IMAGE' : 'STAGED_NEW_CIMS_CANDIDATE',
    errors: [],
    duplicateImageId: duplicateImage?.id || null,
    existingActiveImageId: activeExisting?.image_id || null,
    aiAssessment
  };
}

/**
 * Inspects candidate batch against an isolated DB cleanly without inserting/modifying live CIMS mappings.
 */
export async function auditCimsCompatibilityInDb(conn, targetDb, candidates = [], context = {}) {
  await verifyConnectionDatabase(conn, targetDb);

  const [existingImages] = await conn.query(
    'SELECT id, provider_name, provider_image_id, original_url, display_url FROM images'
  );

  const [existingActiveMappings] = await conn.query(
    `SELECT ei.id, ei.place_id, ei.image_id, ei.image_role, ei.is_active, p.source_id AS spot_source_id
     FROM entity_images ei
     JOIN tourist_places p ON p.id = ei.place_id
     WHERE ei.entity_type = 'tourist_place' AND ei.image_role = 'primary' AND ei.is_active = TRUE`
  );

  const results = candidates.map((cand) => ({
    spotSlug: cand.spotSlug || cand.destinationSlug,
    ...evaluateCimsCandidateCompatibility(cand, {
      entityType: cand.cimsEntityType || 'tourist_place',
      stateName: context.stateName || 'West Bengal',
      districtName: context.districtName || '',
      existingImages,
      existingActiveMappings
    })
  }));

  return {
    totalCandidates: candidates.length,
    compatibleCount: results.filter((r) => r.compatible).length,
    incompatibleCount: results.filter((r) => !r.compatible).length,
    preservedExistingCount: results.filter((r) => r.action === 'PRESERVE_EXISTING_VERIFIED_PRIMARY').length,
    duplicateReuseCount: results.filter((r) => r.duplicateImageId != null).length,
    results
  };
}

export default {
  ALLOWED_CIMS_ENTITY_TYPES,
  CANONICAL_PLACEHOLDER_IMAGE,
  evaluateCimsCandidateCompatibility,
  auditCimsCompatibilityInDb
};
