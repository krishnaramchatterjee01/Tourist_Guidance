import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { DEFAULT_ARTIFACT_DIR, writeJsonAtomic } from '../ctdms/snapshotBackup.js';
import {
  INVALIDATION_CONTRACT_VERSION,
  verifyHandoffEventIntegrity
} from '../ctdms/cacheInvalidationHandoff.js';
import readCache from './readCache.js';

const DEFAULT_MAX_HISTORY = 2000;
const DEFAULT_GAP_RETENTION_MS = 60000;
const DEFAULT_LATE_GAP_RETENTION_MS = 168 * 60 * 60 * 1000; // 7 days (matches DB outbox retention)
const MAX_LATE_GAP_RETENTION_MS = 8760 * 60 * 60 * 1000; // 365 days max bound
const MAX_GAP_RETENTION_MS = 86_400_000; // 24 hours max Tier-1 bound
const MAX_TRACKED_GAPS = 200;
const DEFAULT_RECONCILE_RANGES_PER_POLL = 10;
const DEFAULT_QUERY_LIMIT = 200;

export { verifyHandoffEventIntegrity };

function parseStrictConsumerInt(optionVal, envVal, name, fallback, min, max) {
  const hasOption = optionVal !== undefined && optionVal !== null;
  const raw = hasOption ? optionVal : envVal;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return fallback;
  }
  if (typeof raw === 'boolean') {
    throw new Error(`OUTBOX_CONFIG_ERROR: Invalid boolean value for ${name}.`);
  }
  const clean = typeof raw === 'number' ? String(raw) : String(raw).trim();
  if (!/^-?\d+$/.test(clean)) {
    throw new Error(`OUTBOX_CONFIG_ERROR: Invalid integer value '${raw}' for ${name}.`);
  }
  const num = Number(clean);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new Error(`OUTBOX_CONFIG_ERROR: Value '${raw}' for ${name} must be an integer between ${min} and ${max}.`);
  }
  return num;
}

function normalizeRangesArray(arr, fallbackNowMs) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const r of arr) {
    if (!r || typeof r !== 'object') return null;
    const s = Number(r.startId);
    const e = Number(r.endId);
    const f = Number(r.firstSeenMs ?? fallbackNowMs);
    if (!Number.isSafeInteger(s) || !Number.isSafeInteger(e) || s <= 0 || e < s || !Number.isFinite(f) || f < 0) {
      return null;
    }
    out.push({ startId: s, endId: e, firstSeenMs: f });
  }
  return out;
}

export class CtdmsInvalidationConsumer {
  #checkpointHydrated = false;

  constructor(options = {}) {
    this.handoffDir = options.handoffDir || process.env.CTDMS_INVALIDATION_DIR || path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff');
    const rawConsumerId = options.consumerId || process.env.CTDMS_CONSUMER_ID || '';
    const safeConsumerId = String(rawConsumerId).replace(/[^a-zA-Z0-9._-]/g, '');
    const defaultCheckpointName = safeConsumerId ? `consumer-checkpoint-${safeConsumerId}.json` : 'consumer-checkpoint.json';
    this.checkpointFile = options.checkpointFile || path.join(this.handoffDir, defaultCheckpointName);
    this.cache = options.cache || readCache;
    this.targetDatabase = options.targetDatabase || null;
    this.resumeFromCheckpoint = options.resumeFromCheckpoint !== false;

    this.maxProcessedHistory = parseStrictConsumerInt(
      options.maxProcessedHistory,
      process.env.OUTBOX_MAX_HISTORY,
      'maxProcessedHistory',
      DEFAULT_MAX_HISTORY,
      10,
      50_000
    );
    this.gapRetentionMs = parseStrictConsumerInt(
      options.gapRetentionMs,
      process.env.CTDMS_OUTBOX_GAP_RETENTION_MS,
      'gapRetentionMs',
      DEFAULT_GAP_RETENTION_MS,
      0,
      MAX_GAP_RETENTION_MS
    );

    const outboxRetentionHrs = parseStrictConsumerInt(
      options.outboxRetentionHours,
      process.env.CTDMS_OUTBOX_RETENTION_HOURS,
      'outboxRetentionHours',
      168,
      1,
      8760
    );
    const maxAllowedLateMs = outboxRetentionHrs * 3_600_000;
    const defaultLateMs = Math.max(this.gapRetentionMs, Math.min(DEFAULT_LATE_GAP_RETENTION_MS, maxAllowedLateMs));

    this.lateGapRetentionMs = parseStrictConsumerInt(
      options.lateGapRetentionMs,
      process.env.CTDMS_OUTBOX_LATE_GAP_RETENTION_MS,
      'lateGapRetentionMs',
      defaultLateMs,
      0,
      MAX_LATE_GAP_RETENTION_MS
    );

    if (this.lateGapRetentionMs < this.gapRetentionMs) {
      throw new Error(
        `OUTBOX_CONFIG_ERROR: lateGapRetentionMs (${this.lateGapRetentionMs}) must be >= gapRetentionMs (${this.gapRetentionMs}).`
      );
    }
    if ((options.lateGapRetentionMs !== undefined && options.lateGapRetentionMs !== null) || process.env.CTDMS_OUTBOX_LATE_GAP_RETENTION_MS) {
      if (this.lateGapRetentionMs > maxAllowedLateMs) {
        throw new Error(
          `OUTBOX_CONFIG_ERROR: lateGapRetentionMs (${this.lateGapRetentionMs}) exceeds configured outboxRetentionHours window (${maxAllowedLateMs} ms).`
        );
      }
    }

    this.reconcileMaxRangesPerPoll = parseStrictConsumerInt(
      options.reconcileMaxRangesPerPoll,
      process.env.CTDMS_RECONCILE_RANGES_PER_POLL,
      'reconcileMaxRangesPerPoll',
      DEFAULT_RECONCILE_RANGES_PER_POLL,
      1,
      50
    );
    this.queryLimit = parseStrictConsumerInt(
      options.queryLimit,
      process.env.CTDMS_OUTBOX_QUERY_LIMIT,
      'queryLimit',
      DEFAULT_QUERY_LIMIT,
      1,
      200
    );

    this.pollTimer = null;
    this.lastOutboxId = 0;
    this.pendingGapRanges = [];
    this.lateGapRanges = [];
    this.expiringGapRanges = [];
    this.reconcileCursor = 0;
    this.expiringCursor = 0;
    this.lastPollAtMs = null;
    this.recoveryState = 'HEALTHY';

    const consumerRef = this;
    this.pendingGapIds = {
      has: (id) => (
        consumerRef.pendingGapRanges.some((r) => id >= r.startId && id <= r.endId) ||
        consumerRef.lateGapRanges.some((r) => id >= r.startId && id <= r.endId) ||
        consumerRef.expiringGapRanges.some((r) => id >= r.startId && id <= r.endId)
      ),
      get size() {
        return consumerRef.pendingGapRanges.length + consumerRef.lateGapRanges.length + consumerRef.expiringGapRanges.length;
      }
    };
  }

