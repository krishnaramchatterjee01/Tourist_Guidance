import { getPool, queryWithTimeout } from '../config/db.js';
import { getSchemaCapabilities, withSchemaRetry } from '../config/schemaCapabilities.js';
import { applyCollectionItemImageOverride } from '../utils/collectionImageOverrides.js';

export class CollectionModel {
  static async getBySlug(collectionSlug) {
    if (!collectionSlug) return null;
    const sql = 'SELECT * FROM destination_collections WHERE slug = ? LIMIT 1';
    const [rows] = await queryWithTimeout(sql, [collectionSlug.toLowerCase().trim()]);
    return rows[0] || null;
  }

  static async getItems(collectionSlug) {
    if (!collectionSlug) return [];
    const cleanSlug = collectionSlug.toLowerCase().trim();
    const pool = getPool();

    return withSchemaRetry(async () => {
      const { enrichedColumns } = await getSchemaCapabilities(pool);
      const placeJoinCols = enrichedColumns
        ? `,
             tp.slug AS place_slug,
             d.slug AS district_slug,
             s.slug AS state_slug,
             tp.latitude AS place_latitude,
             tp.longitude AS place_longitude,
             tp.map_verification_status AS map_verification_status,
             tp.directions_enabled AS directions_enabled,
             tp.physical_accessibility AS physical_accessibility,
             tp.public_access_status AS public_access_status,
             tp.travel_advisory_status AS travel_advisory_status,
             tp.publication_status AS publication_status`
        : '';
      const placeJoins = enrichedColumns
        ? `LEFT JOIN tourist_places tp ON ci.place_id = tp.id
           LEFT JOIN districts d ON tp.district_id = d.id
           LEFT JOIN states s ON tp.state_id = s.id`
        : '';
      const visibilityFilter = enrichedColumns
        ? " AND (ci.place_id IS NULL OR (tp.id IS NOT NULL AND COALESCE(tp.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')))"
        : '';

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
               ${placeJoinCols}
        FROM collection_items ci
        INNER JOIN destination_collections c ON ci.collection_id = c.id
        ${placeJoins}
        LEFT JOIN entity_images ei ON (ci.place_id IS NOT NULL AND ei.entity_type = 'tourist_place' AND ei.place_id = ci.place_id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
        LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
        LEFT JOIN entity_images eib ON (ci.place_id IS NOT NULL AND eib.entity_type = 'tourist_place' AND eib.place_id = ci.place_id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
        LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
        WHERE c.slug = ?${visibilityFilter}
        ORDER BY ci.display_order ASC
      `;
      const [rows] = await queryWithTimeout(sql, [cleanSlug]);
      return rows.map((row) => applyCollectionItemImageOverride(row));
    });
  }
}

export default CollectionModel;
