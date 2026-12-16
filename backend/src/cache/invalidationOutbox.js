import fs from 'node:fs';
import path from 'node:path';
import {
  buildInvalidationHandoffEvent,
  emitInvalidationHandoff,
  verifyHandoffEventIntegrity
} from '../ctdms/cacheInvalidationHandoff.js';
import { DEFAULT_ARTIFACT_DIR } from '../ctdms/snapshotBackup.js';

export const DEFAULT_OUTBOX_MAX_ATTEMPTS = 5;
export const DEFAULT_OUTBOX_BASE_BACKOFF_MS = 1000;
export const DEFAULT_OUTBOX_MAX_BACKOFF_MS = 60000;
export const DEFAULT_OUTBOX_RETENTION_HOURS = 168; // 7 days
export const DEFAULT_CLEANUP_BATCH_SIZE = 500;
export const DEFAULT_CLEANUP_MAX_BATCHES = 20;

const REDACT_RE = /(password|passwd|secret|token|authorization)=?[^\s;,]*/gi;

function sanitizeErrorMessage(err) {
  const msg = String(err?.message || err || 'Unknown outbox delivery error').replace(REDACT_RE, '[REDACTED]');
  return msg.slice(0, 480);
}

async function isConnectionInTransaction(conn) {
  if (!conn || typeof conn.query !== 'function') return false;
  try {
    await conn.query('SAVEPOINT __ctdms_outbox_tx_probe');
    await conn.query('RELEASE SAVEPOINT __ctdms_outbox_tx_probe');
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks whether Migration 010's cache_invalidation_outbox table exists on the active schema.
 */
export async function hasOutboxTable(connOrPool) {
  if (!connOrPool || typeof connOrPool.query !== 'function') return false;
  try {
    const [rows] = await connOrPool.query(
      `SELECT 1 AS ok
         FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'cache_invalidation_outbox'
        LIMIT 1`
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

export function computeRetryDelayMs(attemptNumber, {
  baseBackoffMs = DEFAULT_OUTBOX_BASE_BACKOFF_MS,
  maxBackoffMs = DEFAULT_OUTBOX_MAX_BACKOFF_MS
} = {}) {
  const safeBase = Math.max(parseInt(baseBackoffMs, 10) || DEFAULT_OUTBOX_BASE_BACKOFF_MS, 50);
  const safeMax = Math.max(parseInt(maxBackoffMs, 10) || DEFAULT_OUTBOX_MAX_BACKOFF_MS, safeBase);
  const exp = Math.max(0, (parseInt(attemptNumber, 10) || 1) - 1);
  return Math.min(safeBase * (2 ** Math.min(exp, 10)), safeMax);
}

/**
 * Inserts a durable invalidation outbox event inside the caller's active MySQL transaction.
 */
export async function enqueueOutboxEvent(conn, {
  operationId,
  operationType = 'ctdms_apply',
  targetDatabase,
  planHash,
  stateId = null,
  stateSlug = null,
  districtId = null,
  districtSlug = null,
  affectedPlaceIds = [],
  affectedPlaceSlugs = [],
  affectedAccommodationIds = [],
  retentionHours = DEFAULT_OUTBOX_RETENTION_HOURS,
  ignoreDuplicateOperation = false,
  beforeInsertHook = null
}) {
  if (!operationId || typeof operationId !== 'string') {
    throw new Error('OUTBOX_ERROR: operationId is required to persist transactional outbox event.');
  }
  if (!targetDatabase || typeof targetDatabase !== 'string') {
    throw new Error('OUTBOX_ERROR: targetDatabase is required to persist transactional outbox event.');
  }

  if (typeof beforeInsertHook === 'function') {
    await beforeInsertHook(conn);
  }

  const event = buildInvalidationHandoffEvent({
    targetDatabase,
    planHash: planHash || `${operationType}:${operationId}`,
    stateId,
    stateSlug,
    districtId,
    districtSlug,
    affectedPlaceIds,
    affectedPlaceSlugs,
    affectedAccommodationIds,
    operationId,
    operationType
  });

  const retentionHoursNum = Number(retentionHours);
  if (
    retentionHours !== DEFAULT_OUTBOX_RETENTION_HOURS &&
    (!Number.isInteger(retentionHoursNum) || retentionHoursNum < 1 || retentionHoursNum > 8760)
  ) {
    throw new Error(
      `OUTBOX_CONFIG_ERROR: Invalid retentionHours '${retentionHours}'. Expected integer between 1 and 8760.`
    );
  }
  const safeRetentionHrs = Math.min(Math.max(parseInt(retentionHours, 10) || DEFAULT_OUTBOX_RETENTION_HOURS, 1), 8760);
  const sql = `
    INSERT ${ignoreDuplicateOperation ? 'IGNORE ' : ''}INTO cache_invalidation_outbox (
      event_id, operation_id, operation_type, target_database, event_digest, contract_version,
      state_slug, district_slug, payload_json, delivery_status, attempt_count, next_retry_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, CURRENT_TIMESTAMP(3), DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? HOUR))
  `;

  try {
    const [res] = await conn.query(sql, [
      event.eventId,
      operationId,
      operationType,
      targetDatabase,
      event.eventDigest,
      event.contractVersion,
      stateSlug || null,
      districtSlug || null,
      JSON.stringify(event),
      safeRetentionHrs
    ]);

    return {
      inserted: Number(res.affectedRows || 0) > 0,
      duplicateIgnored: ignoreDuplicateOperation && Number(res.affectedRows || 0) === 0,
      outboxId: res.insertId || null,
      operationId,
      event
    };
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      const dupErr = new Error(`CTDMS_DUPLICATE_OPERATION: Operation '${operationId}' already committed in outbox.`);
      dupErr.code = 'CTDMS_DUPLICATE_OPERATION';
      throw dupErr;
    }
    throw err;
  }
}

/**
 * Publishes an already-committed outbox record to filesystem handoff with bounded retry/backoff.
 * Never alters committed business data or logs rollback on delivery failures.
 */
export async function dispatchOutboxRow(conn, outboxRow, {
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  consumer = null,
  maxAttempts = DEFAULT_OUTBOX_MAX_ATTEMPTS,
  baseBackoffMs = DEFAULT_OUTBOX_BASE_BACKOFF_MS,
  maxBackoffMs = DEFAULT_OUTBOX_MAX_BACKOFF_MS,
  retentionHours = DEFAULT_OUTBOX_RETENTION_HOURS,
  expectedTargetDatabase = null,
  allowPermanentReplay = false,
  forceRedispatch = false
} = {}) {
  const rowStatus = outboxRow?.delivery_status || 'pending';
  if (rowStatus === 'failed_permanent' && allowPermanentReplay !== true) {
    return {
      published: false,
      skippedPermanent: true,
      outboxId: outboxRow.id,
      eventId: outboxRow.event_id,
      deliveryStatus: 'failed_permanent',
      error: outboxRow.last_error || 'Permanent failure quarantined; explicit authorized replay required.'
    };
  }
  if ((rowStatus === 'published' || rowStatus === 'acknowledged') && forceRedispatch !== true) {
    return {
      published: true,
      alreadyDelivered: true,
      outboxId: outboxRow.id,
      eventId: outboxRow.event_id,
      deliveryStatus: rowStatus
    };
  }

  let payload;
  try {
    payload = typeof outboxRow.payload_json === 'string'
      ? JSON.parse(outboxRow.payload_json)
      : outboxRow.payload_json;
  } catch (parseErr) {
    const cleanErr = sanitizeErrorMessage(parseErr);
    await conn.query(
      `UPDATE cache_invalidation_outbox
          SET delivery_status = 'failed_permanent',
              last_error = ?
        WHERE id = ?`,
      [cleanErr, outboxRow.id]
    ).catch(() => {});
    return {
      published: false,
      permanentCorruption: true,
      outboxId: outboxRow.id,
      eventId: outboxRow.event_id,
      deliveryStatus: 'failed_permanent',
      error: cleanErr
    };
  }

  if (expectedTargetDatabase && (
    (outboxRow.target_database && outboxRow.target_database !== expectedTargetDatabase) ||
    payload?.targetDatabase !== expectedTargetDatabase
  )) {
    const foreignMsg = `Foreign targetDatabase '${payload?.targetDatabase || outboxRow.target_database}' ignored by '${expectedTargetDatabase}'`;
    await conn.query(
      `UPDATE cache_invalidation_outbox
          SET delivery_status = 'foreign_ignored',
              last_error = ?
        WHERE id = ?`,
      [foreignMsg, outboxRow.id]
    ).catch(() => {});
    return {
      published: false,
      foreignIgnored: true,
      outboxId: outboxRow.id,
      eventId: outboxRow.event_id,
      deliveryStatus: 'foreign_ignored',
      error: foreignMsg
    };
  }

  const integrity = verifyHandoffEventIntegrity(payload);
  if (!integrity.valid) {
    const cleanErr = sanitizeErrorMessage(integrity.reason);
    await conn.query(
      `UPDATE cache_invalidation_outbox
          SET delivery_status = 'failed_permanent',
              last_error = ?
        WHERE id = ?`,
      [cleanErr, outboxRow.id]
    ).catch(() => {});
    return {
      published: false,
      permanentCorruption: true,
      outboxId: outboxRow.id,
      eventId: outboxRow.event_id,
      deliveryStatus: 'failed_permanent',
      error: cleanErr
    };
  }

  let handoffEmitted = false;
  try {
    const handoff = await emitInvalidationHandoff(
      {
        targetDatabase: payload.targetDatabase,
        planHash: payload.planHash,
        stateId: payload.stateId,
        stateSlug: payload.stateSlug,
        districtId: payload.districtId,
        districtSlug: payload.districtSlug,
        affectedPlaceIds: payload.affectedPlaceIds,
        affectedPlaceSlugs: payload.affectedPlaceSlugs,
        affectedAccommodationIds: payload.affectedAccommodationIds,
        operationId: payload.operationId,
        operationType: payload.operationType
      },
      { handoffDir, consumer, precomputedEvent: payload }
    );
    handoffEmitted = true;
    const safePublishRetentionHrs = resolvePositiveBoundedInt(retentionHours, DEFAULT_OUTBOX_RETENTION_HOURS, 1, 8760);

    await conn.query(
      `UPDATE cache_invalidation_outbox
          SET delivery_status = 'published',
              attempt_count = attempt_count + 1,
              published_at = CURRENT_TIMESTAMP(3),
              expires_at = CASE
                WHEN expires_at IS NULL THEN DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? HOUR)
                ELSE GREATEST(expires_at, DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? HOUR))
              END,
              last_error = NULL
        WHERE id = ?`,
      [safePublishRetentionHrs, safePublishRetentionHrs, outboxRow.id]
    );

    return {
      published: true,
      outboxId: outboxRow.id,
      eventId: outboxRow.event_id,
      deliveryStatus: 'published',
      latestPath: handoff.latestPath,
      historyPath: handoff.historyPath,
      consumerAck: handoff.consumerAck
    };
  } catch (err) {
    const nextAttempt = Number(outboxRow.attempt_count || 0) + 1;
    const isPermanent = nextAttempt >= Math.max(parseInt(maxAttempts, 10) || DEFAULT_OUTBOX_MAX_ATTEMPTS, 1);
    const delayMs = computeRetryDelayMs(nextAttempt, { baseBackoffMs, maxBackoffMs });
    const nextStatus = isPermanent ? 'failed_permanent' : 'pending';
    const cleanErr = sanitizeErrorMessage(err);

    await conn.query(
      `UPDATE cache_invalidation_outbox
          SET delivery_status = ?,
              attempt_count = ?,
              next_retry_at = DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? MICROSECOND),
              last_error = ?
        WHERE id = ?`,
      [nextStatus, nextAttempt, delayMs * 1000, cleanErr, outboxRow.id]
    ).catch(() => {});

    return {
      published: false,
      handoffEmitted,
      deliveryPhase: handoffEmitted ? 'db_status_update_failed' : 'handoff_emission_failed',
      outboxId: outboxRow.id,
      eventId: outboxRow.event_id,
      deliveryStatus: nextStatus,
      attemptCount: nextAttempt,
      retryDelayMs: isPermanent ? null : delayMs,
      error: cleanErr
    };
  }
}

/**
 * Explicitly authorizes replay of a quarantined failed_permanent outbox event without touching live/business data.
 * Internal operator/maintenance helper only (no HTTP endpoint exposed); enforces atomic row claim and payload integrity.
 */
export async function replayFailedOutboxEvent(connOrPool, {
  operationId = null,
  eventId = null,
  targetDatabase = null,
  authorized = false,
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  consumer = null,
  maxAttempts = DEFAULT_OUTBOX_MAX_ATTEMPTS,
  baseBackoffMs = DEFAULT_OUTBOX_BASE_BACKOFF_MS,
  maxBackoffMs = DEFAULT_OUTBOX_MAX_BACKOFF_MS
} = {}) {
  if (authorized !== true) {
    throw new Error('OUTBOX_REPLAY_UNAUTHORIZED: Replaying failed_permanent events requires explicit authorized=true.');
  }
  if (!operationId && !eventId) {
    throw new Error('OUTBOX_REPLAY_ERROR: Either operationId or eventId is required.');
  }
  const whereCol = operationId ? 'operation_id = ?' : 'event_id = ?';
  const whereVal = operationId || eventId;
  const isPool = typeof connOrPool?.getConnection === 'function';
  const workConn = isPool ? await connOrPool.getConnection() : connOrPool;
  let startedOwnTx = false;

  try {
    if (typeof workConn.beginTransaction === 'function') {
      const alreadyInTx = await isConnectionInTransaction(workConn);
      if (!alreadyInTx) {
        await workConn.beginTransaction();
        startedOwnTx = true;
      }
    }

    const [rows] = await workConn.query(
      `SELECT * FROM cache_invalidation_outbox WHERE ${whereCol} LIMIT 1 FOR UPDATE`,
      [whereVal]
    );
    if (!rows || rows.length === 0) {
      if (startedOwnTx) { await workConn.commit(); startedOwnTx = false; }
      return { replayed: false, found: false, reason: 'NOT_FOUND' };
    }
    const row = rows[0];
    if (row.delivery_status !== 'failed_permanent') {
      if (startedOwnTx) { await workConn.commit(); startedOwnTx = false; }
      return {
        replayed: false,
        found: true,
        outboxId: row.id,
        eventId: row.event_id,
        deliveryStatus: row.delivery_status,
        reason: 'NOT_FAILED_PERMANENT'
      };
    }
    if (targetDatabase && row.target_database !== targetDatabase) {
      if (startedOwnTx) { await workConn.commit(); startedOwnTx = false; }
      return {
        replayed: false,
        found: true,
        foreignIgnored: true,
        outboxId: row.id,
        eventId: row.event_id,
        deliveryStatus: row.delivery_status,
        reason: 'FOREIGN_DATABASE_MISMATCH'
      };
    }

    // Validate JSON and SHA-256 payload integrity BEFORE resetting status/attempt metadata.
    let parsedPayload;
    try {
      parsedPayload = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
    } catch (parseErr) {
      if (startedOwnTx) { await workConn.commit(); startedOwnTx = false; }
      return {
        replayed: false,
        found: true,
        permanentCorruption: true,
        outboxId: row.id,
        eventId: row.event_id,
        deliveryStatus: row.delivery_status,
        reason: 'CORRUPT_PAYLOAD',
        error: sanitizeErrorMessage(parseErr)
      };
    }
    const integrity = verifyHandoffEventIntegrity(parsedPayload);
    if (!integrity.valid || (targetDatabase && parsedPayload.targetDatabase !== targetDatabase)) {
      if (startedOwnTx) { await workConn.commit(); startedOwnTx = false; }
      return {
        replayed: false,
        found: true,
        permanentCorruption: !integrity.valid,
        foreignIgnored: integrity.valid && Boolean(targetDatabase && parsedPayload.targetDatabase !== targetDatabase),
        outboxId: row.id,
        eventId: row.event_id,
        deliveryStatus: row.delivery_status,
        reason: integrity.valid ? 'FOREIGN_DATABASE_MISMATCH' : 'INTEGRITY_CHECK_FAILED',
        error: integrity.reason || 'Foreign targetDatabase mismatch'
      };
    }

    const [resetRes] = await workConn.query(
      `UPDATE cache_invalidation_outbox
          SET delivery_status = 'pending',
              attempt_count = 0,
              next_retry_at = CURRENT_TIMESTAMP(3),
              last_error = NULL
        WHERE id = ? AND delivery_status = 'failed_permanent'`,
      [row.id]
    );
    if (Number(resetRes?.affectedRows || 0) === 0) {
      if (startedOwnTx) { await workConn.commit(); startedOwnTx = false; }
      return {
        replayed: false,
        concurrentReplayConflict: true,
        found: true,
        outboxId: row.id,
        eventId: row.event_id,
        reason: 'ALREADY_CLAIMED_FOR_REPLAY'
      };
    }

    const refreshed = { ...row, delivery_status: 'pending', attempt_count: 0, last_error: null };
    const dispatchRes = await dispatchOutboxRow(workConn, refreshed, {
      handoffDir,
      consumer,
      maxAttempts,
      baseBackoffMs,
      maxBackoffMs,
      expectedTargetDatabase: targetDatabase || row.target_database
    });
    if (startedOwnTx) {
      await workConn.commit();
      startedOwnTx = false;
    }
    return {
      replayed: dispatchRes.published === true,
      found: true,
      ...dispatchRes
    };
  } catch (err) {
    if (startedOwnTx) {
      await workConn.rollback().catch(() => {});
    }
    throw err;
  } finally {
    if (isPool && typeof workConn?.release === 'function') {
      workConn.release();
    }
  }
}

/**
 * Flushes due pending outbox events for the active target database cleanly with multi-worker row locking
 * (FOR UPDATE SKIP LOCKED) and bounded retry/backoff.
 */
export async function flushPendingOutbox(connOrPool, {
  targetDatabase,
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  consumer = null,
  limit = 50,
  maxAttempts = DEFAULT_OUTBOX_MAX_ATTEMPTS,
  baseBackoffMs = DEFAULT_OUTBOX_BASE_BACKOFF_MS,
  maxBackoffMs = DEFAULT_OUTBOX_MAX_BACKOFF_MS,
  ignoreRetrySchedule = false
} = {}) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const timeClause = ignoreRetrySchedule ? '' : 'AND next_retry_at <= CURRENT_TIMESTAMP(3)';
  const isPool = typeof connOrPool?.getConnection === 'function';
  const workConn = isPool ? await connOrPool.getConnection() : connOrPool;
  let startedOwnTx = false;

  try {
    if (typeof workConn.beginTransaction === 'function') {
      const alreadyInTx = await isConnectionInTransaction(workConn);
      if (!alreadyInTx) {
        await workConn.beginTransaction();
        startedOwnTx = true;
      }
    }

    const [rows] = await workConn.query(
      `SELECT *
         FROM cache_invalidation_outbox
        WHERE delivery_status = 'pending'
          ${timeClause}
        ORDER BY id ASC
        LIMIT ?
        FOR UPDATE SKIP LOCKED`,
      [safeLimit]
    );

    const results = [];
    let publishedCount = 0;
    let deferredCount = 0;
    let permanentFailedCount = 0;
    let foreignIgnoredCount = 0;

    for (const row of rows) {
      if (targetDatabase && row.target_database !== targetDatabase) {
        await workConn.query(
          `UPDATE cache_invalidation_outbox
              SET delivery_status = 'foreign_ignored',
                  last_error = ?
            WHERE id = ?`,
          [`Foreign targetDatabase '${row.target_database}' ignored by '${targetDatabase}'`, row.id]
        ).catch(() => {});
        foreignIgnoredCount += 1;
        continue;
      }

      const res = await dispatchOutboxRow(workConn, row, {
        handoffDir,
        consumer,
        maxAttempts,
        baseBackoffMs,
        maxBackoffMs,
        expectedTargetDatabase: targetDatabase || row.target_database
      });
      results.push(res);

      if (res.published) publishedCount += 1;
      else if (res.foreignIgnored) foreignIgnoredCount += 1;
      else if (res.deliveryStatus === 'failed_permanent') permanentFailedCount += 1;
      else deferredCount += 1;
    }

    if (startedOwnTx) {
      await workConn.commit();
      startedOwnTx = false;
    }

    return {
      scannedCount: rows.length,
      publishedCount,
      deferredCount,
      permanentFailedCount,
      foreignIgnoredCount,
      results
    };
  } catch (err) {
    if (startedOwnTx) {
      await workConn.rollback().catch(() => {});
    }
    throw err;
  } finally {
    if (isPool && typeof workConn?.release === 'function') {
      workConn.release();
    }
  }
}

/**
 * Reconciles an ambiguous commit outcome using its durable operationId in cache_invalidation_outbox.
 * Guarantees deterministic distinction between committed-with-pending-delivery vs rolled-back transactions.
 */
export async function reconcileOperationOutcome(conn, {
  operationId,
  targetDatabase,
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  consumer = null
}) {
  if (!operationId) {
    throw new Error('OUTBOX_RECONCILE_ERROR: operationId is required.');
  }

  const [rows] = await conn.query(
    `SELECT *
       FROM cache_invalidation_outbox
      WHERE operation_id = ?
      LIMIT 1`,
    [operationId]
  );

  if (!rows || rows.length === 0) {
    return {
      reconciled: true,
      operationId,
      committedInDb: false,
      outcome: 'CONFIRMED_ROLLED_BACK',
      dispatchResult: null
    };
  }

  const row = rows[0];
  if (targetDatabase && row.target_database !== targetDatabase) {
    return {
      reconciled: false,
      operationId,
      committedInDb: true,
      outcome: 'FOREIGN_DATABASE_MISMATCH',
      targetDatabaseFound: row.target_database
    };
  }

  let dispatchResult = null;
  if (row.delivery_status === 'pending') {
    dispatchResult = await dispatchOutboxRow(conn, row, { handoffDir, consumer });
  }

  return {
    reconciled: true,
    operationId,
    committedInDb: true,
    outcome: 'CONFIRMED_COMMITTED',
    outboxId: row.id,
    eventId: row.event_id,
    operationType: row.operation_type,
    priorDeliveryStatus: row.delivery_status,
    dispatchResult
  };
}

function resolvePositiveBoundedInt(rawValue, fallback, min, max) {
  if (rawValue === undefined || rawValue === null || rawValue === '' || typeof rawValue === 'boolean') {
    return fallback;
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num)) return fallback;
  const trunc = Math.trunc(num);
  if (trunc <= 0) return fallback;
  return Math.min(Math.max(trunc, min), max);
}

function evaluateConsumerCheckpointWatermarks(consumerCheckpoints) {
  if (!Array.isArray(consumerCheckpoints) || consumerCheckpoints.length === 0) {
    return {
      supplied: false,
      valid: false,
      reason: 'MIGRATION_010_NO_DURABLE_GLOBAL_CONSUMER_ACK',
      minWatermarkId: null,
      protectedGapRanges: []
    };
  }
  let minWatermarkId = Infinity;
  const protectedGapRanges = [];

  for (const entry of consumerCheckpoints) {
    let state = entry;
    if (typeof entry === 'string') {
      try {
        if (!fs.existsSync(entry)) {
          return {
            supplied: true,
            valid: false,
            reason: 'CONSUMER_CHECKPOINT_MISSING',
            minWatermarkId: null,
            protectedGapRanges: []
          };
        }
        state = JSON.parse(fs.readFileSync(entry, 'utf8'));
      } catch (err) {
        return {
          supplied: true,
          valid: false,
          reason: `CONSUMER_CHECKPOINT_UNREADABLE: ${err.message}`,
          minWatermarkId: null,
          protectedGapRanges: []
        };
      }
    } else if (entry && typeof entry === 'object' && typeof entry.checkpointFile === 'string') {
      try {
        if (!fs.existsSync(entry.checkpointFile)) {
          return {
            supplied: true,
            valid: false,
            reason: 'CONSUMER_CHECKPOINT_MISSING',
            minWatermarkId: null,
            protectedGapRanges: []
          };
        }
        state = JSON.parse(fs.readFileSync(entry.checkpointFile, 'utf8'));
      } catch (err) {
        return {
          supplied: true,
          valid: false,
          reason: `CONSUMER_CHECKPOINT_UNREADABLE: ${err.message}`,
          minWatermarkId: null,
          protectedGapRanges: []
        };
      }
    }

    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      return {
        supplied: true,
        valid: false,
        reason: 'CONSUMER_CHECKPOINT_INVALID_SHAPE',
        minWatermarkId: null,
        protectedGapRanges: []
      };
    }

    const wm = Number(state.lastOutboxId);
    if (!Number.isSafeInteger(wm) || wm < 0) {
      return {
        supplied: true,
        valid: false,
        reason: 'CONSUMER_CHECKPOINT_MISSING_WATERMARK',
        minWatermarkId: null,
        protectedGapRanges: []
      };
    }
    minWatermarkId = Math.min(minWatermarkId, wm);

    for (const key of ['pendingGapRanges', 'lateGapRanges', 'expiringGapRanges']) {
      for (const r of state[key] || []) {
        const s = Number(r?.startId);
        const e = Number(r?.endId);
        if (Number.isSafeInteger(s) && Number.isSafeInteger(e) && s > 0 && e >= s) {
          protectedGapRanges.push({ startId: s, endId: e });
        }
      }
    }
  }

  return {
    supplied: true,
    valid: Number.isFinite(minWatermarkId),
    reason: null,
    minWatermarkId: Number.isFinite(minWatermarkId) ? minWatermarkId : 0,
    protectedGapRanges
  };
}

/**
 * Bounded retention cleanup (or dry-run preview) for expired DB outbox rows and aged ctdms-inv-*.json disk files.
 * Fails closed unless consumer watermarks are explicitly supplied OR allowUnverifiedTimeRetention is explicitly enabled.
 * Strictly preserves pending, failed_permanent, null-expiry, non-expired rows, unconsumed consumer watermarks, and DB-referenced files.
 */
export async function cleanupOutboxAndHandoffArtifacts(connOrNull, {
  targetDatabase = null,
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  retainHistoryFiles = 100,
  deleteExpiredDbRows = true,
  batchSize = DEFAULT_CLEANUP_BATCH_SIZE,
  maxBatches = DEFAULT_CLEANUP_MAX_BATCHES,
  dryRun = false,
  consumerCheckpoints = null,
  allowUnverifiedTimeRetention = false
} = {}) {
  const safeBatchSize = resolvePositiveBoundedInt(batchSize, DEFAULT_CLEANUP_BATCH_SIZE, 1, 2000);
  const safeMaxBatches = resolvePositiveBoundedInt(maxBatches, DEFAULT_CLEANUP_MAX_BATCHES, 1, 100);
  const maxBoundedDelete = safeBatchSize * safeMaxBatches;
  const dbFilter = targetDatabase ? 'AND target_database = ?' : '';
  const baseParams = targetDatabase ? [targetDatabase] : [];

  const consumerEval = evaluateConsumerCheckpointWatermarks(consumerCheckpoints);
  const hasVerifiedWatermarks = consumerEval.supplied && consumerEval.valid;
  const consumerCoverageFailed = consumerEval.supplied && !consumerEval.valid;
  const canAuthorizeDbDeletion = allowUnverifiedTimeRetention === true || hasVerifiedWatermarks;

  let deletedDbRows = 0;
  let wouldDeleteDbRows = 0;
  let totalExpiredTerminalRows = 0;
  let protectedByConsumerWatermarkCount = 0;
  let blockedByUnverifiedConsumerCoverage = false;
  let blockerReason = null;
  let batchesExecuted = 0;
  let cutoffTimestamp = null;
  let preservedCounts = { pending: 0, failed_permanent: 0, non_expired_terminal: 0 };
  const blockedEventIds = new Set();

  if (deleteExpiredDbRows && connOrNull) {
    const [[nowRow]] = await connOrNull.query('SELECT CURRENT_TIMESTAMP(3) AS now_ts');
    cutoffTimestamp = nowRow?.now_ts ? new Date(nowRow.now_ts).toISOString() : new Date().toISOString();

    const [[presRow]] = await connOrNull.query(
      `SELECT
        SUM(CASE WHEN delivery_status = 'pending' THEN 1 ELSE 0 END) AS pending_cnt,
        SUM(CASE WHEN delivery_status = 'failed_permanent' THEN 1 ELSE 0 END) AS failed_cnt,
        SUM(CASE WHEN delivery_status IN ('published', 'acknowledged', 'foreign_ignored')
                  AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP(3)) THEN 1 ELSE 0 END) AS recent_cnt,
        SUM(CASE WHEN delivery_status IN ('published', 'acknowledged', 'foreign_ignored')
                  AND expires_at IS NOT NULL
                  AND expires_at <= CURRENT_TIMESTAMP(3) THEN 1 ELSE 0 END) AS eligible_cnt
       FROM cache_invalidation_outbox
       WHERE 1=1 ${dbFilter}`,
      baseParams
    );

    preservedCounts = {
      pending: Number(presRow?.pending_cnt || 0),
      failed_permanent: Number(presRow?.failed_cnt || 0),
      non_expired_terminal: Number(presRow?.recent_cnt || 0)
    };
    totalExpiredTerminalRows = Number(presRow?.eligible_cnt || 0);

    if (consumerCoverageFailed || (!canAuthorizeDbDeletion && totalExpiredTerminalRows > 0)) {
      blockedByUnverifiedConsumerCoverage = true;
      blockerReason = consumerEval.reason || 'MIGRATION_010_NO_DURABLE_GLOBAL_CONSUMER_ACK';
      const [allTerminal] = await connOrNull.query(
        `SELECT DISTINCT event_id
           FROM cache_invalidation_outbox
          WHERE delivery_status IN ('published', 'acknowledged')
            ${dbFilter}`,
        baseParams
      );
      for (const r of allTerminal || []) {
        if (r?.event_id) blockedEventIds.add(r.event_id);
      }
    } else if (totalExpiredTerminalRows > 0 && canAuthorizeDbDeletion) {
      let consumerAllowedSql = '';
      const consumerAllowedParams = [];
      if (hasVerifiedWatermarks) {
        const gapExclusions = consumerEval.protectedGapRanges
          .map(() => 'AND NOT (id BETWEEN ? AND ?)')
          .join(' ');
        consumerAllowedSql = ` AND (delivery_status = 'foreign_ignored' OR (id <= ? ${gapExclusions}))`;
        consumerAllowedParams.push(consumerEval.minWatermarkId);
        for (const g of consumerEval.protectedGapRanges) {
          consumerAllowedParams.push(g.startId, g.endId);
        }

        const gapProt = consumerEval.protectedGapRanges.length > 0
          ? `OR ${consumerEval.protectedGapRanges.map(() => '(id BETWEEN ? AND ?)').join(' OR ')}`
          : '';
        const protParams = [consumerEval.minWatermarkId];
        for (const g of consumerEval.protectedGapRanges) protParams.push(g.startId, g.endId);

        const [wmProtectedRows] = await connOrNull.query(
          `SELECT id, event_id
             FROM cache_invalidation_outbox
            WHERE delivery_status IN ('published', 'acknowledged')
              AND expires_at IS NOT NULL
              AND expires_at <= CURRENT_TIMESTAMP(3)
              ${dbFilter}
              AND (id > ? ${gapProt})`,
          [...baseParams, ...protParams]
        );
        protectedByConsumerWatermarkCount = (wmProtectedRows || []).length;
        for (const r of wmProtectedRows || []) {
          if (r?.event_id) blockedEventIds.add(r.event_id);
        }
      }

      // Inspect exact candidate set within bounded cleanup cap using deterministic ordering matching DELETE
      const [candidateRows] = await connOrNull.query(
        `SELECT id, event_id, delivery_status
           FROM cache_invalidation_outbox
          WHERE delivery_status IN ('published', 'acknowledged', 'foreign_ignored')
            AND expires_at IS NOT NULL
            AND expires_at <= CURRENT_TIMESTAMP(3)
            ${dbFilter}
            ${consumerAllowedSql}
          ORDER BY expires_at ASC, id ASC
          LIMIT ?`,
        [...baseParams, ...consumerAllowedParams, maxBoundedDelete]
      );

      const eligibleIds = (candidateRows || []).map((row) => Number(row.id) || 0).filter((id) => id > 0);
      wouldDeleteDbRows = eligibleIds.length;

      if (!dryRun && eligibleIds.length > 0) {
        for (let offset = 0; offset < eligibleIds.length && batchesExecuted < safeMaxBatches; offset += safeBatchSize) {
          const chunk = eligibleIds.slice(offset, offset + safeBatchSize);
          const ph = chunk.map(() => '?').join(', ');
          const [delRes] = await connOrNull.query(
            `DELETE FROM cache_invalidation_outbox
              WHERE id IN (${ph})
                AND delivery_status IN ('published', 'acknowledged', 'foreign_ignored')
                AND expires_at IS NOT NULL
                AND expires_at <= CURRENT_TIMESTAMP(3)
                ${dbFilter}`,
            [...chunk, ...baseParams]
          );
          const affected = Number(delRes.affectedRows || 0);
          batchesExecuted += 1;
          deletedDbRows += affected;
        }
      }
    }
  }

  // Query DB for event_ids that must never have their disk handoff files deleted prematurely.
  const protectedEventIds = new Set(blockedEventIds);
  if (connOrNull) {
    try {
      const [protRows] = await connOrNull.query(
        `SELECT DISTINCT event_id
           FROM cache_invalidation_outbox
          WHERE (delivery_status IN ('pending', 'failed_permanent')
                 OR expires_at IS NULL
                 OR expires_at > CURRENT_TIMESTAMP(3))
            ${dbFilter}`,
        baseParams
      );
      for (const r of protRows || []) {
        if (r?.event_id) protectedEventIds.add(r.event_id);
      }
    } catch {
      // If table unavailable (e.g., pre-migration disk-only test), skip DB protection lookup.
    }
  }

  let prunedDiskFiles = 0;
  let wouldPruneDiskFiles = 0;
  let protectedDiskFilesSkipped = 0;
  const parsedKeep = typeof retainHistoryFiles === 'boolean' || retainHistoryFiles === null || retainHistoryFiles === undefined || retainHistoryFiles === ''
    ? 100
    : Number(retainHistoryFiles);
  const safeKeep = Number.isFinite(parsedKeep) && parsedKeep >= 0 ? Math.trunc(parsedKeep) : 100;

  if (handoffDir && fs.existsSync(handoffDir)) {
    const historyFiles = [];
    for (const f of fs.readdirSync(handoffDir)) {
      if (!f.startsWith('ctdms-inv-') || !f.endsWith('.json')) continue;
      const full = path.join(handoffDir, f);
      try {
        const st = fs.statSync(full);
        const evId = f.slice(0, -'.json'.length);
        historyFiles.push({ name: f, eventId: evId, full, mtimeMs: st.mtimeMs });
      } catch {
        // Ignore files concurrently unlinked by sibling workers.
      }
    }
    historyFiles.sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));

    const prunable = [];
    for (const candidate of historyFiles.slice(safeKeep)) {
      if (protectedEventIds.has(candidate.eventId) || blockedByUnverifiedConsumerCoverage) {
        protectedDiskFilesSkipped += 1;
        continue;
      }
      prunable.push(candidate);
    }

    wouldPruneDiskFiles = prunable.length;
    if (!dryRun) {
      for (const stale of prunable) {
        try {
          fs.unlinkSync(stale.full);
          prunedDiskFiles += 1;
        } catch {
          // Ignore already-deleted files in concurrent cleanup.
        }
      }
    }
  }

  return {
    dryRun: Boolean(dryRun),
    cutoffTimestamp,
    deletedDbRows,
    wouldDeleteDbRows,
    totalExpiredTerminalRows,
    boundedDeleteCap: maxBoundedDelete,
    blockedByUnverifiedConsumerCoverage,
    blockerReason,
    consumerVerificationStatus: hasVerifiedWatermarks
      ? 'SUPPLIED_CHECKPOINTS_VERIFIED'
      : consumerCoverageFailed
        ? 'SUPPLIED_CHECKPOINTS_INVALID'
        : allowUnverifiedTimeRetention
          ? 'TIME_WINDOW_ONLY_OVERRIDE'
          : 'UNVERIFIED_FAIL_CLOSED',
    protectedByConsumerWatermarkCount,
    batchesExecuted,
    batchSize: safeBatchSize,
    maxBatches: safeMaxBatches,
    preservedCounts,
    prunedDiskFiles,
    wouldPruneDiskFiles,
    protectedDiskFilesSkipped
  };
}

export default {
  hasOutboxTable,
  computeRetryDelayMs,
  enqueueOutboxEvent,
  dispatchOutboxRow,
  replayFailedOutboxEvent,
  flushPendingOutbox,
  reconcileOperationOutcome,
  cleanupOutboxAndHandoffArtifacts
};
