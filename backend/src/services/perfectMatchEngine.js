/**
 * Deterministic Perfect Match Recommendation Engine (Pure, Side-Effect Free)
 *
 * Evaluates validated user preferences against normalized destination records
 * from `destinationTaxonomy.js` using dynamic denominator normalization,
 * explicit provenance/coverage separation, conflict awareness, and stable tie-breaking.
 */

import {
  INTEREST_OPTIONS,
  INTEREST_LABEL_MAP,
  SEASON_OPTIONS,
  SEASON_LABEL_MAP,
  PACE_OPTIONS,
  PACE_LABEL_MAP,
  DURATION_OPTIONS,
  DURATION_LABEL_MAP,
  ENTRY_FEE_OPTIONS,
  ENTRY_FEE_LABEL_MAP,
  WHOLE_TRIP_BUDGET_AVAILABILITY
} from './destinationTaxonomy.js';

export const PUBLIC_ELIGIBLE_STATUSES = Object.freeze([
  'publishable',
  'publishable_with_advisory'
]);

export const MATCHING_WEIGHTS = Object.freeze({
  interests: 35,
  season: 20,
  suitability: 15,
  pace: 15,
  duration: 10,
  entryFee: 5
});

export const SELECTION_LIMITS = Object.freeze({
  interests: 6,
  seasons: 5,
  pace: 3,
  durations: 4,
  defaultLimit: 24,
  maxLimit: 50
});

const ALLOWED_INTERESTS = new Set(INTEREST_OPTIONS.map((o) => o.slug));
const ALLOWED_SEASONS = new Set(SEASON_OPTIONS.map((o) => o.slug));
const ALLOWED_PACES = new Set(PACE_OPTIONS.map((o) => o.slug));
const ALLOWED_DURATIONS = new Set(DURATION_OPTIONS.map((o) => o.slug));
const ALLOWED_ENTRY_FEES = new Set(['free', 'paid', 'no-preference']);
const ALLOWED_REQUEST_KEYS = new Set([
  'interests',
  'seasons',
  'familyFriendly',
  'seniorFriendly',
  'pace',
  'durations',
  'entryFee',
  'stateSlug',
  'districtSlug',
  'preferOffbeat',
  'limit',
  'page'
]);

const SUITABILITY_SCORES = Object.freeze({
  suitable: 1.0,
  suitable_with_precautions: 0.75,
  conditionally_suitable: 0.55,
  not_recommended: 0.0
});

const CONFIDENCE_RANK = Object.freeze({
  high: 3,
  moderate: 2,
  limited: 1
});

function validateSlugArray(value, fieldName, allowedSet, maxLen, errors) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    errors.push(`${fieldName} must be an array of supported slugs.`);
    return [];
  }
  const unique = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') {
      errors.push(`${fieldName} entries must be strings.`);
      return [];
    }
    const clean = item.trim().toLowerCase();
    if (!clean || !allowedSet.has(clean)) {
      errors.push(`Unsupported value '${item}' in ${fieldName}.`);
      continue;
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
  }
  if (unique.length > maxLen) {
    errors.push(`${fieldName} allows at most ${maxLen} selections.`);
  }
  return unique;
}

function validateOptionalSlugString(value, fieldName, errors) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    errors.push(`${fieldName} must be a string.`);
    return null;
  }
  const clean = value.trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(clean) || clean.length > 120) {
    errors.push(`Invalid ${fieldName} format.`);
    return null;
  }
  return clean;
}

function validateOptionalBoolean(value, fieldName, errors) {
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') {
    errors.push(`${fieldName} must be a boolean.`);
    return false;
  }
  return value;
}

/**
 * Validates and normalizes a POST /api/recommendations/match request body.
 * Rejects unsupported fields, malformed arrays, invalid slugs, budget/rating/solo/romantic
 * attempts, and empty preference payloads with clear error messages.
 */
