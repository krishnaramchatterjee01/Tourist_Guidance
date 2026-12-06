import DistrictModel from '../models/District.js';
import StateModel from '../models/State.js';
import { serializeDistrict, serializePlace } from '../utils/serializer.js';

export async function getDistrictsByState(req, res, next) {
  try {
    const { stateSlug } = req.params;
    const state = await StateModel.getBySlug(stateSlug);

    if (!state) {
      return res.status(404).json({
        success: false,
        message: `State '${stateSlug}' not found`
      });
    }

    const districts = await DistrictModel.getByStateSlug(stateSlug);
    const serialized = districts.map(d => serializeDistrict(d, state));

    res.json({
      success: true,
      state: {
        name: state.name,
        slug: state.slug,
        capital: state.capital,
        totalDistricts: districts.length
      },
      data: serialized
    });
  } catch (error) {
    next(error);
  }
}

export async function getDistrictDetails(req, res, next) {
  try {
    const { stateSlug, districtSlug } = req.params;
    const state = await StateModel.getBySlug(stateSlug);

    if (!state) {
      return res.status(404).json({
        success: false,
        message: `State '${stateSlug}' not found`
      });
    }

    const district = await DistrictModel.getBySlug(stateSlug, districtSlug);

    if (!district) {
      return res.status(404).json({
        success: false,
        message: `District '${districtSlug}' not found in state '${stateSlug}'`
      });
    }

    const attractions = await DistrictModel.getAttractions(district.id);
    const serializedAttractions = attractions.map(a => serializePlace(a));
    const serialized = serializeDistrict(district, state, serializedAttractions);

    res.json({
      success: true,
      data: serialized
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
    const rated = rows.filter(
      (r) => typeof r.rating === 'number' && Number.isFinite(r.rating) && (r.is_top_rated === true || r.is_top_rated === 1 || r.rating >= 4.0)
    );
    const hasRatingMetadata = rows.some((r) => typeof r.rating === 'number' && Number.isFinite(r.rating));
    return {
      places: hasRatingMetadata ? rated : [],
      classificationAvailable: hasRatingMetadata,
      unavailableReason: hasRatingMetadata
        ? null
        : 'Verified rating and review classification fields are not yet available in the database for Top Rated filtering.'
    };
  }

  if (category === 'offbeat') {
    const hasOffbeatMetadata = rows.some(
      (r) =>
        r.is_offbeat === true ||
        r.is_offbeat === 1 ||
        String(r.tourism_tier || '').toLowerCase() === 'offbeat' ||
        String(r.category || '').toLowerCase().includes('offbeat') ||
        String(r.badge || '').toLowerCase().includes('offbeat')
    );
    const offbeat = rows.filter(
      (r) =>
        r.is_offbeat === true ||
        r.is_offbeat === 1 ||
        String(r.tourism_tier || '').toLowerCase() === 'offbeat' ||
        String(r.category || '').toLowerCase().includes('offbeat') ||
        String(r.badge || '').toLowerCase().includes('offbeat')
    );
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

    const state = await StateModel.getBySlug(stateSlug);
    if (!state) {
      return res.status(404).json({
        success: false,
        message: `State '${stateSlug}' not found`
      });
    }

    const district = await DistrictModel.getBySlug(stateSlug, districtSlug);
    if (!district) {
      return res.status(404).json({
        success: false,
        message: `District '${districtSlug}' not found in state '${stateSlug}'`
      });
    }

    const serializedDistrict = serializeDistrict(district, state);
    const normalizedCategory = rawCategory || (rawSearch ? '' : 'all');

    if (normalizedCategory && !ALLOWED_DISTRICT_PLACE_CATEGORIES.has(normalizedCategory)) {
      return res.status(400).json({
        success: false,
        invalidCategory: true,
        requestedCategory: rawCategory,
        district: serializedDistrict,
        message: `Unsupported category '${rawCategory}'. Valid categories are: all, top-rated, offbeat.`
      });
    }

    const filteredRows = await DistrictModel.getAttractionsFiltered(district.id, { search: rawSearch });
    const totalRows = rawSearch ? await DistrictModel.getAttractionsFiltered(district.id, {}) : filteredRows;

    const classification = classifyDistrictPlaces(filteredRows, normalizedCategory);
    const serializedPlaces = classification.places.map((p) => serializePlace(p));

    return res.json({
      success: true,
      data: {
        district: serializedDistrict,
        category: normalizedCategory || null,
        search: rawSearch,
        classificationAvailable: classification.classificationAvailable,
        unavailableReason: classification.unavailableReason,
        totalInDistrict: totalRows.length,
        count: serializedPlaces.length,
        places: serializedPlaces
      }
    });
  } catch (error) {
    return next(error);
  }
}

export default {
  getDistrictsByState,
  getDistrictDetails,
  getDistrictPlaces
};
