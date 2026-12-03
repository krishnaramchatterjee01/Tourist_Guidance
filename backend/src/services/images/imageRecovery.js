import { getPool } from '../../config/db.js';
import providerManager from './imageProviderManager.js';
import deduplicator from './imageDeduplicator.js';
import aiQualityAssessor from './aiQualityAssessor.js';
import { validateExternalImageUrl } from '../../utils/urlSecurity.js';

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_RETRY_DELAY_MS = 300;

const OTHER_INDIAN_STATES = [
  'andhra pradesh', 'arunachal pradesh', 'assam', 'bihar', 'chhattisgarh', 'goa',
  'gujarat', 'haryana', 'himachal pradesh', 'jharkhand', 'karnataka', 'kerala',
  'madhya pradesh', 'maharashtra', 'manipur', 'meghalaya', 'mizoram', 'nagaland',
  'odisha', 'punjab', 'rajasthan', 'sikkim', 'tamil nadu', 'telangana', 'tripura',
  'uttar pradesh', 'uttarakhand', 'west bengal', 'andaman and nicobar', 'chandigarh',
  'delhi', 'jammu and kashmir', 'ladakh', 'lakshadweep', 'puducherry'
];

export class ImageRecoveryService {
  constructor() {
    this.inFlightLocks = new Map();
  }

  getIdField(entityType) {
    if (entityType === 'state') return 'state_id';
    if (entityType === 'district') return 'district_id';
    if (entityType === 'tourist_place') return 'place_id';
    return null;
  }

  /**
   * Resolves verified geographic context for state, district, or tourist_place directly from DB.
   */
  async resolveEntityContext(conn, entityType, entityId) {
    if (entityType === 'state') {
      const [rows] = await conn.query(
        'SELECT id, name, slug, capital, region_type FROM states WHERE id = ? LIMIT 1',
        [entityId]
      );
      const s = rows[0];
      if (!s) return null;
      return {
        entityType: 'state',
        entityId: s.id,
        entityName: s.name,
        stateName: s.name,
        stateSlug: s.slug,
        districtName: null,
        capital: s.capital || null,
        regionType: s.region_type || 'state',
        country: 'India',
        role: 'primary',
        geographicConfidence: 'regional_landscape'
      };
    }

    if (entityType === 'district') {
      const [rows] = await conn.query(
        `SELECT d.id, d.name, d.slug, d.headquarters, d.known_for,
                s.id AS state_id, s.name AS state_name, s.slug AS state_slug, s.region_type
         FROM districts d
         INNER JOIN states s ON d.state_id = s.id
         WHERE d.id = ?
         LIMIT 1`,
        [entityId]
      );
      const d = rows[0];
      if (!d) return null;
      return {
        entityType: 'district',
        entityId: d.id,
        entityName: d.name,
        districtName: d.name,
        districtSlug: d.slug,
        headquarters: d.headquarters || null,
        knownFor: d.known_for || null,
        stateId: d.state_id,
        stateName: d.state_name,
        stateSlug: d.state_slug,
        regionType: d.region_type || 'state',
        country: 'India',
        role: 'primary',
        geographicConfidence: 'district_headquarters'
      };
    }

    if (entityType === 'tourist_place') {
      const [rows] = await conn.query(
        `SELECT p.id, p.name, p.slug, p.category, p.location,
                d.id AS district_id, d.name AS district_name,
                s.id AS state_id, s.name AS state_name, s.slug AS state_slug, s.region_type
         FROM tourist_places p
         LEFT JOIN districts d ON p.district_id = d.id
         LEFT JOIN states s ON COALESCE(p.state_id, d.state_id) = s.id
         WHERE p.id = ?
         LIMIT 1`,
        [entityId]
      );
      const p = rows[0];
      if (!p) return null;
      return {
        entityType: 'tourist_place',
        entityId: p.id,
        entityName: p.name,
        placeName: p.name,
        category: p.category || null,
        location: p.location || null,
        districtId: p.district_id || null,
        districtName: p.district_name || null,
        stateId: p.state_id || null,
        stateName: p.state_name || null,
        stateSlug: p.state_slug || null,
        regionType: p.region_type || 'state',
        country: 'India',
        role: 'primary',
        geographicConfidence: 'verified_monument'
      };
    }

    return null;
  }

