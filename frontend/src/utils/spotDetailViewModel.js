const UNVERIFIED_PATTERNS = [
  /^not\s+confirmed/i,
  /^opening\s+hours\s+not\s+confirmed/i,
  /^entry\s+fee\s+not\s+confirmed/i,
  /^not\s+verified/i,
  /^unverified/i,
  /^unknown/i,
  /^unavailable/i,
  /^verification\s+pending/i,
  /^information\s+unavailable/i,
  /^contact\s+authorities/i,
  /^visitor\s+accessibility\s+not\s+confirmed/i,
  /^not\s+specified/i,
  /^verify\s+locally/i,
  /^none\s*\/\s*not\s+verified/i,
  /^safety\s+information\s+not\s+independently\s+confirmed/i
];

export function isVerifiedDisplayText(value) {
  if (value === null || value === undefined) return false;
  const trimmed = String(value).trim();
  if (!trimmed) return false;
  return !UNVERIFIED_PATTERNS.some((re) => re.test(trimmed));
}

export function cleanTextOrNull(value) {
  return isVerifiedDisplayText(value) ? String(value).trim() : null;
}

/**
 * Extracts strictly verified visitor information tiles for the Visitor Information grid.
 * Unverified or absent fields are omitted; if none exist, returns an empty array so
 * the entire Visitor Information section can be hidden.
 */
export function extractVisitorInfoItems(spot) {
  if (!spot) return [];
  const visitorInfo = spot.visitorInfo || {};
  const items = [];

  if (
    visitorInfo.openingHoursConfirmed !== false &&
    visitorInfo.openingHoursStatus !== 'unconfirmed' &&
    isVerifiedDisplayText(visitorInfo.openingHours)
  ) {
    items.push({
      key: 'openingHours',
      label: 'Opening Hours',
      value: String(visitorInfo.openingHours).trim(),
      icon: 'clock'
    });
  }

  const feeDisplayText = cleanTextOrNull(visitorInfo.entryFeeText) ?? cleanTextOrNull(visitorInfo.entryFeeNote);
  if (visitorInfo.entryFeeStatus === 'confirmed_free') {
    items.push({
      key: 'entryFee',
      label: 'Entry Fee',
      value: feeDisplayText || 'Free Entry',
      icon: 'ticket'
    });
  } else if (visitorInfo.entryFeeStatus === 'confirmed_paid' && feeDisplayText) {
    items.push({
      key: 'entryFee',
      label: 'Entry Fee',
      value: feeDisplayText,
      icon: 'ticket'
    });
  }

  const bestTime = cleanTextOrNull(spot.bestTime || spot.bestTimeToVisit);
  if (bestTime) {
    items.push({
      key: 'bestTime',
      label: 'Best Time to Visit',
      value: bestTime,
      icon: 'calendar'
    });
  }

  if (visitorInfo.parkingConfirmed === true && isVerifiedDisplayText(visitorInfo.parkingFeeText)) {
    items.push({
      key: 'parking',
      label: 'Parking',
      value: String(visitorInfo.parkingFeeText).trim(),
      icon: 'parking'
    });
  }

  const duration = cleanTextOrNull(visitorInfo.recommendedDuration);
  if (duration) {
    items.push({
      key: 'recommendedDuration',
      label: 'Recommended Duration',
      value: duration,
      icon: 'compass'
    });
  }

  const permissions = cleanTextOrNull(visitorInfo.requiredPermissions);
  if (permissions) {
    items.push({
      key: 'requiredPermissions',
      label: 'Permits & Permissions',
      value: permissions,
      icon: 'permit'
    });
  }

  return items;
}

/**
 * Builds a validated Google Maps destination link.
 * Prefers verified geographic coordinates when available; otherwise builds a
 * specific search query targeting the attraction name, district, and state.
 */
