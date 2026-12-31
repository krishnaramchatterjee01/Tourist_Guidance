import {
  resolveEntityImageContract,
  CANONICAL_FALLBACK_IMAGE
} from './imageContract.js';

const INTEGRATED_REGION_SLUGS = new Set([
  'west-bengal', 'andhra-pradesh', 'arunachal-pradesh', 'assam',
  'bihar', 'chhattisgarh', 'goa', 'gujarat',
  'haryana', 'himachal-pradesh', 'jharkhand', 'karnataka',
  'kerala', 'madhya-pradesh', 'maharashtra', 'manipur',
  'meghalaya', 'mizoram', 'nagaland', 'odisha',
  'punjab', 'rajasthan', 'sikkim', 'tamil-nadu',
  'telangana', 'tripura', 'uttar-pradesh', 'uttarakhand',
  'andaman-and-nicobar-islands', 'chandigarh', 'dadra-and-nagar-haveli-and-daman-and-diu',
  'delhi', 'jammu-and-kashmir', 'ladakh', 'lakshadweep', 'puducherry'
]);

const INTEGRATED_REGION_NAMES = new Set([
  'West Bengal', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam',
  'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'
]);

function extractCommonImageFields(imgContract, { includeImageMeta = true } = {}) {
  const fields = {
    thumbnailUrl: imgContract.thumbnailUrl,
    backupImage: imgContract.backupImage,
    backupThumbnailUrl: imgContract.backupThumbnailUrl,
    backupOnlineImageId: imgContract.backupOnlineImageId,
    backupPhotographer: imgContract.backupPhotographer,
    backupLicense: imgContract.backupLicense,
    backupLicenseUrl: imgContract.backupLicenseUrl,
    backupAttribution: imgContract.backupAttribution,
    backupSourcePageUrl: imgContract.backupSourcePageUrl,
    backupProvider: imgContract.backupProvider,
    backupImageMeta: imgContract.backupImageMeta,
    onlineImageId: imgContract.onlineImageId,
    providerImageId: imgContract.providerImageId,
    provider: imgContract.provider,
    photographer: imgContract.photographer,
    license: imgContract.license,
    licenseUrl: imgContract.licenseUrl,
    attribution: imgContract.attribution,
    sourcePageUrl: imgContract.sourcePageUrl,
    imageStatus: imgContract.imageStatus,
    isPlaceholder: imgContract.isPlaceholder
  };
  if (includeImageMeta) {
    fields.imageMeta = imgContract.imageMeta;
  }
  return fields;
}

/**
 * Serializer layer: Converts relational database snake_case fields
 * into camelCase objects with unified CIMS image metadata and safe fallbacks.
 */
export function serializeState(row, districts = null) {
  if (!row) return null;
  const isState = row.region_type === 'state';
  const slug = row.slug;
  const totalCount = row.total_districts || (districts ? districts.length : 0);
  const imgContract = resolveEntityImageContract(row);

  const data = {
    id: row.id,
    category: row.region_type,
    name: row.name,
    slug: row.slug,
    capital: row.capital,
    url: row.button_url && !String(row.button_url).includes('.html') ? row.button_url : `/state/${slug}`,
    image: imgContract.image,
    heroImage: imgContract.heroImage,
    heroOnlineImageId: imgContract.heroOnlineImageId,
    heroImageMeta: imgContract.heroImageMeta,
    ...extractCommonImageFields(imgContract),
    alt: `${row.name} scenery`,
    utBadge: isState ? null : 'Union Territory',
    title: row.name,
    desc: row.short_description || row.description,
    description: row.description,
    shortDescription: row.short_description,
    tagline: row.tagline,
    totalDistricts: totalCount,
    buttonUrl: row.button_url && !String(row.button_url).includes('.html') ? row.button_url : `/state/${slug}`,
    buttonText: row.button_text || (isState ? `Explore ${totalCount} Districts` : 'Explore Union Territory')
  };

  if (districts) {
    data.districts = districts;
  }

  return data;
}

