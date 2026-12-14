import crypto from 'node:crypto';
import { getPool } from '../config/db.js';
import readCache from './readCache.js';
import { emitInvalidationHandoff } from '../ctdms/cacheInvalidationHandoff.js';
import { dispatchOutboxRow, enqueueOutboxEvent, hasOutboxTable } from './invalidationOutbox.js';

export function buildEntityInvalidationTags({
  entityType = null,
  stateSlug = null,
  districtSlug = null,
  placeId = null,
  placeSlug = null
} = {}) {
  const tags = new Set(['collections_and_featured', 'places_list', 'search_index_view']);
  const cleanState = stateSlug ? String(stateSlug).toLowerCase().trim() : null;
  const cleanDistrict = districtSlug ? String(districtSlug).toLowerCase().trim() : null;
  const cleanPlaceSlug = placeSlug ? String(placeSlug).toLowerCase().trim() : null;

  if (cleanState) {
    tags.add(`state_detail:${cleanState}`);
    tags.add(`state_districts:${cleanState}`);
    if (entityType === 'state' || !cleanDistrict) {
      tags.add(`state:${cleanState}`);
    }
  }
  if (cleanState && cleanDistrict) {
    tags.add(`district:${cleanState}:${cleanDistrict}`);
    tags.add(`district_detail:${cleanState}:${cleanDistrict}`);
    tags.add(`district_places:${cleanState}:${cleanDistrict}`);
  }
  if (cleanState && cleanDistrict && cleanPlaceSlug) {
    tags.add(`place_detail:${cleanState}:${cleanDistrict}:${cleanPlaceSlug}`);
  }
  if (placeId) {
    tags.add(`place_id:${placeId}`);
  }
  if (cleanPlaceSlug) {
    tags.add(`place_slug:${cleanPlaceSlug}`);
  }
  if (entityType === 'state' || !cleanState) {
    tags.add('states_list');
  }

  return Array.from(tags);
}

async function resolvePoolDatabaseName(connOrPool) {
  try {
    const [rows] = await connOrPool.query('SELECT DATABASE() AS db');
    return rows?.[0]?.db || process.env.DB_NAME || null;
  } catch {
    return process.env.DB_NAME || null;
  }
}

export async function resolveImageOutboxScopes(connOrPool, imageId) {
  if (!connOrPool || !imageId) {
    return { tags: ['states_list', 'collections_and_featured', 'places_list'], scopes: [] };
  }

  const [mappings] = await connOrPool.query(
    `SELECT ei.entity_type,
            ei.state_id,
            ei.district_id,
            ei.place_id,
            COALESCE(s_direct.id, s_dist.id, s_place.id) AS resolved_state_id,
            COALESCE(s_direct.slug, s_dist.slug, s_place.slug) AS state_slug,
            COALESCE(d_direct.id, d_place.id) AS resolved_district_id,
            COALESCE(d_direct.slug, d_place.slug) AS district_slug,
            p.slug AS place_slug
       FROM entity_images ei
       LEFT JOIN states s_direct ON ei.entity_type = 'state' AND ei.state_id = s_direct.id
       LEFT JOIN districts d_direct ON ei.entity_type = 'district' AND ei.district_id = d_direct.id
       LEFT JOIN states s_dist ON d_direct.state_id = s_dist.id
       LEFT JOIN tourist_places p ON ei.entity_type = 'tourist_place' AND ei.place_id = p.id
       LEFT JOIN districts d_place ON p.district_id = d_place.id
       LEFT JOIN states s_place ON COALESCE(p.state_id, d_place.state_id) = s_place.id
      WHERE ei.image_id = ?
        AND ei.is_active = TRUE`,
    [imageId]
  );

  if (!mappings || mappings.length === 0) {
    return { tags: [], scopes: [] };
  }

  const allTags = new Set();
  const byScope = new Map();
  for (const m of mappings) {
    const entityTags = buildEntityInvalidationTags({
      entityType: m.entity_type,
      stateSlug: m.state_slug,
      districtSlug: m.district_slug,
      placeId: m.place_id,
      placeSlug: m.place_slug
    });
    entityTags.forEach((t) => allTags.add(t));

    if (m.state_slug) {
      const key = `${m.state_slug}::${m.district_slug || ''}`;
      if (!byScope.has(key)) {
        byScope.set(key, {
          stateId: m.resolved_state_id || null,
          stateSlug: m.state_slug,
          districtId: m.resolved_district_id || null,
          districtSlug: m.district_slug || null,
          placeIds: new Set(),
          placeSlugs: new Set()
        });
      }
      const scope = byScope.get(key);
      if (m.place_id) scope.placeIds.add(Number(m.place_id));
      if (m.place_slug) scope.placeSlugs.add(m.place_slug);
    }
  }

  const scopes = Array.from(byScope.values()).map((sc) => ({
    stateId: sc.stateId,
    stateSlug: sc.stateSlug,
    districtId: sc.districtId,
    districtSlug: sc.districtSlug,
    placeIds: Array.from(sc.placeIds),
    placeSlugs: Array.from(sc.placeSlugs)
  }));

  return { tags: Array.from(allTags), scopes };
}

