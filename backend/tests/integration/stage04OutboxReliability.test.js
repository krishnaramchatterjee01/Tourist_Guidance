import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import request from 'supertest';
import { configureIsolatedPhase5Env, createEphemeralTestAdminKey } from '../helpers/isolatedTestEnv.js';

const S4_ADMIN_KEY = createEphemeralTestAdminKey('stage04-outbox');
const {
  ISO_DB,
  ISO_USER,
  ISO_PASS,
  DB_HOST,
  DB_PORT
} = configureIsolatedPhase5Env({
  enableReadCache: 'true',
  cspMode: 'enforce',
  nodeEnv: 'test',
  cimsAdminKey: S4_ADMIN_KEY
});

const [
  { default: app },
  { closePool },
  { default: readCache, BoundedReadCache, CACHE_KEYS },
  { CtdmsInvalidationConsumer, verifyHandoffEventIntegrity },
  { buildInvalidationHandoffEvent },
  {
    DEFAULT_OUTBOX_MAX_ATTEMPTS,
    DEFAULT_OUTBOX_BASE_BACKOFF_MS,
    DEFAULT_OUTBOX_MAX_BACKOFF_MS,
    DEFAULT_OUTBOX_RETENTION_HOURS,
    DEFAULT_CLEANUP_BATCH_SIZE,
    DEFAULT_CLEANUP_MAX_BATCHES,
    hasOutboxTable,
    computeRetryDelayMs,
    enqueueOutboxEvent,
    dispatchOutboxRow,
    replayFailedOutboxEvent,
    flushPendingOutbox,
    reconcileOperationOutcome,
    cleanupOutboxAndHandoffArtifacts
  },
  {
    createCimsWorkerApp,
    recoverPendingOutboxOnWorkerStart,
    startOutboxRecoveryPoller,
    stopOutboxRecoveryPoller,
    isOutboxRecoveryPollerRunning
  },
  {
    validateRuntimeConfiguration,
    resolveOutboxOperationalConfig
  },
  { writeJsonAtomic }
] = await Promise.all([
  import('../../src/app.js'),
  import('../../src/config/db.js'),
  import('../../src/cache/readCache.js'),
  import('../../src/cache/invalidationConsumer.js'),
  import('../../src/ctdms/cacheInvalidationHandoff.js'),
  import('../../src/cache/invalidationOutbox.js'),
  import('../../src/cimsWorker.js'),
  import('../../src/config/runtimeConfig.js'),
  import('../../src/ctdms/snapshotBackup.js')
]);

async function createIsolatedPool(connectionLimit = 4) {
  return mysql.createPool({
    host: DB_HOST,
    port: DB_PORT,
    user: ISO_USER,
    password: ISO_PASS,
    database: ISO_DB,
    waitForConnections: true,
    connectionLimit
  });
}

