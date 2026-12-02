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

function extractCommonImageFields(imgContract) {
  return {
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
    isPlaceholder: imgContract.isPlaceholder,
    imageMeta: imgContract.imageMeta
  };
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
    url: row.button_url || `west-bengal.html?state=${slug}`,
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
    buttonUrl: row.button_url || `west-bengal.html?state=${slug}`,
    buttonText: row.button_text || (isState ? `Explore ${totalCount} Districts` : 'Explore Union Territory')
  };

  if (districts) {
    data.districts = districts;
  }

  return data;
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

export function serializePlace(row) {
  if (!row) return null;
  const imgContract = resolveEntityImageContract(row);
  return {
    id: row.id,
    sourceId: row.source_id,
    name: row.name,
    slug: row.slug,
    category: row.category,
    location: row.location,
    description: row.description,
    image: imgContract.image,
    ...extractCommonImageFields(imgContract),
    mapQuery: row.map_query,
    mapUrl: row.map_url || (row.map_query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(row.map_query)}` : null),
    highlights: row.highlights,
    bestTime: row.best_time_to_visit,
    badge: row.badge,
    stateId: row.state_id,
    districtId: row.district_id
  };
}

export function serializeExploreItem(row) {
  if (!row) return null;
  const imgContract = resolveEntityImageContract(row);
  return {
    id: row.id,
    placeId: row.place_id || null,
    category: row.category,
    name: row.destination_name,
    state: row.state_name,
    img: imgContract.image,
    image: imgContract.image,
    ...extractCommonImageFields(imgContract),
    best: row.best_time,
    highlights: row.highlights,
    badge: row.badge,
    desc: row.description
  };
}

export function serializeTopPlaceItem(row) {
  if (!row) return null;
  const imgContract = resolveEntityImageContract(row);
  return {
    id: row.id,
    placeId: row.place_id || null,
    category: row.category,
    name: row.destination_name,
    location: row.location,
    img: imgContract.image,
    image: imgContract.image,
    ...extractCommonImageFields(imgContract),
    mapQuery: row.map_query,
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

export default {
  serializeState,
  serializeDistrict,
  serializePlace,
  serializeExploreItem,
  serializeTopPlaceItem,
  serializeSliderItem
};
