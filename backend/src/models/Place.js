import { getPool } from '../config/db.js';

const PLACE_IMAGE_SELECT = `
  SELECT p.*,
         COALESCE(i.display_url, ib.display_url, p.image_url) AS image_url,
         p.image_url AS local_image_url,
         i.id AS online_image_id,
         i.provider_image_id AS provider_image_id,
         i.display_url AS online_image_url,
         COALESCE(i.thumbnail_url, i.display_url) AS online_thumbnail_url,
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
         COALESCE(ib.thumbnail_url, ib.display_url) AS backup_thumbnail_url,
         ib.provider_name AS backup_image_provider,
         ib.photographer_name AS backup_image_photographer,
         ib.license_name AS backup_image_license,
         ib.license_url AS backup_image_license_url,
         ib.attribution_text AS backup_image_attribution,
         ib.source_page_url AS backup_image_source_url,
         ib.status AS backup_image_status
  FROM tourist_places p
`;

const PLACE_IMAGE_JOINS = `
  LEFT JOIN entity_images ei ON (ei.entity_type = 'tourist_place' AND ei.place_id = p.id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
  LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
  LEFT JOIN entity_images eib ON (eib.entity_type = 'tourist_place' AND eib.place_id = p.id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
  LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
`;

export class PlaceModel {
  static async getAll({ category = null, limit = 100, offset = 0 } = {}) {
    const pool = getPool();
    let sql = `
      ${PLACE_IMAGE_SELECT}
      ${PLACE_IMAGE_JOINS}
    `;
    const params = [];

    if (category) {
      sql += ' WHERE p.category = ?';
      params.push(category);
    }

    sql += ' ORDER BY p.display_order ASC, p.name ASC LIMIT ? OFFSET ?';
    params.push(parseInt(limit, 10) || 100, parseInt(offset, 10) || 0);

    const [rows] = await pool.query(sql, params);
    return rows;
  }

  static async getById(id) {
    if (!id) return null;
    const pool = getPool();
    const sql = `
      ${PLACE_IMAGE_SELECT}
      ${PLACE_IMAGE_JOINS}
      WHERE p.id = ?
      LIMIT 1
    `;
    const [rows] = await pool.query(sql, [id]);
    return rows[0] || null;
  }

  static async getByDistrictId(districtId) {
    if (!districtId) return [];
    const pool = getPool();
    const sql = `
      ${PLACE_IMAGE_SELECT}
      ${PLACE_IMAGE_JOINS}
      WHERE p.district_id = ?
      ORDER BY p.display_order ASC, p.name ASC
    `;
    const [rows] = await pool.query(sql, [districtId]);
    return rows;
  }

  static async getByStateSlug(stateSlug) {
    if (!stateSlug) return [];
    const pool = getPool();
    const sql = `
      ${PLACE_IMAGE_SELECT}
      LEFT JOIN states s ON p.state_id = s.id
      ${PLACE_IMAGE_JOINS}
      WHERE s.slug = ?
      ORDER BY p.display_order ASC, p.name ASC
    `;
    const [rows] = await pool.query(sql, [stateSlug.toLowerCase().trim()]);
    return rows;
  }
}

export default PlaceModel;
