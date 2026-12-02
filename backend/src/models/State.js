import { getPool } from '../config/db.js';

const STATE_IMAGE_SELECT = `
  SELECT s.*,
         COALESCE(i.display_url, ih.display_url, ib.display_url, s.image_url) AS image_url,
         COALESCE(ih.display_url, i.display_url, s.hero_image_url) AS hero_image_url,
         s.image_url AS local_image_url,
         i.id AS online_image_id,
         i.provider_image_id AS provider_image_id,
         i.display_url AS online_image_url,
         i.thumbnail_url AS online_thumbnail_url,
         i.provider_name AS image_provider,
         i.photographer_name AS image_photographer,
         i.license_name AS image_license,
         i.license_url AS image_license_url,
         i.attribution_text AS image_attribution,
         i.source_page_url AS image_source_url,
         i.status AS image_status,
         ib.id AS backup_online_image_id,
         ib.provider_image_id AS backup_provider_image_id,
         ib.display_url AS backup_image_url,
         ib.thumbnail_url AS backup_thumbnail_url,
         ib.provider_name AS backup_image_provider,
         ib.photographer_name AS backup_image_photographer,
         ib.license_name AS backup_image_license,
         ib.license_url AS backup_image_license_url,
         ib.attribution_text AS backup_image_attribution,
         ib.source_page_url AS backup_image_source_url,
         ib.status AS backup_image_status,
         ih.id AS hero_online_image_id,
         ih.provider_image_id AS hero_provider_image_id,
         ih.display_url AS hero_online_image_url,
         ih.thumbnail_url AS hero_thumbnail_url,
         ih.provider_name AS hero_image_provider,
         ih.photographer_name AS hero_image_photographer,
         ih.license_name AS hero_image_license,
         ih.license_url AS hero_image_license_url,
         ih.attribution_text AS hero_image_attribution,
         ih.source_page_url AS hero_image_source_url,
         ih.status AS hero_image_status
  FROM states s
  LEFT JOIN entity_images ei ON (ei.entity_type = 'state' AND ei.state_id = s.id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
  LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
  LEFT JOIN entity_images eib ON (eib.entity_type = 'state' AND eib.state_id = s.id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
  LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
  LEFT JOIN entity_images eih ON (eih.entity_type = 'state' AND eih.state_id = s.id AND eih.image_role = 'hero' AND eih.is_active = TRUE)
  LEFT JOIN images ih ON (eih.image_id = ih.id AND ih.status NOT IN ('broken', 'rejected'))
`;

export class StateModel {
  static async getAll(regionType = null) {
    const pool = getPool();
    let sql = STATE_IMAGE_SELECT;
    const params = [];

    if (regionType) {
      sql += ' WHERE s.region_type = ?';
      params.push(regionType);
    }

    sql += ' ORDER BY s.display_order ASC, s.name ASC';
    const [rows] = await pool.query(sql, params);
    return rows;
  }

  static async getBySlug(slug) {
    if (!slug) return null;
    const pool = getPool();
    const sql = `
      ${STATE_IMAGE_SELECT}
      WHERE s.slug = ?
      LIMIT 1
    `;
    const [rows] = await pool.query(sql, [slug.toLowerCase().trim()]);
    return rows[0] || null;
  }
}

export default StateModel;
