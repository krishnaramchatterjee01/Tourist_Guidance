import { getPublicPool, getCimsServicePool } from '../../config/db.js';
import { resolveCimsBackgroundRecoveryDisabled } from '../../config/runtimeConfig.js';
import verifier from './imageVerifier.js';
import recovery from './imageRecovery.js';
import providerManager from './imageProviderManager.js';
import { CANONICAL_FALLBACK_IMAGE, buildAttributionText } from '../../utils/imageContract.js';
import { normalizeImageUrl } from '../../utils/urlSecurity.js';

const VALID_STATUSES = new Set([
  'verified',
  'broken',
  'pending',
  'temporarily_unavailable',
  'replaced'
]);

const VALID_ENTITY_TYPES = new Set(['state', 'district', 'tourist_place']);
const VALID_ROLES = new Set(['primary', 'backup', 'hero']);

function clampInt(val, defaultVal, minVal, maxVal) {
  const num = parseInt(val, 10);
  if (Number.isNaN(num)) return defaultVal;
  return Math.min(Math.max(num, minVal), maxVal);
}

export class ImageService {
  /**
   * Retrieves active primary, hero, and backup images for an entity
   */
  async getEntityImages(entityType, entityId) {
    try {
      const pool = getPublicPool();
      if (!pool) return [];

      const idField =
        entityType === 'state'
          ? 'state_id'
          : entityType === 'district'
            ? 'district_id'
            : 'place_id';

      const [rows] = await pool.query(
        `SELECT ei.id AS entity_image_id, ei.image_role, ei.display_order,
                i.id AS image_id, i.provider_name, i.provider_image_id,
                i.display_url, i.thumbnail_url, i.original_url,
                i.source_page_url, i.title, i.alt_text, i.photographer_name, i.license_name,
                i.license_url, i.attribution_text, i.status
         FROM entity_images ei
         JOIN images i ON ei.image_id = i.id
         WHERE ei.entity_type = ?
           AND ei.${idField} = ?
           AND ei.is_active = TRUE
         ORDER BY ei.image_role = 'primary' DESC, ei.image_role = 'hero' DESC, ei.display_order ASC`,
        [entityType, entityId]
      );

      return rows;
    } catch {
      return [];
    }
  }

  /**
   * Real-time failure reporting endpoint handler with DB existence validation & deduplication.
   */
  async reportFailure(imageId, reason = 'Browser error loading image', deps = {}) {
    const pool = deps.pool || getPublicPool();
    const activeVerifier = deps.verifier || verifier;
    const activeRecovery = deps.recovery || recovery;

    if (!pool) return { success: false, status: 503, message: 'Database offline' };

    const parsedId = parseInt(imageId, 10);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return { success: false, status: 400, message: 'Invalid imageId parameter.' };
    }

    const cleanReason = String(reason || 'Client load error').slice(0, 255);
    if (cleanReason.toLowerCase().includes('destination-placeholder')) {
      return { success: true, ignored: true, queued: false, imageId: parsedId };
    }

    const [imageRows] = await pool.query(
      'SELECT id, status, display_url FROM images WHERE id = ? LIMIT 1',
      [parsedId]
    );
    if (!imageRows || imageRows.length === 0) {
      return {
        success: false,
        notFound: true,
        status: 404,
        message: `Image record #${parsedId} not found.`
      };
    }

    if (imageRows[0].status === 'replaced') {
      return {
        success: true,
        ignored: true,
        queued: false,
        imageId: parsedId,
        reason: 'Image already replaced'
      };
    }

    // Deduplicate burst failure reports for the same image within a 5-minute window
    const [existingJobs] = await pool.query(
      `SELECT id FROM image_jobs
       WHERE image_id = ?
         AND job_type = 'verify'
         AND status IN ('queued', 'processing')
         AND created_at >= DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 5 MINUTE)
       LIMIT 1`,
      [parsedId]
    );

    if (existingJobs && existingJobs.length > 0) {
      return {
        success: true,
        deduplicated: true,
        queued: false,
        imageId: parsedId
      };
    }

    const [insertRes] = await pool.query(
      `INSERT INTO image_jobs (job_type, image_id, status, error_message)
       VALUES ('verify', ?, 'queued', ?)`,
      [parsedId, cleanReason]
    );

    const jobId = insertRes?.insertId || null;

    const skipBackground =
      Boolean(deps.skipBackground) ||
      (!deps.forceBackground && resolveCimsBackgroundRecoveryDisabled({ strict: false }));

