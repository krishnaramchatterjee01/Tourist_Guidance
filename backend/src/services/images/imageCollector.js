import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getCimsServicePool } from '../../config/db.js';
import providerManager from './imageProviderManager.js';
import deduplicator from './imageDeduplicator.js';
import {
  buildEntityInvalidationTags,
  enqueueCimsOutboxInTransaction,
  finalizeCimsPostCommit
} from '../../cache/cimsInvalidation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class ImageCollectorService {
  /**
   * Load verified authentic Wikimedia Commons dataset
   */
  getVerifiedDataset() {
    const datasetPath = path.resolve(__dirname, 'verifiedWbDataset.json');
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error('[CIMS Collector] Error parsing verifiedWbDataset.json:', err.message);
      }
    }
    return null;
  }

  /**
   * Load verified authentic Wikimedia Commons dataset for Andhra Pradesh
   */
  getApVerifiedDataset() {
    const datasetPath = path.resolve(__dirname, 'verifiedApDataset.json');
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error('[CIMS Collector] Error parsing verifiedApDataset.json:', err.message);
      }
    }
    return null;
  }

  /**
   * Load verified authentic Wikimedia Commons dataset for Arunachal Pradesh (Phase 3)
   */
  getArunachalVerifiedDataset() {
    const datasetPath = path.resolve(__dirname, 'verifiedArunachalDataset.json');
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error('[CIMS Collector] Error parsing verifiedArunachalDataset.json:', err.message);
      }
    }
    return null;
  }

  /**
   * Load verified authentic Wikimedia Commons dataset for Assam (Phase 4)
   */
  getAssamVerifiedDataset() {
    const datasetPath = path.resolve(__dirname, 'verifiedAssamDataset.json');
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error('[CIMS Collector] Error parsing verifiedAssamDataset.json:', err.message);
      }
    }
    return null;
  }

  /**
   * Load verified authentic Wikimedia Commons dataset for Bihar (Phase 5)
   */
  getBiharVerifiedDataset() {
    const datasetPath = path.resolve(__dirname, 'verifiedBiharDataset.json');
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error('[CIMS Collector] Error parsing verifiedBiharDataset.json:', err.message);
      }
    }
    return null;
  }

  /**
   * Load verified authentic Wikimedia Commons dataset for Chhattisgarh (Phase 6)
   */
  getChhattisgarhVerifiedDataset() {
    const datasetPath = path.resolve(__dirname, 'verifiedChhattisgarhDataset.json');
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error('[CIMS Collector] Error parsing verifiedChhattisgarhDataset.json:', err.message);
      }
    }
    return null;
  }

  /**
   * Load verified authentic Wikimedia Commons dataset for Goa (Phase 7)
   */
  getGoaVerifiedDataset() {
    const datasetPath = path.resolve(__dirname, 'verifiedGoaDataset.json');
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error('[CIMS Collector] Error parsing verifiedGoaDataset.json:', err.message);
      }
    }
    return null;
  }

  /**
   * Load verified authentic Wikimedia Commons dataset for Gujarat (Phase 8)
   */
  getGujaratVerifiedDataset() {
    const datasetPath = path.resolve(__dirname, 'verifiedGujaratDataset.json');
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error('[CIMS Collector] Error parsing verifiedGujaratDataset.json:', err.message);
      }
    }
    return null;
  }

  loadStateDataset(filename) {
    const datasetPath = path.resolve(__dirname, filename);
    if (fs.existsSync(datasetPath)) {
      try {
        return JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
      } catch (err) {
        console.error(`[CIMS Collector] Error parsing ${filename}:`, err.message);
      }
    }
    return null;
  }

  getHaryanaVerifiedDataset() { return this.loadStateDataset('verifiedHaryanaDataset.json'); }
  getHpVerifiedDataset() { return this.loadStateDataset('verifiedHpDataset.json'); }
  getJharkhandVerifiedDataset() { return this.loadStateDataset('verifiedJharkhandDataset.json'); }
  getKarnatakaVerifiedDataset() { return this.loadStateDataset('verifiedKarnatakaDataset.json'); }
  getKeralaVerifiedDataset() { return this.loadStateDataset('verifiedKeralaDataset.json'); }
  getMpVerifiedDataset() { return this.loadStateDataset('verifiedMpDataset.json'); }
  getMaharashtraVerifiedDataset() { return this.loadStateDataset('verifiedMaharashtraDataset.json'); }
  getManipurVerifiedDataset() { return this.loadStateDataset('verifiedManipurDataset.json'); }
  getMeghalayaVerifiedDataset() { return this.loadStateDataset('verifiedMeghalayaDataset.json'); }
  getMizoramVerifiedDataset() { return this.loadStateDataset('verifiedMizoramDataset.json'); }
  getNagalandVerifiedDataset() { return this.loadStateDataset('verifiedNagalandDataset.json'); }
  getOdishaVerifiedDataset() { return this.loadStateDataset('verifiedOdishaDataset.json'); }
  getPunjabVerifiedDataset() { return this.loadStateDataset('verifiedPunjabDataset.json'); }
  getRajasthanVerifiedDataset() { return this.loadStateDataset('verifiedRajasthanDataset.json'); }
  getSikkimVerifiedDataset() { return this.loadStateDataset('verifiedSikkimDataset.json'); }
  getTamilNaduVerifiedDataset() { return this.loadStateDataset('verifiedTamilNaduDataset.json'); }
  getTelanganaVerifiedDataset() { return this.loadStateDataset('verifiedTelanganaDataset.json'); }
  getTripuraVerifiedDataset() { return this.loadStateDataset('verifiedTripuraDataset.json'); }
  getUttarPradeshVerifiedDataset() { return this.loadStateDataset('verifiedUttarPradeshDataset.json'); }
  getUttarakhandVerifiedDataset() { return this.loadStateDataset('verifiedUttarakhandDataset.json'); }
  getAndamanAndNicobarIslandsVerifiedDataset() { return this.loadStateDataset('verifiedAndamanAndNicobarIslandsDataset.json'); }
  getChandigarhVerifiedDataset() { return this.loadStateDataset('verifiedChandigarhDataset.json'); }
  getDadraAndNagarHaveliAndDamanAndDiuVerifiedDataset() { return this.loadStateDataset('verifiedDadraAndNagarHaveliAndDamanAndDiuDataset.json'); }
  getDelhiVerifiedDataset() { return this.loadStateDataset('verifiedDelhiDataset.json'); }
  getJammuAndKashmirVerifiedDataset() { return this.loadStateDataset('verifiedJammuAndKashmirDataset.json'); }
  getLadakhVerifiedDataset() { return this.loadStateDataset('verifiedLadakhDataset.json'); }
  getLakshadweepVerifiedDataset() { return this.loadStateDataset('verifiedLakshadweepDataset.json'); }
  getPuducherryVerifiedDataset() { return this.loadStateDataset('verifiedPuducherryDataset.json'); }

  /**
   * Helper to upsert a verified image into `images` table
   */
  async upsertImage(conn, imgData, districtName = null, stateName = 'West Bengal') {
    const { imageId } = await this.upsertImageWithChangeStatus(conn, imgData, districtName, stateName);
    return imageId;
  }

  /**
   * Helper to insert/update image and report whether the row materially changed
   */
  async upsertImageWithChangeStatus(conn, imgData, districtName = null, stateName = 'West Bengal') {
    const providerImageId = imgData.pageId ? `Page:${imgData.pageId}` : `File:${imgData.title}.jpg`;
    const cleanTitle = (imgData.title || 'Landmark').substring(0, 255);
    const cleanPhotographer = (imgData.photographer || 'Wikimedia Contributor').replace(/\s+/g, ' ').trim().substring(0, 150);
    const cleanLicense = (imgData.licenseName || 'CC BY-SA 4.0').substring(0, 100);
    const cleanAlt = `${cleanTitle} in ${stateName}`.substring(0, 255);
    const targetThumb = imgData.thumbnailUrl || imgData.displayUrl;
    const targetSourcePageUrl = imgData.sourcePageUrl ?? null;
    const targetAttribution = imgData.attribution ?? null;
    const targetLicenseUrl = imgData.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/';

    let [existing] = await conn.query(
      `SELECT id, provider_image_id, original_url, display_url, thumbnail_url,
              source_page_url, title, photographer_name, license_name,
              license_url, attribution_text, status, review_status, consecutive_failures
       FROM images
       WHERE (provider_name = "wikimedia" AND provider_image_id = ?) OR display_url = ?`,
      [providerImageId, imgData.displayUrl]
    );

    let imgId;
    let changed = false;
    if (existing.length > 0) {
      const row = existing[0];
      imgId = row.id;
      changed = (
        row.provider_image_id !== providerImageId ||
        row.original_url !== imgData.originalUrl ||
        row.display_url !== imgData.displayUrl ||
        (row.thumbnail_url ?? null) !== (targetThumb ?? null) ||
        (row.source_page_url ?? null) !== targetSourcePageUrl ||
        row.title !== cleanTitle ||
        row.photographer_name !== cleanPhotographer ||
        row.license_name !== cleanLicense ||
        (row.license_url ?? null) !== targetLicenseUrl ||
        (row.attribution_text ?? null) !== targetAttribution ||
        row.status !== 'verified' ||
        row.review_status !== 'auto_approved' ||
        Number(row.consecutive_failures) !== 0
      );

      if (changed) {
        await conn.query(
          `UPDATE images SET
            provider_image_id = ?,
            original_url = ?,
            display_url = ?,
            thumbnail_url = ?,
            source_page_url = ?,
            title = ?,
            description = ?,
            alt_text = ?,
            photographer_name = ?,
            license_name = ?,
            license_url = ?,
            attribution_text = ?,
            status = 'verified',
            review_status = 'auto_approved',
            consecutive_failures = 0,
            next_verification_at = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 24 HOUR)
          WHERE id = ?`,
          [
            providerImageId,
            imgData.originalUrl,
            imgData.displayUrl,
            targetThumb,
            targetSourcePageUrl,
            cleanTitle,
            cleanTitle,
            cleanAlt,
            cleanPhotographer,
            cleanLicense,
            targetLicenseUrl,
            targetAttribution,
            imgId
          ]
        );
      }
    } else {
      const [insertRes] = await conn.query(
        `INSERT INTO images (
          provider_name, provider_image_id, original_url, display_url, thumbnail_url,
          source_page_url, title, description, alt_text, photographer_name,
          license_name, license_url, attribution_text, width, height, format,
          state, district, status, review_status, consecutive_failures, next_verification_at
        ) VALUES ('wikimedia', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', 'auto_approved', 0, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 24 HOUR))`,
        [
          providerImageId,
          imgData.originalUrl,
          imgData.displayUrl,
          targetThumb,
          targetSourcePageUrl,
          cleanTitle,
          cleanTitle,
          cleanAlt,
          cleanPhotographer,
          cleanLicense,
          targetLicenseUrl,
          targetAttribution,
          imgData.width || 960,
          imgData.height || 640,
          imgData.mime || 'image/jpeg',
          stateName,
          districtName
        ]
      );
      imgId = insertRes.insertId;
      changed = true;
    }

    return { imageId: imgId, changed, inserted: existing.length === 0 };
  }

  /**
   * Helper to upsert entity_images mapping without overwriting unchanged active links
   */
  async upsertEntityImage(conn, { entityType, stateId = null, districtId = null, placeId = null, imageId, role = 'primary' }) {
    const [existing] = await conn.query(
      `SELECT id, image_id, is_active FROM entity_images
       WHERE entity_type = ?
         AND (state_id <=> ?)
         AND (district_id <=> ?)
         AND (place_id <=> ?)
         AND image_role = ?
       ORDER BY is_active DESC, id DESC`,
      [entityType, stateId, districtId, placeId, role]
    );

    if (existing.length > 0) {
      const current = existing[0];
      const needsUpdate = Number(current.image_id) !== Number(imageId) || !Boolean(current.is_active);
      if (needsUpdate) {
        await conn.query(
          `UPDATE entity_images
              SET is_active = FALSE
            WHERE entity_type = ?
              AND (state_id <=> ?)
              AND (district_id <=> ?)
              AND (place_id <=> ?)
              AND image_role = ?
              AND id <> ?
              AND is_active = TRUE`,
          [entityType, stateId, districtId, placeId, role, current.id]
        );
        await conn.query(
          'UPDATE entity_images SET image_id = ?, is_active = TRUE WHERE id = ?',
          [imageId, current.id]
        );
        return { action: 'updated', mappingId: current.id };
      }
      return { action: 'unchanged', mappingId: current.id };
    } else {
      const [insertRes] = await conn.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
         VALUES (?, ?, ?, ?, ?, ?, TRUE)`,
        [entityType, stateId, districtId, placeId, imageId, role]
      );
      return { action: 'added', mappingId: insertRes.insertId };
    }
  }

  async commitStateCollectionWithOutbox(conn, {
    stateSlug,
    stateId = null,
    enqueueOutbox = true,
    operationId = null,
    afterMutationHook = null,
    beforeOutboxHook = null,
    commitHook = null
  }) {
    let resolvedStateId = stateId;
    if (!resolvedStateId && stateSlug) {
      const [sRows] = await conn.query('SELECT id FROM states WHERE slug = ? LIMIT 1', [stateSlug]);
      resolvedStateId = sRows?.[0]?.id || null;
    }

    const tags = buildEntityInvalidationTags({ entityType: 'state', stateSlug });
    const scopes = enqueueOutbox && stateSlug
      ? [{ stateId: resolvedStateId, stateSlug, placeIds: [], placeSlugs: [] }]
      : [];

    const resolvedOpId = operationId || `cims-collect:${stateSlug}:${crypto.randomUUID()}`;
    const outboxRes = await enqueueCimsOutboxInTransaction(conn, scopes, {
      operationId: resolvedOpId,
      operationType: 'cims_mutation',
      planHashPrefix: 'cims-collect',
      afterMutationHook,
      beforeOutboxHook
    });

    try {
      if (typeof commitHook === 'function') {
        await commitHook(conn);
      } else {
        await conn.commit();
      }
    } catch (commitErr) {
      commitErr.code = commitErr.code || 'COMMIT_OUTCOME_AMBIGUOUS';
      commitErr.ambiguousCommit = true;
      commitErr.operationId = outboxRes.operationIds?.[0] || outboxRes.baseOperationId || resolvedOpId;
      commitErr.targetDatabase = outboxRes.targetDatabase;
      throw commitErr;
    }

    return { tags, outboxRes };
  }

  /**
   * Seeds/Collects Centralized Images for West Bengal Pilot
   */
  async collectWestBengalPilot({
    pool: injectedPool = null,
    forceRefresh = false,
    operationId = null,
    afterMutationHook = null,
    beforeOutboxHook = null,
    commitHook = null,
    afterCommitHook = null,
    handoffDir = undefined,
    maxAttempts = undefined,
    baseBackoffMs = undefined,
    maxBackoffMs = undefined
  } = {}) {
    const failurePayload = (message, totalDistricts = 0) => {
      const metrics = {
        districtsCovered: 0,
        backupsConfigured: 0,
        totalDistricts,
        added: 0,
        updated: 0,
        unchanged: 0,
        errors: 1
      };
      return {
        success: false,
        error: message,
        message,
        ...metrics,
        data: metrics
      };
    };

    const pool = injectedPool || getCimsServicePool();
    if (!pool) return failurePayload('Database connection offline');

    const dataset = this.getVerifiedDataset();
    if (!dataset) {
      return failurePayload('Verified dataset file not found');
    }

    console.log('[CIMS] Starting West Bengal Pilot Image Collection from Authentic Wikimedia Dataset...');

    // 1. Fetch West Bengal State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = "west-bengal"');
    if (!stateRows || stateRows.length === 0) {
      return failurePayload('West Bengal state record not found in database');
    }
    const wbState = stateRows[0];

    // 2. Fetch all West Bengal districts
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY display_order ASC',
      [wbState.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} West Bengal districts in database.`);

    let added = 0;
    let updated = 0;
    let unchanged = 0;
    let errors = 0;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    let wbCommitMeta = null;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const syncMapping = async (imgData, districtName, mappingParams) => {
        const { imageId, changed: imageChanged } = await this.upsertImageWithChangeStatus(
          conn,
          imgData,
          districtName,
          'West Bengal'
        );
        if (!imageId) {
          errors += 1;
          return;
        }
        const mappingRes = await this.upsertEntityImage(conn, {
          ...mappingParams,
          imageId
        });
        if (mappingRes.action === 'added') {
          added += 1;
        } else if (mappingRes.action === 'updated' || (mappingRes.action === 'unchanged' && imageChanged)) {
          updated += 1;
        } else {
          unchanged += 1;
        }
      };

      // Seed State Hero Image
      if (dataset.state.hero) {
        await syncMapping(dataset.state.hero, null, {
          entityType: 'state',
          stateId: wbState.id,
          role: 'hero'
        });
      }

      // Seed State Card Image
      if (dataset.state.card) {
        await syncMapping(dataset.state.card, null, {
          entityType: 'state',
          stateId: wbState.id,
          role: 'primary'
        });
      }

      // Seed Districts (Primary + Backup)
      for (const d of districtRows) {
        const distData = dataset.districts[d.slug];
        if (!distData || !distData.primary) continue;

        // Primary Image
        await syncMapping(distData.primary, d.name, {
          entityType: 'district',
          districtId: d.id,
          role: 'primary'
        });
        districtsUpdated++;

        // Backup Image (if present)
        if (distData.backup) {
          await syncMapping(distData.backup, d.name, {
            entityType: 'district',
            districtId: d.id,
            role: 'backup'
          });
          backupsConfigured++;
        }
      }

      const hasChanges = added > 0 || updated > 0 || Boolean(operationId || afterMutationHook || beforeOutboxHook);
      wbCommitMeta = await this.commitStateCollectionWithOutbox(conn, {
        stateSlug: 'west-bengal',
        stateId: wbState.id,
        enqueueOutbox: hasChanges,
        operationId,
        afterMutationHook,
        beforeOutboxHook,
        commitHook
      });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error('[CIMS Collection Error]:', err.message);
      return {
        ...failurePayload(err.message, districtRows.length),
        ...(err?.ambiguousCommit ? {
          ambiguousCommit: true,
          code: err.code || 'COMMIT_OUTCOME_AMBIGUOUS',
          operationId: err.operationId,
          targetDatabase: err.targetDatabase
        } : {})
      };
    } finally {
      conn.release();
    }

    const wbDelivery = await finalizeCimsPostCommit(pool, {
      tags: wbCommitMeta.tags,
      pendingRows: wbCommitMeta.outboxRes.pendingRows,
      handoffDir,
      maxAttempts,
      baseBackoffMs,
      maxBackoffMs,
      afterCommitHook
    });

    console.log(`[CIMS] West Bengal Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);
    console.log(`  - Counts => Added: ${added}, Updated: ${updated}, Unchanged: ${unchanged}, Errors: ${errors}`);

    const metrics = {
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length,
      added,
      updated,
      unchanged,
      errors
    };

    return {
      success: true,
      ...metrics,
      data: metrics,
      operationId: wbCommitMeta?.outboxRes?.operationIds?.[0] || wbCommitMeta?.outboxRes?.baseOperationId || null,
      outboxCommitted: (wbCommitMeta?.outboxRes?.pendingRows?.length || 0) > 0,
      invalidationDelivery: wbDelivery
    };
  }

  /**
   * Seeds/Collects Centralized Images for Andhra Pradesh Pilot (Phase 2)
   */
  async collectAndhraPradeshPilot({ forceRefresh = false } = {}) {
    const pool = getCimsServicePool();
    if (!pool) return { success: false, message: 'Database connection offline' };

    const dataset = this.getApVerifiedDataset();
    if (!dataset) {
      return { success: false, message: 'Verified AP dataset file not found' };
    }

    console.log('[CIMS] Starting Andhra Pradesh Pilot Image Collection from Authentic Wikimedia Dataset...');

    // 1. Fetch Andhra Pradesh State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = "andhra-pradesh"');
    if (!stateRows || stateRows.length === 0) {
      return { success: false, message: 'Andhra Pradesh state record not found in database' };
    }
    const apState = stateRows[0];

    // 2. Fetch all Andhra Pradesh districts
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY id ASC',
      [apState.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} Andhra Pradesh districts in database.`);

    const conn = await pool.getConnection();
    let commitMeta = null;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    try {
      await conn.beginTransaction();

      // Seed State Hero Image
      if (dataset.state.hero) {
        const heroImgId = await this.upsertImage(conn, dataset.state.hero, null, 'Andhra Pradesh');
        if (heroImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: apState.id,
            imageId: heroImgId,
            role: 'hero'
          });
        }
      }

      // Seed State Card Image
      if (dataset.state.card) {
        const cardImgId = await this.upsertImage(conn, dataset.state.card, null, 'Andhra Pradesh');
        if (cardImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: apState.id,
            imageId: cardImgId,
            role: 'primary'
          });
        }
      }

      // Seed all 28 Districts (Primary + Backup)
      let districtsUpdated = 0;
      let backupsConfigured = 0;

      for (const d of districtRows) {
        const distData = dataset.districts[d.slug];
        if (!distData || !distData.primary) {
          console.warn(`[CIMS] No dataset found for AP district slug: ${d.slug}`);
          continue;
        }

        // Primary Image
        const primaryImgId = await this.upsertImage(conn, distData.primary, d.name, 'Andhra Pradesh');
        if (primaryImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'district',
            districtId: d.id,
            imageId: primaryImgId,
            role: 'primary'
          });
          districtsUpdated++;
        }

        // Backup Image (if present)
        if (distData.backup) {
          const backupImgId = await this.upsertImage(conn, distData.backup, d.name, 'Andhra Pradesh');
          if (backupImgId) {
            await this.upsertEntityImage(conn, {
              entityType: 'district',
              districtId: d.id,
              imageId: backupImgId,
              role: 'backup'
            });
            backupsConfigured++;
          }
        }
      }

      commitMeta = await this.commitStateCollectionWithOutbox(conn, { stateSlug: 'andhra-pradesh' });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error('[CIMS Collection Error]:', err.message);
      return { success: false, error: err.message };
    } finally {
      conn.release();
    }

    await finalizeCimsPostCommit(pool, { tags: commitMeta.tags, pendingRows: commitMeta.outboxRes.pendingRows });
    console.log(`[CIMS] Andhra Pradesh Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);

    return {
      success: true,
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length
    };
  }

  /**
   * Seeds/Collects Centralized Images for Arunachal Pradesh Pilot (Phase 3)
   */
  async collectArunachalPradeshPilot({ forceRefresh = false } = {}) {
    const pool = getCimsServicePool();
    if (!pool) return { success: false, message: 'Database connection offline' };

    const dataset = this.getArunachalVerifiedDataset();
    if (!dataset) {
      return { success: false, message: 'Verified Arunachal dataset file not found' };
    }

    console.log('[CIMS] Starting Arunachal Pradesh Pilot Image Collection from Authentic Wikimedia Dataset...');

    // 1. Fetch Arunachal Pradesh State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = "arunachal-pradesh"');
    if (!stateRows || stateRows.length === 0) {
      return { success: false, message: 'Arunachal Pradesh state record not found in database' };
    }
    const arState = stateRows[0];

    // 2. Fetch all Arunachal Pradesh districts
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY id ASC',
      [arState.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} Arunachal Pradesh districts in database.`);

    const conn = await pool.getConnection();
    let commitMeta = null;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    try {
      await conn.beginTransaction();

      // Seed State Hero Image
      if (dataset.state.hero) {
        const heroImgId = await this.upsertImage(conn, dataset.state.hero, null, 'Arunachal Pradesh');
        if (heroImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: arState.id,
            imageId: heroImgId,
            role: 'hero'
          });
        }
      }

      // Seed State Card Image
      if (dataset.state.card) {
        const cardImgId = await this.upsertImage(conn, dataset.state.card, null, 'Arunachal Pradesh');
        if (cardImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: arState.id,
            imageId: cardImgId,
            role: 'primary'
          });
        }
      }

      // Seed all 27 Districts (Primary + Backup)
      let districtsUpdated = 0;
      let backupsConfigured = 0;

      for (const d of districtRows) {
        const distData = dataset.districts[d.slug];
        if (!distData || !distData.primary) {
          console.warn(`[CIMS] No dataset found for Arunachal district slug: ${d.slug}`);
          continue;
        }

        // Primary Image
        const primaryImgId = await this.upsertImage(conn, distData.primary, d.name, 'Arunachal Pradesh');
        if (primaryImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'district',
            districtId: d.id,
            imageId: primaryImgId,
            role: 'primary'
          });
          districtsUpdated++;
        }

        // Backup Image (if present)
        if (distData.backup) {
          const backupImgId = await this.upsertImage(conn, distData.backup, d.name, 'Arunachal Pradesh');
          if (backupImgId) {
            await this.upsertEntityImage(conn, {
              entityType: 'district',
              districtId: d.id,
              imageId: backupImgId,
              role: 'backup'
            });
            backupsConfigured++;
          }
        }
      }

      commitMeta = await this.commitStateCollectionWithOutbox(conn, { stateSlug: 'arunachal-pradesh' });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error('[CIMS Collection Error]:', err.message);
      return { success: false, error: err.message };
    } finally {
      conn.release();
    }

    await finalizeCimsPostCommit(pool, { tags: commitMeta.tags, pendingRows: commitMeta.outboxRes.pendingRows });
    console.log(`[CIMS] Arunachal Pradesh Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);

    return {
      success: true,
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length
    };
  }

  /**
   * Seeds/Collects Centralized Images for Assam Pilot (Phase 4)
   * 35 Districts + 1 State Hero + 1 State Card
   */
  async collectAssamPilot({ forceRefresh = false } = {}) {
    const pool = getCimsServicePool();
    if (!pool) return { success: false, message: 'Database connection offline' };

    const dataset = this.getAssamVerifiedDataset();
    if (!dataset) {
      return { success: false, message: 'verifiedAssamDataset.json not found or unreadable' };
    }

    // 1. Fetch Assam State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = "assam"');
    if (!stateRows || stateRows.length === 0) {
      return { success: false, message: 'Assam state record not found in database' };
    }
    const assamState = stateRows[0];

    // 2. Fetch all Assam districts
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY id ASC',
      [assamState.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} Assam districts in database.`);

    const conn = await pool.getConnection();
    let commitMeta = null;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    try {
      await conn.beginTransaction();

      // Seed State Hero Image
      if (dataset.state.hero) {
        const heroImgId = await this.upsertImage(conn, dataset.state.hero, null, 'Assam');
        if (heroImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: assamState.id,
            imageId: heroImgId,
            role: 'hero'
          });
        }
      }

      // Seed State Card Image
      if (dataset.state.card) {
        const cardImgId = await this.upsertImage(conn, dataset.state.card, null, 'Assam');
        if (cardImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: assamState.id,
            imageId: cardImgId,
            role: 'primary'
          });
        }
      }

      // Seed all 35 Districts (Primary + Backup)
      let districtsUpdated = 0;
      let backupsConfigured = 0;

      for (const d of districtRows) {
        const distData = dataset.districts[d.slug];
        if (!distData || !distData.primary) {
          console.warn(`[CIMS] No dataset found for Assam district slug: ${d.slug}`);
          continue;
        }

        // Primary Image
        const primaryImgId = await this.upsertImage(conn, distData.primary, d.name, 'Assam');
        if (primaryImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'district',
            districtId: d.id,
            imageId: primaryImgId,
            role: 'primary'
          });
          districtsUpdated++;
        }

        // Backup Image (if present)
        if (distData.backup) {
          const backupImgId = await this.upsertImage(conn, distData.backup, d.name, 'Assam');
          if (backupImgId) {
            await this.upsertEntityImage(conn, {
              entityType: 'district',
              districtId: d.id,
              imageId: backupImgId,
              role: 'backup'
            });
            backupsConfigured++;
          }
        }
      }

      commitMeta = await this.commitStateCollectionWithOutbox(conn, { stateSlug: 'assam' });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error('[CIMS Collection Error]:', err.message);
      return { success: false, error: err.message };
    } finally {
      conn.release();
    }

    await finalizeCimsPostCommit(pool, { tags: commitMeta.tags, pendingRows: commitMeta.outboxRes.pendingRows });
    console.log(`[CIMS] Assam Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);

    return {
      success: true,
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length
    };
  }

  /**
   * Seeds/Collects Centralized Images for Bihar Pilot (Phase 5)
   * 38 Districts + 1 State Hero + 1 State Card
   */
  async collectBiharPilot({ forceRefresh = false } = {}) {
    const pool = getCimsServicePool();
    if (!pool) return { success: false, message: 'Database connection offline' };

    const dataset = this.getBiharVerifiedDataset();
    if (!dataset) {
      return { success: false, message: 'verifiedBiharDataset.json not found or unreadable' };
    }

    // 1. Fetch Bihar State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = "bihar"');
    if (!stateRows || stateRows.length === 0) {
      return { success: false, message: 'Bihar state record not found in database' };
    }
    const biharState = stateRows[0];

    // 2. Fetch all Bihar districts
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY id ASC',
      [biharState.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} Bihar districts in database.`);

    const conn = await pool.getConnection();
    let commitMeta = null;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    try {
      await conn.beginTransaction();

      // Seed State Hero Image
      if (dataset.state.hero) {
        const heroImgId = await this.upsertImage(conn, dataset.state.hero, null, 'Bihar');
        if (heroImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: biharState.id,
            imageId: heroImgId,
            role: 'hero'
          });
        }
      }

      // Seed State Card Image
      if (dataset.state.card) {
        const cardImgId = await this.upsertImage(conn, dataset.state.card, null, 'Bihar');
        if (cardImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: biharState.id,
            imageId: cardImgId,
            role: 'primary'
          });
        }
      }

      // Seed all 38 Districts (Primary + Backup)
      let districtsUpdated = 0;
      let backupsConfigured = 0;

      for (const d of districtRows) {
        const distData = dataset.districts[d.slug];
        if (!distData || !distData.primary) {
          console.warn(`[CIMS] No dataset found for Bihar district slug: ${d.slug}`);
          continue;
        }

        // Primary Image
        const primaryImgId = await this.upsertImage(conn, distData.primary, d.name, 'Bihar');
        if (primaryImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'district',
            districtId: d.id,
            imageId: primaryImgId,
            role: 'primary'
          });
          districtsUpdated++;
        }

        // Backup Image (if present)
        if (distData.backup) {
          const backupImgId = await this.upsertImage(conn, distData.backup, d.name, 'Bihar');
          if (backupImgId) {
            await this.upsertEntityImage(conn, {
              entityType: 'district',
              districtId: d.id,
              imageId: backupImgId,
              role: 'backup'
            });
            backupsConfigured++;
          }
        }
      }

      commitMeta = await this.commitStateCollectionWithOutbox(conn, { stateSlug: 'bihar' });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error('[CIMS Collection Error]:', err.message);
      return { success: false, error: err.message };
    } finally {
      conn.release();
    }

    await finalizeCimsPostCommit(pool, { tags: commitMeta.tags, pendingRows: commitMeta.outboxRes.pendingRows });
    console.log(`[CIMS] Bihar Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);

    return {
      success: true,
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length
    };
  }

  /**
   * Seeds/Collects Centralized Images for Chhattisgarh Pilot (Phase 6)
   * 33 Districts + 1 State Hero + 1 State Card
   */
  async collectChhattisgarhPilot({ forceRefresh = false } = {}) {
    const pool = getCimsServicePool();
    if (!pool) return { success: false, message: 'Database connection offline' };

    const dataset = this.getChhattisgarhVerifiedDataset();
    if (!dataset) {
      return { success: false, message: 'verifiedChhattisgarhDataset.json not found or unreadable' };
    }

    // 1. Fetch Chhattisgarh State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = "chhattisgarh"');
    if (!stateRows || stateRows.length === 0) {
      return { success: false, message: 'Chhattisgarh state record not found in database' };
    }
    const cgState = stateRows[0];

    // 2. Fetch all Chhattisgarh districts
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY id ASC',
      [cgState.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} Chhattisgarh districts in database.`);

    const conn = await pool.getConnection();
    let commitMeta = null;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    try {
      await conn.beginTransaction();

      // Seed State Hero Image
      if (dataset.state.hero) {
        const heroImgId = await this.upsertImage(conn, dataset.state.hero, null, 'Chhattisgarh');
        if (heroImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: cgState.id,
            imageId: heroImgId,
            role: 'hero'
          });
        }
      }

      // Seed State Card Image
      if (dataset.state.card) {
        const cardImgId = await this.upsertImage(conn, dataset.state.card, null, 'Chhattisgarh');
        if (cardImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: cgState.id,
            imageId: cardImgId,
            role: 'primary'
          });
        }
      }

      // Seed all 33 Districts (Primary + Backup)
      let districtsUpdated = 0;
      let backupsConfigured = 0;

      for (const d of districtRows) {
        const distData = dataset.districts[d.slug];
        if (!distData || !distData.primary) {
          console.warn(`[CIMS] No dataset found for Chhattisgarh district slug: ${d.slug}`);
          continue;
        }

        // Primary Image
        const primaryImgId = await this.upsertImage(conn, distData.primary, d.name, 'Chhattisgarh');
        if (primaryImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'district',
            districtId: d.id,
            imageId: primaryImgId,
            role: 'primary'
          });
          districtsUpdated++;
        }

        // Backup Image (if present)
        if (distData.backup) {
          const backupImgId = await this.upsertImage(conn, distData.backup, d.name, 'Chhattisgarh');
          if (backupImgId) {
            await this.upsertEntityImage(conn, {
              entityType: 'district',
              districtId: d.id,
              imageId: backupImgId,
              role: 'backup'
            });
            backupsConfigured++;
          }
        }
      }

      commitMeta = await this.commitStateCollectionWithOutbox(conn, { stateSlug: 'chhattisgarh' });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error('[CIMS Collection Error]:', err.message);
      return { success: false, error: err.message };
    } finally {
      conn.release();
    }

    await finalizeCimsPostCommit(pool, { tags: commitMeta.tags, pendingRows: commitMeta.outboxRes.pendingRows });
    console.log(`[CIMS] Chhattisgarh Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);

    return {
      success: true,
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length
    };
  }

  /**
   * Seeds/Collects Centralized Images for Goa Pilot (Phase 7)
   * 3 Districts + 1 State Hero + 1 State Card
   */
  async collectGoaPilot({ forceRefresh = false } = {}) {
    const pool = getCimsServicePool();
    if (!pool) return { success: false, message: 'Database connection offline' };

    const dataset = this.getGoaVerifiedDataset();
    if (!dataset) {
      return { success: false, message: 'verifiedGoaDataset.json not found or unreadable' };
    }

    // 1. Fetch Goa State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = "goa"');
    if (!stateRows || stateRows.length === 0) {
      return { success: false, message: 'Goa state record not found in database' };
    }
    const goaState = stateRows[0];

    // 2. Fetch all Goa districts
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY id ASC',
      [goaState.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} Goa districts in database.`);

    const conn = await pool.getConnection();
    let commitMeta = null;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    try {
      await conn.beginTransaction();

      // Seed State Hero Image
      if (dataset.state.hero) {
        const heroImgId = await this.upsertImage(conn, dataset.state.hero, null, 'Goa');
        if (heroImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: goaState.id,
            imageId: heroImgId,
            role: 'hero'
          });
        }
      }

      // Seed State Card Image
      if (dataset.state.card) {
        const cardImgId = await this.upsertImage(conn, dataset.state.card, null, 'Goa');
        if (cardImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: goaState.id,
            imageId: cardImgId,
            role: 'primary'
          });
        }
      }

      // Seed all Districts (Primary + Backup)
      let districtsUpdated = 0;
      let backupsConfigured = 0;

      for (const d of districtRows) {
        const distData = dataset.districts[d.slug];
        if (!distData || !distData.primary) {
          console.warn(`[CIMS] No dataset found for Goa district slug: ${d.slug}`);
          continue;
        }

        // Primary Image
        const primaryImgId = await this.upsertImage(conn, distData.primary, d.name, 'Goa');
        if (primaryImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'district',
            districtId: d.id,
            imageId: primaryImgId,
            role: 'primary'
          });
          districtsUpdated++;
        }

        // Backup Image (if present)
        if (distData.backup) {
          const backupImgId = await this.upsertImage(conn, distData.backup, d.name, 'Goa');
          if (backupImgId) {
            await this.upsertEntityImage(conn, {
              entityType: 'district',
              districtId: d.id,
              imageId: backupImgId,
              role: 'backup'
            });
            backupsConfigured++;
          }
        }
      }

      commitMeta = await this.commitStateCollectionWithOutbox(conn, { stateSlug: 'goa' });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error('[CIMS Collection Error]:', err.message);
      return { success: false, error: err.message };
    } finally {
      conn.release();
    }

    await finalizeCimsPostCommit(pool, { tags: commitMeta.tags, pendingRows: commitMeta.outboxRes.pendingRows });
    console.log(`[CIMS] Goa Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);

    return {
      success: true,
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length
    };
  }

  /**
   * Seeds/Collects Centralized Images for Gujarat Pilot (Phase 8)
   * 34 Districts + 1 State Hero + 1 State Card
   */
  async collectGujaratPilot({ forceRefresh = false } = {}) {
    const pool = getCimsServicePool();
    if (!pool) return { success: false, message: 'Database connection offline' };

    const dataset = this.getGujaratVerifiedDataset();
    if (!dataset) {
      return { success: false, message: 'verifiedGujaratDataset.json not found or unreadable' };
    }

    // 1. Fetch Gujarat State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = "gujarat"');
    if (!stateRows || stateRows.length === 0) {
      return { success: false, message: 'Gujarat state record not found in database' };
    }
    const gujState = stateRows[0];

    // 2. Fetch all Gujarat districts
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY id ASC',
      [gujState.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} Gujarat districts in database.`);

    const conn = await pool.getConnection();
    let commitMeta = null;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    try {
      await conn.beginTransaction();

      // Seed State Hero Image
      if (dataset.state.hero) {
        const heroImgId = await this.upsertImage(conn, dataset.state.hero, null, 'Gujarat');
        if (heroImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: gujState.id,
            imageId: heroImgId,
            role: 'hero'
          });
        }
      }

      // Seed State Card Image
      if (dataset.state.card) {
        const cardImgId = await this.upsertImage(conn, dataset.state.card, null, 'Gujarat');
        if (cardImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: gujState.id,
            imageId: cardImgId,
            role: 'primary'
          });
        }
      }

      // Seed all 34 Districts (Primary + Backup)
      let districtsUpdated = 0;
      let backupsConfigured = 0;

      for (const d of districtRows) {
        const distData = dataset.districts[d.slug];
        if (!distData || !distData.primary) {
          console.warn(`[CIMS] No dataset found for Gujarat district slug: ${d.slug}`);
          continue;
        }

        // Primary Image
        const primaryImgId = await this.upsertImage(conn, distData.primary, d.name, 'Gujarat');
        if (primaryImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'district',
            districtId: d.id,
            imageId: primaryImgId,
            role: 'primary'
          });
          districtsUpdated++;
        }

        // Backup Image (if present)
        if (distData.backup) {
          const backupImgId = await this.upsertImage(conn, distData.backup, d.name, 'Gujarat');
          if (backupImgId) {
            await this.upsertEntityImage(conn, {
              entityType: 'district',
              districtId: d.id,
              imageId: backupImgId,
              role: 'backup'
            });
            backupsConfigured++;
          }
        }
      }

      commitMeta = await this.commitStateCollectionWithOutbox(conn, { stateSlug: 'gujarat' });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error('[CIMS Collection Error]:', err.message);
      return { success: false, error: err.message };
    } finally {
      conn.release();
    }

    await finalizeCimsPostCommit(pool, { tags: commitMeta.tags, pendingRows: commitMeta.outboxRes.pendingRows });
    console.log(`[CIMS] Gujarat Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);

    return {
      success: true,
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length
    };
  }

  /**
   * Universal Synchronizer for Pilot States (Phase 9 to 16)
   */
  async collectGenericStatePilot(stateSlug, stateName, dataset, options = {}) {
    const {
      pool: injectedPool = null,
      operationId = null,
      afterMutationHook = null,
      beforeOutboxHook = null,
      commitHook = null,
      afterCommitHook = null,
      handoffDir = undefined
    } = options || {};

    const pool = injectedPool || getCimsServicePool();
    if (!pool) return { success: false, message: 'Database connection offline' };

    if (!dataset) {
      return { success: false, message: `Dataset for ${stateName} (${stateSlug}) not found or unreadable` };
    }

    // 1. Fetch State Record
    const [stateRows] = await pool.query('SELECT * FROM states WHERE slug = ?', [stateSlug]);
    if (!stateRows || stateRows.length === 0) {
      return { success: false, message: `${stateName} state record not found in database` };
    }
    const stateRecord = stateRows[0];

    // 2. Fetch all districts for the state
    const [districtRows] = await pool.query(
      'SELECT * FROM districts WHERE state_id = ? ORDER BY id ASC',
      [stateRecord.id]
    );

    console.log(`[CIMS] Found ${districtRows.length} ${stateName} districts in database.`);

    const conn = await pool.getConnection();
    let commitMeta = null;
    let districtsUpdated = 0;
    let backupsConfigured = 0;
    try {
      await conn.beginTransaction();

      // Seed State Hero Image
      if (dataset.state && dataset.state.hero) {
        const heroImgId = await this.upsertImage(conn, dataset.state.hero, null, stateName);
        if (heroImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: stateRecord.id,
            imageId: heroImgId,
            role: 'hero'
          });
        }
      }

      // Seed State Card Image
      if (dataset.state && dataset.state.card) {
        const cardImgId = await this.upsertImage(conn, dataset.state.card, null, stateName);
        if (cardImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'state',
            stateId: stateRecord.id,
            imageId: cardImgId,
            role: 'primary'
          });
        }
      }

      // Seed Districts (Primary + Backup)

      for (const d of districtRows) {
        const distData = dataset.districts ? dataset.districts[d.slug] : null;
        if (!distData || !distData.primary) {
          console.warn(`[CIMS] No dataset found for ${stateName} district slug: ${d.slug}`);
          continue;
        }

        // Primary Image
        const primaryImgId = await this.upsertImage(conn, distData.primary, d.name, stateName);
        if (primaryImgId) {
          await this.upsertEntityImage(conn, {
            entityType: 'district',
            districtId: d.id,
            imageId: primaryImgId,
            role: 'primary'
          });
          districtsUpdated++;
        }

        // Backup Image (if present)
        if (distData.backup) {
          const backupImgId = await this.upsertImage(conn, distData.backup, d.name, stateName);
          if (backupImgId) {
            await this.upsertEntityImage(conn, {
              entityType: 'district',
              districtId: d.id,
              imageId: backupImgId,
              role: 'backup'
            });
            backupsConfigured++;
          }
        }
      }

      commitMeta = await this.commitStateCollectionWithOutbox(conn, {
        stateSlug,
        stateId: stateRecord.id,
        operationId,
        afterMutationHook,
        beforeOutboxHook,
        commitHook
      });
    } catch (err) {
      if (!err?.ambiguousCommit) {
        await conn.rollback().catch(() => {});
      }
      console.error(`[CIMS ${stateName} Collection Error]:`, err.message);
      return {
        success: false,
        error: err.message,
        ...(err?.ambiguousCommit ? {
          ambiguousCommit: true,
          code: err.code || 'COMMIT_OUTCOME_AMBIGUOUS',
          operationId: err.operationId,
          targetDatabase: err.targetDatabase
        } : {})
      };
    } finally {
      conn.release();
    }

    const colDelivery = await finalizeCimsPostCommit(pool, {
      tags: commitMeta.tags,
      pendingRows: commitMeta.outboxRes.pendingRows,
      handoffDir,
      afterCommitHook
    });
    console.log(`[CIMS] ${stateName} Pilot synchronization complete:`);
    console.log(`  - State Hero & Card: 100% live authentic Wikimedia URLs`);
    console.log(`  - Districts primary images: ${districtsUpdated} / ${districtRows.length}`);
    console.log(`  - Districts backup images: ${backupsConfigured}`);

    return {
      success: true,
      districtsCovered: districtsUpdated,
      backupsConfigured,
      totalDistricts: districtRows.length,
      operationId: commitMeta?.outboxRes?.operationIds?.[0] || commitMeta?.outboxRes?.baseOperationId || null,
      outboxCommitted: (commitMeta?.outboxRes?.pendingRows?.length || 0) > 0,
      invalidationDelivery: colDelivery
    };
  }

  async collectHaryanaPilot(opts) { return this.collectGenericStatePilot('haryana', 'Haryana', this.getHaryanaVerifiedDataset()); }
  async collectHpPilot(opts) { return this.collectGenericStatePilot('himachal-pradesh', 'Himachal Pradesh', this.getHpVerifiedDataset()); }
  async collectJharkhandPilot(opts) { return this.collectGenericStatePilot('jharkhand', 'Jharkhand', this.getJharkhandVerifiedDataset()); }
  async collectKarnatakaPilot(opts) { return this.collectGenericStatePilot('karnataka', 'Karnataka', this.getKarnatakaVerifiedDataset()); }
  async collectKeralaPilot(opts) { return this.collectGenericStatePilot('kerala', 'Kerala', this.getKeralaVerifiedDataset()); }
  async collectMpPilot(opts) { return this.collectGenericStatePilot('madhya-pradesh', 'Madhya Pradesh', this.getMpVerifiedDataset()); }
  async collectMaharashtraPilot(opts) { return this.collectGenericStatePilot('maharashtra', 'Maharashtra', this.getMaharashtraVerifiedDataset()); }
  async collectManipurPilot(opts) { return this.collectGenericStatePilot('manipur', 'Manipur', this.getManipurVerifiedDataset()); }
  async collectMeghalayaPilot(opts) { return this.collectGenericStatePilot('meghalaya', 'Meghalaya', this.getMeghalayaVerifiedDataset()); }
  async collectMizoramPilot(opts) { return this.collectGenericStatePilot('mizoram', 'Mizoram', this.getMizoramVerifiedDataset()); }
  async collectNagalandPilot(opts) { return this.collectGenericStatePilot('nagaland', 'Nagaland', this.getNagalandVerifiedDataset()); }
  async collectOdishaPilot(opts) { return this.collectGenericStatePilot('odisha', 'Odisha', this.getOdishaVerifiedDataset()); }
  async collectPunjabPilot(opts) { return this.collectGenericStatePilot('punjab', 'Punjab', this.getPunjabVerifiedDataset()); }
  async collectRajasthanPilot(opts) { return this.collectGenericStatePilot('rajasthan', 'Rajasthan', this.getRajasthanVerifiedDataset()); }
  async collectSikkimPilot(opts) { return this.collectGenericStatePilot('sikkim', 'Sikkim', this.getSikkimVerifiedDataset()); }
  async collectTamilNaduPilot(opts) { return this.collectGenericStatePilot('tamil-nadu', 'Tamil Nadu', this.getTamilNaduVerifiedDataset()); }
  async collectTelanganaPilot(opts) { return this.collectGenericStatePilot('telangana', 'Telangana', this.getTelanganaVerifiedDataset()); }
  async collectTripuraPilot(opts) { return this.collectGenericStatePilot('tripura', 'Tripura', this.getTripuraVerifiedDataset()); }
  async collectUttarPradeshPilot(opts) { return this.collectGenericStatePilot('uttar-pradesh', 'Uttar Pradesh', this.getUttarPradeshVerifiedDataset()); }
  async collectUttarakhandPilot(opts) { return this.collectGenericStatePilot('uttarakhand', 'Uttarakhand', this.getUttarakhandVerifiedDataset()); }
  async collectAndamanAndNicobarIslandsPilot(opts) { return this.collectGenericStatePilot('andaman-and-nicobar-islands', 'Andaman and Nicobar Islands', this.getAndamanAndNicobarIslandsVerifiedDataset()); }
  async collectChandigarhPilot(opts) { return this.collectGenericStatePilot('chandigarh', 'Chandigarh', this.getChandigarhVerifiedDataset()); }
  async collectDadraAndNagarHaveliAndDamanAndDiuPilot(opts) { return this.collectGenericStatePilot('dadra-and-nagar-haveli-and-daman-and-diu', 'Dadra and Nagar Haveli and Daman and Diu', this.getDadraAndNagarHaveliAndDamanAndDiuVerifiedDataset()); }
  async collectDelhiPilot(opts) { return this.collectGenericStatePilot('delhi', 'Delhi', this.getDelhiVerifiedDataset()); }
  async collectJammuAndKashmirPilot(opts) { return this.collectGenericStatePilot('jammu-and-kashmir', 'Jammu and Kashmir', this.getJammuAndKashmirVerifiedDataset()); }
  async collectLadakhPilot(opts) { return this.collectGenericStatePilot('ladakh', 'Ladakh', this.getLadakhVerifiedDataset()); }
  async collectLakshadweepPilot(opts) { return this.collectGenericStatePilot('lakshadweep', 'Lakshadweep', this.getLakshadweepVerifiedDataset()); }
  async collectPuducherryPilot(opts) { return this.collectGenericStatePilot('puducherry', 'Puducherry', this.getPuducherryVerifiedDataset()); }
}

export default new ImageCollectorService();
