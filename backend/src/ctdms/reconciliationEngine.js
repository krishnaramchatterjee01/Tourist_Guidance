export const PROTECTED_BATCH01_LEGACY_IDS = new Set([3, 34, 35]);

/**
 * Collation-aware offline identity normalizer approximating MySQL utf8mb4_0900_ai_ci / utf8mb4_unicode_ci
 * (strips combining diacritical marks after NFKD decomposition, trims, and lowercases).
 * Exact server collation ligature nuances remain subject to native MySQL verification (AWAITING_NATIVE_VERIFICATION).
 */
export function normalizeCollationKey(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function tokenizeName(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !['the', 'and', 'hill', 'hills', 'park', 'lake', 'dam', 'temple'].includes(t));
}

function tokenJaccard(a, b) {
  const sA = new Set(tokenizeName(a));
  const sB = new Set(tokenizeName(b));
  if (sA.size === 0 || sB.size === 0) return 0;
  let inter = 0;
  for (const t of sA) if (sB.has(t)) inter += 1;
  return inter / (sA.size + sB.size - inter);
}

/**
 * Deterministic 3-tier identity reconciliation (existingDbPlaceId -> source_id -> district_id+slug).
 * Blocks any conflicting match, cross-district ownership mismatch, global slug collision, or
 * protected legacy Batch 01 anchor modification without explicit fixture override.
 */
