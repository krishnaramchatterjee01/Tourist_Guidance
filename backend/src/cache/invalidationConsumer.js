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
const MAX_TRACKED_GAPS = 200;
const DEFAULT_RECONCILE_RANGES_PER_POLL = 10;

export { verifyHandoffEventIntegrity };

export class CtdmsInvalidationConsumer {
  constructor(options = {}) {
    this.handoffDir = options.handoffDir || process.env.CTDMS_INVALIDATION_DIR || path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff');
    const rawConsumerId = options.consumerId || process.env.CTDMS_CONSUMER_ID || '';
    const safeConsumerId = String(rawConsumerId).replace(/[^a-zA-Z0-9._-]/g, '');
    const defaultCheckpointName = safeConsumerId ? `consumer-checkpoint-${safeConsumerId}.json` : 'consumer-checkpoint.json';
    this.checkpointFile = options.checkpointFile || path.join(this.handoffDir, defaultCheckpointName);
    this.cache = options.cache || readCache;
    this.targetDatabase = options.targetDatabase || null;
    this.maxProcessedHistory = Math.max(parseInt(options.maxProcessedHistory ?? DEFAULT_MAX_HISTORY, 10) || DEFAULT_MAX_HISTORY, 10);
    this.pollTimer = null;
    this.lastOutboxId = 0;
    this.pendingGapRanges = [];
    this.lateGapRanges = [];
    this.reconcileCursor = 0;

    const parsedRetention = parseInt(options.gapRetentionMs ?? process.env.CTDMS_OUTBOX_GAP_RETENTION_MS ?? DEFAULT_GAP_RETENTION_MS, 10);
    this.gapRetentionMs = Number.isFinite(parsedRetention) && parsedRetention >= 0 ? parsedRetention : DEFAULT_GAP_RETENTION_MS;

    const parsedLateRetention = parseInt(
      options.lateGapRetentionMs ?? process.env.CTDMS_OUTBOX_LATE_GAP_RETENTION_MS ?? DEFAULT_LATE_GAP_RETENTION_MS,
      10
    );
    this.lateGapRetentionMs = Number.isFinite(parsedLateRetention) && parsedLateRetention >= this.gapRetentionMs
      ? parsedLateRetention
      : Math.max(DEFAULT_LATE_GAP_RETENTION_MS, this.gapRetentionMs);

    const parsedRangesPerPoll = parseInt(
      options.reconcileMaxRangesPerPoll ?? process.env.CTDMS_RECONCILE_RANGES_PER_POLL ?? DEFAULT_RECONCILE_RANGES_PER_POLL,
      10
    );
    this.reconcileMaxRangesPerPoll = Number.isFinite(parsedRangesPerPoll) && parsedRangesPerPoll >= 1
      ? Math.min(parsedRangesPerPoll, 50)
      : DEFAULT_RECONCILE_RANGES_PER_POLL;

    const consumerRef = this;
    this.pendingGapIds = {
      has: (id) => (
        consumerRef.pendingGapRanges.some((r) => id >= r.startId && id <= r.endId) ||
        consumerRef.lateGapRanges.some((r) => id >= r.startId && id <= r.endId)
      ),
      get size() {
        return consumerRef.pendingGapRanges.length + consumerRef.lateGapRanges.length;
      }
    };
  }

  resolveActiveDatabase() {
    return this.targetDatabase || process.env.DB_NAME || env.DB_NAME;
  }

