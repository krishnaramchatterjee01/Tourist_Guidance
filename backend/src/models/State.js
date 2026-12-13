import { queryWithTimeout } from '../config/db.js';

const STATE_IMAGE_JOIN_SELECT = `
  SELECT ei.state_id, ei.image_role,
         i.id AS online_image_id,
         i.provider_image_id,
         i.display_url,
         i.thumbnail_url,
         i.provider_name,
         i.photographer_name,
         i.license_name,
         i.license_url,
         i.attribution_text,
         i.source_page_url,
         i.status
    FROM entity_images ei
    INNER JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
   WHERE ei.entity_type = 'state'
     AND ei.is_active = TRUE
     AND ei.image_role IN ('primary', 'backup', 'hero')
`;

function attachStateImages(stateRows, imageRows) {
  const byStateRole = new Map();
  for (const img of imageRows || []) {
    if (!img.state_id) continue;
    let roleMap = byStateRole.get(img.state_id);
    if (!roleMap) {
      roleMap = {};
      byStateRole.set(img.state_id, roleMap);
    }
    if (!roleMap[img.image_role]) {
      roleMap[img.image_role] = img;
    }
  }

  return (stateRows || []).map((s) => {
    const roles = byStateRole.get(s.id) || {};
    const p = roles.primary || null;
    const b = roles.backup || null;
    const h = roles.hero || null;

    return {
      ...s,
      image_url: p?.display_url || h?.display_url || b?.display_url || s.image_url,
      hero_image_url: h?.display_url || p?.display_url || s.hero_image_url,
      local_image_url: s.image_url,
      online_image_id: p?.online_image_id || null,
      provider_image_id: p?.provider_image_id || null,
      online_image_url: p?.display_url || null,
      online_thumbnail_url: p?.thumbnail_url || null,
      image_provider: p?.provider_name || null,
      image_photographer: p?.photographer_name || null,
      image_license: p?.license_name || null,
      image_license_url: p?.license_url || null,
      image_attribution: p?.attribution_text || null,
      image_source_url: p?.source_page_url || null,
      image_status: p?.status || null,
      backup_online_image_id: b?.online_image_id || null,
      backup_provider_image_id: b?.provider_image_id || null,
      backup_image_url: b?.display_url || null,
      backup_thumbnail_url: b?.thumbnail_url || null,
      backup_image_provider: b?.provider_name || null,
      backup_image_photographer: b?.photographer_name || null,
      backup_image_license: b?.license_name || null,
      backup_image_license_url: b?.license_url || null,
      backup_image_attribution: b?.attribution_text || null,
      backup_image_source_url: b?.source_page_url || null,
      backup_image_status: b?.status || null,
      hero_online_image_id: h?.online_image_id || null,
      hero_provider_image_id: h?.provider_image_id || null,
      hero_online_image_url: h?.display_url || null,
      hero_thumbnail_url: h?.thumbnail_url || null,
      hero_image_provider: h?.provider_name || null,
      hero_image_photographer: h?.photographer_name || null,
      hero_image_license: h?.license_name || null,
      hero_image_license_url: h?.license_url || null,
      hero_image_attribution: h?.attribution_text || null,
      hero_image_source_url: h?.source_page_url || null,
      hero_image_status: h?.status || null
    };
  });
}

export class StateModel {
  static async getIdentityBySlug(slug) {
    if (!slug) return null;
    const [rows] = await queryWithTimeout(
      `SELECT id, name, slug, capital, region_type, total_districts
         FROM states
        WHERE slug = ?
        LIMIT 1`,
      [slug.toLowerCase().trim()]
    );
    return rows[0] || null;
  }

  static async getAll(regionType = null) {
    let sql = 'SELECT s.* FROM states s';
    const params = [];

    if (regionType) {
      sql += ' WHERE s.region_type = ?';
      params.push(regionType);
    }

    sql += ' ORDER BY s.display_order ASC, s.name ASC';
    const [stateRows] = await queryWithTimeout(sql, params);
    if (!stateRows.length) return [];

    const stateIds = stateRows.map((r) => r.id);
    const placeholders = stateIds.map(() => '?').join(', ');
    const [imgRows] = await queryWithTimeout(
      `${STATE_IMAGE_JOIN_SELECT} AND ei.state_id IN (${placeholders})`,
      stateIds
    );
    return attachStateImages(stateRows, imgRows);
  }

  static async getBySlug(slug) {
    if (!slug) return null;
    const [stateRows] = await queryWithTimeout(
      'SELECT s.* FROM states s WHERE s.slug = ? LIMIT 1',
      [slug.toLowerCase().trim()]
    );
    if (!stateRows.length) return null;

    const [imgRows] = await queryWithTimeout(
      `${STATE_IMAGE_JOIN_SELECT} AND ei.state_id = ?`,
      [stateRows[0].id]
    );
    return attachStateImages(stateRows, imgRows)[0] || null;
  }
}

export default StateModel;
