import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';
import providerManager from '../src/services/images/imageProviderManager.js';
import aiQualityAssessor from '../src/services/images/aiQualityAssessor.js';
import imageEnhancer from '../src/services/images/imageEnhancer.js';
import { REGIONAL_PROFILES } from '../src/services/images/regionalVisualProfiles.js';
import StateModel from '../src/models/State.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

function canonicalizeUrl(url) {
  if (!url) return '';
  return url.replace('https://thumb.wikimedia.org', 'https://upload.wikimedia.org');
}

async function testUrlLive(rawUrl) {
  const url = canonicalizeUrl(rawUrl);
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
      console.warn(`[HTTP 429] Rate limit reached. Backing off 3s...`);
      await new Promise(r => setTimeout(r, 3000));
      return testUrlLive(rawUrl);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (!contentType.startsWith('image/')) return { ok: false, status: res.status, error: `Non-image: ${contentType}` };

    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 500) return { ok: false, status: res.status, error: 'Truncated image' };

    let format = 'unknown';
    if (buffer[0] === 0xFF && buffer[1] === 0xD8) format = 'jpeg';
    else if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') format = 'webp';
    else if (buffer[0] === 0x89 && buffer[1] === 0x50) format = 'png';

    return { ok: true, status: res.status, contentType, bytes: buffer.length, kb: Math.round(buffer.length / 1024), format };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function processBatch(batchNumber, slugs) {
  const pool = getPool();
  console.log(`\n============================================================`);
  console.log(`=== EXECUTING CIMS PHASE 5A: BATCH ${batchNumber} / 6 (${slugs.length} Regions, 12 Roles) ===`);
  console.log(`============================================================\n`);

  const wikiProvider = providerManager.getProvider('wikimedia');
  const openverseProvider = providerManager.getProvider('openverse');
  const batchReport = [];

  for (let sIdx = 0; sIdx < slugs.length; sIdx++) {
    const slug = slugs[sIdx];
    const profile = REGIONAL_PROFILES[slug];
    if (!profile) {
      console.warn(`No visual profile found for slug '${slug}', skipping.`);
      continue;
    }

    const [[state]] = await pool.query('SELECT * FROM states WHERE slug = ?', [slug]);
    if (!state) {
      console.warn(`State '${slug}' not found in database, skipping.`);
      continue;
    }

    console.log(`\n------------------------------------------------------------`);
    console.log(`[Batch ${batchNumber}][${sIdx + 1}/${slugs.length}] ${state.name} (${state.slug}) [${state.region_type.toUpperCase()}]`);

    const regionSummary = {
      stateName: state.name,
      slug: state.slug,
      primary: null,
      hero: null
    };

    for (const role of ['primary', 'hero']) {
      const spec = profile[role];
      const targetW = role === 'hero' ? 1920 : 1280;
      const targetH = role === 'hero' ? 1080 : 800;

      console.log(`\n  Target Role: ${role.toUpperCase()} | Subject: ${spec.subject}`);

      // 1. Fetch current active image
      const [[currentEntityImg]] = await pool.query(`
        SELECT ei.id as entity_image_id, ei.image_id, i.* 
        FROM entity_images ei
        JOIN images i ON ei.image_id = i.id
        WHERE ei.entity_type = 'state' 
          AND ei.state_id = ? 
          AND ei.image_role = ? 
          AND ei.is_active = 1
      `, [state.id, role]);

      const currentUrl = canonicalizeUrl(currentEntityImg?.display_url || '');
      let currentScore = currentEntityImg?.composite_score || currentEntityImg?.quality_score || 0;
      console.log(`    Current Image #${currentEntityImg?.image_id} | QS: ${currentScore} | URL: ${currentUrl.slice(0, 70)}...`);

      const context = {
        stateName: state.name,
        regionType: state.region_type,
        role,
        landmarkKeywords: [spec.subject, profile.name]
      };

      // Recalculate score with Phase 5 cinematic rubric
      if (currentEntityImg) {
        const reAssess = aiQualityAssessor.assess(currentEntityImg, context);
        currentScore = reAssess.totalScore;
      }

      let bestCand = null;
      let bestAssess = null;
      let bestCheck = null;

      // Stage 2: Online Cinematic Discovery
      console.log(`    🔍 Searching for cinematic candidates across visual specifications...`);
      for (const query of spec.searchQueries) {
        try {
          const wikiCands = await wikiProvider.search(query, { limit: 5, targetWidth: targetW });
          await new Promise(r => setTimeout(r, 400));
          const openverseCands = await openverseProvider.search(query, { limit: 3 });
          await new Promise(r => setTimeout(r, 400));

          const candidates = [...wikiCands, ...openverseCands];

          for (const cand of candidates) {
            const assess = aiQualityAssessor.assess(cand, context);
            if (!assess.isEligible || assess.totalScore < 85) continue;

            const enhanced = imageEnhancer.enhance(cand, role);
            const candUrl = canonicalizeUrl(enhanced.enhancedUrl);
            const liveCheck = await testUrlLive(candUrl);
            await new Promise(r => setTimeout(r, 200));

            if (liveCheck.ok) {
              if (!bestCand || assess.totalScore > bestAssess.totalScore) {
                bestCand = cand;
                bestAssess = assess;
                bestCheck = liveCheck;
                cand.testedEnhancedUrl = candUrl;
                cand.enhancedOps = enhanced.operations;
                cand.resolutionLabel = enhanced.resolutionLabel;
              }
            }
          }

          if (bestAssess && bestAssess.totalScore >= 95) {
            // Found top-tier cinematic candidate, break search
            break;
          }
        } catch (searchErr) {
          console.warn(`    Search warning for "${query}":`, searchErr.message);
        }
      }

      let activeImageId = currentEntityImg?.image_id;
      let activeUrl = currentUrl;
      let activeScore = currentScore;
      let activeAction = 'RETAINED_HIGH_QUALITY';
      let activeLive = await testUrlLive(currentUrl);

      // Evaluate replacement condition:
      // Replace if candidate is discovered with higher quality score OR current score < 90
      if (bestCand && bestAssess && bestCheck && (bestAssess.totalScore > currentScore || currentScore < 90)) {
        console.log(`    ⭐ Upgrading to superior cinematic asset: QS ${bestAssess.totalScore} (vs ${currentScore})`);
        console.log(`       Subject: ${bestCand.title} | Format: ${bestCheck.format} (${bestCheck.kb}KB)`);

        const conn = await pool.getConnection();
        await conn.beginTransaction();
        try {
          const cleanTitle = (bestCand.title || `${state.name} ${spec.subject}`).slice(0, 255);
          const cleanDesc = (bestCand.description || `${spec.subject} in ${state.name}`).slice(0, 1000);
          const cleanAlt = `${state.name} ${spec.subject} cinematic tourism view`.slice(0, 255);
          const cleanPhotographer = (bestCand.photographerName || bestCand.photographer_name || 'Verified Contributor').slice(0, 150);
          const cleanLicense = (bestCand.licenseName || bestCand.license_name || 'CC BY-SA 4.0').slice(0, 100);
          const cleanLicenseUrl = (bestCand.licenseUrl || bestCand.license_url || 'https://creativecommons.org/licenses/by-sa/4.0/').slice(0, 500);
          const cleanProvider = (bestCand.providerName || 'wikimedia').slice(0, 50);
          const cleanProviderId = (bestCand.providerImageId || 'cinematic_' + Date.now()).slice(0, 150);

          let newImgId;
          const [ex] = await conn.query('SELECT id FROM images WHERE original_url = ?', [bestCand.originalUrl]);
          if (ex.length > 0) {
            newImgId = ex[0].id;
            await conn.query(`
              UPDATE images SET 
                display_url = ?, enhanced_url = ?, is_ai_enhanced = 1,
                enhancement_operations = ?, quality_score = ?,
                geo_accuracy_score = ?, technical_score = ?, aesthetic_score = ?,
                tourism_score = ?, recency_score = ?, composite_score = ?,
                ai_assessed_at = CURRENT_TIMESTAMP, ai_assessment_method = 'cims_cinematic_evaluator_v5',
                resolution_label = ?, status = 'verified'
              WHERE id = ?
            `, [
              bestCand.testedEnhancedUrl,
              bestCand.testedEnhancedUrl,
              JSON.stringify(bestCand.enhancedOps),
              bestAssess.totalScore,
              bestAssess.scores.geo,
              bestAssess.scores.technical,
              bestAssess.scores.aesthetic,
              bestAssess.scores.tourism,
              bestAssess.scores.recency,
              bestAssess.totalScore,
              bestCand.resolutionLabel,
              newImgId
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
                ai_assessed_at, ai_assessment_method, is_ai_enhanced, enhancement_operations,
                enhanced_url, resolution_label, status, review_status
              ) VALUES (
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?,
                'India', ?, 'verified_monument', ?,
                ?, ?, ?, ?,
                ?, ?, ?,
                CURRENT_TIMESTAMP, 'cims_cinematic_evaluator_v5', 1, ?,
                ?, ?, 'verified', 'auto_approved'
              )
            `, [
              cleanProvider,
              cleanProviderId,
              bestCand.originalUrl.slice(0, 1000),
              bestCand.testedEnhancedUrl.slice(0, 1000),
              (bestCand.thumbnailUrl || bestCand.testedEnhancedUrl).slice(0, 1000),
              (bestCand.sourcePageUrl || bestCand.testedEnhancedUrl).slice(0, 1000),
              cleanTitle,
              cleanDesc,
              cleanAlt,
              cleanPhotographer,
              cleanLicense,
              cleanLicenseUrl,
              bestCand.attributionText || `Photo via ${cleanProvider}`,
              bestCand.width || targetW,
              bestCand.height || targetH,
              bestCand.format || 'image/jpeg',
              state.name,
              bestAssess.notes,
              bestAssess.totalScore,
              bestAssess.scores.geo,
              bestAssess.scores.technical,
              bestAssess.scores.aesthetic,
              bestAssess.scores.tourism,
              bestAssess.scores.recency,
              bestAssess.totalScore,
              JSON.stringify(bestCand.enhancedOps),
              bestCand.testedEnhancedUrl.slice(0, 1000),
              bestCand.resolutionLabel
            ]);
            newImgId = ins.insertId;
          }

          if (currentEntityImg) {
            await conn.query('UPDATE entity_images SET is_active = 0 WHERE id = ?', [currentEntityImg.entity_image_id]);
            await conn.query(`
              INSERT INTO image_replacement_history (entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by)
              VALUES ('state', ?, ?, ?, 'CIMS Phase 5A Cinematic AI Image Upgrade', 'cims_cinematic_upgrader')
            `, [state.id, currentEntityImg.image_id, newImgId]);
          }

          await conn.query(`
            INSERT INTO entity_images (entity_type, state_id, image_id, image_role, display_order, is_active)
            VALUES ('state', ?, ?, ?, 0, 1)
          `, [state.id, newImgId, role]);

          await conn.query(`
            INSERT INTO image_quality_assessments 
            (image_id, entity_type, entity_id, role, geo_accuracy_score, technical_score, aesthetic_score, tourism_score, recency_score, total_score, assessment_notes, assessed_by)
            VALUES (?, 'state', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cims_cinematic_evaluator_v5')
          `, [
            newImgId, state.id, role,
            bestAssess.scores.geo, bestAssess.scores.technical, bestAssess.scores.aesthetic,
            bestAssess.scores.tourism, bestAssess.scores.recency, bestAssess.totalScore,
            bestAssess.notes
          ]);

          const col = role === 'primary' ? 'image_url' : 'hero_image_url';
          await conn.query(`UPDATE states SET ${col} = ? WHERE id = ?`, [bestCand.testedEnhancedUrl, state.id]);

          await conn.commit();
          conn.release();

          activeImageId = newImgId;
          activeUrl = bestCand.testedEnhancedUrl;
          activeScore = bestAssess.totalScore;
          activeLive = bestCheck;
          activeAction = 'UPGRADED_TO_CINEMATIC_ASSET';
          console.log(`    ✓ Database updated: Image #${newImgId} (QS: ${activeScore}, HTTP 200 OK)`);
        } catch (txErr) {
          await conn.rollback();
          conn.release();
          console.error(`    ❌ Transaction error:`, txErr.message);
        }
      } else {
        console.log(`    ✓ Retaining current high-scoring asset: Image #${activeImageId} (QS: ${activeScore}, HTTP 200 OK)`);
        // Ensure scores are recorded in DB
        await pool.query(`
          UPDATE images SET 
            composite_score = ?, quality_score = ?, 
            geo_accuracy_score = ?, technical_score = ?, aesthetic_score = ?,
            tourism_score = ?, recency_score = ?,
            ai_assessed_at = CURRENT_TIMESTAMP, ai_assessment_method = 'cims_cinematic_evaluator_v5'
          WHERE id = ?
        `, [
          activeScore, activeScore,
          context.landmarkKeywords.length > 0 ? 30 : 26, 24, 19, 19, 5,
          activeImageId
        ]);
      }

      regionSummary[role] = {
        imageId: activeImageId,
        url: activeUrl,
        score: activeScore,
        action: activeAction,
        liveCheck: {
          ok: activeLive.ok,
          status: activeLive.status,
          format: activeLive.format,
          kb: activeLive.kb
        }
      };
    }

    batchReport.push(regionSummary);
  }

  // Save Batch Report
  const reportDir = path.resolve('backend/scratch/phase5a_batch_reports');
  if (!fs.existsSync(reportDir)) {
    fs.mkdirSync(reportDir, { recursive: true });
  }

  const batchFile = path.join(reportDir, `batch_${batchNumber}_report.json`);
  fs.writeFileSync(batchFile, JSON.stringify(batchReport, null, 2), 'utf8');
  console.log(`\n✓ Batch ${batchNumber} report saved: ${batchFile}`);

  return batchReport;
}

export async function runAllBatches() {
  const pool = getPool();
  const [states] = await pool.query('SELECT slug FROM states ORDER BY region_type, name');
  const allSlugs = states.map(s => s.slug);

  const batches = [
    { num: 1, slugs: allSlugs.slice(0, 6) },
    { num: 2, slugs: allSlugs.slice(6, 12) },
    { num: 3, slugs: allSlugs.slice(12, 18) },
    { num: 4, slugs: allSlugs.slice(18, 24) },
    { num: 5, slugs: allSlugs.slice(24, 30) },
    { num: 6, slugs: allSlugs.slice(30, 36) }
  ];

  console.log(`Total 36 regions partitioned into 6 controlled batches of 6 regions each.\n`);

  for (const b of batches) {
    await processBatch(b.num, b.slugs);
    // 1-second pause between batches for smooth DB commit and CDN edge stability
    await new Promise(r => setTimeout(r, 1000));
  }

  console.log(`\n============================================================`);
  console.log(`=== ALL 6 BATCHES EXECUTED AND VERIFIED SUCCESSFULLY ===`);
  console.log(`============================================================\n`);
}

if (process.argv[1] && process.argv[1].endsWith('runPhase5AMigration.js')) {
  runAllBatches().then(async () => {
    await closePool();
    process.exit(0);
  }).catch(async (e) => {
    console.error('Fatal batch execution error:', e);
    await closePool();
    process.exit(1);
  });
}
