import { validateExternalImageUrl } from '../../utils/urlSecurity.js';
import { validateImageCandidateRecord } from '../schemaValidator.js';
import { executeWorkerQueue } from './workerRunner.js';

export const WIKIMEDIA_CONCURRENCY = 2;
export const WIKIMEDIA_MIN_INTERVAL_MS = 250;
export const WIKIMEDIA_TIMEOUT_MS = 9000;

/**
 * Offline Wikimedia Commons media verification & provenance worker.
 * Enforces concurrency <=2, min interval >=250ms, bounded timeout ~8-10s, SSRF & license checks.
 */
export async function runWikimediaCandidateWorker(candidates, probeFn, options = {}) {
  return executeWorkerQueue(
    candidates,
    async (cand, ctx) => {
      const schemaRes = validateImageCandidateRecord(cand);
      if (!schemaRes.valid) {
        const err = new Error(`Provenance/SSRF check failed: ${schemaRes.errors.join('; ')}`);
        err.permanent = true;
        throw err;
      }
      const urlCheck = validateExternalImageUrl(cand.displayUrl || cand.candidateDisplayUrl, { allowHttp: false });
      if (!urlCheck.valid) {
        const err = new Error(urlCheck.error);
        err.permanent = true;
        throw err;
      }

      const probeResult = await probeFn(cand, { ...ctx, safeUrl: urlCheck.normalizedUrl });
      return {
        spotSlug: cand.spotSlug || cand.destinationSlug,
        displayUrl: urlCheck.normalizedUrl,
        httpStatus: probeResult?.status ?? 200,
        verified: Boolean(probeResult?.ok !== false)
      };
    },
    {
      workerName: 'wikimedia_candidate_worker',
      concurrency: options.concurrency ?? WIKIMEDIA_CONCURRENCY,
      minIntervalMs: options.minIntervalMs ?? WIKIMEDIA_MIN_INTERVAL_MS,
      timeoutMs: options.timeoutMs ?? WIKIMEDIA_TIMEOUT_MS,
      maxRetries: options.maxRetries ?? 3,
      retryDelaysMs: options.retryDelaysMs,
      checkpointPath: options.checkpointPath ?? null,
      checkpointEvery: options.checkpointEvery ?? 10,
      signal: options.signal ?? null,
      sleepFn: options.sleepFn,
      nowFn: options.nowFn,
      getDedupeKey: (c) => c.spotSourceId || c.destinationSourceId || c.commonsTitle || c.spotSlug
    }
  );
}

export default {
  WIKIMEDIA_CONCURRENCY,
  WIKIMEDIA_MIN_INTERVAL_MS,
  WIKIMEDIA_TIMEOUT_MS,
  runWikimediaCandidateWorker
};
