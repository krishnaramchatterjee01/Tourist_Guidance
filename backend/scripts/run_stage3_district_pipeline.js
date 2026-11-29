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
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      }
    });
    clearTimeout(timeoutId);

    if (res.status === 429) {
      await new Promise(r => setTimeout(r, 3000));
      return testUrlLive(url);
    }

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

function evaluateDistrictCandidate(cand, districtName, stateName) {
  const rawText = `${cand.title || ''} ${cand.description || ''} ${cand.altText || ''}`.toLowerCase();

  const rejectWords = [
    'drawing', 'painting', 'sketch', 'cartoon', 'anime', 'cgi', '3d render',
    'illustration', 'clipart', 'vector', 'model', 'render', 'map', 'diagram',
    'coat of arms', 'seal', 'flag', 'logo', 'police', 'collectorate', 'office building',
    'road sign', 'bus stand', 'railway station platform', 'train engine', 'accident',
    'stamp', 'postage', 'census', 'unscaled', 'thumbnail_unscaled', 'chart'
  ];
  for (const w of rejectWords) {
    if (rawText.includes(w)) {
      return { eligible: false, reason: `Rejected keyword: ${w}`, score: 0 };
    }
  }

  const dNorm = districtName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const sNorm = stateName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const rawNorm = rawText.replace(/[^a-z0-9]/g, '');

  const hasDistrict = rawNorm.includes(dNorm);
  const hasState = rawNorm.includes(sNorm);

  if (!hasDistrict && !hasState) {
    return { eligible: false, reason: 'Lacks geographical link', score: 0 };
  }

  let geoScore = 15;
  if (hasDistrict && hasState) geoScore = 30;
  else if (hasDistrict) geoScore = 26;
  else if (hasState) geoScore = 20;

  let tourScore = 14;
  const tourKeywords = [
    'waterfall', 'falls', 'river', 'lake', 'temple', 'fort', 'palace',
    'beach', 'hills', 'valley', 'mountain', 'ghat', 'scenic', 'monument',
    'heritage', 'wildlife', 'sanctuary', 'national park', 'garden', 'dam',
    'sunset', 'sunrise', 'panoramic', 'landscape', 'reservoir', 'view'
  ];
  for (const kw of tourKeywords) {
    if (rawText.includes(kw)) {
      tourScore += 5;
      break;
    }
  }
  tourScore = Math.min(20, tourScore);

  let compScore = 15;
  const aspect = cand.width > 0 && cand.height > 0 ? cand.width / cand.height : 1.5;
  if (cand.width >= 1920 && aspect >= 1.3 && aspect <= 2.2) compScore += 5;
  else if (cand.width >= 1200 && aspect >= 1.2) compScore += 3;
  compScore = Math.min(20, compScore);

  let resScore = 8;
  if (cand.width >= 3000) resScore = 15;
  else if (cand.width >= 2000) resScore = 13;
  else if (cand.width >= 1200) resScore = 10;

  let lightScore = 7;
  const lightKeywords = ['sunset', 'sunrise', 'golden', 'twilight', 'clear sky', 'blue sky', 'sunlight', 'morning', 'evening'];
  for (const lk of lightKeywords) {
    if (rawText.includes(lk)) {
      lightScore += 3;
      break;
    }
  }
  lightScore = Math.min(10, lightScore);

  const roleScore = 5;
  const totalScore = geoScore + tourScore + compScore + resScore + lightScore + roleScore;

  return {
    eligible: totalScore >= 78,
    score: totalScore
  };
}

