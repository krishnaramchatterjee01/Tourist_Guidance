import PlaceModel from '../models/Place.js';
import StateModel from '../models/State.js';
import DistrictModel from '../models/District.js';
import readCache, { CACHE_KEYS } from '../cache/readCache.js';
import { applyBypassCacheHeaders, sendCachedJson } from '../middleware/cacheHeaders.js';
import {
  buildHiddenGemsCatalog,
  parseHiddenGemsQuery,
  filterHiddenGems,
  paginateHiddenGems,
  buildHiddenGemsFacets
} from '../services/hiddenGemsService.js';

export const HIDDEN_GEMS_CACHE_TAGS = Object.freeze([
  'places_list',
  'catalog',
  'hidden_gems'
]);

const CATALOG_TTL_MS = 30000;

/**
 * Loads and caches the isolated, normalized, publicly eligible Hidden Gems catalog
 * using BoundedReadCache and tags compatible with existing catalog invalidation.
 */
export async function loadHiddenGemsCatalog() {
  const { entry } = await readCache.getOrLoad(
    CACHE_KEYS.hiddenGemsCatalog(),
    async () => {
      const rawRows = await PlaceModel.getHiddenGemsCandidates();
      const placeIds = rawRows.map((r) => Number(r.id)).filter((n) => Number.isSafeInteger(n) && n > 0);
      const rawSources = await PlaceModel.getSourcesByPlaceIds(placeIds);
      return buildHiddenGemsCatalog(rawRows, rawSources);
    },
    {
      ttlMs: CATALOG_TTL_MS,
      tags: [...HIDDEN_GEMS_CACHE_TAGS]
    }
  );
  return Array.isArray(entry?.value) ? entry.value : [];
}

/**
 * Resolves whether a requested state / district outside the current Hidden Gems catalog
 * exists legitimately in the authoritative states/districts tables so genuine empty
 * geography returns 200 with zero matches while bogus/mismatched slugs return 400.
 */
async function resolveGeographyValidationCallbacks(query, catalog) {
  const catalogStates = new Set(catalog.map((c) => c.stateSlug).filter(Boolean));
  const cleanState = typeof query?.state === 'string' ? query.state.trim().toLowerCase() : '';
  const cleanDistrict = typeof query?.district === 'string' ? query.district.trim().toLowerCase() : '';
  const slugRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  let externalStateExists = false;
  let externalDistrictBelongs = false;

  if (cleanState && slugRe.test(cleanState) && !catalogStates.has(cleanState)) {
    const stateRow = await StateModel.getIdentityBySlug(cleanState);
    externalStateExists = Boolean(stateRow);
    if (externalStateExists && cleanDistrict && slugRe.test(cleanDistrict)) {
      const distRow = await DistrictModel.getBySlug(cleanState, cleanDistrict);
      externalDistrictBelongs = Boolean(distRow);
    }
  } else if (cleanState && slugRe.test(cleanState) && cleanDistrict && slugRe.test(cleanDistrict)) {
    const inCatalogDist = catalog.some(
      (c) => c.stateSlug === cleanState && c.districtSlug === cleanDistrict
    );
    if (!inCatalogDist) {
      const distRow = await DistrictModel.getBySlug(cleanState, cleanDistrict);
      externalDistrictBelongs = Boolean(distRow);
    }
  }

  return {
    knownStateExists: () => externalStateExists,
    knownDistrictBelongsToState: () => externalDistrictBelongs
  };
}

/**
 * GET /api/hidden-gems
 * Returns paginated, publicly eligible offbeat destinations matching the requested context.
 */
export async function getHiddenGems(req, res, next) {
  try {
    const catalog = await loadHiddenGemsCatalog();
    const geoCallbacks = await resolveGeographyValidationCallbacks(req.query, catalog);
    const parsed = parseHiddenGemsQuery(req.query, {
      includePagination: true,
      catalog,
      ...geoCallbacks
    });

    if (!parsed.valid) {
      applyBypassCacheHeaders(res, { includeXCache: true, req });
      return res.status(400).json({
        success: false,
        message: parsed.errors[0] || 'Invalid Hidden Gems query parameters.',
        errors: parsed.errors
      });
    }

    const cacheKey = CACHE_KEYS.hiddenGemsList({
      interests: parsed.filters.interests,
      state: parsed.filters.state || '',
      district: parsed.filters.district || '',
      season: parsed.filters.season || '',
      page: parsed.pagination.page,
      limit: parsed.pagination.limit
    });

    await sendCachedJson(req, res, {
      cacheKey,
      tags: [...HIDDEN_GEMS_CACHE_TAGS],
      ttlMs: CATALOG_TTL_MS,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      loader: async () => {
        const filtered = filterHiddenGems(catalog, parsed.filters);
        const paged = paginateHiddenGems(filtered, parsed.pagination);
        return {
          success: true,
          data: {
            items: paged.items,
            pagination: paged.pagination,
            appliedFilters: parsed.filters,
            totalEligible: catalog.length
          }
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/hidden-gems/facets
 * Returns live normalized filter options and context-aware eligible counts.
 */
export async function getHiddenGemsFacets(req, res, next) {
  try {
    const catalog = await loadHiddenGemsCatalog();
    const geoCallbacks = await resolveGeographyValidationCallbacks(req.query, catalog);
    const parsed = parseHiddenGemsQuery(req.query, {
      includePagination: false,
      catalog,
      ...geoCallbacks
    });

    if (!parsed.valid) {
      applyBypassCacheHeaders(res, { includeXCache: true, req });
      return res.status(400).json({
        success: false,
        message: parsed.errors[0] || 'Invalid Hidden Gems facet query parameters.',
        errors: parsed.errors
      });
    }

    const cacheKey = CACHE_KEYS.hiddenGemsFacets({
      interests: parsed.filters.interests,
      state: parsed.filters.state || '',
      district: parsed.filters.district || '',
      season: parsed.filters.season || ''
    });

    await sendCachedJson(req, res, {
      cacheKey,
      tags: [...HIDDEN_GEMS_CACHE_TAGS],
      ttlMs: CATALOG_TTL_MS,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      loader: async () => ({
        success: true,
        data: buildHiddenGemsFacets(catalog, parsed.filters)
      })
    });
  } catch (error) {
    next(error);
  }
}

export default {
  HIDDEN_GEMS_CACHE_TAGS,
  loadHiddenGemsCatalog,
  getHiddenGems,
  getHiddenGemsFacets
};
