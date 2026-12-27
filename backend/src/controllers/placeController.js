import PlaceModel from '../models/Place.js';
import {
  serializePlaceSummary,
  serializePlace,
  serializePlaceGeo,
  serializeAccommodation,
  serializePlaceSource
} from '../utils/serializer.js';
import {
  parseFieldsMode,
  parsePaginationParams
} from '../utils/pagination.js';
import { CACHE_KEYS } from '../cache/readCache.js';
import { applyBypassCacheHeaders, sendCachedJson } from '../middleware/cacheHeaders.js';

export async function getPlaces(req, res, next) {
  try {
    const { category } = req.query;
    const fieldsParsed = parseFieldsMode(req.query, { allowedModes: ['summary', 'full', 'geo'] });
    if (!fieldsParsed.valid) {
      return res.status(400).json({ success: false, message: fieldsParsed.message });
    }

    const paginationParsed = parsePaginationParams(req.query, { defaultLimit: 100, maxLimit: 200 });
    if (!paginationParsed.valid) {
      return res.status(400).json({ success: false, message: paginationParsed.message });
    }

    const safeLimit = paginationParsed.limitAll ? null : (paginationParsed.limit || 100);
    const safePage = paginationParsed.page || 1;
    const offset = safeLimit ? (safePage - 1) * safeLimit : 0;
    const cleanCat = typeof category === 'string' && category.trim() ? category.trim() : null;
    const isGeoMode = fieldsParsed.fields === 'geo';

    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.placesList({
        category: cleanCat || 'all',
        page: safePage,
        limit: safeLimit || 'all',
        fields: fieldsParsed.fields
      }),
      tags: ['places_list', 'catalog'],
      ttlMs: 30000,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      loader: async () => {
        const skipCountQuery = isGeoMode && !safeLimit && safePage === 1;
        const [rows, queriedCount] = await Promise.all([
          PlaceModel.getAll({
            category: cleanCat,
            limit: safeLimit,
            offset,
            fields: fieldsParsed.fields
          }),
          skipCountQuery
            ? Promise.resolve(null)
            : PlaceModel.countAll({ category: cleanCat, fields: fieldsParsed.fields })
        ]);

        const serializer = isGeoMode
          ? serializePlaceGeo
          : (fieldsParsed.fields === 'full' ? serializePlace : serializePlaceSummary);
        const serialized = isGeoMode
          ? rows
              .map((r) => serializer(r))
              .filter(
                (item) =>
                  item &&
                  Number.isSafeInteger(item.id) &&
                  item.id > 0 &&
                  item.latitude !== null &&
                  item.longitude !== null
              )
          : rows.map((r) => serializer(r));
        const totalCount = skipCountQuery ? serialized.length : queriedCount;
        const totalPages = safeLimit ? Math.ceil(totalCount / safeLimit) : (totalCount > 0 ? 1 : 0);

        return {
          success: true,
          data: serialized,
          pagination: {
            page: safePage,
            limit: safeLimit,
            count: serialized.length,
            totalCount,
            totalPages,
            hasMore: safeLimit ? safePage < totalPages : false
          }
        };
      }
    });
  } catch (error) {
    if (error?.code === 'GEO_DATA_UNAVAILABLE') {
      applyBypassCacheHeaders(res, { req });
      return res.status(503).json({
        success: false,
        code: 'GEO_DATA_UNAVAILABLE',
        message: error.message
      });
    }
    next(error);
  }
}

export async function getPlaceById(req, res, next) {
  try {
    const { id } = req.params;
    const cleanId = String(id || '').trim().toLowerCase();

    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.placeById(cleanId),
      tags: [`place_id:${cleanId}`, `place_slug:${cleanId}`],
      ttlMs: 30000,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      getDynamicTags: (payload) => {
        const d = payload?.data;
        if (!d) return [];
        const extra = [];
        if (d.id) extra.push(`place_id:${d.id}`);
        if (d.slug) extra.push(`place_slug:${d.slug}`);
        if (d.stateSlug) extra.push(`state:${d.stateSlug}`);
        if (d.stateSlug && d.districtSlug) {
          extra.push(`district:${d.stateSlug}:${d.districtSlug}`);
          extra.push(`place_detail:${d.stateSlug}:${d.districtSlug}:${d.slug}`);
        }
        return extra;
      },
      loader: async () => {
        const place = await PlaceModel.getById(id);

        if (!place) {
          return {
            __notFound: true,
            body: {
              success: false,
              message: `Tourist place '${id}' not found`
            }
          };
        }

        const serializedPlace = serializePlace(place);
        const [accommodations, sources, nearbyRows] = await Promise.all([
          PlaceModel.getAccommodations(place.id),
          PlaceModel.getSources(place.id),
          place.district_id
            ? PlaceModel.getNearbyInDistrict(place.district_id, place.id, serializedPlace.nearbyAttractions, 6)
            : Promise.resolve([])
        ]);

        return {
          success: true,
          data: {
            ...serializedPlace,
            accommodations: accommodations.map(serializeAccommodation),
            sources: sources.map(serializePlaceSource),
            nearbyAttractions: nearbyRows.map((nr) => serializePlaceSummary(nr))
          }
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

export default {
  getPlaces,
  getPlaceById
};
