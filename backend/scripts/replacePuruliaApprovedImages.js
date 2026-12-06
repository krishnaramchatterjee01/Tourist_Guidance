import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../src/config/env.js';
import { AIQualityAssessor } from '../src/services/images/aiQualityAssessor.js';
import { ImageEnhancer } from '../src/services/images/imageEnhancer.js';
import { isBlockedHostname, normalizeImageUrl } from '../src/utils/urlSecurity.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_CIMS_PATH = path.resolve(__dirname, '../database/research/purulia/purulia-cims-mappings.json');

export const TARGET_REPLACEMENT_SLUGS = [
  'ayodhya-hills-ajodhya-hills',
  'garhpanchkot-ruins-panchet-dam',
  'ppsp-upper-dam',
  'pakbirra-jain-temple'
];

function validateExternalUrl(rawUrl, label) {
  const safe = normalizeImageUrl(rawUrl, { allowRelative: false, allowDataSvg: false });
  if (!safe) {
    throw new Error(`Security URL validation failed (${label})`);
  }
  const parsed = new URL(safe);
  if (parsed.protocol !== 'https:' || isBlockedHostname(parsed.hostname)) {
    throw new Error(`Unsafe HTTPS/SSRF URL rejected (${label}): ${parsed.hostname}`);
  }
  return safe;
}

export function loadApprovedReplacementMappings(
  targetSlugs = TARGET_REPLACEMENT_SLUGS,
  cimsPath = DEFAULT_CIMS_PATH
) {
  const slugSet = new Set(targetSlugs);
  const all = JSON.parse(fs.readFileSync(cimsPath, 'utf8'));
  const selected = all.filter((m) => slugSet.has(m.spotSlug) && m.verificationStatus === 'verified');
  if (selected.length !== slugSet.size) {
    const found = new Set(selected.map((s) => s.spotSlug));
    const missing = [...slugSet].filter((s) => !found.has(s));
    throw new Error(`Missing verified CIMS replacement mappings for: ${missing.join(', ')}`);
  }
  return selected;
}

async function resolvePuruliaDistrictId(conn) {
  const [[row]] = await conn.query(
    `SELECT d.id
     FROM districts d
     JOIN states s ON s.id = d.state_id
     WHERE s.slug = 'west-bengal' AND d.slug = 'purulia'
     LIMIT 1`
  );
  if (!row) throw new Error('Purulia district row not found');
  return row.id;
}

function evaluateAndEnhance(m, assessor, enhancer) {
  const safeDisplay = validateExternalUrl(m.displayUrl, `${m.spotSlug}.displayUrl`);
  const safeThumb = validateExternalUrl(m.thumbnailUrl || m.displayUrl, `${m.spotSlug}.thumbnailUrl`);
  const safeSource = validateExternalUrl(m.sourcePageUrl, `${m.spotSlug}.sourcePageUrl`);

  const assessed = assessor.assess(
    {
      title: m.altTitle || m.spotName,
      license: m.licenseName,
      license_name: m.licenseName,
      provider_name: m.providerName,
      photographer_name: m.photographerName,
      attribution_text: m.attributionText,
      state: 'West Bengal',
      district: 'Purulia',
      format: 'jpeg',
      width: m.width || 1280,
      height: m.height || 800,
      description: `${m.spotName} Purulia West Bengal`
    },
    { stateName: 'West Bengal', regionType: 'tourist_place', role: 'primary', landmarkKeywords: [m.spotName, 'Purulia'] }
  );

  if (!assessed.isEligible) {
    throw new Error(`AIQualityAssessor rejected ${m.spotSlug}: ${assessed.rejectionReason}`);
  }

  const enhanced = enhancer.enhance(
    {
      provider_name: m.providerName,
      displayUrl: safeDisplay,
      thumbnailUrl: safeThumb,
      width: m.width || 1280
    },
    'primary'
  );

  return {
    safeDisplay,
    safeThumb,
    safeSource,
    assessed,
    enhanced,
    enhancedUrl: enhanced.enhancedUrl || safeDisplay
  };
}