export function reconcileManifestWithDb(loadedManifest, dbContext, options = {}) {
  const {
    allowProtectedLegacyIdsInTest = Boolean(loadedManifest?.policyFlags?.allowProtectedLegacyIdsInTest)
  } = options;

  const {
    stateSlug,
    districtSlug,
    districtIdExpected,
    legacyReconciliation = [],
    datasets
  } = loadedManifest;

  const {
    state,
    district,
    districtPlaces = [],
    allPlaceIdentities = [],
    districtAccommodations = [],
    allAccIdentities = []
  } = dbContext;

  const globalBlocks = [];
  if (!state) {
    globalBlocks.push({ code: 'MISSING_STATE', message: `State '${stateSlug}' not found in target DB.` });
  }
  if (!district) {
    globalBlocks.push({
      code: 'MISSING_DISTRICT',
      message: `District '${districtSlug}' under '${stateSlug}' not found in target DB.`
    });
  } else if (district.id !== districtIdExpected && !loadedManifest.policyFlags?.allowDistrictIdOverrideForSyntheticTest) {
    globalBlocks.push({
      code: 'DISTRICT_ID_MISMATCH',
      message: `Expected districtId=${districtIdExpected}, DB holds districtId=${district.id}.`
    });
  }

  const targetDistrictId = district?.id || null;

  // Build DB lookup maps (exact + collation-aware normalized keys for C3)
  const allById = new Map(allPlaceIdentities.map((p) => [p.id, p]));
  const allBySourceId = new Map(allPlaceIdentities.filter((p) => p.source_id).map((p) => [p.source_id, p]));
  const allBySourceCollation = new Map();
  for (const p of allPlaceIdentities) {
    if (!p.source_id) continue;
    const key = normalizeCollationKey(p.source_id);
    if (!allBySourceCollation.has(key)) allBySourceCollation.set(key, []);
    allBySourceCollation.get(key).push(p);
  }

  const allBySlug = new Map();
  const allBySlugCollation = new Map();
  for (const p of allPlaceIdentities) {
    if (!allBySlug.has(p.slug)) allBySlug.set(p.slug, []);
    allBySlug.get(p.slug).push(p);
    const colKey = normalizeCollationKey(p.slug);
    if (!allBySlugCollation.has(colKey)) allBySlugCollation.set(colKey, []);
    allBySlugCollation.get(colKey).push(p);
  }

  const distBySourceId = new Map(districtPlaces.filter((p) => p.source_id).map((p) => [p.source_id, p]));
  const distBySlug = new Map(districtPlaces.map((p) => [p.slug, p]));
  const distById = new Map(districtPlaces.map((p) => [p.id, p]));

  const legacyRuleBySourceId = new Map(legacyReconciliation.filter((r) => r.sourceId).map((r) => [r.sourceId, r]));
  const legacyRuleBySlug = new Map(legacyReconciliation.filter((r) => r.slug).map((r) => [r.slug, r]));
  const seenLegacyPlaceIds = new Map();
  for (const r of legacyReconciliation) {
    if (r.existingDbPlaceId != null) {
      if (seenLegacyPlaceIds.has(r.existingDbPlaceId)) {
        globalBlocks.push({
          code: 'DUPLICATE_LEGACY_PLACE_ID_MAPPING',
          message: `legacyReconciliation maps existingDbPlaceId=${r.existingDbPlaceId} multiple times.`
        });
      }
      seenLegacyPlaceIds.set(r.existingDbPlaceId, r);
    }
  }

  const excludedByRuleSlugs = new Set();
  const specialRules = datasets.reconciliationRules?.specialBoundaryResolutions || [];
  for (const rule of specialRules) {
    if (rule.excludedFrom === districtSlug && rule.slug) {
      excludedByRuleSlugs.add(rule.slug);
    }
  }

  const destinationResults = [];
  const fuzzyAdvisories = [];
  const manifestSourceIds = new Set();
  const manifestSlugs = new Set();

  for (const dest of datasets.destinations || []) {
    const conflicts = [];
    const warnings = [];

    const normalizedManifestSourceKey = normalizeCollationKey(dest.sourceId);
    if (manifestSourceIds.has(normalizedManifestSourceKey)) {
      conflicts.push({ code: 'MANIFEST_DUPLICATE_SOURCE_ID', detail: `Duplicate sourceId '${dest.sourceId}' in manifest (collation-normalized).` });
    }
    manifestSourceIds.add(normalizedManifestSourceKey);

    const normalizedManifestSlug = normalizeCollationKey(dest.slug);
    if (manifestSlugs.has(normalizedManifestSlug)) {
      conflicts.push({ code: 'MANIFEST_DUPLICATE_SLUG', detail: `Duplicate slug '${dest.slug}' in manifest (collation-normalized).` });
    }
    manifestSlugs.add(normalizedManifestSlug);

    if (excludedByRuleSlugs.has(dest.slug)) {
      conflicts.push({
        code: 'RECONCILIATION_RULE_EXCLUDED',
        detail: `Slug '${dest.slug}' is excluded from '${districtSlug}' by reconciliationRules.`
      });
    }

    const legRule = legacyRuleBySourceId.get(dest.sourceId) || legacyRuleBySlug.get(dest.slug) || null;
    const explicitId = legRule?.existingDbPlaceId ?? dest.existingDbPlaceId ?? dest.existingPlaceId ?? null;

    // 1. Resolve via Priority 1 -> 2 -> 3
    const byExplicitId = explicitId != null ? allById.get(explicitId) || null : null;
    const bySourceGlobal = allBySourceId.get(dest.sourceId) || null;
    const bySourceCollationList = allBySourceCollation.get(normalizedManifestSourceKey) || [];
    const bySlugDistrict = targetDistrictId ? distBySlug.get(dest.slug) || null : null;
    const bySlugGlobalList = allBySlug.get(dest.slug) || [];
    const bySlugCollationList = allBySlugCollation.get(normalizedManifestSlug) || [];
    const bySlugOtherDistrict = bySlugGlobalList.filter((p) => p.district_id !== targetDistrictId);
    const byCollationOtherDistrict = bySlugCollationList.filter(
      (p) => p.district_id !== targetDistrictId && p.slug !== dest.slug
    );

    if (explicitId != null && !byExplicitId) {
      conflicts.push({
        code: 'MISSING_EXPLICIT_PLACE_ID',
        detail: `Manifest references existingDbPlaceId=${explicitId}, which does not exist in DB.`
      });
    }

    const resolvedIds = new Set(
      [byExplicitId?.id, bySourceGlobal?.id, bySlugDistrict?.id].filter((id) => id != null)
    );

    if (resolvedIds.size > 1) {
      conflicts.push({
        code: 'CONFLICTING_IDENTITY_MATCH',
        detail: `Identity mismatch for '${dest.slug}': explicitId->${byExplicitId?.id ?? 'none'}, sourceId->${bySourceGlobal?.id ?? 'none'}, district+slug->${bySlugDistrict?.id ?? 'none'}.`
      });
    }

    // Check cross-district ownership & global slug collisions
    if (byExplicitId && targetDistrictId && byExplicitId.district_id !== targetDistrictId) {
      conflicts.push({
        code: 'CROSS_DISTRICT_OWNERSHIP_CONFLICT',
        detail: `Explicit ID ${byExplicitId.id} belongs to district_id=${byExplicitId.district_id}, not ${targetDistrictId}.`
      });
    }
    if (bySourceGlobal && targetDistrictId && bySourceGlobal.district_id !== targetDistrictId) {
      conflicts.push({
        code: 'SOURCE_ID_CROSS_DISTRICT_COLLISION',
        detail: `source_id '${dest.sourceId}' already exists under district_id=${bySourceGlobal.district_id} (place id=${bySourceGlobal.id}).`
      });
    }
    const sourceCollationConflicts = bySourceCollationList.filter(
      (p) => p.source_id !== dest.sourceId
    );
    if (sourceCollationConflicts.length > 0) {
      conflicts.push({
        code: 'SOURCE_ID_COLLATION_COLLISION',
        detail: `source_id '${dest.sourceId}' collides under case/accent-insensitive collation with DB place(s): ${sourceCollationConflicts.map((p) => `id=${p.id},source_id=${p.source_id}`).join('; ')}.`
      });
    }
    if (bySlugOtherDistrict.length > 0) {
      conflicts.push({
        code: 'GLOBAL_SLUG_COLLISION',
        detail: `Slug '${dest.slug}' already exists in other district(s): ${bySlugOtherDistrict.map((p) => `id=${p.id},district=${p.district_id}`).join('; ')}.`
      });
    }
    if (byCollationOtherDistrict.length > 0) {
      conflicts.push({
        code: 'GLOBAL_COLLATION_SLUG_COLLISION',
        detail: `Slug '${dest.slug}' collides under case/accent-insensitive collation in other district(s): ${byCollationOtherDistrict.map((p) => `id=${p.id},district=${p.district_id},slug=${p.slug}`).join('; ')}.`
      });
    }
    const bySlugSameDistrict = targetDistrictId
      ? bySlugGlobalList.filter((p) => p.district_id === targetDistrictId)
      : [];
    if (bySlugSameDistrict.length > 1) {
      conflicts.push({
        code: 'LOCAL_DUPLICATE_SLUG_COLLISION',
        detail: `Slug '${dest.slug}' appears ${bySlugSameDistrict.length} times inside district_id=${targetDistrictId}.`
      });
    }
    const localCollationVariants = targetDistrictId
      ? bySlugCollationList.filter((p) => p.district_id === targetDistrictId && p.slug !== dest.slug)
      : [];
    if (localCollationVariants.length > 0) {
      conflicts.push({
        code: 'LOCAL_COLLATION_SLUG_COLLISION',
        detail: `Slug '${dest.slug}' collides under case/accent-insensitive collation inside district_id=${targetDistrictId} with '${localCollationVariants.map((p) => p.slug).join(', ')}'.`
      });
    }

    const matchedPlace =
      resolvedIds.size === 1 && targetDistrictId
        ? distById.get([...resolvedIds][0]) || distBySourceId.get(dest.sourceId) || bySlugDistrict || null
        : null;

    if (
      matchedPlace &&
      matchedPlace.source_id &&
      matchedPlace.source_id !== dest.sourceId &&
      !legRule?.allowSourceIdMigration
    ) {
      conflicts.push({
        code: 'SOURCE_ID_MISMATCH_ON_MATCHED_PLACE',
        detail: `Matched place id=${matchedPlace.id} already owns source_id='${matchedPlace.source_id}', refusing overwrite to '${dest.sourceId}'.`
      });
    }

    if (matchedPlace && PROTECTED_BATCH01_LEGACY_IDS.has(matchedPlace.id) && !allowProtectedLegacyIdsInTest) {
      conflicts.push({
        code: 'LEGACY_BATCH01_ANCHOR_PROTECTED',
        detail: `Legacy place id=${matchedPlace.id} ('${matchedPlace.slug}') is frozen until Phase 6.`
      });
    }

    // Fuzzy candidate advisory ONLY when unmatched cleanly (never auto-merges!)
    if (!matchedPlace && conflicts.length === 0) {
      for (const existing of allPlaceIdentities) {
        const score = tokenJaccard(dest.name, existing.name);
        if (score >= 0.75) {
          fuzzyAdvisories.push({
            candidateSlug: dest.slug,
            candidateName: dest.name,
            similarDbPlaceId: existing.id,
            similarDbDistrictId: existing.district_id,
            similarDbName: existing.name,
            similarityScore: Number(score.toFixed(2)),
            action: 'ADVISORY_ONLY_NO_AUTO_MERGE'
          });
        }
      }
    }

    const preserveCoreIdentity = Boolean(
      dest._preserveCoreIdentity || legRule?.preserveCoreIdentity
    );

    destinationResults.push({
      destination: dest,
      matchedPlaceId: matchedPlace?.id || null,
      matchedPlace,
      matchMethod: matchedPlace
        ? (byExplicitId?.id === matchedPlace.id
          ? 'existingDbPlaceId'
          : bySourceGlobal?.id === matchedPlace.id
            ? 'source_id'
            : 'district_id+slug')
        : null,
      preserveCoreIdentity,
      blocked: conflicts.length > 0,
      conflicts,
      warnings
    });
  }

  // Reconcile accommodations by immutable source_id cleanly (with collation normalization, C3)
  const accAllBySource = new Map();
  const accAllBySourceCollation = new Map();
  for (const a of allAccIdentities) {
    if (!a.source_id) continue;
    accAllBySource.set(a.source_id, a);
    const colKey = normalizeCollationKey(a.source_id);
    if (!accAllBySourceCollation.has(colKey)) accAllBySourceCollation.set(colKey, []);
    accAllBySourceCollation.get(colKey).push(a);
  }
  const accDistBySource = new Map(districtAccommodations.map((a) => [a.source_id, a]));
  const accDistBySourceCollation = new Map();
  const accDistByNameCollation = new Map();
  for (const a of districtAccommodations) {
    const sKey = normalizeCollationKey(a.source_id);
    if (!accDistBySourceCollation.has(sKey)) accDistBySourceCollation.set(sKey, []);
    accDistBySourceCollation.get(sKey).push(a);
    const nKey = normalizeCollationKey(a.name);
    if (!accDistByNameCollation.has(nKey)) accDistByNameCollation.set(nKey, []);
    accDistByNameCollation.get(nKey).push(a);
  }
  const accManifestSourceIds = new Set();
  const accommodationResults = [];

  for (const acc of datasets.accommodations || []) {
    const conflicts = [];
    const normAccSource = normalizeCollationKey(acc.sourceId);
    if (accManifestSourceIds.has(normAccSource)) {
      conflicts.push({
        code: 'ACCOMMODATION_DUPLICATE_SOURCE_ID',
        detail: `Duplicate accommodation sourceId '${acc.sourceId}' in manifest (collation-normalized).`
      });
    }
    accManifestSourceIds.add(normAccSource);

    const globalMatch = accAllBySource.get(acc.sourceId);
    const globalCollationMatches = (accAllBySourceCollation.get(normAccSource) || []).filter(
      (a) => targetDistrictId && a.district_id !== targetDistrictId
    );
    if ((globalMatch && targetDistrictId && globalMatch.district_id !== targetDistrictId) || globalCollationMatches.length > 0) {
      const ref = globalMatch || globalCollationMatches[0];
      conflicts.push({
        code: 'ACCOMMODATION_CROSS_DISTRICT_CONFLICT',
        detail: `Accommodation sourceId '${acc.sourceId}' conflicts with district_id=${ref.district_id}.`
      });
    }

    const localMatch = accDistBySource.get(acc.sourceId) || null;
    const localCollationVariants = (accDistBySourceCollation.get(normAccSource) || []).filter(
      (a) => a.source_id !== acc.sourceId
    );
    if (localCollationVariants.length > 0) {
      conflicts.push({
        code: 'ACCOMMODATION_COLLATION_CONFLICT',
        detail: `Accommodation sourceId '${acc.sourceId}' collides under case/accent normalization with local DB source_id '${localCollationVariants[0].source_id}'.`
      });
    }

    const localNameCollisions = (accDistByNameCollation.get(normalizeCollationKey(acc.name)) || []).filter(
      (a) => a.source_id !== acc.sourceId
    );
    if (localNameCollisions.length > 0) {
      conflicts.push({
        code: 'ACCOMMODATION_COLLATION_CONFLICT',
        detail: `Accommodation name '${acc.name}' collides under case/accent normalization with local stay '${localNameCollisions[0].source_id}'.`
      });
    }

    accommodationResults.push({
      accommodation: acc,
      matchedAccId: localMatch?.id || null,
      matchedAcc: localMatch,
      blocked: conflicts.length > 0,
      conflicts
    });
  }

  return {
    globalBlocks,
    hasBlockingConflicts:
      globalBlocks.length > 0 ||
      destinationResults.some((r) => r.blocked) ||
      accommodationResults.some((r) => r.blocked),
    destinationResults,
    accommodationResults,
    fuzzyAdvisories
  };
}

export default {
  PROTECTED_BATCH01_LEGACY_IDS,
  normalizeCollationKey,
  reconcileManifestWithDb
};
