import { controlledOperation } from '../cache/controlled/session.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  acquireDistrictAdvisoryLock,
  assertAllowedTargetDatabaseName,
  releaseDistrictAdvisoryLock,
  verifyConnectionDatabase
} from './dbSafety.js';
import { canonicalJson, normalizeDecimal } from './ctdmsRepository.js';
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

const DECIMAL_DIGEST_COLS = new Set(['latitude', 'longitude', 'rating_value']);
const INT_DIGEST_COLS = new Set([
  'state_id', 'district_id', 'directions_enabled', 'is_popular', 'is_offbeat',
  'is_top_rated', 'rating_scale', 'rating_review_count', 'display_order'
]);

function normalizeFieldForDigest(col, rawVal) {
  if (rawVal === undefined || rawVal === null) return null;
  if (JSON_COLUMNS.has(col)) {
    if (typeof rawVal === 'string') {
      try {
        return JSON.parse(rawVal);
      } catch {
        return rawVal;
      }
    }
    return rawVal;
  }
  if (DECIMAL_DIGEST_COLS.has(col)) {
    return normalizeDecimal(rawVal);
  }
  if (INT_DIGEST_COLS.has(col)) {
    return Number(rawVal);
  }
  return toSqlValue(col, rawVal);
}

export function computeRowDigest(columns, row) {
  if (!row) return null;
  const projected = {};
  for (const col of columns) {
    projected[col] = normalizeFieldForDigest(col, row[col]);
  }
  return crypto.createHash('sha256').update(canonicalJson(projected)).digest('hex');
}

export function computePlaceRowDigest(row) {
  return computeRowDigest(PLACE_RESTORE_COLUMNS, row);
}

export function computeAccRowDigest(row) {
  return computeRowDigest(ACC_RESTORE_COLUMNS, row);
}

function computeStayLinksDigest(links = []) {
  const normalized = (links || [])
    .map((l) => ({
      accommodationSourceId: l.accommodationSourceId ?? l.accommodation_source_id ?? null,
      distance_km: l.distance_km != null ? Number(Number(l.distance_km).toFixed(2)) : null,
      distance_notes: l.distance_notes ?? null
    }))
    .sort((a, b) => String(a.accommodationSourceId).localeCompare(String(b.accommodationSourceId)));
  return crypto.createHash('sha256').update(canonicalJson(normalized)).digest('hex');
}

