import { CheckpointManager } from '../checkpointManager.js';

export const DEFAULT_RETRY_DELAYS_MS = [1000, 3000, 9000];
export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_CHECKPOINT_EVERY = 10;

const LIFECYCLE_TO_IMAGE_JOB_ENUM = {
  queued: 'queued',
  running: 'processing',
  retry_scheduled: 'queued',
  succeeded: 'completed',
  failed_permanent: 'failed',
  cancelled: 'failed'
};

/**
 * Maps Phase 4 worker lifecycle states onto existing MySQL `image_jobs.status` enum
 * without altering database schema.
 */
export function mapWorkerStateToImageJobStatus(workerState) {
  return LIFECYCLE_TO_IMAGE_JOB_ENUM[workerState] || 'queued';
}

/**
 * Classifies errors into transient (retryable) vs permanent (do not retry).
 */
export function isTransientWorkerError(err) {
  if (!err) return false;
  if (err.permanent === true) return false;
  if (err.transient === true) return true;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  const status = Number(err.status || err.statusCode || 0);
  if (status === 429 || (status >= 500 && status <= 599)) return true;
  if (status >= 400 && status < 500) return false;
  if (['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED'].includes(err.code)) {
    return true;
  }
  return false;
}

/**
 * Parses numeric seconds or HTTP-date Retry-After headers into milliseconds.
 */
export function parseRetryAfterMs(retryAfterHeader, nowMs = Date.now()) {
  if (retryAfterHeader == null) return null;
  const raw = String(retryAfterHeader).trim();
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    return Math.max(0, Math.round(Number(raw) * 1000));
  }
  const dateMs = Date.parse(raw);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - nowMs);
  }
  return null;
}

function defaultSleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Worker execution cancelled');
      err.name = 'CancellationError';
      return reject(err);
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Worker execution cancelled');
      err.name = 'CancellationError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Shared bounded-concurrency, interval-throttled, retry-classified, checkpointed worker engine.
 * Designed for strict offline execution (never called inside HTTP GET handlers).
 */
export async function executeWorkerQueue(items, handler, {
  workerName = 'ctdms_worker',
  concurrency = 1,
  minIntervalMs = 250,
  timeoutMs = 9000,
  maxRetries = DEFAULT_MAX_RETRIES,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  checkpointPath = null,
  checkpointEvery = DEFAULT_CHECKPOINT_EVERY,
  signal = null,
  sleepFn = defaultSleep,
  nowFn = () => Date.now(),
  getDedupeKey = (item, idx) => item?.dedupeKey || item?.sourceId || item?.key || `item-${idx}`
} = {}) {
  const checkpoint = new CheckpointManager(checkpointPath, { flushInterval: checkpointEvery });
  if (checkpointPath) checkpoint.load();

  const seenKeys = new Set();
  const dedupedTasks = [];
  let duplicatesSkipped = 0;

  items.forEach((item, idx) => {
    const key = getDedupeKey(item, idx);
    if (seenKeys.has(key)) {
      duplicatesSkipped += 1;
      return;
    }
    seenKeys.add(key);
    dedupedTasks.push({ key, item });
  });

  // Rate limiter queue ensuring global minimum interval across worker slots
  let lastDispatchMs = -Infinity;
  let rateMutex = Promise.resolve();
  async function acquireRateSlot() {
    let release;
    const prev = rateMutex;
    rateMutex = new Promise((r) => {
      release = r;
    });
    await prev;
    try {
      const elapsed = nowFn() - lastDispatchMs;
      if (elapsed < minIntervalMs) {
        await sleepFn(minIntervalMs - elapsed, signal);
      }
      lastDispatchMs = nowFn();
    } finally {
      release();
    }
  }

  let cursor = 0;
  let resumedFromCheckpoint = 0;
  let cancelled = false;
  const metrics = {
    workerName,
    totalInput: items.length,
    uniqueTasks: dedupedTasks.length,
    duplicatesSkipped,
    resumedFromCheckpoint: 0,
    succeeded: 0,
    failedPermanent: 0,
    retriesExecuted: 0,
    retryScheduleUsedMs: [],
    cancelled: false,
    checkpointFlushes: 0
  };
  const results = [];

  async function processSingleTask(task) {
    if (signal?.aborted) {
      cancelled = true;
      return;
    }
    if (checkpoint.hasCompleted(task.key)) {
      resumedFromCheckpoint += 1;
      results.push({ key: task.key, status: 'resumed', data: checkpoint.state.resultsByKey[task.key] });
      return;
    }

    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        cancelled = true;
        return;
      }

      await acquireRateSlot();

      const itemAbort = new AbortController();
      const onParentAbort = () => itemAbort.abort();
      signal?.addEventListener('abort', onParentAbort, { once: true });
      const timer = setTimeout(() => itemAbort.abort(), timeoutMs);

      try {
        const output = await handler(task.item, {
          signal: itemAbort.signal,
          attempt: attempt + 1,
          key: task.key
        });
        clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);

        checkpoint.recordSuccess(task.key, output);
        metrics.succeeded += 1;
        results.push({ key: task.key, status: 'succeeded', data: output });
        return;
      } catch (err) {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);

        if (signal?.aborted || err.name === 'CancellationError') {
          cancelled = true;
          return;
        }

        const isTimedOut = itemAbort.signal.aborted && !signal?.aborted;
        const normalizedErr = isTimedOut ? Object.assign(new Error(`Timeout after ${timeoutMs}ms`), { name: 'TimeoutError', transient: true }) : err;

        const transient = isTransientWorkerError(normalizedErr);
        if (!transient || attempt >= maxRetries) {
          checkpoint.recordPermanentFailure(task.key, normalizedErr.message);
          metrics.failedPermanent += 1;
          results.push({
            key: task.key,
            status: 'failed_permanent',
            transient,
            error: normalizedErr.message
          });
          return;
        }

        const retryAfterMs = parseRetryAfterMs(normalizedErr.retryAfter, nowFn());
        const backoffMs = retryAfterMs != null
          ? retryAfterMs
          : (retryDelaysMs[attempt] ?? retryDelaysMs[retryDelaysMs.length - 1] ?? 1000);

        attempt += 1;
        metrics.retriesExecuted += 1;
        metrics.retryScheduleUsedMs.push(backoffMs);
        await sleepFn(backoffMs, signal);
      }
    }
  }

  const slotCount = Math.max(1, Number(concurrency) || 1);
  const workers = Array.from({ length: slotCount }, async () => {
    while (!cancelled && cursor < dedupedTasks.length) {
      const idx = cursor++;
      if (idx >= dedupedTasks.length) break;
      await processSingleTask(dedupedTasks[idx]);
    }
  });

  await Promise.all(workers);

  checkpoint.flush();
  metrics.resumedFromCheckpoint = resumedFromCheckpoint;
  metrics.cancelled = cancelled;
  metrics.checkpointState = checkpoint.state;

  return { metrics, results };
}

export default {
  DEFAULT_RETRY_DELAYS_MS,
  DEFAULT_MAX_RETRIES,
  DEFAULT_CHECKPOINT_EVERY,
  mapWorkerStateToImageJobStatus,
  isTransientWorkerError,
  parseRetryAfterMs,
  executeWorkerQueue
};
