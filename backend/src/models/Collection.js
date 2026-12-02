import { getPool } from '../config/db.js';

export class CollectionModel {
  static async getBySlug(collectionSlug) {
    if (!collectionSlug) return null;
    const pool = getPool();
    const sql = 'SELECT * FROM destination_collections WHERE slug = ? LIMIT 1';
    const [rows] = await pool.query(sql, [collectionSlug.toLowerCase().trim()]);
    return rows[0] || null;
  }

  static async getItems(collectionSlug) {
    if (!collectionSlug) return [];
    const pool = getPool();
    const sql = `
      SELECT ci.*,
             c.slug AS collection_slug,
             c.title AS collection_title,
             COALESCE(i.display_url, ib.display_url, ci.image_url) AS image_url,
             ci.image_url AS local_image_url,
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
      FROM collection_items ci
      INNER JOIN destination_collections c ON ci.collection_id = c.id
      LEFT JOIN entity_images ei ON (ci.place_id IS NOT NULL AND ei.entity_type = 'tourist_place' AND ei.place_id = ci.place_id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
      LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
      LEFT JOIN entity_images eib ON (ci.place_id IS NOT NULL AND eib.entity_type = 'tourist_place' AND eib.place_id = ci.place_id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
      LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
      WHERE c.slug = ?
      ORDER BY ci.display_order ASC
    `;
    const [rows] = await pool.query(sql, [collectionSlug.toLowerCase().trim()]);
    return rows;
  }
}

export default CollectionModel;