export function validateMatchPreferences(rawBody) {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return {
      valid: false,
      errors: ['Request body must be a JSON object.'],
      preferences: null
    };
  }

  const errors = [];
  for (const key of Object.keys(rawBody)) {
    if (!ALLOWED_REQUEST_KEYS.has(key)) {
      if (key === 'budget' || key === 'tripBudget') {
        errors.push('Whole-trip budget filtering is not yet available.');
      } else if (key === 'solo' || key === 'romantic' || key === 'couples') {
        errors.push(`Unsupported suitability preference '${key}'.`);
      } else if (key === 'minRating' || key === 'rating') {
        errors.push('Numerical rating filtering is not available.');
      } else {
        errors.push(`Unsupported preference field '${key}'.`);
      }
    }
  }

  const interests = validateSlugArray(rawBody.interests, 'interests', ALLOWED_INTERESTS, SELECTION_LIMITS.interests, errors);
  const seasons = validateSlugArray(rawBody.seasons, 'seasons', ALLOWED_SEASONS, SELECTION_LIMITS.seasons, errors);
  const pace = validateSlugArray(rawBody.pace, 'pace', ALLOWED_PACES, SELECTION_LIMITS.pace, errors);
  const durations = validateSlugArray(rawBody.durations, 'durations', ALLOWED_DURATIONS, SELECTION_LIMITS.durations, errors);
  const familyFriendly = validateOptionalBoolean(rawBody.familyFriendly, 'familyFriendly', errors);
  const seniorFriendly = validateOptionalBoolean(rawBody.seniorFriendly, 'seniorFriendly', errors);
  const preferOffbeat = validateOptionalBoolean(rawBody.preferOffbeat, 'preferOffbeat', errors);

  let entryFee = 'no-preference';
  if (rawBody.entryFee !== undefined && rawBody.entryFee !== null && rawBody.entryFee !== '') {
    if (typeof rawBody.entryFee !== 'string') {
      errors.push('entryFee must be a string.');
    } else {
      const cleanFee = rawBody.entryFee.trim().toLowerCase();
      if (!ALLOWED_ENTRY_FEES.has(cleanFee)) {
        errors.push(`Unsupported value '${rawBody.entryFee}' in entryFee. Allowed: free, paid, no-preference.`);
      } else {
        entryFee = cleanFee;
      }
    }
  }

  const stateSlug = validateOptionalSlugString(rawBody.stateSlug, 'stateSlug', errors);
  const districtSlug = validateOptionalSlugString(rawBody.districtSlug, 'districtSlug', errors);
  if (districtSlug && !stateSlug) {
    errors.push('stateSlug is required when districtSlug is provided.');
  }

  let limit = SELECTION_LIMITS.defaultLimit;
  if (rawBody.limit !== undefined && rawBody.limit !== null) {
    const parsedLimit = Number(rawBody.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > SELECTION_LIMITS.maxLimit) {
      errors.push(`limit must be an integer between 1 and ${SELECTION_LIMITS.maxLimit}.`);
    } else {
      limit = parsedLimit;
    }
  }

  let page = 1;
  if (rawBody.page !== undefined && rawBody.page !== null) {
    const parsedPage = Number(rawBody.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 1000) {
      errors.push('page must be a positive integer.');
    } else {
      page = parsedPage;
    }
  }

  const hasMeaningfulPreference =
    interests.length > 0 ||
    seasons.length > 0 ||
    familyFriendly ||
    seniorFriendly ||
    pace.length > 0 ||
    durations.length > 0 ||
    entryFee === 'free' ||
    entryFee === 'paid' ||
    preferOffbeat;

  if (!hasMeaningfulPreference) {
    errors.push('Select at least one meaningful preference before searching.');
  }

  if (errors.length > 0) {
    return { valid: false, errors, preferences: null };
  }

  return {
    valid: true,
    errors: [],
    preferences: {
      interests,
      seasons,
      familyFriendly,
      seniorFriendly,
      pace,
      durations,
      entryFee,
      stateSlug,
      districtSlug,
      preferOffbeat,
      limit,
      page
    }
  };
}

function classifyConfidence({
  requestedCriteriaCount,
  evaluatedCriteriaCount,
  weightedDataCoverage,
  hasVerifiedOrCompleteCriterion
}) {
  if (evaluatedCriteriaCount === 0 || weightedDataCoverage < 50) {
    return 'limited';
  }
  if (requestedCriteriaCount >= 2 && evaluatedCriteriaCount === 1) {
    return 'limited';
  }
  if (evaluatedCriteriaCount === 1) {
    return hasVerifiedOrCompleteCriterion ? 'moderate' : 'limited';
  }
  if (weightedDataCoverage >= 85 && evaluatedCriteriaCount >= 2 && hasVerifiedOrCompleteCriterion) {
    return 'high';
  }
  return 'moderate';
}