/**
 * Performs a read-only dry run for replacing Purulia's approved target images.
 */
export async function dryRunPuruliaReplacements(conn, options = {}) {
  const targetSlugs = options.targetSlugs || TARGET_REPLACEMENT_SLUGS;
  const cimsPath = options.cimsPath || DEFAULT_CIMS_PATH;
  const [dbRow] = await conn.query('SELECT DATABASE() AS db');
  const dbName = dbRow[0]?.db;
  const puruliaDistrictId = await resolvePuruliaDistrictId(conn);
  const mappings = loadApprovedReplacementMappings(targetSlugs, cimsPath);

  const assessor = new AIQualityAssessor();
  const enhancer = new ImageEnhancer();
  const plan = [];

  for (const m of mappings) {
    const evalRes = evaluateAndEnhance(m, assessor, enhancer);
    const [[place]] = await conn.query(
      'SELECT id, slug, name, image_url FROM tourist_places WHERE district_id = ? AND slug = ? LIMIT 1',
      [puruliaDistrictId, m.spotSlug]
    );
    if (!place) throw new Error(`Target place not found in Purulia: ${m.spotSlug}`);

    const [activeRows] = await conn.query(
      `SELECT ei.id AS ei_id, ei.image_id, i.provider_image_id, i.display_url, i.enhanced_url
       FROM entity_images ei
       JOIN images i ON i.id = ei.image_id
       WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE
       ORDER BY ei.id`,
      [place.id]
    );

    const alreadyTarget =
      activeRows.length === 1 &&
      activeRows[0].display_url === evalRes.safeDisplay &&
      place.image_url === evalRes.enhancedUrl;

    plan.push({
      placeId: place.id,
      slug: place.slug,
      name: place.name,
      action: alreadyTarget ? 'NOOP_ALREADY_TARGET' : 'DEACTIVATE_OLD_AND_INSERT_NEW_PRIMARY',
      previousActiveMappings: activeRows.map((r) => ({
        entityImageId: r.ei_id,
        imageId: r.image_id,
        providerImageId: r.provider_image_id,
        displayUrl: r.display_url
      })),
      replacement: {
        providerName: m.providerName,
        providerImageId: m.altTitle,
        photographerName: m.photographerName,
        licenseName: m.licenseName,
        attributionText: m.attributionText,
        width: m.width || null,
        height: m.height || null,
        displayUrl: evalRes.safeDisplay,
        enhancedUrl: evalRes.enhancedUrl,
        aiScore: evalRes.assessed.totalScore
      }
    });
  }

  return { mode: 'DRY_RUN_READ_ONLY', database: dbName, puruliaDistrictId, plannedCount: plan.length, plan };
}

/**
 * Safely and idempotently replaces approved Purulia primary images inside a single transaction.
 * Previous primary entity_images mappings are deactivated (is_active = FALSE) rather than deleted.
 */