    if (!skipBackground) {
      const timer = setTimeout(async () => {
        const cimsPool = deps.cimsPool || getCimsServicePool();
        try {
          const result = await activeVerifier.verifyImage(parsedId, 'realtime_report', { pool: cimsPool });
          if (!result.isAccessible && !result.isRateLimited && !result.isTransient) {
            const [mappings] = await cimsPool.query(
              'SELECT * FROM entity_images WHERE image_id = ? AND image_role = "primary" AND is_active = TRUE',
              [parsedId]
            );
            for (const m of mappings) {
              const targetId = m.district_id || m.state_id || m.place_id;
              await activeRecovery.recoverEntityImage(m.entity_type, targetId, parsedId, cleanReason, { pool: cimsPool });
            }
          }
          if (jobId) {
            await cimsPool.query(
              "UPDATE image_jobs SET status = 'completed', completed_at = CURRENT_TIMESTAMP WHERE id = ?",
              [jobId]
            );
          }
        } catch (err) {
          console.warn('[CIMS] Background recovery failed:', err.message);
          if (jobId) {
            await cimsPool
              .query("UPDATE image_jobs SET status = 'failed', error_message = ? WHERE id = ?", [
                err.message.slice(0, 255),
                jobId
              ])
              .catch(() => {});
          }
        }
      }, 500);

      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    }

