import { getPool, queryWithTimeout } from '../config/db.js';
import { getSchemaCapabilities, withSchemaRetry } from '../config/schemaCapabilities.js';

const PLACE_SUMMARY_BASE_COLS = `
  p.id, p.state_id, p.district_id,
  p.name, p.slug, p.category, p.location, p.description,
  p.map_query, p.map_url, p.highlights, p.best_time_to_visit, p.badge, p.display_order
`;

const PLACE_SUMMARY_ENRICHED_COLS = `
  p.id, p.state_id, p.district_id, p.administrative_block,
  p.name, p.bengali_name, p.alternative_names, p.slug, p.category, p.secondary_categories,
  p.location, p.description,
  p.map_query, p.map_url, p.latitude, p.longitude, p.map_verification_status,
  p.directions_enabled, p.physical_accessibility, p.public_access_status,
  p.travel_advisory_status, p.publication_status,
  p.highlights, p.best_time_to_visit, p.badge,
  p.is_popular, p.is_offbeat, p.is_top_rated,
  p.rating_value, p.rating_scale, p.rating_review_count,
  p.display_order
`;

const DISTRICT_IMAGE_SELECT = `
  SELECT d.*, s.name AS state_name, s.slug AS state_slug,
         d.image_url AS local_image_url,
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
  FROM districts d
  INNER JOIN states s ON d.state_id = s.id
  LEFT JOIN entity_images ei ON (ei.entity_type = 'district' AND ei.district_id = d.id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
  LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
  LEFT JOIN entity_images eib ON (eib.entity_type = 'district' AND eib.district_id = d.id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
  LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
`;

export class DistrictModel {
  static async getByStateSlug(stateSlug) {
    if (!stateSlug) return [];
    const sql = `
      ${DISTRICT_IMAGE_SELECT}
      WHERE s.slug = ?
      ORDER BY d.display_order ASC, d.name ASC
    `;
    const [rows] = await queryWithTimeout(sql, [stateSlug.toLowerCase().trim()]);
    return rows;
  }

  static async getBySlug(stateSlug, districtSlug) {
    if (!stateSlug || !districtSlug) return null;
    const sql = `
      ${DISTRICT_IMAGE_SELECT}
      WHERE s.slug = ? AND d.slug = ?
      LIMIT 1
    `;
    const [rows] = await queryWithTimeout(sql, [
      stateSlug.toLowerCase().trim(),
      districtSlug.toLowerCase().trim()
    ]);
    return rows[0] || null;
  }

  static async hasEnrichmentColumns(poolOverride = null) {
    const caps = await getSchemaCapabilities(poolOverride || getPool());
    return Boolean(caps.enrichedColumns);
  }

  static async getAttractions(districtId, options = {}) {
    return this.getAttractionsFiltered(districtId, options);
  }

  static async countPublishedAttractions(districtId) {
    if (!districtId) return 0;
    const pool = getPool();
    return withSchemaRetry(async () => {
      const enriched = await this.hasEnrichmentColumns(pool);
      const statusClause = enriched
        ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')"
        : '';
      const [rows] = await queryWithTimeout(
        `SELECT COUNT(*) AS cnt
           FROM tourist_places p
          WHERE p.district_id = ?
          ${statusClause}`,
        [districtId]
      );
      return Number(rows?.[0]?.cnt || 0);
    });
  }

  static async getAttractionsFiltered(districtId, { search = '', fields = 'summary', publicationStatuses = null } = {}) {
    if (!districtId) return [];
    const pool = getPool();
    return withSchemaRetry(async () => {
      const enriched = await this.hasEnrichmentColumns(pool);
      const cleanSearch = typeof search === 'string' ? search.trim().toLowerCase() : '';
      const params = [districtId];
      let statusClause = '';
      let searchClause = '';

      if (enriched) {
        const allowedStatuses = Array.isArray(publicationStatuses) && publicationStatuses.length > 0
          ? publicationStatuses.filter((s) => ['publishable', 'publishable_with_advisory', 'informational_only'].includes(s))
          : ['publishable', 'publishable_with_advisory'];
        if (allowedStatuses.length === 0) return [];
        const placeholders = allowedStatuses.map(() => '?').join(', ');
        statusClause = ` AND COALESCE(p.publication_status, 'publishable') IN (${placeholders})`;
        params.push(...allowedStatuses);
      }

      if (cleanSearch) {
        const pattern = `%${cleanSearch}%`;
        const compactPattern = `%${cleanSearch.replace(/[\s\-]+/g, '')}%`;
        if (enriched) {
          searchClause = `
            AND (
              LOWER(p.name) LIKE ?
              OR LOWER(COALESCE(p.bengali_name, '')) LIKE ?
              OR LOWER(COALESCE(CAST(p.alternative_names AS CHAR), '')) LIKE ?
              OR LOWER(COALESCE(p.administrative_block, '')) LIKE ?
              OR LOWER(COALESCE(p.location, '')) LIKE ?
              OR LOWER(COALESCE(p.highlights, '')) LIKE ?
              OR LOWER(COALESCE(p.description, '')) LIKE ?
              OR LOWER(COALESCE(p.category, '')) LIKE ?
              OR REPLACE(REPLACE(LOWER(p.name), ' ', ''), '-', '') LIKE ?
              OR REPLACE(REPLACE(LOWER(COALESCE(CAST(p.alternative_names AS CHAR), '')), ' ', ''), '-', '') LIKE ?
            )
          `;
          params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern, compactPattern, compactPattern);
        } else {
          searchClause = `
            AND (
              LOWER(p.name) LIKE ?
              OR LOWER(COALESCE(p.location, '')) LIKE ?
              OR LOWER(COALESCE(p.highlights, '')) LIKE ?
              OR LOWER(COALESCE(p.description, '')) LIKE ?
              OR REPLACE(REPLACE(LOWER(p.name), ' ', ''), '-', '') LIKE ?
            )
          `;
          params.push(pattern, pattern, pattern, pattern, compactPattern);
        }
      }

      const selectColumns = fields === 'full'
        ? 'p.*'
        : (enriched ? PLACE_SUMMARY_ENRICHED_COLS : PLACE_SUMMARY_BASE_COLS);

      const sql = `
        SELECT ${selectColumns},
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
        LEFT JOIN entity_images ei ON (ei.entity_type = 'tourist_place' AND ei.place_id = p.id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
        LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
        LEFT JOIN entity_images eib ON (eib.entity_type = 'tourist_place' AND eib.place_id = p.id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
        LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
        WHERE p.district_id = ?
        ${statusClause}
        ${searchClause}
        ORDER BY p.display_order ASC, p.name ASC
      `;
      const [rows] = await queryWithTimeout(sql, params);
      return rows;
    });
  }
}

export default DistrictModel;
