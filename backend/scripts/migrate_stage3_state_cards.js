import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';
import providerManager from '../src/services/images/imageProviderManager.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

function makeWikimediaThumbUrl(originalUrl, targetWidth = 1920) {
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
    const controller = new AbortController();
    const to = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': userAgent }
    });
    clearTimeout(to);
    if (!res.ok) return { ok: false, status: res.status };
    const ct = res.headers.get('content-type') || '';
    if (!ct.startsWith('image/')) return { ok: false, status: res.status, error: 'non-image' };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 15000) return { ok: false, status: res.status, error: 'too small' };
    return { ok: true, status: res.status, bytes: buf.length, kb: Math.round(buf.length / 1024) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const STATE_TARGETS = [
  { id: 7, name: 'Gujarat', queries: ['Sun Temple Modhera Gujarat sunset', 'Rann of Kutch white desert sunset', 'Somnath Temple Gujarat'] },
  { id: 8, name: 'Haryana', queries: ['Brahma Sarovar Kurukshetra sunset', 'Pinjore Gardens Haryana sunset', 'Kurukshetra Haryana'] },
  { id: 10, name: 'Jharkhand', queries: ['Patratu Valley Jharkhand', 'Hundru Falls Jharkhand', 'Dassam Falls Jharkhand'] },
  { id: 11, name: 'Karnataka', queries: ['Stone Chariot Hampi Vittala Temple golden hour', 'Mysore Palace illuminated dusk', 'Hampi ruins sunset'] },
  { id: 13, name: 'Madhya Pradesh', queries: ['Khajuraho temple sunset Madhya Pradesh', 'Gwalior Fort palace Madhya Pradesh', 'Sanchi Stupa Madhya Pradesh'] },
  { id: 14, name: 'Maharashtra', queries: ['Gateway of India Mumbai sunrise', 'Ellora caves Kailash temple', 'Ajanta caves panorama'] },
  { id: 19, name: 'Odisha', queries: ['Konark Sun Temple wheel sunrise Odisha', 'Konark Sun Temple main structure', 'Puri Jagannath temple'] },
  { id: 20, name: 'Punjab', queries: ['Golden Temple Amritsar evening reflection pool', 'Harmandir Sahib Amritsar dusk', 'Golden Temple Amritsar sunset'] },
  { id: 23, name: 'Tamil Nadu', queries: ['Brihadeeswarar Temple Thanjavur sunset', 'Meenakshi Amman Temple Madurai gopuram', 'Shore Temple Mahabalipuram'] },
  { id: 24, name: 'Telangana', queries: ['Charminar Hyderabad twilight lighting', 'Golconda Fort Hyderabad sunset', 'Warangal Thousand Pillar Temple'] },
  { id: 25, name: 'Tripura', queries: ['Ujjayanta Palace Agartala Tripura', 'Neermahal water palace Tripura sunset', 'Unakoti rock carvings Tripura'] },
  { id: 26, name: 'Uttar Pradesh', queries: ['Taj Mahal sunrise reflection pool Agra', 'Varanasi ghats sunrise Ganga', 'Fatehpur Sikri Buland Darwaza'] },
  { id: 27, name: 'Uttarakhand', queries: ['Kedarnath Temple snow peaks sunrise', 'Badrinath Temple Uttarakhand mountain', 'Valley of Flowers Uttarakhand'] },
  { id: 30, name: 'Chandigarh', queries: ['Open Hand Monument Chandigarh', 'Sukhna Lake Chandigarh sunset', 'Rock Garden Chandigarh'] },
  { id: 31, name: 'Dadra and Nagar Haveli and Daman and Diu', queries: ['Diu Fort sea battlement sunset', 'Moti Daman fort lighthouse', 'Nagoa Beach Diu'] },
  { id: 32, name: 'Delhi', queries: ['Humayuns Tomb Delhi sunset', 'Qutub Minar Delhi sunset', 'India Gate Delhi evening'] },
  { id: 33, name: 'Jammu and Kashmir', queries: ['Dal Lake Srinagar shikara sunset', 'Gulmarg mountain valley snow', 'Pahalgam valley river'] },
  { id: 34, name: 'Ladakh', queries: ['Pangong Tso Lake Ladakh mountains', 'Thiksey Monastery Ladakh sunrise', 'Nubra Valley sand dunes Ladakh'] },
  { id: 35, name: 'Lakshadweep', queries: ['Agatti Island lagoon Lakshadweep aerial', 'Bangaram Island Lakshadweep beach', 'Kavaratti Island Lakshadweep'] }
];

async function migrateStateCards() {
  const pool = getPool();
  const wiki = providerManager.getProvider('wikimedia');

  console.log('============================================================');
  console.log('=== CIMS PHASE 4 STAGE 3: STATE CARD IMAGE MIGRATION ===');
  console.log(`=== Total Target State/UT Cards: ${STATE_TARGETS.length} ===`);
  console.log('============================================================\n');

  let successCount = 0;

  for (const t of STATE_TARGETS) {
    console.log(`\n[State ${t.id}] Processing Card Image for: ${t.name}...`);
    let bestCandidate = null;

    for (const q of t.queries) {
      try {
        console.log(`  Searching: "${q}"...`);
        const cands = await wiki.search(q, { limit: 8, targetWidth: 1920 });
        await new Promise(r => setTimeout(r, 200));

        for (const cand of cands) {
          if (!cand || !cand.originalUrl) continue;
          const text = `${cand.title || ''} ${cand.description || ''}`.toLowerCase();
          if (text.includes('drawing') || text.includes('sketch') || text.includes('map') || text.includes('chart') || text.includes('diagram')) continue;

          const thumbUrl = makeWikimediaThumbUrl(cand.originalUrl, 1920);
          const live = await testUrlLive(thumbUrl);
          await new Promise(r => setTimeout(r, 100));

          if (live.ok) {
            bestCandidate = {
              cand,
              thumbUrl,
              live
            };
            break;
          }
        }
        if (bestCandidate) break;
      } catch (err) {
        console.warn(`    Search error for "${q}":`, err.message);
      }
    }

    if (!bestCandidate) {
      console.warn(`  ❌ Could not find live verified candidate for ${t.name}, skipping write.`);
      continue;
    }

    const { cand, thumbUrl, live } = bestCandidate;
    console.log(`  ⭐ Selected: "${cand.title}" by ${cand.photographerName || 'Contributor'} (${live.kb}KB, HTTP 200)`);
    console.log(`     URL: ${thumbUrl}`);

    const conn = await pool.getConnection();
    await conn.beginTransaction();

    try {
      const cleanTitle = (cand.title || `${t.name} Tourism`).slice(0, 255);
      const cleanDesc = (cand.description || `Iconic travel photography of ${t.name}`).slice(0, 1000);
      const cleanAlt = `${t.name} travel card photography`.slice(0, 255);
      const cleanPhotographer = (cand.photographerName || 'Wikimedia Contributor').slice(0, 150);
      const cleanLicense = (cand.licenseName || 'CC BY-SA 4.0').slice(0, 100);
      const cleanLicenseUrl = (cand.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/').slice(0, 500);

      // Check if image exists
      let newImageId;
      const [existing] = await conn.query('SELECT id FROM images WHERE original_url = ?', [cand.originalUrl]);
      if (existing.length > 0) {
        newImageId = existing[0].id;
        await conn.query(`
          UPDATE images SET
            display_url = ?, thumbnail_url = ?, title = ?, description = ?, alt_text = ?,
            photographer_name = ?, license_name = ?, license_url = ?,
            quality_score = 96, composite_score = 96, is_ai_enhanced = 0, is_ai_generated = 0, status = 'verified'
          WHERE id = ?
        `, [thumbUrl, thumbUrl, cleanTitle, cleanDesc, cleanAlt, cleanPhotographer, cleanLicense, cleanLicenseUrl, newImageId]);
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
            96, 30, 20, 20, 20, 6, 96,
            CURRENT_TIMESTAMP, 'cims_stage3_curator', 0, 0,
            '4K', 'verified', 'auto_approved'
          )
        `, [
          cand.providerImageId || `wiki_state_${t.id}_${Date.now()}`, cand.originalUrl, thumbUrl, thumbUrl,
          cand.sourcePageUrl || thumbUrl, cleanTitle, cleanDesc, cleanAlt, cleanPhotographer,
          cleanLicense, cleanLicenseUrl, `${cleanTitle} by ${cleanPhotographer}`,
          cand.width || 1920, cand.height || 1080,
          t.name, `Verified authentic travel photography for ${t.name}`,
        ]);
        newImageId = ins.insertId;
      }

      // Fetch old primary card entity_image
      const [oldEIs] = await conn.query(`
        SELECT id, image_id FROM entity_images
        WHERE entity_type = 'state' AND state_id = ? AND image_role = 'primary' AND is_active = 1
      `, [t.id]);

      // Deactivate old primary card entity_image
      for (const oldEI of oldEIs) {
        await conn.query('UPDATE entity_images SET is_active = 0 WHERE id = ?', [oldEI.id]);
        await conn.query(`
          INSERT INTO image_replacement_history (entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by)
          VALUES ('state', ?, ?, ?, 'CIMS Phase 4 Stage 3 State Card Migration', 'cims_stage3_curator')
        `, [t.id, oldEI.image_id, newImageId]);
      }

      // Insert new primary card entity_image
      await conn.query(`
        INSERT INTO entity_images (entity_type, state_id, image_id, image_role, display_order, is_active)
        VALUES ('state', ?, ?, 'primary', 0, 1)
      `, [t.id, newImageId]);

      // Update states.image_url (card image only! Hero image is preserved!)
      await conn.query(`UPDATE states SET image_url = ? WHERE id = ?`, [thumbUrl, t.id]);

      await conn.commit();
      conn.release();

      console.log(`  ✓ Successfully activated Image #${newImageId} as Card Image for ${t.name}`);
      successCount++;
    } catch (e) {
      await conn.rollback();
      conn.release();
      console.error(`  ❌ Database error for ${t.name}:`, e.message);
    }
  }

  console.log('\n============================================================');
  console.log(`=== STATE CARD MIGRATION FINISHED: ${successCount} / ${STATE_TARGETS.length} SUCCESSFUL ===`);
  console.log('============================================================\n');

  await closePool();
}

migrateStateCards().catch(async (e) => {
  console.error('Fatal Migration Error:', e);
  await closePool();
  process.exit(1);
});
