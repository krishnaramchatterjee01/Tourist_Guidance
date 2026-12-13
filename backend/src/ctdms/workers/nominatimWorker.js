import { executeWorkerQueue } from './workerRunner.js';

export const NOMINATIM_CONCURRENCY = 1;
export const NOMINATIM_MIN_INTERVAL_MS = 1100;
export const DEFAULT_USER_AGENT = 'ExploreIndia-CTDMS-OfflineGeocoder/1.0 (contact@exploreindia.local)';

/**
 * Offline OpenStreetMap Nominatim geocoding worker.
 * Enforces concurrency 1, >=1100ms policy interval, identifiable User-Agent, and district bbox validation.
 */
export async function runNominatimGeocodeWorker(placeQueries, geocodeFn, options = {}) {
  const userAgent = options.userAgent || DEFAULT_USER_AGENT;
  if (!userAgent || userAgent.trim().length < 10) {
    throw new Error('CTDMS_WORKER_CONFIG_ERROR: Nominatim requires an identifiable User-Agent.');
  }
  const bbox = options.bbox || null;

  return executeWorkerQueue(
    placeQueries,
    async (item, ctx) => {
      const geo = await geocodeFn({ ...item, userAgent }, ctx);
      if (!geo || geo.latitude == null || geo.longitude == null) {
        return {
          slug: item.slug,
          status: 'map_search_only',
          latitude: null,
          longitude: null
        };
      }
      const lat = Number(geo.latitude);
      const lon = Number(geo.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        const err = new Error(`Invalid coordinates returned for '${item.slug}'`);
        err.permanent = true;
        throw err;
      }
      if (bbox && (lat < bbox.minLat || lat > bbox.maxLat || lon < bbox.minLon || lon > bbox.maxLon)) {
        const err = new Error(`Out-of-bounds geocode (${lat},${lon}) for '${item.slug}'`);
        err.permanent = true;
        throw err;
      }
      return {
        slug: item.slug,
        status: 'osm_verified',
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lon.toFixed(6))
      };
    },
    {
      workerName: 'nominatim_geocode_worker',
      concurrency: NOMINATIM_CONCURRENCY,
      minIntervalMs: options.minIntervalMs ?? NOMINATIM_MIN_INTERVAL_MS,
      timeoutMs: options.timeoutMs ?? 9000,
      maxRetries: options.maxRetries ?? 3,
      retryDelaysMs: options.retryDelaysMs,
      checkpointPath: options.checkpointPath ?? null,
      checkpointEvery: options.checkpointEvery ?? 10,
      signal: options.signal ?? null,
      sleepFn: options.sleepFn,
      nowFn: options.nowFn,
      getDedupeKey: (q) => q.sourceId || q.slug
    }
  );
}

export default {
  NOMINATIM_CONCURRENCY,
  NOMINATIM_MIN_INTERVAL_MS,
  DEFAULT_USER_AGENT,
  runNominatimGeocodeWorker
};