function computeSourcesDigest(sources = []) {
  const normalized = (sources || [])
    .map((s) => ({
      source_title: s.source_title,
      source_url: s.source_url ?? null,
      publisher: s.publisher,
      source_type: s.source_type,
      publication_date: s.publication_date ?? null,
      accessed_at: toSqlValue('accessed_at', s.accessed_at),
      last_verified_at: toSqlValue('last_verified_at', s.last_verified_at),
      supported_fields_json: typeof s.supported_fields_json === 'string'
        ? JSON.parse(s.supported_fields_json)
        : (s.supported_fields_json || []),
      limitations: s.limitations ?? null
    }))
    .sort((a, b) => `${a.source_title}|${a.source_url}`.localeCompare(`${b.source_title}|${b.source_url}`));
  return crypto.createHash('sha256').update(canonicalJson(normalized)).digest('hex');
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
  createdPlacePostExpectations = [],
  createdAccPostExpectations = [],
  updatedPlacePostExpectations = [],
  updatedAccPostExpectations = [],
  updatedPlaceChildPostExpectations = null,
  stayLinksMutatedPlaceIds = null,
  sourcesMutatedPlaceIds = null
}) {
  const safeDb = assertAllowedTargetDatabaseName(plan.targetDatabase);
  const beforePlacesById = new Map((snapshotArtifact?.rows?.tourist_places || []).map((r) => [r.id, r]));
  const beforeAccsById = new Map((snapshotArtifact?.rows?.accommodations || []).map((r) => [r.id, r]));
  const planPlacesById = new Map(
    (plan.places || []).filter((p) => Number.isInteger(p.existingId)).map((p) => [p.existingId, p])
  );
  const planAccsById = new Map(
    (plan.accommodations || []).filter((a) => Number.isInteger(a.existingId)).map((a) => [a.existingId, a])
  );

  const enrichedUpdatedPlaces = (updatedPlacePostExpectations || []).map((exp) => {
    const beforeRow = beforePlacesById.get(exp.id) || null;
    const planOp = planPlacesById.get(exp.id) || null;
    return {
      ...exp,
      expectedPostDigest: exp.expectedPostDigest ?? (planOp?.fields ? computePlaceRowDigest(planOp.fields) : null),
      expectedBeforeDigest: exp.expectedBeforeDigest ?? (beforeRow ? computePlaceRowDigest(beforeRow) : null)
    };
  });

  const enrichedUpdatedAccs = (updatedAccPostExpectations || []).map((exp) => {
    const beforeRow = beforeAccsById.get(exp.id) || null;
    const planOp = planAccsById.get(exp.id) || null;
    return {
      ...exp,
      expectedPostDigest: exp.expectedPostDigest ?? (planOp?.fields ? computeAccRowDigest(planOp.fields) : null),
      expectedBeforeDigest: exp.expectedBeforeDigest ?? (beforeRow ? computeAccRowDigest(beforeRow) : null)
    };
  });

  const derivedChildExpectations = Array.isArray(updatedPlaceChildPostExpectations)
    ? [...updatedPlaceChildPostExpectations].sort((a, b) => a.id - b.id)
    : (plan.places || [])
        .filter((p) => p.operation === 'UPDATED' && Number.isInteger(p.existingId) && (p.stayLinksChanged || p.sourcesChanged))
        .map((p) => ({
          id: p.existingId,
          slug: p.slug,
          expectedName: p.fields?.name ?? null,
          expectedPublicationStatus: p.fields?.publication_status ?? null,
          expectedIsTopRated: p.fields?.is_top_rated ?? 0,
          expectedPostDigest: p.fields ? computePlaceRowDigest(p.fields) : null,
          stayLinksChanged: Boolean(p.stayLinksChanged),
          sourcesChanged: Boolean(p.sourcesChanged),
          expectedLinkCount: (p.desiredStayLinks || []).length,
          expectedSourceCount: (p.desiredSources || []).length,
          expectedLinkDigest: computeStayLinksDigest(p.desiredStayLinks || []),
          expectedSourceDigest: computeSourcesDigest(p.desiredSources || [])
        }))
        .sort((a, b) => a.id - b.id);

  const derivedStayLinksMutatedIds = Array.isArray(stayLinksMutatedPlaceIds)
    ? [...new Set(stayLinksMutatedPlaceIds.filter(Number.isInteger))].sort((a, b) => a - b)
    : [...new Set(
        (plan.places || [])
          .filter((p) => p.operation === 'UPDATED' && p.stayLinksChanged && Number.isInteger(p.existingId))
          .map((p) => p.existingId)
      )].sort((a, b) => a - b);

  const derivedSourcesMutatedIds = Array.isArray(sourcesMutatedPlaceIds)
    ? [...new Set(sourcesMutatedPlaceIds.filter(Number.isInteger))].sort((a, b) => a - b)
    : [...new Set(
        (plan.places || [])
          .filter((p) => p.operation === 'UPDATED' && p.sourcesChanged && Number.isInteger(p.existingId))
          .map((p) => p.existingId)
      )].sort((a, b) => a - b);

  const core = {
    schemaVersion: '1.1.0',
    targetDatabase: safeDb,
    stateSlug: plan.stateSlug,
    districtSlug: plan.districtSlug,
    districtId: plan.districtId,
    planHash: plan.planHash,
    snapshotSha256: snapshotArtifact.snapshotSha256,
    snapshotFilePath,
    createdPlaceIds: [...createdPlaceIds].sort((a, b) => a - b),
    createdAccIds: [...createdAccIds].sort((a, b) => a - b),
    createdPlacePostExpectations: [...createdPlacePostExpectations].sort((a, b) => a.id - b.id),
    createdAccPostExpectations: [...createdAccPostExpectations].sort((a, b) => a.id - b.id),
    updatedPlacePostExpectations: enrichedUpdatedPlaces,
    updatedAccPostExpectations: enrichedUpdatedAccs,
    updatedPlaceChildPostExpectations: derivedChildExpectations,
    stayLinksMutatedPlaceIds: derivedStayLinksMutatedIds,
    sourcesMutatedPlaceIds: derivedSourcesMutatedIds,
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

export function computeRollbackCoreSha256(rollbackArtifact) {
  if (!rollbackArtifact || typeof rollbackArtifact !== 'object') return null;
  const { generatedAt: _g, rollbackSha256: _h, ...core } = rollbackArtifact;
  return crypto.createHash('sha256').update(canonicalJson(core)).digest('hex');
}

export function writeRollbackArtifact(rollbackArtifact, artifactDir = DEFAULT_ARTIFACT_DIR) {
  const filePath = path.join(
    artifactDir,
    `${rollbackArtifact.districtSlug}-${rollbackArtifact.planHash.slice(0, 12)}-rollback.json`
  );
  writeJsonAtomic(filePath, rollbackArtifact);
  const readBack = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const verifiedHash = computeRollbackCoreSha256(readBack);
  if (!rollbackArtifact.rollbackSha256 || verifiedHash !== rollbackArtifact.rollbackSha256) {
    throw new Error('CTDMS_ROLLBACK_ARTIFACT_INVALID: Rollback artifact failed durable read-back digest verification.');
  }
  return { filePath, rollbackSha256: rollbackArtifact.rollbackSha256 };
}

/**
 * Shared postimage & child-integrity validator used uniformly by both
 * standalone and controlled (`stage()`) transactions with `FOR UPDATE` locks.
 * Fails closed (`CTDMS_ROLLBACK_ALREADY_RESTORED` or `CTDMS_ROLLBACK_STALE_CONFLICT`).
 */
export async function validateRollbackPostimages(conn, rollbackArtifact, {
  beforePlaceMap = new Map((rollbackArtifact.beforeRows?.tourist_places || []).map((r) => [r.id, r])),
  beforeAccMap = new Map((rollbackArtifact.beforeRows?.accommodations || []).map((r) => [r.id, r])),
  beforeLinksByPlace = null,
  beforeSourcesByPlace = null
} = {}) {
  const linksMap = beforeLinksByPlace || (() => {
    const m = new Map();
    for (const l of rollbackArtifact.beforeRows?.tourist_place_accommodations || []) {
      if (!m.has(l.place_id)) m.set(l.place_id, []);
      m.get(l.place_id).push(l);
    }
    return m;
  })();
  const sourcesMap = beforeSourcesByPlace || (() => {
    const m = new Map();
    for (const s of rollbackArtifact.beforeRows?.tourist_place_sources || []) {
      if (!m.has(s.place_id)) m.set(s.place_id, []);
      m.get(s.place_id).push(s);
    }
    return m;
  })();

  const createdPlaceIds = rollbackArtifact.createdPlaceIds || [];
  const createdAccIds = rollbackArtifact.createdAccIds || [];
  const createdPlacePostExpectations = rollbackArtifact.createdPlacePostExpectations || [];
  const createdAccPostExpectations = rollbackArtifact.createdAccPostExpectations || [];
  const updatedPlaceChildExpectations = rollbackArtifact.updatedPlaceChildPostExpectations || [];

  const mismatches = [];
  const preimageStatuses = [];
  const normRawLinks = (rows) =>
    (rows || [])
      .map((l) => ({
        accommodation_id: Number(l.accommodation_id),
        distance_km: l.distance_km != null ? Number(Number(l.distance_km).toFixed(2)) : null,
        distance_notes: l.distance_notes ?? null
      }))
      .sort((a, b) => a.accommodation_id - b.accommodation_id);

  if (rollbackArtifact.districtAboutUpdated && rollbackArtifact.districtId) {
    const [distRows] = await conn.query(
      'SELECT id, about_description FROM districts WHERE id = ? FOR UPDATE',
      [rollbackArtifact.districtId]
    );
    const curDist = distRows?.[0];
    const curAbout = curDist?.about_description ?? null;
    const expectedAfter = rollbackArtifact.districtAfterAbout ?? null;
    const expectedBefore = rollbackArtifact.districtBeforeAbout ?? null;
    if (!curDist || curAbout !== expectedAfter) {
      mismatches.push({
        entity: 'district',
        id: rollbackArtifact.districtId,
        detail: 'District about_description differs from postimage expectation.'
      });
    }
    preimageStatuses.push(Boolean(curDist && curAbout === expectedBefore));
  }

  const checkedPlaceIds = new Set();
  for (const exp of rollbackArtifact.updatedPlacePostExpectations || []) {
    const beforeRow = beforePlaceMap.get(exp.id) || null;
    const [rows] = await conn.query('SELECT * FROM tourist_places WHERE id = ? FOR UPDATE', [exp.id]);
    const cur = rows?.[0];
    const beforeDigest = exp.expectedBeforeDigest || (beforeRow ? computePlaceRowDigest(beforeRow) : null);
    if (!cur) {
      mismatches.push({ entity: 'tourist_place', id: exp.id, detail: `Place id=${exp.id} no longer exists.` });
      preimageStatuses.push(false);
    } else if (exp.expectedPostDigest) {
      const curDigest = computePlaceRowDigest(cur);
      if (curDigest !== exp.expectedPostDigest) {
        mismatches.push({ entity: 'tourist_place', id: exp.id, detail: `Place id=${exp.id} postimage digest mismatch.` });
      }
      preimageStatuses.push(Boolean(beforeDigest && curDigest === beforeDigest));
    } else {
      if (
        cur.name !== exp.expectedName ||
        cur.publication_status !== exp.expectedPublicationStatus ||
        Number(cur.is_top_rated) !== Number(exp.expectedIsTopRated)
      ) {
        mismatches.push({ entity: 'tourist_place', id: exp.id, detail: `Place id=${exp.id} was externally modified after apply.` });
      }
      preimageStatuses.push(Boolean(beforeDigest && computePlaceRowDigest(cur) === beforeDigest));
    }
    checkedPlaceIds.add(exp.id);
  }

  const createdPlaceExpById = new Map(createdPlacePostExpectations.map((e) => [e.id, e]));
  for (const createdId of createdPlaceIds) {
    const exp = createdPlaceExpById.get(createdId) || null;
    const [rows] = await conn.query('SELECT * FROM tourist_places WHERE id = ? FOR UPDATE', [createdId]);
    const cur = rows?.[0];
    if (!cur) {
      mismatches.push({ entity: 'created_tourist_place', id: createdId, detail: `Created place id=${createdId} is already deleted.` });
      preimageStatuses.push(true);
      continue;
    }
    preimageStatuses.push(false);
    if (exp?.expectedPostDigest && computePlaceRowDigest(cur) !== exp.expectedPostDigest) {
      mismatches.push({ entity: 'created_tourist_place', id: createdId, detail: `Created place id=${createdId} was modified after apply.` });
    }
    await conn.query('SELECT id FROM tourist_place_accommodations WHERE place_id = ? FOR UPDATE', [createdId]);
    const [curLinkRows] = await conn.query(
      `SELECT a.source_id AS accommodation_source_id, tpa.distance_km, tpa.distance_notes
       FROM tourist_place_accommodations tpa
       JOIN accommodations a ON a.id = tpa.accommodation_id
       WHERE tpa.place_id = ?
       ORDER BY a.source_id ASC`,
      [createdId]
    );
    const expectedCreatedLinkDigest = exp?.expectedLinkDigest ?? computeStayLinksDigest([]);
    const expectedCreatedLinkCount = exp?.expectedLinkCount ?? 0;
    if (curLinkRows.length !== expectedCreatedLinkCount || computeStayLinksDigest(curLinkRows) !== expectedCreatedLinkDigest) {
      mismatches.push({ entity: 'created_place_links', id: createdId, detail: `Stay links on created place id=${createdId} were modified after apply.` });
    }

    await conn.query('SELECT id FROM tourist_place_sources WHERE place_id = ? FOR UPDATE', [createdId]);
    const [curSrcRows] = await conn.query(
      `SELECT source_title, source_url, publisher, source_type, publication_date,
              accessed_at, last_verified_at, supported_fields_json, limitations
       FROM tourist_place_sources
       WHERE place_id = ?
       ORDER BY source_title ASC, source_url ASC`,
      [createdId]
    );
    const expectedCreatedSrcDigest = exp?.expectedSourceDigest ?? computeSourcesDigest([]);
    const expectedCreatedSrcCount = exp?.expectedSourceCount ?? 0;
    if (curSrcRows.length !== expectedCreatedSrcCount || computeSourcesDigest(curSrcRows) !== expectedCreatedSrcDigest) {
      mismatches.push({ entity: 'created_place_sources', id: createdId, detail: `Citations on created place id=${createdId} were modified after apply.` });
    }
  }

  for (const exp of updatedPlaceChildExpectations) {
    const beforeRow = beforePlaceMap.get(exp.id) || null;
    if (!checkedPlaceIds.has(exp.id)) {
      const [rows] = await conn.query('SELECT * FROM tourist_places WHERE id = ? FOR UPDATE', [exp.id]);
      const cur = rows?.[0];
      const expectedParentDigest = exp.expectedPostDigest ?? (beforeRow ? computePlaceRowDigest(beforeRow) : null);
      const beforeDigest = beforeRow ? computePlaceRowDigest(beforeRow) : null;
      if (!cur) {
        mismatches.push({ entity: 'child_parent_place', id: exp.id, detail: `Child-updated place id=${exp.id} no longer exists.` });
        preimageStatuses.push(false);
      } else if (expectedParentDigest) {
        const curDigest = computePlaceRowDigest(cur);
        if (curDigest !== expectedParentDigest) {
          mismatches.push({ entity: 'child_parent_place', id: exp.id, detail: `Child-updated place id=${exp.id} was externally modified after apply.` });
        }
        preimageStatuses.push(Boolean(beforeDigest && curDigest === beforeDigest));
      } else {
        if (cur.name !== exp.expectedName || cur.publication_status !== exp.expectedPublicationStatus ||
            Number(cur.is_top_rated) !== Number(exp.expectedIsTopRated)) {
          mismatches.push({ entity: 'child_parent_place', id: exp.id, detail: `Child-updated place id=${exp.id} was externally modified after apply.` });
        }
        preimageStatuses.push(Boolean(beforeRow && cur.name === beforeRow.name));
      }
      checkedPlaceIds.add(exp.id);
    }

    if (exp.stayLinksChanged) {
      await conn.query('SELECT id FROM tourist_place_accommodations WHERE place_id = ? FOR UPDATE', [exp.id]);
      const [curLinkRows] = await conn.query(
        `SELECT a.source_id AS accommodation_source_id, tpa.distance_km, tpa.distance_notes
         FROM tourist_place_accommodations tpa
         JOIN accommodations a ON a.id = tpa.accommodation_id
         WHERE tpa.place_id = ?
         ORDER BY a.source_id ASC`,
        [exp.id]
      );
      const curDigest = computeStayLinksDigest(curLinkRows);
      if (curLinkRows.length !== exp.expectedLinkCount || curDigest !== (exp.expectedLinkDigest ?? computeStayLinksDigest([]))) {
        mismatches.push({ entity: 'stay_links', id: exp.id, detail: `Stay links for place id=${exp.id} changed externally.` });
      }
      const [curRawLinks] = await conn.query(
        'SELECT accommodation_id, distance_km, distance_notes FROM tourist_place_accommodations WHERE place_id = ? ORDER BY accommodation_id ASC',
        [exp.id]
      );
      preimageStatuses.push(canonicalJson(normRawLinks(curRawLinks)) === canonicalJson(normRawLinks(linksMap.get(exp.id))));
    }

    if (exp.sourcesChanged) {
      await conn.query('SELECT id FROM tourist_place_sources WHERE place_id = ? FOR UPDATE', [exp.id]);
      const [curSrcRows] = await conn.query(
        `SELECT source_title, source_url, publisher, source_type, publication_date,
                accessed_at, last_verified_at, supported_fields_json, limitations
         FROM tourist_place_sources
         WHERE place_id = ?
         ORDER BY source_title ASC, source_url ASC`,
        [exp.id]
      );
      const curDigest = computeSourcesDigest(curSrcRows);
      if (curSrcRows.length !== exp.expectedSourceCount || curDigest !== (exp.expectedSourceDigest ?? computeSourcesDigest([]))) {
        mismatches.push({ entity: 'sources', id: exp.id, detail: `Citations for place id=${exp.id} changed externally.` });
      }
      preimageStatuses.push(curDigest === computeSourcesDigest(sourcesMap.get(exp.id) || []));
    }
  }

  for (const exp of rollbackArtifact.updatedAccPostExpectations || []) {
    const beforeAcc = beforeAccMap.get(exp.id) || null;
    const [rows] = await conn.query('SELECT * FROM accommodations WHERE id = ? FOR UPDATE', [exp.id]);
    const cur = rows?.[0];
    const beforeDigest = exp.expectedBeforeDigest || (beforeAcc ? computeAccRowDigest(beforeAcc) : null);
    if (!cur) {
      mismatches.push({ entity: 'accommodation', id: exp.id, detail: `Accommodation id=${exp.id} no longer exists.` });
      preimageStatuses.push(false);
    } else if (exp.expectedPostDigest) {
      const curDigest = computeAccRowDigest(cur);
      if (curDigest !== exp.expectedPostDigest) {
        mismatches.push({ entity: 'accommodation', id: exp.id, detail: `Accommodation id=${exp.id} postimage digest mismatch.` });
      }
      preimageStatuses.push(Boolean(beforeDigest && curDigest === beforeDigest));
    } else {
      if (cur.name !== exp.expectedName || cur.verification_status !== exp.expectedVerificationStatus) {
        mismatches.push({ entity: 'accommodation', id: exp.id, detail: `Accommodation id=${exp.id} was externally modified after apply.` });
      }
      preimageStatuses.push(Boolean(beforeDigest && computeAccRowDigest(cur) === beforeDigest));
    }
  }

  const createdAccExpById = new Map(createdAccPostExpectations.map((e) => [e.id, e]));
  for (const createdAccId of createdAccIds) {
    const exp = createdAccExpById.get(createdAccId) || null;
    const [rows] = await conn.query('SELECT * FROM accommodations WHERE id = ? FOR UPDATE', [createdAccId]);
    const cur = rows?.[0];
    if (!cur) {
      mismatches.push({ entity: 'created_accommodation', id: createdAccId, detail: `Created accommodation id=${createdAccId} is already deleted.` });
      preimageStatuses.push(true);
    } else {
      preimageStatuses.push(false);
      if (exp?.expectedPostDigest && computeAccRowDigest(cur) !== exp.expectedPostDigest) {
        mismatches.push({ entity: 'created_accommodation', id: createdAccId, detail: `Created accommodation id=${createdAccId} was modified after apply.` });
      }
    }
  }

  if (mismatches.length > 0) {
    const allAlreadyRestored = preimageStatuses.length > 0 && preimageStatuses.every(Boolean);
    if (allAlreadyRestored) {
      throw new Error(
        'CTDMS_ROLLBACK_ALREADY_RESTORED: All targeted rows already match their pre-change snapshot baseline.'
      );
    }
    throw new Error(`CTDMS_ROLLBACK_STALE_CONFLICT: ${mismatches[0].detail}`);
  }
}

/**
 * Executes scoped compensating rollback inside a controlled OR standalone transaction.
 * Enforces artifact digest integrity, removes operational stale overrides, acquires district advisory
 * lock + FOR UPDATE reads via shared validateRollbackPostimages(), and preserves child PKs.
 */
export async function executeScopedRollback(conn, rollbackArtifact, options = {}) {
  const {
    operationId = null,
    requireOutbox = false,
    lockTimeoutSec = 2,
    handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
    consumer = null,
    beforeCommitHook = null,
    beforeOutboxHook = null,
    outboxMaxAttempts = 5,
    outboxRetryBaseMs = 1000
  } = options || {};

  if (options?.forceStale || options?.staleOverrideApproval || options?.allowStaleOverrideInIsolatedTest) {
    throw new Error(
      'CTDMS_ROLLBACK_OVERRIDE_DENIED: Operational stale overrides are disabled; rollback fails closed on stale state.'
    );
  }

  const safeDb = assertAllowedTargetDatabaseName(rollbackArtifact?.targetDatabase);
  const staged = controlledOperation(conn, safeDb, 'rollback');
  await verifyConnectionDatabase(conn, safeDb);

  if (!rollbackArtifact?.rollbackSha256 || rollbackArtifact.rollbackSha256 !== computeRollbackCoreSha256(rollbackArtifact)) {
    throw new Error('CTDMS_ROLLBACK_ARTIFACT_INVALID: Rollback artifact checksum verification failed.');
  }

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

  const createdPlaceIds = rollbackArtifact.createdPlaceIds || [];
  const createdAccIds = rollbackArtifact.createdAccIds || [];
  const updatedPlaceChildExpectations = rollbackArtifact.updatedPlaceChildPostExpectations || [];
  const stayLinksMutatedIds = rollbackArtifact.stayLinksMutatedPlaceIds;
  const sourcesMutatedIds = rollbackArtifact.sourcesMutatedPlaceIds;

  const affectedPlaceIdsSet = new Set([
    ...createdPlaceIds,
    ...(rollbackArtifact.updatedPlacePostExpectations || []).map((e) => e.id),
    ...updatedPlaceChildExpectations.map((e) => e.id),
    ...(Array.isArray(stayLinksMutatedIds) ? stayLinksMutatedIds : []),
    ...(Array.isArray(sourcesMutatedIds) ? sourcesMutatedIds : [])
  ]);
  const affectedPlaceSlugsSet = new Set([
    ...(rollbackArtifact.updatedPlacePostExpectations || [])
      .map((e) => beforePlaceMap.get(e.id)?.slug),
    ...updatedPlaceChildExpectations
      .map((e) => e.slug || beforePlaceMap.get(e.id)?.slug),
    ...[...affectedPlaceIdsSet].map((id) => beforePlaceMap.get(id)?.slug)
  ].filter(Boolean));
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

  const lockName = !staged
    ? await acquireDistrictAdvisoryLock(
        conn,
        safeDb,
        resolvedStateSlug || 'unknown',
        resolvedDistrictSlug || String(rollbackArtifact.districtId || 'unknown'),
        lockTimeoutSec
      )
    : null;

  try {
    if (!staged) await conn.beginTransaction();
    inTransaction = !staged;
    try {
      if (outboxEnabled && operationId) {
        const [existingOps] = await conn.query(
          'SELECT id, delivery_status FROM cache_invalidation_outbox WHERE operation_id = ? LIMIT 1',
          [resolvedOperationId]
        );
        if (existingOps && existingOps.length > 0) {
          const dupErr = new Error(
            `CTDMS_DUPLICATE_OPERATION: Rollback operation '${resolvedOperationId}' already committed (status=${existingOps[0].delivery_status}).`
          );
          dupErr.code = 'CTDMS_DUPLICATE_OPERATION';
          throw dupErr;
        }
      }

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

      // 1. Unified shared postimage validator with FOR UPDATE locking reads for both controlled and standalone paths
      await validateRollbackPostimages(conn, rollbackArtifact, {
        beforePlaceMap,
        beforeAccMap,
        beforeLinksByPlace,
        beforeSourcesByPlace
      });

    // 2. Restore child tables for affected pre-existing places independently of parent diffs (B1: preserve original PK id!)
    const createdPlaceIdSet = new Set(createdPlaceIds);
    const updatedPlaceIds = (rollbackArtifact.updatedPlacePostExpectations || []).map((e) => e.id);
    const legacyFallbackChildIds = new Set([
      ...beforeLinksByPlace.keys(),
      ...beforeSourcesByPlace.keys(),
      ...updatedPlaceIds,
      ...updatedPlaceChildExpectations.map((e) => e.id)
    ]);

    const stayLinksRestoreIds = Array.isArray(stayLinksMutatedIds)
      ? [...new Set(stayLinksMutatedIds.filter((pid) => !createdPlaceIdSet.has(pid)))].sort((a, b) => a - b)
      : [...legacyFallbackChildIds].filter((pid) => !createdPlaceIdSet.has(pid)).sort((a, b) => a - b);

    const sourcesRestoreIds = Array.isArray(sourcesMutatedIds)
      ? [...new Set(sourcesMutatedIds.filter((pid) => !createdPlaceIdSet.has(pid)))].sort((a, b) => a - b)
      : [...legacyFallbackChildIds].filter((pid) => !createdPlaceIdSet.has(pid)).sort((a, b) => a - b);

    const restoredChildPlaceIds = new Set();

    for (const pid of stayLinksRestoreIds) {
      await conn.query('DELETE FROM tourist_place_accommodations WHERE place_id = ?', [pid]);
      for (const l of beforeLinksByPlace.get(pid) || []) {
        if (Number.isInteger(l.id) && l.id > 0) {
          await conn.query(
            `INSERT INTO tourist_place_accommodations (id, place_id, accommodation_id, distance_km, distance_notes)
             VALUES (?, ?, ?, ?, ?)`,
            [l.id, l.place_id, l.accommodation_id, l.distance_km ?? null, l.distance_notes ?? null]
          );
        } else {
          await conn.query(
            `INSERT INTO tourist_place_accommodations (place_id, accommodation_id, distance_km, distance_notes)
             VALUES (?, ?, ?, ?)`,
            [l.place_id, l.accommodation_id, l.distance_km ?? null, l.distance_notes ?? null]
          );
        }
      }
      restoredChildPlaceIds.add(pid);
    }

    for (const pid of sourcesRestoreIds) {
      await conn.query('DELETE FROM tourist_place_sources WHERE place_id = ?', [pid]);
      for (const s of beforeSourcesByPlace.get(pid) || []) {
        if (Number.isInteger(s.id) && s.id > 0) {
          await conn.query(
            `INSERT INTO tourist_place_sources (
              id, place_id, source_title, source_url, publisher, source_type, publication_date,
              accessed_at, last_verified_at, supported_fields_json, limitations
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              s.id,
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
        } else {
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
      restoredChildPlaceIds.add(pid);
    }
    var restoredChildPlaces = restoredChildPlaceIds.size;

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
  } finally {
    if (lockName) await releaseDistrictAdvisoryLock(conn, lockName);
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
    restoredChildPlaces,
    deletedPlaces,
    restoredAccommodations,
    deletedAccommodations,
    invalidationEventId,
    invalidationDeliveryStatus,
    invalidationHandoffPath,
    invalidationError
  };
}

export {
  PLACE_RESTORE_COLUMNS,
  ACC_RESTORE_COLUMNS,
  computeStayLinksDigest,
  computeSourcesDigest
};

export default {
  PLACE_RESTORE_COLUMNS,
  ACC_RESTORE_COLUMNS,
  computeRollbackCoreSha256,
  computePlaceRowDigest,
  computeAccRowDigest,
  validateRollbackPostimages,
  buildRollbackArtifact,
  writeRollbackArtifact,
  executeScopedRollback,
  computeStayLinksDigest,
  computeSourcesDigest
};