export function buildGoogleMapsDestinationUrl(spot, districtName = '', stateName = '') {
  if (!spot) return null;

  const lat = spot.latitude != null ? Number(spot.latitude) : NaN;
  const lng = spot.longitude != null ? Number(spot.longitude) : NaN;
  const hasValidCoords = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const coordsTrusted =
    spot.directionsEnabled !== false &&
    (spot.mapVerificationStatus === 'verified_pin' ||
      spot.mapVerificationStatus === 'verified_entrance' ||
      spot.mapVerificationStatus === undefined ||
      spot.mapVerificationStatus === null);

  if (hasValidCoords && coordsTrusted) {
    return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  }

  const queryParts = spot.mapQuery
    ? [String(spot.mapQuery).replace(/\+/g, ' ')]
    : [spot.name, districtName, stateName].filter(Boolean);

  const queryText = queryParts.join(', ').trim();
  if (!queryText) return null;

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryText)}`;
}

const SUITABILITY_LABELS = {
  suitable: 'Suitable',
  suitable_with_precautions: 'Suitable with precautions',
  not_recommended: 'Not recommended',
  limited: 'Limited accessibility',
  yes: 'Yes',
  no: 'No'
};

/**
 * Builds verified, genuinely helpful travel & safety items.
 * Returns null if no verified advisory or verified terrain/access note exists.
 */
export function extractTravelAndSafetyData(spot) {
  if (!spot) return null;

  const advisoryNote = cleanTextOrNull(spot.safetyNotes);
  const seasonalNotice = cleanTextOrNull(spot.visitorInfo?.seasonalRestrictions);
  const acc = spot.accessibilityDetails || {};

  const detailFields = [];
  const addField = (key, label, raw) => {
    const cleaned = cleanTextOrNull(raw);
    if (cleaned) {
      detailFields.push({ key, label, value: cleaned });
    }
  };

  addField('roadCondition', 'Road Condition', acc.roadCondition);
  addField('vehicleSuitability', 'Vehicle Suitability', acc.vehicleSuitability);

  const walking = cleanTextOrNull(acc.walkingRequirement);
  const difficulty = cleanTextOrNull(acc.trekkingDifficulty);
  if (walking) {
    addField('walking', 'Walking / Trekking', difficulty ? `${walking} (${difficulty})` : walking);
  }

  if (acc.wheelchairAccessible && SUITABILITY_LABELS[acc.wheelchairAccessible]) {
    detailFields.push({
      key: 'wheelchairAccessible',
      label: 'Wheelchair Access',
      value: SUITABILITY_LABELS[acc.wheelchairAccessible]
    });
  }

  if (acc.familySuitability && SUITABILITY_LABELS[acc.familySuitability]) {
    detailFields.push({
      key: 'familySuitability',
      label: 'Family Suitability',
      value: SUITABILITY_LABELS[acc.familySuitability]
    });
  }

  if (acc.seniorSuitability && SUITABILITY_LABELS[acc.seniorSuitability]) {
    detailFields.push({
      key: 'seniorSuitability',
      label: 'Senior Suitability',
      value: SUITABILITY_LABELS[acc.seniorSuitability]
    });
  }

  addField('mobileNetwork', 'Mobile Network', acc.mobileNetwork);

  if (!advisoryNote && !seasonalNotice && detailFields.length === 0) {
    return null;
  }

  return {
    advisoryNote,
    seasonalNotice,
    detailFields
  };
}

/**
 * Extracts verified "How to Reach" items without internal map-verification copy.
 */
export function extractTransportItems(spot) {
  if (!spot) return [];
  if (typeof spot.transportInfo === 'string') {
    const cleaned = cleanTextOrNull(spot.transportInfo);
    return cleaned ? [{ key: 'lastMileRoute', label: 'Approach Route', value: cleaned }] : [];
  }
  const t = spot.transportInfo || {};
  const candidates = [
    { key: 'nearestRailwayStation', label: 'Nearest Railway Station', value: cleanTextOrNull(t.nearestRailwayStation) },
    { key: 'byTrain', label: 'By Train', value: cleanTextOrNull(t.byTrain) },
    { key: 'byBus', label: 'By Bus', value: cleanTextOrNull(t.byBus) },
    { key: 'byCar', label: 'By Road / Car', value: cleanTextOrNull(t.byCar) },
    { key: 'lastMileRoute', label: 'Approach Route', value: cleanTextOrNull(t.lastMileRoute) },
    { key: 'nearestAirport', label: 'Nearest Airport', value: cleanTextOrNull(t.nearestAirport) }
  ];
  return candidates.filter((c) => Boolean(c.value));
}

const NON_OPERATIONAL_ACCOMMODATION_STATUSES = new Set([
  'under_reconstruction',
  'closed',
  'permanently_closed',
  'temporarily_closed',
  'not_operating'
]);

const UNVERIFIED_OR_REJECTED_ACCOMMODATION_STATUSES = new Set([
  'unverified',
  'rejected',
  'rejected_merged'
]);

/**
 * Returns true if an accommodation is closed, under reconstruction, unverified, or not accepting bookings.
 */
export function isClosedOrUnverifiedAccommodation(acc) {
  if (!acc) return true;
  if ([acc.operationalStatus, acc.safetyEvidence?.operationalStatus].some(
    status => NON_OPERATIONAL_ACCOMMODATION_STATUSES.has(String(status || '').trim().toLowerCase())
  )) return true;

  const verStatus = String(acc.verificationStatus || '').trim().toLowerCase();
  if (UNVERIFIED_OR_REJECTED_ACCOMMODATION_STATUSES.has(verStatus)) return true;

  const descriptorText = `${acc.accommodationType || ''} ${acc.tariffRange || ''} ${acc.operationalNote || ''} ${acc.safetyEvidence?.operationalNote || ''}`;
  if (/not accepting bookings|\(closed\)|under.*reconstruction/i.test(descriptorText)) {
    return true;
  }

  return false;
}

/**
 * Formats verified nearby accommodation cards.
 * Never fabricates images, ratings, distances, or official URLs,
 * and omits closed, under-reconstruction, or unverified stays.
 */
export function formatHotelCards(accommodations = [], maxCards = 6) {
  if (!Array.isArray(accommodations) || accommodations.length === 0) return [];

  const seenNames = new Set();
  const cards = [];

  for (const acc of accommodations) {
    if (!acc || !acc.name) continue;
    if (isClosedOrUnverifiedAccommodation(acc)) continue;
    const normName = String(acc.name).trim().toLowerCase();
    if (seenNames.has(normName)) continue;

    const locationText =
      cleanTextOrNull(acc.address) ||
      cleanTextOrNull(acc.location) ||
      cleanTextOrNull(acc.zoneName);
    if (!locationText) continue;

    const fullLocation = acc.pincode && !locationText.includes(String(acc.pincode))
      ? `${locationText}, ${acc.pincode}`
      : locationText;

    let distanceText = cleanTextOrNull(acc.distanceNotes);
    if (!distanceText && acc.distanceKm != null && Number.isFinite(Number(acc.distanceKm))) {
      distanceText = `~${Number(acc.distanceKm).toFixed(1).replace(/\.0$/, '')} km away`;
    }

    const ratingVal = acc.ratingValue != null ? Number(acc.ratingValue) : NaN;
    const reviewCount = acc.ratingReviewCount != null ? Number(acc.ratingReviewCount) : NaN;
    const ratingText =
      Number.isFinite(ratingVal) &&
      ratingVal > 0 &&
      acc.ratingSource
        ? `${ratingVal.toFixed(1)} ★${Number.isFinite(reviewCount) && reviewCount > 0 ? ` (${reviewCount})` : ''}`
        : null;

    const mapsUrl =
      acc.googleMapsUrl ||
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${acc.name}, ${fullLocation}`)}`;

    const officialWebsiteUrl =
      acc.officialWebsite && !String(acc.officialWebsite).includes('purulia.gov.in/accommodation')
        ? acc.officialWebsite
        : acc.bookingUrl || null;

    const hasVerifiedImage =
      Boolean(acc.imageUrl) &&
      !String(acc.imageUrl).includes('placeholder');

    seenNames.add(normName);
    cards.push({
      id: acc.sourceId || acc.id || normName,
      name: String(acc.name).trim(),
      category: cleanTextOrNull(acc.accommodationType),
      location: fullLocation,
      distanceText,
      ratingText,
      imageUrl: hasVerifiedImage ? acc.imageUrl : null,
      imageAlt: `${acc.name}`,
      googleMapsUrl: mapsUrl,
      officialWebsiteUrl
    });

    if (cards.length >= maxCards) break;
  }

  return cards;
}

/**
 * Excludes the current spot and deduplicates nearby attractions.
 */
export function dedupeNearbyAttractions(nearbyAttractions = [], currentSpot = null, maxItems = 6) {
  if (!Array.isArray(nearbyAttractions)) return [];
  const currentId = currentSpot?.id != null ? String(currentSpot.id) : null;
  const currentSlug = currentSpot?.slug ? String(currentSpot.slug).toLowerCase() : null;
  const seen = new Set();
  const result = [];

  for (const item of nearbyAttractions) {
    if (!item || !item.name || !item.slug) continue;
    const slugLower = String(item.slug).toLowerCase();
    if (currentId && item.id != null && String(item.id) === currentId) continue;
    if (currentSlug && slugLower === currentSlug) continue;
    if (seen.has(slugLower)) continue;
    seen.add(slugLower);
    result.push(item);
    if (result.length >= maxItems) break;
  }

  return result;
}
