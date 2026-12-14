import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { DEFAULT_ARTIFACT_DIR, writeJsonAtomic } from '../ctdms/snapshotBackup.js';
import { INVALIDATION_CONTRACT_VERSION } from '../ctdms/cacheInvalidationHandoff.js';
import readCache from './readCache.js';

const DEFAULT_MAX_HISTORY = 500;

export function verifyHandoffEventIntegrity(event) {
  if (!event || typeof event !== 'object') {
    return { valid: false, reason: 'Event payload must be a non-null JSON object' };
  }
  if (event.contractVersion !== INVALIDATION_CONTRACT_VERSION) {
    return { valid: false, reason: `Unsupported contractVersion '${event.contractVersion}'` };
  }
  if (!event.eventId || typeof event.eventId !== 'string' || !event.eventId.startsWith('ctdms-inv-')) {
    return { valid: false, reason: 'Invalid or missing eventId' };
  }
  if (!event.targetDatabase || typeof event.targetDatabase !== 'string') {
    return { valid: false, reason: 'Missing targetDatabase' };
  }
  if (!event.stateSlug) {
    return { valid: false, reason: 'Missing stateSlug' };
  }
  if (!Array.isArray(event.affectedApiResources)) {
    return { valid: false, reason: 'affectedApiResources must be an array' };
  }

  const eventCore = {
    contractVersion: event.contractVersion,
    targetDatabase: event.targetDatabase,
    planHash: event.planHash,
    stateId: event.stateId,
    stateSlug: event.stateSlug,
    districtId: event.districtId,
    districtSlug: event.districtSlug,
    affectedPlaceIds: Array.isArray(event.affectedPlaceIds) ? event.affectedPlaceIds : [],
    affectedPlaceSlugs: Array.isArray(event.affectedPlaceSlugs) ? event.affectedPlaceSlugs : [],
    affectedAccommodationIds: Array.isArray(event.affectedAccommodationIds) ? event.affectedAccommodationIds : [],
    affectedApiResources: event.affectedApiResources
  };
  if (event.operationId) {
    eventCore.operationId = String(event.operationId);
    eventCore.operationType = event.operationType || 'ctdms_apply';
  }

  const expectedDigest = crypto.createHash('sha256').update(JSON.stringify(eventCore)).digest('hex');
  if (event.eventDigest !== expectedDigest || event.eventId !== `ctdms-inv-${expectedDigest.slice(0, 16)}`) {
    return { valid: false, reason: 'Event digest verification failed (integrity mismatch)' };
  }

  return { valid: true };
}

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
        rejectedFiles: {}
      };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.checkpointFile, 'utf8'));
      return {
        version: '1.0.0',
        lastProcessedAt: parsed.lastProcessedAt || null,
        processedEvents: parsed.processedEvents && typeof parsed.processedEvents === 'object' ? parsed.processedEvents : {},
        ignoredForeignDbEvents: parsed.ignoredForeignDbEvents && typeof parsed.ignoredForeignDbEvents === 'object' ? parsed.ignoredForeignDbEvents : {},
        rejectedFiles: parsed.rejectedFiles && typeof parsed.rejectedFiles === 'object' ? parsed.rejectedFiles : {}
      };
    } catch {
      return {
        version: '1.0.0',
        lastProcessedAt: null,
        processedEvents: {},
        ignoredForeignDbEvents: {},
        rejectedFiles: { _corruptedCheckpointReset: new Date().toISOString() }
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
      rejectedFiles: this.#pruneRecordMap(state.rejectedFiles)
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
    let rows;
    try {
      [rows] = await poolOrConn.query(
        `SELECT id, event_id, target_database, payload_json, delivery_status, created_at
           FROM cache_invalidation_outbox
          WHERE id > ?
            AND delivery_status IN ('pending', 'published', 'acknowledged')
          ORDER BY id ASC
          LIMIT 200`,
        [this.lastOutboxId]
      );
    } catch (err) {
      if (err?.code === 'ER_NO_SUCH_TABLE' || err?.code === 'ER_TABLEACCESS_DENIED_ERROR') {
        return {
          outboxAvailable: false,
          processedCount: 0,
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
    let duplicateSkippedCount = 0;
    let foreignDbSkippedCount = 0;
    let rejectedCount = 0;
    let invalidatedCacheEntries = 0;
    let dirtyCheckpoint = false;

    for (const row of rows) {
      this.lastOutboxId = Math.max(this.lastOutboxId, Number(row.id) || 0);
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
      dirtyCheckpoint = true;
    }

    if (dirtyCheckpoint) {
      this.saveCheckpoint(checkpoint);
    }

    return {
      outboxAvailable: true,
      activeDatabase: activeDb,
      processedCount,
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