export async function resolveEntityOutboxScope(connOrPool, entityType, entityId) {
  if (!connOrPool || !entityId) {
    return { tags: [], scopes: [] };
  }

  let tags = [];
  let scopePayload = null;

  if (entityType === 'state') {
    const [rows] = await connOrPool.query('SELECT id, slug FROM states WHERE id = ? LIMIT 1', [entityId]);
    tags = buildEntityInvalidationTags({ entityType: 'state', stateSlug: rows?.[0]?.slug });
    if (rows?.[0]?.slug) {
      scopePayload = { stateId: rows[0].id, stateSlug: rows[0].slug, placeIds: [], placeSlugs: [] };
    }
  } else if (entityType === 'district') {
    const [rows] = await connOrPool.query(
      `SELECT d.id AS district_id, d.slug AS district_slug, s.id AS state_id, s.slug AS state_slug
         FROM districts d
         INNER JOIN states s ON d.state_id = s.id
        WHERE d.id = ? LIMIT 1`,
      [entityId]
    );
    tags = buildEntityInvalidationTags({
      entityType: 'district',
      stateSlug: rows?.[0]?.state_slug,
      districtSlug: rows?.[0]?.district_slug
    });
    if (rows?.[0]?.state_slug) {
      scopePayload = {
        stateId: rows[0].state_id,
        stateSlug: rows[0].state_slug,
        districtId: rows[0].district_id,
        districtSlug: rows[0].district_slug,
        placeIds: [],
        placeSlugs: []
      };
    }
  } else if (entityType === 'tourist_place') {
    const [rows] = await connOrPool.query(
      `SELECT p.id AS place_id, p.slug AS place_slug, d.id AS district_id, d.slug AS district_slug, s.id AS state_id, s.slug AS state_slug
         FROM tourist_places p
         LEFT JOIN districts d ON p.district_id = d.id
         LEFT JOIN states s ON COALESCE(p.state_id, d.state_id) = s.id
        WHERE p.id = ? LIMIT 1`,
      [entityId]
    );
    tags = buildEntityInvalidationTags({
      entityType: 'tourist_place',
      stateSlug: rows?.[0]?.state_slug,
      districtSlug: rows?.[0]?.district_slug,
      placeId: rows?.[0]?.place_id || entityId,
      placeSlug: rows?.[0]?.place_slug
    });
    if (rows?.[0]?.state_slug) {
      scopePayload = {
        stateId: rows[0].state_id,
        stateSlug: rows[0].state_slug,
        districtId: rows[0].district_id,
        districtSlug: rows[0].district_slug,
        placeIds: [rows[0].place_id || Number(entityId)],
        placeSlugs: rows[0].place_slug ? [rows[0].place_slug] : []
      };
    }
  }

  return { tags, scopes: scopePayload ? [scopePayload] : [] };
}

/**
 * Enqueues CIMS invalidation events inside the caller's open MySQL transaction prior to COMMIT.
 */
