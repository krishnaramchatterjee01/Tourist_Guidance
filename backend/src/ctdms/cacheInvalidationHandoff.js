import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ARTIFACT_DIR, writeJsonAtomic } from './snapshotBackup.js';

export const INVALIDATION_CONTRACT_VERSION = '1.0.0';
export const ALLOWED_OPERATION_TYPES = new Set(['ctdms_apply', 'ctdms_rollback', 'cims_mutation']);

/**
 * Constructs a deterministic cache invalidation handoff payload.
 * Preserves full backward compatibility with Phase 4 handoff tests while optionally binding
 * unique operationId and operationType into the canonical SHA-256 digest when supplied.
 */
export function buildInvalidationHandoffEvent({
  targetDatabase,
  planHash,
  stateId = null,
  stateSlug,
  districtId = null,
  districtSlug = null,
  affectedPlaceIds = [],
  affectedPlaceSlugs = [],
  affectedAccommodationIds = [],
  operationId = null,
  operationType = null
}) {
  const uniquePlaceIds = [...new Set(affectedPlaceIds.filter((id) => Number.isInteger(id)))].sort((a, b) => a - b);
  const uniqueSlugs = [...new Set(affectedPlaceSlugs.filter(Boolean))].sort();
  const uniqueAccIds = [...new Set(affectedAccommodationIds.filter((id) => Number.isInteger(id)))].sort((a, b) => a - b);

  const resourceSet = new Set([
    'states_list',
    'collections_and_featured',
    'places_list',
    'search_index_view'
  ]);

  if (stateSlug) {
    resourceSet.add(`state_detail:${stateSlug}`);
    resourceSet.add(`state_districts:${stateSlug}`);
  }
  if (stateSlug && districtSlug) {
    resourceSet.add(`district:${stateSlug}:${districtSlug}`);
    resourceSet.add(`district_detail:${stateSlug}:${districtSlug}`);
    resourceSet.add(`district_places:${stateSlug}:${districtSlug}`);
  }
  for (const slug of uniqueSlugs) {
    resourceSet.add(`place_slug:${slug}`);
    if (stateSlug && districtSlug) {
      resourceSet.add(`place_detail:${stateSlug}:${districtSlug}:${slug}`);
    }
  }
  for (const id of uniquePlaceIds) {
    resourceSet.add(`place_id:${id}`);
  }
  for (const accId of uniqueAccIds) {
    resourceSet.add(`accommodation:${accId}`);
  }

  const eventCore = {
    contractVersion: INVALIDATION_CONTRACT_VERSION,
    targetDatabase,
    planHash,
    stateId,
    stateSlug,
    districtId,
    districtSlug,
    affectedPlaceIds: uniquePlaceIds,
    affectedPlaceSlugs: uniqueSlugs,
    affectedAccommodationIds: uniqueAccIds,
    affectedApiResources: Array.from(resourceSet)
  };

  if (operationId) {
    eventCore.operationId = String(operationId);
    eventCore.operationType = ALLOWED_OPERATION_TYPES.has(operationType) ? operationType : 'ctdms_apply';
  }

  const eventDigest = crypto.createHash('sha256').update(JSON.stringify(eventCore)).digest('hex');

  return {
    ...eventCore,
    eventId: `ctdms-inv-${eventDigest.slice(0, 16)}`,
    eventDigest,
    emittedAt: new Date().toISOString(),
    crossProcessNote:
      'CLI/Worker commits durable MySQL outbox event and emits signed handoff artifact; separate Express API consumers invalidate local cache safely.'
  };
}

/**
 * Emits handoff event atomically to a file queue and optionally notifies an injected isolated consumer.
 */
export async function emitInvalidationHandoff(params, {
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  consumer = null,
  precomputedEvent = null
} = {}) {
  const event = precomputedEvent || buildInvalidationHandoffEvent(params);
  const scopePrefix = [event.stateSlug || 'global', event.districtSlug || 'all'].join('-');
  const latestPath = path.join(handoffDir, `${scopePrefix}-latest.json`);
  const historyPath = path.join(handoffDir, `${event.eventId}.json`);

  writeJsonAtomic(historyPath, event);
  writeJsonAtomic(latestPath, event);

  let consumerAck = null;
  if (typeof consumer === 'function') {
    consumerAck = await Promise.resolve(consumer(event));
  }

  return {
    event,
    latestPath,
    historyPath,
    consumerAck
  };
}

export function readLatestInvalidationHandoff(stateSlug, districtSlug, handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff')) {
  const latestPath = path.join(handoffDir, `${stateSlug}-${districtSlug}-latest.json`);
  if (!fs.existsSync(latestPath)) return null;
  return JSON.parse(fs.readFileSync(latestPath, 'utf8'));
}

/**
 * Verifies canonical SHA-256 integrity and structural fields of an invalidation handoff event.
 */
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

export default {
  INVALIDATION_CONTRACT_VERSION,
  ALLOWED_OPERATION_TYPES,
  buildInvalidationHandoffEvent,
  emitInvalidationHandoff,
  readLatestInvalidationHandoff,
  verifyHandoffEventIntegrity
};
