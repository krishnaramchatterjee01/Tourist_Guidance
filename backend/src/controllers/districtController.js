import DistrictModel from '../models/District.js';
import StateModel from '../models/State.js';
import PlaceModel from '../models/Place.js';
import {
  serializeDistrict,
  serializePlaceSummary,
  serializePlace,
  serializeAccommodation,
  serializePlaceSource
} from '../utils/serializer.js';
import {
  parseFieldsMode,
  parsePaginationParams,
  applyPagination
} from '../utils/pagination.js';
import { CACHE_KEYS } from '../cache/readCache.js';
import { sendCachedJson } from '../middleware/cacheHeaders.js';

export async function getDistrictsByState(req, res, next) {
  try {
    const { stateSlug } = req.params;
    const cleanState = String(stateSlug || '').toLowerCase().trim();
    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.stateDistricts(cleanState),
      tags: [`state:${cleanState}`, `state_districts:${cleanState}`, 'catalog'],
      ttlMs: 60000,
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      loader: async () => {
        const state = await StateModel.getIdentityBySlug(cleanState);
        if (!state) {
          return {
            __notFound: true,
            body: {
              success: false,
              message: `State '${stateSlug}' not found`
            }
          };
        }

        const districts = await DistrictModel.getByStateSlug(cleanState);
        const serialized = districts.map((d) => serializeDistrict(d, state));

        return {
          success: true,
          state: {
            name: state.name,
            slug: state.slug,
            capital: state.capital,
            totalDistricts: districts.length
          },
          data: serialized
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function getDistrictDetails(req, res, next) {
  try {
    const { stateSlug, districtSlug } = req.params;
    const fieldsParsed = parseFieldsMode(req.query);
    if (!fieldsParsed.valid) {
      return res.status(400).json({ success: false, message: fieldsParsed.message });
    }

    const cleanState = String(stateSlug || '').toLowerCase().trim();
    const cleanDistrict = String(districtSlug || '').toLowerCase().trim();

    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.districtDetail(cleanState, cleanDistrict, fieldsParsed.fields),
      tags: [
        `state:${cleanState}`,
        `district:${cleanState}:${cleanDistrict}`,
        `district_detail:${cleanState}:${cleanDistrict}`
      ],
      ttlMs: 30000,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      loader: async () => {
        const state = await StateModel.getIdentityBySlug(cleanState);
        if (!state) {
          return {
            __notFound: true,
            body: {
              success: false,
              message: `State '${stateSlug}' not found`
            }
          };
        }

        const district = await DistrictModel.getBySlug(cleanState, cleanDistrict);
        if (!district) {
          return {
            __notFound: true,
            body: {
              success: false,
              message: `District '${districtSlug}' not found in state '${stateSlug}'`
            }
          };
        }

        const attractions = await DistrictModel.getAttractionsFiltered(district.id, { fields: fieldsParsed.fields });
        const placeSerializer = fieldsParsed.fields === 'full' ? serializePlace : serializePlaceSummary;
        const serializedAttractions = attractions.map((a) => placeSerializer(a));
        return {
          success: true,
          data: serializeDistrict(district, state, serializedAttractions)
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

const ALLOWED_DISTRICT_PLACE_CATEGORIES = new Set(['all', 'top-rated', 'offbeat']);

function classifyDistrictPlaces(rows, category) {
  if (category === 'all' || !category) {
    return {
      places: rows,
      classificationAvailable: true,
      unavailableReason: null
    };
  }

  if (category === 'top-rated') {
    const parseNum = (val) => (val == null || val === '' ? NaN : Number(val));
    const rated = rows.filter(
      (r) => r.is_top_rated === true || r.is_top_rated === 1
    );
    const hasClassification =
      rated.length > 0 || rows.some((r) => Number.isFinite(parseNum(r.rating_value ?? r.rating)));
    return {
      places: hasClassification && rated.length > 0 ? rated : [],
      classificationAvailable: hasClassification && rated.length > 0,
      unavailableReason: hasClassification && rated.length > 0
        ? null
        : 'Editorial Top Rated curations and verified rating classifications are not yet available in the database for Top Rated filtering.'
    };
  }

  if (category === 'offbeat') {
    const offbeat = rows.filter((r) => {
      if (r.is_offbeat !== undefined && r.is_offbeat !== null) {
        return r.is_offbeat === true || r.is_offbeat === 1;
      }
      return (
        String(r.tourism_tier || '').toLowerCase() === 'offbeat' ||
        String(r.category || '').toLowerCase().includes('offbeat') ||
        String(r.badge || '').toLowerCase().includes('offbeat')
      );
    });
    const hasOffbeatMetadata = offbeat.length > 0 || rows.some((r) => r.is_offbeat !== undefined);
    return {
      places: hasOffbeatMetadata ? offbeat : [],
      classificationAvailable: hasOffbeatMetadata,
      unavailableReason: hasOffbeatMetadata
        ? null
        : 'Explicit offbeat destination classifications have not yet been populated in the database schema.'
    };
  }

  return { places: [], classificationAvailable: false, unavailableReason: null };
}

export async function getDistrictPlaces(req, res, next) {
  try {
    const { stateSlug, districtSlug } = req.params;
    const rawCategory = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
    const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const fieldsParsed = parseFieldsMode(req.query);
    if (!fieldsParsed.valid) {
      return res.status(400).json({ success: false, message: fieldsParsed.message });
    }

    const paginationParsed = parsePaginationParams(req.query, { defaultLimit: 50, maxLimit: 200 });
    if (!paginationParsed.valid) {
      return res.status(400).json({ success: false, message: paginationParsed.message });
    }

    const cleanState = String(stateSlug || '').toLowerCase().trim();
    const cleanDistrict = String(districtSlug || '').toLowerCase().trim();
    const normalizedCategory = rawCategory || (rawSearch ? '' : 'all');
    const includeInformational =
      String(req.query.includeInformational || '').trim().toLowerCase() === 'true' &&
      (!normalizedCategory || normalizedCategory === 'all');

    if (normalizedCategory && !ALLOWED_DISTRICT_PLACE_CATEGORIES.has(normalizedCategory)) {
      const state = await StateModel.getIdentityBySlug(cleanState);
      if (!state) {
        return res.status(404).json({ success: false, message: `State '${stateSlug}' not found` });
      }
      const district = await DistrictModel.getBySlug(cleanState, cleanDistrict);
      if (!district) {
        return res.status(404).json({ success: false, message: `District '${districtSlug}' not found in state '${stateSlug}'` });
      }
      return res.status(400).json({
        success: false,
        invalidCategory: true,
        requestedCategory: rawCategory,
        district: serializeDistrict(district, state),
        message: `Unsupported category '${rawCategory}'. Valid categories are: all, top-rated, offbeat.`
      });
    }

    const cacheKey = CACHE_KEYS.districtPlaces(cleanState, cleanDistrict, {
      category: normalizedCategory,
      search: rawSearch,
      page: paginationParsed.enabled ? paginationParsed.page : 'none',
      limit: paginationParsed.limitAll ? 'all' : paginationParsed.limit,
      fields: fieldsParsed.fields,
      includeInformational
    });

    await sendCachedJson(req, res, {
      cacheKey,
      tags: [
        `state:${cleanState}`,
        `district:${cleanState}:${cleanDistrict}`,
        `district_places:${cleanState}:${cleanDistrict}`
      ],
      ttlMs: 30000,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      loader: async () => {
        const state = await StateModel.getIdentityBySlug(cleanState);
        if (!state) {
          return {
            __notFound: true,
            body: {
              success: false,
              message: `State '${stateSlug}' not found`
            }
          };
        }

        const district = await DistrictModel.getBySlug(cleanState, cleanDistrict);
        if (!district) {
          return {
            __notFound: true,
            body: {
              success: false,
              message: `District '${districtSlug}' not found in state '${stateSlug}'`
            }
          };
        }

        const serializedDistrict = serializeDistrict(district, state);
        const [filteredRows, totalInDistrict, informationalRows] = await Promise.all([
          DistrictModel.getAttractionsFiltered(district.id, { search: rawSearch, fields: fieldsParsed.fields }),
          rawSearch ? DistrictModel.countPublishedAttractions(district.id) : Promise.resolve(null),
          includeInformational
            ? DistrictModel.getAttractionsFiltered(district.id, {
                search: rawSearch,
                fields: fieldsParsed.fields,
                publicationStatuses: ['informational_only']
              })
            : Promise.resolve([])
        ]);

        const resolvedTotalInDistrict = totalInDistrict !== null ? totalInDistrict : filteredRows.length;
        const classification = classifyDistrictPlaces(filteredRows, normalizedCategory);
        const placeSerializer = fieldsParsed.fields === 'full' ? serializePlace : serializePlaceSummary;
        const allSerializedPlaces = classification.places.map((p) => placeSerializer(p));
        const { items: paginatedPlaces, pagination } = applyPagination(allSerializedPlaces, paginationParsed);
        const serializedInformationalPlaces = includeInformational
          ? informationalRows.map((p) => serializePlaceSummary(p))
          : [];

        const dataPayload = {
          district: serializedDistrict,
          category: normalizedCategory || null,
          search: rawSearch,
          fields: fieldsParsed.fields,
          classificationAvailable: classification.classificationAvailable,
          unavailableReason: classification.unavailableReason,
          totalInDistrict: resolvedTotalInDistrict,
          count: paginatedPlaces.length,
          pagination,
          places: paginatedPlaces
        };
        if (includeInformational) {
          dataPayload.informationalPlaces = serializedInformationalPlaces;
        }

        return {
          success: true,
          data: dataPayload
        };
      }
    });
  } catch (error) {
    return next(error);
  }
}

export async function getDistrictPlaceDetail(req, res, next) {
  try {
    const { stateSlug, districtSlug, spotSlug } = req.params;
    const cleanState = String(stateSlug || '').toLowerCase().trim();
    const cleanDistrict = String(districtSlug || '').toLowerCase().trim();
    const cleanSpot = String(spotSlug || '').toLowerCase().trim();

    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.placeDetail(cleanState, cleanDistrict, cleanSpot),
      tags: [
        `state:${cleanState}`,
        `district:${cleanState}:${cleanDistrict}`,
        `place_detail:${cleanState}:${cleanDistrict}:${cleanSpot}`,
        `place_slug:${cleanSpot}`
      ],
      ttlMs: 30000,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      getDynamicTags: (payload) => {
        const placeId = payload?.data?.place?.id;
        return placeId ? [`place_id:${placeId}`] : [];
      },
      loader: async () => {
        const state = await StateModel.getIdentityBySlug(cleanState);
        if (!state) {
          return {
            __notFound: true,
            body: { success: false, message: `State '${stateSlug}' not found` }
          };
        }

        const district = await DistrictModel.getBySlug(cleanState, cleanDistrict);
        if (!district) {
          return {
            __notFound: true,
            body: { success: false, message: `District '${districtSlug}' not found in state '${stateSlug}'` }
          };
        }

        const row = await PlaceModel.getByDistrictAndSlug(district.id, cleanSpot);
        if (!row) {
          return {
            __notFound: true,
            body: { success: false, message: `Tourist place '${spotSlug}' not found in '${districtSlug}'` }
          };
        }

        const serializedPlace = serializePlace(row);
        const [accommodations, sources, nearbyRows] = await Promise.all([
          PlaceModel.getAccommodations(row.id),
          PlaceModel.getSources(row.id),
          PlaceModel.getNearbyInDistrict(district.id, row.id, serializedPlace.nearbyAttractions, 6)
        ]);

        return {
          success: true,
          data: {
            district: serializeDistrict(district, state),
            place: serializedPlace,
            accommodations: accommodations.map(serializeAccommodation),
            sources: sources.map(serializePlaceSource),
            nearbyAttractions: nearbyRows.map((nr) => serializePlaceSummary(nr))
          }
        };
      }
    });
  } catch (error) {
    return next(error);
  }
}

export default {
  getDistrictsByState,
  getDistrictDetails,
  getDistrictPlaces,
  getDistrictPlaceDetail
};