function buildScoreBasisLabel(evaluatedLabels, requestedCriteriaCount, evaluatedCriteriaCount) {
  if (evaluatedCriteriaCount === 0) {
    return 'No requested criteria could be evaluated from available data';
  }
  if (evaluatedCriteriaCount === 1) {
    return `Based on ${evaluatedLabels[0]} only`;
  }
  return `Evaluated ${evaluatedCriteriaCount} of ${requestedCriteriaCount} requested criteria`;
}

/**
 * Evaluates a single normalized destination record against validated preferences.
 */
export function scoreDestination(candidate, preferences) {
  const tax = candidate.taxonomy;
  const matchedReasons = [];
  const missingDataNotes = ['Whole-trip budget unavailable'];
  const evaluatedLabels = [];

  let requestedWeightSum = 0;
  let evaluatedWeightSum = 0;
  let weightedMatchedSum = 0;
  let requestedCriteriaCount = 0;
  let evaluatedCriteriaCount = 0;
  let matchedKnownCriteriaCount = 0;
  let hasVerifiedOrCompleteCriterion = false;
  let hasSuitabilityConflict = false;

  // 1. Travel Interests (weight 35)
  if (preferences.interests.length > 0) {
    requestedCriteriaCount += 1;
    requestedWeightSum += MATCHING_WEIGHTS.interests;

    const intTax = tax.interests;
    const matched = preferences.interests.filter((slug) => intTax.values.includes(slug));

    if (intTax.completeness === 'unmapped' || intTax.values.length === 0) {
      missingDataNotes.push('Category information could not yet be mapped to standard interests');
    } else if (intTax.completeness === 'partial' && matched.length === 0) {
      // Do NOT treat incomplete category mapping as a confirmed mismatch
      missingDataNotes.push('Category mapping is incomplete; selected interests could not be fully verified');
    } else {
      evaluatedCriteriaCount += 1;
      evaluatedWeightSum += MATCHING_WEIGHTS.interests;
      evaluatedLabels.push('Travel Interests');

      const ratio = matched.length / preferences.interests.length;
      weightedMatchedSum += ratio * MATCHING_WEIGHTS.interests;

      if (matched.length > 0) {
        matchedKnownCriteriaCount += 1;
        if (intTax.completeness === 'complete') {
          hasVerifiedOrCompleteCriterion = true;
        }
        const labels = matched.map((s) => INTEREST_LABEL_MAP[s] || s).join(', ');
        matchedReasons.push(
          matched.length === preferences.interests.length
            ? `Matches ${labels}`
            : `Matches ${matched.length} of ${preferences.interests.length} selected interests (${labels})`
        );
      }
      if (intTax.completeness === 'partial') {
        missingDataNotes.push('Some category labels on this destination are not yet mapped');
      }
    }
  }

  // 2. Season (weight 20)
  if (preferences.seasons.length > 0) {
    requestedCriteriaCount += 1;
    requestedWeightSum += MATCHING_WEIGHTS.season;

    const seasonTax = tax.season;
    if (seasonTax.state === 'unknown' || seasonTax.values.length === 0) {
      missingDataNotes.push('Seasonal metadata is not available');
    } else {
      evaluatedCriteriaCount += 1;
      evaluatedWeightSum += MATCHING_WEIGHTS.season;
      evaluatedLabels.push('Season');

      if (seasonTax.isYearRound) {
        weightedMatchedSum += MATCHING_WEIGHTS.season;
        matchedKnownCriteriaCount += 1;
        matchedReasons.push('Best-time notes indicate year-round visiting');
      } else {
        const matchedSeasons = preferences.seasons.filter((s) => seasonTax.values.includes(s));
        const ratio = matchedSeasons.length / preferences.seasons.length;
        weightedMatchedSum += ratio * MATCHING_WEIGHTS.season;
        if (matchedSeasons.length > 0) {
          matchedKnownCriteriaCount += 1;
          const labels = matchedSeasons.map((s) => SEASON_LABEL_MAP[s] || s).join(', ');
          matchedReasons.push(
            seasonTax.rawValue
              ? `Seasonal info supports ${labels} (${seasonTax.rawValue})`
              : `Seasonal info supports ${labels}`
          );
        }
      }
    }
  }

  // 3. Travel Suitability (weight 15 total; split evenly if both family & senior selected)
  const requestedSuitabilityCount =
    (preferences.familyFriendly ? 1 : 0) + (preferences.seniorFriendly ? 1 : 0);
  if (requestedSuitabilityCount > 0) {
    const unitWeight = MATCHING_WEIGHTS.suitability / requestedSuitabilityCount;

    if (preferences.familyFriendly) {
      requestedCriteriaCount += 1;
      requestedWeightSum += unitWeight;
      const fam = tax.suitability.family;
      if (fam.value === 'unknown') {
        missingDataNotes.push('Family suitability has not yet been verified');
      } else if (fam.value === 'not_recommended') {
        hasSuitabilityConflict = true;
        evaluatedCriteriaCount += 1;
        evaluatedWeightSum += unitWeight;
        evaluatedLabels.push('Family Suitability');
      } else {
        evaluatedCriteriaCount += 1;
        evaluatedWeightSum += unitWeight;
        evaluatedLabels.push('Family Suitability');
        const ratio = SUITABILITY_SCORES[fam.value] ?? 0;
        weightedMatchedSum += ratio * unitWeight;
        matchedKnownCriteriaCount += 1;
        if (fam.state === 'verified') hasVerifiedOrCompleteCriterion = true;
        if (fam.value === 'suitable') {
          matchedReasons.push('Marked suitable for family visits');
        } else if (fam.value === 'suitable_with_precautions') {
          matchedReasons.push('Suitable for families with precautions');
        } else {
          matchedReasons.push('Conditionally suitable for families (verify terrain/access)');
        }
      }
    }

    if (preferences.seniorFriendly) {
      requestedCriteriaCount += 1;
      requestedWeightSum += unitWeight;
      const sen = tax.suitability.senior;
      if (sen.value === 'unknown') {
        missingDataNotes.push('Senior suitability has not yet been verified');
      } else if (sen.value === 'not_recommended') {
        hasSuitabilityConflict = true;
        evaluatedCriteriaCount += 1;
        evaluatedWeightSum += unitWeight;
        evaluatedLabels.push('Senior Suitability');
      } else {
        evaluatedCriteriaCount += 1;
        evaluatedWeightSum += unitWeight;
        evaluatedLabels.push('Senior Suitability');
        const ratio = SUITABILITY_SCORES[sen.value] ?? 0;
        weightedMatchedSum += ratio * unitWeight;
        matchedKnownCriteriaCount += 1;
        if (sen.state === 'verified') hasVerifiedOrCompleteCriterion = true;
        if (sen.value === 'suitable') {
          matchedReasons.push('Marked suitable for senior visitors');
        } else if (sen.value === 'suitable_with_precautions') {
          matchedReasons.push('Suitable for seniors with precautions');
        } else {
          matchedReasons.push('Conditionally suitable for seniors (verify walking/stairs)');
        }
      }
    }
  }

  // 4. Pace / Physical Effort (weight 15)
  if (preferences.pace.length > 0) {
    requestedCriteriaCount += 1;
    requestedWeightSum += MATCHING_WEIGHTS.pace;
    const paceTax = tax.pace;
    if (paceTax.value === 'unknown' || paceTax.state === 'unknown') {
      missingDataNotes.push('Physical effort metadata is not yet available');
    } else {
      evaluatedCriteriaCount += 1;
      evaluatedWeightSum += MATCHING_WEIGHTS.pace;
      evaluatedLabels.push('Physical Effort');
      if (preferences.pace.includes(paceTax.value)) {
        weightedMatchedSum += MATCHING_WEIGHTS.pace;
        matchedKnownCriteriaCount += 1;
        hasVerifiedOrCompleteCriterion = true;
        matchedReasons.push(`Physical effort level: ${PACE_LABEL_MAP[paceTax.value] || paceTax.value}`);
      }
    }
  }

  // 5. Duration (weight 10)
  if (preferences.durations.length > 0) {
    requestedCriteriaCount += 1;
    requestedWeightSum += MATCHING_WEIGHTS.duration;
    const durTax = tax.duration;
    if (durTax.value === 'unknown' || durTax.state === 'unknown') {
      missingDataNotes.push('Recommended visit duration is not available');
    } else {
      evaluatedCriteriaCount += 1;
      evaluatedWeightSum += MATCHING_WEIGHTS.duration;
      evaluatedLabels.push('Duration');
      if (preferences.durations.includes(durTax.value)) {
        weightedMatchedSum += MATCHING_WEIGHTS.duration;
        matchedKnownCriteriaCount += 1;
        matchedReasons.push(
          durTax.rawValue
            ? `Recommended duration fits ${DURATION_LABEL_MAP[durTax.value]} (${durTax.rawValue})`
            : `Recommended duration fits ${DURATION_LABEL_MAP[durTax.value]}`
        );
      }
    }
  }

  // 6. Entry Fee (weight 5; strictly independent of whole-trip budget!)
  if (preferences.entryFee === 'free' || preferences.entryFee === 'paid') {
    requestedCriteriaCount += 1;
    requestedWeightSum += MATCHING_WEIGHTS.entryFee;
    const feeTax = tax.entryFee;
    if (feeTax.value === 'unknown' || feeTax.state === 'unknown') {
      missingDataNotes.push(
        feeTax.rawStatus === 'unconfirmed'
          ? 'Entry fee status is unconfirmed'
          : 'Entry fee information is not available'
      );
    } else {
      evaluatedCriteriaCount += 1;
      evaluatedWeightSum += MATCHING_WEIGHTS.entryFee;
      evaluatedLabels.push('Entry Fee');
      if (feeTax.value === preferences.entryFee) {
        weightedMatchedSum += MATCHING_WEIGHTS.entryFee;
        matchedKnownCriteriaCount += 1;
        hasVerifiedOrCompleteCriterion = true;
        matchedReasons.push(
          feeTax.value === 'free'
            ? 'Confirmed free entry (excludes travel & stay costs)'
            : 'Confirmed paid entry'
        );
      }
    }
  }

  // Offbeat preference acts as an explicit discovery filter when it is the sole preference,
  // or as an intentional tie-breaker/signal when combined with other preferences.
  const isOffbeatMatch = preferences.preferOffbeat ? tax.discovery.isOffbeat : false;
  if (isOffbeatMatch) {
    matchedReasons.push('Curated as an offbeat destination');
  }

  const weightedDataCoverage = requestedWeightSum > 0
    ? Math.round((evaluatedWeightSum / requestedWeightSum) * 100)
    : (preferences.preferOffbeat ? 100 : 0);

  const matchScore = evaluatedWeightSum > 0
    ? Math.round((weightedMatchedSum / evaluatedWeightSum) * 100)
    : null;

  const confidenceLevel = requestedCriteriaCount === 0 && preferences.preferOffbeat
    ? 'moderate'
    : classifyConfidence({
        requestedCriteriaCount,
        evaluatedCriteriaCount,
        weightedDataCoverage,
        hasVerifiedOrCompleteCriterion
      });

  const scoreBasisLabel = requestedCriteriaCount === 0 && preferences.preferOffbeat
    ? 'Filtered by offbeat curation flag'
    : buildScoreBasisLabel(evaluatedLabels, requestedCriteriaCount, evaluatedCriteriaCount);

  return {
    candidate,
    hasSuitabilityConflict,
    isOffbeatMatch,
    weightedMatchedSum,
    matchScore,
    weightedDataCoverage,
    confidenceLevel,
    requestedCriteriaCount,
    evaluatedCriteriaCount,
    matchedKnownCriteriaCount,
    scoreBasisLabel,
    matchedReasons,
    missingDataNotes
  };
}