function safeParseJson(value, fallback = null) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string' || !value.trim()) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function serializeDistrict(row, state = null, attractions = null) {
  if (!row) return null;
  const stateSlug = state?.slug || row.state_slug;
  const stateName = state?.name || row.state_name;

  const isIntegratedRegion =
    INTEGRATED_REGION_SLUGS.has(stateSlug?.toLowerCase()) ||
    INTEGRATED_REGION_NAMES.has(stateName);

  const imgContract = resolveEntityImageContract(row, {
    forcePlaceholderFallback: isIntegratedRegion
  });

  const data = {
    id: row.id,
    name: row.name,
    slug: row.slug,
    headquarters: row.headquarters || row.name,
    division: row.division || 'Official District',
    tagline: row.tagline || `Heart of ${stateName || 'India'}`,
    shortDescription: row.short_description || `${row.name} is an officially recognized administrative district.`,
    fullDescription: row.full_description || row.short_description,
    aboutDescription: row.about_description || null,
    image: imgContract.image,
    heroImage: row.hero_image_url || imgContract.image,
    ...extractCommonImageFields(imgContract),
    fallbackPlaceholder: CANONICAL_FALLBACK_IMAGE,
    stateSlug,
    stateName,
    bestTimeToVisit: row.best_time_to_visit,
    knownFor: row.known_for,
    attractionsCount: attractions ? attractions.length : 0
  };

  if (attractions) {
    data.attractions = attractions;
  }

  return data;
}

export const PLACE_DETAIL_ONLY_FIELDS = [
  'sourceId',
  'nearestTownVillage',
  'parentPlaceSlug',
  'providerImageId',
  'licenseUrl',
  'backupThumbnailUrl',
  'backupPhotographer',
  'backupLicense',
  'backupLicenseUrl',
  'backupAttribution',
  'backupSourcePageUrl',
  'backupProvider',
  'imageMeta',
  'googlePlaceId',
  'decisionReason',
  'ratingSource',
  'ratingLastChecked',
  'aboutText',
  'historyText',
  'culturalNaturalSignificance',
  'localLegends',
  'thingsToDo',
  'localFoodCulture',
  'nearbyAttractions',
  'visitorInfo',
  'transportInfo',
  'accessibilityDetails',
  'safetyNotes',
  'budgetInfo',
  'verificationMetadata'
];

export function serializePlaceGeo(row) {
  if (!row) return null;
  const id = row.id != null ? Number(row.id) : null;
  const lat = row.latitude != null ? Number(row.latitude) : null;
  const lon = row.longitude != null ? Number(row.longitude) : null;
  const validId = Number.isSafeInteger(id) && id > 0;
  const validCoords =
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    !(lat === 0 && lon === 0);

  return {
    id: validId ? id : null,
    latitude: validCoords ? lat : null,
    longitude: validCoords ? lon : null,
    publicationStatus: row.publication_status || null,
    mapVerificationStatus: row.map_verification_status || null
  };
}

