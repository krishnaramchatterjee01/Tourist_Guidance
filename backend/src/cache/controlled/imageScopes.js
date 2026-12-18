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

export async function resolveImageOutboxScopes(connOrPool, imageId, strict = false) {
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
    if (strict && (!m.state_slug || !m.resolved_state_id ||
        (m.entity_type === 'district' && !m.district_slug) ||
        (m.entity_type === 'tourist_place' && (!m.place_slug || !m.place_id)))) {
      throw new Error('Incomplete image mapping');
    }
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
      if (strict && (scope.stateId !== m.resolved_state_id ||
          scope.districtId !== (m.resolved_district_id ?? null))) {
        throw new Error('Ambiguous image mapping');
      }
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
