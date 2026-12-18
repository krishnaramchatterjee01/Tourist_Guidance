import { controlledOperation } from '../cache/controlled/session.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertAllowedTargetDatabaseName, verifyConnectionDatabase } from './dbSafety.js';
import { canonicalJson } from './ctdmsRepository.js';
import { DEFAULT_ARTIFACT_DIR, writeJsonAtomic } from './snapshotBackup.js';
import { emitInvalidationHandoff } from './cacheInvalidationHandoff.js';
import {
  dispatchOutboxRow,
  enqueueOutboxEvent,
  hasOutboxTable
} from '../cache/invalidationOutbox.js';

const PLACE_RESTORE_COLUMNS = [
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

const ACC_RESTORE_COLUMNS = [
  'source_id', 'state_id', 'district_id', 'zone_name', 'name', 'accommodation_type',
  'operator_name', 'registration_info', 'address', 'pincode', 'phone', 'email',
  'official_website', 'booking_url', 'google_maps_url', 'image_url', 'latitude', 'longitude',
  'tariff_range', 'published_facilities_json', 'safety_evidence_json', 'verification_status',
  'last_verified_at'
];

const JSON_COLUMNS = new Set([
  'alternative_names', 'secondary_categories', 'things_to_do', 'nearby_attractions_json',
  'visitor_info_json', 'transport_info_json', 'accessibility_details_json', 'budget_info_json',
  'verification_metadata_json', 'published_facilities_json', 'safety_evidence_json',
  'supported_fields_json'
]);

function toSqlValue(col, rawVal) {
  if (rawVal === undefined || rawVal === null) return null;
  if (JSON_COLUMNS.has(col)) {
    return typeof rawVal === 'string' ? rawVal : JSON.stringify(rawVal);
  }
  if (rawVal instanceof Date) {
    const y = rawVal.getFullYear();
    const m = String(rawVal.getMonth() + 1).padStart(2, '0');
    const d = String(rawVal.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return rawVal;
}

/**
 * Generates deterministic pre-commit rollback artifact describing exact reverse compensation
 * (removing only newly inserted rows and restoring before-values for updated rows/links).
 */
export function buildRollbackArtifact({
  plan,
  snapshotArtifact,
  snapshotFilePath,
  createdPlaceIds = [],
  createdAccIds = [],
  updatedPlacePostExpectations = [],
  updatedAccPostExpectations = []
}) {
  const safeDb = assertAllowedTargetDatabaseName(plan.targetDatabase);
  const core = {
    schemaVersion: '1.0.0',
    targetDatabase: safeDb,
    stateSlug: plan.stateSlug,
    districtSlug: plan.districtSlug,
    districtId: plan.districtId,
    planHash: plan.planHash,
    snapshotSha256: snapshotArtifact.snapshotSha256,
    snapshotFilePath,
    createdPlaceIds: [...createdPlaceIds].sort((a, b) => a - b),
    createdAccIds: [...createdAccIds].sort((a, b) => a - b),
    updatedPlacePostExpectations,
    updatedAccPostExpectations,
    districtAboutUpdated: Boolean(plan.districtUpdate),
    districtBeforeAbout: snapshotArtifact.rows.district?.about_description ?? null,
    districtAfterAbout: plan.districtUpdate?.after ?? null,
    beforeRows: snapshotArtifact.rows
  };
  const rollbackSha256 = crypto
    .createHash('sha256')
    .update(canonicalJson(core))
    .digest('hex');

  return {
    ...core,
    generatedAt: new Date().toISOString(),
    rollbackSha256
  };
}

export function writeRollbackArtifact(rollbackArtifact, artifactDir = DEFAULT_ARTIFACT_DIR) {
  const filePath = path.join(
    artifactDir,
    `${rollbackArtifact.districtSlug}-${rollbackArtifact.planHash.slice(0, 12)}-rollback.json`
  );
  writeJsonAtomic(filePath, rollbackArtifact);
  JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return { filePath, rollbackSha256: rollbackArtifact.rollbackSha256 };
}

/**
 * Executes scoped compensating rollback inside a single transaction on an isolated DB.
 * Rejects stale/conflicting row state unless explicit forceStale=true override is supplied.
 * Uses dependency-safe reverse order: child links/sources -> place restore/delete -> acc restore/delete -> district about.
 */
export async function executeScopedRollback(conn, rollbackArtifact, {
  forceStale = false,
  operationId = null,
  requireOutbox = false,
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  consumer = null,
  beforeCommitHook = null,
  beforeOutboxHook = null,
  outboxMaxAttempts = 5,
  outboxRetryBaseMs = 1000
} = {}) {
  const safeDb = assertAllowedTargetDatabaseName(rollbackArtifact?.targetDatabase);
  const staged = controlledOperation(conn, safeDb, 'rollback');
  await verifyConnectionDatabase(conn, safeDb);

  const outboxEnabled = !staged && await hasOutboxTable(conn);
  if (requireOutbox && !outboxEnabled) {
    throw new Error('CTDMS_OUTBOX_MISSING: cache_invalidation_outbox table does not exist on target database.');
  }

  const resolvedOperationId =
    operationId || `ctdms-rb:${String(rollbackArtifact.planHash || 'unknown').slice(0, 16)}:${crypto.randomUUID()}`;

  const beforePlaceMap = new Map(
    (rollbackArtifact.beforeRows?.tourist_places || []).map((r) => [r.id, r])
  );
  const beforeAccMap = new Map(
    (rollbackArtifact.beforeRows?.accommodations || []).map((r) => [r.id, r])
  );

  const beforeLinksByPlace = new Map();
  for (const l of rollbackArtifact.beforeRows?.tourist_place_accommodations || []) {
    if (!beforeLinksByPlace.has(l.place_id)) beforeLinksByPlace.set(l.place_id, []);
    beforeLinksByPlace.get(l.place_id).push(l);
  }
  const beforeSourcesByPlace = new Map();
  for (const s of rollbackArtifact.beforeRows?.tourist_place_sources || []) {
    if (!beforeSourcesByPlace.has(s.place_id)) beforeSourcesByPlace.set(s.place_id, []);
    beforeSourcesByPlace.get(s.place_id).push(s);
  }

  let resolvedStateSlug = rollbackArtifact.stateSlug || null;
  let resolvedStateId = rollbackArtifact.beforeRows?.district?.state_id || null;
  const resolvedDistrictSlug = rollbackArtifact.districtSlug || rollbackArtifact.beforeRows?.district?.slug || null;
  if ((!resolvedStateSlug || !resolvedStateId) && rollbackArtifact.districtId) {
    const [sRows] = await conn.query(
      'SELECT s.id AS state_id, s.slug AS state_slug FROM districts d JOIN states s ON d.state_id = s.id WHERE d.id = ? LIMIT 1',
      [rollbackArtifact.districtId]
    );
    if (sRows[0]) {
      resolvedStateId = resolvedStateId || sRows[0].state_id;
      resolvedStateSlug = resolvedStateSlug || sRows[0].state_slug;
    }
  }

  const createdPlaceIds = rollbackArtifact.createdPlaceIds || [];
  const createdAccIds = rollbackArtifact.createdAccIds || [];
  const affectedPlaceIdsSet = new Set([
    ...createdPlaceIds,
    ...(rollbackArtifact.updatedPlacePostExpectations || []).map((e) => e.id)
  ]);
  const affectedPlaceSlugsSet = new Set(
    (rollbackArtifact.updatedPlacePostExpectations || [])
      .map((e) => beforePlaceMap.get(e.id)?.slug)
      .filter(Boolean)
  );
  if (createdPlaceIds.length > 0) {
    const placeholders = createdPlaceIds.map(() => '?').join(',');
    const [createdSlugRows] = await conn.query(
      `SELECT id, slug FROM tourist_places WHERE id IN (${placeholders})`,
      createdPlaceIds
    );
    for (const row of createdSlugRows) {
      if (row.slug) affectedPlaceSlugsSet.add(row.slug);
    }
  }
  const affectedAccIdsSet = new Set([
    ...createdAccIds,
    ...(rollbackArtifact.updatedAccPostExpectations || []).map((e) => e.id)
  ]);

  let restoredPlaces = 0;
  let deletedPlaces = 0;
  let restoredAccommodations = 0;
  let deletedAccommodations = 0;
  let outboxEntry = null;
  let inTransaction = false;

  if (!staged) await conn.beginTransaction();
  inTransaction = !staged;
  try {
    // 1. Staleness / conflict detection on updated rows before mutating anything
    if (!forceStale) {
      for (const exp of rollbackArtifact.updatedPlacePostExpectations || []) {
        const [rows] = await conn.query(
          'SELECT name, publication_status, badge, is_popular, is_top_rated, is_offbeat FROM tourist_places WHERE id = ?',
          [exp.id]
        );
        const cur = rows[0];
        if (!cur) {
          throw new Error(`CTDMS_ROLLBACK_STALE_CONFLICT: Place id=${exp.id} no longer exists.`);
        }
        if (
          cur.name !== exp.expectedName ||
          cur.publication_status !== exp.expectedPublicationStatus ||
          Number(cur.is_top_rated) !== Number(exp.expectedIsTopRated)
        ) {
          throw new Error(
            `CTDMS_ROLLBACK_STALE_CONFLICT: Place id=${exp.id} was externally modified after apply (curName='${cur.name}', expected='${exp.expectedName}').`
          );
        }
      }
      for (const exp of rollbackArtifact.updatedAccPostExpectations || []) {
        const [rows] = await conn.query(
          'SELECT name, verification_status FROM accommodations WHERE id = ?',
          [exp.id]
        );
        const cur = rows[0];
        if (!cur || cur.name !== exp.expectedName || cur.verification_status !== exp.expectedVerificationStatus) {
          throw new Error(
            `CTDMS_ROLLBACK_STALE_CONFLICT: Accommodation id=${exp.id} was externally modified after apply.`
          );
        }
      }
    }

    // 2. Restore child tables for affected pre-existing places
    const updatedPlaceIds = (rollbackArtifact.updatedPlacePostExpectations || []).map((e) => e.id);
    const affectedPrePlaceIds = new Set([...beforeLinksByPlace.keys(), ...beforeSourcesByPlace.keys(), ...updatedPlaceIds]);

    for (const pid of affectedPrePlaceIds) {
      if (createdPlaceIds.includes(pid)) continue;
      await conn.query('DELETE FROM tourist_place_accommodations WHERE place_id = ?', [pid]);
      for (const l of beforeLinksByPlace.get(pid) || []) {
        await conn.query(
          `INSERT INTO tourist_place_accommodations (place_id, accommodation_id, distance_km, distance_notes)
           VALUES (?, ?, ?, ?)`,
          [l.place_id, l.accommodation_id, l.distance_km ?? null, l.distance_notes ?? null]
        );
      }

      await conn.query('DELETE FROM tourist_place_sources WHERE place_id = ?', [pid]);
      for (const s of beforeSourcesByPlace.get(pid) || []) {
        await conn.query(
          `INSERT INTO tourist_place_sources (
            place_id, source_title, source_url, publisher, source_type, publication_date,
            accessed_at, last_verified_at, supported_fields_json, limitations
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            s.place_id,
            s.source_title,
            s.source_url ?? null,
            s.publisher,
            s.source_type,
            s.publication_date ?? null,
            toSqlValue('accessed_at', s.accessed_at),
            toSqlValue('last_verified_at', s.last_verified_at),
            toSqlValue('supported_fields_json', s.supported_fields_json),
            s.limitations ?? null
          ]
        );
      }
    }

    // 3. Restore before-values for updated places
    for (const exp of rollbackArtifact.updatedPlacePostExpectations || []) {
      const beforeRow = beforePlaceMap.get(exp.id);
      if (!beforeRow) continue;
      const assignments = PLACE_RESTORE_COLUMNS.map((c) => `${c} = ?`).join(', ');
      const values = PLACE_RESTORE_COLUMNS.map((c) => toSqlValue(c, beforeRow[c]));
      await conn.query(`UPDATE tourist_places SET ${assignments} WHERE id = ?`, [...values, exp.id]);
      restoredPlaces += 1;
    }

    // 4. Delete ONLY places inserted during this execution (FK CASCADE clears child links/sources cleanly)
    for (const createdId of [...createdPlaceIds].reverse()) {
      const [delRes] = await conn.query('DELETE FROM tourist_places WHERE id = ?', [createdId]);
      deletedPlaces += delRes.affectedRows || 0;
    }

    // 5. Restore updated accommodations
    for (const exp of rollbackArtifact.updatedAccPostExpectations || []) {
      const beforeAcc = beforeAccMap.get(exp.id);
      if (!beforeAcc) continue;
      const assignments = ACC_RESTORE_COLUMNS.map((c) => `${c} = ?`).join(', ');
      const values = ACC_RESTORE_COLUMNS.map((c) => toSqlValue(c, beforeAcc[c]));
      await conn.query(`UPDATE accommodations SET ${assignments} WHERE id = ?`, [...values, exp.id]);
      restoredAccommodations += 1;
    }

    // 6. Delete ONLY accommodations inserted during this execution
    for (const createdAccId of [...createdAccIds].reverse()) {
      const [delRes] = await conn.query('DELETE FROM accommodations WHERE id = ?', [createdAccId]);
      deletedAccommodations += delRes.affectedRows || 0;
    }

    // 7. Restore district about_description if modified
    if (rollbackArtifact.districtAboutUpdated && rollbackArtifact.districtId) {
      await conn.query('UPDATE districts SET about_description = ? WHERE id = ?', [
        rollbackArtifact.districtBeforeAbout ?? null,
        rollbackArtifact.districtId
      ]);
    }

    if (typeof beforeCommitHook === 'function') {
      await beforeCommitHook(conn);
    }

    if (staged) return { scopes: [{ stateId: resolvedStateId, stateSlug: resolvedStateSlug,
      districtId: rollbackArtifact.districtId, districtSlug: resolvedDistrictSlug,
      placeIds: [...affectedPlaceIdsSet], placeSlugs: [...affectedPlaceSlugsSet],
      accommodationIds: [...affectedAccIdsSet] }] };
    if (outboxEnabled) {
      outboxEntry = await enqueueOutboxEvent(conn, {
        operationId: resolvedOperationId,
        operationType: 'ctdms_rollback',
        targetDatabase: safeDb,
        planHash: rollbackArtifact.planHash,
        stateId: resolvedStateId,
        stateSlug: resolvedStateSlug,
        districtId: rollbackArtifact.districtId || null,
        districtSlug: resolvedDistrictSlug,
        affectedPlaceIds: Array.from(affectedPlaceIdsSet),
        affectedPlaceSlugs: Array.from(affectedPlaceSlugsSet),
        affectedAccommodationIds: Array.from(affectedAccIdsSet),
        beforeInsertHook: beforeOutboxHook
      });
    }

    inTransaction = false;
    try {
      await conn.commit();
    } catch {
      const error = new Error('CTDMS_ROLLBACK_COMMIT_UNCONFIRMED');
      Object.assign(error, { ambiguousCommit:true, operationId:resolvedOperationId, outcome:'OUTCOME_UNKNOWN' });
      throw error;
    }
  } catch (err) {
    if (inTransaction) {
      try { await conn.rollback(); }
      catch { throw Object.assign(new Error('CTDMS_ROLLBACK_UNCONFIRMED'),
        { operationId:resolvedOperationId, outcome:'OUTCOME_UNKNOWN' }); }
    }
    throw err;
  }

  let invalidationEventId = outboxEntry?.event?.eventId || null;
  let invalidationDeliveryStatus = 'pending';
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
        handoffDir,
        consumer,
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
          targetDatabase: safeDb,
          planHash: rollbackArtifact.planHash,
          stateId: resolvedStateId,
          stateSlug: resolvedStateSlug,
          districtId: rollbackArtifact.districtId || null,
          districtSlug: resolvedDistrictSlug,
          affectedPlaceIds: Array.from(affectedPlaceIdsSet),
          affectedPlaceSlugs: Array.from(affectedPlaceSlugsSet),
          affectedAccommodationIds: Array.from(affectedAccIdsSet),
          operationId: resolvedOperationId,
          operationType: 'ctdms_rollback'
        },
        { handoffDir, consumer }
      );
      invalidationEventId = handoff.event.eventId;
      invalidationDeliveryStatus = 'published';
      invalidationHandoffPath = handoff.latestPath;
    } catch (handoffErr) {
      invalidationDeliveryStatus = 'pending';
      invalidationError = handoffErr.message;
    }
  }

  return {
    rolledBack: true,
    dbCommitted: true,
    operationId: resolvedOperationId,
    targetDatabase: safeDb,
    planHash: rollbackArtifact.planHash,
    restoredPlaces,
    deletedPlaces,
    restoredAccommodations,
    deletedAccommodations,
    invalidationEventId,
    invalidationDeliveryStatus,
    invalidationHandoffPath,
    invalidationError
  };
}

export default {
  buildRollbackArtifact,
  writeRollbackArtifact,
  executeScopedRollback
};
