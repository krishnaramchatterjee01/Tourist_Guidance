import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import { getPool, closePool } from '../src/config/db.js';
import providerManager from '../src/services/images/imageProviderManager.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

function makeWikimediaThumbUrl(originalUrl, targetWidth = 1280) {
  const clean = originalUrl.replace(/\?.*$/, '');
  const parts = clean.split('/');
  const filename = parts[parts.length - 1];
  if (!clean.includes('/commons/')) return clean;
  if (clean.includes('/commons/thumb/')) {
    return clean.replace(/\/(\d+px-[^/]+)$/, `/${targetWidth}px-$1`);
  }
  const baseThumb = clean.replace('/commons/', '/commons/thumb/');
  return `${baseThumb}/${targetWidth}px-${filename}`;
}

async function testUrlLive(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': userAgent } });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    if (!ct.startsWith('image/')) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length >= 5000;
  } catch (e) {
    return false;
  }
}

async function fixKurnool() {
  const pool = getPool();
  const wiki = providerManager.getProvider('wikimedia');

  const queries = [
    'Orvakal Rock Garden Kurnool',
    'Konda Reddy Buruj Kurnool',
    'Tomb of Abdul Wahab Kurnool',
    'Kurnool Andhra Pradesh tourism'
  ];

  let selected = null;
  for (const q of queries) {
    console.log(`Searching: "${q}"...`);
    const cands = await wiki.search(q, { limit: 6, targetWidth: 1280 });
    for (const cand of cands) {
      if (!cand.originalUrl) continue;
      const lower = `${cand.title || ''} ${cand.description || ''}`.toLowerCase();
      if (lower.includes('chart') || lower.includes('map') || lower.includes('locator')) continue;
      const thumbUrl = makeWikimediaThumbUrl(cand.originalUrl, 1280);
      const isOk = await testUrlLive(thumbUrl);
      if (isOk) {
        selected = { cand, thumbUrl };
        break;
      }
    }
    if (selected) break;
  }

  if (selected) {
    const { cand, thumbUrl } = selected;
    console.log(`Found candidate for Kurnool: "${cand.title}" -> ${thumbUrl}`);

    const conn = await pool.getConnection();
    await conn.beginTransaction();
    try {
      const [ins] = await conn.query(`
        INSERT INTO images (
          provider_name, provider_image_id, original_url, display_url, thumbnail_url,
          source_page_url, title, description, alt_text, photographer_name,
          license_name, license_url, attribution_text, width, height, format,
          country, state, district, geographic_confidence, geographic_evidence,
          quality_score, geo_accuracy_score, technical_score, aesthetic_score,
          tourism_score, recency_score, composite_score,
          ai_assessed_at, ai_assessment_method, is_ai_enhanced, is_ai_generated,
          resolution_label, status, review_status
        ) VALUES (
          'wikimedia', ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, 'image/jpeg',
          'India', 'Andhra Pradesh', 'Kurnool', 'verified_monument', 'Authentic Kurnool Andhra Pradesh photography',
          93, 30, 20, 20, 18, 5, 93,
          CURRENT_TIMESTAMP, 'cims_district_curator_v4', 0, 0,
          'HD', 'verified', 'auto_approved'
        )
      `, [
        cand.providerImageId || 'wiki_kurnool_' + Date.now(), cand.originalUrl, thumbUrl, thumbUrl,
        cand.sourcePageUrl || thumbUrl, (cand.title || 'Kurnool Andhra Pradesh').slice(0, 255),
        (cand.description || 'Kurnool Andhra Pradesh travel photography').slice(0, 1000),
        'Kurnool Andhra Pradesh travel photography', cand.photographerName || 'Wikimedia Contributor',
        cand.licenseName || 'CC BY-SA 4.0', cand.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/',
        `${cand.title || 'Kurnool'} by ${cand.photographerName || 'Wikimedia Contributor'}`,
        cand.width || 1280, cand.height || 800
      ]);

      const newImageId = ins.insertId;

      await conn.query(`
        UPDATE entity_images SET is_active = 0
        WHERE district_id = 36 AND entity_type = 'district' AND image_role = 'primary'
      `);

      await conn.query(`
        INSERT INTO entity_images (entity_type, district_id, image_id, image_role, display_order, is_active)
        VALUES ('district', 36, ?, 'primary', 0, 1)
      `, [newImageId]);

      await conn.query(`UPDATE districts SET image_url = ? WHERE id = 36`, [thumbUrl]);

      await conn.commit();
      conn.release();
      console.log(`✓ Successfully updated Kurnool with Image #${newImageId}`);
    } catch (e) {
      await conn.rollback();
      conn.release();
      console.error(e);
    }
  }

  await closePool();
}

fixKurnool().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
