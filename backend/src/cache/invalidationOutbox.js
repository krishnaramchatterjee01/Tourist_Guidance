import fs from 'node:fs';
import path from 'node:path';
import { buildInvalidationHandoffEvent, emitInvalidationHandoff } from '../ctdms/cacheInvalidationHandoff.js';
import { DEFAULT_ARTIFACT_DIR } from '../ctdms/snapshotBackup.js';

export const DEFAULT_OUTBOX_MAX_ATTEMPTS = 5;
export const DEFAULT_OUTBOX_BASE_BACKOFF_MS = 1000;
export const DEFAULT_OUTBOX_MAX_BACKOFF_MS = 60000;
export const DEFAULT_OUTBOX_RETENTION_HOURS = 168; // 7 days

const REDACT_RE = /(password|passwd|secret|token|authorization)=?[^\s;,]*/gi;

function sanitizeErrorMessage(err) {
  const msg = String(err?.message || err || 'Unknown outbox delivery error').replace(REDACT_RE, '[REDACTED]');
  return msg.slice(0, 480);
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

  const safeRetentionHrs = Math.max(parseInt(retentionHours, 10) || DEFAULT_OUTBOX_RETENTION_HOURS, 1);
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
  maxBackoffMs = DEFAULT_OUTBOX_MAX_BACKOFF_MS
} = {}) {
  const payload = typeof outboxRow.payload_json === 'string'
    ? JSON.parse(outboxRow.payload_json)
    : outboxRow.payload_json;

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

    await conn.query(
      `UPDATE cache_invalidation_outbox
          SET delivery_status = 'published',
              attempt_count = attempt_count + 1,
              published_at = CURRENT_TIMESTAMP(3),
              last_error = NULL
        WHERE id = ?`,
      [outboxRow.id]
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
 * Flushes due pending outbox events for the active target database cleanly with retry/backoff.
 */
export async function flushPendingOutbox(conn, {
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

  const [rows] = await conn.query(
    `SELECT *
       FROM cache_invalidation_outbox
      WHERE delivery_status = 'pending'
        ${timeClause}
      ORDER BY id ASC
      LIMIT ?`,
    [safeLimit]
  );

  const results = [];
  let publishedCount = 0;
  let deferredCount = 0;
  let permanentFailedCount = 0;
  let foreignIgnoredCount = 0;

  for (const row of rows) {
    if (targetDatabase && row.target_database !== targetDatabase) {
      await conn.query(
        `UPDATE cache_invalidation_outbox
            SET delivery_status = 'foreign_ignored',
                last_error = ?
          WHERE id = ?`,
        [`Foreign targetDatabase '${row.target_database}' ignored by '${targetDatabase}'`, row.id]
      ).catch(() => {});
      foreignIgnoredCount += 1;
      continue;
    }

    const res = await dispatchOutboxRow(conn, row, {
      handoffDir,
      consumer,
      maxAttempts,
      baseBackoffMs,
      maxBackoffMs
    });
    results.push(res);

    if (res.published) publishedCount += 1;
    else if (res.deliveryStatus === 'failed_permanent') permanentFailedCount += 1;
    else deferredCount += 1;
  }

  return {
    scannedCount: rows.length,
    publishedCount,
    deferredCount,
    permanentFailedCount,
    foreignIgnoredCount,
    results
  };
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

/**
 * Bounded retention cleanup for expired DB outbox rows and aged ctdms-inv-*.json disk files.
 */
export async function cleanupOutboxAndHandoffArtifacts(connOrNull, {
  targetDatabase = null,
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  retainHistoryFiles = 100,
  deleteExpiredDbRows = true
} = {}) {
  let deletedDbRows = 0;
  if (deleteExpiredDbRows && connOrNull) {
    const dbFilter = targetDatabase ? 'AND target_database = ?' : '';
    const params = targetDatabase ? [targetDatabase] : [];
    const [delRes] = await connOrNull.query(
      `DELETE FROM cache_invalidation_outbox
        WHERE delivery_status IN ('published', 'acknowledged', 'foreign_ignored')
          AND expires_at IS NOT NULL
          AND expires_at <= CURRENT_TIMESTAMP(3)
          ${dbFilter}`,
      params
    );
    deletedDbRows = Number(delRes.affectedRows || 0);
  }

  let prunedDiskFiles = 0;
  if (handoffDir && fs.existsSync(handoffDir)) {
    const safeKeep = Math.max(parseInt(retainHistoryFiles, 10) || 100, 0);
    const historyFiles = fs
      .readdirSync(handoffDir)
      .filter((f) => f.startsWith('ctdms-inv-') && f.endsWith('.json'))
      .map((f) => {
        const full = path.join(handoffDir, f);
        return { name: f, full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const stale of historyFiles.slice(safeKeep)) {
      fs.unlinkSync(stale.full);
      prunedDiskFiles += 1;
    }
  }

  return { deletedDbRows, prunedDiskFiles };
}

export default {
  hasOutboxTable,
  computeRetryDelayMs,
  enqueueOutboxEvent,
  dispatchOutboxRow,
  flushPendingOutbox,
  reconcileOperationOutcome,
  cleanupOutboxAndHandoffArtifacts
};
