import DistrictModel from '../models/District.js';
import StateModel from '../models/State.js';
import PlaceModel from '../models/Place.js';
import {
  serializeDistrict,
  serializePlace,
  serializeAccommodation,
  serializePlaceSource
} from '../utils/serializer.js';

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

export async function getDistrictPlaceDetail(req, res, next) {
  try {
    const { stateSlug, districtSlug, spotSlug } = req.params;
    const state = await StateModel.getBySlug(stateSlug);
    if (!state) {
      return res.status(404).json({ success: false, message: `State '${stateSlug}' not found` });
    }

    const district = await DistrictModel.getBySlug(stateSlug, districtSlug);
    if (!district) {
      return res.status(404).json({ success: false, message: `District '${districtSlug}' not found in state '${stateSlug}'` });
    }

    const row = await PlaceModel.getByDistrictAndSlug(district.id, spotSlug);
    if (!row) {
      return res.status(404).json({ success: false, message: `Tourist place '${spotSlug}' not found in '${districtSlug}'` });
    }

    const serializedPlace = serializePlace(row);
    const [accommodations, sources, nearbyRows] = await Promise.all([
      PlaceModel.getAccommodations(row.id),
      PlaceModel.getSources(row.id),
      PlaceModel.getNearbyInDistrict(district.id, row.id, serializedPlace.nearbyAttractions, 6)
    ]);

    return res.json({
      success: true,
      data: {
        district: serializeDistrict(district, state),
        place: serializedPlace,
        accommodations: accommodations.map(serializeAccommodation),
        sources: sources.map(serializePlaceSource),
        nearbyAttractions: nearbyRows.map((nr) => serializePlace(nr))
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