    return { success: true, queued: true, jobId, imageId: parsedId };
  }

  /**
   * Nationwide Admin dashboard statistics overview
   */
  async getDashboardOverview({ pool: injectedPool = null } = {}) {
    const pool = injectedPool || getCimsServicePool();
    if (!pool) {
      return {
        totalImages: 0,
        activeEntityImages: 0,
        statusCounts: {
          verified: 0,
          broken: 0,
          pending: 0,
          temporarily_unavailable: 0,
          replaced: 0
        },
        coverage: {
          statesTotal: 36,
          statesCovered: 0,
          districtsTotal: 0,
          districtsCovered: 0,
          placesTotal: 0,
          placesCovered: 0
        },
        westBengalDistrictsTotal: 23,
        wbDistrictsConfigured: '0 / 23',
        verifiedPrimaryCount: 0,
        verifiedCount: 0,
        brokenCount: 0,
        pendingCount: 0,
        tempUnavailableCount: 0,
        replacedCount: 0,
        backupCount: 0,
        providerQuota: { remaining: 0 }
      };
    }

    const [[statsRows], [activeRows], [coverageRows], [wbRows], [backupRows]] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*) AS total_images,
          SUM(CASE WHEN status = 'verified' THEN 1 ELSE 0 END) AS verified_count,
          SUM(CASE WHEN status = 'broken' THEN 1 ELSE 0 END) AS broken_count,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
          SUM(CASE WHEN status = 'temporarily_unavailable' THEN 1 ELSE 0 END) AS temp_unavail_count,
          SUM(CASE WHEN status = 'replaced' THEN 1 ELSE 0 END) AS replaced_count
        FROM images
      `),
      pool.query(`
        SELECT COUNT(*) AS active_mappings
        FROM entity_images
        WHERE is_active = TRUE
      `),
      pool.query(`
        SELECT
          (SELECT COUNT(*) FROM states) AS states_total,
          (SELECT COUNT(DISTINCT ei.state_id)
             FROM entity_images ei
             JOIN images i ON ei.image_id = i.id
             WHERE ei.entity_type = 'state' AND ei.image_role = 'primary' AND ei.is_active = TRUE AND i.status = 'verified') AS states_covered,
          (SELECT COUNT(*) FROM districts) AS districts_total,
          (SELECT COUNT(DISTINCT ei.district_id)
             FROM entity_images ei
             JOIN images i ON ei.image_id = i.id
             WHERE ei.entity_type = 'district' AND ei.image_role = 'primary' AND ei.is_active = TRUE AND i.status = 'verified') AS districts_covered,
          (SELECT COUNT(*) FROM tourist_places) AS places_total,
          (SELECT COUNT(DISTINCT ei.place_id)
             FROM entity_images ei
             JOIN images i ON ei.image_id = i.id
             WHERE ei.entity_type = 'tourist_place' AND ei.image_role = 'primary' AND ei.is_active = TRUE AND i.status = 'verified') AS places_covered
      `),
      pool.query(`
        SELECT COUNT(DISTINCT ei.district_id) AS covered_districts
        FROM entity_images ei
        JOIN districts d ON ei.district_id = d.id
        JOIN states s ON d.state_id = s.id
        JOIN images i ON ei.image_id = i.id
        WHERE s.slug = 'west-bengal'
          AND ei.entity_type = 'district'
          AND ei.image_role = 'primary'
          AND ei.is_active = TRUE
          AND i.status = 'verified'
      `),
      pool.query(`
        SELECT COUNT(*) AS total_backups
        FROM entity_images
        WHERE image_role = 'backup' AND is_active = TRUE
      `)
    ]);

    const stats = statsRows[0] || {};
    const cov = coverageRows[0] || {};
    const wbCovered = Number(wbRows[0]?.covered_districts || 0);
    const quota = await providerManager.checkQuota('wikimedia', { pool });

    const verifiedCount = Number(stats.verified_count || 0);
    const brokenCount = Number(stats.broken_count || 0);
    const pendingCount = Number(stats.pending_count || 0);
    const tempUnavailableCount = Number(stats.temp_unavail_count || 0);
    const replacedCount = Number(stats.replaced_count || 0);
    const districtsCovered = Number(cov.districts_covered || 0);

    return {
      totalImages: Number(stats.total_images || 0),
      activeEntityImages: Number(activeRows[0]?.active_mappings || 0),
      statusCounts: {
        verified: verifiedCount,
        broken: brokenCount,
        pending: pendingCount,
        temporarily_unavailable: tempUnavailableCount,
        replaced: replacedCount
      },
      coverage: {
        statesTotal: Number(cov.states_total || 36),
        statesCovered: Number(cov.states_covered || 0),
        districtsTotal: Number(cov.districts_total || 0),
        districtsCovered,
        placesTotal: Number(cov.places_total || 0),
        placesCovered: Number(cov.places_covered || 0)
      },
      verifiedCount,
      brokenCount,
      pendingCount,
      tempUnavailableCount,
      replacedCount,
      verifiedPrimaryCount: districtsCovered,
      westBengalDistrictsTotal: 23,
      wbDistrictsConfigured: `${wbCovered} / 23`,
      backupCount: Number(backupRows[0]?.total_backups || 0),
      providerQuota: quota
    };
  }

  /**
   * Returns dependent nationwide filter options (all States/UTs, Districts, Tourist Places)
   */
  async getAdminFilterOptions({ stateId = null, stateSlug = null, districtId = null, pool: injectedPool = null } = {}) {
    const pool = injectedPool || getCimsServicePool();
    if (!pool) {
      return { states: [], districts: [], touristPlaces: [] };
    }

    const [states] = await pool.query(
      'SELECT id, name, slug, region_type AS regionType FROM states ORDER BY name ASC'
    );

    const parsedStateId = stateId ? parseInt(stateId, 10) : null;
    const cleanStateSlug = stateSlug ? String(stateSlug).toLowerCase().trim() : null;
    const parsedDistrictId = districtId ? parseInt(districtId, 10) : null;

    let districtSql = `
      SELECT d.id, d.name, d.slug, d.state_id AS stateId, s.slug AS stateSlug, s.name AS stateName
      FROM districts d
      INNER JOIN states s ON d.state_id = s.id
      WHERE 1 = 1
    `;
    const districtParams = [];
    if (Number.isInteger(parsedStateId) && parsedStateId > 0) {
      districtSql += ' AND d.state_id = ?';
      districtParams.push(parsedStateId);
    } else if (cleanStateSlug) {
      districtSql += ' AND s.slug = ?';
      districtParams.push(cleanStateSlug);
    }
    districtSql += ' ORDER BY s.name ASC, d.name ASC';
    const [districts] = await pool.query(districtSql, districtParams);

    let placeSql = `
      SELECT p.id, p.name, p.slug, p.district_id AS districtId, p.state_id AS stateId
      FROM tourist_places p
      LEFT JOIN states s ON p.state_id = s.id
      WHERE 1 = 1
    `;
    const placeParams = [];
    if (Number.isInteger(parsedDistrictId) && parsedDistrictId > 0) {
      placeSql += ' AND p.district_id = ?';
      placeParams.push(parsedDistrictId);
    } else if (Number.isInteger(parsedStateId) && parsedStateId > 0) {
      placeSql += ' AND p.state_id = ?';
      placeParams.push(parsedStateId);
    } else if (cleanStateSlug) {
      placeSql += ' AND s.slug = ?';
      placeParams.push(cleanStateSlug);
    }
    placeSql += ' ORDER BY p.name ASC LIMIT 250';
    const [touristPlaces] = await pool.query(placeSql, placeParams);

    return {
      states,
      districts,
      touristPlaces
    };
  }

  /**
   * Nationwide paginated & deduplicated Admin image list across all 36 States/UTs.
   */
  async getAdminImagesList({
    status = null,
    stateId = null,
    stateSlug = null,
    districtId = null,
    placeId = null,
    entityType = null,
    imageRole = null,
    search = null,
    includeInactive = false,
    page = 1,
    limit = 25,
    pool: injectedPool = null
  } = {}) {
    const pool = injectedPool || getCimsServicePool();
    if (!pool) {
      return {
        items: [],
        pagination: { total: 0, page: 1, limit: 25, totalPages: 0 }
      };
    }

    const safePage = clampInt(page, 1, 1, 10000);
    const safeLimit = clampInt(limit, 25, 1, 100);
    const offset = (safePage - 1) * safeLimit;

    const whereClauses = [];
    const params = [];

    const cleanStatus = status && status !== 'all' ? String(status).trim().toLowerCase() : null;
    if (cleanStatus && VALID_STATUSES.has(cleanStatus)) {
      whereClauses.push('i.status = ?');
      params.push(cleanStatus);
    } else if (!includeInactive) {
      // By default show active mapped images plus any unmapped non-replaced images needing attention
      whereClauses.push("(ei.id IS NOT NULL OR i.status IN ('broken', 'pending', 'temporarily_unavailable'))");
    }

    const parsedStateId = stateId ? parseInt(stateId, 10) : null;
    if (Number.isInteger(parsedStateId) && parsedStateId > 0) {
      whereClauses.push('COALESCE(s.id, sf.id) = ?');
      params.push(parsedStateId);
    } else if (stateSlug && stateSlug !== 'all') {
      whereClauses.push('COALESCE(s.slug, sf.slug) = ?');
      params.push(String(stateSlug).toLowerCase().trim());
    }

    const parsedDistrictId = districtId ? parseInt(districtId, 10) : null;
    if (Number.isInteger(parsedDistrictId) && parsedDistrictId > 0) {
      whereClauses.push('COALESCE(d.id, df.id) = ?');
      params.push(parsedDistrictId);
    }

    const parsedPlaceId = placeId ? parseInt(placeId, 10) : null;
    if (Number.isInteger(parsedPlaceId) && parsedPlaceId > 0) {
      whereClauses.push('tp.id = ?');
      params.push(parsedPlaceId);
    }

    const cleanEntityType =
      entityType && entityType !== 'all' ? String(entityType).trim().toLowerCase() : null;
    if (cleanEntityType && VALID_ENTITY_TYPES.has(cleanEntityType)) {
      whereClauses.push('ei.entity_type = ?');
      params.push(cleanEntityType);
    }

    const cleanRole =
      imageRole && imageRole !== 'all' ? String(imageRole).trim().toLowerCase() : null;
    if (cleanRole && VALID_ROLES.has(cleanRole)) {
      whereClauses.push('ei.image_role = ?');
      params.push(cleanRole);
    }

    const cleanSearch = search ? String(search).trim() : '';
    if (cleanSearch) {
      const pattern = `%${cleanSearch}%`;
      const maybeId = parseInt(cleanSearch, 10);
      if (Number.isInteger(maybeId) && String(maybeId) === cleanSearch) {
        whereClauses.push(
          '(i.id = ? OR i.title LIKE ? OR COALESCE(tp.name, d.name, s.name, df.name, sf.name, i.district, i.state) LIKE ? OR i.photographer_name LIKE ?)'
        );
        params.push(maybeId, pattern, pattern, pattern);
      } else {
        whereClauses.push(
          `(
            i.title LIKE ?
            OR i.photographer_name LIKE ?
            OR i.provider_name LIKE ?
            OR COALESCE(tp.name, '') LIKE ?
            OR COALESCE(d.name, df.name, i.district, '') LIKE ?
            OR COALESCE(s.name, sf.name, i.state, '') LIKE ?
          )`
        );
        params.push(pattern, pattern, pattern, pattern, pattern, pattern);
      }
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const joinSql = `
      FROM images i
      LEFT JOIN entity_images ei ON (i.id = ei.image_id AND ei.is_active = TRUE)
      LEFT JOIN tourist_places tp ON ei.place_id = tp.id
      LEFT JOIN districts d ON d.id = COALESCE(ei.district_id, tp.district_id)
      LEFT JOIN states s ON s.id = COALESCE(ei.state_id, d.state_id, tp.state_id)
      LEFT JOIN states sf ON (s.id IS NULL AND i.state IS NOT NULL AND sf.id = (SELECT MIN(id) FROM states WHERE LOWER(name) = LOWER(i.state)))
      LEFT JOIN districts df ON (d.id IS NULL AND sf.id IS NOT NULL AND i.district IS NOT NULL AND df.id = (SELECT MIN(id) FROM districts WHERE state_id = sf.id AND LOWER(name) = LOWER(i.district)))
    `;

    const countSql = `SELECT COUNT(*) AS total ${joinSql} ${whereSql}`;
    const [countRows] = await pool.query(countSql, params);
    const total = Number(countRows[0]?.total || 0);
    const totalPages = total === 0 ? 0 : Math.ceil(total / safeLimit);

    const dataSql = `
      SELECT
        i.*,
        ei.id AS entity_image_id,
        ei.entity_type,
        ei.state_id AS mapped_state_id,
        ei.district_id AS mapped_district_id,
        ei.place_id AS mapped_place_id,
        ei.image_role,
        ei.is_active,
        tp.name AS place_name,
        COALESCE(d.id, df.id) AS resolved_district_id,
        COALESCE(d.name, df.name, i.district) AS resolved_district_name,
        COALESCE(d.slug, df.slug) AS resolved_district_slug,
        COALESCE(s.id, sf.id) AS resolved_state_id,
        COALESCE(s.name, sf.name, i.state) AS resolved_state_name,
        COALESCE(s.slug, sf.slug) AS resolved_state_slug
      ${joinSql}
      ${whereSql}
      ORDER BY
        COALESCE(s.name, sf.name, i.state, 'ZZZ') ASC,
        COALESCE(d.name, df.name, i.district, 'ZZZ') ASC,
        CASE ei.entity_type
          WHEN 'state' THEN 0
          WHEN 'district' THEN 1
          WHEN 'tourist_place' THEN 2
          ELSE 3
        END ASC,
        ei.image_role = 'primary' DESC,
        i.id DESC
      LIMIT ? OFFSET ?
    `;

    const [rows] = await pool.query(dataSql, [...params, safeLimit, offset]);

    const seenRowKeys = new Set();
    const items = [];

    for (const row of rows) {
      const rowKey = row.entity_image_id ? `ei-${row.entity_image_id}` : `img-${row.id}`;
      if (seenRowKeys.has(rowKey)) continue;
      seenRowKeys.add(rowKey);

      const safeDisplayUrl =
        normalizeImageUrl(row.display_url, { allowRelative: true }) || CANONICAL_FALLBACK_IMAGE;
      const safeThumbUrl =
        normalizeImageUrl(row.thumbnail_url, { allowRelative: true }) || safeDisplayUrl;
      const safeSourceUrl = normalizeImageUrl(row.source_page_url, { allowRelative: false });
      const safeLicenseUrl = normalizeImageUrl(row.license_url, { allowRelative: false });

      const entityName =
        row.place_name ||
        row.resolved_district_name ||
        row.resolved_state_name ||
        row.district ||
        row.state ||
        'Unassigned Entity';

      const resolvedEntityType =
        row.entity_type || (row.district ? 'district' : row.state ? 'state' : 'unassigned');

      const resolvedEntityId =
        row.mapped_place_id || row.mapped_district_id || row.mapped_state_id || null;

      items.push({
        rowKey,
        id: row.id,
        imageId: row.id,
        entityImageId: row.entity_image_id || null,
        url: safeDisplayUrl,
        displayUrl: safeDisplayUrl,
        thumbnailUrl: safeThumbUrl,
        originalUrl: row.original_url || safeDisplayUrl,
        title: row.title || `${entityName} Photograph`,
        altText: row.alt_text || row.title || entityName,
        entityType: resolvedEntityType,
        entityId: resolvedEntityId,
        entityName,
        imageRole: row.image_role || 'unassigned',
        isActive: Boolean(row.is_active),
        stateId: row.resolved_state_id || null,
        stateName: row.resolved_state_name || null,
        stateSlug: row.resolved_state_slug || null,
        districtId: row.resolved_district_id || null,
        districtName: row.resolved_district_name || null,
        districtSlug: row.resolved_district_slug || null,
        placeId: row.mapped_place_id || null,
        placeName: row.place_name || null,
        provider: row.provider_name || 'wikimedia',
        providerImageId: row.provider_image_id || null,
        photographer: row.photographer_name || 'Wikimedia Contributor',
        license: row.license_name || 'Open License',
        licenseUrl: safeLicenseUrl,
        attribution:
          row.attribution_text ||
          buildAttributionText({
            photographer: row.photographer_name,
            license: row.license_name,
            provider: row.provider_name
          }),
        sourcePageUrl: safeSourceUrl,
        status: row.status,
        reviewStatus: row.review_status || null,
        qualityScore: row.quality_score ? Number(row.quality_score) : null,
        consecutiveFailures: Number(row.consecutive_failures || 0),
        lastVerifiedAt: row.last_verified_at || null,
        updatedAt: row.updated_at || null
      });
    }

    return {
      items,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages
      }
    };
  }
}

export default new ImageService();