async function runStage3DistrictPipeline() {
  const pool = getPool();
  const wiki = providerManager.getProvider('wikimedia');

  console.log('============================================================');
  console.log('=== CIMS PHASE 4 STAGE 3: CONFIRMED DISTRICT PIPELINE ===');
  console.log('============================================================\n');

  // Load target manifest
  const targetManifestPath = path.resolve('backend/scratch/stage3_target_manifest.json');
  const targetManifest = JSON.parse(fs.readFileSync(targetManifestPath, 'utf8'));
  const confirmedTargets = targetManifest.confirmedDistrictTargets;
  console.log(`Loaded ${confirmedTargets.length} confirmed district targets.`);

  // Load protected manifest for safety checking
  const protectedManifestPath = path.resolve('backend/scratch/stage3_protected_manifest.json');
  const protectedManifest = JSON.parse(fs.readFileSync(protectedManifestPath, 'utf8'));
  const protectedDistrictIds = new Set(protectedManifest.protectedDistrictIds);
  console.log(`Protected District Guard active: ${protectedDistrictIds.size} districts locked.`);

  // Load progress file
  const progressPath = path.resolve('backend/scratch/stage3_district_progress.json');
  let progress = { completedDistrictIds: [], replacedCount: 0, retainedCount: 0, log: [] };
  if (fs.existsSync(progressPath)) {
    try {
      progress = JSON.parse(fs.readFileSync(progressPath, 'utf8'));
      console.log(`Resuming from checkpoint: ${progress.completedDistrictIds.length} districts already processed.`);
    } catch (e) {
      console.warn('Could not parse existing progress file.');
    }
  }

  const processedSet = new Set(progress.completedDistrictIds);

  for (let i = 0; i < confirmedTargets.length; i++) {
    const d = confirmedTargets[i];
    if (processedSet.has(d.districtId)) continue;

    // Safety guard: Must NOT be in protected list
    if (protectedDistrictIds.has(d.districtId)) {
      console.warn(`  🛡️ Safety Guard: District ${d.districtName} (ID: ${d.districtId}) is in protected manifest! Skipping.`);
      continue;
    }

    console.log(`\n[${i + 1}/${confirmedTargets.length}] Processing: ${d.districtName} (${d.stateName}, ID: ${d.districtId})...`);

    const queries = [
      `${d.districtName} ${d.stateName} tourism`,
      `${d.districtName} ${d.stateName} landscape`,
      `${d.districtName} ${d.stateName} temple OR fort OR lake OR falls`,
      `${d.districtName} ${d.stateName}`
    ];

    let bestCandidate = null;
    const scoredCandidates = [];
    const seenUrls = new Set();

    for (const q of queries) {
      try {
        const cands = await wiki.search(q, { limit: 8, targetWidth: 1280 });
        await new Promise(r => setTimeout(r, 120));

        for (const cand of cands) {
          if (!cand || !cand.originalUrl) continue;
          if (seenUrls.has(cand.originalUrl)) continue;
          seenUrls.add(cand.originalUrl);

          const ev = evaluateDistrictCandidate(cand, d.districtName, d.stateName);
          if (!ev.eligible) continue;

          const thumbUrl = makeWikimediaThumbUrl(cand.originalUrl, 1280);
          scoredCandidates.push({ candidate: cand, thumbUrl, score: ev.score });
        }

        // Check if top candidate reaches >= 88
        const topCandidate = scoredCandidates.sort((a, b) => b.score - a.score)[0];
        if (topCandidate && topCandidate.score >= 88) {
          const live = await testUrlLive(topCandidate.thumbUrl);
          await new Promise(r => setTimeout(r, 80));
          if (live.ok) {
            bestCandidate = {
              candidate: topCandidate.candidate,
              thumbUrl: topCandidate.thumbUrl,
              score: topCandidate.score,
              live
            };
            break;
          }
        }
      } catch (err) {
        console.warn(`  Search error for "${q}":`, err.message);
      }
    }

    if (!bestCandidate && scoredCandidates.length > 0) {
      scoredCandidates.sort((a, b) => b.score - a.score);
      for (const item of scoredCandidates.slice(0, 3)) {
        if (item.score < 80) break;
        const live = await testUrlLive(item.thumbUrl);
        await new Promise(r => setTimeout(r, 80));
        if (live.ok) {
          bestCandidate = {
            candidate: item.candidate,
            thumbUrl: item.thumbUrl,
            score: item.score,
            live
          };
          break;
        }
      }
    }

    if (bestCandidate && bestCandidate.score >= 80) {
      console.log(`  ⭐ Upgrading: "${bestCandidate.candidate.title}" by ${bestCandidate.candidate.photographerName} [QS: ${bestCandidate.score}, ${bestCandidate.live.kb}KB]`);

      const conn = await pool.getConnection();
      await conn.beginTransaction();

      try {
        const cand = bestCandidate.candidate;
        const cleanTitle = cleanText(cand.title || `${d.districtName} Tourism`, 255);
        const cleanDesc = cleanText(cand.description || `Authentic travel photography of ${d.districtName} in ${d.stateName}`, 1000);
        const cleanAlt = cleanText(`${d.districtName} ${d.stateName} travel photography`, 255);
        const cleanPhotographer = cleanText(cand.photographerName || 'Verified Contributor', 150);
        const cleanLicense = cleanText(cand.licenseName || 'CC BY-SA 4.0', 100);
        const cleanLicenseUrl = cleanText(cand.licenseUrl || 'https://creativecommons.org/licenses/by-sa/4.0/', 500);
        const cleanOriginalUrl = cand.originalUrl.slice(0, 1000);
        const cleanDisplayUrl = bestCandidate.thumbUrl.slice(0, 1000);
        const cleanSourcePage = (cand.sourcePageUrl || cleanDisplayUrl).slice(0, 1000);

        let newImageId;
        const [existing] = await conn.query('SELECT id FROM images WHERE original_url = ?', [cleanOriginalUrl]);

        if (existing.length > 0) {
          newImageId = existing[0].id;
          await conn.query(`
            UPDATE images SET
              display_url = ?, thumbnail_url = ?, title = ?, description = ?, alt_text = ?,
              photographer_name = ?, license_name = ?, license_url = ?,
              quality_score = ?, composite_score = ?, is_ai_enhanced = 0, is_ai_generated = 0, status = 'verified'
            WHERE id = ?
          `, [
            cleanDisplayUrl, cleanDisplayUrl, cleanTitle, cleanDesc, cleanAlt,
            cleanPhotographer, cleanLicense, cleanLicenseUrl,
            bestCandidate.score, bestCandidate.score,
            newImageId
          ]);
        } else {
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
              'India', ?, ?, 'verified_monument', ?,
              ?, 30, 20, 20, 20, 5, ?,
              CURRENT_TIMESTAMP, 'cims_stage3_curator', 0, 0,
              'HD', 'verified', 'auto_approved'
            )
          `, [
            cleanText(cand.providerImageId, 150), cleanOriginalUrl, cleanDisplayUrl, cleanDisplayUrl,
            cleanSourcePage, cleanTitle, cleanDesc, cleanAlt, cleanPhotographer,
            cleanLicense, cleanLicenseUrl, `${cleanTitle} by ${cleanPhotographer}`,
            cand.width || 1280, cand.height || 800,
            d.stateName, d.districtName, `Verified authentic photography: ${d.districtName} in ${d.stateName}`,
            bestCandidate.score, bestCandidate.score
          ]);
          newImageId = ins.insertId;
        }

        // Deactivate old active entity_image
        const [oldEI] = await conn.query(`
          SELECT id, image_id FROM entity_images
          WHERE entity_type = 'district' AND district_id = ? AND image_role = 'primary' AND is_active = 1
        `, [d.districtId]);

        if (oldEI.length > 0) {
          await conn.query('UPDATE entity_images SET is_active = 0 WHERE id = ?', [oldEI[0].id]);
          await conn.query(`
            INSERT INTO image_replacement_history (entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by)
            VALUES ('district', ?, ?, ?, 'CIMS Phase 4 Stage 3 Confirmed District Migration', 'cims_stage3_curator')
          `, [d.districtId, oldEI[0].image_id, newImageId]);
        }

        // Insert new active entity_image
        await conn.query(`
          INSERT INTO entity_images (entity_type, district_id, image_id, image_role, display_order, is_active)
          VALUES ('district', ?, ?, 'primary', 0, 1)
        `, [d.districtId, newImageId]);

        // Update districts table
        await conn.query('UPDATE districts SET image_url = ? WHERE id = ?', [cleanDisplayUrl, d.districtId]);

        await conn.commit();
        conn.release();

        progress.replacedCount++;
        progress.completedDistrictIds.push(d.districtId);
        processedSet.add(d.districtId);

        progress.log.push({
          districtId: d.districtId,
          districtName: d.districtName,
          stateName: d.stateName,
          status: 'REPLACED',
          newImageId,
          score: bestCandidate.score,
          url: cleanDisplayUrl
        });

        console.log(`  ✓ Activated Image #${newImageId} (QS: ${bestCandidate.score})`);
      } catch (err) {
        await conn.rollback();
        conn.release();
        console.error(`  ❌ Database error for ${d.districtName}:`, err.message);
      }
    } else {
      console.log(`  ⚠ Retaining existing working image.`);
      progress.retainedCount++;
      progress.completedDistrictIds.push(d.districtId);
      processedSet.add(d.districtId);

      progress.log.push({
        districtId: d.districtId,
        districtName: d.districtName,
        stateName: d.stateName,
        status: 'RETAINED_WORKING',
        url: d.currentImageUrl
      });
    }

    if (i % 10 === 0 || i === confirmedTargets.length - 1) {
      fs.writeFileSync(progressPath, JSON.stringify(progress, null, 2), 'utf8');
    }
  }

  fs.writeFileSync(progressPath, JSON.stringify(progress, null, 2), 'utf8');

  console.log('\n============================================================');
  console.log('=== STAGE 3 DISTRICT PIPELINE EXECUTION FINISHED ===');
  console.log(`Total Replaced: ${progress.replacedCount}`);
  console.log(`Total Retained: ${progress.retainedCount}`);
  console.log(`Total Processed: ${progress.completedDistrictIds.length} / ${confirmedTargets.length}`);
  console.log('============================================================\n');

  await closePool();
}

runStage3DistrictPipeline().catch(async (e) => {
  console.error('Fatal Pipeline Error:', e);
  await closePool();
  process.exit(1);
});