export async function enqueueCimsOutboxInTransaction(conn, scopes = [], {
  operationId = null,
  operationType = 'cims_mutation',
  planHashPrefix = 'cims',
  beforeOutboxHook = null,
  afterMutationHook = null
} = {}) {
  if (typeof afterMutationHook === 'function') {
    await afterMutationHook(conn);
  }

  if (!conn || !Array.isArray(scopes) || scopes.length === 0) {
    return { outboxEnabled: false, targetDatabase: null, operationIds: [], pendingRows: [] };
  }

  const outboxPresent = await hasOutboxTable(conn);
  if (!outboxPresent) {
    return { outboxEnabled: false, targetDatabase: null, operationIds: [], pendingRows: [] };
  }

  const targetDatabase = await resolvePoolDatabaseName(conn);
  if (!targetDatabase) {
    throw new Error('OUTBOX_ERROR: Unable to resolve active database inside CIMS transaction.');
  }

  const baseOpId = operationId || `cims-mut:${crypto.randomUUID()}`;
  const operationIds = [];
  const pendingRows = [];

  for (let i = 0; i < scopes.length; i += 1) {
    const sc = scopes[i];
    if (!sc?.stateSlug) continue;
    const itemOpId = scopes.length === 1 ? baseOpId : `${baseOpId}:${i}`;
    const entry = await enqueueOutboxEvent(conn, {
      operationId: itemOpId,
      operationType,
      targetDatabase,
      planHash: `${planHashPrefix}:${itemOpId}`,
      stateId: sc.stateId || null,
      stateSlug: sc.stateSlug,
      districtId: sc.districtId || null,
      districtSlug: sc.districtSlug || null,
      affectedPlaceIds: sc.placeIds || [],
      affectedPlaceSlugs: sc.placeSlugs || [],
      beforeInsertHook: beforeOutboxHook
    });
    operationIds.push(itemOpId);
    pendingRows.push({
      id: entry.outboxId,
      event_id: entry.event.eventId,
      attempt_count: 0,
      payload_json: entry.event
    });
  }

  return {
    outboxEnabled: true,
    targetDatabase,
    baseOperationId: baseOpId,
    operationIds,
    pendingRows
  };
}

/**
 * Publishes already-committed CIMS outbox rows and invalidates local cache strictly after COMMIT.
 * Delivery failures never roll back or misclassify a committed database transaction.
 */
export async function finalizeCimsPostCommit(pool, {
  tags = [],
  pendingRows = [],
  handoffDir = process.env.CTDMS_INVALIDATION_DIR || undefined,
  maxAttempts = undefined,
  baseBackoffMs = undefined,
  maxBackoffMs = undefined,
  afterCommitHook = null
} = {}) {
  const invalidatedLocal = Array.isArray(tags) && tags.length > 0
    ? readCache.invalidateTags(tags)
    : 0;

  if (typeof afterCommitHook === 'function') {
    await afterCommitHook({ invalidatedLocal, pendingRows });
  }

  const deliveryResults = [];
  let publishedCount = 0;
  let pendingCount = 0;
  let permanentFailedCount = 0;

  for (const row of pendingRows || []) {
    try {
      const dispatchOpts = {
        ...(handoffDir ? { handoffDir } : {}),
        ...(maxAttempts !== undefined ? { maxAttempts } : {}),
        ...(baseBackoffMs !== undefined ? { baseBackoffMs } : {}),
        ...(maxBackoffMs !== undefined ? { maxBackoffMs } : {})
      };
      const res = await dispatchOutboxRow(pool, row, dispatchOpts);
      deliveryResults.push(res);
      if (res.published) publishedCount += 1;
      else if (res.deliveryStatus === 'failed_permanent') permanentFailedCount += 1;
      else pendingCount += 1;
    } catch (err) {
      pendingCount += 1;
      deliveryResults.push({
        published: false,
        outboxId: row.id,
        eventId: row.event_id,
        deliveryStatus: 'pending',
        error: err.message
      });
    }
  }

  return {
    committed: true,
    invalidatedLocal,
    outboxCount: (pendingRows || []).length,
    publishedCount,
    pendingCount,
    permanentFailedCount,
    allDelivered: (pendingRows || []).length === publishedCount,
    deliveryResults
  };
}

