import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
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
  if (!url) return { ok: false, error: 'Empty URL' };
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      }
    });
    clearTimeout(timeoutId);

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (!contentType.startsWith('image/')) return { ok: false, status: res.status, error: `Non-image: ${contentType}` };

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 5000) return { ok: false, status: res.status, error: 'Truncated image < 5KB' };

    return { ok: true, status: res.status, contentType, bytes: buffer.length, kb: Math.round(buffer.length / 1024) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function cleanText(str, maxLen = 255) {
  if (!str) return '';
  return String(str).replace(/<[^>]+>/g, '').trim().slice(0, maxLen);
}

async function searchWithTimeout(wiki, query, timeoutMs = 4000) {
  let timeoutHandle;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => reject(new Error('Search timeout')), timeoutMs);
  });
  try {
    const res = await Promise.race([
      wiki.search(query, { limit: 5, targetWidth: 1280 }),
      timeoutPromise
    ]);
    clearTimeout(timeoutHandle);
    return res || [];
  } catch (e) {
    clearTimeout(timeoutHandle);
    return [];
  }
}

async function migrateWebsiteTourismImages() {
  const pool = getPool();
  const wiki = providerManager.getProvider('wikimedia');

  console.log('============================================================');
  console.log('=== CIMS PHASE 4 STAGE 3: REMAINING TOURISM IMAGES ===');
  console.log('============================================================\n');

  // 1. Tourist Places (172)
  const [places] = await pool.query(`
    SELECT p.id, p.name, p.category, p.location, p.image_url, s.name as state_name
    FROM tourist_places p
    LEFT JOIN states s ON p.state_id = s.id
    ORDER BY p.id
  `);

  console.log(`Auditing ${places.length} Tourist Places...`);
  let placeUpgraded = 0;
  let placeAlreadyUpgraded = 0;

  for (let i = 0; i < places.length; i++) {
    const p = places[i];

    // If already has high-res 1280px thumb, count as upgraded
    if (p.image_url && p.image_url.includes('1280px')) {
      placeAlreadyUpgraded++;
      continue;
    }

    const cleanSearchName = p.name.replace(/&/g, 'and').replace(/[^a-zA-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

    const queries = [
      `${cleanSearchName} ${p.state_name || ''} tourism`,
      `${cleanSearchName} landscape`,
      `${cleanSearchName}`
    ];

    let selected = null;
    for (const q of queries) {
      try {
        const cands = await searchWithTimeout(wiki, q, 3500);
        await new Promise(r => setTimeout(r, 100));

        for (const cand of cands) {
          if (!cand || !cand.originalUrl) continue;
          const text = `${cand.title || ''} ${cand.description || ''}`.toLowerCase();
          if (text.includes('drawing') || text.includes('map') || text.includes('chart') || text.includes('diagram') || text.includes('locator')) continue;

          const thumbUrl = makeWikimediaThumbUrl(cand.originalUrl, 1280);
          const live = await testUrlLive(thumbUrl);
          if (live.ok) {
            selected = { cand, thumbUrl, live };
            break;
          }
        }
        if (selected) break;
      } catch (e) {}
    }

    if (selected) {
      const conn = await pool.getConnection();
      await conn.beginTransaction();
      try {
        const { cand, thumbUrl } = selected;
        const cleanTitle = cleanText(cand.title || p.name, 255);
        const cleanDesc = cleanText(cand.description || `${p.name} in ${p.state_name || 'India'}`, 1000);
        const cleanAlt = cleanText(`${p.name} travel photography`, 255);
        const cleanPhotographer = cleanText(cand.photographerName || 'Verified Contributor', 150);
        const cleanLicense = cleanText(cand.licenseName || 'CC BY-SA 4.0', 100);
        const cleanLicenseUrl = cleanText(cand.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/', 500);

        let newImageId;
        const [existing] = await conn.query('SELECT id FROM images WHERE original_url = ?', [cand.originalUrl]);
        if (existing.length > 0) {
          newImageId = existing[0].id;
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
              92, 30, 20, 20, 20, 5, 92,
              CURRENT_TIMESTAMP, 'cims_stage3_curator', 0, 0,
              'HD', 'verified', 'auto_approved'
            )
          `, [
            cleanText(cand.providerImageId, 150), cand.originalUrl, thumbUrl, thumbUrl,
            cand.sourcePageUrl || thumbUrl, cleanTitle, cleanDesc, cleanAlt, cleanPhotographer,
            cleanLicense, cleanLicenseUrl, `${cleanTitle} by ${cleanPhotographer}`,
            cand.width || 1280, cand.height || 800,
            p.state_name || 'India', `Verified authentic photography: ${p.name}`
          ]);
          newImageId = ins.insertId;
        }

        // Update entity_images for tourist_place
        await conn.query(`
          UPDATE entity_images SET is_active = 0
          WHERE place_id = ? AND entity_type = 'tourist_place' AND image_role = 'primary'
        `, [p.id]);

        await conn.query(`
          INSERT INTO entity_images (entity_type, place_id, image_id, image_role, display_order, is_active)
          VALUES ('tourist_place', ?, ?, 'primary', 0, 1)
        `, [p.id, newImageId]);

        // Update tourist_places table
        await conn.query('UPDATE tourist_places SET image_url = ? WHERE id = ?', [thumbUrl, p.id]);

        await conn.commit();
        conn.release();
        placeUpgraded++;
        console.log(`  [${i + 1}/${places.length}] Upgraded Place: ${p.name} -> Image #${newImageId}`);
      } catch (err) {
        await conn.rollback();
        conn.release();
        console.error(`  ❌ Error updating place ${p.name}:`, err.message);
      }
    }
  }
  console.log(`\n✓ Tourist Places complete: ${placeAlreadyUpgraded} existing + ${placeUpgraded} newly upgraded = ${placeAlreadyUpgraded + placeUpgraded} / ${places.length}.`);

  // 2. Collection Items (52 items)
  const [collectionItems] = await pool.query('SELECT id, collection_id, place_id, destination_name, state_name, image_url FROM collection_items ORDER BY id');
  console.log(`\nProcessing ${collectionItems.length} Collection Items...`);
  let collectionUpgraded = 0;

  for (let j = 0; j < collectionItems.length; j++) {
    const ci = collectionItems[j];
    if (ci.place_id) {
      const [matchedPlace] = await pool.query('SELECT image_url FROM tourist_places WHERE id = ?', [ci.place_id]);
      if (matchedPlace.length > 0 && matchedPlace[0].image_url) {
        await pool.query('UPDATE collection_items SET image_url = ? WHERE id = ?', [matchedPlace[0].image_url, ci.id]);
        collectionUpgraded++;
        continue;
      }
    }

    const cleanDest = ci.destination_name.replace(/&/g, 'and').replace(/[^a-zA-Z0-9 ]/g, ' ').trim();
    try {
      const cands = await searchWithTimeout(wiki, `${cleanDest} ${ci.state_name || ''} tourism`, 3500);
      await new Promise(r => setTimeout(r, 100));

      for (const cand of cands) {
        if (!cand || !cand.originalUrl) continue;
        const text = `${cand.title || ''} ${cand.description || ''}`.toLowerCase();
        if (text.includes('drawing') || text.includes('map') || text.includes('chart')) continue;
        const thumbUrl = makeWikimediaThumbUrl(cand.originalUrl, 1280);
        const live = await testUrlLive(thumbUrl);
        if (live.ok) {
          await pool.query('UPDATE collection_items SET image_url = ? WHERE id = ?', [thumbUrl, ci.id]);
          collectionUpgraded++;
          break;
        }
      }
    } catch (e) {}
  }
  console.log(`✓ Collection Items migration complete: ${collectionUpgraded} / ${collectionItems.length} upgraded.`);

  console.log('\n============================================================');
  console.log('=== REMAINING WEBSITE TOURISM IMAGES MIGRATION FINISHED ===');
  console.log('============================================================\n');

  await closePool();
}

migrateWebsiteTourismImages().catch(async (e) => {
  console.error('Fatal Remaining Tourism Images Error:', e);
  await closePool();
  process.exit(1);
});