export async function applyPuruliaReplacements(conn, options = {}) {
  const {
    confirmTarget = false,
    targetSlugs = TARGET_REPLACEMENT_SLUGS,
    cimsPath = DEFAULT_CIMS_PATH,
    manifestPath = null
  } = options;

  const [dbRow] = await conn.query('SELECT DATABASE() AS db');
  const dbName = dbRow[0]?.db;
  if (dbName === 'explore_india' && !confirmTarget) {
    throw new Error('Refusing live apply on explore_india without --confirm-target=explore_india');
  }

  const puruliaDistrictId = await resolvePuruliaDistrictId(conn);
  const mappings = loadApprovedReplacementMappings(targetSlugs, cimsPath);
  const assessor = new AIQualityAssessor();
  const enhancer = new ImageEnhancer();
  const operations = [];

  await conn.beginTransaction();
  try {
    for (const m of mappings) {
      const evalRes = evaluateAndEnhance(m, assessor, enhancer);
      const [[place]] = await conn.query(
        'SELECT id, state_id, district_id, slug, name, image_url FROM tourist_places WHERE district_id = ? AND slug = ? LIMIT 1 FOR UPDATE',
        [puruliaDistrictId, m.spotSlug]
      );
      if (!place) throw new Error(`Purulia spot not found: ${m.spotSlug}`);

      const [activeRows] = await conn.query(
        `SELECT ei.id AS ei_id, ei.image_id, i.display_url
         FROM entity_images ei
         JOIN images i ON i.id = ei.image_id
         WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE
         ORDER BY ei.id FOR UPDATE`,
        [place.id]
      );

      if (
        activeRows.length === 1 &&
        activeRows[0].display_url === evalRes.safeDisplay &&
        place.image_url === evalRes.enhancedUrl
      ) {
        operations.push({
          placeId: place.id,
          slug: place.slug,
          status: 'already_active_target',
          previousActiveEiIds: activeRows.map((r) => r.ei_id),
          previousImageIds: activeRows.map((r) => r.image_id),
          previousLegacyUrl: place.image_url,
          newImageId: activeRows[0].image_id,
          newEntityImageId: activeRows[0].ei_id,
          createdNewImageRow: false
        });
        continue;
      }

      const previousActiveEiIds = activeRows.map((r) => r.ei_id);
      const previousImageIds = activeRows.map((r) => r.image_id);
      const previousLegacyUrl = place.image_url;

      if (previousActiveEiIds.length > 0) {
        await conn.query(
          `UPDATE entity_images
           SET is_active = FALSE
           WHERE entity_type = 'tourist_place' AND place_id = ? AND image_role = 'primary' AND is_active = TRUE`,
          [place.id]
        );
      }

      const [existingImg] = await conn.query('SELECT id FROM images WHERE display_url = ? LIMIT 1', [evalRes.safeDisplay]);
      let newImageId = existingImg[0]?.id || null;
      let createdNewImageRow = false;

      if (!newImageId) {
        const [insImg] = await conn.query(
          `INSERT INTO images (
            provider_name, provider_image_id, original_url, display_url, thumbnail_url,
            source_page_url, title, alt_text, photographer_name, license_name,
            attribution_text, width, height, format, country, state, district,
            status, review_status, ai_assessed_at, ai_assessment_method,
            geo_accuracy_score, technical_score, aesthetic_score, tourism_score,
            recency_score, composite_score, is_ai_enhanced, enhancement_operations, enhanced_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'image/jpeg', 'India', 'West Bengal', 'Purulia',
            'verified', 'manual_approved', NOW(), ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          [
            m.providerName,
            m.altTitle,
            evalRes.safeDisplay,
            evalRes.safeDisplay,
            evalRes.safeThumb,
            evalRes.safeSource,
            m.spotName,
            m.spotName,
            m.photographerName,
            m.licenseName,
            m.attributionText,
            m.width || null,
            m.height || null,
            assessor.name,
            evalRes.assessed.scores?.geo ?? null,
            evalRes.assessed.scores?.technical ?? null,
            evalRes.assessed.scores?.aesthetic ?? null,
            evalRes.assessed.scores?.tourism ?? null,
            evalRes.assessed.scores?.recency ?? null,
            evalRes.assessed.totalScore ?? null,
            JSON.stringify(evalRes.enhanced.operations || []),
            evalRes.enhancedUrl
          ]
        );
        newImageId = insImg.insertId;
        createdNewImageRow = true;
      }

      const [insEi] = await conn.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
         VALUES ('tourist_place', ?, ?, ?, ?, 'primary', TRUE)`,
        [place.state_id, place.district_id, place.id, newImageId]
      );

      await conn.query('UPDATE tourist_places SET image_url = ? WHERE id = ?', [
        evalRes.enhancedUrl,
        place.id
      ]);

      const [[verifyCount]] = await conn.query(
        `SELECT COUNT(*) AS cnt
         FROM entity_images
         WHERE entity_type = 'tourist_place' AND place_id = ? AND image_role = 'primary' AND is_active = TRUE`,
        [place.id]
      );
      if (Number(verifyCount.cnt) !== 1) {
        throw new Error(`Invariant failed: active primary count=${verifyCount.cnt} on ${place.slug}`);
      }

      operations.push({
        placeId: place.id,
        slug: place.slug,
        status: 'replaced_and_enhanced',
        previousActiveEiIds,
        previousImageIds,
        previousLegacyUrl,
        newImageId,
        newEntityImageId: insEi.insertId,
        createdNewImageRow
      });
    }

    await conn.commit();
    const manifest = {
      mode: 'APPLIED',
      database: dbName,
      puruliaDistrictId,
      appliedAt: new Date().toISOString(),
      operations
    };
    if (manifestPath) {
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    }
    return manifest;
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

/**
 * Rolls back a replacement manifest inside a single transaction, restoring prior active primary
 * entity_images and legacy image_url values and deactivating/removing only newly inserted rows.
 */
export async function rollbackPuruliaReplacements(conn, manifest, options = {}) {
  const { confirmTarget = false } = options;
  const [dbRow] = await conn.query('SELECT DATABASE() AS db');
  const dbName = dbRow[0]?.db;
  if (dbName === 'explore_india' && !confirmTarget) {
    throw new Error('Refusing live rollback on explore_india without --confirm-target=explore_india');
  }

  const ops = Array.isArray(manifest?.operations) ? manifest.operations : [];
  const rolledBack = [];

  await conn.beginTransaction();
  try {
    for (const op of ops) {
      if (op.status !== 'replaced_and_enhanced') {
        rolledBack.push({ placeId: op.placeId, slug: op.slug, status: 'skipped_noop' });
        continue;
      }

      await conn.query('DELETE FROM entity_images WHERE id = ? AND place_id = ?', [
        op.newEntityImageId,
        op.placeId
      ]);

      if (op.previousActiveEiIds?.length > 0) {
        await conn.query(
          `UPDATE entity_images
           SET is_active = TRUE
           WHERE id IN (${op.previousActiveEiIds.map(() => '?').join(', ')}) AND place_id = ?`,
          [...op.previousActiveEiIds, op.placeId]
        );
      }

      if (op.createdNewImageRow && op.newImageId) {
        const [[stillRef]] = await conn.query('SELECT COUNT(*) AS cnt FROM entity_images WHERE image_id = ?', [
          op.newImageId
        ]);
        if (Number(stillRef.cnt) === 0) {
          await conn.query('DELETE FROM images WHERE id = ?', [op.newImageId]);
        }
      }

      await conn.query('UPDATE tourist_places SET image_url = ? WHERE id = ?', [
        op.previousLegacyUrl ?? null,
        op.placeId
      ]);

      rolledBack.push({ placeId: op.placeId, slug: op.slug, status: 'restored_previous_primary' });
    }

    await conn.commit();
    return { mode: 'ROLLED_BACK', database: dbName, rolledBack };
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const rollbackArg = args.find((a) => a.startsWith('--rollback='));
  const dbArg = args.find((a) => a.startsWith('--database='));
  const manifestArg = args.find((a) => a.startsWith('--manifest='));
  const targetDb = dbArg ? dbArg.split('=')[1] : env.DB_NAME;
  const confirmTarget = args.includes('--confirm-target=explore_india');

  const conn = await mysql.createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: targetDb
  });
  try {
    if (rollbackArg) {
      const mPath = rollbackArg.split('=')[1];
      const manifest = JSON.parse(fs.readFileSync(mPath, 'utf8'));
      console.log(JSON.stringify(await rollbackPuruliaReplacements(conn, manifest, { confirmTarget }), null, 2));
    } else if (apply) {
      const manifestPath = manifestArg ? manifestArg.split('=')[1] : null;
      console.log(JSON.stringify(await applyPuruliaReplacements(conn, { confirmTarget, manifestPath }), null, 2));
    } else {
      console.log(JSON.stringify(await dryRunPuruliaReplacements(conn), null, 2));
    }
  } finally {
    await conn.end();
  }
}
