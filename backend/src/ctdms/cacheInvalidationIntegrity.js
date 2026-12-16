import crypto from 'node:crypto';

export const INVALIDATION_CONTRACT_VERSION = '1.0.0';
export const ALLOWED_OPERATION_TYPES = new Set(['ctdms_apply', 'ctdms_rollback', 'cims_mutation']);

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