async function publishCimsCrossProcessInvalidation(pool, {
  stateId = null,
  stateSlug = null,
  districtId = null,
  districtSlug = null,
  placeIds = [],
  placeSlugs = [],
  handoffDir = process.env.CTDMS_INVALIDATION_DIR || undefined
} = {}) {
  if (!pool || !stateSlug) return null;
  const targetDatabase = await resolvePoolDatabaseName(pool);
  if (!targetDatabase) return null;

  const operationId = `cims-mut:${stateSlug}:${districtSlug || 'all'}:${crypto.randomUUID()}`;
  const planHash = `cims:${stateSlug}:${districtSlug || 'all'}:${operationId}`;

  try {
    if (await hasOutboxTable(pool)) {
      const entry = await enqueueOutboxEvent(pool, {
        operationId,
        operationType: 'cims_mutation',
        targetDatabase,
        planHash,
        stateId,
        stateSlug,
        districtId,
        districtSlug,
        affectedPlaceIds: placeIds,
        affectedPlaceSlugs: placeSlugs
      });
      await dispatchOutboxRow(
        pool,
        {
          id: entry.outboxId,
          event_id: entry.event.eventId,
          attempt_count: 0,
          payload_json: entry.event
        },
        handoffDir ? { handoffDir } : {}
      ).catch(() => {});
      return entry.event;
    }
    const res = await emitInvalidationHandoff(
      {
        targetDatabase,
        planHash,
        stateId,
        stateSlug,
        districtId,
        districtSlug,
        affectedPlaceIds: placeIds,
        affectedPlaceSlugs: placeSlugs,
        operationId,
        operationType: 'cims_mutation'
      },
      handoffDir ? { handoffDir } : {}
    );
    return res.event;
  } catch {
    return null;
  }
}

export async function invalidateCacheForImageId(imageId, { pool: poolOverride = null, publishOutbox = true } = {}) {
  const pool = poolOverride || getPool();
  if (!pool || !imageId) {
    return readCache.clear();
  }

  try {
    const [mappings] = await pool.query(
      `SELECT ei.entity_type,
              ei.state_id,
              ei.district_id,
              ei.place_id,
              COALESCE(s_direct.id, s_dist.id, s_place.id) AS resolved_state_id,
              COALESCE(s_direct.slug, s_dist.slug, s_place.slug) AS state_slug,
              COALESCE(d_direct.id, d_place.id) AS resolved_district_id,
              COALESCE(d_direct.slug, d_place.slug) AS district_slug,
              p.slug AS place_slug
         FROM entity_images ei
         LEFT JOIN states s_direct ON ei.entity_type = 'state' AND ei.state_id = s_direct.id
         LEFT JOIN districts d_direct ON ei.entity_type = 'district' AND ei.district_id = d_direct.id
         LEFT JOIN states s_dist ON d_direct.state_id = s_dist.id
         LEFT JOIN tourist_places p ON ei.entity_type = 'tourist_place' AND ei.place_id = p.id
         LEFT JOIN districts d_place ON p.district_id = d_place.id
         LEFT JOIN states s_place ON COALESCE(p.state_id, d_place.state_id) = s_place.id
        WHERE ei.image_id = ?`,
      [imageId]
    );

    if (!mappings || mappings.length === 0) {
      return readCache.invalidateTags(['states_list', 'collections_and_featured', 'places_list']);
    }

    const allTags = new Set();
    const byScope = new Map();
    for (const m of mappings) {
      const entityTags = buildEntityInvalidationTags({
        entityType: m.entity_type,
        stateSlug: m.state_slug,
        districtSlug: m.district_slug,
        placeId: m.place_id,
        placeSlug: m.place_slug
      });
      entityTags.forEach((t) => allTags.add(t));

      if (m.state_slug) {
        const key = `${m.state_slug}::${m.district_slug || ''}`;
        if (!byScope.has(key)) {
          byScope.set(key, {
            stateId: m.resolved_state_id || null,
            stateSlug: m.state_slug,
            districtId: m.resolved_district_id || null,
            districtSlug: m.district_slug || null,
            placeIds: new Set(),
            placeSlugs: new Set()
          });
        }
        const scope = byScope.get(key);
        if (m.place_id) scope.placeIds.add(Number(m.place_id));
        if (m.place_slug) scope.placeSlugs.add(m.place_slug);
      }
    }

    const invalidatedCount = readCache.invalidateTags(Array.from(allTags));
    if (publishOutbox) {
      for (const sc of byScope.values()) {
        await publishCimsCrossProcessInvalidation(pool, {
          stateId: sc.stateId,
          stateSlug: sc.stateSlug,
          districtId: sc.districtId,
          districtSlug: sc.districtSlug,
          placeIds: Array.from(sc.placeIds),
          placeSlugs: Array.from(sc.placeSlugs)
        });
      }
    }
    return invalidatedCount;
  } catch {
    return readCache.clear();
  }
}

