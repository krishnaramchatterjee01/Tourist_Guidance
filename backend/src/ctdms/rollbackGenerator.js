import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertAllowedTargetDatabaseName, verifyConnectionDatabase } from './dbSafety.js';
import { canonicalJson } from './ctdmsRepository.js';
import { DEFAULT_ARTIFACT_DIR, writeJsonAtomic } from './snapshotBackup.js';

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
export async function executeScopedRollback(conn, rollbackArtifact, { forceStale = false } = {}) {
  const safeDb = assertAllowedTargetDatabaseName(rollbackArtifact?.targetDatabase);
  await verifyConnectionDatabase(conn, safeDb);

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

  await conn.beginTransaction();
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
    const createdPlaceIds = rollbackArtifact.createdPlaceIds || [];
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
    let restoredPlaces = 0;
    for (const exp of rollbackArtifact.updatedPlacePostExpectations || []) {
      const beforeRow = beforePlaceMap.get(exp.id);
      if (!beforeRow) continue;
      const assignments = PLACE_RESTORE_COLUMNS.map((c) => `${c} = ?`).join(', ');
      const values = PLACE_RESTORE_COLUMNS.map((c) => toSqlValue(c, beforeRow[c]));
      await conn.query(`UPDATE tourist_places SET ${assignments} WHERE id = ?`, [...values, exp.id]);
      restoredPlaces += 1;
    }

    // 4. Delete ONLY places inserted during this execution (FK CASCADE clears child links/sources cleanly)
    let deletedPlaces = 0;
    for (const createdId of [...createdPlaceIds].reverse()) {
      const [delRes] = await conn.query('DELETE FROM tourist_places WHERE id = ?', [createdId]);
      deletedPlaces += delRes.affectedRows || 0;
    }

    // 5. Restore updated accommodations
    let restoredAccommodations = 0;
    for (const exp of rollbackArtifact.updatedAccPostExpectations || []) {
      const beforeAcc = beforeAccMap.get(exp.id);
      if (!beforeAcc) continue;
      const assignments = ACC_RESTORE_COLUMNS.map((c) => `${c} = ?`).join(', ');
      const values = ACC_RESTORE_COLUMNS.map((c) => toSqlValue(c, beforeAcc[c]));
      await conn.query(`UPDATE accommodations SET ${assignments} WHERE id = ?`, [...values, exp.id]);
      restoredAccommodations += 1;
    }

    // 6. Delete ONLY accommodations inserted during this execution
    let deletedAccommodations = 0;
    for (const createdAccId of [...(rollbackArtifact.createdAccIds || [])].reverse()) {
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

    await conn.commit();
    return {
      rolledBack: true,
      targetDatabase: safeDb,
      planHash: rollbackArtifact.planHash,
      restoredPlaces,
      deletedPlaces,
      restoredAccommodations,
      deletedAccommodations
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

export default {
  buildRollbackArtifact,
  writeRollbackArtifact,
  executeScopedRollback
};
