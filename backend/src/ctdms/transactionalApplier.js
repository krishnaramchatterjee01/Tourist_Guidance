import { controlledOperation } from '../cache/controlled/session.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeAuditEvent, saveExecutionCheckpoint } from './auditLogger.js';
import { emitInvalidationHandoff } from './cacheInvalidationHandoff.js';
import {
  dispatchOutboxRow,
  enqueueOutboxEvent,
  hasOutboxTable
} from '../cache/invalidationOutbox.js';
import { canonicalJson, computeDatabaseFingerprint } from './ctdmsRepository.js';
import {
  acquireDistrictAdvisoryLock,
  assertAllowedTargetDatabaseName,
  assertSafeSql,
  releaseDistrictAdvisoryLock,
  verifyConnectionDatabase
} from './dbSafety.js';
import { loadManifest } from './manifestLoader.js';
import {
  buildRollbackArtifact,
  writeRollbackArtifact,
  computeStayLinksDigest,
  computeSourcesDigest,
  computePlaceRowDigest,
  computeAccRowDigest
} from './rollbackGenerator.js';
import { DEFAULT_ARTIFACT_DIR, capturePreChangeSnapshot } from './snapshotBackup.js';

const PLACE_COLUMNS = [
  'source_id', 'state_id', 'district_id', 'administrative_block', 'name', 'bengali_name',
  'alternative_names', 'slug', 'category', 'secondary_categories', 'location',
  'nearest_town_village', 'parent_place_slug', 'description', 'about_text', 'history_text',
  'cultural_natural_significance', 'local_legends', 'image_url', 'map_query', 'map_url',
  'latitude', 'longitude', 'map_verification_status', 'google_place_id', 'directions_enabled',
  'physical_accessibility', 'public_access_status', 'travel_advisory_status',
  'publication_status', 'decision_reason', 'highlights', 'things_to_do', 'local_food_culture',
  'nearby_attractions_json', 'best_time_to_visit', 'visitor_info_json', 'transport_info_json',
  'accessibility_details_json', 'safety_notes', 'budget_info_json', 'verification_metadata_json',
  'badge', 'is_popular', 'is_offbeat', 'is_top_rated', 'rating_value', 'rating_scale',
  'rating_source', 'rating_review_count', 'rating_last_checked', 'display_order'
];

const PLACE_JSON_FIELDS = new Set([
  'alternative_names', 'secondary_categories', 'things_to_do', 'nearby_attractions_json',
  'visitor_info_json', 'transport_info_json', 'accessibility_details_json', 'budget_info_json',
  'verification_metadata_json'
]);

const ACC_COLUMNS = [
  'source_id', 'state_id', 'district_id', 'zone_name', 'name', 'accommodation_type',
  'operator_name', 'registration_info', 'address', 'pincode', 'phone', 'email',
  'official_website', 'booking_url', 'google_maps_url', 'image_url', 'latitude', 'longitude',
  'tariff_range', 'published_facilities_json', 'safety_evidence_json', 'verification_status',
  'last_verified_at'
];

const ACC_JSON_FIELDS = new Set(['published_facilities_json', 'safety_evidence_json']);

function serializeFieldForSql(col, val, jsonSet) {
  if (val === undefined || val === null) return null;
  if (jsonSet.has(col)) return typeof val === 'string' ? val : JSON.stringify(val);
  return val;
}

/**
 * Recomputes the canonical plan hash from an approved plan payload to detect tampering.
 */
export function computeDeterministicPlanHash(plan) {
  const core = {
    planSchemaVersion: plan.planSchemaVersion,
    targetDatabase: plan.targetDatabase,
    stateSlug: plan.stateSlug,
    districtSlug: plan.districtSlug,
    districtId: plan.districtId,
    manifestVersion: plan.manifestVersion,
    compositeInputChecksum: plan.compositeInputChecksum,
    baselineFingerprintSha256: plan.baselineFingerprintSha256,
    validationValid: plan.validationValid,
    hasBlockingConflicts: plan.hasBlockingConflicts,
    approvedOwnerClears: plan.approvedOwnerClears ?? null,
    approvedOwnerChildRemovals: plan.approvedOwnerChildRemovals ?? null,
    districtUpdate: plan.districtUpdate,
    accommodations: plan.accommodations,
    places: plan.places,
    cimsStaging: plan.cimsStaging,
    summaryCounts: plan.summaryCounts
  };
  return crypto.createHash('sha256').update(canonicalJson(core)).digest('hex');
}