export function serializePlaceSummary(row) {
  if (!row) return null;
  const imgContract = resolveEntityImageContract(row);
  const lat = row.latitude != null ? Number(row.latitude) : null;
  const lon = row.longitude != null ? Number(row.longitude) : null;
  const ratingVal = row.rating_value != null ? Number(row.rating_value) : null;
  const hasValidCoords = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const verificationStatus = row.map_verification_status || 'map_search_only';
  const rawDirectionsEnabled = row.directions_enabled === undefined ? true : Boolean(row.directions_enabled);
  const effectiveDirectionsEnabled =
    row.map_verification_status === undefined
      ? rawDirectionsEnabled
      : (rawDirectionsEnabled &&
          hasValidCoords &&
          (verificationStatus === 'verified_pin' || verificationStatus === 'verified_entrance'));

  return {
    id: row.id,
    name: row.name,
    bengaliName: row.bengali_name || null,
    alternativeNames: safeParseJson(row.alternative_names, []),
    slug: row.slug,
    administrativeBlock: row.administrative_block || null,
    category: row.category,
    secondaryCategories: safeParseJson(row.secondary_categories, []),
    location: row.location,
    description: row.description,
    image: imgContract.image,
    thumbnailUrl: imgContract.thumbnailUrl,
    backupImage: imgContract.backupImage,
    backupOnlineImageId: imgContract.backupOnlineImageId,
    backupImageMeta: imgContract.backupImageMeta,
    onlineImageId: imgContract.onlineImageId,
    provider: imgContract.provider,
    photographer: imgContract.photographer,
    license: imgContract.license,
    attribution: imgContract.attribution,
    sourcePageUrl: imgContract.sourcePageUrl,
    imageStatus: imgContract.imageStatus,
    isPlaceholder: imgContract.isPlaceholder,
    latitude: hasValidCoords ? lat : null,
    longitude: hasValidCoords ? lon : null,
    mapQuery: row.map_query,
    mapUrl: row.map_url || (row.map_query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(row.map_query)}` : null),
    mapVerificationStatus: verificationStatus,
    directionsEnabled: effectiveDirectionsEnabled,
    physicalAccessibility: row.physical_accessibility || 'unknown',
    publicAccessStatus: row.public_access_status || 'unconfirmed',
    travelAdvisoryStatus: row.travel_advisory_status || 'insufficient_info',
    publicationStatus: row.publication_status || 'publishable',
    highlights: row.highlights,
    bestTime: row.best_time_to_visit,
    badge: row.badge,
    isPopular: Boolean(row.is_popular),
    isOffbeat: Boolean(row.is_offbeat),
    isTopRated: Boolean(row.is_top_rated),
    ratingValue: Number.isFinite(ratingVal) ? ratingVal : null,
    ratingScale: row.rating_scale != null ? Number(row.rating_scale) : null,
    ratingReviewCount: row.rating_review_count != null ? Number(row.rating_review_count) : null,
    stateId: row.state_id,
    districtId: row.district_id
  };
}

export function serializePlace(row) {
  if (!row) return null;
  const imgContract = resolveEntityImageContract(row);
  return {
    ...serializePlaceSummary(row),
    sourceId: row.source_id,
    nearestTownVillage: row.nearest_town_village || null,
    parentPlaceSlug: row.parent_place_slug || null,
    ...extractCommonImageFields(imgContract, { includeImageMeta: true }),
    googlePlaceId: row.google_place_id || null,
    physicalAccessibility: row.physical_accessibility || 'unknown',
    publicAccessStatus: row.public_access_status || 'unconfirmed',
    travelAdvisoryStatus: row.travel_advisory_status || 'insufficient_info',
    publicationStatus: row.publication_status || 'publishable',
    decisionReason: row.decision_reason || null,
    ratingSource: row.rating_source || null,
    ratingLastChecked: row.rating_last_checked || null,
    stateSlug: row.state_slug || null,
    stateName: row.state_name || null,
    districtSlug: row.district_slug || null,
    districtName: row.district_name || null,
    aboutText: row.about_text || row.description || null,
    historyText: row.history_text || null,
    culturalNaturalSignificance: row.cultural_natural_significance || null,
    localLegends: row.local_legends || null,
    thingsToDo: safeParseJson(row.things_to_do, []),
    localFoodCulture: row.local_food_culture || null,
    nearbyAttractions: safeParseJson(row.nearby_attractions_json, []),
    visitorInfo: safeParseJson(row.visitor_info_json, null),
    transportInfo: safeParseJson(row.transport_info_json, null),
    accessibilityDetails: safeParseJson(row.accessibility_details_json, null),
    safetyNotes: row.safety_notes || null,
    budgetInfo: safeParseJson(row.budget_info_json, null),
    verificationMetadata: safeParseJson(row.verification_metadata_json, null)
  };
}

export function serializeExploreItem(row) {
  if (!row) return null;
  const imgContract = resolveEntityImageContract(row);
  const spotUrl = row.place_slug && row.district_slug && row.state_slug
    ? `/state/${row.state_slug}/${row.district_slug}/places/${row.place_slug}`
    : (row.place_slug ? `/places/${row.place_slug}` : null);
  return {
    id: row.id,
    placeId: row.place_id || null,
    placeSlug: row.place_slug || null,
    districtSlug: row.district_slug || null,
    stateSlug: row.state_slug || null,
    spotUrl,
    category: row.category,
    name: row.destination_name,
    state: row.state_name,
    img: imgContract.image,
    image: imgContract.image,
    ...extractCommonImageFields(imgContract),
    best: row.best_time,
    highlights: row.highlights,
    badge: row.badge,
    desc: row.description,
    mapVerificationStatus: row.map_verification_status || 'map_search_only',
    directionsEnabled: row.directions_enabled === undefined ? true : Boolean(row.directions_enabled),
    physicalAccessibility: row.physical_accessibility || 'unknown',
    publicAccessStatus: row.public_access_status || 'unconfirmed',
    travelAdvisoryStatus: row.travel_advisory_status || 'insufficient_info',
    publicationStatus: row.publication_status || 'publishable'
  };
}

export function serializeTopPlaceItem(row) {
  if (!row) return null;
  const imgContract = resolveEntityImageContract(row);
  const spotUrl = row.place_slug && row.district_slug && row.state_slug
    ? `/state/${row.state_slug}/${row.district_slug}/places/${row.place_slug}`
    : (row.place_slug ? `/places/${row.place_slug}` : null);
  return {
    id: row.id,
    placeId: row.place_id || null,
    placeSlug: row.place_slug || null,
    districtSlug: row.district_slug || null,
    stateSlug: row.state_slug || null,
    spotUrl,
    category: row.category,
    name: row.destination_name,
    location: row.location,
    img: imgContract.image,
    image: imgContract.image,
    ...extractCommonImageFields(imgContract),
    mapQuery: row.map_query,
    mapVerificationStatus: row.map_verification_status || 'map_search_only',
    directionsEnabled: row.directions_enabled === undefined ? true : Boolean(row.directions_enabled),
    physicalAccessibility: row.physical_accessibility || 'unknown',
    publicAccessStatus: row.public_access_status || 'unconfirmed',
    travelAdvisoryStatus: row.travel_advisory_status || 'insufficient_info',
    publicationStatus: row.publication_status || 'publishable',
    badge: row.badge,
    desc: row.description
  };
}

export function serializeSliderItem(row) {
  if (!row) return null;
  const imgContract = resolveEntityImageContract(row);
  return {
    id: row.id,
    placeId: row.place_id || null,
    destination: row.destination_name,
    image: imgContract.image,
    ...extractCommonImageFields(imgContract),
    alt: row.alt_text || row.destination_name,
    badge: row.badge,
    title: row.destination_name,
    location: row.location || '',
    desc: row.description,
    buttonUrl: row.button_url,
    buttonText: row.button_text
  };
}

export function serializeAccommodation(a) {
  if (!a) return null;
  return {
    id: a.id,
    sourceId: a.source_id,
    zoneName: a.zone_name,
    name: a.name,
    accommodationType: a.accommodation_type,
    operatorName: a.operator_name,
    registrationInfo: a.registration_info,
    address: a.address,
    pincode: a.pincode,
    phone: a.phone,
    email: a.email,
    officialWebsite: a.official_website,
    bookingUrl: a.booking_url,
    googleMapsUrl: a.google_maps_url,
    imageUrl: a.image_url || null,
    tariffRange: a.tariff_range,
    publishedFacilities: safeParseJson(a.published_facilities_json, []),
    safetyEvidence: safeParseJson(a.safety_evidence_json, {}),
    verificationStatus: a.verification_status,
    lastVerifiedAt: a.last_verified_at,
    distanceKm: a.distance_km != null ? Number(a.distance_km) : null,
    distanceNotes: a.distance_notes || null
  };
}

export function serializePlaceSource(s) {
  if (!s) return null;
  return {
    id: s.id,
    title: s.source_title,
    url: s.source_url,
    publisher: s.publisher,
    sourceType: s.source_type,
    publicationDate: s.publication_date,
    accessedAt: s.accessed_at,
    lastVerifiedAt: s.last_verified_at,
    supportedFields: safeParseJson(s.supported_fields_json, []),
    limitations: s.limitations
  };
}

export default {
  serializeState,
  serializeDistrict,
  serializePlaceSummary,
  serializePlace,
  serializePlaceGeo,
  serializeAccommodation,
  serializePlaceSource,
  serializeExploreItem,
  serializeTopPlaceItem,
  serializeSliderItem,
  PLACE_DETAIL_ONLY_FIELDS
};
