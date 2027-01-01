import PlaceModel from '../models/Place.js';
import { CACHE_KEYS } from '../cache/readCache.js';
import { applyBypassCacheHeaders, sendCachedJson } from '../middleware/cacheHeaders.js';

export const PASSPORT_DESTINATIONS_DEFAULT_LIMIT = 20;
export const PASSPORT_DESTINATIONS_MAX_LIMIT = 50;
export const PASSPORT_DESTINATIONS_MAX_QUERY_LEN = 100;
export const PASSPORT_DESTINATIONS_CACHE_TAGS = Object.freeze([
  'places_list',
  'catalog',
  'passport_destinations'
]);

const ALLOWED_QUERY_KEYS = new Set(['q', 'page', 'limit']);
const POSITIVE_INT_RE = /^\d+$/;

export function escapeSqlLikePattern(raw) {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
}

/**
 * Validates GET /api/passport/destinations query parameters strictly.
 * Accepts only `q` (<=100 chars), `page` (pos int >= 1), and `limit` (1..50).
 */
export function parsePassportPickerQuery(query = {}) {
  const errors = [];
  for (const key of Object.keys(query || {})) {
    if (!ALLOWED_QUERY_KEYS.has(key)) {
      errors.push(`Unsupported query parameter '${key}'.`);
    }
  }

  let q = '';
  if (Array.isArray(query.q)) {
    errors.push("Parameter 'q' must be a single string.");
  } else if (query.q !== undefined && query.q !== null) {
    const trimmed = String(query.q).trim();
    if (trimmed.length > PASSPORT_DESTINATIONS_MAX_QUERY_LEN) {
      errors.push(`Parameter 'q' cannot exceed ${PASSPORT_DESTINATIONS_MAX_QUERY_LEN} characters.`);
    } else {
      q = trimmed;
    }
  }

  let page = 1;
  if (Array.isArray(query.page)) {
    errors.push("Parameter 'page' must be a single integer.");
  } else if (query.page !== undefined && String(query.page).trim() !== '') {
    const clean = String(query.page).trim();
    if (!POSITIVE_INT_RE.test(clean)) {
      errors.push("Invalid 'page' parameter. Must be a positive integer >= 1.");
    } else {
      const parsed = Number(clean);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100000) {
        errors.push("Invalid 'page' parameter. Must be an integer between 1 and 100000.");
      } else {
        page = parsed;
      }
    }
  }

  let limit = PASSPORT_DESTINATIONS_DEFAULT_LIMIT;
  if (Array.isArray(query.limit)) {
    errors.push("Parameter 'limit' must be a single integer.");
  } else if (query.limit !== undefined && String(query.limit).trim() !== '') {
    const clean = String(query.limit).trim();
    if (!POSITIVE_INT_RE.test(clean)) {
      errors.push(`Invalid 'limit' parameter '${clean}'. Must be an integer between 1 and ${PASSPORT_DESTINATIONS_MAX_LIMIT}.`);
    } else {
      const parsed = Number(clean);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > PASSPORT_DESTINATIONS_MAX_LIMIT) {
        errors.push(`Invalid 'limit' parameter '${clean}'. Must be between 1 and ${PASSPORT_DESTINATIONS_MAX_LIMIT}.`);
      } else {
        limit = parsed;
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, params: null };
  }

  return {
    valid: true,
    errors: [],
    params: { q, page, limit }
  };
}

/**
 * Strict 10-field public allow-listed projection for the Travel Passport picker.
 * Explicitly excludes decision_reason, source IDs, verification metadata, and coordinates.
 */
export function serializePassportDestination(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name || '',
    slug: row.slug || '',
    category: row.category || null,
    stateId: Number(row.state_id),
    stateName: row.state_name || '',
    stateSlug: row.state_slug || '',
    districtId: Number(row.district_id),
    districtName: row.district_name || '',
    districtSlug: row.district_slug || ''
  };
}

/**
 * GET /api/passport/destinations
 * Dedicated read-only public catalogue picker endpoint for Travel Passport.
 * Never receives or stores personal Passport visit records.
 */
export async function getPassportDestinations(req, res, next) {
  try {
    const parsed = parsePassportPickerQuery(req.query);
    if (!parsed.valid) {
      applyBypassCacheHeaders(res, { includeXCache: true, req });
      return res.status(400).json({
        success: false,
        message: parsed.errors[0] || 'Invalid destination picker query parameters.',
        errors: parsed.errors
      });
    }

    const { q, page, limit } = parsed.params;
    const offset = (page - 1) * limit;
    const cacheKey = CACHE_KEYS.passportDestinations({ q, page, limit });

    await sendCachedJson(req, res, {
      cacheKey,
      tags: [...PASSPORT_DESTINATIONS_CACHE_TAGS],
      ttlMs: 30000,
      cacheControl: 'public, max-age=30, stale-while-revalidate=120',
      loader: async () => {
        const [rows, total] = await Promise.all([
          PlaceModel.getPassportDestinations({ q: q || null, limit, offset }),
          PlaceModel.countPassportDestinations({ q: q || null })
        ]);
        const safeTotal = Number(total) || 0;
        const totalPages = safeTotal > 0 ? Math.ceil(safeTotal / limit) : 0;

        return {
          success: true,
          data: rows.map(serializePassportDestination).filter(Boolean),
          pagination: {
            page,
            limit,
            total: safeTotal,
            totalPages
          }
        };
      }
    });
  } catch (error) {
    if (error?.code === 'PASSPORT_DESTINATIONS_UNAVAILABLE') {
      applyBypassCacheHeaders(res, { includeXCache: true, req });
      return res.status(503).json({
        success: false,
        code: 'PASSPORT_DESTINATIONS_UNAVAILABLE',
        message: error.message
      });
    }
    next(error);
  }
}

export default {
  PASSPORT_DESTINATIONS_DEFAULT_LIMIT,
  PASSPORT_DESTINATIONS_MAX_LIMIT,
  PASSPORT_DESTINATIONS_MAX_QUERY_LEN,
  PASSPORT_DESTINATIONS_CACHE_TAGS,
  escapeSqlLikePattern,
  parsePassportPickerQuery,
  serializePassportDestination,
  getPassportDestinations
};
