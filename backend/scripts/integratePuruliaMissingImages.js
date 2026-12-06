import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../src/config/env.js';
import { AIQualityAssessor } from '../src/services/images/aiQualityAssessor.js';
import { ImageEnhancer } from '../src/services/images/imageEnhancer.js';
import { normalizeImageUrl } from '../src/utils/urlSecurity.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CIMS_PATH = path.resolve(__dirname, '../database/research/purulia/purulia-cims-mappings.json');

const NEW_TARGET_SLUGS = new Set([
  'turga-falls',
  'ppsp-lower-dam',
  'mathaburu',
  'telkupi-temples'
]);

function loadTargetedMappings() {
  const all = JSON.parse(fs.readFileSync(CIMS_PATH, 'utf8'));
  return all.filter((m) => NEW_TARGET_SLUGS.has(m.spotSlug) && m.verificationStatus === 'verified');
}

export async function dryRunMissingImages(conn) {
  const [dbRow] = await conn.query('SELECT DATABASE() AS db');
  const dbName = dbRow[0]?.db;
  const mappings = loadTargetedMappings();

  const assessor = new AIQualityAssessor();
  const enhancer = new ImageEnhancer();
  const plan = [];

  for (const m of mappings) {
    const safeDisplay = normalizeImageUrl(m.displayUrl, { allowRelative: false, allowDataSvg: false });
    const safeThumb = normalizeImageUrl(m.thumbnailUrl, { allowRelative: false, allowDataSvg: false });
    const safeSource = normalizeImageUrl(m.sourcePageUrl, { allowRelative: false, allowDataSvg: false });
    if (!safeDisplay || !safeSource) {
      throw new Error(`Security URL validation failed for ${m.spotSlug}`);
    }

    const [[place]] = await conn.query(
      'SELECT id, slug, name FROM tourist_places WHERE district_id = 21 AND slug = ? LIMIT 1',
      [m.spotSlug]
    );
    if (!place) throw new Error(`Target place not found in Purulia: ${m.spotSlug}`);

    const [active] = await conn.query(
      "SELECT id FROM entity_images WHERE entity_type='tourist_place' AND place_id=? AND image_role='primary' AND is_active=1 LIMIT 1",
      [place.id]
    );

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
    const enhanced = enhancer.enhance(
      {
        provider_name: m.providerName,
        displayUrl: safeDisplay,
        thumbnailUrl: safeThumb,
        width: m.width || 1280
      },
      'primary'
    );

    plan.push({
      placeId: place.id,
      slug: place.slug,
      name: place.name,
      alreadyHasActivePrimary: active.length > 0,
      action: active.length > 0 ? 'SKIP_PRESERVE_EXISTING' : 'INSERT_CIMS_AND_ENHANCE',
      providerName: m.providerName,
      displayUrl: safeDisplay,
      enhancedUrl: enhanced.enhancedUrl || safeDisplay,
      aiScore: assessed.totalScore ?? null,
      aiBreakdown: assessed.scores ?? null
    });
  }

  return { mode: 'DRY_RUN_READ_ONLY', database: dbName, plannedCount: plan.length, plan };
}