function compareScoredResults(a, b, preferOffbeat) {
  const scoreA = a.matchScore ?? -1;
  const scoreB = b.matchScore ?? -1;
  if (scoreB !== scoreA) return scoreB - scoreA;

  if (b.matchedKnownCriteriaCount !== a.matchedKnownCriteriaCount) {
    return b.matchedKnownCriteriaCount - a.matchedKnownCriteriaCount;
  }

  if (b.weightedDataCoverage !== a.weightedDataCoverage) {
    return b.weightedDataCoverage - a.weightedDataCoverage;
  }

  const confA = CONFIDENCE_RANK[a.confidenceLevel] || 0;
  const confB = CONFIDENCE_RANK[b.confidenceLevel] || 0;
  if (confB !== confA) return confB - confA;

  if (preferOffbeat) {
    const offA = a.candidate.taxonomy.discovery.isOffbeat ? 1 : 0;
    const offB = b.candidate.taxonomy.discovery.isOffbeat ? 1 : 0;
    if (offB !== offA) return offB - offA;
  }

  const topA = a.candidate.taxonomy.discovery.isTopRated ? 1 : 0;
  const topB = b.candidate.taxonomy.discovery.isTopRated ? 1 : 0;
  if (topB !== topA) return topB - topA;

  const popA = a.candidate.taxonomy.discovery.isPopular ? 1 : 0;
  const popB = b.candidate.taxonomy.discovery.isPopular ? 1 : 0;
  if (popB !== popA) return popB - popA;

  const imgA = a.candidate.hasActivePrimaryImage ? 1 : 0;
  const imgB = b.candidate.hasActivePrimaryImage ? 1 : 0;
  if (imgB !== imgA) return imgB - imgA;

  const stateCmp = String(a.candidate.stateName || '').localeCompare(String(b.candidate.stateName || ''), 'en');
  if (stateCmp !== 0) return stateCmp;

  const distCmp = String(a.candidate.districtName || '').localeCompare(String(b.candidate.districtName || ''), 'en');
  if (distCmp !== 0) return distCmp;

  const nameCmp = String(a.candidate.name || '').localeCompare(String(b.candidate.name || ''), 'en');
  if (nameCmp !== 0) return nameCmp;

  return a.candidate.id - b.candidate.id;
}

