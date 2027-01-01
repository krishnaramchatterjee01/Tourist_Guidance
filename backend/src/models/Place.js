import { getPool, queryWithTimeout } from '../config/db.js';
import { getSchemaCapabilities, withSchemaRetry } from '../config/schemaCapabilities.js';

export const PUBLIC_VISITABLE_STATUSES = ['publishable', 'publishable_with_advisory'];
export const PUBLIC_READABLE_DETAIL_STATUSES = ['publishable', 'publishable_with_advisory', 'informational_only'];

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

function buildPlaceGeoSelectSql() {
  return `
    SELECT p.id,
           p.latitude,
           p.longitude,
           p.publication_status,
           p.map_verification_status
    FROM tourist_places p
  `;
}

function buildPlaceSelectSql({ fields = 'full', enriched = true } = {}) {
  const selectColumns = fields === 'full'
    ? 'p.*'
    : (enriched ? PLACE_SUMMARY_ENRICHED_COLS : PLACE_SUMMARY_BASE_COLS);

  return `
    SELECT ${selectColumns},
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
}

const PLACE_IMAGE_SELECT = buildPlaceSelectSql({ fields: 'full' });

const PLACE_IMAGE_JOINS = `
  LEFT JOIN entity_images ei ON (ei.entity_type = 'tourist_place' AND ei.place_id = p.id AND ei.image_role = 'primary' AND ei.is_active = TRUE)
  LEFT JOIN images i ON (ei.image_id = i.id AND i.status NOT IN ('broken', 'rejected'))
  LEFT JOIN entity_images eib ON (eib.entity_type = 'tourist_place' AND eib.place_id = p.id AND eib.image_role = 'backup' AND eib.is_active = TRUE)
  LEFT JOIN images ib ON (eib.image_id = ib.id AND ib.status NOT IN ('broken', 'rejected'))
`;

function buildGeoUnavailableError() {
  const err = new Error('Geographic verification metadata is unavailable for the active schema.');
  err.statusCode = 503;
  err.code = 'GEO_DATA_UNAVAILABLE';
  return err;
}

function buildGeoWhereClauses({ category = null } = {}) {
  const clauses = [
    "p.publication_status IN ('publishable', 'publishable_with_advisory')",
    "p.map_verification_status IN ('verified_pin', 'verified_entrance')",
    'p.latitude IS NOT NULL',
    'p.longitude IS NOT NULL',
    'p.latitude BETWEEN -90 AND 90',
    'p.longitude BETWEEN -180 AND 180',
    'NOT (p.latitude = 0 AND p.longitude = 0)'
  ];
  const params = [];
  if (category) {
    clauses.push('p.category = ?');
    params.push(category);
  }
  return {
    whereSql: ` WHERE ${clauses.join(' AND ')}`,
    params
  };
}

export class PlaceModel {
  static async getAll({ category = null, limit = 100, offset = 0, fields = 'summary', includeInformational = false, poolOverride = null } = {}) {
    const pool = poolOverride || getPool();
    return withSchemaRetry(async () => {
      const capabilities = await this.hasEnrichmentSchema(pool);
      const { enrichedColumns, hasGeoColumns } = capabilities;

      if (fields === 'geo') {
        if (!hasGeoColumns) {
          throw buildGeoUnavailableError();
        }
        const selectSql = buildPlaceGeoSelectSql();
        const { whereSql, params } = buildGeoWhereClauses({ category });
        const hasLimit = limit !== null && limit !== undefined;
        const limitSql = hasLimit ? ' LIMIT ? OFFSET ?' : '';
        if (hasLimit) {
          params.push(parseInt(limit, 10) || 100, parseInt(offset, 10) || 0);
        }
        const sql = `
          ${selectSql}
          ${whereSql}
          ORDER BY p.display_order ASC, p.id ASC${limitSql}
        `;
        const [rows] = await queryWithTimeout(sql, params);
        return rows;
      }

      const selectSql = buildPlaceSelectSql({ fields, enriched: enrichedColumns });
      const clauses = [];
      const params = [];

      if (enrichedColumns) {
        clauses.push(
          includeInformational
            ? "COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory', 'informational_only')"
            : "COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')"
        );
      }
      if (category) {
        clauses.push('p.category = ?');
        params.push(category);
      }

      const whereSql = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
      const hasLimit = limit !== null && limit !== undefined;
      const limitSql = hasLimit ? ' LIMIT ? OFFSET ?' : '';
      if (hasLimit) {
        params.push(parseInt(limit, 10) || 100, parseInt(offset, 10) || 0);
      }

      const sql = `
        ${selectSql}
        ${PLACE_IMAGE_JOINS}
        ${whereSql}
        ORDER BY p.display_order ASC, p.name ASC${limitSql}
      `;
      const [rows] = await queryWithTimeout(sql, params);
      return rows;
    });
  }

  static async countAll({ category = null, fields = 'summary', includeInformational = false, poolOverride = null } = {}) {
    const pool = poolOverride || getPool();
    return withSchemaRetry(async () => {
      const capabilities = await this.hasEnrichmentSchema(pool);
      const { enrichedColumns, hasGeoColumns } = capabilities;

      if (fields === 'geo') {
        if (!hasGeoColumns) {
          throw buildGeoUnavailableError();
        }
        const { whereSql, params } = buildGeoWhereClauses({ category });
        const [rows] = await queryWithTimeout(`SELECT COUNT(*) AS cnt FROM tourist_places p${whereSql}`, params);
        return Number(rows?.[0]?.cnt || 0);
      }

      const clauses = [];
      const params = [];
      if (enrichedColumns) {
        clauses.push(
          includeInformational
            ? "COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory', 'informational_only')"
            : "COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')"
        );
      }
      if (category) {
        clauses.push('p.category = ?');
        params.push(category);
      }
      const whereSql = clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
      const [rows] = await queryWithTimeout(`SELECT COUNT(*) AS cnt FROM tourist_places p${whereSql}`, params);
      return Number(rows?.[0]?.cnt || 0);
    });
  }

  static async hasEnrichmentSchema(poolOverride = null) {
    return getSchemaCapabilities(poolOverride || getPool());
  }

  static async getById(idOrSlug) {
    if (!idOrSlug) return null;
    const pool = getPool();
    const isNumeric = /^\d+$/.test(String(idOrSlug).trim());
    const whereClause = isNumeric ? 'WHERE p.id = ?' : 'WHERE p.slug = ?';
    const param = isNumeric ? Number(idOrSlug) : String(idOrSlug).trim().toLowerCase();
    return withSchemaRetry(async () => {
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
      const [rows] = await queryWithTimeout(sql, [param]);
      return rows[0] || null;
    });
  }

  static async getByDistrictAndSlug(districtId, spotSlug) {
    if (!districtId || !spotSlug) return null;
    const pool = getPool();
    return withSchemaRetry(async () => {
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
      const [rows] = await queryWithTimeout(sql, [districtId, String(spotSlug).trim().toLowerCase()]);
      return rows[0] || null;
    });
  }

  static async getAccommodations(placeId) {
    if (!placeId) return [];
    const pool = getPool();
    return withSchemaRetry(async () => {
      const { hasAccommodations } = await this.hasEnrichmentSchema(pool);
      if (!hasAccommodations) return [];
      const [rows] = await queryWithTimeout(
        `SELECT a.*, tpa.distance_km, tpa.distance_notes
           FROM tourist_place_accommodations tpa
           INNER JOIN accommodations a ON tpa.accommodation_id = a.id
          WHERE tpa.place_id = ?
          ORDER BY a.verification_status ASC, a.name ASC`,
        [placeId]
      );
      return rows;
    });
  }

  static async getSources(placeId) {
    if (!placeId) return [];
    const pool = getPool();
    return withSchemaRetry(async () => {
      const { hasSources } = await this.hasEnrichmentSchema(pool);
      if (!hasSources) return [];
      const [rows] = await queryWithTimeout(
        'SELECT * FROM tourist_place_sources WHERE place_id = ? ORDER BY id ASC',
        [placeId]
      );
      return rows;
    });
  }

  static async getNearbyInDistrict(districtId, excludePlaceId, nearbySlugs = [], limit = 6) {
    if (!districtId) return [];
    const pool = getPool();
    return withSchemaRetry(async () => {
      const { enrichedColumns } = await this.hasEnrichmentSchema(pool);
      const summarySelect = buildPlaceSelectSql({ fields: 'summary', enriched: enrichedColumns });
      const pubFilter = enrichedColumns
        ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')"
        : '';
      const cleanSlugs = Array.isArray(nearbySlugs) ? nearbySlugs.filter(Boolean) : [];
      if (cleanSlugs.length > 0) {
        const placeholders = cleanSlugs.map(() => '?').join(', ');
        const [rows] = await queryWithTimeout(
          `${summarySelect}
           ${PLACE_IMAGE_JOINS}
           WHERE p.district_id = ? AND p.id != ? AND p.slug IN (${placeholders})
           ${pubFilter}
           LIMIT ?`,
          [districtId, excludePlaceId || 0, ...cleanSlugs, limit]
        );
        if (rows.length > 0) return rows;
      }
      const [fallback] = await queryWithTimeout(
        `${summarySelect}
         ${PLACE_IMAGE_JOINS}
         WHERE p.district_id = ? AND p.id != ?
         ${pubFilter}
         ORDER BY p.display_order ASC, p.name ASC
         LIMIT ?`,
        [districtId, excludePlaceId || 0, limit]
      );
      return fallback;
    });
  }

  static async getByDistrictId(districtId, { fields = 'summary' } = {}) {
    if (!districtId) return [];
    const pool = getPool();
    return withSchemaRetry(async () => {
      const { enrichedColumns } = await this.hasEnrichmentSchema(pool);
      const selectSql = buildPlaceSelectSql({ fields, enriched: enrichedColumns });
      const pubFilter = enrichedColumns
        ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')"
        : '';
      const sql = `
        ${selectSql}
        ${PLACE_IMAGE_JOINS}
        WHERE p.district_id = ?
        ${pubFilter}
        ORDER BY p.display_order ASC, p.name ASC
      `;
      const [rows] = await queryWithTimeout(sql, [districtId]);
      return rows;
    });
  }

  static async getRecommendationCandidates({ poolOverride = null } = {}) {
    const pool = poolOverride || getPool();
    return withSchemaRetry(async () => {
      const capabilities = await this.hasEnrichmentSchema(pool);
      const { enrichedColumns, hasPublicAccessStatus } = capabilities;

      const statusPlaceholders = PUBLIC_VISITABLE_STATUSES.map(() => '?').join(', ');
      const pubFilter = enrichedColumns
        ? ` WHERE COALESCE(p.publication_status, 'publishable') IN (${statusPlaceholders})`
        : '';
      const params = enrichedColumns ? [...PUBLIC_VISITABLE_STATUSES] : [];

      const enrichedSelect = enrichedColumns
        ? `p.secondary_categories,
           p.publication_status,
           p.physical_accessibility,
           p.travel_advisory_status,
           p.safety_notes,
           p.visitor_info_json,
           p.accessibility_details_json,
           p.is_popular,
           p.is_offbeat,
           p.is_top_rated,`
        : `'[]' AS secondary_categories,
           'publishable' AS publication_status,
           'unknown' AS physical_accessibility,
           'insufficient_info' AS travel_advisory_status,
           NULL AS safety_notes,
           NULL AS visitor_info_json,
           NULL AS accessibility_details_json,
           0 AS is_popular,
           0 AS is_offbeat,
           0 AS is_top_rated,`;

      const accessSelect = hasPublicAccessStatus
        ? 'p.public_access_status,'
        : `'unconfirmed' AS public_access_status,`;

      const sql = `
        SELECT p.id,
               p.state_id,
               p.district_id,
               p.name,
               p.slug,
               p.category,
               p.description,
               p.best_time_to_visit,
               p.image_url AS local_image_url,
               ${enrichedSelect}
               ${accessSelect}
               s.name AS state_name,
               s.slug AS state_slug,
               d.name AS district_name,
               d.slug AS district_slug,
               i.id AS online_image_id,
               i.display_url AS online_image_url,
               COALESCE(i.thumbnail_url, i.display_url) AS online_thumbnail_url,
               ib.display_url AS backup_image_url,
               COALESCE(ib.thumbnail_url, ib.display_url) AS backup_thumbnail_url
        FROM tourist_places p
        LEFT JOIN states s ON p.state_id = s.id
        LEFT JOIN districts d ON p.district_id = d.id
        ${PLACE_IMAGE_JOINS}
        ${pubFilter}
        ORDER BY p.id ASC
      `;

      const [rows] = await queryWithTimeout(sql, params);
      // Guard defensively against accidental duplicate rows from one-to-many joins
      const deduped = new Map();
      for (const row of rows || []) {
        const id = Number(row?.id);
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        if (!deduped.has(id)) {
          deduped.set(id, row);
        }
      }
      return Array.from(deduped.values());
    });
  }

  static async getHiddenGemsCandidates({ poolOverride = null } = {}) {
    const pool = poolOverride || getPool();
    return withSchemaRetry(async () => {
      const capabilities = await this.hasEnrichmentSchema(pool);
      const { enrichedColumns, hasPublicAccessStatus } = capabilities;

      if (!enrichedColumns) {
        const err = new Error('Hidden Gems classification metadata is unavailable for the active schema.');
        err.statusCode = 503;
        err.code = 'HIDDEN_GEMS_UNAVAILABLE';
        throw err;
      }

      const statusPlaceholders = PUBLIC_VISITABLE_STATUSES.map(() => '?').join(', ');
      const accessSelect = hasPublicAccessStatus
        ? 'p.public_access_status,'
        : `'unconfirmed' AS public_access_status,`;

      const sql = `
        SELECT p.id,
               p.state_id,
               p.district_id,
               p.name,
               p.slug,
               p.category,
               p.secondary_categories,
               p.location,
               p.nearest_town_village,
               p.description,
               p.about_text,
               p.highlights,
               p.cultural_natural_significance,
               p.things_to_do,
               p.nearby_attractions_json,
               p.best_time_to_visit,
               p.publication_status,
               ${accessSelect}
               p.travel_advisory_status,
               p.physical_accessibility,
               p.safety_notes,
               p.visitor_info_json,
               p.accessibility_details_json,
               p.is_popular,
               p.is_offbeat,
               p.is_top_rated,
               p.display_order,
               p.image_url AS local_image_url,
               s.name AS state_name,
               s.slug AS state_slug,
               d.name AS district_name,
               d.slug AS district_slug,
               i.id AS online_image_id,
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
        LEFT JOIN states s ON p.state_id = s.id
        LEFT JOIN districts d ON p.district_id = d.id
        ${PLACE_IMAGE_JOINS}
        WHERE p.is_offbeat = 1
          AND p.publication_status IN (${statusPlaceholders})
        ORDER BY p.name ASC, p.id ASC
      `;

      const [rows] = await queryWithTimeout(sql, [...PUBLIC_VISITABLE_STATUSES]);
      const deduped = new Map();
      for (const row of rows || []) {
        const id = Number(row?.id);
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        if (!deduped.has(id)) {
          deduped.set(id, row);
        }
      }
      return Array.from(deduped.values());
    });
  }

  static async getSourcesByPlaceIds(placeIds = [], { poolOverride = null } = {}) {
    const cleanIds = Array.from(
      new Set(
        (Array.isArray(placeIds) ? placeIds : [])
          .map((v) => Number(v))
          .filter((n) => Number.isSafeInteger(n) && n > 0)
      )
    );
    if (cleanIds.length === 0) return [];
    const pool = poolOverride || getPool();
    return withSchemaRetry(async () => {
      const { hasSources } = await this.hasEnrichmentSchema(pool);
      if (!hasSources) return [];
      const placeholders = cleanIds.map(() => '?').join(', ');
      const [rows] = await queryWithTimeout(
        `SELECT id,
                place_id,
                source_title,
                source_url,
                publisher,
                source_type,
                publication_date,
                accessed_at,
                last_verified_at
           FROM tourist_place_sources
          WHERE place_id IN (${placeholders})
          ORDER BY place_id ASC, id ASC`,
        cleanIds
      );
      return rows || [];
    });
  }

  static async getPassportDestinations({ q = null, limit = 20, offset = 0, poolOverride = null } = {}) {
    const pool = poolOverride || getPool();
    return withSchemaRetry(async () => {
      const capabilities = await this.hasEnrichmentSchema(pool);
      if (!capabilities.enrichedColumns) {
        const err = new Error('Destination publication metadata is unavailable for the active schema.');
        err.statusCode = 503;
        err.code = 'PASSPORT_DESTINATIONS_UNAVAILABLE';
        throw err;
      }

      const statusPlaceholders = PUBLIC_VISITABLE_STATUSES.map(() => '?').join(', ');
      const clauses = [`p.publication_status IN (${statusPlaceholders})`];
      const params = [...PUBLIC_VISITABLE_STATUSES];

      if (q) {
        const escaped = String(q).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
        const pattern = `%${escaped}%`;
        clauses.push(
          "(p.name LIKE ? ESCAPE '\\\\' OR p.slug LIKE ? ESCAPE '\\\\' OR d.name LIKE ? ESCAPE '\\\\' OR d.slug LIKE ? ESCAPE '\\\\' OR s.name LIKE ? ESCAPE '\\\\' OR s.slug LIKE ? ESCAPE '\\\\')"
        );
        params.push(pattern, pattern, pattern, pattern, pattern, pattern);
      }

      const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50);
      const safeOffset = Math.max(parseInt(offset, 10) || 0, 0);
      params.push(safeLimit, safeOffset);

      const sql = `
        SELECT p.id,
               p.name,
               p.slug,
               p.category,
               p.state_id,
               s.name AS state_name,
               s.slug AS state_slug,
               p.district_id,
               d.name AS district_name,
               d.slug AS district_slug
        FROM tourist_places p
        INNER JOIN states s ON p.state_id = s.id
        INNER JOIN districts d ON p.district_id = d.id
        WHERE ${clauses.join(' AND ')}
        ORDER BY p.display_order ASC, p.name ASC, p.id ASC
        LIMIT ? OFFSET ?
      `;
      const [rows] = await queryWithTimeout(sql, params);
      return rows || [];
    });
  }

  static async countPassportDestinations({ q = null, poolOverride = null } = {}) {
    const pool = poolOverride || getPool();
    return withSchemaRetry(async () => {
      const capabilities = await this.hasEnrichmentSchema(pool);
      if (!capabilities.enrichedColumns) {
        const err = new Error('Destination publication metadata is unavailable for the active schema.');
        err.statusCode = 503;
        err.code = 'PASSPORT_DESTINATIONS_UNAVAILABLE';
        throw err;
      }

      const statusPlaceholders = PUBLIC_VISITABLE_STATUSES.map(() => '?').join(', ');
      const clauses = [`p.publication_status IN (${statusPlaceholders})`];
      const params = [...PUBLIC_VISITABLE_STATUSES];

      if (q) {
        const escaped = String(q).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
        const pattern = `%${escaped}%`;
        clauses.push(
          "(p.name LIKE ? ESCAPE '\\\\' OR p.slug LIKE ? ESCAPE '\\\\' OR d.name LIKE ? ESCAPE '\\\\' OR d.slug LIKE ? ESCAPE '\\\\' OR s.name LIKE ? ESCAPE '\\\\' OR s.slug LIKE ? ESCAPE '\\\\')"
        );
        params.push(pattern, pattern, pattern, pattern, pattern, pattern);
      }

      const sql = `
        SELECT COUNT(*) AS cnt
        FROM tourist_places p
        INNER JOIN states s ON p.state_id = s.id
        INNER JOIN districts d ON p.district_id = d.id
        WHERE ${clauses.join(' AND ')}
      `;
      const [rows] = await queryWithTimeout(sql, params);
      return Number(rows?.[0]?.cnt || 0);
    });
  }

  static async getByStateSlug(stateSlug, { fields = 'summary' } = {}) {
    if (!stateSlug) return [];
    const pool = getPool();
    return withSchemaRetry(async () => {
      const { enrichedColumns } = await this.hasEnrichmentSchema(pool);
      const selectSql = buildPlaceSelectSql({ fields, enriched: enrichedColumns });
      const pubFilter = enrichedColumns
        ? " AND COALESCE(p.publication_status, 'publishable') IN ('publishable', 'publishable_with_advisory')"
        : '';
      const sql = `
        ${selectSql}
        ${PLACE_IMAGE_JOINS}
        WHERE s.slug = ?
        ${pubFilter}
        ORDER BY p.display_order ASC, p.name ASC
      `;
      const [rows] = await queryWithTimeout(sql, [stateSlug.toLowerCase().trim()]);
      return rows;
    });
  }
}

export default PlaceModel;
