import PlaceModel from '../models/Place.js';
import { normalizeDestinationRecord } from '../services/destinationTaxonomy.js';
import {
  buildRecommendationFacets,
  matchDestinations,
  validateMatchPreferences
} from '../services/perfectMatchEngine.js';
import readCache, { CACHE_KEYS } from '../cache/readCache.js';
import { applyBypassCacheHeaders, sendCachedJson } from '../middleware/cacheHeaders.js';

export const RECOMMENDATION_CACHE_TAGS = Object.freeze([
  'places_list',
  'catalog',
  'recommendations'
]);

const CATALOG_TTL_MS = 30000;

/**
 * Loads and caches the normalized, publicly eligible destination catalog using
 * the existing BoundedReadCache and invalidation tags compatible with CIMS/CTDMS.
 */
export async function loadNormalizedRecommendationCatalog() {
  const { entry } = await readCache.getOrLoad(
    CACHE_KEYS.recommendationCatalog(),
    async () => {
      const rows = await PlaceModel.getRecommendationCandidates();
      return rows
        .map((row) => normalizeDestinationRecord(row))
        .filter(Boolean);
    },
    {
      ttlMs: CATALOG_TTL_MS,
      tags: [...RECOMMENDATION_CACHE_TAGS]
    }
  );
  return Array.isArray(entry?.value) ? entry.value : [];
}

/**
 * GET /api/recommendations/facets
 * Returns live preference options and metadata coverage computed strictly from
 * the currently eligible destination catalog.
 */
export async function getRecommendationFacets(req, res, next) {
  try {
    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.recommendationFacets(),
      tags: [...RECOMMENDATION_CACHE_TAGS],
      ttlMs: CATALOG_TTL_MS,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      loader: async () => {
        const catalog = await loadNormalizedRecommendationCatalog();
        return {
          success: true,
          data: buildRecommendationFacets(catalog)
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/recommendations/match
 * Validates personalized preferences, evaluates the complete eligible catalog,
 * and returns deterministic ranked recommendations. Kept uncached per request.
 */
export async function postRecommendationMatch(req, res, next) {
  try {
    applyBypassCacheHeaders(res, { includeXCache: true, req });

    const validation = validateMatchPreferences(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        message: validation.errors[0] || 'Invalid recommendation preferences.',
        errors: validation.errors
      });
    }

    const catalog = await loadNormalizedRecommendationCatalog();
    const outcome = matchDestinations(catalog, validation.preferences);

    return res.json({
      success: true,
      data: {
        ...outcome,
        appliedPreferences: validation.preferences
      }
    });
  } catch (error) {
    next(error);
  }
}

export default {
  RECOMMENDATION_CACHE_TAGS,
  loadNormalizedRecommendationCatalog,
  getRecommendationFacets,
  postRecommendationMatch
};
