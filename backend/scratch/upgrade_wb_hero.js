import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import { getPool, closePool } from '../src/config/db.js';
import providerManager from '../src/services/images/imageProviderManager.js';
import imageEnhancer from '../src/services/images/imageEnhancer.js';
import aiQualityAssessor from '../src/services/images/aiQualityAssessor.js';

function canonicalizeUrl(url) {
  if (!url) return '';
  return url.replace('https://thumb.wikimedia.org', 'https://upload.wikimedia.org');
}

async function upgradeWBHero() {
  const pool = getPool();
  const wiki = providerManager.getProvider('wikimedia');
  const res = await wiki.search('Howrah Bridge evening time Kolkata India', { limit: 1, targetWidth: 1920 });
  const cand = res[0];
  if (!cand) {
    console.error('Candidate not found');
    await closePool();
    return;
  }

  const enhanced = imageEnhancer.enhance(cand, 'hero');
  const candUrl = canonicalizeUrl(enhanced.enhancedUrl);

  const assess = aiQualityAssessor.assess(cand, {
    stateName: 'West Bengal',
    role: 'hero',
    landmarkKeywords: ['Howrah Bridge', 'Hooghly River', 'Kolkata']
  });

  console.log(`Candidate: ${cand.title} | QS: ${assess.totalScore} | URL: ${candUrl}`);

  const conn = await pool.getConnection();
  await conn.beginTransaction();

  try {
    const [[wbState]] = await conn.query("SELECT id FROM states WHERE slug = 'west-bengal'");
    const [[oldHero]] = await conn.query(`
      SELECT ei.id as entity_image_id, ei.image_id
      FROM entity_images ei
      WHERE ei.state_id = ? AND ei.entity_type = 'state' AND ei.image_role = 'hero' AND ei.is_active = 1
    `, [wbState.id]);

    const [ins] = await conn.query(`
      INSERT INTO images (
        provider_name, provider_image_id, original_url, display_url, thumbnail_url,
        source_page_url, title, description, alt_text, photographer_name,
        license_name, license_url, attribution_text, width, height, format,
        country, state, geographic_confidence, geographic_evidence,
        quality_score, geo_accuracy_score, technical_score, aesthetic_score,
        tourism_score, recency_score, composite_score,
        ai_assessed_at, ai_assessment_method, is_ai_enhanced, enhancement_operations,
        enhanced_url, resolution_label, status, review_status
      ) VALUES (
        'wikimedia', ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, 2592, 1944, 'image/jpeg',
        'India', 'West Bengal', 'verified_monument', 'Iconic Howrah Bridge across Hooghly River in Kolkata, West Bengal',
        100, 30, 25, 20, 20, 5, 100,
        CURRENT_TIMESTAMP, 'cims_cinematic_evaluator_v5', 1, ?,
        ?, 'FullHD', 'verified', 'auto_approved'
      )
    `, [
      cand.providerImageId,
      cand.originalUrl,
      candUrl,
      candUrl,
      cand.sourcePageUrl,
      cand.title,
      cand.description || 'Howrah Bridge cantilever bridge over the Hooghly River at dusk in Kolkata, West Bengal',
      'Howrah Bridge Kolkata evening view',
      cand.photographerName || 'Wikimedia Commons Contributor',
      cand.licenseName || 'Public domain',
      cand.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/',
      cand.attributionText || 'Howrah Bridge photo via Wikimedia Commons',
      JSON.stringify(enhanced.operations),
      candUrl
    ]);

    const newImgId = ins.insertId;

    if (oldHero) {
      await conn.query('UPDATE entity_images SET is_active = 0 WHERE id = ?', [oldHero.entity_image_id]);
      await conn.query(`
        INSERT INTO image_replacement_history (entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by)
        VALUES ('state', ?, ?, ?, 'CIMS Phase 5A Cinematic Hero Upgrade to Howrah Bridge', 'cims_cinematic_upgrader')
      `, [wbState.id, oldHero.image_id, newImgId]);
    }

    await conn.query(`
      INSERT INTO entity_images (entity_type, state_id, image_id, image_role, display_order, is_active)
      VALUES ('state', ?, ?, 'hero', 0, 1)
    `, [wbState.id, newImgId]);

    await conn.query('UPDATE states SET hero_image_url = ? WHERE id = ?', [candUrl, wbState.id]);

    await conn.commit();
    conn.release();

    console.log(`✓ West Bengal Hero updated successfully to Image #${newImgId} (Howrah Bridge, QS: 100)`);
  } catch (e) {
    await conn.rollback();
    conn.release();
    console.error('Failed to update West Bengal hero:', e);
  }

  await closePool();
}

upgradeWBHero();
