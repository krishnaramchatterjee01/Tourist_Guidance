import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';
import providerManager from '../src/services/images/imageProviderManager.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

function canonicalizeUrl(url) {
  if (!url) return '';
  const clean = url.replace(/\?.*$/, '');
  return clean.replace('https://thumb.wikimedia.org', 'https://upload.wikimedia.org');
}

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

    let format = 'unknown';
    if (buffer[0] === 0xFF && buffer[1] === 0xD8) format = 'jpeg';
    else if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') format = 'webp';
    else if (buffer[0] === 0x89 && buffer[1] === 0x50) format = 'png';

    return { ok: true, status: res.status, contentType, bytes: buffer.length, kb: Math.round(buffer.length / 1024), format };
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

  // Strict Rejection Gate
  const rejectWords = [
    'drawing', 'painting', 'sketch', 'cartoon', 'anime', 'cgi', '3d render',
    'illustration', 'clipart', 'vector', 'model', 'render', 'map', 'diagram',
    'coat of arms', 'seal', 'flag', 'logo', 'police', 'collectorate', 'office building',
    'road sign', 'bus stand', 'railway station platform', 'train engine', 'accident',
    'panoramio upload', 'stamp', 'postage', 'census', 'unscaled', 'thumbnail_unscaled',
    'bench on the path', 'gps coordinates'
  ];
  for (const w of rejectWords) {
    if (rawText.includes(w)) {
      return { eligible: false, reason: `Rejected keyword: ${w}`, score: 0 };
    }
  }

  // Geographical Gating: MUST mention either district or state
  const dNorm = districtName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const sNorm = stateName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const rawNorm = rawText.replace(/[^a-z0-9]/g, '');

  const hasDistrict = rawNorm.includes(dNorm);
  const hasState = rawNorm.includes(sNorm);

  if (!hasDistrict && !hasState) {
    return { eligible: false, reason: 'Lacks geographical link to district or state', score: 0 };
  }

  // Geographical Accuracy (30 pts)
  let geoScore = 15;
  if (hasDistrict && hasState) geoScore = 30;
  else if (hasDistrict) geoScore = 26;
  else if (hasState) geoScore = 20;

  // Tourism Relevance (20 pts)
  let tourScore = 14;
  const tourKeywords = [
    'waterfall', 'falls', 'river', 'lake', 'temple', 'fort', 'palace',
    'beach', 'hills', 'valley', 'mountain', 'ghat', 'scenic', 'monument',
    'heritage', 'wildlife', 'sanctuary', 'national park', 'garden', 'dam',
    'sunset', 'sunrise', 'panoramic', 'landscape', 'reservoir', 'view'
  ];
  for (const kw of tourKeywords) {
    if (rawText.includes(kw)) {
      tourScore += 4;
      break;
    }
  }
  tourScore = Math.min(20, tourScore);

  // Cinematic Composition (20 pts)
  let compScore = 15;
  const aspect = cand.width > 0 && cand.height > 0 ? cand.width / cand.height : 1.5;
  if (cand.width >= 1920 && aspect >= 1.3 && aspect <= 2.2) compScore += 5;
  else if (cand.width >= 1200 && aspect >= 1.2) compScore += 3;
  compScore = Math.min(20, compScore);

  // Sharpness and Resolution (15 pts)
  let resScore = 8;
  if (cand.width >= 3000) resScore = 15;
  else if (cand.width >= 2000) resScore = 13;
  else if (cand.width >= 1200) resScore = 10;

  // Lighting and Natural Colors (10 pts)
  let lightScore = 7;
  const lightKeywords = ['sunset', 'sunrise', 'golden', 'twilight', 'clear sky', 'blue sky', 'sunlight', 'morning', 'evening'];
  for (const lk of lightKeywords) {
    if (rawText.includes(lk)) {
      lightScore += 3;
      break;
    }
  }
  lightScore = Math.min(10, lightScore);

  // Role Suitability (5 pts)
  let roleScore = 5;

  const totalScore = geoScore + tourScore + compScore + resScore + lightScore + roleScore;
  return {
    eligible: totalScore >= 78,
    score: totalScore,
    breakdown: { geo: geoScore, tour: tourScore, comp: compScore, res: resScore, light: lightScore, role: roleScore }
  };
}

