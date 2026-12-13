import { getPool } from '../config/db.js';
import readCache from './readCache.js';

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
    tags.add(`state:${cleanState}`);
    tags.add(`state_detail:${cleanState}`);
    tags.add(`state_districts:${cleanState}`);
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

export async function invalidateCacheForImageId(imageId, { pool: poolOverride = null } = {}) {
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
              COALESCE(s_direct.slug, s_dist.slug, s_place.slug) AS state_slug,
              COALESCE(d_direct.slug, d_place.slug) AS district_slug,
              p.slug AS place_slug
         FROM entity_images ei
         LEFT JOIN states s_direct ON ei.entity_type = 'state' AND ei.state_id = s_direct.id
         LEFT JOIN districts d_direct ON ei.entity_type = 'district' AND ei.district_id = d_direct.id
         LEFT JOIN states s_dist ON d_direct.state_id = s_dist.id
         LEFT JOIN tourist_places p ON ei.entity_type = 'tourist_place' AND ei.place_id = p.id
         LEFT JOIN districts d_place ON p.district_id = d_place.id
         LEFT JOIN states s_place ON p.state_id = s_place.id
        WHERE ei.image_id = ?`,
      [imageId]
    );

    if (!mappings || mappings.length === 0) {
      return readCache.invalidateTags(['states_list', 'collections_and_featured', 'places_list']);
    }

    const allTags = new Set();
    for (const m of mappings) {
      const entityTags = buildEntityInvalidationTags({
        entityType: m.entity_type,
        stateSlug: m.state_slug,
        districtSlug: m.district_slug,
        placeId: m.place_id,
        placeSlug: m.place_slug
      });
      entityTags.forEach((t) => allTags.add(t));
    }

    return readCache.invalidateTags(Array.from(allTags));
  } catch {
    return readCache.clear();
  }
}

export async function invalidateCacheForCimsEntity(
  entityType,
  entityId,
  { pool: poolOverride = null, stateSlug = null } = {}
) {
  if (stateSlug) {
    const baseTags = buildEntityInvalidationTags({ entityType, stateSlug });
    return readCache.invalidateTags(baseTags);
  }

  const pool = poolOverride || getPool();
  if (!pool || !entityId) {
    return readCache.clear();
  }

  try {
    let tags = [];
    if (entityType === 'state') {
      const [rows] = await pool.query('SELECT slug FROM states WHERE id = ? LIMIT 1', [entityId]);
      tags = buildEntityInvalidationTags({ entityType: 'state', stateSlug: rows?.[0]?.slug });
    } else if (entityType === 'district') {
      const [rows] = await pool.query(
        `SELECT d.slug AS district_slug, s.slug AS state_slug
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
    } else if (entityType === 'tourist_place') {
      const [rows] = await pool.query(
        `SELECT p.id AS place_id, p.slug AS place_slug, d.slug AS district_slug, s.slug AS state_slug
           FROM tourist_places p
           LEFT JOIN districts d ON p.district_id = d.id
           LEFT JOIN states s ON p.state_id = s.id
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
    } else {
      return readCache.clear();
    }

    return readCache.invalidateTags(tags);
  } catch {
    return readCache.clear();
  }
}

export function invalidateCacheForState(stateSlug) {
  if (!stateSlug) return readCache.clear();
  return readCache.invalidateTags(buildEntityInvalidationTags({ entityType: 'state', stateSlug }));
}

export default {
  buildEntityInvalidationTags,
  invalidateCacheForImageId,
  invalidateCacheForCimsEntity,
  invalidateCacheForState
};