function loadAndVerifyPlan(planInput, planFilePath, approvalHash, confirmApproval) {
  if (confirmApproval !== true) {
    throw new Error('CTDMS_APPROVAL_REQUIRED: Explicit --confirm-approval flag / confirmApproval=true is mandatory.');
  }
  if (!approvalHash || typeof approvalHash !== 'string') {
    throw new Error('CTDMS_APPROVAL_REQUIRED: Exact --approval-hash matching the dry-run plan is mandatory.');
  }

  let plan = planInput;
  if (planFilePath) {
    if (!fs.existsSync(planFilePath)) {
      throw new Error(`CTDMS_PLAN_MISSING: Approved plan file not found: '${planFilePath}'.`);
    }
    plan = JSON.parse(fs.readFileSync(planFilePath, 'utf8'));
  }
  if (!plan || typeof plan !== 'object') {
    throw new Error('CTDMS_PLAN_MISSING: Valid approved dry-run plan payload is required.');
  }

  const recomputedHash = computeDeterministicPlanHash(plan);
  if (recomputedHash !== plan.planHash) {
    throw new Error(
      `CTDMS_PLAN_TAMPERED: Approved plan contents do not match stored planHash (computed=${recomputedHash}, stored=${plan.planHash}).`
    );
  }
  if (approvalHash !== plan.planHash) {
    throw new Error(
      `CTDMS_APPROVAL_MISMATCH: Provided approvalHash (${approvalHash}) does not match planHash (${plan.planHash}).`
    );
  }
  if (!plan.canApply) {
    throw new Error('CTDMS_PLAN_BLOCKED: Approved plan marks canApply=false due to validation or reconciliation blockers.');
  }

  return plan;
}

/**
 * Executes an approved dry-run plan transactionally against an isolated database.
 * Guarantee: strictly parameterized SQL, no INSERT IGNORE / REPLACE INTO,
 * 0 writes on UNCHANGED entities, pre-change snapshot + scoped rollback artifact.
 */
