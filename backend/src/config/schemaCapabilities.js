import { getPool } from './db.js';
import { env } from './env.js';

let cachedCapabilities = null;
let cachedPromise = null;
let cachedDbKey = null;

function resolveDbKey(pool) {
  const cfg = pool?.pool?.config?.connectionConfig || {};
  return `${cfg.host || env.DB_HOST}:${cfg.port || env.DB_PORT}:${cfg.database || env.DB_NAME}`;
}

export function isSchemaMismatchError(err) {
  if (!err) return false;
  return err.code === 'ER_BAD_FIELD_ERROR' || err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1054 || err.errno === 1146;
}

export function resetSchemaCapabilityCache() {
  cachedCapabilities = null;
  cachedPromise = null;
  cachedDbKey = null;
}

async function detectSchemaCapabilities(pool) {
  const [rows] = await pool.query(
    `SELECT 'col_publication_status' AS cap_key, COUNT(*) AS present
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'tourist_places'
         AND COLUMN_NAME = 'publication_status'
     UNION ALL
     SELECT 'col_map_verification_status' AS cap_key, COUNT(*) AS present
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'tourist_places'
         AND COLUMN_NAME = 'map_verification_status'
     UNION ALL
     SELECT 'col_latitude' AS cap_key, COUNT(*) AS present
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'tourist_places'
         AND COLUMN_NAME = 'latitude'
     UNION ALL
     SELECT 'col_longitude' AS cap_key, COUNT(*) AS present
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'tourist_places'
         AND COLUMN_NAME = 'longitude'
     UNION ALL
     SELECT 'col_public_access_status' AS cap_key, COUNT(*) AS present
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'tourist_places'
         AND COLUMN_NAME = 'public_access_status'
     UNION ALL
     SELECT 'tbl_accommodations' AS cap_key, COUNT(*) AS present
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'accommodations'
     UNION ALL
     SELECT 'tbl_sources' AS cap_key, COUNT(*) AS present
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'tourist_place_sources'`
  );

  const map = new Map((rows || []).map((r) => [r.cap_key, Number(r.present) > 0]));
  const hasPublicationStatus = Boolean(map.get('col_publication_status'));
  const hasGeoColumns = Boolean(
    hasPublicationStatus &&
    map.get('col_map_verification_status') &&
    map.get('col_latitude') &&
    map.get('col_longitude')
  );
  return {
    enrichedColumns: hasPublicationStatus,
    hasGeoColumns,
    hasPublicAccessStatus: Boolean(map.get('col_public_access_status')),
    hasAccommodations: Boolean(map.get('tbl_accommodations')),
    hasSources: Boolean(map.get('tbl_sources')),
    detectedAt: new Date().toISOString()
  };
}

/**
 * Detects and caches database schema capabilities once per process lifecycle.
 * Concurrent callers share a single in-flight promise. Errors are NEVER cached.
 */
export async function getSchemaCapabilities(poolOverride = null, { forceRefresh = false } = {}) {
  const pool = poolOverride || getPool();
  const dbKey = resolveDbKey(pool);

  if (!forceRefresh && cachedCapabilities && cachedDbKey === dbKey) {
    return cachedCapabilities;
  }
  if (!forceRefresh && cachedPromise && cachedDbKey === dbKey) {
    return cachedPromise;
  }

  cachedDbKey = dbKey;
  const runPromise = detectSchemaCapabilities(pool)
    .then((caps) => {
      cachedCapabilities = caps;
      cachedPromise = null;
      return caps;
    })
    .catch((err) => {
      // Never cache transient DB startup failures
      cachedCapabilities = null;
      cachedPromise = null;
      cachedDbKey = null;
      throw err;
    });

  cachedPromise = runPromise;
  return runPromise;
}

export async function withSchemaRetry(fn) {
  try {
    return await fn();
  } catch (err) {
    if (!isSchemaMismatchError(err)) throw err;
    resetSchemaCapabilityCache();
    return fn();
  }
}

export default {
  getSchemaCapabilities,
  resetSchemaCapabilityCache,
  isSchemaMismatchError,
  withSchemaRetry
};