  /**
   * Builds location-aware search queries derived exclusively from trusted DB context.
   */
  buildSearchQueries(context) {
    if (!context || !context.entityName) return [];
    const queries = [];

    if (context.entityType === 'state') {
      queries.push(`${context.entityName} India landscape`);
      if (context.capital) {
        queries.push(`${context.capital} ${context.entityName} India`);
      }
    } else if (context.entityType === 'district') {
      const scope = context.stateName ? `${context.stateName} India` : 'India';
      queries.push(`${context.entityName} ${scope}`);
      if (context.headquarters && context.headquarters.toLowerCase() !== context.entityName.toLowerCase()) {
        queries.push(`${context.headquarters} ${scope}`);
      }
    } else if (context.entityType === 'tourist_place') {
      const geoParts = [context.districtName, context.stateName, 'India'].filter(Boolean);
      queries.push(`${context.entityName} ${geoParts.join(' ')}`.trim());
      if (context.stateName) {
        queries.push(`${context.entityName} ${context.stateName}`);
      }
    }

    return Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean)));
  }

  /**
   * Evaluates a recovery candidate for SSRF safety, technical quality, and geographic evidence.
   * Ambiguous or low-evidence candidates are flagged for `manual_review` instead of auto-approval.
   */
  evaluateCandidateGeoEvidence(candidate, context, assessor = aiQualityAssessor) {
    const urlCheck = validateExternalImageUrl(candidate?.displayUrl);
    if (!urlCheck.valid) {
      return {
        accepted: false,
        requiresManualReview: false,
        reason: urlCheck.error
      };
    }

    const landmarkKeywords = [
      context.entityName,
      context.districtName,
      context.headquarters,
      context.stateName,
      context.location
    ].filter(Boolean);

    const assessment = assessor.assess(candidate, {
      stateName: context.stateName || context.entityName || '',
      regionType: context.regionType || 'state',
      role: context.role || 'primary',
      landmarkKeywords
    });

    if (!assessment.isEligible) {
      return {
        accepted: false,
        requiresManualReview: false,
        reason: assessment.rejectionReason || 'Ineligible candidate metadata'
      };
    }

    const hay = `${candidate.title || ''} ${candidate.description || ''} ${candidate.altText || ''} ${candidate.sourcePageUrl || ''}`.toLowerCase();
    const normEntity = (context.entityName || '').toLowerCase().trim();
    const normState = (context.stateName || '').toLowerCase().trim();
    const normDistrict = (context.districtName || '').toLowerCase().trim();

    // Reject candidates explicitly belonging to a different Indian State/UT
    if (normState) {
      for (const otherState of OTHER_INDIAN_STATES) {
        if (otherState === normState) continue;
        if (hay.includes(otherState) && !hay.includes(normState)) {
          return {
            accepted: false,
            requiresManualReview: false,
            reason: `Geographic conflict: candidate references '${otherState}' instead of '${context.stateName}'`
          };
        }
      }
    }

    const entityMatched = Boolean(normEntity && hay.includes(normEntity));
    const hasParentRegionConfirmation =
      context.entityType === 'state'
        ? Boolean(normState && hay.includes(normState) && (hay.includes('india') || assessment.scores.geo >= 20))
        : context.entityType === 'district'
          ? Boolean(normState && hay.includes(normState))
          : Boolean(
              (normState && hay.includes(normState)) ||
              (normDistrict && normDistrict !== normEntity && hay.includes(normDistrict))
            );

    const hasAttribution = Boolean(candidate.licenseName && candidate.photographerName);
    const widthOk = !candidate.width || Number(candidate.width) >= 400;

    if (entityMatched && hasParentRegionConfirmation && assessment.scores.geo >= 18 && hasAttribution && widthOk) {
      return {
        accepted: true,
        requiresManualReview: false,
        confidence: 'strong',
        assessment
      };
    }

    // Partial/ambiguous evidence (e.g. only entity name without parent state/district confirmation) routes to manual_review
    if ((entityMatched || hasParentRegionConfirmation) && widthOk) {
      return {
        accepted: false,
        requiresManualReview: true,
        confidence: 'ambiguous',
        reason: 'Insufficient multi-signal geographic evidence; routed to manual_review',
        assessment
      };
    }

    return {
      accepted: false,
      requiresManualReview: false,
      reason: 'Candidate does not match entity location context'
    };
  }

  /**
   * Executes provider search with bounded retry/backoff on transient failures.
   */
  async searchWithRetry(provider, query, { maxRetries = DEFAULT_MAX_RETRIES, delayFn } = {}) {
    const sleep = delayFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    let lastError = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const results = await provider.search(query);
        return Array.isArray(results) ? results : [];
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await sleep(DEFAULT_BASE_RETRY_DELAY_MS * Math.pow(2, attempt));
        }
      }
    }

    throw lastError || new Error('Provider search failed');
  }

  /**
   * Concurrency-safe recovery entrypoint per (entityType, entityId).
   */
  async recoverEntityImage(entityType, entityId, oldImageId, reason = 'Reported broken', options = {}) {
    const idField = this.getIdField(entityType);
    const parsedEntityId = parseInt(entityId, 10);
    if (!idField || !Number.isInteger(parsedEntityId) || parsedEntityId <= 0) {
      return { recovered: false, message: `Unsupported or invalid entity: ${entityType}#${entityId}` };
    }

    const lockKey = `${entityType}:${parsedEntityId}`;
    if (this.inFlightLocks.has(lockKey)) {
      return this.inFlightLocks.get(lockKey);
    }

    const runPromise = this._executeRecoverEntityImage(
      entityType,
      parsedEntityId,
      idField,
      oldImageId,
      reason,
      options
    ).finally(() => {
      this.inFlightLocks.delete(lockKey);
    });

    this.inFlightLocks.set(lockKey, runPromise);
    return runPromise;
  }

  async _executeRecoverEntityImage(entityType, entityId, idField, oldImageId, reason, options = {}) {
    const {
      dryRun = false,
      pool: injectedPool = null,
      providerManager: injectedProviderManager = null,
      deduplicator: injectedDeduplicator = null,
      assessor: injectedAssessor = null,
      delayFn = null
    } = options;

    const pool = injectedPool || getPool();
    if (!pool) return { recovered: false, message: 'Database connection offline' };

    const activeProviderManager = injectedProviderManager || providerManager;
    const activeDeduplicator = injectedDeduplicator || deduplicator;
    const activeAssessor = injectedAssessor || aiQualityAssessor;

    let context = null;
    let candidateBackup = null;
    let currentPrimary = null;

    // Phase 1: Short atomic read transaction to inspect entity context, primary, and verified backup
    const readConn = await pool.getConnection();
    try {
      await readConn.beginTransaction();

      context = await this.resolveEntityContext(readConn, entityType, entityId);
      if (!context || !context.entityName) {
        await readConn.rollback();
        return { recovered: false, message: 'Entity context not found' };
      }

      const [primaryRows] = await readConn.query(
        `SELECT ei.id, ei.image_id
         FROM entity_images ei
         WHERE ei.entity_type = ?
           AND ei.${idField} = ?
           AND ei.image_role = 'primary'
           AND ei.is_active = TRUE
         LIMIT 1
         FOR UPDATE`,
        [entityType, entityId]
      );
      currentPrimary = primaryRows[0] || null;

      // Guard against stale recovery triggers if primary was already replaced
      if (oldImageId && currentPrimary && Number(currentPrimary.image_id) !== Number(oldImageId)) {
        await readConn.rollback();
        return {
          recovered: false,
          skipped: true,
          message: 'Primary image has already been updated by another recovery process'
        };
      }

      const [backupRows] = await readConn.query(
        `SELECT ei.id, ei.image_id, i.display_url, i.provider_name
         FROM entity_images ei
         JOIN images i ON ei.image_id = i.id
         WHERE ei.entity_type = ?
           AND ei.${idField} = ?
           AND ei.image_role = 'backup'
           AND ei.is_active = TRUE
           AND i.status = 'verified'
           AND (? IS NULL OR ei.image_id != ?)
         ORDER BY ei.display_order ASC
         LIMIT 1`,
        [entityType, entityId, oldImageId || null, oldImageId || null]
      );
      candidateBackup = backupRows[0] || null;

      await readConn.commit();
    } catch (err) {
      await readConn.rollback().catch(() => {});
      return { recovered: false, error: err.message };
    } finally {
      readConn.release();
    }

    // Phase 2: Try promoting verified active backup outside DB locks
    if (candidateBackup) {
      const backupProvider = activeProviderManager.getProvider(candidateBackup.provider_name);
      const backupCheck = await backupProvider.verifyUrl(candidateBackup.display_url);

      if (backupCheck.isAccessible) {
        if (dryRun) {
          return {
            recovered: false,
            dryRun: true,
            plannedAction: 'promote_backup',
            context,
            newImageId: candidateBackup.image_id,
            displayUrl: candidateBackup.display_url
          };
        }

        const promoConn = await pool.getConnection();
        try {
          await promoConn.beginTransaction();

          const [lockedPrimary] = await promoConn.query(
            `SELECT id, image_id FROM entity_images
             WHERE entity_type = ? AND ${idField} = ? AND image_role = 'primary' AND is_active = TRUE
             FOR UPDATE`,
            [entityType, entityId]
          );

          if (oldImageId && lockedPrimary[0] && Number(lockedPrimary[0].image_id) !== Number(oldImageId)) {
            await promoConn.rollback();
            return { recovered: false, skipped: true, message: 'Concurrent primary update detected' };
          }

          // Deactivate broken primary cleanly rather than demoting broken image to backup
          await promoConn.query(
            `UPDATE entity_images SET is_active = FALSE
             WHERE entity_type = ? AND ${idField} = ? AND image_role = 'primary' AND is_active = TRUE`,
            [entityType, entityId]
          );

          if (oldImageId) {
            await promoConn.query(
              `UPDATE images SET status = 'replaced' WHERE id = ? AND status IN ('broken', 'temporarily_unavailable')`,
              [oldImageId]
            );
          }

          await promoConn.query(
            `UPDATE entity_images SET image_role = 'primary' WHERE id = ? AND is_active = TRUE`,
            [candidateBackup.id]
          );

          await promoConn.query(
            `INSERT INTO image_replacement_history (
              entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by
            ) VALUES (?, ?, ?, ?, ?, 'auto_backup_promoter')`,
            [entityType, entityId, oldImageId || lockedPrimary[0]?.image_id || null, candidateBackup.image_id, `Promoted backup: ${reason}`]
          );

          await promoConn.commit();
          return {
            recovered: true,
            promotedBackup: true,
            context,
            newImageId: candidateBackup.image_id,
            displayUrl: candidateBackup.display_url
          };
        } catch (err) {
          await promoConn.rollback().catch(() => {});
          return { recovered: false, error: err.message };
        } finally {
          promoConn.release();
        }
      }
    }

    // Phase 3: Location-aware provider search outside DB locks
    const provider = activeProviderManager.getProvider('wikimedia');
    const searchQueries = this.buildSearchQueries(context);

    let strongCandidate = null;
    let ambiguousCandidate = null;

    for (const query of searchQueries) {
      let candidates = [];
      try {
        candidates = await this.searchWithRetry(provider, query, { delayFn });
      } catch (searchErr) {
        continue;
      }

      for (const cand of candidates) {
        const isDupe =
          entityType === 'district'
            ? await activeDeduplicator.isDuplicatePrimaryDistrictImage(
                cand.displayUrl,
                cand.providerImageId,
                entityId
              )
            : false;
        if (isDupe) continue;

        const geoEval = this.evaluateCandidateGeoEvidence(cand, context, activeAssessor);
        if (!geoEval.accepted && !geoEval.requiresManualReview) continue;

        const check = await provider.verifyUrl(cand.displayUrl);
        if (!check.isAccessible) continue;

        if (geoEval.accepted) {
          strongCandidate = { candidate: cand, evaluation: geoEval };
          break;
        }
        if (geoEval.requiresManualReview && !ambiguousCandidate) {
          ambiguousCandidate = { candidate: cand, evaluation: geoEval };
        }
      }

      if (strongCandidate) break;
    }

    if (dryRun) {
      return {
        recovered: false,
        dryRun: true,
        context,
        searchQueries,
        plannedAction: strongCandidate
          ? 'replace_primary'
          : ambiguousCandidate
            ? 'manual_review'
            : 'none',
        selectedCandidate: strongCandidate?.candidate || ambiguousCandidate?.candidate || null
      };
    }

    // Phase 4A: Persist ambiguous candidate under manual_review without overwriting active primary
    if (!strongCandidate && ambiguousCandidate) {
      const cand = ambiguousCandidate.candidate;
      const reviewConn = await pool.getConnection();
      try {
        await reviewConn.beginTransaction();
        const [insertRes] = await reviewConn.query(
          `INSERT INTO images (
            provider_name, provider_image_id, original_url, display_url, thumbnail_url,
            source_page_url, title, description, alt_text, photographer_name,
            license_name, license_url, attribution_text, width, height, format,
            country, state, district, geographic_confidence, geographic_evidence,
            status, review_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual_review', 'pending_review')`,
          [
            cand.providerName || 'wikimedia',
            cand.providerImageId,
            cand.originalUrl,
            cand.displayUrl,
            cand.thumbnailUrl,
            cand.sourcePageUrl,
            cand.title,
            cand.description,
            cand.altText,
            cand.photographerName,
            cand.licenseName,
            cand.licenseUrl,
            cand.attributionText,
            cand.width || null,
            cand.height || null,
            cand.format || null,
            context.country,
            context.stateName || null,
            context.districtName || null,
            context.geographicConfidence,
            ambiguousCandidate.evaluation.reason
          ]
        );
        await reviewConn.commit();
        return {
          recovered: false,
          queuedForManualReview: true,
          status: 'manual_review',
          reviewStatus: 'pending_review',
          candidateImageId: insertRes.insertId,
          context,
          searchQueries
        };
      } catch (err) {
        await reviewConn.rollback().catch(() => {});
        return { recovered: false, error: err.message };
      } finally {
        reviewConn.release();
      }
    }

    if (!strongCandidate) {
      return {
        recovered: false,
        message: 'No verified geographically accurate replacement found',
        context,
        searchQueries
      };
    }

    // Phase 4B: Commit validated geographic replacement atomically
    const cand = strongCandidate.candidate;
    const writeConn = await pool.getConnection();
    try {
      await writeConn.beginTransaction();

      const [lockedPrimary] = await writeConn.query(
        `SELECT id, image_id FROM entity_images
         WHERE entity_type = ? AND ${idField} = ? AND image_role = 'primary' AND is_active = TRUE
         FOR UPDATE`,
        [entityType, entityId]
      );

      if (oldImageId && lockedPrimary[0] && Number(lockedPrimary[0].image_id) !== Number(oldImageId)) {
        await writeConn.rollback();
        return {
          recovered: false,
          skipped: true,
          message: 'Concurrent recovery already replaced this primary image'
        };
      }

      const [insertRes] = await writeConn.query(
        `INSERT INTO images (
          provider_name, provider_image_id, original_url, display_url, thumbnail_url,
          source_page_url, title, description, alt_text, photographer_name,
          license_name, license_url, attribution_text, width, height, format,
          country, state, district, geographic_confidence, geographic_evidence,
          status, review_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', 'auto_approved')`,
        [
          cand.providerName || 'wikimedia',
          cand.providerImageId,
          cand.originalUrl,
          cand.displayUrl,
          cand.thumbnailUrl,
          cand.sourcePageUrl,
          cand.title,
          cand.description,
          cand.altText,
          cand.photographerName,
          cand.licenseName,
          cand.licenseUrl,
          cand.attributionText,
          cand.width || null,
          cand.height || null,
          cand.format || null,
          context.country,
          context.stateName || null,
          context.districtName || null,
          context.geographicConfidence,
          `Matched ${context.entityName}${context.stateName ? ` (${context.stateName})` : ''}`
        ]
      );

      const newImageId = insertRes.insertId;

      await writeConn.query(
        `UPDATE entity_images SET is_active = FALSE
         WHERE entity_type = ? AND ${idField} = ? AND image_role = 'primary' AND is_active = TRUE`,
        [entityType, entityId]
      );

      if (oldImageId) {
        await writeConn.query(
          `UPDATE images SET status = 'replaced' WHERE id = ? AND status IN ('broken', 'temporarily_unavailable')`,
          [oldImageId]
        );
      }

      await writeConn.query(
        `INSERT INTO entity_images (
          entity_type, ${idField}, image_id, image_role, is_active
        ) VALUES (?, ?, ?, 'primary', TRUE)`,
        [entityType, entityId, newImageId]
      );

      await writeConn.query(
        `INSERT INTO image_replacement_history (
          entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by
        ) VALUES (?, ?, ?, ?, ?, 'auto_provider_search')`,
        [
          entityType,
          entityId,
          oldImageId || lockedPrimary[0]?.image_id || null,
          newImageId,
          `Self-healed (${context.stateName || context.entityName}): ${reason}`
        ]
      );

      await writeConn.commit();
      return {
        recovered: true,
        replacementFound: true,
        newImageId,
        displayUrl: cand.displayUrl,
        context,
        searchQueries
      };
    } catch (err) {
      await writeConn.rollback().catch(() => {});
      return { recovered: false, error: err.message };
    } finally {
      writeConn.release();
    }
  }
}

export default new ImageRecoveryService();