export async function applyApprovedPlan(conn, {
  manifestPath,
  manifestLoaded = null,
  plan = null,
  planFilePath = null,
  approvalHash,
  confirmApproval = false,
  targetDatabase,
  approvedRoots,
  artifactDir = DEFAULT_ARTIFACT_DIR,
  backupFilePath = null,
  backupSha256 = null,
  lockTimeoutSec = 2,
  invalidationConsumer = null,
  beforeCommitHook = null,
  beforeOutboxHook = null,
  afterCommitBeforePublishHook = null,
  operationId = null,
  requireOutbox = false,
  handoffDir = null,
  outboxMaxAttempts = 5,
  outboxRetryBaseMs = 1000
} = {}) {
  const safeTargetDb = assertAllowedTargetDatabaseName(targetDatabase);
  const staged = controlledOperation(conn, safeTargetDb, 'apply');
  await verifyConnectionDatabase(conn, safeTargetDb);

  const approvedPlan = loadAndVerifyPlan(plan, planFilePath, approvalHash, confirmApproval);

  if (approvedPlan.targetDatabase !== safeTargetDb) {
    throw new Error(
      `CTDMS_TARGET_MISMATCH: Approved plan targets '${approvedPlan.targetDatabase}', not '${safeTargetDb}'.`
    );
  }

  const loaded = manifestLoaded || loadManifest(manifestPath, { approvedRoots });
  if (loaded.compositeInputChecksum !== approvedPlan.compositeInputChecksum) {
    throw new Error(
      `CTDMS_STALE_INPUT_CHECKSUM: Manifest inputs changed since plan generation (current=${loaded.compositeInputChecksum}, plan=${approvedPlan.compositeInputChecksum}).`
    );
  }

  const runId = `${approvedPlan.districtSlug}-${approvedPlan.planHash.slice(0, 10)}-${Date.now()}`;
  const resolvedOperationId =
    operationId || `ctdms-apply:${approvedPlan.planHash.slice(0, 16)}:${crypto.randomUUID()}`;
  const outboxEnabled = !staged && await hasOutboxTable(conn);
  if (requireOutbox && !outboxEnabled) {
    throw new Error('CTDMS_OUTBOX_MISSING: cache_invalidation_outbox table does not exist on target database.');
  }
  if (outboxEnabled && operationId) {
    const [existingOps] = await conn.query(
      'SELECT id, delivery_status FROM cache_invalidation_outbox WHERE operation_id = ? LIMIT 1',
      [resolvedOperationId]
    );
    if (existingOps && existingOps.length > 0) {
      const dupErr = new Error(
        `CTDMS_DUPLICATE_OPERATION: Operation '${resolvedOperationId}' already committed (status=${existingOps[0].delivery_status}).`
      );
      dupErr.code = 'CTDMS_DUPLICATE_OPERATION';
      throw dupErr;
    }
  }
  const lockName = await acquireDistrictAdvisoryLock(
    conn,
    safeTargetDb,
    approvedPlan.stateSlug,
    approvedPlan.districtSlug,
    lockTimeoutSec
  );

  try {
    const currentBaseline = await computeDatabaseFingerprint(conn, safeTargetDb, approvedPlan.districtId);
    if (currentBaseline.fingerprintSha256 !== approvedPlan.baselineFingerprintSha256) {
      throw new Error(
        `CTDMS_STALE_DATABASE_BASELINE: Database state drifted since plan approval (current=${currentBaseline.fingerprintSha256}, plan=${approvedPlan.baselineFingerprintSha256}).`
      );
    }

    const snapshot = await capturePreChangeSnapshot(conn, approvedPlan, {
      artifactDir,
      backupFilePath,
      backupSha256
    });

    writeAuditEvent(
      'APPLY_STARTED',
      {
        targetDatabase: safeTargetDb,
        stateSlug: approvedPlan.stateSlug,
        districtSlug: approvedPlan.districtSlug,
        planHash: approvedPlan.planHash,
        snapshotSha256: snapshot.snapshotSha256
      },
      { auditDir: path.join(artifactDir, 'audit-logs'), runId }
    );

    const createdPlaceIds = [];
    const createdAccIds = [];
    const createdPlacePostExpectations = [];
    const createdAccPostExpectations = [];
    const updatedPlacePostExpectations = [];
    const updatedPlaceChildPostExpectations = [];
    const stayLinksMutatedPlaceIds = [];
    const sourcesMutatedPlaceIds = [];
    const updatedAccPostExpectations = [];
    const affectedPlaceIds = [];
    const affectedPlaceSlugs = [];
    const affectedAccommodationIds = [];

    let accAdded = 0;
    let accUpdated = 0;
    let accUnchanged = 0;
    let placesAdded = 0;
    let placesUpdated = 0;
    let placesUnchanged = 0;

    if (!staged) await conn.beginTransaction();
    let inTransaction = !staged;
    let dbCommitted = false;
    let rollbackArtifact = null;
    let preCommitWrittenRollback = { filePath: null, rollbackSha256: null };
    let outboxEntry = null;
    const stateId = snapshot.snapshotArtifact.rows?.district?.state_id || null;

    try {
      // 1. District about_description update if planned
      if (approvedPlan.districtUpdate) {
        const sqlDist = 'UPDATE districts SET about_description = ? WHERE id = ?';
        assertSafeSql(sqlDist, safeTargetDb);
        await conn.query(sqlDist, [
          approvedPlan.districtUpdate.after,
          approvedPlan.districtUpdate.districtId
        ]);
      }

      // 2. Accommodations: resolve & apply ONLY ADDED or UPDATED rows
      const accIdBySourceId = new Map();
      for (const accOp of approvedPlan.accommodations || []) {
        if (accOp.operation === 'UNCHANGED') {
          accIdBySourceId.set(accOp.sourceId, accOp.existingId);
          accUnchanged += 1;
          continue;
        }
        if (accOp.operation === 'ADDED') {
          const colsSql = ACC_COLUMNS.join(', ');
          const phSql = ACC_COLUMNS.map(() => '?').join(', ');
          const insertSql = `INSERT INTO accommodations (${colsSql}) VALUES (${phSql})`;
          assertSafeSql(insertSql, safeTargetDb);
          const vals = ACC_COLUMNS.map((c) => serializeFieldForSql(c, accOp.fields[c], ACC_JSON_FIELDS));
          const [insRes] = await conn.query(insertSql, vals);
          accIdBySourceId.set(accOp.sourceId, insRes.insertId);
          createdAccIds.push(insRes.insertId);
          createdAccPostExpectations.push({
            id: insRes.insertId,
            sourceId: accOp.sourceId,
            expectedName: accOp.fields.name,
            expectedPostDigest: computeAccRowDigest(accOp.fields)
          });
          affectedAccommodationIds.push(insRes.insertId);
          accAdded += 1;
        } else if (accOp.operation === 'UPDATED') {
          const changedCols = Object.keys(accOp.diffs);
          if (changedCols.some(c => !ACC_COLUMNS.includes(c))) throw new Error("Unapproved column");
          if (changedCols.length > 0) {
            const setSql = changedCols.map((c) => `${c} = ?`).join(', ');
            const updateSql = `UPDATE accommodations SET ${setSql} WHERE id = ?`;
            assertSafeSql(updateSql, safeTargetDb);
            const vals = changedCols.map((c) => serializeFieldForSql(c, accOp.fields[c], ACC_JSON_FIELDS));
            await conn.query(updateSql, [...vals, accOp.existingId]);
            updatedAccPostExpectations.push({
              id: accOp.existingId,
              expectedName: accOp.fields.name,
              expectedVerificationStatus: accOp.fields.verification_status,
              expectedPostDigest: computeAccRowDigest(accOp.fields)
            });
            affectedAccommodationIds.push(accOp.existingId);
          }
          accIdBySourceId.set(accOp.sourceId, accOp.existingId);
          accUpdated += 1;
        }
      }

      // Build source ID map covering any accommodations already present
      if (accIdBySourceId.size < (approvedPlan.accommodations || []).length) {
        const [accRows] = await conn.query(
          'SELECT id, source_id FROM accommodations WHERE district_id = ?',
          [approvedPlan.districtId]
        );
        for (const r of accRows) accIdBySourceId.set(r.source_id, r.id);
      }

      // 3. Places & dependent relationships
      for (const pOp of approvedPlan.places || []) {
        if (pOp.operation === 'UNCHANGED') {
          placesUnchanged += 1;
          continue;
        }

        let placeId = pOp.existingId;
        if (pOp.operation === 'ADDED') {
          const colsSql = PLACE_COLUMNS.join(', ');
          const phSql = PLACE_COLUMNS.map(() => '?').join(', ');
          const insertSql = `INSERT INTO tourist_places (${colsSql}) VALUES (${phSql})`;
          assertSafeSql(insertSql, safeTargetDb);
          const vals = PLACE_COLUMNS.map((c) => serializeFieldForSql(c, pOp.fields[c], PLACE_JSON_FIELDS));
          const [insRes] = await conn.query(insertSql, vals);
          placeId = insRes.insertId;
          createdPlaceIds.push(placeId);
          createdPlacePostExpectations.push({
            id: placeId,
            slug: pOp.slug,
            expectedName: pOp.fields.name,
            expectedPostDigest: computePlaceRowDigest(pOp.fields),
            expectedLinkCount: (pOp.desiredStayLinks || []).length,
            expectedSourceCount: (pOp.desiredSources || []).length,
            expectedLinkDigest: computeStayLinksDigest(pOp.desiredStayLinks || []),
            expectedSourceDigest: computeSourcesDigest(pOp.desiredSources || [])
          });
          affectedPlaceIds.push(placeId);
          affectedPlaceSlugs.push(pOp.slug);
          placesAdded += 1;
        } else if (pOp.operation === 'UPDATED') {
          const changedCols = Object.keys(pOp.diffs || {});
          if (changedCols.some(c => !PLACE_COLUMNS.includes(c))) throw new Error("Unapproved column");
          if (changedCols.length > 0) {
            const setSql = changedCols.map((c) => `${c} = ?`).join(', ');
            const updateSql = `UPDATE tourist_places SET ${setSql} WHERE id = ?`;
            assertSafeSql(updateSql, safeTargetDb);
            const vals = changedCols.map((c) => serializeFieldForSql(c, pOp.fields[c], PLACE_JSON_FIELDS));
            await conn.query(updateSql, [...vals, placeId]);
            updatedPlacePostExpectations.push({
              id: placeId,
              expectedName: pOp.fields.name,
              expectedPublicationStatus: pOp.fields.publication_status,
              expectedIsTopRated: pOp.fields.is_top_rated,
              expectedPostDigest: computePlaceRowDigest(pOp.fields)
            });
          }
          if (pOp.stayLinksChanged) {
            stayLinksMutatedPlaceIds.push(placeId);
          }
          if (pOp.sourcesChanged) {
            sourcesMutatedPlaceIds.push(placeId);
          }
          if (pOp.stayLinksChanged || pOp.sourcesChanged) {
            updatedPlaceChildPostExpectations.push({
              id: placeId,
              slug: pOp.slug,
              expectedName: pOp.fields.name,
              expectedPublicationStatus: pOp.fields.publication_status,
              expectedIsTopRated: pOp.fields.is_top_rated,
              expectedPostDigest: computePlaceRowDigest(pOp.fields),
              stayLinksChanged: Boolean(pOp.stayLinksChanged),
              sourcesChanged: Boolean(pOp.sourcesChanged),
              expectedLinkCount: (pOp.desiredStayLinks || []).length,
              expectedSourceCount: (pOp.desiredSources || []).length,
              expectedLinkDigest: computeStayLinksDigest(pOp.desiredStayLinks || []),
              expectedSourceDigest: computeSourcesDigest(pOp.desiredSources || [])
            });
          }
          affectedPlaceIds.push(placeId);
          affectedPlaceSlugs.push(pOp.slug);
          placesUpdated += 1;
        }

        // Sync stay links ONLY when new place or diff detected
        if (pOp.operation === 'ADDED' || pOp.stayLinksChanged) {
          const delLinkSql = 'DELETE FROM tourist_place_accommodations WHERE place_id = ?';
          assertSafeSql(delLinkSql, safeTargetDb);
          await conn.query(delLinkSql, [placeId]);

          const insLinkSql =
            'INSERT INTO tourist_place_accommodations (place_id, accommodation_id, distance_km, distance_notes) VALUES (?, ?, ?, ?)';
          assertSafeSql(insLinkSql, safeTargetDb);
          for (const l of pOp.desiredStayLinks || []) {
            const accId = accIdBySourceId.get(l.accommodationSourceId);
            if (!accId) {
              throw new Error(
                `CTDMS_DEPENDENCY_ERROR: Missing accommodation ID for sourceId '${l.accommodationSourceId}' while linking place '${pOp.slug}'.`
              );
            }
            await conn.query(insLinkSql, [placeId, accId, l.distance_km ?? null, l.distance_notes ?? null]);
          }
        }

        // Sync sources ONLY when new place or diff detected
        if (pOp.operation === 'ADDED' || pOp.sourcesChanged) {
          const delSrcSql = 'DELETE FROM tourist_place_sources WHERE place_id = ?';
          assertSafeSql(delSrcSql, safeTargetDb);
          await conn.query(delSrcSql, [placeId]);

          const insSrcSql = `INSERT INTO tourist_place_sources (
            place_id, source_title, source_url, publisher, source_type, publication_date,
            accessed_at, last_verified_at, supported_fields_json, limitations
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
          assertSafeSql(insSrcSql, safeTargetDb);
          for (const s of pOp.desiredSources || []) {
            await conn.query(insSrcSql, [
              placeId,
              s.source_title,
              s.source_url,
              s.publisher,
              s.source_type,
              s.publication_date,
              s.accessed_at,
              s.last_verified_at,
              JSON.stringify(s.supported_fields_json || []),
              s.limitations
            ]);
          }
        }
      }

      // 4. Pre-commit referential & integrity checks inside transaction
      const [[integrity]] = await conn.query(
        `SELECT
          (SELECT COUNT(*) FROM tourist_places WHERE district_id = ? AND (state_id IS NULL OR district_id IS NULL)) AS null_fks,
          (SELECT COUNT(*) FROM tourist_places p JOIN districts d ON p.district_id = d.id WHERE p.district_id = ? AND p.state_id <> d.state_id) AS mismatch_states`,
        [approvedPlan.districtId, approvedPlan.districtId]
      );
      if (Number(integrity.null_fks) > 0 || Number(integrity.mismatch_states) > 0) {
        throw new Error('CTDMS_PRECOMMIT_INTEGRITY_FAILED: Null FK or state/district hierarchy mismatch detected.');
      }

      if (typeof beforeCommitHook === 'function') {
        await beforeCommitHook(conn);
      }

      // Generate rollback bundle deterministically before COMMIT
      rollbackArtifact = buildRollbackArtifact({
        plan: approvedPlan,
        snapshotArtifact: snapshot.snapshotArtifact,
        snapshotFilePath: snapshot.filePath,
        createdPlaceIds,
        createdAccIds,
        createdPlacePostExpectations,
        createdAccPostExpectations,
        updatedPlacePostExpectations,
        updatedAccPostExpectations,
        updatedPlaceChildPostExpectations,
        stayLinksMutatedPlaceIds,
        sourcesMutatedPlaceIds
      });

      if (staged) return { rollbackArtifact, scopes: [{ stateId, stateSlug: approvedPlan.stateSlug,
        districtId: approvedPlan.districtId, districtSlug: approvedPlan.districtSlug,
        placeIds: affectedPlaceIds, placeSlugs: affectedPlaceSlugs, accommodationIds: affectedAccommodationIds }] };
      if (outboxEnabled) {
        outboxEntry = await enqueueOutboxEvent(conn, {
          operationId: resolvedOperationId,
          operationType: 'ctdms_apply',
          targetDatabase: safeTargetDb,
          planHash: approvedPlan.planHash,
          stateId,
          stateSlug: approvedPlan.stateSlug,
          districtId: approvedPlan.districtId,
          districtSlug: approvedPlan.districtSlug,
          affectedPlaceIds,
          affectedPlaceSlugs,
          affectedAccommodationIds,
          beforeInsertHook: beforeOutboxHook
        });
      }

      // Persist durable rollback compensation artifact BEFORE conn.commit() (B5)
      // so commit ambiguity preserves exact recovery instructions on disk.
      preCommitWrittenRollback = writeRollbackArtifact(rollbackArtifact, artifactDir);

      try {
        await conn.commit();
        inTransaction = false;
        dbCommitted = true;
      } catch (commitErr) {
        inTransaction = false;
        writeAuditEvent(
          'COMMIT_OUTCOME_AMBIGUOUS',
          {
            errorCode: commitErr.code || null,
            message: 'Commit response unconfirmed',
            planHash: approvedPlan.planHash,
            operationId: resolvedOperationId,
            rollbackFilePath: preCommitWrittenRollback.filePath,
            rollbackSha256: preCommitWrittenRollback.rollbackSha256,
            stateSlug: approvedPlan.stateSlug,
            districtSlug: approvedPlan.districtSlug,
            targetDatabase: safeTargetDb
          },
          { auditDir: path.join(artifactDir, 'audit-logs'), runId }
        );
        const ambErr = new Error(
          'CTDMS_COMMIT_AMBIGUOUS: require independent commit evidence. Do not replay.'
        );
        ambErr.code = 'CTDMS_COMMIT_AMBIGUOUS';
        ambErr.ambiguousCommit = true;
        ambErr.operationId = resolvedOperationId;
        ambErr.rollbackFilePath = preCommitWrittenRollback.filePath;
        ambErr.rollbackSha256 = preCommitWrittenRollback.rollbackSha256;
        throw ambErr;
      }
    } catch (txErr) {
      if (inTransaction) {
        try {
          await conn.rollback();
          // Safe to remove pre-commit rollback artifact ONLY when DB rollback deterministically succeeded
          if (preCommitWrittenRollback.filePath && fs.existsSync(preCommitWrittenRollback.filePath)) {
            try { fs.unlinkSync(preCommitWrittenRollback.filePath); } catch {}
            preCommitWrittenRollback = { filePath: null, rollbackSha256: null };
          }
        } catch {
          throw Object.assign(new Error('CTDMS_ROLLBACK_UNCONFIRMED'),
            { operationId:resolvedOperationId, outcome:'OUTCOME_UNKNOWN' });
        }
      }
      if (!staged && !txErr?.ambiguousCommit) {
        writeAuditEvent(
          'APPLY_ROLLED_BACK',
          {
            error: txErr.message,
            planHash: approvedPlan.planHash,
            operationId: resolvedOperationId
          },
          { auditDir: path.join(artifactDir, 'audit-logs'), runId }
        );
      }
      throw txErr;
    }

    // Post-commit phase: DB is durably committed (`dbCommitted === true`).
    // Never log APPLY_ROLLED_BACK for post-commit artifact or handoff delivery failures.
    let writtenRollback = preCommitWrittenRollback;
    let postFingerprint = { fingerprintSha256: null };
    let postCommitError = null;
    try {
      if (!writtenRollback?.filePath) {
        writtenRollback = writeRollbackArtifact(rollbackArtifact, artifactDir);
      }
      postFingerprint = await computeDatabaseFingerprint(conn, safeTargetDb, approvedPlan.districtId);
    } catch (artErr) {
      postCommitError = artErr.message;
    }

    if (typeof afterCommitBeforePublishHook === 'function') {
      await afterCommitBeforePublishHook({
        operationId: resolvedOperationId,
        outboxEntry,
        dbCommitted
      });
    }

    const resolvedHandoffDir = handoffDir || path.join(artifactDir, 'invalidation-handoff');
    let invalidationDeliveryStatus = 'pending';
    let invalidationEventId = outboxEntry?.event?.eventId || null;
    let invalidationHandoffPath = null;
    let invalidationError = null;

    if (outboxEntry) {
      const dispatchRes = await dispatchOutboxRow(
        conn,
        {
          id: outboxEntry.outboxId,
          event_id: outboxEntry.event.eventId,
          attempt_count: 0,
          payload_json: outboxEntry.event
        },
        {
          handoffDir: resolvedHandoffDir,
          consumer: invalidationConsumer,
          maxAttempts: outboxMaxAttempts,
          baseBackoffMs: outboxRetryBaseMs
        }
      );
      invalidationDeliveryStatus = dispatchRes.deliveryStatus;
      invalidationHandoffPath = dispatchRes.latestPath || null;
      invalidationError = dispatchRes.error || null;
    } else {
      try {
        const handoff = await emitInvalidationHandoff(
          {
            targetDatabase: safeTargetDb,
            planHash: approvedPlan.planHash,
            stateId,
            stateSlug: approvedPlan.stateSlug,
            districtId: approvedPlan.districtId,
            districtSlug: approvedPlan.districtSlug,
            affectedPlaceIds,
            affectedPlaceSlugs,
            affectedAccommodationIds,
            operationId: resolvedOperationId,
            operationType: 'ctdms_apply'
          },
          {
            handoffDir: resolvedHandoffDir,
            consumer: invalidationConsumer
          }
        );
        invalidationDeliveryStatus = 'published';
        invalidationEventId = handoff.event.eventId;
        invalidationHandoffPath = handoff.latestPath;
      } catch (handoffErr) {
        invalidationDeliveryStatus = 'pending';
        invalidationError = handoffErr.message;
      }
    }

    const executionResult = {
      status: invalidationDeliveryStatus === 'published' ? 'APPLIED' : 'APPLIED_PENDING_INVALIDATION',
      dbCommitted: true,
      operationId: resolvedOperationId,
      targetDatabase: safeTargetDb,
      stateSlug: approvedPlan.stateSlug,
      districtSlug: approvedPlan.districtSlug,
      districtId: approvedPlan.districtId,
      planHash: approvedPlan.planHash,
      added: placesAdded,
      updated: placesUpdated,
      unchanged: placesUnchanged,
      accommodationsAdded: accAdded,
      accommodationsUpdated: accUpdated,
      accommodationsUnchanged: accUnchanged,
      createdPlaceIds,
      createdAccIds,
      snapshotFilePath: snapshot.filePath,
      snapshotSha256: snapshot.snapshotSha256,
      rollbackFilePath: writtenRollback.filePath,
      rollbackSha256: writtenRollback.rollbackSha256,
      postCommitFingerprintSha256: postFingerprint.fingerprintSha256,
      invalidationEventId,
      invalidationDeliveryStatus,
      invalidationHandoffPath,
      invalidationError,
      postCommitArtifactError: postCommitError
    };

    try {
      saveExecutionCheckpoint(
        path.join(artifactDir, 'checkpoints', `${approvedPlan.districtSlug}-last-apply.json`),
        executionResult
      );
      writeAuditEvent(
        invalidationDeliveryStatus === 'published' ? 'APPLY_COMMITTED' : 'APPLY_COMMITTED_OUTBOX_PENDING',
        executionResult,
        { auditDir: path.join(artifactDir, 'audit-logs'), runId }
      );
    } catch {
      // Never convert committed execution into failure if local checkpoint/audit log write fails post-commit
    }

    return executionResult;
  } finally {
    // The dedicated outer session retains the lock until disconnect after COMMIT or ROLLBACK.
    if (!staged) await releaseDistrictAdvisoryLock(conn, lockName);
  }
}

export default {
  computeDeterministicPlanHash,
  applyApprovedPlan
};
