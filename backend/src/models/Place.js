import { getPool } from '../config/db.js';

const PLACE_IMAGE_SELECT = `
  SELECT p.*,
         d.name AS district_name,
         d.slug AS district_slug,
         s.name AS state_name,
         s.slug AS state_slug,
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
  LEFT JOIN districts d ON p.district_id = d.id
  LEFT JOIN states s ON p.state_id = s.id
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

  static async hasEnrichmentSchema(pool) {
    const [cols] = await pool.query("SHOW COLUMNS FROM tourist_places LIKE 'publication_status'");
    const [acc] = await pool.query("SHOW TABLES LIKE 'accommodations'");
    const [src] = await pool.query("SHOW TABLES LIKE 'tourist_place_sources'");
    return {
      enrichedColumns: cols.length > 0,
      hasAccommodations: acc.length > 0,
      hasSources: src.length > 0
    };
  }

  static async getById(idOrSlug) {
    if (!idOrSlug) return null;
    const pool = getPool();
    const isNumeric = /^\d+$/.test(String(idOrSlug).trim());
    const whereClause = isNumeric ? 'WHERE p.id = ?' : 'WHERE p.slug = ?';
    const param = isNumeric ? Number(idOrSlug) : String(idOrSlug).trim().toLowerCase();
    const { enrichedColumns } = await this.hasEnrichmentSchema(pool);
    const pubFilter = enrichedColumns
      ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory', 'informational_only')"
      : '';
    const sql = `
      ${PLACE_IMAGE_SELECT}
      ${PLACE_IMAGE_JOINS}
      ${whereClause}
      ${pubFilter}
      LIMIT 1
    `;
    const [rows] = await pool.query(sql, [param]);
    return rows[0] || null;
  }

  static async getByDistrictAndSlug(districtId, spotSlug) {
    if (!districtId || !spotSlug) return null;
    const pool = getPool();
    const { enrichedColumns } = await this.hasEnrichmentSchema(pool);
    const pubFilter = enrichedColumns
      ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory', 'informational_only')"
      : '';
    const sql = `
      ${PLACE_IMAGE_SELECT}
      ${PLACE_IMAGE_JOINS}
      WHERE p.district_id = ? AND p.slug = ?
      ${pubFilter}
      LIMIT 1
    `;
    const [rows] = await pool.query(sql, [districtId, String(spotSlug).trim().toLowerCase()]);
    return rows[0] || null;
  }

  static async getAccommodations(placeId) {
    if (!placeId) return [];
    const pool = getPool();
    const { hasAccommodations } = await this.hasEnrichmentSchema(pool);
    if (!hasAccommodations) return [];
    const [rows] = await pool.query(
      `SELECT a.*, tpa.distance_km, tpa.distance_notes
         FROM tourist_place_accommodations tpa
         INNER JOIN accommodations a ON tpa.accommodation_id = a.id
        WHERE tpa.place_id = ?
        ORDER BY a.verification_status ASC, a.name ASC`,
      [placeId]
    );
    return rows;
  }

  static async getSources(placeId) {
    if (!placeId) return [];
    const pool = getPool();
    const { hasSources } = await this.hasEnrichmentSchema(pool);
    if (!hasSources) return [];
    const [rows] = await pool.query(
      'SELECT * FROM tourist_place_sources WHERE place_id = ? ORDER BY id ASC',
      [placeId]
    );
    return rows;
  }

  static async getNearbyInDistrict(districtId, excludePlaceId, nearbySlugs = [], limit = 6) {
    if (!districtId) return [];
    const pool = getPool();
    const { enrichedColumns } = await this.hasEnrichmentSchema(pool);
    const pubFilter = enrichedColumns
      ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory', 'informational_only')"
      : '';
    const cleanSlugs = Array.isArray(nearbySlugs) ? nearbySlugs.filter(Boolean) : [];
    if (cleanSlugs.length > 0) {
      const placeholders = cleanSlugs.map(() => '?').join(', ');
      const [rows] = await pool.query(
        `${PLACE_IMAGE_SELECT}
         ${PLACE_IMAGE_JOINS}
         WHERE p.district_id = ? AND p.id != ? AND p.slug IN (${placeholders})
         ${pubFilter}
         LIMIT ?`,
        [districtId, excludePlaceId || 0, ...cleanSlugs, limit]
      );
      if (rows.length > 0) return rows;
    }
    const [fallback] = await pool.query(
      `${PLACE_IMAGE_SELECT}
       ${PLACE_IMAGE_JOINS}
       WHERE p.district_id = ? AND p.id != ?
       ${pubFilter}
       ORDER BY p.display_order ASC, p.name ASC
       LIMIT ?`,
      [districtId, excludePlaceId || 0, limit]
    );
    return fallback;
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