describe('CTDMS Phase 5 Stage 04 — Outbox Recovery, Retry Reliability, Idempotency, Concurrency & Retention', () => {
  let isoConn;
  let poolA;
  let poolB;
  let tmpDir;
  let baselineSnapshot;

  async function cleanupStage04Outbox() {
    await isoConn.query("DELETE FROM cache_invalidation_outbox WHERE operation_id LIKE 'stage04-%'");
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-stage04-outbox-'));
    isoConn = await mysql.createConnection({
      host: DB_HOST,
      port: DB_PORT,
      user: ISO_USER,
      password: ISO_PASS,
      database: ISO_DB
    });
    poolA = await createIsolatedPool(4);
    poolB = await createIsolatedPool(4);

    assert.equal(await hasOutboxTable(isoConn), true);
    const [[snap]] = await isoConn.query(
      `SELECT
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_ei`
    );
    baselineSnapshot = snap;
  });

  beforeEach(async () => {
    await cleanupStage04Outbox();
    readCache.setEnabled(true);
    readCache.clear();
  });

  after(async () => {
    stopOutboxRecoveryPoller();
    await cleanupStage04Outbox().catch(() => {});
    if (poolA) await poolA.end().catch(() => {});
    if (poolB) await poolB.end().catch(() => {});
    if (isoConn) await isoConn.end().catch(() => {});
    await closePool().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Stage 04A: Recovers DB status-update failure after disk emission cleanly and respects safe poller defaults', async () => {
    const handoffDir = path.join(tmpDir, 's4a-ack-fail');
    fs.mkdirSync(handoffDir, { recursive: true });
    const opId = 'stage04-ack-fail-1';

    const entry = await enqueueOutboxEvent(isoConn, {
      operationId: opId,
      operationType: 'cims_mutation',
      targetDatabase: ISO_DB,
      planHash: `plan:${opId}`,
      stateId: 28,
      stateSlug: 'west-bengal',
      districtId: 21,
      districtSlug: 'purulia',
      affectedPlaceIds: [78],
      affectedPlaceSlugs: ['ayodhya-hills-ajodhya-hills']
    });

    // Inject transient DB failure specifically during status UPDATE after disk publish succeeds
    let updateCalls = 0;
    const flakyConn = {
      query: async (sql, params) => {
        if (typeof sql === 'string' && sql.includes('UPDATE cache_invalidation_outbox')) {
          updateCalls += 1;
          const dbErr = new Error('Simulated transient MySQL connection drop during ack update');
          dbErr.code = 'PROTOCOL_CONNECTION_LOST';
          throw dbErr;
        }
        return isoConn.query(sql, params);
      }
    };

    const failAckRes = await dispatchOutboxRow(
      flakyConn,
      {
        id: entry.outboxId,
        event_id: entry.event.eventId,
        target_database: ISO_DB,
        delivery_status: 'pending',
        attempt_count: 0,
        payload_json: entry.event
      },
      { handoffDir, expectedTargetDatabase: ISO_DB }
    );
    assert.equal(failAckRes.published, false);
    assert.equal(failAckRes.handoffEmitted, true);
    assert.equal(failAckRes.deliveryPhase, 'db_status_update_failed');
    assert.equal(updateCalls, 2);

    // Row remains safely recoverable in DB as 'pending' even though handoff JSON hit disk
    const [[rowStillPending]] = await isoConn.query(
      'SELECT delivery_status, attempt_count FROM cache_invalidation_outbox WHERE id = ?',
      [entry.outboxId]
    );
    assert.equal(rowStillPending.delivery_status, 'pending');
    assert.equal(Number(rowStillPending.attempt_count), 0);

    // Worker startup recovery completes DB transition cleanly, and consumer deduplicates idempotently
    const workerRec = await recoverPendingOutboxOnWorkerStart({
      pool: poolA,
      targetDatabase: ISO_DB,
      handoffDir,
      ignoreRetrySchedule: true
    });
    assert.equal(workerRec.outboxAvailable, true);
    assert.equal(workerRec.publishedCount, 1);

    const [[rowPublished]] = await isoConn.query(
      'SELECT delivery_status, attempt_count FROM cache_invalidation_outbox WHERE id = ?',
      [entry.outboxId]
    );
    assert.equal(rowPublished.delivery_status, 'published');
    assert.equal(Number(rowPublished.attempt_count), 1);

    const cache = new BoundedReadCache({ enabled: true });
    cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { spots: ['stale'] }, {
      tags: ['district_places:west-bengal:purulia']
    });
    const consumer = new CtdmsInvalidationConsumer({
      handoffDir,
      checkpointFile: path.join(tmpDir, 's4a-ckpt.json'),
      cache,
      targetDatabase: ISO_DB
    });
    const firstPass = await consumer.consumeAllPending(poolA);
    assert.equal(firstPass.fileStats.processedCount, 1);
    assert.equal(firstPass.outboxStats.duplicateSkippedCount, 1);
    assert.equal(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null);

    // Safe startup configuration keeps outbox background poller disabled under NODE_ENV=test / safe defaults
    assert.equal(startOutboxRecoveryPoller(1000, { poolGetter: () => poolA, handoffDir }), false);
    stopOutboxRecoveryPoller();
  });

  test('Stage 04B: Bounded retries, permanent quarantine, secret redaction, tamper rejection & authorized replay', async () => {
    const blockedPath = path.join(tmpDir, 's4b-blocked-file');
    fs.writeFileSync(blockedPath, 'not-a-directory');
    const healthyDir = path.join(tmpDir, 's4b-healthy-dir');
    fs.mkdirSync(healthyDir, { recursive: true });

    const opPerm = 'stage04-perm-fail-1';
    const entryPerm = await enqueueOutboxEvent(isoConn, {
      operationId: opPerm,
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: `plan:${opPerm}`,
      stateId: 28,
      stateSlug: 'west-bengal',
      districtId: 21,
      districtSlug: 'purulia'
    });

    // Verify backoff progression and cap
    assert.equal(computeRetryDelayMs(1, { baseBackoffMs: 100, maxBackoffMs: 350 }), 100);
    assert.equal(computeRetryDelayMs(2, { baseBackoffMs: 100, maxBackoffMs: 350 }), 200);
    assert.equal(computeRetryDelayMs(3, { baseBackoffMs: 100, maxBackoffMs: 350 }), 350);

    // Attempt 1 & 2 stay pending (not due without ignoreRetrySchedule because next_retry_at > NOW)
    const f1 = await flushPendingOutbox(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: blockedPath,
      maxAttempts: 3,
      baseBackoffMs: 5000,
      maxBackoffMs: 10000,
      ignoreRetrySchedule: true
    });
    assert.equal(f1.deferredCount, 1);

    // Without ignoreRetrySchedule, backoff window prevents immediate retry storm
    const dueNow = await flushPendingOutbox(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: healthyDir,
      maxAttempts: 3,
      ignoreRetrySchedule: false
    });
    assert.equal(dueNow.scannedCount, 0);

    const f2 = await flushPendingOutbox(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: blockedPath,
      maxAttempts: 3,
      baseBackoffMs: 100,
      ignoreRetrySchedule: true
    });
    assert.equal(f2.deferredCount, 1);

    const f3 = await flushPendingOutbox(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: blockedPath,
      maxAttempts: 3,
      baseBackoffMs: 100,
      ignoreRetrySchedule: true
    });
    assert.equal(f3.permanentFailedCount, 1);

    // Failed_permanent events MUST NOT replay automatically on flush or direct dispatch
    const autoFlushAfterPerm = await flushPendingOutbox(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: healthyDir,
      ignoreRetrySchedule: true
    });
    assert.equal(autoFlushAfterPerm.scannedCount, 0);

    const [[permDbRow]] = await isoConn.query('SELECT * FROM cache_invalidation_outbox WHERE id = ?', [entryPerm.outboxId]);
    assert.equal(permDbRow.delivery_status, 'failed_permanent');
    assert.equal(Number(permDbRow.attempt_count), 3);

    const unauthDirect = await dispatchOutboxRow(poolA, permDbRow, { handoffDir: healthyDir });
    assert.equal(unauthDirect.published, false);
    assert.equal(unauthDirect.skippedPermanent, true);

    await assert.rejects(
      () => replayFailedOutboxEvent(poolA, { operationId: opPerm, handoffDir: healthyDir, authorized: false }),
      /OUTBOX_REPLAY_UNAUTHORIZED/
    );

    const replayRes = await replayFailedOutboxEvent(poolA, {
      operationId: opPerm,
      targetDatabase: ISO_DB,
      handoffDir: healthyDir,
      authorized: true
    });
    assert.equal(replayRes.replayed, true);
    assert.equal(replayRes.deliveryStatus, 'published');

    // Secret sanitization in last_error + tampered payload rejection BEFORE disk emission
    const opTampered = 'stage04-tampered-digest-1';
    const corruptPayload = {
      contractVersion: '1.0.0',
      eventId: 'ctdms-inv-0000000000000000',
      eventDigest: '0'.repeat(64),
      targetDatabase: ISO_DB,
      stateSlug: 'west-bengal',
      districtSlug: 'purulia',
      affectedApiResources: ['district_places:west-bengal:purulia']
    };
    await isoConn.query(
      `INSERT INTO cache_invalidation_outbox (event_id, operation_id, operation_type, target_database, event_digest, state_slug, district_slug, payload_json, delivery_status)
       VALUES (?, ?, 'ctdms_apply', ?, ?, 'west-bengal', 'purulia', ?, 'pending')`,
      [corruptPayload.eventId, opTampered, ISO_DB, corruptPayload.eventDigest, JSON.stringify(corruptPayload)]
    );
    const corruptFlush = await flushPendingOutbox(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: healthyDir,
      ignoreRetrySchedule: true
    });
    assert.equal(corruptFlush.permanentFailedCount, 1);
    assert.equal(fs.existsSync(path.join(healthyDir, `${corruptPayload.eventId}.json`)), false);
  });

  test('Stage 04C: FOR UPDATE SKIP LOCKED prevents concurrent duplicate work and consumer recovers out-of-order commits', async () => {
    const handoffDir = path.join(tmpDir, 's4c-conc-handoff');
    fs.mkdirSync(handoffDir, { recursive: true });

    // Seed 6 due pending events across 6 distinct districts/places
    const opIds = [];
    for (let i = 0; i < 6; i += 1) {
      const opId = `stage04-conc-flush-${i}`;
      opIds.push(opId);
      await enqueueOutboxEvent(isoConn, {
        operationId: opId,
        operationType: 'cims_mutation',
        targetDatabase: ISO_DB,
        planHash: `plan:${opId}`,
        stateId: 28,
        stateSlug: 'west-bengal',
        districtId: 21,
        districtSlug: 'purulia',
        affectedPlaceIds: [78 + i],
        affectedPlaceSlugs: [`synth-place-${i}`]
      });
    }

    let emitCalls = 0;
    const countingConsumer = () => {
      emitCalls += 1;
    };

    // Launch two independent InnoDB pools claiming simultaneously -> total published must equal exact 6 (0 duplicates!)
    const [resA, resB] = await Promise.all([
      flushPendingOutbox(poolA, { targetDatabase: ISO_DB, handoffDir, consumer: countingConsumer, ignoreRetrySchedule: true }),
      flushPendingOutbox(poolB, { targetDatabase: ISO_DB, handoffDir, consumer: countingConsumer, ignoreRetrySchedule: true })
    ]);
    assert.equal(resA.publishedCount + resB.publishedCount, 6);
    assert.equal(emitCalls, 6, 'Concurrent workers must emit each pending event once without duplicate work');

    // Out-of-order auto-increment InnoDB commit: ConnA reserves lower id_A, ConnB commits higher id_B first
    const connA = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
    const connB = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
    try {
      const oooConsumerCache = new BoundedReadCache({ enabled: true });
      const oooConsumer = new CtdmsInvalidationConsumer({
        handoffDir: path.join(tmpDir, 's4c-ooo-ckpt'),
        cache: oooConsumerCache,
        targetDatabase: ISO_DB
      });
      // Advance consumer cursor past any pre-existing baseline outbox rows before seeding caches
      await oooConsumer.consumePendingOutbox(poolA);

      const evA = await (async () => {
        await connA.beginTransaction();
        return enqueueOutboxEvent(connA, {
          operationId: 'stage04-ooo-first-insert-late-commit',
          operationType: 'ctdms_apply',
          targetDatabase: ISO_DB,
          planHash: 'ooo-a',
          stateId: 28,
          stateSlug: 'west-bengal',
          districtId: 21,
          districtSlug: 'purulia',
          affectedPlaceIds: [78],
          affectedPlaceSlugs: ['ayodhya-hills-ajodhya-hills']
        });
      })();

      await connB.beginTransaction();
      const evB = await enqueueOutboxEvent(connB, {
        operationId: 'stage04-ooo-second-insert-early-commit',
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: 'ooo-b',
        stateId: 28,
        stateSlug: 'west-bengal',
        districtId: 6,
        districtSlug: 'darjeeling',
        affectedPlaceIds: [280],
        affectedPlaceSlugs: ['batasia-loop']
      });
      await connB.commit();
      assert.ok(evA.outboxId < evB.outboxId, `Expected id_A (${evA.outboxId}) < id_B (${evB.outboxId})`);

      // Seed both caches AFTER priming baseline cursor so only uncommitted A stays warm
      oooConsumerCache.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { ok: 1 }, { tags: ['district_places:west-bengal:purulia'] });
      oooConsumerCache.set(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling'), { ok: 1 }, { tags: ['district_places:west-bengal:darjeeling'] });

      await isoConn.query('UPDATE cache_invalidation_outbox SET delivery_status = ? WHERE id = ?', ['published', evB.outboxId]);
      // Poll while id_A is uncommitted -> consumes id_B cleanly & advances high-water cursor past id_A
      const firstPoll = await oooConsumer.consumePendingOutbox(poolA);
      assert.equal(firstPoll.processedCount, 1);
      assert.equal(oooConsumerCache.get(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling')), null);
      assert.ok(oooConsumerCache.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')));
      assert.ok(oooConsumer.pendingGapIds.has(evA.outboxId), 'Gap tracker must record skipped uncommitted auto-increment ID');

      // Now commit delayed transaction A
      await connA.commit();
      const secondPoll = await oooConsumer.consumePendingOutbox(poolA);
      assert.equal(secondPoll.processedCount, 1);
      assert.equal(secondPoll.duplicateSkippedCount, 0);
      assert.equal(oooConsumerCache.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null);
      assert.equal(oooConsumer.pendingGapIds.has(evA.outboxId), false);
    } finally {
      await connA.rollback().catch(() => {});
      await connB.rollback().catch(() => {});
      await connA.end().catch(() => {});
      await connB.end().catch(() => {});
    }
  });

  test('Stage 04D: Bounded retention cleanup supports dryRun, retainHistoryFiles=0, cutoff boundaries & preserves active/failed rows', async () => {
    const cleanDir = path.join(tmpDir, 's4d-clean');
    fs.mkdirSync(cleanDir, { recursive: true });

    // Create 12 expired published rows to verify bounded batching (batchSize=5 -> 3 batches)
    for (let i = 0; i < 12; i += 1) {
      const op = `stage04-ret-exp-pub-${i}`;
      const e = await enqueueOutboxEvent(isoConn, {
        operationId: op,
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: `ret-${i}`,
        stateId: 28,
        stateSlug: 'west-bengal',
        districtId: 21,
        districtSlug: 'purulia'
      });
      await isoConn.query(
        "UPDATE cache_invalidation_outbox SET delivery_status = 'published', expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 2 HOUR) WHERE id = ?",
        [e.outboxId]
      );
      fs.writeFileSync(path.join(cleanDir, `${e.event.eventId}.json`), JSON.stringify(e.event));
    }

    // Expired acknowledged & foreign_ignored rows -> eligible for cleanup
    const eAck = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-ret-exp-ack',
      operationType: 'cims_mutation',
      targetDatabase: ISO_DB,
      planHash: 'ret-ack',
      stateId: 28,
      stateSlug: 'west-bengal'
    });
    await isoConn.query(
      "UPDATE cache_invalidation_outbox SET delivery_status = 'acknowledged', expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 HOUR) WHERE id = ?",
      [eAck.outboxId]
    );

    const eFor = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-ret-exp-foreign',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'ret-for',
      stateId: 28,
      stateSlug: 'west-bengal'
    });
    await isoConn.query(
      "UPDATE cache_invalidation_outbox SET delivery_status = 'foreign_ignored', expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 HOUR) WHERE id = ?",
      [eFor.outboxId]
    );

    // Non-expired published, NULL-expiry published, expired pending, and expired failed_permanent -> MUST BE PRESERVED!
    const eRecent = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-ret-recent-pub',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'ret-recent',
      stateId: 28,
      stateSlug: 'west-bengal'
    });
    await isoConn.query(
      "UPDATE cache_invalidation_outbox SET delivery_status = 'published', expires_at = DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 1 HOUR) WHERE id = ?",
      [eRecent.outboxId]
    );

    const eNull = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-ret-null-exp',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'ret-null',
      stateId: 28,
      stateSlug: 'west-bengal'
    });
    await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status = 'published', expires_at = NULL WHERE id = ?", [eNull.outboxId]);

    const ePend = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-ret-exp-pending',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'ret-pend',
      stateId: 28,
      stateSlug: 'west-bengal'
    });
    await isoConn.query("UPDATE cache_invalidation_outbox SET expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 3 HOUR) WHERE id = ?", [ePend.outboxId]);

    const eFail = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-ret-exp-failed',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'ret-fail',
      stateId: 28,
      stateSlug: 'west-bengal'
    });
    await isoConn.query(
      "UPDATE cache_invalidation_outbox SET delivery_status = 'failed_permanent', expires_at = DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 3 HOUR) WHERE id = ?",
      [eFail.outboxId]
    );

    // Default without verified consumer checkpoints or explicit time-retention override fails closed
    const failClosedDefault = await cleanupOutboxAndHandoffArtifacts(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: cleanDir,
      retainHistoryFiles: 0,
      batchSize: 5
    });
    assert.equal(failClosedDefault.blockedByUnverifiedConsumerCoverage, true);
    assert.equal(failClosedDefault.deletedDbRows, 0);
    assert.equal(failClosedDefault.prunedDiskFiles, 0);

    // Dry-run preview with explicit time-retention authorization mutates zero DB rows and zero files
    const preview = await cleanupOutboxAndHandoffArtifacts(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: cleanDir,
      retainHistoryFiles: 0,
      batchSize: 5,
      dryRun: true,
      allowUnverifiedTimeRetention: true
    });
    assert.equal(preview.dryRun, true);
    assert.equal(preview.deletedDbRows, 0);
    assert.equal(preview.wouldDeleteDbRows, 14);
    assert.equal(preview.prunedDiskFiles, 0);
    assert.equal(preview.wouldPruneDiskFiles, 12);
    assert.ok(preview.preservedCounts.pending >= 1);
    assert.ok(preview.preservedCounts.failed_permanent >= 1);
    assert.ok(preview.preservedCounts.non_expired_terminal >= 2);

    // Actual cleanup runs bounded batches (14 rows at batchSize 5 => 3 batches) & prunes all 12 files (retainHistoryFiles=0)
    const cleaned = await cleanupOutboxAndHandoffArtifacts(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: cleanDir,
      retainHistoryFiles: 0,
      batchSize: 5,
      allowUnverifiedTimeRetention: true
    });
    assert.equal(cleaned.dryRun, false);
    assert.equal(cleaned.deletedDbRows, 14);
    assert.equal(cleaned.batchesExecuted, 3);
    assert.equal(cleaned.prunedDiskFiles, 12);
    assert.equal(fs.readdirSync(cleanDir).filter((f) => f.startsWith('ctdms-inv-')).length, 0);

    // Confirm protected rows survived intact
    const [survivors] = await isoConn.query(
      "SELECT operation_id FROM cache_invalidation_outbox WHERE operation_id IN ('stage04-ret-recent-pub', 'stage04-ret-null-exp', 'stage04-ret-exp-pending', 'stage04-ret-exp-failed')"
    );
    assert.equal(survivors.length, 4);
  });

  test('Stage 04E & Performance: Cross-stage kill-switch/CORS/EXPLAIN index verification & bounded 50-event recovery timing', async () => {
    const perfDir = path.join(tmpDir, 's4e-perf');
    fs.mkdirSync(perfDir, { recursive: true });

    // Confirm idx_outbox_poll and idx_outbox_expires plan usage on MySQL
    const [pollPlan] = await isoConn.query(
      `EXPLAIN SELECT * FROM cache_invalidation_outbox
        WHERE delivery_status = 'pending' AND next_retry_at <= CURRENT_TIMESTAMP(3)
        ORDER BY id ASC LIMIT 50`
    );
    const [expPlan] = await isoConn.query(
      `EXPLAIN SELECT COUNT(*) FROM cache_invalidation_outbox
        WHERE delivery_status IN ('published', 'acknowledged', 'foreign_ignored')
          AND expires_at IS NOT NULL AND expires_at <= CURRENT_TIMESTAMP(3)`
    );
    assert.ok(pollPlan[0].possible_keys?.includes('idx_outbox_poll'), `Expected idx_outbox_poll in ${JSON.stringify(pollPlan)}`);
    assert.ok(expPlan[0].possible_keys?.includes('idx_outbox_expires'), `Expected idx_outbox_expires in ${JSON.stringify(expPlan)}`);

    // Seed bounded 50-event backlog & measure real recovery throughput
    for (let i = 0; i < 50; i += 1) {
      await enqueueOutboxEvent(isoConn, {
        operationId: `stage04-perf-${i}`,
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: `perf-${i}`,
        stateId: 28,
        stateSlug: 'west-bengal',
        districtId: 21,
        districtSlug: 'purulia'
      });
    }
    const t0 = performance.now();
    const perfFlush = await flushPendingOutbox(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: perfDir,
      limit: 50,
      ignoreRetrySchedule: true
    });
    const elapsedMs = performance.now() - t0;
    assert.equal(perfFlush.publishedCount, 50);
    assert.ok(elapsedMs < 10000, `Expected 50-event outbox recovery well under 10s, observed ${elapsedMs.toFixed(1)}ms`);

    // Cross-stage HTTP compatibility: ENABLE_READ_CACHE=true -> HIT -> consumer invalidation -> MISS -> kill switch BYPASS + CORS Vary
    const resCold = await request(app).get('/api/states/west-bengal/districts/purulia/places').set('Origin', 'http://localhost:3000');
    assert.equal(resCold.status, 200);
    assert.equal(resCold.headers['x-cache'], 'MISS');
    assert.ok(resCold.headers.vary?.toLowerCase().includes('origin'));

    const resWarm = await request(app).get('/api/states/west-bengal/districts/purulia/places').set('Origin', 'http://localhost:3000');
    assert.equal(resWarm.status, 200);
    assert.equal(resWarm.headers['x-cache'], 'HIT');

    const ckptConsumer = new CtdmsInvalidationConsumer({
      handoffDir: perfDir,
      checkpointFile: path.join(tmpDir, 's4e-ckpt.json'),
      cache: readCache,
      targetDatabase: ISO_DB
    });
    const invStats = await ckptConsumer.consumeAllPending(poolA);
    assert.ok(invStats.processedCount >= 1);

    const resPostInv = await request(app).get('/api/states/west-bengal/districts/purulia/places').set('Origin', 'http://localhost:3000');
    assert.equal(resPostInv.status, 200);
    assert.equal(resPostInv.headers['x-cache'], 'MISS');

    // Kill switch bypass while keeping CORS Vary intact
    readCache.setEnabled(false);
    const resBypass = await request(app)
      .get('/api/states/west-bengal/districts/purulia/places')
      .set('Origin', 'http://localhost:3000')
      .set('If-None-Match', resCold.headers.etag || '*');
    assert.equal(resBypass.status, 200);
    assert.equal(resBypass.headers['x-cache'], 'BYPASS');
    assert.equal(resBypass.headers['cache-control'], 'no-store');
    assert.equal(resBypass.headers.etag, undefined);
    assert.ok(resBypass.headers.vary?.toLowerCase().includes('origin'));
    assert.ok(resBypass.headers.vary?.toLowerCase().includes('accept-encoding'));
  });

  test('Checkpoint C: Gap tracking handles >200 sparse holes, exact retention boundaries, coalescing, restart, checkpoint/DB errors & simultaneous reverse commits', async () => {
    const ckptDir = path.join(tmpDir, 'ckpt-c');
    fs.mkdirSync(ckptDir, { recursive: true });
    const cache = new BoundedReadCache({ enabled: true });

    // 1. Sparse > 200 gaps + multiple simultaneous reverse commits (conn1 < conn2 < conn3 committed 3 -> 1 -> 2)
    const c1 = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
    const c2 = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
    const c3 = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
    const cRoll = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });

    try {
      const consumer = new CtdmsInvalidationConsumer({
        handoffDir: ckptDir,
        checkpointFile: path.join(ckptDir, 'ckpt.json'),
        cache,
        targetDatabase: ISO_DB,
        gapRetentionMs: 60000
      });
      await consumer.consumePendingOutbox(poolA); // Prime cursor on baseline

      await c1.beginTransaction();
      const e1 = await enqueueOutboxEvent(c1, {
        operationId: 'stage04-c-rev-1',
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: 'c-1',
        stateSlug: 'west-bengal',
        districtSlug: 'purulia'
      });

      // Inject 210 rolled-back gaps (> MAX_TRACKED_GAPS=200) between e1 and e2
      for (let i = 0; i < 210; i += 1) {
        await cRoll.beginTransaction();
        await enqueueOutboxEvent(cRoll, {
          operationId: `stage04-c-rb-${i}`,
          operationType: 'ctdms_apply',
          targetDatabase: ISO_DB,
          planHash: `rb-${i}`,
          stateSlug: 'west-bengal'
        });
        await cRoll.rollback();
      }

      await c2.beginTransaction();
      const e2 = await enqueueOutboxEvent(c2, {
        operationId: 'stage04-c-rev-2',
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: 'c-2',
        stateSlug: 'west-bengal',
        districtSlug: 'bankura'
      });

      await c3.beginTransaction();
      const e3 = await enqueueOutboxEvent(c3, {
        operationId: 'stage04-c-rev-3',
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: 'c-3',
        stateSlug: 'west-bengal',
        districtSlug: 'darjeeling'
      });

      // Commit 3 first
      await c3.commit();
      cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling'), { v: 1 }, { tags: ['district_places:west-bengal:darjeeling'] });
      cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { v: 1 }, { tags: ['district_places:west-bengal:purulia'] });
      cache.set(CACHE_KEYS.districtPlaces('west-bengal', 'bankura'), { v: 1 }, { tags: ['district_places:west-bengal:bankura'] });

      const poll1 = await consumer.consumePendingOutbox(poolA);
      assert.equal(poll1.processedCount, 1);
      assert.equal(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling')), null);
      assert.ok(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')));
      assert.ok(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'bankura')));
      assert.equal(consumer.pendingGapIds.has(e1.outboxId), true, 'Must retain sparse gap >200 IDs below cursor');
      assert.equal(consumer.pendingGapIds.has(e2.outboxId), true);
      assert.ok(consumer.pendingGapRanges.length <= 200);

      // Commit 1 while 2 remains open -> Poll 2 catches e1 across 210+ ID gap!
      await c1.commit();
      const poll2 = await consumer.consumePendingOutbox(poolA);
      assert.equal(poll2.processedCount, 1);
      assert.equal(poll2.duplicateSkippedCount, 0);
      assert.equal(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null);
      assert.equal(consumer.pendingGapIds.has(e1.outboxId), false);
      assert.equal(consumer.pendingGapIds.has(e2.outboxId), true);

      // Simulate consumer restart BEFORE e2 commits -> fresh instance hydrates durable cursor + unresolved gap from ckpt.json & recovers e2 immediately!
      await c2.commit();
      const restartedConsumer = new CtdmsInvalidationConsumer({
        handoffDir: ckptDir,
        checkpointFile: path.join(ckptDir, 'ckpt.json'),
        cache,
        targetDatabase: ISO_DB
      });
      const pollRestart = await restartedConsumer.consumePendingOutbox(poolA);
      assert.equal(pollRestart.processedCount, 1);
      assert.equal(pollRestart.duplicateSkippedCount, 0);
      assert.equal(cache.get(CACHE_KEYS.districtPlaces('west-bengal', 'bankura')), null);

      // Replaying from before e1 still deduplicates all 3 committed events cleanly
      restartedConsumer.lastOutboxId = Number(e1.outboxId) - 1;
      const pollReplayDup = await restartedConsumer.consumePendingOutbox(poolA);
      assert.equal(pollReplayDup.processedCount, 0);
      assert.ok(pollReplayDup.duplicateSkippedCount >= 3);

      // 2. Deterministic gapRetentionMs boundary: exactly at boundary (kept), past boundary (pruned), plus >200 range coalescing
      const realNow = Date.now;
      let fakeNow = 1_000_000;
      Date.now = () => fakeNow;
      try {
        const bConsumer = new CtdmsInvalidationConsumer({
          handoffDir: ckptDir,
          checkpointFile: path.join(ckptDir, 'ckpt-boundary.json'),
          cache: new BoundedReadCache({ enabled: true }),
          targetDatabase: ISO_DB,
          gapRetentionMs: 60000
        });
        // Seed 205 disjoint single-ID ranges to verify >200 coalescing keeps count <= 200 without dropping ID coverage
        bConsumer.lastOutboxId = 5000;
        bConsumer.pendingGapRanges = [];
        for (let g = 1; g <= 205; g += 1) {
          bConsumer.pendingGapRanges.push({ startId: g * 2, endId: g * 2, firstSeenMs: fakeNow });
        }
        // Trigger coalescing step cleanly
        await bConsumer.consumePendingOutbox(poolA);
        assert.ok(bConsumer.pendingGapRanges.length <= 200, 'Coalesced ranges must stay bounded <= 200');
        assert.equal(bConsumer.pendingGapIds.has(2), true);
        assert.equal(bConsumer.pendingGapIds.has(410), true);

        // Boundaries: 59,999ms & 60,000ms stay in hot pendingGapRanges; 60,001ms promotes cleanly to lateGapRanges (NO silent loss!)
        fakeNow = 1_059_999;
        await bConsumer.consumePendingOutbox(poolA);
        assert.ok(bConsumer.pendingGapRanges.length > 0, 'At 59,999ms gap stays in hot tier');
        assert.equal(bConsumer.lateGapRanges.length, 0);

        fakeNow = 1_060_000;
        await bConsumer.consumePendingOutbox(poolA);
        assert.ok(bConsumer.pendingGapRanges.length > 0, 'Exact 60,000ms boundary stays in hot tier');
        assert.equal(bConsumer.lateGapRanges.length, 0);

        // At 1_060_001 (diff === 60,001 > gapRetentionMs) promotes from hot tier -> lateGapRanges (retained for reconciliation!)
        fakeNow = 1_060_001;
        await bConsumer.consumePendingOutbox(poolA);
        assert.equal(bConsumer.pendingGapRanges.length, 0, 'Hot tier clears past 60,000ms');
        assert.ok(bConsumer.lateGapRanges.length > 0, 'Late tier preserves ranges past 60,000ms instead of dropping them');
        assert.equal(bConsumer.pendingGapIds.has(2), true);
        assert.equal(bConsumer.pendingGapIds.has(410), true);
      } finally {
        Date.now = realNow;
      }

      // 3. Checkpoint persistence failure during recovery does NOT advance lastOutboxId; DB failure throws cleanly without advancing cursor
      const errConsumer = new CtdmsInvalidationConsumer({
        handoffDir: ckptDir,
        checkpointFile: path.join(ckptDir, 'ckpt-err.json'),
        cache: new BoundedReadCache({ enabled: true }),
        targetDatabase: ISO_DB
      });
      errConsumer.saveCheckpoint = () => {
        throw new Error('EIO_SIMULATED_CHECKPOINT_WRITE_FAIL');
      };
      await assert.rejects(() => errConsumer.consumePendingOutbox(poolA), /EIO_SIMULATED_CHECKPOINT_WRITE_FAIL/);
      assert.equal(errConsumer.lastOutboxId, 0, 'Cursor must not advance when saveCheckpoint fails');

      await assert.rejects(
        () => errConsumer.consumePendingOutbox({
          query: async () => {
            const dbErr = new Error('DB_POLL_LOST');
            dbErr.code = 'PROTOCOL_CONNECTION_LOST';
            throw dbErr;
          }
        }),
        /DB_POLL_LOST/
      );
      assert.equal(errConsumer.lastOutboxId, 0);
    } finally {
      await c1.rollback().catch(() => {});
      await c2.rollback().catch(() => {});
      await c3.rollback().catch(() => {});
      await cRoll.rollback().catch(() => {});
      await c1.end().catch(() => {});
      await c2.end().catch(() => {});
      await c3.end().catch(() => {});
      await cRoll.end().catch(() => {});
    }
  });

  test('Checkpoints D, E & F: Runtime constants, outer-tx rollback, concurrent cleanup/flush, secret redaction, concurrent replay race & no HTTP replay route', async () => {
    assert.equal(DEFAULT_OUTBOX_BASE_BACKOFF_MS, 1000);
    assert.equal(DEFAULT_OUTBOX_MAX_BACKOFF_MS, 60000);
    assert.equal(DEFAULT_OUTBOX_MAX_ATTEMPTS, 5);
    assert.equal(DEFAULT_OUTBOX_RETENTION_HOURS, 168);
    assert.equal(DEFAULT_CLEANUP_BATCH_SIZE, 500);
    assert.equal(DEFAULT_CLEANUP_MAX_BATCHES, 20);

    const raceDir = path.join(tmpDir, 'df-race');
    fs.mkdirSync(raceDir, { recursive: true });

    // Outer transaction rollback isolation: flushPendingOutbox inside uncommitted outer tx respects caller rollback
    const outerConn = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
    try {
      await outerConn.beginTransaction();
      await enqueueOutboxEvent(outerConn, {
        operationId: 'stage04-d-outer-rb',
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: 'outer-rb',
        stateSlug: 'west-bengal'
      });
      const outerFlush = await flushPendingOutbox(outerConn, {
        targetDatabase: ISO_DB,
        handoffDir: raceDir,
        ignoreRetrySchedule: true
      });
      assert.equal(outerFlush.publishedCount, 1);
      await outerConn.rollback();
      const [[afterRb]] = await isoConn.query("SELECT COUNT(*) AS cnt FROM cache_invalidation_outbox WHERE operation_id = 'stage04-d-outer-rb'");
      assert.equal(Number(afterRb.cnt), 0, 'Outer transaction rollback must roll back outbox writes without internal commit');
    } finally {
      await outerConn.rollback().catch(() => {});
      await outerConn.end().catch(() => {});
    }

    // Error secret redaction verification
    const eRed = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-e-redact',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'redact',
      stateSlug: 'west-bengal'
    });
    const secretThrowingDir = path.join(tmpDir, 'redact-blocker');
    fs.writeFileSync(secretThrowingDir, 'file');
    const redFail = await dispatchOutboxRow(
      poolA,
      { id: eRed.outboxId, event_id: eRed.event.eventId, target_database: ISO_DB, delivery_status: 'pending', attempt_count: 0, payload_json: eRed.event },
      { handoffDir: secretThrowingDir, consumer: () => { throw new Error('Failed connect password=supersecret_pw token=tok_999 secret=sec_123'); }, maxAttempts: 5 }
    );
    // Blocked file triggers EEXIST before consumer, test consumer redaction explicitly on healthyDir
    await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status='pending', attempt_count=0, last_error=NULL WHERE id=?", [eRed.outboxId]);
    const redFail2 = await dispatchOutboxRow(
      poolA,
      { id: eRed.outboxId, event_id: eRed.event.eventId, target_database: ISO_DB, delivery_status: 'pending', attempt_count: 0, payload_json: eRed.event },
      { handoffDir: raceDir, consumer: () => { throw new Error('Connection failed password=raw_secret_val token=raw_tok secret=raw_sec'); }, maxAttempts: 5 }
    );
    assert.equal(redFail2.published, false);
    assert.equal(redFail2.error.includes('raw_secret_val'), false);
    assert.equal(redFail2.error.includes('raw_tok'), false);
    assert.equal(redFail2.error.includes('raw_sec'), false);
    assert.match(redFail2.error, /\[REDACTED\]/);

    // Checkpoint F: Non-boolean replay auth, foreign DB replay, corrupt replay preservation, concurrent replay claim & zero HTTP replay route
    for (const badAuth of [undefined, null, false, 'true', 1, {}, []]) {
      await assert.rejects(
        () => replayFailedOutboxEvent(poolA, { operationId: 'stage04-e-redact', authorized: badAuth, handoffDir: raceDir }),
        /OUTBOX_REPLAY_UNAUTHORIZED/
      );
    }

    // Non-boolean allowPermanentReplay / forceRedispatch must not bypass dispatchOutboxRow guards
    await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status='failed_permanent', attempt_count=5, last_error='kept-err' WHERE id=?", [eRed.outboxId]);
    const [[permRedRow]] = await isoConn.query('SELECT * FROM cache_invalidation_outbox WHERE id=?', [eRed.outboxId]);
    const bypassTry = await dispatchOutboxRow(poolA, permRedRow, { handoffDir: raceDir, allowPermanentReplay: 'true' });
    assert.equal(bypassTry.skippedPermanent, true);

    const foreignReplay = await replayFailedOutboxEvent(poolA, {
      operationId: 'stage04-e-redact',
      targetDatabase: 'explore_india_phase4_test',
      authorized: true,
      handoffDir: raceDir
    });
    assert.equal(foreignReplay.replayed, false);
    assert.equal(foreignReplay.reason, 'FOREIGN_DATABASE_MISMATCH');

    // Concurrent replay race across poolA and poolB -> exactly 1 succeeds, 1 sees NOT_FAILED_PERMANENT / conflict
    let replayEmissions = 0;
    const [r1, r2] = await Promise.all([
      replayFailedOutboxEvent(poolA, {
        operationId: 'stage04-e-redact',
        targetDatabase: ISO_DB,
        authorized: true,
        handoffDir: raceDir,
        consumer: () => { replayEmissions += 1; }
      }),
      replayFailedOutboxEvent(poolB, {
        operationId: 'stage04-e-redact',
        targetDatabase: ISO_DB,
        authorized: true,
        handoffDir: raceDir,
        consumer: () => { replayEmissions += 1; }
      })
    ]);
    assert.equal(Number(r1.replayed) + Number(r2.replayed), 1, 'Concurrent manual replay must emit once');
    assert.equal(replayEmissions, 1);

    // Corrupt permanent row stays failed_permanent with original last_error & attempt_count untouched during authorized replay
    await isoConn.query(
      `INSERT INTO cache_invalidation_outbox (event_id, operation_id, operation_type, target_database, event_digest, state_slug, payload_json, delivery_status, attempt_count, last_error)
       VALUES ('ctdms-inv-dead000000000001', 'stage04-f-corrupt', 'ctdms_apply', ?, ?, 'west-bengal', '{"bad":true}', 'failed_permanent', 5, 'orig-err')`,
      [ISO_DB, '0'.repeat(64)]
    );
    const corruptReplay = await replayFailedOutboxEvent(poolA, {
      operationId: 'stage04-f-corrupt',
      targetDatabase: ISO_DB,
      authorized: true,
      handoffDir: raceDir
    });
    assert.equal(corruptReplay.replayed, false);
    assert.equal(corruptReplay.reason, 'INTEGRITY_CHECK_FAILED');
    const [[preservedCorrupt]] = await isoConn.query("SELECT delivery_status, attempt_count, last_error FROM cache_invalidation_outbox WHERE operation_id='stage04-f-corrupt'");
    assert.equal(preservedCorrupt.delivery_status, 'failed_permanent');
    assert.equal(Number(preservedCorrupt.attempt_count), 5);
    assert.equal(preservedCorrupt.last_error, 'orig-err');

    // No public or admin HTTP route exposes manual outbox replay (combined returns 404; public_api returns 503 CIMS_SEPARATED_PROCESS_REQUIRED)
    const prevRole = process.env.APP_ROLE;
    try {
      const comb404 = await request(app).post('/api/admin/outbox/replay').send({ authorized: true });
      assert.equal(comb404.status, 404);

      process.env.APP_ROLE = 'public_api';
      const pubSep = await request(app).post('/api/admin/outbox/replay').send({ authorized: true });
      assert.equal(pubSep.status, 503);

      process.env.APP_ROLE = 'cims_worker';
      const workerApp = createCimsWorkerApp();
      const adm404 = await request(workerApp)
        .post('/api/admin/outbox/replay')
        .set('x-cims-admin-key', S4_ADMIN_KEY)
        .send({ authorized: true });
      assert.equal(adm404.status, 404);
    } finally {
      if (prevRole === undefined) delete process.env.APP_ROLE;
      else process.env.APP_ROLE = prevRole;
    }
  });

  test('Checkpoints G & H: Retention protects active/unexpired disk files, normalizes bad config, handles maxBatches/concurrent cleanup & enforces poller single-flight shutdown', async () => {
    const protDir = path.join(tmpDir, 'gh-prot');
    fs.mkdirSync(protDir, { recursive: true });

    // Seed pending, unexpired published, and expired published files -> retainHistoryFiles:0 must PROTECT pending & unexpired files!
    const ePend = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-g-pend-prot',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'gp1',
      stateSlug: 'west-bengal'
    });
    const eRecent = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-g-recent-prot',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'gr1',
      stateSlug: 'west-bengal'
    });
    await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status='published', expires_at=DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 2 HOUR) WHERE id=?", [eRecent.outboxId]);
    const eExp = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-g-exp-prune',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'ge1',
      stateSlug: 'west-bengal'
    });
    await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status='published', expires_at=DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 HOUR) WHERE id=?", [eExp.outboxId]);

    const pendFile = path.join(protDir, `${ePend.event.eventId}.json`);
    const recentFile = path.join(protDir, `${eRecent.event.eventId}.json`);
    const expFile = path.join(protDir, `${eExp.event.eventId}.json`);
    fs.writeFileSync(pendFile, JSON.stringify(ePend.event));
    fs.writeFileSync(recentFile, JSON.stringify(eRecent.event));
    fs.writeFileSync(expFile, JSON.stringify(eExp.event));

    // Concurrent cleanup across poolA & poolB + invalid config fallback (-5, 'abc', 999999)
    const [cResA, cResB] = await Promise.all([
      cleanupOutboxAndHandoffArtifacts(poolA, {
        targetDatabase: ISO_DB,
        handoffDir: protDir,
        retainHistoryFiles: 0,
        batchSize: -5,
        maxBatches: 'invalid',
        allowUnverifiedTimeRetention: true
      }),
      cleanupOutboxAndHandoffArtifacts(poolB, {
        targetDatabase: ISO_DB,
        handoffDir: protDir,
        retainHistoryFiles: 0,
        batchSize: 99999,
        maxBatches: -2,
        allowUnverifiedTimeRetention: true
      })
    ]);

    assert.equal(cResA.batchSize, DEFAULT_CLEANUP_BATCH_SIZE);
    assert.equal(cResA.maxBatches, DEFAULT_CLEANUP_MAX_BATCHES);
    assert.equal(cResB.batchSize, 2000);
    assert.equal(cResA.deletedDbRows + cResB.deletedDbRows, 1);
    assert.equal(fs.existsSync(pendFile), true, 'Disk file for pending row must be protected');
    assert.equal(fs.existsSync(recentFile), true, 'Disk file for unexpired published row must be protected');
    assert.equal(fs.existsSync(expFile), false, 'Expired disk file should be pruned');

    // Checkpoint H: Poller opt-in single-flight & clean shutdown wait
    const savedEnv = {
      NODE_ENV: process.env.NODE_ENV,
      APP_ROLE: process.env.APP_ROLE,
      DISABLE_CIMS_BACKGROUND_RECOVERY: process.env.DISABLE_CIMS_BACKGROUND_RECOVERY
    };
    try {
      process.env.NODE_ENV = 'development';
      process.env.APP_ROLE = 'cims_worker';
      process.env.DISABLE_CIMS_BACKGROUND_RECOVERY = 'false';

      let ticks = 0;
      let activeTicks = 0;
      let maxConcurrentTicks = 0;
      let releaseFirstTick;
      const tickBlocked = new Promise((r) => { releaseFirstTick = r; });

      const started = startOutboxRecoveryPoller(50, {
        poolGetter: () => poolA,
        runner: async () => {
          ticks += 1;
          activeTicks += 1;
          maxConcurrentTicks = Math.max(maxConcurrentTicks, activeTicks);
          if (ticks === 1) {
            await tickBlocked;
          }
          activeTicks -= 1;
        }
      });
      assert.equal(started, true);
      assert.equal(isOutboxRecoveryPollerRunning(), true);
      // Duplicate startup returns false cleanly
      assert.equal(startOutboxRecoveryPoller(50, { poolGetter: () => poolA }), false);

      // Wait until first tick enters runner, let 2 intervals elapse, verify single-flight prevents overlap
      await new Promise((r) => setTimeout(r, 175));
      assert.equal(maxConcurrentTicks, 1);
      assert.equal(ticks, 1, 'Overlapping tick must be skipped while previous recovery tick is active');

      // Initiate shutdown while first tick is still in-flight -> stopOutboxRecoveryPoller waits for completion
      let stopped = false;
      const stopPromise = stopOutboxRecoveryPoller({ waitForInFlight: true }).then(() => {
        stopped = true;
      });
      assert.equal(stopped, false);
      releaseFirstTick();
      await stopPromise;
      assert.equal(stopped, true);
      assert.equal(isOutboxRecoveryPollerRunning(), false);
    } finally {
      process.env.NODE_ENV = savedEnv.NODE_ENV;
      process.env.APP_ROLE = savedEnv.APP_ROLE;
      process.env.DISABLE_CIMS_BACKGROUND_RECOVERY = savedEnv.DISABLE_CIMS_BACKGROUND_RECOVERY;
      await stopOutboxRecoveryPoller({ waitForInFlight: true });
    }
  });

  test('Checkpoint B: Continuously running consumer recovers late >60s commits without restart under sustained traffic, reverse order, disconnect & multi-consumer', async () => {
    const ckptDirB = path.join(tmpDir, 'ckpt-b-perm');
    fs.mkdirSync(ckptDirB, { recursive: true });
    const cacheA = new BoundedReadCache({ enabled: true });
    const cacheB = new BoundedReadCache({ enabled: true });

    const realNow = Date.now;
    let fakeNow = 2_000_000;
    Date.now = () => fakeNow;

    const cLate1 = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
    const cLate2 = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
    const cFast = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });

    try {
      const consumerA = new CtdmsInvalidationConsumer({
        handoffDir: ckptDirB,
        checkpointFile: path.join(ckptDirB, 'consumer-a.json'),
        cache: cacheA,
        targetDatabase: ISO_DB,
        gapRetentionMs: 60000,
        lateGapRetentionMs: 7 * 24 * 60 * 60 * 1000,
        reconcileMaxRangesPerPoll: 10
      });
      const consumerB = new CtdmsInvalidationConsumer({
        handoffDir: ckptDirB,
        checkpointFile: path.join(ckptDirB, 'consumer-b.json'),
        cache: cacheB,
        targetDatabase: ISO_DB,
        gapRetentionMs: 60000,
        lateGapRetentionMs: 7 * 24 * 60 * 60 * 1000,
        reconcileMaxRangesPerPoll: 10
      });

      // Prime both running consumers at current outbox head so pre-test holes from earlier suites do not skew gap assertions
      const [[{ preMaxId }]] = await poolA.query('SELECT COALESCE(MAX(id), 0) AS preMaxId FROM cache_invalidation_outbox');
      consumerA.lastOutboxId = Number(preMaxId || 0);
      consumerB.lastOutboxId = Number(preMaxId || 0);
      await consumerA.consumePendingOutbox(poolA);
      await consumerB.consumePendingOutbox(poolA);

      // Start two slow transactions that stay uncommitted past 60s while newer events & >550-row traffic commit
      await cLate1.beginTransaction();
      const late1 = await enqueueOutboxEvent(cLate1, {
        operationId: 'stage04-b-late-1',
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: 'b-late-1',
        stateSlug: 'west-bengal',
        districtSlug: 'purulia',
        affectedPlaceIds: [78],
        affectedPlaceSlugs: ['ayodhya-hills-ajodhya-hills']
      });

      await cLate2.beginTransaction();
      const late2 = await enqueueOutboxEvent(cLate2, {
        operationId: 'stage04-b-late-2',
        operationType: 'cims_mutation',
        targetDatabase: ISO_DB,
        planHash: 'b-late-2',
        stateSlug: 'west-bengal',
        districtSlug: 'bankura'
      });

      // Newer forward transaction commits first + sustained forward batch (520 events > prior 500 history cap!)
      await enqueueOutboxEvent(cFast, {
        operationId: 'stage04-b-fast-first',
        operationType: 'ctdms_apply',
        targetDatabase: ISO_DB,
        planHash: 'b-fast-first',
        stateSlug: 'west-bengal',
        districtSlug: 'darjeeling'
      });
      for (let i = 0; i < 520; i += 1) {
        await enqueueOutboxEvent(cFast, {
          operationId: `stage04-b-traffic-${i}`,
          operationType: 'ctdms_apply',
          targetDatabase: ISO_DB,
          planHash: `traffic-${i}`,
          stateSlug: 'west-bengal',
          districtSlug: 'hooghly'
        });
      }

      cacheA.set(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling'), { v: 1 }, { tags: ['district_places:west-bengal:darjeeling'] });
      cacheA.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { v: 1 }, { tags: ['district_places:west-bengal:purulia'] });
      cacheA.set(CACHE_KEYS.districtPlaces('west-bengal', 'bankura'), { v: 1 }, { tags: ['district_places:west-bengal:bankura'] });
      cacheB.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { v: 1 }, { tags: ['district_places:west-bengal:purulia'] });
      cacheB.set(CACHE_KEYS.districtPlaces('west-bengal', 'bankura'), { v: 1 }, { tags: ['district_places:west-bengal:bankura'] });

      // Drain forward pages (LIMIT 200 per poll -> 3 polls cover 521 rows without blocking on late1/late2)
      let fwdProcessedA = 0;
      for (let p = 0; p < 4; p += 1) {
        const resA = await consumerA.consumePendingOutbox(poolA);
        fwdProcessedA += resA.processedCount;
        await consumerB.consumePendingOutbox(poolA);
      }
      assert.equal(fwdProcessedA, 521);
      assert.equal(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling')), null, 'Newer events continue processing while older transactions stay open');
      assert.ok(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')));
      assert.ok(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'bankura')));
      assert.equal(consumerA.pendingGapIds.has(late1.outboxId), true);
      assert.equal(consumerA.pendingGapIds.has(late2.outboxId), true);

      // Advance clock 1 hour past gapRetentionMs (3,600,000ms >> 60,000ms)!
      fakeNow += 3_600_000;

      // Simulate transient DB disconnect during poll -> must preserve lateGapRanges cleanly
      await assert.rejects(
        () => consumerA.consumePendingOutbox({
          query: async () => {
            const e = new Error('TRANSIENT_CONN_RESET');
            e.code = 'ECONNRESET';
            throw e;
          }
        }),
        /TRANSIENT_CONN_RESET/
      );

      // Reconnect poll before commit -> ranges graduate safely into lateGapRanges
      const preCommitLatePoll = await consumerA.consumePendingOutbox(poolA);
      assert.equal(preCommitLatePoll.processedCount, 0);
      assert.equal(consumerA.pendingGapRanges.length, 0);
      assert.ok(consumerA.lateGapRanges.length >= 1);

      // Concurrent retention cleanup runs while late1 & late2 are still open -> must NOT remove active/unexpired rows
      const retDuringOpen = await cleanupOutboxAndHandoffArtifacts(poolA, {
        targetDatabase: ISO_DB,
        handoffDir: ckptDirB,
        retainHistoryFiles: 10
      });
      assert.equal(retDuringOpen.deletedDbRows, 0);

      // Now commit late2 FIRST and late1 SECOND (> 1 hour after original high-water advance!) WITHOUT restarting consumers!
      await cLate2.commit();
      await cLate1.commit();

      const latePollA = await consumerA.consumePendingOutbox(poolA);
      assert.equal(latePollA.processedCount, 2, 'Same running consumer must recover both late >60s commits without restart');
      assert.equal(latePollA.reconciledLateCount, 2);
      assert.equal(latePollA.duplicateSkippedCount, 0);
      assert.equal(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null, 'Cache for late1 invalidated');
      assert.equal(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'bankura')), null, 'Cache for late2 invalidated');
      assert.equal(consumerA.pendingGapIds.has(late1.outboxId), false, 'late1 ID cleared after recovery');
      assert.equal(consumerA.pendingGapIds.has(late2.outboxId), false, 'late2 ID cleared after recovery');
      assert.ok(consumerA.lateGapRanges.length <= 1, 'At most pre-existing sparse/deleted span remains');

      // Repeat poll produces zero duplicate work or cache invalidations
      const repeatPollA = await consumerA.consumePendingOutbox(poolA);
      assert.equal(repeatPollA.processedCount, 0);
      assert.equal(repeatPollA.reconciledLateCount, 0);
      assert.equal(repeatPollA.duplicateSkippedCount, 0);

      // Independent consumer B (separate checkpoint file) ALSO discovers & invalidates both late commits independently!
      const latePollB = await consumerB.consumePendingOutbox(poolA);
      assert.equal(latePollB.processedCount, 2);
      assert.equal(latePollB.reconciledLateCount, 2);
      assert.equal(cacheB.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null);
      assert.equal(cacheB.get(CACHE_KEYS.districtPlaces('west-bengal', 'bankura')), null);

      // Check bounded memory/checkpoint sizes on disk
      const persistedA = JSON.parse(fs.readFileSync(path.join(ckptDirB, 'consumer-a.json'), 'utf8'));
      assert.ok(Object.keys(persistedA.processedEvents).length <= consumerA.maxProcessedHistory);
      assert.ok((persistedA.lateGapRanges || []).length <= 1);
      assert.equal(
        (persistedA.lateGapRanges || []).some((r) => late1.outboxId >= r.startId && late1.outboxId <= r.endId),
        false
      );
      assert.equal(
        (persistedA.lateGapRanges || []).some((r) => late2.outboxId >= r.startId && late2.outboxId <= r.endId),
        false
      );
    } finally {
      Date.now = realNow;
      await cLate1.rollback().catch(() => {});
      await cLate2.rollback().catch(() => {});
      await cLate1.end().catch(() => {});
      await cLate2.end().catch(() => {});
      await cFast.end().catch(() => {});
    }
  });

  test('Checkpoint I (S4-FIX-08): Exact 7d boundaries, 3-range round-robin final reconciliation, mid-sweep & post-boundary commits, LIMIT pagination & anti-starvation', async () => {
    const dirI = path.join(tmpDir, 'ckpt-i-s4fix08');
    fs.mkdirSync(dirI, { recursive: true });
    const realNow = Date.now;
    let fakeNow = 40_000_000;
    Date.now = () => fakeNow;

    const conns = [];
    const openTx = async () => {
      const c = await mysql.createConnection({ host: DB_HOST, port: DB_PORT, user: ISO_USER, password: ISO_PASS, database: ISO_DB });
      conns.push(c);
      return c;
    };

    try {
      const c11 = await openTx();
      const c13 = await openTx();
      const c15 = await openTx();
      const cPost = await openTx();
      const cMain = await openTx();

      const [[{ maxId: startId }]] = await poolA.query('SELECT COALESCE(MAX(id), 0) AS maxId FROM cache_invalidation_outbox');
      const cacheRR = new BoundedReadCache({ enabled: true });
      cacheRR.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { v: 1 }, { ttlMs: 800_000_000, tags: ['district_places:west-bengal:purulia'] });
      cacheRR.set(CACHE_KEYS.districtPlaces('west-bengal', 'bankura'), { v: 1 }, { ttlMs: 800_000_000, tags: ['district_places:west-bengal:bankura'] });

      const rrConsumer = new CtdmsInvalidationConsumer({
        handoffDir: dirI,
        checkpointFile: path.join(dirI, 'rr-ckpt.json'),
        cache: cacheRR,
        targetDatabase: ISO_DB,
        reconcileMaxRangesPerPoll: 1,
        queryLimit: 5
      });

      // Seed baseline anchor a0 at current AUTO_INCREMENT head so pre-test holes do not enter gap list
      const a0 = await enqueueOutboxEvent(cMain, { operationId: 'stage04-i-a0', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'i0', stateSlug: 'west-bengal', districtSlug: 'hooghly' });
      rrConsumer.lastOutboxId = Number(a0.outboxId);
      await c11.beginTransaction();
      await enqueueOutboxEvent(c11, { operationId: 'stage04-i-g1', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'ig1', stateSlug: 'west-bengal', districtSlug: 'nadia' });
      await enqueueOutboxEvent(cMain, { operationId: 'stage04-i-a1', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'i1', stateSlug: 'west-bengal', districtSlug: 'hooghly' });
      await c13.beginTransaction();
      await enqueueOutboxEvent(c13, { operationId: 'stage04-i-g2', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'ig2', stateSlug: 'west-bengal', districtSlug: 'bankura' });
      await enqueueOutboxEvent(cMain, { operationId: 'stage04-i-a2', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'i2', stateSlug: 'west-bengal', districtSlug: 'hooghly' });
      await c15.beginTransaction();
      await enqueueOutboxEvent(c15, { operationId: 'stage04-i-g3', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'ig3', stateSlug: 'west-bengal', districtSlug: 'purulia' });
      await enqueueOutboxEvent(cMain, { operationId: 'stage04-i-a3', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'i3', stateSlug: 'west-bengal', districtSlug: 'hooghly' });

      await rrConsumer.consumePendingOutbox(poolA);
      assert.equal(rrConsumer.pendingGapRanges.length, 3);

      // 604,799,999ms: commit g3 (Event 15 equivalent) right before 7d deadline while budget=1 only scans g1 first
      fakeNow = 40_000_000 + 604_799_999;
      await c15.commit();
      const pollAt7dMinus1 = await rrConsumer.consumePendingOutbox(poolA);
      assert.equal(pollAt7dMinus1.processedCount, 0);
      assert.equal(rrConsumer.lateGapRanges.length, 3);

      // Exact 604,800,000ms boundary: still in Tier 2
      fakeNow = 40_000_000 + 604_800_000;
      await rrConsumer.consumePendingOutbox(poolA);
      assert.equal(rrConsumer.lateGapRanges.length, 3);

      // Past 604,800,001ms: ranges enter bounded expiringGapRanges (NOT silently discarded!); g2 commits mid-final-reconciliation!
      fakeNow = 40_000_000 + 604_800_001;
      const pollExp1 = await rrConsumer.consumePendingOutbox(poolA);
      await c13.commit();
      assert.equal(rrConsumer.expiringGapRanges.length, 2, 'Unscanned aging ranges MUST stay queued for final reconciliation');

      cacheRR.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { v: 2 }, { ttlMs: 800_000_000, tags: ['district_places:west-bengal:purulia'] });
      cacheRR.set(CACHE_KEYS.districtPlaces('west-bengal', 'bankura'), { v: 2 }, { ttlMs: 800_000_000, tags: ['district_places:west-bengal:bankura'] });

      // Restart during incomplete final reconciliation -> new consumer resumes from checkpoint and recovers g2 & g3 cleanly!
      const rrRestarted = new CtdmsInvalidationConsumer({
        handoffDir: dirI,
        checkpointFile: path.join(dirI, 'rr-ckpt.json'),
        cache: cacheRR,
        targetDatabase: ISO_DB,
        reconcileMaxRangesPerPoll: 1,
        queryLimit: 5
      });
      const pollExp2 = await rrRestarted.consumePendingOutbox(poolA);
      const pollExp3 = await rrRestarted.consumePendingOutbox(poolA);
      assert.equal(pollExp2.processedCount, 1);
      assert.equal(pollExp2.reconciledLateCount, 1);
      assert.equal(pollExp3.processedCount, 1);
      assert.equal(pollExp3.reconciledLateCount, 1);
      assert.equal(rrRestarted.expiringGapRanges.length, 0);
      assert.equal(cacheRR.get(CACHE_KEYS.districtPlaces('west-bengal', 'bankura')), null);
      assert.equal(cacheRR.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null);
      assert.ok(pollExp1.expiredUnresolvedGapRetiredCount >= 1);

      await c11.rollback();

      // 2. Post-boundary TX (>7d open) + Sustained forward >queryLimit anti-starvation + >LIMIT gap rows
      const cLateStarve = await openTx();
      const cacheLimit = new BoundedReadCache({ enabled: true });
      const limConsumer = new CtdmsInvalidationConsumer({
        handoffDir: dirI,
        checkpointFile: path.join(dirI, 'lim-ckpt.json'),
        cache: cacheLimit,
        targetDatabase: ISO_DB,
        reconcileMaxRangesPerPoll: 2,
        queryLimit: 4
      });
      const [[{ limStart }]] = await poolA.query('SELECT COALESCE(MAX(id), 0) AS limStart FROM cache_invalidation_outbox');
      limConsumer.lastOutboxId = Number(limStart || 0);

      await cLateStarve.beginTransaction();
      for (let i = 0; i < 8; i += 1) {
        await enqueueOutboxEvent(cLateStarve, { operationId: `stage04-i-bulk-${i}`, operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: `ib-${i}`, stateSlug: 'west-bengal', districtSlug: 'birbhum' });
      }
      await cPost.beginTransaction();
      await enqueueOutboxEvent(cPost, { operationId: 'stage04-i-over7d', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'over7', stateSlug: 'west-bengal', districtSlug: 'malda' });
      for (let f = 0; f < 10; f += 1) {
        await enqueueOutboxEvent(cMain, { operationId: `stage04-i-fwd-${f}`, operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: `if-${f}`, stateSlug: 'west-bengal', districtSlug: 'hooghly' });
      }
      let fwdSum = 0;
      for (let p = 0; p < 3; p += 1) {
        fwdSum += (await limConsumer.consumePendingOutbox(poolA)).processedCount;
      }
      assert.equal(fwdSum, 10);

      fakeNow += 120_000;
      await cLateStarve.commit();
      for (let f = 10; f < 16; f += 1) {
        await enqueueOutboxEvent(cMain, { operationId: `stage04-i-fwd-${f}`, operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: `if-${f}`, stateSlug: 'west-bengal', districtSlug: 'hooghly' });
      }
      const gapDrain1 = await limConsumer.consumePendingOutbox(poolA);
      const gapDrain2 = await limConsumer.consumePendingOutbox(poolA);
      assert.equal(gapDrain1.reconciledLateCount, 4);
      assert.equal(gapDrain2.reconciledLateCount, 4);

      fakeNow += 604_800_005;
      cacheLimit.set(CACHE_KEYS.districtPlaces('west-bengal', 'malda'), { v: 1 }, { ttlMs: 800_000_000, tags: ['district_places:west-bengal:malda'] });
      const retiredOver7d = await limConsumer.consumePendingOutbox(poolA);
      assert.equal(retiredOver7d.expiredUnresolvedGapRetiredCount, 1);
      assert.equal(cacheLimit.get(CACHE_KEYS.districtPlaces('west-bengal', 'malda')), null);
      await cPost.commit();
    } finally {
      Date.now = realNow;
      for (const c of conns) {
        await c.rollback().catch(() => {});
        await c.end().catch(() => {});
      }
    }
  });

  test('Checkpoint J (S4-FIX-09): Consumer-aware fail-closed retention, pre-commit publish expiry repair & bounded dryRun parity', async () => {
    const dirJ = path.join(tmpDir, 'ckpt-j-ret');
    fs.mkdirSync(dirJ, { recursive: true });

    const ePreCommit = await enqueueOutboxEvent(isoConn, {
      operationId: 'stage04-j-precommit-stale',
      operationType: 'ctdms_apply',
      targetDatabase: ISO_DB,
      planHash: 'j-stale',
      stateSlug: 'west-bengal',
      districtSlug: 'purulia',
      retentionHours: 168
    });
    await isoConn.query("UPDATE cache_invalidation_outbox SET expires_at = DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 1 HOUR) WHERE id = ?", [ePreCommit.outboxId]);
    const [[rowPre]] = await isoConn.query('SELECT * FROM cache_invalidation_outbox WHERE id = ?', [ePreCommit.outboxId]);
    await dispatchOutboxRow(isoConn, rowPre, { handoffDir: dirJ, expectedTargetDatabase: ISO_DB, retentionHours: 168 });
    const [[rowPostDispatch]] = await isoConn.query('SELECT TIMESTAMPDIFF(HOUR, CURRENT_TIMESTAMP(3), expires_at) AS rem_hours FROM cache_invalidation_outbox WHERE id = ?', [ePreCommit.outboxId]);
    assert.ok(Number(rowPostDispatch.rem_hours) >= 167);

    const ids = [];
    for (let i = 0; i < 4; i += 1) {
      const e = await enqueueOutboxEvent(isoConn, { operationId: `stage04-j-exp-${i}`, operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: `je-${i}`, stateSlug: 'west-bengal', districtSlug: 'purulia' });
      await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status='published', expires_at=DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 2 HOUR) WHERE id=?", [e.outboxId]);
      fs.writeFileSync(path.join(dirJ, `${e.event.eventId}.json`), JSON.stringify(e.event));
      ids.push(e);
    }

    const bareRes = await cleanupOutboxAndHandoffArtifacts(poolA, { targetDatabase: ISO_DB, handoffDir: dirJ, retainHistoryFiles: 0 });
    assert.equal(bareRes.blockedByUnverifiedConsumerCoverage, true);
    assert.equal(bareRes.deletedDbRows, 0);
    assert.equal(bareRes.prunedDiskFiles, 0);

    const ckA = { lastOutboxId: ids[3].outboxId, pendingGapRanges: [] };
    const ckB = { lastOutboxId: ids[1].outboxId, pendingGapRanges: [{ startId: ids[0].outboxId, endId: ids[0].outboxId }] };
    const wmPreview = await cleanupOutboxAndHandoffArtifacts(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: dirJ,
      retainHistoryFiles: 0,
      batchSize: 1,
      maxBatches: 1,
      dryRun: true,
      consumerCheckpoints: [ckA, ckB]
    });
    const wmExec = await cleanupOutboxAndHandoffArtifacts(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: dirJ,
      retainHistoryFiles: 0,
      batchSize: 1,
      maxBatches: 1,
      dryRun: false,
      consumerCheckpoints: [ckA, ckB]
    });
    assert.equal(wmPreview.wouldDeleteDbRows, 1);
    assert.equal(wmExec.deletedDbRows, 1);
    assert.ok(wmExec.protectedByConsumerWatermarkCount >= 3);
    assert.equal(fs.existsSync(path.join(dirJ, `${ids[0].event.eventId}.json`)), true);
    assert.equal(fs.existsSync(path.join(dirJ, `${ids[2].event.eventId}.json`)), true);

    const corruptSupply = await cleanupOutboxAndHandoffArtifacts(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: dirJ,
      retainHistoryFiles: 0,
      consumerCheckpoints: [path.join(dirJ, 'missing-consumer.json')]
    });
    assert.equal(corruptSupply.blockedByUnverifiedConsumerCoverage, true);
    assert.equal(corruptSupply.deletedDbRows, 0);
  });

  test('Checkpoint K (S4-FIX-10): Offline recovery <7d vs >=7d pruned history cache resync, independent consumers & stale in-flight barrier', async () => {
    const dirK = path.join(tmpDir, 'ckpt-k-offline');
    fs.mkdirSync(dirK, { recursive: true });
    const realNow = Date.now;
    let fakeNow = 60_000_000;
    Date.now = () => fakeNow;

    try {
      const cacheA = new BoundedReadCache({ enabled: true });
      const cacheB = new BoundedReadCache({ enabled: true });

      const consA = new CtdmsInvalidationConsumer({ handoffDir: dirK, checkpointFile: path.join(dirK, 'cons-a.json'), cache: cacheA, targetDatabase: ISO_DB });
      const consB = new CtdmsInvalidationConsumer({ handoffDir: dirK, checkpointFile: path.join(dirK, 'cons-b.json'), cache: cacheB, targetDatabase: ISO_DB });

      const [[{ maxBase }]] = await poolA.query('SELECT COALESCE(MAX(id), 0) AS maxBase FROM cache_invalidation_outbox');
      consA.lastOutboxId = Number(maxBase || 0);
      consB.lastOutboxId = Number(maxBase || 0);
      await consA.consumePendingOutbox(poolA);

      fakeNow += 3 * 24 * 3600 * 1000;
      await enqueueOutboxEvent(isoConn, { operationId: 'stage04-k-3d', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'k3d', stateSlug: 'west-bengal', districtSlug: 'purulia' });
      cacheA.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { v: 1 }, { ttlMs: 900_000_000, tags: ['district_places:west-bengal:purulia'] });
      const res3d = await consA.consumePendingOutbox(poolA);
      assert.equal(res3d.processedCount, 1);
      assert.equal(res3d.historicalReplayComplete, true);
      assert.equal(res3d.unrecoverableHistoricalEventsDetected, false);
      assert.equal(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null);

      const eDel = await enqueueOutboxEvent(isoConn, { operationId: 'stage04-k-purged', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'kpg', stateSlug: 'west-bengal', districtSlug: 'darjeeling' });
      const eSurv = await enqueueOutboxEvent(isoConn, { operationId: 'stage04-k-survive', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'ksv', stateSlug: 'west-bengal', districtSlug: 'bankura' });
      await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status='published', expires_at=DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 HOUR) WHERE id = ?", [eDel.outboxId]);

      cacheA.set(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling'), { stale: true }, { ttlMs: 900_000_000, tags: ['district_places:west-bengal:darjeeling'] });
      cacheA.set(CACHE_KEYS.districtPlaces('west-bengal', 'bankura'), { stale: true }, { ttlMs: 900_000_000, tags: ['district_places:west-bengal:bankura'] });

      let releaseFlight;
      const gate = new Promise((r) => { releaseFlight = r; });
      const inFlight = cacheA.getOrLoad(CACHE_KEYS.districtPlaces('west-bengal', 'birbhum'), async () => {
        await gate;
        return { staleInFlight: true };
      }, { ttlMs: 60000 });

      await cleanupOutboxAndHandoffArtifacts(poolA, { targetDatabase: ISO_DB, handoffDir: dirK, retainHistoryFiles: 0, allowUnverifiedTimeRetention: true });
      fakeNow += 8 * 24 * 3600 * 1000;

      const offlineBoundsPool = {
        supportsBoundsProbe: true,
        async query(sql, params) {
          if (sql.includes('MIN(id)')) {
            return [[{ minId: eSurv.outboxId, maxId: eSurv.outboxId }]];
          }
          return poolA.query(sql, params);
        }
      };
      const resOffline = await consA.consumePendingOutbox(offlineBoundsPool);
      assert.equal(resOffline.unrecoverableHistoricalEventsDetected, true);
      assert.equal(resOffline.historicalReplayComplete, false);
      assert.equal(resOffline.cacheResynchronized, true);
      assert.equal(resOffline.eventDeliveryOutcome, 'HISTORICAL_REPLAY_UNRECOVERABLE_RESYNCED');
      assert.equal(resOffline.processedCount, 1);
      assert.equal(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling')), null);
      assert.equal(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'bankura')), null);

      releaseFlight();
      await inFlight;
      assert.equal(cacheA.get(CACHE_KEYS.districtPlaces('west-bengal', 'birbhum')), null);

      await consB.consumePendingOutbox(poolA);
      assert.equal(fs.existsSync(path.join(dirK, 'cons-a.json')), true);
      assert.equal(fs.existsSync(path.join(dirK, 'cons-b.json')), true);
    } finally {
      Date.now = realNow;
    }
  });

  test('Checkpoint L (S4-FIX-11): Corrupt/missing/truncated checkpoints, atomic replace cleanup, DB timeout/degraded bypass, invalidateTags fail & concurrent poll+cleanup', async () => {
    const dirL = path.join(tmpDir, 'ckpt-l-dur');
    fs.mkdirSync(dirL, { recursive: true });

    const targetFile = path.join(dirL, 'atomic-test.json');
    writeJsonAtomic(targetFile, { ok: 1 });
    assert.deepEqual(JSON.parse(fs.readFileSync(targetFile, 'utf8')), { ok: 1 });
    assert.equal(fs.readdirSync(dirL).filter((f) => f.endsWith('.tmp')).length, 0);

    // Atomic replacement failure when destination is a directory cleans up temp file without orphan .tmp
    const dirCollision = path.join(dirL, 'dest-is-dir');
    fs.mkdirSync(dirCollision, { recursive: true });
    assert.throws(() => writeJsonAtomic(dirCollision, { fail: true }));
    assert.equal(fs.readdirSync(dirL).filter((f) => f.endsWith('.tmp')).length, 0);

    // Corrupt checkpoint clears warm cache + marks resync
    const ckptCor = path.join(dirL, 'corrupt.json');
    fs.writeFileSync(ckptCor, '{"version":"1.0.0","processedEvents":{"broken');
    const cacheL = new BoundedReadCache({ enabled: true });
    cacheL.set(CACHE_KEYS.districtPlaces('west-bengal', 'purulia'), { stale: true }, { ttlMs: 60000, tags: ['district_places:west-bengal:purulia'] });
    const [[{ baseL }]] = await poolA.query('SELECT COALESCE(MAX(id), 0) AS baseL FROM cache_invalidation_outbox');
    const consCor = new CtdmsInvalidationConsumer({ handoffDir: dirL, checkpointFile: ckptCor, cache: cacheL, targetDatabase: ISO_DB });
    const corOut = await consCor.consumePendingOutbox({ async query() { return [[]]; } });
    assert.equal(corOut.corruptCheckpointDetected, true);
    assert.equal(corOut.cacheResynchronized, true);
    assert.equal(cacheL.get(CACHE_KEYS.districtPlaces('west-bengal', 'purulia')), null);

    // DB timeout activates cache.setRecoveryDegraded(true) -> bypasses cache; clears on recovery
    const cacheDeg = new BoundedReadCache({ enabled: true });
    cacheDeg.set(CACHE_KEYS.districtPlaces('west-bengal', 'darjeeling'), { stale: true }, { ttlMs: 60000, tags: ['district_places:west-bengal:darjeeling'] });
    const consDeg = new CtdmsInvalidationConsumer({ handoffDir: dirL, checkpointFile: path.join(dirL, 'deg.json'), cache: cacheDeg, targetDatabase: ISO_DB });
    consDeg.lastOutboxId = Number(baseL || 0);
    await assert.rejects(
      () => consDeg.consumePendingOutbox({
        async query() {
          const err = new Error('Query execution was interrupted, maximum statement execution time exceeded');
          err.code = 'ER_QUERY_INTERRUPTED';
          throw err;
        }
      }),
      /interrupted/
    );
    assert.equal(cacheDeg.getStats().recoveryDegraded, true);
    assert.equal(cacheDeg.isEnabled(), false);
    await consDeg.consumePendingOutbox(poolA);
    assert.equal(cacheDeg.getStats().recoveryDegraded, false);
    assert.equal(cacheDeg.isEnabled(), true);

    // Failed invalidateTags prevents advancing lastOutboxId or saving processedEvents
    const evThrow = await enqueueOutboxEvent(isoConn, { operationId: 'stage04-l-invfail', operationType: 'ctdms_apply', targetDatabase: ISO_DB, planHash: 'lif', stateSlug: 'west-bengal', districtSlug: 'purulia' });
    const failingCache = {
      invalidateTags() { throw new Error('INJECTED_CACHE_INVALIDATE_FAIL'); },
      clear() {},
      setRecoveryDegraded() {},
      getStats() { return { size: 0 }; }
    };
    const ckptFail = path.join(dirL, 'invfail.json');
    const consInvFail = new CtdmsInvalidationConsumer({ handoffDir: dirL, checkpointFile: ckptFail, cache: failingCache, targetDatabase: ISO_DB });
    consInvFail.lastOutboxId = Number(evThrow.outboxId) - 1;
    await assert.rejects(() => consInvFail.consumePendingOutbox(poolA), /INJECTED_CACHE_INVALIDATE_FAIL/);
    assert.equal(consInvFail.lastOutboxId, Number(evThrow.outboxId) - 1);
    assert.equal(fs.existsSync(ckptFail), false);

    // Concurrent consumePendingOutbox + cleanupOutboxAndHandoffArtifacts safely
    await isoConn.query("UPDATE cache_invalidation_outbox SET delivery_status='published', expires_at=DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 1 HOUR) WHERE id=?", [evThrow.outboxId]);
    const consConc = new CtdmsInvalidationConsumer({ handoffDir: dirL, checkpointFile: path.join(dirL, 'conc.json'), cache: new BoundedReadCache({ enabled: true }), targetDatabase: ISO_DB });
    consConc.lastOutboxId = Number(evThrow.outboxId) - 1;
    await Promise.all([
      consConc.consumePendingOutbox(poolA),
      cleanupOutboxAndHandoffArtifacts(poolB, { targetDatabase: ISO_DB, handoffDir: dirL, retainHistoryFiles: 0, allowUnverifiedTimeRetention: true })
    ]);
  });

  test('Checkpoint M (S4-FIX-12): Operational configuration validation rejects invalid, overflowing & incompatible settings while preserving safe defaults', async () => {
    const saved = {
      APP_ROLE: process.env.APP_ROLE,
      CTDMS_OUTBOX_RETENTION_HOURS: process.env.CTDMS_OUTBOX_RETENTION_HOURS,
      CTDMS_OUTBOX_GAP_RETENTION_MS: process.env.CTDMS_OUTBOX_GAP_RETENTION_MS,
      CTDMS_OUTBOX_LATE_GAP_RETENTION_MS: process.env.CTDMS_OUTBOX_LATE_GAP_RETENTION_MS,
      CTDMS_RECONCILE_RANGES_PER_POLL: process.env.CTDMS_RECONCILE_RANGES_PER_POLL,
      CTDMS_OUTBOX_QUERY_LIMIT: process.env.CTDMS_OUTBOX_QUERY_LIMIT,
      CTDMS_POLL_INTERVAL_MS: process.env.CTDMS_POLL_INTERVAL_MS,
      OUTBOX_RECOVERY_INTERVAL_MS: process.env.OUTBOX_RECOVERY_INTERVAL_MS
    };
    try {
      for (const k of Object.keys(saved)) delete process.env[k];
      const def = resolveOutboxOperationalConfig({ strict: true });
      assert.equal(def.outboxRetentionHours, 168);
      assert.equal(def.gapRetentionMs, 60000);
      assert.equal(def.lateGapRetentionMs, 168 * 3_600_000);
      assert.equal(def.reconcileRangesPerPoll, 10);
      assert.equal(def.outboxQueryLimit, 200);
      assert.equal(def.pollIntervalMs, 2000);

      process.env.CTDMS_POLL_INTERVAL_MS = '-10';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);
      process.env.CTDMS_POLL_INTERVAL_MS = 'abc';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);
      process.env.CTDMS_POLL_INTERVAL_MS = '2000';

      process.env.CTDMS_RECONCILE_RANGES_PER_POLL = '0';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);
      delete process.env.CTDMS_RECONCILE_RANGES_PER_POLL;

      process.env.CTDMS_OUTBOX_QUERY_LIMIT = '201';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);
      delete process.env.CTDMS_OUTBOX_QUERY_LIMIT;

      process.env.CTDMS_OUTBOX_GAP_RETENTION_MS = '60000';
      process.env.CTDMS_OUTBOX_LATE_GAP_RETENTION_MS = '30000';
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);

      process.env.CTDMS_OUTBOX_RETENTION_HOURS = '1';
      process.env.CTDMS_OUTBOX_LATE_GAP_RETENTION_MS = String(2 * 3_600_000);
      assert.throws(() => validateRuntimeConfiguration(), /CONFIG_VALIDATION_ERROR/);

      assert.throws(() => new CtdmsInvalidationConsumer({ handoffDir: tmpDir, gapRetentionMs: -1 }), /OUTBOX_CONFIG_ERROR/);
      assert.throws(() => new CtdmsInvalidationConsumer({ handoffDir: tmpDir, gapRetentionMs: 60000, lateGapRetentionMs: 1000 }), /OUTBOX_CONFIG_ERROR/);
      assert.throws(() => new CtdmsInvalidationConsumer({ handoffDir: tmpDir, reconcileMaxRangesPerPoll: 99 }), /OUTBOX_CONFIG_ERROR/);
      assert.throws(() => new CtdmsInvalidationConsumer({ handoffDir: tmpDir, queryLimit: 500 }), /OUTBOX_CONFIG_ERROR/);
      await assert.rejects(
        () => enqueueOutboxEvent(isoConn, { operationId: 'stage04-m-bad', targetDatabase: ISO_DB, retentionHours: 0 }),
        /OUTBOX_CONFIG_ERROR/
      );
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  test('Integrity: Isolated database counts match pre-Stage-04 baseline after all tests', async () => {
    await cleanupStage04Outbox();
    const [[afterSnap]] = await isoConn.query(
      `SELECT
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images WHERE is_active = 1) AS active_ei`
    );
    assert.deepEqual(afterSnap, baselineSnapshot);
  });
});
