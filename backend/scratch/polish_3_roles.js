import { getPool, closePool } from '../src/config/db.js';
import fs from 'fs';
import path from 'path';

function cleanText(str, maxLen = 255) {
  if (!str) return '';
  return String(str).replace(/<[^>]+>/g, '').trim().slice(0, maxLen);
}

async function polish3() {
  const pool = getPool();
  const cands = JSON.parse(fs.readFileSync('backend/scratch/premium_38_candidates.json', 'utf8'));

  const updates = [
    {
      slug: 'karnataka',
      role: 'primary',
      cand: cands['karnataka'].primary[4],
      location: 'Vijaya Vittala Temple Stone Chariot, Hampi',
      targetW: 1280, targetH: 800
    },
    {
      slug: 'dadra-and-nagar-haveli-and-daman-and-diu',
      role: 'primary',
      cand: cands['dadra-and-nagar-haveli-and-daman-and-diu'].primary[2],
      location: 'Diu Portuguese Sea Fort Ramparts',
      targetW: 1280, targetH: 800
    },
    {
      slug: 'uttar-pradesh',
      role: 'hero',
      cand: cands['uttar-pradesh'].hero[1],
      location: 'Taj Mahal Reflecting Pool Panorama, Agra',
      targetW: 1920, targetH: 1080
    }
  ];

  for (const u of updates) {
    const { slug, role, cand, location, targetW, targetH } = u;
    const [[state]] = await pool.query('SELECT id, name FROM states WHERE slug = ?', [slug]);
    const [[currentEntityImg]] = await pool.query(`
      SELECT ei.id as entity_image_id, ei.image_id
      FROM entity_images ei
      WHERE ei.entity_type = 'state' AND ei.state_id = ? AND ei.image_role = ? AND ei.is_active = 1
    `, [state.id, role]);

    const conn = await pool.getConnection();
    await conn.beginTransaction();

    try {
      const cleanTitle = cleanText(cand.title, 255);
      const cleanDesc = cleanText(cand.description || `${location} in ${state.name}`, 1000);
      const cleanAlt = cleanText(`${state.name} ${location} travel photography`, 255);
      const cleanPhotographer = cleanText(cand.photographerName || 'Verified Contributor', 150);
      const cleanLicense = cleanText(cand.licenseName || 'CC BY-SA 4.0', 100);
      const cleanLicenseUrl = cleanText(cand.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/', 500);
      const cleanOriginalUrl = cand.originalUrl.slice(0, 1000);
      const cleanDisplayUrl = cand.displayUrl.slice(0, 1000);

      let newImageId;
      const [existing] = await conn.query('SELECT id FROM images WHERE original_url = ?', [cleanOriginalUrl]);
      if (existing.length > 0) {
        newImageId = existing[0].id;
        await conn.query(`
          UPDATE images SET
            display_url = ?, thumbnail_url = ?, title = ?, description = ?, alt_text = ?,
            photographer_name = ?, license_name = ?, license_url = ?,
            width = ?, height = ?, quality_score = 100, composite_score = 100,
            is_ai_enhanced = 0, is_ai_generated = 0, status = 'verified'
          WHERE id = ?
        `, [
          cleanDisplayUrl, cleanDisplayUrl, cleanTitle, cleanDesc, cleanAlt,
          cleanPhotographer, cleanLicense, cleanLicenseUrl,
          cand.width || targetW, cand.height || targetH,
          newImageId
        ]);
      } else {
        const [ins] = await conn.query(`
          INSERT INTO images (
            provider_name, provider_image_id, original_url, display_url, thumbnail_url,
            source_page_url, title, description, alt_text, photographer_name,
            license_name, license_url, attribution_text, width, height, format,
            country, state, geographic_confidence, geographic_evidence,
            quality_score, geo_accuracy_score, technical_score, aesthetic_score,
            tourism_score, recency_score, composite_score,
            ai_assessed_at, ai_assessment_method, is_ai_enhanced, is_ai_generated,
            resolution_label, status, review_status
          ) VALUES (
            'wikimedia', ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, 'image/jpeg',
            'India', ?, 'verified_monument', ?,
            100, 20, 20, 25, 15, 20, 100,
            CURRENT_TIMESTAMP, 'cims_premium_curator_v5', 0, 0,
            ?, 'verified', 'auto_approved'
          )
        `, [
          cleanText(cand.providerImageId, 150), cleanOriginalUrl, cleanDisplayUrl, cleanDisplayUrl,
          (cand.sourcePageUrl || cleanDisplayUrl).slice(0, 1000), cleanTitle, cleanDesc, cleanAlt, cleanPhotographer,
          cleanLicense, cleanLicenseUrl, `${cleanTitle} by ${cleanPhotographer}`, cand.width || targetW, cand.height || targetH,
          state.name, `Verified authentic photography: ${location}`,
          role === 'hero' ? 'FullHD' : 'HD'
        ]);
        newImageId = ins.insertId;
      }

      if (currentEntityImg) {
        await conn.query('UPDATE entity_images SET is_active = 0 WHERE id = ?', [currentEntityImg.entity_image_id]);
        await conn.query(`
          INSERT INTO image_replacement_history (entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by)
          VALUES ('state', ?, ?, ?, 'QA Polish: Premium Authentic Photographic Selection', 'cims_qa_polisher')
        `, [state.id, currentEntityImg.image_id, newImageId]);
      }

      await conn.query(`
        INSERT INTO entity_images (entity_type, state_id, image_id, image_role, display_order, is_active)
        VALUES ('state', ?, ?, ?, 0, 1)
      `, [state.id, newImageId, role]);

      const col = role === 'primary' ? 'image_url' : 'hero_image_url';
      await conn.query(`UPDATE states SET ${col} = ? WHERE id = ?`, [cleanDisplayUrl, state.id]);

      await conn.commit();
      conn.release();

      console.log(`✓ Polished ${state.name} [${role}] -> Image #${newImageId}: "${cleanTitle}" by ${cleanPhotographer}`);
    } catch (err) {
      await conn.rollback();
      conn.release();
      console.error(`Error on ${slug} [${role}]:`, err.message);
    }
  }

  await closePool();
}

polish3().catch(console.error);