function serializeMatchResult(scored) {
  const c = scored.candidate;
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    stateId: c.stateId,
    stateName: c.stateName,
    stateSlug: c.stateSlug,
    districtId: c.districtId,
    districtName: c.districtName,
    districtSlug: c.districtSlug,
    description: c.description,
    image: c.image,
    backupImage: c.backupImage || null,
    thumbnailUrl: c.thumbnailUrl,
    canonicalUrl: c.canonicalUrl,
    matchScore: scored.matchScore,
    weightedDataCoverage: scored.weightedDataCoverage,
    confidenceLevel: scored.confidenceLevel,
    requestedCriteriaCount: scored.requestedCriteriaCount,
    evaluatedCriteriaCount: scored.evaluatedCriteriaCount,
    matchedKnownCriteriaCount: scored.matchedKnownCriteriaCount,
    scoreBasisLabel: scored.scoreBasisLabel,
    matchedReasons: scored.matchedReasons,
    missingDataNotes: scored.missingDataNotes,
    advisories: c.taxonomy.advisories.items,
    publicationStatus: c.taxonomy.advisories.publicationStatus,
    publicAccessStatus: c.taxonomy.advisories.publicAccessStatus,
    travelAdvisoryStatus: c.taxonomy.advisories.travelAdvisoryStatus,
    discoveryFlags: c.taxonomy.discovery.values
  };
}

