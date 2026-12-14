import crypto from 'node:crypto';
import { getCimsServicePool } from '../../config/db.js';
import providerManager from './imageProviderManager.js';
import deduplicator from './imageDeduplicator.js';
import aiQualityAssessor from './aiQualityAssessor.js';
import { validateExternalImageUrl } from '../../utils/urlSecurity.js';
import {
  resolveEntityOutboxScope,
  enqueueCimsOutboxInTransaction,
  finalizeCimsPostCommit
} from '../../cache/cimsInvalidation.js';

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
        role: 'primary'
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
        role: 'primary'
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
        role: 'primary'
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
        geographicConfidence: 'unverified',
        reason: assessment.rejectionReason || 'Ineligible candidate metadata'
      };
    }

    const hay = `${candidate.title || ''} ${candidate.description || ''} ${candidate.altText || ''} ${candidate.sourcePageUrl || ''}`.toLowerCase();
    const normEntity = (context.entityName || '').toLowerCase().trim();
    const normState = (context.stateName || '').toLowerCase().trim();
    const normDistrict = (context.districtName || '').toLowerCase().trim();
    const normCapital = (context.capital || '').toLowerCase().trim();
    const normHeadquarters = (context.headquarters || '').toLowerCase().trim();

    // Reject candidates explicitly belonging to a different Indian State/UT
    if (normState) {
      for (const otherState of OTHER_INDIAN_STATES) {
        if (otherState === normState) continue;
        if (hay.includes(otherState) && !hay.includes(normState)) {
          return {
            accepted: false,
            requiresManualReview: false,
            geographicConfidence: 'unverified',
            reason: `Geographic conflict: candidate references '${otherState}' instead of '${context.stateName}'`
          };
        }
      }
    }

    const entityMatched = Boolean(normEntity && hay.includes(normEntity));
    const stateMatched = Boolean(normState && hay.includes(normState));
    const districtMatched = Boolean(normDistrict && hay.includes(normDistrict));
    const capitalMatched = Boolean(normCapital && hay.includes(normCapital));
    const headquartersMatched = Boolean(normHeadquarters && hay.includes(normHeadquarters));
    const hasCoordinates =
      candidate.latitude !== undefined &&
      candidate.latitude !== null &&
      candidate.longitude !== undefined &&
      candidate.longitude !== null &&
      Number.isFinite(Number(candidate.latitude)) &&
      Number.isFinite(Number(candidate.longitude));
    const hasLandmarkEvidence =
      /\b(temple|fort|mahal|palace|monument|memorial|stupa|tomb|museum|masjid|mosque|church|basilica|cave|waterfall|gateway|ghat|sanctuary|national park|lake|dam|observatory|minar)\b/i.test(
        hay
      );
    const hasRegionalEvidence =
      /\b(landscape|scenery|panorama|valley|backwaters|hills|countryside|skyline|aerial|vista|coast|tourism|heritage|india)\b/i.test(
        hay
      );

    const hasParentRegionConfirmation =
      context.entityType === 'state'
        ? Boolean(stateMatched && (hay.includes('india') || hasRegionalEvidence || capitalMatched || assessment.scores.geo >= 20))
        : context.entityType === 'district'
          ? Boolean(stateMatched)
          : Boolean(stateMatched || (normDistrict && normDistrict !== normEntity && districtMatched));

    // Derive geographicConfidence strictly from observed metadata signals in candidate
    let geographicConfidence = 'unverified';
    if (
      (context.entityType === 'tourist_place' && entityMatched && hasParentRegionConfirmation) ||
      (hasParentRegionConfirmation &&
        (entityMatched || districtMatched || capitalMatched) &&
        ((hasLandmarkEvidence && assessment.scores.geo >= 20) || (hasCoordinates && assessment.scores.geo >= 18)))
    ) {
      geographicConfidence = 'verified_monument';
    } else if (
      (context.entityType === 'district' && (entityMatched || headquartersMatched) && stateMatched) ||
      (context.entityType === 'tourist_place' && districtMatched && stateMatched) ||
      (context.entityType === 'state' && stateMatched && capitalMatched)
    ) {
      geographicConfidence = 'district_headquarters';
    } else if (stateMatched && (hasRegionalEvidence || assessment.scores.geo >= 18)) {
      geographicConfidence = 'regional_landscape';
    }

    const hasAttribution = Boolean(candidate.licenseName && candidate.photographerName);
    const widthOk = !candidate.width || Number(candidate.width) >= 400;

    if (
      entityMatched &&
      hasParentRegionConfirmation &&
      geographicConfidence !== 'unverified' &&
      assessment.scores.geo >= 18 &&
      hasAttribution &&
      widthOk
    ) {
      return {
        accepted: true,
        requiresManualReview: false,
        confidence: 'strong',
        geographicConfidence,
        assessment
      };
    }

    // Partial/ambiguous evidence (e.g. only entity name or only region without full match) routes to manual_review
    if ((entityMatched || hasParentRegionConfirmation || geographicConfidence !== 'unverified') && widthOk) {
      return {
        accepted: false,
        requiresManualReview: true,
        confidence: 'ambiguous',
        geographicConfidence,
        reason: `Insufficient multi-signal geographic evidence (${geographicConfidence}); routed to manual_review`,
        assessment
      };
    }

    return {
      accepted: false,
      requiresManualReview: false,
      geographicConfidence: 'unverified',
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
      delayFn = null,
      operationId = null,
      afterMutationHook = null,
      beforeOutboxHook = null,
      commitHook = null,
      afterCommitHook = null,
      handoffDir = undefined,
      maxAttempts = undefined,
      baseBackoffMs = undefined,
      maxBackoffMs = undefined
    } = options;

    const pool = injectedPool || getCimsServicePool();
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
        `SELECT ei.id, ei.image_id, i.is_locked AS primary_is_locked
         FROM entity_images ei
         LEFT JOIN images i ON ei.image_id = i.id
         WHERE ei.entity_type = ?
           AND ei.${idField} = ?
           AND ei.image_role = 'primary'
           AND ei.is_active = TRUE
         LIMIT 1
         FOR UPDATE`,
        [entityType, entityId]
      );
      currentPrimary = primaryRows[0] || null;

      if (currentPrimary?.primary_is_locked) {
        await readConn.rollback();
        return {
          recovered: false,
          skipped: true,
          locked: true,
          message: 'Active primary image is locked and cannot be automatically replaced'
        };
      }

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
        `SELECT ei.id, ei.image_id, i.display_url, i.provider_name, i.geographic_confidence
         FROM entity_images ei
         JOIN images i ON ei.image_id = i.id
         WHERE ei.entity_type = ?
           AND ei.${idField} = ?
           AND ei.image_role = 'backup'
           AND ei.is_active = TRUE
           AND i.status = 'verified'
           AND i.review_status IN ('auto_approved', 'manual_approved')
           AND i.is_locked = FALSE
           AND i.geographic_confidence IN ('verified_monument', 'district_headquarters', 'regional_landscape')
           AND (? != 'tourist_place' OR i.geographic_confidence != 'regional_landscape')
           AND (? IS NULL OR ei.image_id != ?)
         ORDER BY ei.display_order ASC
         LIMIT 1`,
        [entityType, entityId, entityType, oldImageId || null, oldImageId || null]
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
            `SELECT ei.id, ei.image_id, i.is_locked AS primary_is_locked
             FROM entity_images ei
             LEFT JOIN images i ON ei.image_id = i.id
             WHERE ei.entity_type = ? AND ei.${idField} = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE
             FOR UPDATE`,
            [entityType, entityId]
          );

          if (lockedPrimary[0]?.primary_is_locked) {
            await promoConn.rollback();
            return {
              recovered: false,
              skipped: true,
              locked: true,
              message: 'Active primary image is locked and cannot be automatically replaced'
            };
          }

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

          const resolvedOldImageId = oldImageId || lockedPrimary[0]?.image_id || null;
          if (resolvedOldImageId) {
            await promoConn.query(
              `INSERT INTO image_replacement_history (
                entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by
              ) VALUES (?, ?, ?, ?, ?, 'auto_backup_promoter')`,
              [entityType, entityId, resolvedOldImageId, candidateBackup.image_id, `Promoted backup: ${reason}`]
            );
          }

          const { tags, scopes } = await resolveEntityOutboxScope(promoConn, entityType, entityId);
          const resolvedOpId = operationId || `cims-promote:${entityType}:${entityId}:${crypto.randomUUID()}`;
          const outboxRes = await enqueueCimsOutboxInTransaction(promoConn, scopes, {
            operationId: resolvedOpId,
            operationType: 'cims_mutation',
            planHashPrefix: 'cims-promote',
            afterMutationHook,
            beforeOutboxHook
          });

          try {
            if (typeof commitHook === 'function') {
              await commitHook(promoConn);
            } else {
              await promoConn.commit();
            }
          } catch (commitErr) {
            commitErr.code = commitErr.code || 'COMMIT_OUTCOME_AMBIGUOUS';
            commitErr.ambiguousCommit = true;
            commitErr.operationId = outboxRes.operationIds?.[0] || outboxRes.baseOperationId || resolvedOpId;
            commitErr.targetDatabase = outboxRes.targetDatabase;
            throw commitErr;
          }

          var promoCommittedMeta = {
            tags,
            outboxRes
          };
        } catch (err) {
          if (!err?.ambiguousCommit) {
            await promoConn.rollback().catch(() => {});
          }
          return {
            recovered: false,
            error: err.message,
            ...(err?.ambiguousCommit ? {
              ambiguousCommit: true,
              code: err.code || 'COMMIT_OUTCOME_AMBIGUOUS',
              operationId: err.operationId,
              targetDatabase: err.targetDatabase
            } : {})
          };
        } finally {
          promoConn.release();
        }

        const promoDelivery = await finalizeCimsPostCommit(pool, {
          tags: promoCommittedMeta.tags,
          pendingRows: promoCommittedMeta.outboxRes.pendingRows,
          handoffDir,
          maxAttempts,
          baseBackoffMs,
          maxBackoffMs,
          afterCommitHook
        });

        return {
          recovered: true,
          promotedBackup: true,
          geographicConfidence: candidateBackup.geographic_confidence || null,
          context,
          newImageId: candidateBackup.image_id,
          displayUrl: candidateBackup.display_url,
          operationId: promoCommittedMeta.outboxRes.operationIds?.[0] || promoCommittedMeta.outboxRes.baseOperationId,
          outboxCommitted: promoCommittedMeta.outboxRes.pendingRows.length > 0,
          invalidationDelivery: promoDelivery
        };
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
                entityId,
                { pool }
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
        geographicConfidence:
          strongCandidate?.evaluation?.geographicConfidence ||
          ambiguousCandidate?.evaluation?.geographicConfidence ||
          'unverified',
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
      const computedConfidence = ambiguousCandidate.evaluation.geographicConfidence || 'unverified';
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
            computedConfidence,
            ambiguousCandidate.evaluation.reason
          ]
        );
        await reviewConn.commit();
        return {
          recovered: false,
          queuedForManualReview: true,
          status: 'manual_review',
          reviewStatus: 'pending_review',
          geographicConfidence: computedConfidence,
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
    const computedConfidence = strongCandidate.evaluation.geographicConfidence || 'unverified';
    const writeConn = await pool.getConnection();
    try {
      await writeConn.beginTransaction();

      const [lockedPrimary] = await writeConn.query(
        `SELECT ei.id, ei.image_id, i.is_locked AS primary_is_locked
         FROM entity_images ei
         LEFT JOIN images i ON ei.image_id = i.id
         WHERE ei.entity_type = ? AND ei.${idField} = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE
         FOR UPDATE`,
        [entityType, entityId]
      );

      if (lockedPrimary[0]?.primary_is_locked) {
        await writeConn.rollback();
        return {
          recovered: false,
          skipped: true,
          locked: true,
          message: 'Active primary image is locked and cannot be automatically replaced'
        };
      }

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
          computedConfidence,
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

      const resolvedOldImageId = oldImageId || lockedPrimary[0]?.image_id || null;
      if (resolvedOldImageId) {
        await writeConn.query(
          `INSERT INTO image_replacement_history (
            entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by
          ) VALUES (?, ?, ?, ?, ?, 'auto_provider_search')`,
          [
            entityType,
            entityId,
            resolvedOldImageId,
            newImageId,
            `Self-healed (${context.stateName || context.entityName}): ${reason}`
          ]
        );
      }

      const { tags, scopes } = await resolveEntityOutboxScope(writeConn, entityType, entityId);
      const resolvedOpId = operationId || `cims-replace:${entityType}:${entityId}:${crypto.randomUUID()}`;
      const outboxRes = await enqueueCimsOutboxInTransaction(writeConn, scopes, {
        operationId: resolvedOpId,
        operationType: 'cims_mutation',
        planHashPrefix: 'cims-replace',
        afterMutationHook,
        beforeOutboxHook
      });

      try {
        if (typeof commitHook === 'function') {
          await commitHook(writeConn);
        } else {
          await writeConn.commit();
        }
      } catch (commitErr) {
        commitErr.code = commitErr.code || 'COMMIT_OUTCOME_AMBIGUOUS';
        commitErr.ambiguousCommit = true;
        commitErr.operationId = outboxRes.operationIds?.[0] || outboxRes.baseOperationId || resolvedOpId;
        commitErr.targetDatabase = outboxRes.targetDatabase;
        throw commitErr;
      }

      var writeCommittedMeta = {
        tags,
        outboxRes,
        newImageId
      };
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await writeConn.rollback().catch(() => {});
      }
      return {
        recovered: false,
        error: err.message,
        ...(err?.ambiguousCommit ? {
          ambiguousCommit: true,
          code: err.code || 'COMMIT_OUTCOME_AMBIGUOUS',
          operationId: err.operationId,
          targetDatabase: err.targetDatabase
        } : {})
      };
    } finally {
      writeConn.release();
    }

    const writeDelivery = await finalizeCimsPostCommit(pool, {
      tags: writeCommittedMeta.tags,
      pendingRows: writeCommittedMeta.outboxRes.pendingRows,
      handoffDir,
      maxAttempts,
      baseBackoffMs,
      maxBackoffMs,
      afterCommitHook
    });

    return {
      recovered: true,
      replacementFound: true,
      newImageId: writeCommittedMeta.newImageId,
      geographicConfidence: computedConfidence,
      displayUrl: cand.displayUrl,
      context,
      searchQueries,
      operationId: writeCommittedMeta.outboxRes.operationIds?.[0] || writeCommittedMeta.outboxRes.baseOperationId,
      outboxCommitted: writeCommittedMeta.outboxRes.pendingRows.length > 0,
      invalidationDelivery: writeDelivery
    };
  }
}

export default new ImageRecoveryService();
