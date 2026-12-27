const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;

export const ALLOWED_PUBLICATION_STATUSES = Object.freeze([
  'publishable',
  'publishable_with_advisory'
]);

export const ALLOWED_MAP_VERIFICATION_STATUSES = Object.freeze([
  'verified_pin',
  'verified_entrance'
]);

const ALLOWED_PUB_SET = new Set(ALLOWED_PUBLICATION_STATUSES);
const ALLOWED_MAP_SET = new Set(ALLOWED_MAP_VERIFICATION_STATUSES);

function parseStrictFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return NaN;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return NaN;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

function parseStrictPositiveIntId(rawId) {
  if (typeof rawId === 'number') {
    return Number.isSafeInteger(rawId) && rawId > 0 ? rawId : null;
  }
  if (typeof rawId === 'string') {
    const trimmed = rawId.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function createAbortError(message = 'Aborted') {
  if (typeof DOMException === 'function') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function assertNotAborted(signal) {
  if (signal?.aborted) {
    throw createAbortError('The operation was aborted.');
  }
}

function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError('The operation was aborted.'));

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(createAbortError('The operation was aborted.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Validates that a geographic point has finite numeric coordinates within
 * [-90, 90] latitude and [-180, 180] longitude, rejecting missing/null values
 * and exact Null Island (0, 0). Single-axis zeroes like (0, 77.5) remain valid.
 */
export function validPoint(point) {
  if (!point || typeof point !== 'object') return false;
  const lat = parseStrictFiniteNumber(point.latitude);
  const lon = parseStrictFiniteNumber(point.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  if (lat === 0 && lon === 0) return false;
  return true;
}

/**
 * Computes Haversine intermediate factor a in [0, 1], clamped against
 * floating-point overshoot so distance ranking and central angle remain exact.
 */
export function haversineFactor(origin, target) {
  const lat1 = parseStrictFiniteNumber(origin?.latitude);
  const lon1 = parseStrictFiniteNumber(origin?.longitude);
  const lat2 = parseStrictFiniteNumber(target?.latitude);
  const lon2 = parseStrictFiniteNumber(target?.longitude);

  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dPhi = (lat2 - lat1) * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;

  const sinHalfPhi = Math.sin(dPhi / 2);
  const sinHalfLambda = Math.sin(dLambda / 2);
  const a =
    sinHalfPhi * sinHalfPhi +
    Math.cos(phi1) * Math.cos(phi2) * sinHalfLambda * sinHalfLambda;

  return Math.min(1, Math.max(0, a));
}

/**
 * Straight-line great-circle distance in kilometers via Haversine formula.
 */
export function calculateHaversineDistanceKm(origin, target) {
  if (!validPoint(origin) || !validPoint(target)) return NaN;
  const a = haversineFactor(origin, target);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Selects the nearest eligible tourist place numeric ID from `places` relative
 * to `origin` using monotonic Haversine ranking. Ties break deterministically
 * toward the lower numeric database ID. Returns null when origin or dataset is
 * invalid or contains no eligible verified spot.
 */
export function nearestSpotId(origin, places) {
  if (!validPoint(origin) || !Array.isArray(places)) {
    return null;
  }

  let bestScore = Infinity;
  let bestId = null;

  for (const place of places) {
    if (!place || typeof place !== 'object') continue;
    const candidateId = parseStrictPositiveIntId(place.id);
    if (candidateId === null) continue;
    if (!ALLOWED_PUB_SET.has(place.publicationStatus)) continue;
    if (!ALLOWED_MAP_SET.has(place.mapVerificationStatus)) continue;
    if (!validPoint(place)) continue;

    const score = haversineFactor(origin, place);
    if (score < bestScore || (score === bestScore && candidateId < bestId)) {
      bestScore = score;
      bestId = candidateId;
    }
  }

  return bestId;
}

/**
 * Requests the visitor's browser coordinates cleanly without persisting or
 * transmitting user location, loads public verified geo spots, and resolves the
 * existing SpotDetail route `/places/<id>` or a structured user guidance message.
 */
export async function locateSpot(
  geo,
  load,
  signal,
  {
    isSecureContext = typeof window !== 'undefined' ? window.isSecureContext : true,
    geoTimeoutMs = 12000
  } = {}
) {
  assertNotAborted(signal);

  if (!geo || typeof geo.getCurrentPosition !== 'function') {
    return {
      error: isSecureContext === false
        ? 'Location access requires a secure HTTPS connection.'
        : 'Location unavailable in this browser. Enable location access and try again.'
    };
  }

  let position;
  try {
    const geoPromise = new Promise((resolve, reject) => {
      geo.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: geoTimeoutMs,
        maximumAge: 0
      });
    });
    position = await raceWithAbort(geoPromise, signal);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    if (error?.code === 1) {
      return {
        error: isSecureContext === false
          ? 'Location requires HTTPS or explicit location permission in browser settings.'
          : 'Allow location access in site settings and try again.'
      };
    }
    if (error?.code === 3) {
      return { error: 'Location timed out. Tap the arrow to retry.' };
    }
    if (error?.code === 2) {
      return { error: 'Device location is unavailable. Check location settings and try again.' };
    }
    return { error: 'Could not locate you. Check device location and try again.' };
  }

  assertNotAborted(signal);

  if (!validPoint(position?.coords)) {
    return { error: 'Could not obtain valid location coordinates. Please retry.' };
  }

  const places = await load({ limit: 'all', fields: 'geo', signal });
  assertNotAborted(signal);

  const id = nearestSpotId(position.coords, places);
  return id
    ? { path: `/places/${id}`, spotId: id }
    : { error: 'No verified tourist spots with valid locations are available right now.' };
}
