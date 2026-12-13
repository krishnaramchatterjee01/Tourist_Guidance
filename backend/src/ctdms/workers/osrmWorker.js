import { executeWorkerQueue } from './workerRunner.js';

export const OSRM_CONCURRENCY = 1;
export const OSRM_MIN_INTERVAL_MS = 250;

/**
 * Offline OSRM driving route distance worker.
 * Preserves strict road_driving vs trek_only_final_segment separation and caches pair lookups.
 */
export async function runOsrmDistanceWorker(routeRequests, fetchRouteFn, options = {}) {
  const routeCache = new Map();

  return executeWorkerQueue(
    routeRequests,
    async (reqItem, ctx) => {
      if (reqItem.routeSegmentType === 'trek_only_final_segment' || reqItem.trekOnly) {
        return {
          destinationSlug: reqItem.destinationSlug,
          accommodationSourceId: reqItem.accommodationSourceId,
          routeSegmentType: 'trek_only_final_segment',
          roadDistanceKm: null,
          trekDistanceKm: reqItem.trekDistanceKm ?? null,
          verificationStatus: 'trek_only_final_segment'
        };
      }

      if (reqItem.originLat == null || reqItem.originLon == null || reqItem.destLat == null || reqItem.destLon == null) {
        return {
          destinationSlug: reqItem.destinationSlug,
          accommodationSourceId: reqItem.accommodationSourceId,
          routeSegmentType: 'unknown',
          roadDistanceKm: null,
          verificationStatus: 'unknown_coordinates_unpinned'
        };
      }

      const coordKey = `${reqItem.originLat},${reqItem.originLon}->${reqItem.destLat},${reqItem.destLon}`;
      if (routeCache.has(coordKey)) {
        return {
          destinationSlug: reqItem.destinationSlug,
          accommodationSourceId: reqItem.accommodationSourceId,
          ...routeCache.get(coordKey),
          cachedRouteHit: true
        };
      }

      const res = await fetchRouteFn(reqItem, ctx);
      const computed = {
        routeSegmentType: 'road_driving',
        roadDistanceKm: Number(Number(res.roadDistanceKm).toFixed(2)),
        durationMinutes: res.durationMinutes ?? null,
        trekDistanceKm: null,
        verificationStatus: 'verified_osrm_road_driving'
      };
      routeCache.set(coordKey, computed);

      return {
        destinationSlug: reqItem.destinationSlug,
        accommodationSourceId: reqItem.accommodationSourceId,
        ...computed,
        cachedRouteHit: false
      };
    },
    {
      workerName: 'osrm_distance_worker',
      concurrency: OSRM_CONCURRENCY,
      minIntervalMs: options.minIntervalMs ?? OSRM_MIN_INTERVAL_MS,
      timeoutMs: options.timeoutMs ?? 9000,
      maxRetries: options.maxRetries ?? 3,
      retryDelaysMs: options.retryDelaysMs,
      checkpointPath: options.checkpointPath ?? null,
      checkpointEvery: options.checkpointEvery ?? 10,
      signal: options.signal ?? null,
      sleepFn: options.sleepFn,
      nowFn: options.nowFn,
      getDedupeKey: (r) => `${r.destinationSlug}->${r.accommodationSourceId}`
    }
  );
}

export default {
  OSRM_CONCURRENCY,
  OSRM_MIN_INTERVAL_MS,
  runOsrmDistanceWorker
};