/**
 * Evaluates the COMPLETE eligible candidate collection before paginating.
 * Never returns unrelated or zero-match destinations when no candidate matches.
 */
export function matchDestinations(normalizedCandidates = [], preferences) {
  const eligible = normalizedCandidates.filter(
    (c) =>
      c &&
      c.canonicalUrl &&
      PUBLIC_ELIGIBLE_STATUSES.includes(c.publicationStatus)
  );

  // Scope optional geographic filters strictly before scoring
  const scoped = eligible.filter((c) => {
    if (preferences.stateSlug && c.stateSlug !== preferences.stateSlug) return false;
    if (preferences.districtSlug && c.districtSlug !== preferences.districtSlug) return false;
    return true;
  });

  const onlyOffbeatRequested =
    preferences.preferOffbeat &&
    preferences.interests.length === 0 &&
    preferences.seasons.length === 0 &&
    !preferences.familyFriendly &&
    !preferences.seniorFriendly &&
    preferences.pace.length === 0 &&
    preferences.durations.length === 0 &&
    preferences.entryFee === 'no-preference';

  const matched = [];
  let excludedBySuitabilityConflict = 0;
  let insufficientDataCount = 0;
  let zeroMatchCount = 0;

  for (const candidate of scoped) {
    const scored = scoreDestination(candidate, preferences);

    if (scored.hasSuitabilityConflict) {
      excludedBySuitabilityConflict += 1;
      continue;
    }

    if (onlyOffbeatRequested) {
      if (scored.isOffbeatMatch) {
        matched.push(scored);
      } else {
        zeroMatchCount += 1;
      }
      continue;
    }

    if (scored.evaluatedCriteriaCount === 0 || scored.matchScore === null) {
      insufficientDataCount += 1;
      continue;
    }

    if (scored.weightedMatchedSum <= 0) {
      zeroMatchCount += 1;
      continue;
    }

    // When preferOffbeat is combined with other criteria, keep it as a tie-breaker preference
    matched.push(scored);
  }

  matched.sort((a, b) => compareScoredResults(a, b, preferences.preferOffbeat));

  const totalMatches = matched.length;
  const limit = preferences.limit || SELECTION_LIMITS.defaultLimit;
  const page = preferences.page || 1;
  const offset = (page - 1) * limit;
  const paged = matched.slice(offset, offset + limit).map(serializeMatchResult);
  const totalPages = totalMatches > 0 ? Math.ceil(totalMatches / limit) : 0;

  return {
    results: paged,
    pagination: {
      page,
      limit,
      count: paged.length,
      totalCount: totalMatches,
      totalPages,
      hasMore: page < totalPages
    },
    meta: {
      totalEligibleCatalog: eligible.length,
      evaluatedCandidates: scoped.length,
      excludedBySuitabilityConflict,
      insufficientDataCount,
      zeroMatchCount,
      weights: { ...MATCHING_WEIGHTS },
      wholeTripBudgetAvailability: WHOLE_TRIP_BUDGET_AVAILABILITY
    }
  };
}