  loadCheckpoint() {
    if (!fs.existsSync(this.checkpointFile)) {
      return {
        version: '1.0.0',
        lastProcessedAt: null,
        processedEvents: {},
        ignoredForeignDbEvents: {},
        rejectedFiles: {},
        pendingGapRanges: [],
        lateGapRanges: [],
        reconcileCursor: 0
      };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.checkpointFile, 'utf8'));
      return {
        version: '1.0.0',
        lastProcessedAt: parsed.lastProcessedAt || null,
        processedEvents: parsed.processedEvents && typeof parsed.processedEvents === 'object' ? parsed.processedEvents : {},
        ignoredForeignDbEvents: parsed.ignoredForeignDbEvents && typeof parsed.ignoredForeignDbEvents === 'object' ? parsed.ignoredForeignDbEvents : {},
        rejectedFiles: parsed.rejectedFiles && typeof parsed.rejectedFiles === 'object' ? parsed.rejectedFiles : {},
        pendingGapRanges: Array.isArray(parsed.pendingGapRanges) ? parsed.pendingGapRanges : [],
        lateGapRanges: Array.isArray(parsed.lateGapRanges) ? parsed.lateGapRanges : [],
        reconcileCursor: Number.isInteger(parsed.reconcileCursor) && parsed.reconcileCursor >= 0 ? parsed.reconcileCursor : 0
      };
    } catch {
      return {
        version: '1.0.0',
        lastProcessedAt: null,
        processedEvents: {},
        ignoredForeignDbEvents: {},
        rejectedFiles: { _corruptedCheckpointReset: new Date().toISOString() },
        pendingGapRanges: [],
        lateGapRanges: [],
        reconcileCursor: 0
      };
    }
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
      processedEvents: this.#pruneRecordMap(state.processedEvents),
      ignoredForeignDbEvents: this.#pruneRecordMap(state.ignoredForeignDbEvents),
      rejectedFiles: this.#pruneRecordMap(state.rejectedFiles),
      ...(Array.isArray(state.pendingGapRanges) ? { pendingGapRanges: state.pendingGapRanges.slice(0, MAX_TRACKED_GAPS) } : {}),
      ...(Array.isArray(state.lateGapRanges) ? { lateGapRanges: state.lateGapRanges.slice(0, MAX_TRACKED_GAPS) } : {}),
      ...(Number.isInteger(state.reconcileCursor) ? { reconcileCursor: state.reconcileCursor } : {})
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
    const files = fs
      .readdirSync(this.handoffDir)
      .filter((f) => f.startsWith('ctdms-inv-') && f.endsWith('.json'))
      .sort();

    const validPending = [];
    let duplicateSkippedCount = 0;
    let foreignDbSkippedCount = 0;
    let rejectedCount = 0;
    let dirtyCheckpoint = false;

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
      invalidatedCacheEntries
    };
  }

  /**
   * Consumes committed durable MySQL outbox rows strictly read-only for the active DB boundary.
   */
  async consumePendingOutbox(poolOrConn) {
    if (!poolOrConn || typeof poolOrConn.query !== 'function') {
      return {
        outboxAvailable: false,
        processedCount: 0,
        duplicateSkippedCount: 0,
        foreignDbSkippedCount: 0,
        rejectedCount: 0,
        invalidatedCacheEntries: 0
      };
    }

    const activeDb = this.resolveActiveDatabase();
    const nowMs = Date.now();
    const prevSignature = JSON.stringify([this.pendingGapRanges, this.lateGapRanges]);

    // Partition existing unresolved ranges into Tier 1 (hot <= gapRetentionMs) and Tier 2 (late <= lateGapRetentionMs)
    const activeHotRanges = [];
    const activeLateRanges = [];
    const clampValid = (r) => ({
      startId: Number(r.startId) || 0,
      endId: Math.min(Number(r.endId) || 0, this.lastOutboxId),
      firstSeenMs: Number(r.firstSeenMs) || nowMs
    });

    for (const rawR of [...this.pendingGapRanges, ...this.lateGapRanges]) {
      const r = clampValid(rawR);
      if (r.startId <= 0 || r.startId > r.endId || r.endId > this.lastOutboxId) continue;
      const ageMs = nowMs - r.firstSeenMs;
      if (ageMs <= this.gapRetentionMs) {
        activeHotRanges.push(r);
      } else if (ageMs <= this.lateGapRetentionMs) {
        activeLateRanges.push(r);
      }
      // Older than lateGapRetentionMs (7 days default, past outbox expires_at) retires cleanly.
    }

    // Bounded round-robin slice over Tier 2 late-commit ranges so every aging gap is polled fairly with O(batch) cost.
    let lateSlice = [];
    let nextReconcileCursor = 0;
    if (activeLateRanges.length > 0) {
      const nLate = activeLateRanges.length;
      const startIdx = this.reconcileCursor % nLate;
      const count = Math.min(this.reconcileMaxRangesPerPoll, nLate);
      for (let k = 0; k < count; k += 1) {
        lateSlice.push(activeLateRanges[(startIdx + k) % nLate]);
      }
      nextReconcileCursor = (startIdx + count) % nLate;
    }

    const combinedQueryRanges = [...activeHotRanges, ...lateSlice];
    const rangeClauses = combinedQueryRanges.map(() => '(id BETWEEN ? AND ?)').join(' OR ');
    const idCondition = combinedQueryRanges.length > 0
      ? `(id > ? OR ${rangeClauses})`
      : 'id > ?';
    const queryParams = [this.lastOutboxId];
    for (const r of combinedQueryRanges) {
      queryParams.push(r.startId, r.endId);
    }

    let rows;
    try {
      [rows] = await poolOrConn.query(
        `SELECT id, event_id, target_database, payload_json, delivery_status, created_at
           FROM cache_invalidation_outbox
          WHERE ${idCondition}
            AND delivery_status IN ('pending', 'published', 'acknowledged')
          ORDER BY id ASC
          LIMIT 200`,
        queryParams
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
          invalidatedCacheEntries: 0
        };
      }
      throw err;
    }

    const checkpoint = this.loadCheckpoint();
    let processedCount = 0;
    let reconciledLateCount = 0;
    let duplicateSkippedCount = 0;
    let foreignDbSkippedCount = 0;
    let rejectedCount = 0;
    let invalidatedCacheEntries = 0;
    let dirtyCheckpoint = false;
    let cursorHighWater = this.lastOutboxId;
    let workingHotRanges = activeHotRanges.map((r) => ({ ...r }));
    let workingLateRanges = activeLateRanges.map((r) => ({ ...r }));

    const excludeIdFromRanges = (ranges, targetId) => {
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
    };

    for (const row of rows) {
      const rowId = Number(row.id) || 0;
      let hitLateRange = false;
      if (rowId > 0) {
        const hotEx = excludeIdFromRanges(workingHotRanges, rowId);
        workingHotRanges = hotEx.next;
        const lateEx = excludeIdFromRanges(workingLateRanges, rowId);
        workingLateRanges = lateEx.next;
        hitLateRange = lateEx.matched;

        if (cursorHighWater > 0 && rowId > cursorHighWater + 1) {
          workingHotRanges.push({ startId: cursorHighWater + 1, endId: rowId - 1, firstSeenMs: nowMs });
        }
        cursorHighWater = Math.max(cursorHighWater, rowId);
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
        continue;
      }

      const validation = verifyHandoffEventIntegrity(parsed);
      if (!validation.valid) {
        const key = `outbox:${row.id}`;
        if (!checkpoint.rejectedFiles[key]) {
          checkpoint.rejectedFiles[key] = validation.reason;
          dirtyCheckpoint = true;
        }
        rejectedCount += 1;
        continue;
      }

      if (row.target_database !== activeDb || parsed.targetDatabase !== activeDb) {
        if (!checkpoint.ignoredForeignDbEvents[parsed.eventId]) {
          checkpoint.ignoredForeignDbEvents[parsed.eventId] = `${row.target_database}@${parsed.emittedAt || ''}`;
          dirtyCheckpoint = true;
        }
        foreignDbSkippedCount += 1;
        continue;
      }

      if (checkpoint.processedEvents[parsed.eventId]) {
        duplicateSkippedCount += 1;
        continue;
      }

      const tags = this.buildTagsFromEvent(parsed);
      invalidatedCacheEntries += this.cache.invalidateTags(tags);
      checkpoint.processedEvents[parsed.eventId] = parsed.emittedAt || new Date().toISOString();
      checkpoint.lastProcessedAt = new Date().toISOString();
      processedCount += 1;
      if (hitLateRange) reconciledLateCount += 1;
      dirtyCheckpoint = true;
    }

    const coalesceOneClosestPair = (ranges) => {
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
    };

    workingHotRanges.sort((a, b) => a.startId - b.startId);
    workingLateRanges.sort((a, b) => a.startId - b.startId);
    while (workingHotRanges.length + workingLateRanges.length > MAX_TRACKED_GAPS) {
      if (workingLateRanges.length >= 2) {
        coalesceOneClosestPair(workingLateRanges);
      } else if (workingHotRanges.length >= 2) {
        coalesceOneClosestPair(workingHotRanges);
      } else {
        break;
      }
    }

    const nextSignature = JSON.stringify([workingHotRanges, workingLateRanges]);
    if (nextSignature !== prevSignature) {
      checkpoint.pendingGapRanges = workingHotRanges;
      checkpoint.lateGapRanges = workingLateRanges;
      checkpoint.reconcileCursor = workingLateRanges.length > 0 ? nextReconcileCursor : 0;
      dirtyCheckpoint = true;
    }

    if (dirtyCheckpoint) {
      this.saveCheckpoint(checkpoint);
    }

    this.pendingGapRanges = workingHotRanges;
    this.lateGapRanges = workingLateRanges;
    this.reconcileCursor = workingLateRanges.length > 0 ? nextReconcileCursor : 0;
    this.lastOutboxId = Math.max(this.lastOutboxId, cursorHighWater);

    return {
      outboxAvailable: true,
      activeDatabase: activeDb,
      processedCount,
      reconciledLateCount,
      duplicateSkippedCount,
      foreignDbSkippedCount,
      rejectedCount,
      invalidatedCacheEntries
    };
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
    const safeMs = Math.max(parseInt(intervalMs, 10) || 2000, 250);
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