export async function applyMissingImages(conn, { confirmTarget = false } = {}) {
  const [dbRow] = await conn.query('SELECT DATABASE() AS db');
  const dbName = dbRow[0]?.db;
  if (dbName === 'explore_india' && !confirmTarget) {
    throw new Error('Refusing live apply on explore_india without --confirm-target=explore_india');
  }

  const mappings = loadTargetedMappings();
  const assessor = new AIQualityAssessor();
  const enhancer = new ImageEnhancer();
  const results = [];

  await conn.beginTransaction();
  try {
    for (const m of mappings) {
      const safeDisplay = normalizeImageUrl(m.displayUrl, { allowRelative: false, allowDataSvg: false });
      const safeThumb = normalizeImageUrl(m.thumbnailUrl, { allowRelative: false, allowDataSvg: false }) || safeDisplay;
      const safeSource = normalizeImageUrl(m.sourcePageUrl, { allowRelative: false, allowDataSvg: false });
      if (!safeDisplay || !safeSource) throw new Error(`Invalid URL for ${m.spotSlug}`);

      const [[place]] = await conn.query(
        'SELECT id, state_id, district_id, slug, name FROM tourist_places WHERE district_id = 21 AND slug = ? LIMIT 1',
        [m.spotSlug]
      );
      if (!place) throw new Error(`Purulia spot not found: ${m.spotSlug}`);

      const [active] = await conn.query(
        "SELECT id FROM entity_images WHERE entity_type='tourist_place' AND place_id=? AND image_role='primary' AND is_active=1 LIMIT 1",
        [place.id]
      );
      if (active.length > 0) {
        results.push({ slug: place.slug, placeId: place.id, status: 'unchanged_existing_primary' });
        continue;
      }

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
      const enhanced = enhancer.enhance(
        {
          provider_name: m.providerName,
          displayUrl: safeDisplay,
          thumbnailUrl: safeThumb,
          width: m.width || 1280
        },
        'primary'
      );

      const [existingImg] = await conn.query('SELECT id FROM images WHERE display_url = ? LIMIT 1', [safeDisplay]);
      let imageId = existingImg[0]?.id || null;

      if (!imageId) {
        const [insImg] = await conn.query(
          `INSERT INTO images (
            provider_name, provider_image_id, original_url, display_url, thumbnail_url,
            source_page_url, title, alt_text, photographer_name, license_name,
            attribution_text, width, height, state, district, status, review_status,
            ai_assessed_at, ai_assessment_method, geo_accuracy_score, technical_score,
            aesthetic_score, tourism_score, recency_score, composite_score,
            is_ai_enhanced, enhancement_operations, enhanced_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'West Bengal', 'Purulia', 'verified', 'manual_approved',
            NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            m.providerName,
            m.altTitle,
            safeDisplay,
            safeDisplay,
            safeThumb,
            safeSource,
            m.spotName,
            m.spotName,
            m.photographerName,
            m.licenseName,
            m.attributionText,
            m.width || null,
            m.height || null,
            assessor.name,
            assessed.scores?.geo ?? null,
            assessed.scores?.technical ?? null,
            assessed.scores?.aesthetic ?? null,
            assessed.scores?.tourism ?? null,
            assessed.scores?.recency ?? null,
            assessed.totalScore ?? null,
            1,
            JSON.stringify(enhanced.operations || []),
            enhanced.enhancedUrl || safeDisplay
          ]
        );
        imageId = insImg.insertId;
      }

      const [insEi] = await conn.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
         VALUES ('tourist_place', ?, ?, ?, ?, 'primary', TRUE)`,
        [place.state_id, place.district_id, place.id, imageId]
      );

      await conn.query('UPDATE tourist_places SET image_url = ? WHERE id = ?', [
        enhanced.enhancedUrl || safeDisplay,
        place.id
      ]);

      results.push({
        slug: place.slug,
        placeId: place.id,
        imageId,
        entityImageId: insEi.insertId,
        status: 'mapped_and_enhanced'
      });
    }

    await conn.commit();
    return { mode: 'APPLIED', database: dbName, results };
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

export async function rollbackMissingImages(conn, { confirmTarget = false } = {}) {
  const [dbRow] = await conn.query('SELECT DATABASE() AS db');
  const dbName = dbRow[0]?.db;
  if (dbName === 'explore_india' && !confirmTarget) {
    throw new Error('Refusing live rollback on explore_india without --confirm-target=explore_india');
  }

  const mappings = loadTargetedMappings();
  await conn.beginTransaction();
  const rolledBack = [];
  try {
    for (const m of mappings) {
      const [[place]] = await conn.query(
        'SELECT id, slug FROM tourist_places WHERE district_id = 21 AND slug = ? LIMIT 1',
        [m.spotSlug]
      );
      if (!place) continue;

      const [eiRows] = await conn.query(
        "SELECT ei.id, ei.image_id FROM entity_images ei JOIN images i ON i.id = ei.image_id WHERE ei.place_id = ? AND i.display_url = ? AND ei.entity_type = 'tourist_place'",
        [place.id, m.displayUrl]
      );
      for (const row of eiRows) {
        await conn.query('DELETE FROM entity_images WHERE id = ?', [row.id]);
        await conn.query('DELETE FROM images WHERE id = ?', [row.image_id]);
      }
      await conn.query("UPDATE tourist_places SET image_url = '/images/destination-placeholder.svg' WHERE id = ?", [place.id]);
      rolledBack.push({ slug: place.slug, placeId: place.id, removedMappings: eiRows.length });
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
  const rollback = args.includes('--rollback');
  const dbArg = args.find((a) => a.startsWith('--database='));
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
    if (rollback) {
      console.log(JSON.stringify(await rollbackMissingImages(conn, { confirmTarget }), null, 2));
    } else if (apply) {
      console.log(JSON.stringify(await applyMissingImages(conn, { confirmTarget }), null, 2));
    } else {
      console.log(JSON.stringify(await dryRunMissingImages(conn), null, 2));
    }
  } finally {
    await conn.end();
  }
}