/**
 * Computes live preference facets & metadata coverage strictly from the eligible catalog.
 * Excludes options with zero eligible matches from active filter arrays.
 */
export function buildRecommendationFacets(normalizedCandidates = []) {
  const eligible = normalizedCandidates.filter(
    (c) => c && PUBLIC_ELIGIBLE_STATUSES.includes(c.publicationStatus)
  );

  const interestCounts = new Map();
  const seasonCounts = new Map();
  const paceCounts = new Map();
  const durationCounts = new Map();
  const entryFeeCounts = new Map([['free', 0], ['paid', 0]]);
  const stateMap = new Map();
  const districtMap = new Map();

  let familyPositiveCount = 0;
  let seniorPositiveCount = 0;
  let offbeatCount = 0;
  let unconfirmedEntryFeeCount = 0;
  let missingEntryFeeCount = 0;
  let mappedInterestsCount = 0;
  let partialInterestsCount = 0;
  let unmappedInterestsCount = 0;
  let knownSeasonCount = 0;
  let knownPaceCount = 0;
  let knownDurationCount = 0;
  let knownSuitabilityCount = 0;
  const unmappedCategories = new Set();

  for (const c of eligible) {
    const t = c.taxonomy;

    if (c.stateSlug && c.stateName) {
      const existing = stateMap.get(c.stateSlug) || {
        slug: c.stateSlug,
        name: c.stateName,
        count: 0
      };
      existing.count += 1;
      stateMap.set(c.stateSlug, existing);
    }

    if (c.stateSlug && c.districtSlug && c.districtName) {
      const key = `${c.stateSlug}:${c.districtSlug}`;
      const existing = districtMap.get(key) || {
        slug: c.districtSlug,
        name: c.districtName,
        stateSlug: c.stateSlug,
        stateName: c.stateName,
        count: 0
      };
      existing.count += 1;
      districtMap.set(key, existing);
    }

    if (t.interests.completeness === 'complete') mappedInterestsCount += 1;
    else if (t.interests.completeness === 'partial') partialInterestsCount += 1;
    else unmappedInterestsCount += 1;
    for (const u of t.interests.unmappedValues) unmappedCategories.add(u);
    for (const slug of t.interests.values) {
      interestCounts.set(slug, (interestCounts.get(slug) || 0) + 1);
    }

    if (t.season.state !== 'unknown') {
      knownSeasonCount += 1;
      for (const slug of t.season.values) {
        seasonCounts.set(slug, (seasonCounts.get(slug) || 0) + 1);
      }
    }

    if (t.pace.value !== 'unknown') {
      knownPaceCount += 1;
      paceCounts.set(t.pace.value, (paceCounts.get(t.pace.value) || 0) + 1);
    }

    const famVal = t.suitability.family.value;
    const senVal = t.suitability.senior.value;
    if (famVal !== 'unknown' || senVal !== 'unknown') knownSuitabilityCount += 1;
    if (famVal === 'suitable' || famVal === 'suitable_with_precautions' || famVal === 'conditionally_suitable') {
      familyPositiveCount += 1;
    }
    if (senVal === 'suitable' || senVal === 'suitable_with_precautions' || senVal === 'conditionally_suitable') {
      seniorPositiveCount += 1;
    }

    if (t.duration.value !== 'unknown') {
      knownDurationCount += 1;
      durationCounts.set(t.duration.value, (durationCounts.get(t.duration.value) || 0) + 1);
    }

    if (t.entryFee.value === 'free' || t.entryFee.value === 'paid') {
      entryFeeCounts.set(t.entryFee.value, (entryFeeCounts.get(t.entryFee.value) || 0) + 1);
    } else if (t.entryFee.rawStatus === 'unconfirmed') {
      unconfirmedEntryFeeCount += 1;
    } else {
      missingEntryFeeCount += 1;
    }

    if (t.discovery.isOffbeat) offbeatCount += 1;
  }

  const availableInterests = INTEREST_OPTIONS
    .map((o) => ({ slug: o.slug, label: o.label, count: interestCounts.get(o.slug) || 0 }))
    .filter((o) => o.count > 0);

  const availableSeasons = SEASON_OPTIONS
    .map((o) => ({ slug: o.slug, label: o.label, count: seasonCounts.get(o.slug) || 0 }))
    .filter((o) => o.count > 0);

  const availablePaceOptions = PACE_OPTIONS
    .map((o) => ({ slug: o.slug, label: o.label, count: paceCounts.get(o.slug) || 0 }))
    .filter((o) => o.count > 0);

  const availableDurationOptions = DURATION_OPTIONS
    .map((o) => ({ slug: o.slug, label: o.label, count: durationCounts.get(o.slug) || 0 }))
    .filter((o) => o.count > 0);

  const availableTravelSuitability = [
    { slug: 'family', label: 'Family-Suitable Visits', count: familyPositiveCount },
    { slug: 'senior-friendly', label: 'Senior-Suitable Visits', count: seniorPositiveCount }
  ].filter((o) => o.count > 0);

  const availableEntryFeeOptions = ENTRY_FEE_OPTIONS
    .map((o) => ({ slug: o.slug, label: o.label, count: entryFeeCounts.get(o.slug) || 0 }))
    .filter((o) => o.count > 0);

  const availableStates = Array.from(stateMap.values())
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  const availableDistricts = Array.from(districtMap.values())
    .sort((a, b) => a.stateName.localeCompare(b.stateName, 'en') || a.name.localeCompare(b.name, 'en'));

  return {
    totalEligibleDestinations: eligible.length,
    availableInterests,
    availableStates,
    availableDistricts,
    availableSeasons,
    availableTravelSuitability,
    availablePaceOptions,
    availableDurationOptions,
    availableEntryFeeOptions,
    entryFeeInformationalCounts: {
      unconfirmed: unconfirmedEntryFeeCount,
      missing: missingEntryFeeCount
    },
    offbeatDestinationsCount: offbeatCount,
    metadataCoverage: {
      interestsComplete: mappedInterestsCount,
      interestsPartial: partialInterestsCount,
      interestsUnmapped: unmappedInterestsCount,
      seasonKnown: knownSeasonCount,
      paceKnown: knownPaceCount,
      suitabilityKnown: knownSuitabilityCount,
      durationKnown: knownDurationCount,
      entryFeeConfirmed: (entryFeeCounts.get('free') || 0) + (entryFeeCounts.get('paid') || 0),
      unmappedCategoryTermsCount: unmappedCategories.size
    },
    wholeTripBudgetAvailability: WHOLE_TRIP_BUDGET_AVAILABILITY,
    selectionLimits: {
      interests: SELECTION_LIMITS.interests,
      seasons: SELECTION_LIMITS.seasons,
      pace: SELECTION_LIMITS.pace,
      durations: SELECTION_LIMITS.durations,
      maxLimit: SELECTION_LIMITS.maxLimit
    }
  };
}

export default {
  PUBLIC_ELIGIBLE_STATUSES,
  MATCHING_WEIGHTS,
  SELECTION_LIMITS,
  validateMatchPreferences,
  scoreDestination,
  matchDestinations,
  buildRecommendationFacets
};
