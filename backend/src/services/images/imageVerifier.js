import crypto from 'node:crypto';
import { getCimsServicePool } from '../../config/db.js';
import providerManager from './imageProviderManager.js';
import {
  invalidateCacheForImageId,
  resolveImageOutboxScopes,
  enqueueCimsOutboxInTransaction,
  finalizeCimsPostCommit
} from '../../cache/cimsInvalidation.js';

export class ImageVerifier {
  /**
   * Verify a single image by ID (supports optional injected dependencies for testing)
   */
  async verifyImage(imageId, verificationType = 'scheduled', deps = {}) {
    const pool = deps.pool || getCimsServicePool();
    if (!pool) return { success: false, message: 'Database unavailable' };

    const activeProviderManager = deps.providerManager || providerManager;

    const [rows] = await pool.query('SELECT * FROM images WHERE id = ?', [imageId]);
    if (!rows || rows.length === 0) {
      return { success: false, notFound: true, message: 'Image record not found' };
    }

    const image = rows[0];
    const provider = activeProviderManager.getProvider(image.provider_name);

    await activeProviderManager.trackUsage(image.provider_name, 'verification', { pool });

    const check = await provider.verifyUrl(image.display_url);

    let resultingStatus = image.status;
    let updateSql;
    let updateParams;

    if (check.isAccessible) {
      resultingStatus = 'verified';
      updateSql = `UPDATE images SET
          status = 'verified',
          last_verified_at = CURRENT_TIMESTAMP,
          last_success_at = CURRENT_TIMESTAMP,
          consecutive_failures = 0,
          next_verification_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 24 HOUR)
        WHERE id = ?`;
      updateParams = [imageId];
    } else if (check.isRateLimited || check.isTransient) {
      const backoffMinutes = check.isRateLimited ? 30 : 15;
      updateSql = `UPDATE images SET
          last_verified_at = CURRENT_TIMESTAMP,
          next_verification_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ? MINUTE)
        WHERE id = ?`;
      updateParams = [backoffMinutes, imageId];
    } else {
      const failures = (image.consecutive_failures || 0) + 1;
      const isSsrfBlock = check.status === 403 && String(check.error || '').includes('SSRF');
      resultingStatus = isSsrfBlock || failures >= 3 ? 'broken' : 'temporarily_unavailable';
      updateSql = `UPDATE images SET
          status = ?,
          last_verified_at = CURRENT_TIMESTAMP,
          consecutive_failures = ?,
          next_verification_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 2 HOUR)
        WHERE id = ?`;
      updateParams = [resultingStatus, failures, imageId];
    }

    const logParams = [
      imageId,
      verificationType,
      check.status || 0,
      check.isAccessible,
      check.responseTimeMs || 0,
      check.error || null
    ];

    // Lightweight unit-test mock pools without getConnection() fall back directly
    if (typeof pool.getConnection !== 'function') {
      await pool.query(
        `INSERT INTO image_verification_logs (
          image_id, verification_type, http_status, is_accessible, response_time_ms, error_message
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        logParams
      );
      await pool.query(updateSql, updateParams);
      await invalidateCacheForImageId(imageId, { pool });
      return {
        success: true,
        imageId,
        isAccessible: Boolean(check.isAccessible),
        isRateLimited: Boolean(check.isRateLimited),
        isTransient: Boolean(check.isTransient),
        imageStatus: resultingStatus,
        status: check.status,
        responseTimeMs: check.responseTimeMs,
        latencyMs: check.responseTimeMs || 0,
        error: check.error || null
      };
    }

    const baseOpId = deps.operationId || `cims-verify:${imageId}:${crypto.randomUUID()}`;
    const conn = await pool.getConnection();
    let committed = false;
    let outboxRes = { outboxEnabled: false, targetDatabase: null, baseOperationId: baseOpId, operationIds: [], pendingRows: [] };
    let tags = [];

    try {
      await conn.beginTransaction();

      if (typeof deps.beforeMutationHook === 'function') {
        await deps.beforeMutationHook(conn);
      }

      await conn.query(
        `INSERT INTO image_verification_logs (
          image_id, verification_type, http_status, is_accessible, response_time_ms, error_message
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        logParams
      );

      await conn.query(updateSql, updateParams);

      const resolved = await resolveImageOutboxScopes(conn, imageId);
      tags = resolved.tags;
      outboxRes = await enqueueCimsOutboxInTransaction(conn, resolved.scopes, {
        operationId: baseOpId,
        operationType: 'cims_mutation',
        planHashPrefix: 'cims-verify',
        afterMutationHook: deps.afterMutationHook,
        beforeOutboxHook: deps.beforeOutboxHook
      });

      try {
        if (typeof deps.commitHook === 'function') {
          await deps.commitHook(conn);
        } else {
          await conn.commit();
        }
        committed = true;
      } catch (commitErr) {
        commitErr.code = commitErr.code || 'COMMIT_OUTCOME_AMBIGUOUS';
        commitErr.ambiguousCommit = true;
        commitErr.operationId = outboxRes.operationIds?.[0] || outboxRes.baseOperationId || baseOpId;
        commitErr.operationIds = outboxRes.operationIds;
        commitErr.targetDatabase = outboxRes.targetDatabase;
        throw commitErr;
      }
    } catch (err) {
      if (!committed && !err.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      throw err;
    } finally {
      conn.release();
    }

    const invalidationDelivery = await finalizeCimsPostCommit(pool, {
      tags,
      pendingRows: outboxRes.pendingRows,
      handoffDir: deps.handoffDir,
      maxAttempts: deps.maxAttempts,
      baseBackoffMs: deps.baseBackoffMs,
      maxBackoffMs: deps.maxBackoffMs,
      afterCommitHook: deps.afterCommitHook
    });

    return {
      success: true,
      imageId,
      isAccessible: Boolean(check.isAccessible),
      isRateLimited: Boolean(check.isRateLimited),
      isTransient: Boolean(check.isTransient),
      imageStatus: resultingStatus,
      status: check.status,
      responseTimeMs: check.responseTimeMs,
      latencyMs: check.responseTimeMs || 0,
      error: check.error || null,
      operationId: outboxRes.operationIds?.[0] || outboxRes.baseOperationId,
      operationIds: outboxRes.operationIds,
      outboxCommitted: outboxRes.pendingRows.length > 0,
      invalidationDelivery
    };
  }

  /**
   * Batch verify overdue or pending images
   */
  async verifyBatch(limit = 10, deps = {}) {
    const pool = deps.pool || getCimsServicePool();
    if (!pool) return [];

    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);
    const [images] = await pool.query(
      `SELECT id FROM images
       WHERE next_verification_at IS NULL
          OR next_verification_at <= CURRENT_TIMESTAMP
          OR status = 'pending'
       ORDER BY (status = 'broken' OR status = 'temporarily_unavailable') DESC, next_verification_at ASC
       LIMIT ?`,
      [safeLimit]
    );

    const results = [];
    for (const img of images) {
      results.push(await this.verifyImage(img.id, 'scheduled', { ...deps, pool }));
    }
    return results;
  }
}

export default new ImageVerifier();