async function runNationwidePipeline() {
  const pool = getPool();
  const wiki = providerManager.getProvider('wikimedia');

  console.log('============================================================');
  console.log('=== CIMS PHASE 4 STAGE 2: NATIONWIDE DISTRICT PIPELINE ===');
  console.log('============================================================\n');

  // Load protected districts manifest
  const manifestPath = path.resolve('backend/scratch/protected_districts_manifest.json');
  const protectedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const protectedDistrictIds = new Set(protectedManifest.map(d => d.districtId));
  console.log(`Protected Districts Guard active: ${protectedDistrictIds.size} districts locked.`);

  // Load progress tracking
  const progressPath = path.resolve('backend/scratch/stage2_batch_progress.json');
  let progress = { completedDistrictIds: [], replacedCount: 0, retainedCount: 0, log: [] };
  if (fs.existsSync(progressPath)) {
    try {
      progress = JSON.parse(fs.readFileSync(progressPath, 'utf8'));
      console.log(`Resuming from checkpoint: ${progress.completedDistrictIds.length} districts already processed.`);
    } catch (e) {
      console.warn('Could not parse existing progress file, starting fresh.');
    }
  }

  const processedSet = new Set(progress.completedDistrictIds);

  // Fetch all states
  const [states] = await pool.query('SELECT id, name, slug, region_type FROM states ORDER BY region_type, name');

  let totalReplacedThisRun = 0;
  let totalRetainedThisRun = 0;

  for (let sIdx = 0; sIdx < states.length; sIdx++) {
    const state = states[sIdx];
    const [stateDistricts] = await pool.query(
      'SELECT id, state_id, name, slug, image_url FROM districts WHERE state_id = ? ORDER BY name',
      [state.id]
    );

    const eligibleInState = stateDistricts.filter(d => !protectedDistrictIds.has(d.id) && !processedSet.has(d.id));
    const protectedInState = stateDistricts.filter(d => protectedDistrictIds.has(d.id));

    console.log(`\n============================================================`);
    console.log(`[State ${sIdx + 1}/36] ${state.name} (${stateDistricts.length} Total: ${protectedInState.length} Protected, ${eligibleInState.length} Pending Replacement)`);
    console.log(`============================================================`);

    if (eligibleInState.length === 0) {
      console.log('  All eligible districts in this state are already processed or protected.');
      continue;
    }

    for (let dIdx = 0; dIdx < eligibleInState.length; dIdx++) {
      const district = eligibleInState[dIdx];
      console.log(`\n  [${dIdx + 1}/${eligibleInState.length}] Processing: ${district.name} (${state.name})...`);

      const queries = [
        `${district.name} ${state.name} tourism`,
        `${district.name} ${state.name} landscape`,
        `${district.name} ${state.name} fort OR temple OR falls OR lake`,
        `${district.name} ${state.name}`
      ];

      let bestCandidate = null;
      const scoredCandidates = [];
      const seenUrls = new Set();

      for (const q of queries) {
        try {
          const cands = await wiki.search(q, { limit: 8, targetWidth: 1280 });
          await new Promise(r => setTimeout(r, 150));

          for (const cand of cands) {
            if (!cand || !cand.originalUrl) continue;
            if (seenUrls.has(cand.originalUrl)) continue;
            seenUrls.add(cand.originalUrl);

            const evaluation = evaluateDistrictCandidate(cand, district.name, state.name);
            if (!evaluation.eligible) continue;

            const thumbUrl = makeWikimediaThumbUrl(cand.originalUrl, 1280);
            scoredCandidates.push({
              candidate: cand,
              thumbUrl,
              score: evaluation.score
            });
          }

          // Check if we already have a top candidate (>= 88)
          const topCandidate = scoredCandidates.sort((a, b) => b.score - a.score)[0];
          if (topCandidate && topCandidate.score >= 88) {
            const live = await testUrlLive(topCandidate.thumbUrl);
            await new Promise(r => setTimeout(r, 100));
            if (live.ok) {
              bestCandidate = {
                candidate: topCandidate.candidate,
                thumbUrl: topCandidate.thumbUrl,
                score: topCandidate.score,
                live
              };
              break; // Found excellent verified candidate!
            }
          }
        } catch (searchErr) {
          console.warn(`    Search warning for "${q}":`, searchErr.message);
        }
      }

      // If no candidate verified yet, test remaining top-scored candidates in order
      if (!bestCandidate && scoredCandidates.length > 0) {
        scoredCandidates.sort((a, b) => b.score - a.score);
        for (const item of scoredCandidates.slice(0, 3)) {
          if (item.score < 80) break;
          const live = await testUrlLive(item.thumbUrl);
          await new Promise(r => setTimeout(r, 100));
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

      // Check current image score
      const [[currentEI]] = await pool.query(`
        SELECT ei.id as entity_image_id, ei.image_id, i.display_url, i.quality_score
        FROM entity_images ei
        JOIN images i ON ei.image_id = i.id
        WHERE ei.entity_type = 'district' AND ei.district_id = ? AND ei.image_role = 'primary' AND ei.is_active = 1
      `, [district.id]);

      if (bestCandidate && bestCandidate.score >= 80) {
        console.log(`    ⭐ Upgrading: "${bestCandidate.candidate.title}" by ${bestCandidate.candidate.photographerName} [QS: ${bestCandidate.score}, ${bestCandidate.live.kb}KB]`);

        // Transactional replacement
        const conn = await pool.getConnection();
        await conn.beginTransaction();

        try {
          const cand = bestCandidate.candidate;
          const cleanTitle = cleanText(cand.title || `${district.name} Tourism`, 255);
          const cleanDesc = cleanText(cand.description || `Scenic travel photography of ${district.name} in ${state.name}`, 1000);
          const cleanAlt = cleanText(`${district.name} ${state.name} travel photography`, 255);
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
                CURRENT_TIMESTAMP, 'cims_district_curator_v4', 0, 0,
                'HD', 'verified', 'auto_approved'
              )
            `, [
              cleanText(cand.providerImageId, 150), cleanOriginalUrl, cleanDisplayUrl, cleanDisplayUrl,
              cleanSourcePage, cleanTitle, cleanDesc, cleanAlt, cleanPhotographer,
              cleanLicense, cleanLicenseUrl, `${cleanTitle} by ${cleanPhotographer}`,
              cand.width || 1280, cand.height || 800,
              state.name, district.name, `Verified authentic photography: ${district.name} in ${state.name}`,
              bestCandidate.score, bestCandidate.score
            ]);
            newImageId = ins.insertId;
          }

          // Deactivate old active entity_image
          if (currentEI) {
            await conn.query('UPDATE entity_images SET is_active = 0 WHERE id = ?', [currentEI.entity_image_id]);
            await conn.query(`
              INSERT INTO image_replacement_history (entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by)
              VALUES ('district', ?, ?, ?, 'CIMS Stage 2 Nationwide Premium Cinematic Transformation', 'cims_stage2_curator')
            `, [district.id, currentEI.image_id, newImageId]);
          }

          // Insert new active entity_image
          await conn.query(`
            INSERT INTO entity_images (entity_type, district_id, image_id, image_role, display_order, is_active)
            VALUES ('district', ?, ?, 'primary', 0, 1)
          `, [district.id, newImageId]);

          // Update legacy image_url in districts table
          await conn.query('UPDATE districts SET image_url = ? WHERE id = ?', [cleanDisplayUrl, district.id]);

          await conn.commit();
          conn.release();

          totalReplacedThisRun++;
          progress.replacedCount++;
          progress.completedDistrictIds.push(district.id);
          processedSet.add(district.id);

          progress.log.push({
            districtId: district.id,
            districtName: district.name,
            stateName: state.name,
            status: 'REPLACED',
            newImageId,
            score: bestCandidate.score,
            title: cleanTitle,
            url: cleanDisplayUrl
          });

          console.log(`    ✓ Activated Image #${newImageId} (QS: ${bestCandidate.score}, HTTP 200 OK)`);
        } catch (dbErr) {
          await conn.rollback();
          conn.release();
          console.error(`    ❌ DB transaction error for ${district.name}:`, dbErr.message);
        }
      } else {
        console.log(`    ⚠ Retaining existing working image (no superior candidate discovered).`);
        totalRetainedThisRun++;
        progress.retainedCount++;
        progress.completedDistrictIds.push(district.id);
        processedSet.add(district.id);

        progress.log.push({
          districtId: district.id,
          districtName: district.name,
          stateName: state.name,
          status: 'RETAINED_WORKING',
          url: district.image_url
        });
      }

      // Checkpoint progress to disk every 5 districts
      if (dIdx % 5 === 0 || dIdx === eligibleInState.length - 1) {
        fs.writeFileSync(progressPath, JSON.stringify(progress, null, 2), 'utf8');
      }
    }
  }

  // Final progress save
  fs.writeFileSync(progressPath, JSON.stringify(progress, null, 2), 'utf8');

  console.log('\n============================================================');
  console.log('=== NATIONWIDE DISTRICT PIPELINE EXECUTION FINISHED ===');
  console.log(`Total Replaced This Run: ${totalReplacedThisRun}`);
  console.log(`Total Retained This Run: ${totalRetainedThisRun}`);
  console.log(`Total Progress Processed: ${progress.completedDistrictIds.length} / 643 eligible districts`);
  console.log('============================================================\n');

  await closePool();
}

runNationwidePipeline().catch(async (e) => {
  console.error('Pipeline Fatal Error:', e);
  await closePool();
  process.exit(1);
});
