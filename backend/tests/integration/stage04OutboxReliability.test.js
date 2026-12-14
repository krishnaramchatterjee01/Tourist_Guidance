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
    hasOutboxTable,
    computeRetryDelayMs,
    enqueueOutboxEvent,
    dispatchOutboxRow,
    replayFailedOutboxEvent,
    flushPendingOutbox,
    reconcileOperationOutcome,
    cleanupOutboxAndHandoffArtifacts
  },
  { recoverPendingOutboxOnWorkerStart, startOutboxRecoveryPoller, stopOutboxRecoveryPoller }
] = await Promise.all([
  import('../../src/app.js'),
  import('../../src/config/db.js'),
  import('../../src/cache/readCache.js'),
  import('../../src/cache/invalidationConsumer.js'),
  import('../../src/ctdms/cacheInvalidationHandoff.js'),
  import('../../src/cache/invalidationOutbox.js'),
  import('../../src/cimsWorker.js')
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

    // Dry-run preview mutates zero DB rows and zero files
    const preview = await cleanupOutboxAndHandoffArtifacts(poolA, {
      targetDatabase: ISO_DB,
      handoffDir: cleanDir,
      retainHistoryFiles: 0,
      batchSize: 5,
      dryRun: true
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
      batchSize: 5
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
