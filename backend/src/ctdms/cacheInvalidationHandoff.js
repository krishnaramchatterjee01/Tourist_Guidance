import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ARTIFACT_DIR, writeJsonAtomic } from './snapshotBackup.js';

export const INVALIDATION_CONTRACT_VERSION = '1.0.0';

/**
 * Constructs a deterministic Phase 4 -> Phase 5 cache invalidation handoff payload.
 * Clearly distinguishes offline CLI execution from running Express HTTP API processes:
 * persisting the event artifact allows external API workers/pollers to detect and purge
 * affected TTL/ETag cache keys cleanly without false in-memory claims across processes.
 */
export function buildInvalidationHandoffEvent({
  targetDatabase,
  planHash,
  stateId,
  stateSlug,
  districtId,
  districtSlug,
  affectedPlaceIds = [],
  affectedPlaceSlugs = [],
  affectedAccommodationIds = []
}) {
  const uniquePlaceIds = [...new Set(affectedPlaceIds.filter((id) => Number.isInteger(id)))].sort((a, b) => a - b);
  const uniqueSlugs = [...new Set(affectedPlaceSlugs.filter(Boolean))].sort();
  const uniqueAccIds = [...new Set(affectedAccommodationIds.filter((id) => Number.isInteger(id)))].sort((a, b) => a - b);

  const affectedApiResources = [
    'states_list',
    `state_detail:${stateSlug}`,
    `state_districts:${stateSlug}`,
    `district_detail:${stateSlug}:${districtSlug}`,
    `district_places:${stateSlug}:${districtSlug}`,
    ...uniqueSlugs.map((slug) => `place_detail:${stateSlug}:${districtSlug}:${slug}`),
    'collections_and_featured',
    'search_index_view'
  ];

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
    affectedApiResources
  };

  const eventDigest = crypto.createHash('sha256').update(JSON.stringify(eventCore)).digest('hex');

  return {
    ...eventCore,
    eventId: `ctdms-inv-${eventDigest.slice(0, 16)}`,
    eventDigest,
    emittedAt: new Date().toISOString(),
    crossProcessNote:
      'CLI process emits persistent handoff event; separate Express API runtime consumers (Phase 5 cache) invalidate local memory on poll/event consumption.'
  };
}

/**
 * Emits handoff event atomically to a file queue and optionally notifies an injected isolated consumer.
 */
export async function emitInvalidationHandoff(params, {
  handoffDir = path.join(DEFAULT_ARTIFACT_DIR, 'invalidation-handoff'),
  consumer = null
} = {}) {
  const event = buildInvalidationHandoffEvent(params);
  const latestPath = path.join(handoffDir, `${event.stateSlug}-${event.districtSlug}-latest.json`);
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

export default {
  INVALIDATION_CONTRACT_VERSION,
  buildInvalidationHandoffEvent,
  emitInvalidationHandoff,
  readLatestInvalidationHandoff
};