  resolveActiveDatabase() {
    return this.targetDatabase || process.env.DB_NAME || env.DB_NAME;
  }

  #emptyCheckpoint({ corrupt = false, unreadable = false, reason = null } = {}) {
    return {
      version: '1.0.0',
      lastProcessedAt: null,
      lastPollAtMs: null,
      lastOutboxId: 0,
      processedEvents: {},
      ignoredForeignDbEvents: {},
      rejectedFiles: corrupt ? { _corruptedCheckpointReset: reason || new Date().toISOString() } : {},
      pendingGapRanges: [],
      lateGapRanges: [],
      expiringGapRanges: [],
      reconcileCursor: 0,
      expiringCursor: 0,
      _meta: { exists: corrupt || unreadable, corrupt, unreadable, reason }
    };
  }

  loadCheckpoint() {
    if (!fs.existsSync(this.checkpointFile)) {
      return this.#emptyCheckpoint();
    }
    let rawText;
    try {
      rawText = fs.readFileSync(this.checkpointFile, 'utf8');
    } catch (readErr) {
      return this.#emptyCheckpoint({ unreadable: true, reason: readErr.message });
    }
    if (!rawText || !rawText.trim()) {
      return this.#emptyCheckpoint({ corrupt: true, reason: 'Empty checkpoint file' });
    }
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (parseErr) {
      return this.#emptyCheckpoint({ corrupt: true, reason: `Malformed checkpoint JSON: ${parseErr.message}` });
    }

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      typeof parsed.processedEvents !== 'object' ||
      parsed.processedEvents === null ||
      Array.isArray(parsed.processedEvents)
    ) {
      return this.#emptyCheckpoint({ corrupt: true, reason: 'Invalid checkpoint structure' });
    }

    const nowMs = Date.now();
    const pendingGapRanges = parsed.pendingGapRanges === undefined ? [] : normalizeRangesArray(parsed.pendingGapRanges, nowMs);
    const lateGapRanges = parsed.lateGapRanges === undefined ? [] : normalizeRangesArray(parsed.lateGapRanges, nowMs);
    const expiringGapRanges = parsed.expiringGapRanges === undefined ? [] : normalizeRangesArray(parsed.expiringGapRanges, nowMs);
    const lastOutboxId = parsed.lastOutboxId === undefined ? 0 : Number(parsed.lastOutboxId);
    const recCur = parsed.reconcileCursor === undefined ? 0 : Number(parsed.reconcileCursor);
    const expCur = parsed.expiringCursor === undefined ? 0 : Number(parsed.expiringCursor);

    if (
      !pendingGapRanges ||
      !lateGapRanges ||
      !expiringGapRanges ||
      !Number.isSafeInteger(lastOutboxId) ||
      lastOutboxId < 0 ||
      !Number.isSafeInteger(recCur) ||
      recCur < 0 ||
      !Number.isSafeInteger(expCur) ||
      expCur < 0
    ) {
      return this.#emptyCheckpoint({ corrupt: true, reason: 'Invalid numeric/range checkpoint state' });
    }

    return {
      version: '1.0.0',
      lastProcessedAt: parsed.lastProcessedAt || null,
      lastPollAtMs: parsed.lastPollAtMs !== undefined && parsed.lastPollAtMs !== null && Number.isFinite(Number(parsed.lastPollAtMs))
        ? Number(parsed.lastPollAtMs)
        : null,
      lastOutboxId,
      processedEvents: parsed.processedEvents,
      ignoredForeignDbEvents: parsed.ignoredForeignDbEvents && typeof parsed.ignoredForeignDbEvents === 'object' && !Array.isArray(parsed.ignoredForeignDbEvents)
        ? parsed.ignoredForeignDbEvents
        : {},
      rejectedFiles: parsed.rejectedFiles && typeof parsed.rejectedFiles === 'object' && !Array.isArray(parsed.rejectedFiles)
        ? parsed.rejectedFiles
        : {},
      pendingGapRanges,
      lateGapRanges,
      expiringGapRanges,
      reconcileCursor: recCur,
      expiringCursor: expCur,
      _meta: { exists: true, corrupt: false, unreadable: false, reason: null }
    };
  }

  #pruneRecordMap(obj) {
    const entries = Object.entries(obj || {});
    if (entries.length <= this.maxProcessedHistory) return obj;
    const sorted = entries.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    const kept = sorted.slice(sorted.length - this.maxProcessedHistory);
    return Object.fromEntries(kept);
  }

  saveCheckpoint(state) {
    const bounded = {
      version: '1.0.0',
      lastProcessedAt: state.lastProcessedAt,
      ...(state.lastPollAtMs !== undefined && state.lastPollAtMs !== null ? { lastPollAtMs: Number(state.lastPollAtMs) } : {}),
      ...(Number.isSafeInteger(state.lastOutboxId) && state.lastOutboxId >= 0 ? { lastOutboxId: state.lastOutboxId } : {}),
      processedEvents: this.#pruneRecordMap(state.processedEvents),
      ignoredForeignDbEvents: this.#pruneRecordMap(state.ignoredForeignDbEvents),
      rejectedFiles: this.#pruneRecordMap(state.rejectedFiles),
      ...(Array.isArray(state.pendingGapRanges) ? { pendingGapRanges: state.pendingGapRanges.slice(0, MAX_TRACKED_GAPS) } : {}),
      ...(Array.isArray(state.lateGapRanges) ? { lateGapRanges: state.lateGapRanges.slice(0, MAX_TRACKED_GAPS) } : {}),
      ...(Array.isArray(state.expiringGapRanges) ? { expiringGapRanges: state.expiringGapRanges.slice(0, MAX_TRACKED_GAPS) } : {}),
      ...(Number.isInteger(state.reconcileCursor) ? { reconcileCursor: state.reconcileCursor } : {}),
      ...(Number.isInteger(state.expiringCursor) ? { expiringCursor: state.expiringCursor } : {})
    };
    writeJsonAtomic(this.checkpointFile, bounded);
    return bounded;
  }

  buildTagsFromEvent(event) {
    const tags = new Set(event.affectedApiResources || []);
    if (event.stateSlug) {
      tags.add(`state_detail:${event.stateSlug}`);
      tags.add(`state_districts:${event.stateSlug}`);
      if (!event.districtSlug) {
        tags.add(`state:${event.stateSlug}`);
      }
    }
    if (event.stateSlug && event.districtSlug) {
      tags.add(`district:${event.stateSlug}:${event.districtSlug}`);
      tags.add(`district_detail:${event.stateSlug}:${event.districtSlug}`);
      tags.add(`district_places:${event.stateSlug}:${event.districtSlug}`);
    }
    for (const id of event.affectedPlaceIds || []) {
      tags.add(`place_id:${id}`);
    }
    for (const slug of event.affectedPlaceSlugs || []) {
      tags.add(`place_slug:${slug}`);
    }
    for (const accId of event.affectedAccommodationIds || []) {
      tags.add(`accommodation:${accId}`);
    }
    if ((event.affectedAccommodationIds || []).length > 0) {
      tags.add('accommodations_list');
    }
    return Array.from(tags);
  }

  consumePending() {
    if (!fs.existsSync(this.handoffDir)) {
      return {
        processedCount: 0,
        duplicateSkippedCount: 0,
        foreignDbSkippedCount: 0,
        rejectedCount: 0,
        invalidatedCacheEntries: 0
      };
    }

    const activeDb = this.resolveActiveDatabase();
    const checkpoint = this.loadCheckpoint();
    if (checkpoint._meta?.unreadable) {
      if (typeof this.cache?.setRecoveryDegraded === 'function') {
        this.cache.setRecoveryDegraded(true, checkpoint._meta.reason);
      } else if (typeof this.cache?.clear === 'function') {
        this.cache.clear({ markKilled: true });
      }
      throw new Error(`OUTBOX_CHECKPOINT_UNREADABLE: ${checkpoint._meta.reason}`);
    }
    let cacheResynchronized = false;
    if (checkpoint._meta?.corrupt) {
      if (typeof this.cache?.clear === 'function') {
        this.cache.clear({ markKilled: true });
        cacheResynchronized = true;
      }
    }

    const files = fs
      .readdirSync(this.handoffDir)
      .filter((f) => f.startsWith('ctdms-inv-') && f.endsWith('.json'))
      .sort();

    const validPending = [];
    let duplicateSkippedCount = 0;
    let foreignDbSkippedCount = 0;
    let rejectedCount = 0;
    let dirtyCheckpoint = Boolean(checkpoint._meta?.corrupt);

    for (const fileName of files) {
      const fullPath = path.join(this.handoffDir, fileName);
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      } catch (err) {
        if (!checkpoint.rejectedFiles[fileName]) {
          checkpoint.rejectedFiles[fileName] = `Malformed JSON: ${err.message}`;
          dirtyCheckpoint = true;
        }
        rejectedCount += 1;
        continue;
      }

      const validation = verifyHandoffEventIntegrity(parsed);
      if (!validation.valid) {
        if (!checkpoint.rejectedFiles[fileName]) {
          checkpoint.rejectedFiles[fileName] = validation.reason;
          dirtyCheckpoint = true;
        }
        rejectedCount += 1;
        continue;
      }

      if (checkpoint.processedEvents[parsed.eventId]) {
        duplicateSkippedCount += 1;
        continue;
      }

      if (parsed.targetDatabase !== activeDb) {
        if (!checkpoint.ignoredForeignDbEvents[parsed.eventId]) {
          checkpoint.ignoredForeignDbEvents[parsed.eventId] = `${parsed.targetDatabase}@${parsed.emittedAt || ''}`;
          dirtyCheckpoint = true;
        }
        foreignDbSkippedCount += 1;
        continue;
      }

      validPending.push({ fileName, event: parsed });
    }

    // Order out-of-order arrived files chronologically by (emittedAt, eventId)
    validPending.sort((a, b) => {
      const tCmp = String(a.event.emittedAt || '').localeCompare(String(b.event.emittedAt || ''));
      return tCmp !== 0 ? tCmp : a.event.eventId.localeCompare(b.event.eventId);
    });

    let processedCount = 0;
    let invalidatedCacheEntries = 0;

    for (const item of validPending) {
      const { event } = item;
      const tags = this.buildTagsFromEvent(event);
      invalidatedCacheEntries += this.cache.invalidateTags(tags);
      checkpoint.processedEvents[event.eventId] = event.emittedAt || new Date().toISOString();
      checkpoint.lastProcessedAt = new Date().toISOString();
      processedCount += 1;
      dirtyCheckpoint = true;
    }

    if (dirtyCheckpoint) {
      this.saveCheckpoint(checkpoint);
    }

    return {
      activeDatabase: activeDb,
      processedCount,
      duplicateSkippedCount,
      foreignDbSkippedCount,
      rejectedCount,
      invalidatedCacheEntries,
      cacheResynchronized
    };
  }

  #excludeIdFromRanges(ranges, targetId) {
    let matched = false;
    const next = [];
    for (const r of ranges) {
      if (targetId < r.startId || targetId > r.endId) {
        next.push(r);
        continue;
      }
      matched = true;
      if (r.startId < targetId) {
        next.push({ startId: r.startId, endId: targetId - 1, firstSeenMs: r.firstSeenMs });
      }
      if (targetId < r.endId) {
        next.push({ startId: targetId + 1, endId: r.endId, firstSeenMs: r.firstSeenMs });
      }
    }
    return { next, matched };
  }

  #mergeBoundedQueryRanges(ranges) {
    if (ranges.length === 0) return [];
    const sorted = [...ranges].sort((a, b) => a.startId - b.startId || a.endId - b.endId);
    const merged = [{ startId: sorted[0].startId, endId: sorted[0].endId }];
    for (let i = 1; i < sorted.length; i += 1) {
      const cur = sorted[i];
      const prev = merged[merged.length - 1];
      if (cur.startId <= prev.endId + 1) {
        prev.endId = Math.max(prev.endId, cur.endId);
      } else {
        merged.push({ startId: cur.startId, endId: cur.endId });
      }
    }
    return merged;
  }

  #coalesceOneClosestPair(ranges) {
    if (ranges.length < 2) return false;
    ranges.sort((a, b) => a.startId - b.startId);
    let bestIdx = 0;
    let smallestSpan = Infinity;
    for (let i = 0; i < ranges.length - 1; i += 1) {
      const gap = ranges[i + 1].startId - ranges[i].endId;
      if (gap < smallestSpan) {
        smallestSpan = gap;
        bestIdx = i;
      }
    }
    const left = ranges[bestIdx];
    const right = ranges[bestIdx + 1];
    ranges.splice(bestIdx, 2, {
      startId: left.startId,
      endId: Math.max(left.endId, right.endId),
      firstSeenMs: Math.max(left.firstSeenMs, right.firstSeenMs)
    });
    return true;
  }

  /**
   * Consumes committed durable MySQL outbox rows strictly read-only for the active DB boundary.
   * Implements Tier-1/Tier-2/Expiring final reconciliation, offline purged-history cache resync,
   * and all-or-nothing checkpoint advancement.
   */
  async consumePendingOutbox(poolOrConn) {
    if (!poolOrConn || typeof poolOrConn.query !== 'function') {
      return {
        outboxAvailable: false,
        processedCount: 0,
        reconciledLateCount: 0,
        duplicateSkippedCount: 0,
        foreignDbSkippedCount: 0,
        rejectedCount: 0,
        invalidatedCacheEntries: 0,
        historicalReplayComplete: false,
        cacheResynchronized: false,
        unrecoverableHistoricalEventsDetected: false
      };
    }

    const activeDb = this.resolveActiveDatabase();
    const nowMs = Date.now();
    const checkpoint = this.loadCheckpoint();

    if (checkpoint._meta?.unreadable) {
      this.recoveryState = 'DEGRADED';
      if (typeof this.cache?.setRecoveryDegraded === 'function') {
        this.cache.setRecoveryDegraded(true, checkpoint._meta.reason);
      } else if (typeof this.cache?.clear === 'function') {
        this.cache.clear({ markKilled: true });
      }
      throw new Error(`OUTBOX_CHECKPOINT_UNREADABLE: ${checkpoint._meta.reason}`);
    }

    let corruptCheckpointDetected = Boolean(checkpoint._meta?.corrupt);
    let cacheResynchronized = false;
    let resyncReason = null;
    let unrecoverableHistoricalEventsDetected = false;
    let unrecoverableGapRange = null;
    let historicalReplayComplete = true;
    let expiredUnresolvedGapRetiredCount = 0;

    // Seed local working state from checkpoint once cleanly unless explicitly overridden by caller.
    let baseLastOutboxId = this.lastOutboxId;
    let baseHot = this.pendingGapRanges;
    let baseLate = this.lateGapRanges;
    let baseExpiring = this.expiringGapRanges;
    let baseRecCur = this.reconcileCursor;
    let baseExpCur = this.expiringCursor;
    let baseLastPollAtMs = this.lastPollAtMs;

    if (corruptCheckpointDetected) {
      if (typeof this.cache?.clear === 'function') {
        this.cache.clear({ markKilled: true });
      }
      cacheResynchronized = true;
      resyncReason = checkpoint._meta?.reason || 'CORRUPT_CHECKPOINT';
      baseLastOutboxId = 0;
      baseHot = [];
      baseLate = [];
      baseExpiring = [];
      baseRecCur = 0;
      baseExpCur = 0;
      baseLastPollAtMs = null;
    } else if (!this.#checkpointHydrated && this.resumeFromCheckpoint) {
      if (!checkpoint._meta?.exists && this.lastOutboxId === 0 && (this.cache?.getStats?.()?.size || 0) > 0) {
        if (typeof this.cache?.clear === 'function') {
          this.cache.clear({ markKilled: true });
        }
        cacheResynchronized = true;
        resyncReason = 'MISSING_CHECKPOINT_ON_WARM_CACHE';
      }
      if (this.lastOutboxId === 0 && checkpoint.lastOutboxId > 0) {
        baseLastOutboxId = checkpoint.lastOutboxId;
      }
      if (baseHot.length === 0 && (checkpoint.pendingGapRanges || []).length > 0) {
        baseHot = checkpoint.pendingGapRanges;
      }
      if (baseLate.length === 0 && (checkpoint.lateGapRanges || []).length > 0) {
        baseLate = checkpoint.lateGapRanges;
      }
      if (baseExpiring.length === 0 && (checkpoint.expiringGapRanges || []).length > 0) {
        baseExpiring = checkpoint.expiringGapRanges;
      }
      if (baseRecCur === 0 && checkpoint.reconcileCursor > 0) {
        baseRecCur = checkpoint.reconcileCursor;
      }
      if (baseExpCur === 0 && checkpoint.expiringCursor > 0) {
        baseExpCur = checkpoint.expiringCursor;
      }
      if (baseLastPollAtMs === null && checkpoint.lastPollAtMs !== null) {
        baseLastPollAtMs = checkpoint.lastPollAtMs;
      }
    }

    try {
      // Check DB bounds (strictly SELECT-only) when real mysql2 or bounds-aware pool is used
      let dbBounds = null;
      if (typeof poolOrConn.execute === 'function' || poolOrConn.supportsBoundsProbe === true) {
        try {
          const [bRows] = await poolOrConn.query(
            `SELECT COALESCE(MIN(id), 0) AS minId, COALESCE(MAX(id), 0) AS maxId
               FROM cache_invalidation_outbox
              WHERE target_database = ?`,
            [activeDb]
          );
          if (bRows?.[0] && Object.prototype.hasOwnProperty.call(bRows[0], 'minId')) {
            dbBounds = { minId: Number(bRows[0].minId) || 0, maxId: Number(bRows[0].maxId) || 0 };
          }
        } catch (err) {
          if (err?.code === 'ER_NO_SUCH_TABLE' || err?.code === 'ER_TABLEACCESS_DENIED_ERROR') {
            return {
              outboxAvailable: false,
              processedCount: 0,
              reconciledLateCount: 0,
              duplicateSkippedCount: 0,
              foreignDbSkippedCount: 0,
              rejectedCount: 0,
              invalidatedCacheEntries: 0,
              historicalReplayComplete: false,
              cacheResynchronized,
              unrecoverableHistoricalEventsDetected: false
            };
          }
          throw err;
        }
      }

      // Detect offline beyond retention or pruned unrecoverable outbox history
      const offlineTooLong = baseLastPollAtMs !== null && (nowMs - baseLastPollAtMs) > this.lateGapRetentionMs;
      if (baseLastOutboxId > 0 && dbBounds) {
        if (dbBounds.minId > baseLastOutboxId + 1) {
          unrecoverableHistoricalEventsDetected = true;
          historicalReplayComplete = false;
          unrecoverableGapRange = { startId: baseLastOutboxId + 1, endId: dbBounds.minId - 1 };
          if (typeof this.cache?.clear === 'function') {
            this.cache.clear({ markKilled: true });
          }
          cacheResynchronized = true;
          resyncReason = 'UNRECOVERABLE_EXPIRED_HISTORY_PRUNED';
          baseLastOutboxId = dbBounds.minId - 1;
        } else if (offlineTooLong && dbBounds.minId === 0 && dbBounds.maxId === 0) {
          unrecoverableHistoricalEventsDetected = true;
          historicalReplayComplete = false;
          unrecoverableGapRange = { startId: baseLastOutboxId + 1, endId: null };
          if (typeof this.cache?.clear === 'function') {
            this.cache.clear({ markKilled: true });
          }
          cacheResynchronized = true;
          resyncReason = 'OFFLINE_BEYOND_RETENTION_EMPTY_LOG';
        }
      } else if (offlineTooLong) {
        if (typeof this.cache?.clear === 'function') {
          this.cache.clear({ markKilled: true });
        }
        cacheResynchronized = true;
        resyncReason = resyncReason || 'OFFLINE_BEYOND_LATE_GAP_RETENTION';
      }

      const prevSignature = JSON.stringify([baseHot, baseLate, baseExpiring]);
      const clampValid = (r) => ({
        startId: Number(r.startId) || 0,
        endId: Math.min(Number(r.endId) || 0, baseLastOutboxId),
        firstSeenMs: Number(r.firstSeenMs) || nowMs
      });

      const workingHotRanges = [];
      const workingLateRanges = [];
      const workingExpiringRanges = [];

      const pushPrunedRange = (arr, rawR, alreadyExpiring = false) => {
        const r = clampValid(rawR);
        if (r.startId <= 0 || r.startId > r.endId || r.endId > baseLastOutboxId) return;
        if (unrecoverableHistoricalEventsDetected && dbBounds?.minId > 0 && r.endId < dbBounds.minId) {
          return;
        }
        const effectiveStart = unrecoverableHistoricalEventsDetected && dbBounds?.minId > 0
          ? Math.max(r.startId, dbBounds.minId)
          : r.startId;
        if (effectiveStart > r.endId) return;
        const normalized = { startId: effectiveStart, endId: r.endId, firstSeenMs: r.firstSeenMs };
        const ageMs = nowMs - normalized.firstSeenMs;
        if (alreadyExpiring || ageMs > this.lateGapRetentionMs) {
          workingExpiringRanges.push(normalized);
        } else if (ageMs > this.gapRetentionMs) {
          workingLateRanges.push(normalized);
        } else {
          workingHotRanges.push(normalized);
        }
      };

      for (const rawR of [...baseHot, ...baseLate]) {
        pushPrunedRange(null, rawR, false);
      }
      for (const rawE of baseExpiring) {
        pushPrunedRange(null, rawE, true);
      }

      // Build bounded gap + expiring slice WITHOUT ever allowing forward traffic or round-robin to starve expiring ranges
      let expiringSlice = [];
      let nextExpCursor = 0;
      if (workingExpiringRanges.length > 0) {
        const nExp = workingExpiringRanges.length;
        const startIdx = baseExpCur % nExp;
        const count = Math.min(this.reconcileMaxRangesPerPoll, nExp);
        for (let k = 0; k < count; k += 1) {
          expiringSlice.push(workingExpiringRanges[(startIdx + k) % nExp]);
        }
        nextExpCursor = (startIdx + count) % nExp;
      }

      let lateSlice = [];
      let nextReconcileCursor = 0;
      if (workingLateRanges.length > 0) {
        const nLate = workingLateRanges.length;
        const startIdx = baseRecCur % nLate;
        const count = Math.min(this.reconcileMaxRangesPerPoll, nLate);
        for (let k = 0; k < count; k += 1) {
          lateSlice.push(workingLateRanges[(startIdx + k) % nLate]);
        }
        nextReconcileCursor = (startIdx + count) % nLate;
      }

      const combinedGapQueryRanges = this.#mergeBoundedQueryRanges([
        ...expiringSlice,
        ...workingHotRanges,
        ...lateSlice
      ]);

      let processedCount = 0;
      let reconciledLateCount = 0;
      let duplicateSkippedCount = 0;
      let foreignDbSkippedCount = 0;
      let rejectedCount = 0;
      let invalidatedCacheEntries = 0;
      let dirtyCheckpoint = corruptCheckpointDetected;

      let cursorHighWater = baseLastOutboxId;
      let nextHot = workingHotRanges.map((r) => ({ ...r }));
      let nextLate = workingLateRanges.map((r) => ({ ...r }));
      let nextExpiring = workingExpiringRanges.map((r) => ({ ...r }));

      const processRow = (row, { isReconciledGap = false } = {}) => {
        const rowId = Number(row.id) || 0;
        let hitLateOrExp = isReconciledGap;
        if (rowId > 0) {
          const hotEx = this.#excludeIdFromRanges(nextHot, rowId);
          nextHot = hotEx.next;
          const lateEx = this.#excludeIdFromRanges(nextLate, rowId);
          nextLate = lateEx.next;
          const expEx = this.#excludeIdFromRanges(nextExpiring, rowId);
          nextExpiring = expEx.next;
          if (lateEx.matched || expEx.matched) {
            hitLateOrExp = true;
          }
        }

        let parsed;
        try {
          parsed = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
        } catch (parseErr) {
          const key = `outbox:${row.id}`;
          if (!checkpoint.rejectedFiles[key]) {
            checkpoint.rejectedFiles[key] = `Malformed outbox JSON: ${parseErr.message}`;
            dirtyCheckpoint = true;
          }
          rejectedCount += 1;
          return;
        }

        const validation = verifyHandoffEventIntegrity(parsed);
        if (!validation.valid) {
          const key = `outbox:${row.id}`;
          if (!checkpoint.rejectedFiles[key]) {
            checkpoint.rejectedFiles[key] = validation.reason;
            dirtyCheckpoint = true;
          }
          rejectedCount += 1;
          return;
        }

        if (row.target_database !== activeDb || parsed.targetDatabase !== activeDb) {
          if (!checkpoint.ignoredForeignDbEvents[parsed.eventId]) {
            checkpoint.ignoredForeignDbEvents[parsed.eventId] = `${row.target_database}@${parsed.emittedAt || ''}`;
            dirtyCheckpoint = true;
          }
          foreignDbSkippedCount += 1;
          return;
        }

        if (checkpoint.processedEvents[parsed.eventId]) {
          duplicateSkippedCount += 1;
          return;
        }

        const tags = this.buildTagsFromEvent(parsed);
        // Perform cache invalidation FIRST so failed invalidation never marks processedEvents cleanly
        invalidatedCacheEntries += this.cache.invalidateTags(tags);
        checkpoint.processedEvents[parsed.eventId] = parsed.emittedAt || new Date().toISOString();
        checkpoint.lastProcessedAt = new Date().toISOString();
        processedCount += 1;
        if (hitLateOrExp) reconciledLateCount += 1;
        dirtyCheckpoint = true;
      };

      // Query 1: Bounded Gap & Final Expiring Range Reconciliation (never starved by forward traffic)
      if (combinedGapQueryRanges.length > 0) {
        const clauses = combinedGapQueryRanges.map(() => '(id BETWEEN ? AND ?)').join(' OR ');
        const params = [];
        for (const r of combinedGapQueryRanges) {
          params.push(r.startId, r.endId);
        }
        params.push(this.queryLimit);

        let gapRows;
        try {
          [gapRows] = await poolOrConn.query(
            `SELECT id, event_id, target_database, payload_json, delivery_status, created_at
               FROM cache_invalidation_outbox
              WHERE (${clauses})
                AND delivery_status IN ('pending', 'published', 'acknowledged')
              ORDER BY id ASC
              LIMIT ?`,
            params
          );
        } catch (err) {
          if (err?.code === 'ER_NO_SUCH_TABLE' || err?.code === 'ER_TABLEACCESS_DENIED_ERROR') {
            return {
              outboxAvailable: false,
              processedCount: 0,
              reconciledLateCount: 0,
              duplicateSkippedCount: 0,
              foreignDbSkippedCount: 0,
              rejectedCount: 0,
              invalidatedCacheEntries: 0,
              historicalReplayComplete: false,
              cacheResynchronized,
              unrecoverableHistoricalEventsDetected
            };
          }
          throw err;
        }

        const list = Array.isArray(gapRows) ? gapRows : [];
        const gapTruncated = list.length >= this.queryLimit;
        const maxGapReturnedId = list.length > 0 ? Math.max(...list.map((r) => Number(r.id) || 0)) : 0;

        for (const row of list) {
          const rid = Number(row.id) || 0;
          // Guard if dumb mock returns high-water rows (> baseLastOutboxId) in Query 1
          if (rid > baseLastOutboxId && combinedGapQueryRanges.every((rg) => rid > rg.endId)) {
            continue;
          }
          processRow(row, { isReconciledGap: true });
        }

        if (gapTruncated) {
          // Do not advance reconcileCursor on truncated LIMIT pass; preserve partially scanned ranges cleanly
          nextReconcileCursor = baseRecCur % Math.max(workingLateRanges.length, 1);
          nextExpCursor = baseExpCur % Math.max(workingExpiringRanges.length, 1);
        }

        // Only retire expiring ranges that actually received a complete non-truncated final scan
        if (expiringSlice.length > 0) {
          const retiredRanges = [];
          for (const expR of expiringSlice) {
            const fullyCovered = !gapTruncated || expR.endId <= maxGapReturnedId;
            if (!fullyCovered) continue;

            // Check if any unresolved IDs remain inside this range after the complete final scan
            const remainingPartial = nextExpiring.filter((cur) => !(cur.endId < expR.startId || cur.startId > expR.endId));
            if (remainingPartial.length > 0) {
              expiredUnresolvedGapRetiredCount += 1;
            }
            // Remove covered span from nextExpiring
            const filtered = [];
            for (const cur of nextExpiring) {
              if (cur.endId < expR.startId || cur.startId > expR.endId) {
                filtered.push(cur);
              } else {
                if (cur.startId < expR.startId) {
                  filtered.push({ startId: cur.startId, endId: expR.startId - 1, firstSeenMs: cur.firstSeenMs });
                }
                if (cur.endId > expR.endId) {
                  filtered.push({ startId: expR.endId + 1, endId: cur.endId, firstSeenMs: cur.firstSeenMs });
                }
              }
            }
            nextExpiring = filtered;
            retiredRanges.push(expR);
          }
          if (expiredUnresolvedGapRetiredCount > 0) {
            if (typeof this.cache?.clear === 'function') {
              this.cache.clear({ markKilled: true });
            }
            cacheResynchronized = true;
            resyncReason = resyncReason || 'EXPIRED_UNRESOLVED_GAP_RETIRED_RESYNC';
          }
          if (retiredRanges.length > 0) {
            nextExpCursor = 0;
          }
        }
      }

      // Query 2: Bounded Forward High-Water Query (independent LIMIT budget)
      let fwdRows;
      try {
        [fwdRows] = await poolOrConn.query(
          `SELECT id, event_id, target_database, payload_json, delivery_status, created_at
             FROM cache_invalidation_outbox
            WHERE id > ?
              AND delivery_status IN ('pending', 'published', 'acknowledged')
            ORDER BY id ASC
            LIMIT ?`,
          [cursorHighWater, this.queryLimit]
        );
      } catch (err) {
        if (err?.code === 'ER_NO_SUCH_TABLE' || err?.code === 'ER_TABLEACCESS_DENIED_ERROR') {
          return {
            outboxAvailable: false,
            processedCount: 0,
            reconciledLateCount: 0,
            duplicateSkippedCount: 0,
            foreignDbSkippedCount: 0,
            rejectedCount: 0,
            invalidatedCacheEntries: 0,
            historicalReplayComplete: false,
            cacheResynchronized,
            unrecoverableHistoricalEventsDetected
          };
        }
        throw err;
      }

      const fwdList = Array.isArray(fwdRows) ? fwdRows : [];
      for (const row of fwdList) {
        const rowId = Number(row.id) || 0;
        if (rowId <= cursorHighWater) continue;
        if (cursorHighWater > 0 && rowId > cursorHighWater + 1) {
          nextHot.push({ startId: cursorHighWater + 1, endId: rowId - 1, firstSeenMs: nowMs });
        }
        cursorHighWater = Math.max(cursorHighWater, rowId);
        processRow(row, { isReconciledGap: false });
      }

      // Bound total tracked ranges across all 3 tiers <= MAX_TRACKED_GAPS without dropping coverage
      nextHot.sort((a, b) => a.startId - b.startId);
      nextLate.sort((a, b) => a.startId - b.startId);
      nextExpiring.sort((a, b) => a.startId - b.startId);
      while (nextHot.length + nextLate.length + nextExpiring.length > MAX_TRACKED_GAPS) {
        if (nextLate.length >= 2) {
          this.#coalesceOneClosestPair(nextLate);
        } else if (nextHot.length >= 2) {
          this.#coalesceOneClosestPair(nextHot);
        } else if (nextExpiring.length >= 2) {
          this.#coalesceOneClosestPair(nextExpiring);
        } else {
          break;
        }
      }

      const finalRecCursor = nextLate.length > 0 ? nextReconcileCursor % nextLate.length : 0;
      const finalExpCursor = nextExpiring.length > 0 ? nextExpCursor % nextExpiring.length : 0;
      const nextSignature = JSON.stringify([nextHot, nextLate, nextExpiring]);
      const metaChanged =
        nextSignature !== prevSignature ||
        cursorHighWater !== baseLastOutboxId ||
        finalRecCursor !== baseRecCur ||
        finalExpCursor !== baseExpCur ||
        baseLastPollAtMs === null ||
        dirtyCheckpoint;

      if (metaChanged) {
        checkpoint.lastOutboxId = cursorHighWater;
        checkpoint.lastPollAtMs = nowMs;
        checkpoint.pendingGapRanges = nextHot;
        checkpoint.lateGapRanges = nextLate;
        checkpoint.expiringGapRanges = nextExpiring;
        checkpoint.reconcileCursor = finalRecCursor;
        checkpoint.expiringCursor = finalExpCursor;
        this.saveCheckpoint(checkpoint);
      }

      // Commit in-memory cursor and ranges STRICTLY after saveCheckpoint succeeds
      this.lastOutboxId = Math.max(this.lastOutboxId, cursorHighWater);
      this.pendingGapRanges = nextHot;
      this.lateGapRanges = nextLate;
      this.expiringGapRanges = nextExpiring;
      this.reconcileCursor = finalRecCursor;
      this.expiringCursor = finalExpCursor;
      this.lastPollAtMs = nowMs;
      this.#checkpointHydrated = true;
      this.recoveryState = unrecoverableHistoricalEventsDetected ? 'RESYNC_REQUIRED' : 'HEALTHY';

      if (typeof this.cache?.setRecoveryDegraded === 'function') {
        this.cache.setRecoveryDegraded(false);
      }

      return {
        outboxAvailable: true,
        activeDatabase: activeDb,
        processedCount,
        reconciledLateCount,
        duplicateSkippedCount,
        foreignDbSkippedCount,
        rejectedCount,
        invalidatedCacheEntries,
        expiredUnresolvedGapRetiredCount,
        historicalReplayComplete,
        unrecoverableHistoricalEventsDetected,
        unrecoverableGapRange,
        cacheResynchronized,
        resyncReason,
        corruptCheckpointDetected,
        eventDeliveryOutcome: unrecoverableHistoricalEventsDetected
          ? 'HISTORICAL_REPLAY_UNRECOVERABLE_RESYNCED'
          : processedCount > 0
            ? 'REPLAYED'
            : 'NO_NEW_EVENTS'
      };
    } catch (err) {
      this.recoveryState = 'DEGRADED';
      if (typeof this.cache?.setRecoveryDegraded === 'function') {
        this.cache.setRecoveryDegraded(true, err.message);
      } else if (typeof this.cache?.clear === 'function') {
        this.cache.clear({ markKilled: true });
      }
      throw err;
    }
  }

  async consumeAllPending(poolOrConn = null) {
    const fileStats = this.consumePending();
    const outboxStats = await this.consumePendingOutbox(poolOrConn);
    return {
      fileStats,
      outboxStats,
      processedCount: fileStats.processedCount + outboxStats.processedCount,
      invalidatedCacheEntries: fileStats.invalidatedCacheEntries + outboxStats.invalidatedCacheEntries
    };
  }

  startPolling(intervalMs = 2000, { poolGetter = null } = {}) {
    if (this.pollTimer) return;
    const safeMs = parseStrictConsumerInt(intervalMs, null, 'pollIntervalMs', 2000, 50, 3_600_000);
    this.pollTimer = setInterval(async () => {
      try {
        const pool = typeof poolGetter === 'function' ? poolGetter() : null;
        await this.consumeAllPending(pool);
      } catch (err) {
        console.warn('[CTDMS Invalidation Consumer] Poll error:', err.message);
      }
    }, safeMs);
    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref();
    }
  }

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

export const invalidationConsumer = new CtdmsInvalidationConsumer();

export default invalidationConsumer;