export async function invalidateCacheForCimsEntity(
  entityType,
  entityId,
  { pool: poolOverride = null, stateSlug = null, publishOutbox = true } = {}
) {
  const pool = poolOverride || getPool();
  if (stateSlug) {
    const baseTags = buildEntityInvalidationTags({ entityType, stateSlug });
    const count = readCache.invalidateTags(baseTags);
    if (publishOutbox && pool) {
      await publishCimsCrossProcessInvalidation(pool, { stateSlug });
    }
    return count;
  }

  if (!pool || !entityId) {
    return readCache.clear();
  }

  try {
    let tags = [];
    let scopePayload = null;
    if (entityType === 'state') {
      const [rows] = await pool.query('SELECT id, slug FROM states WHERE id = ? LIMIT 1', [entityId]);
      tags = buildEntityInvalidationTags({ entityType: 'state', stateSlug: rows?.[0]?.slug });
      if (rows?.[0]?.slug) {
        scopePayload = { stateId: rows[0].id, stateSlug: rows[0].slug };
      }
    } else if (entityType === 'district') {
      const [rows] = await pool.query(
        `SELECT d.id AS district_id, d.slug AS district_slug, s.id AS state_id, s.slug AS state_slug
           FROM districts d
           INNER JOIN states s ON d.state_id = s.id
          WHERE d.id = ? LIMIT 1`,
        [entityId]
      );
      tags = buildEntityInvalidationTags({
        entityType: 'district',
        stateSlug: rows?.[0]?.state_slug,
        districtSlug: rows?.[0]?.district_slug
      });
      if (rows?.[0]?.state_slug) {
        scopePayload = {
          stateId: rows[0].state_id,
          stateSlug: rows[0].state_slug,
          districtId: rows[0].district_id,
          districtSlug: rows[0].district_slug
        };
      }
    } else if (entityType === 'tourist_place') {
      const [rows] = await pool.query(
        `SELECT p.id AS place_id, p.slug AS place_slug, d.id AS district_id, d.slug AS district_slug, s.id AS state_id, s.slug AS state_slug
           FROM tourist_places p
           LEFT JOIN districts d ON p.district_id = d.id
           LEFT JOIN states s ON COALESCE(p.state_id, d.state_id) = s.id
          WHERE p.id = ? LIMIT 1`,
        [entityId]
      );
      tags = buildEntityInvalidationTags({
        entityType: 'tourist_place',
        stateSlug: rows?.[0]?.state_slug,
        districtSlug: rows?.[0]?.district_slug,
        placeId: rows?.[0]?.place_id || entityId,
        placeSlug: rows?.[0]?.place_slug
      });
      if (rows?.[0]?.state_slug) {
        scopePayload = {
          stateId: rows[0].state_id,
          stateSlug: rows[0].state_slug,
          districtId: rows[0].district_id,
          districtSlug: rows[0].district_slug,
          placeIds: [rows[0].place_id || Number(entityId)],
          placeSlugs: rows[0].place_slug ? [rows[0].place_slug] : []
        };
      }
    } else {
      return readCache.clear();
    }

    const count = readCache.invalidateTags(tags);
    if (publishOutbox && scopePayload) {
      await publishCimsCrossProcessInvalidation(pool, scopePayload);
    }
    return count;
  } catch {
    return readCache.clear();
  }
}

export async function invalidateCacheForState(stateSlug, { pool: poolOverride = null, publishOutbox = true } = {}) {
  if (!stateSlug) return readCache.clear();
  const count = readCache.invalidateTags(buildEntityInvalidationTags({ entityType: 'state', stateSlug }));
  const pool = poolOverride || getPool();
  if (publishOutbox && pool) {
    await publishCimsCrossProcessInvalidation(pool, { stateSlug });
  }
  return count;
}

export default {
  buildEntityInvalidationTags,
  invalidateCacheForImageId,
  invalidateCacheForCimsEntity,
  invalidateCacheForState
};
