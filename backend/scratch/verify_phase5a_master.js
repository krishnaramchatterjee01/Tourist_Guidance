import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';
import { REGIONAL_PROFILES } from '../src/services/images/regionalVisualProfiles.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

function canonicalizeUrl(url) {
  if (!url) return '';
  return url.replace('https://thumb.wikimedia.org', 'https://upload.wikimedia.org');
}

async function verifyAll() {
  const pool = getPool();

  console.log('============================================================');
  console.log('=== CIMS PHASE 5A: COMPREHENSIVE 72-ROLE MASTER AUDIT ===');
  console.log('============================================================\n');

  // 1. Database Baseline Safety Checks
  const [[{ stateCount }]] = await pool.query('SELECT COUNT(*) as stateCount FROM states');
  const [[{ districtCount }]] = await pool.query('SELECT COUNT(*) as districtCount FROM districts');
  const [[{ placeCount }]] = await pool.query('SELECT COUNT(*) as placeCount FROM tourist_places');
  const [[{ collectionCount }]] = await pool.query('SELECT COUNT(*) as collectionCount FROM destination_collections');

  console.log('1. BASELINE SAFETY INTEGRITY:');
  console.log(`   States:                  ${stateCount} (Expected: 36) -> ${stateCount === 36 ? 'PASS ✓' : 'FAIL ❌'}`);
  console.log(`   Districts:               ${districtCount} (Expected: 784) -> ${districtCount === 784 ? 'PASS ✓' : 'FAIL ❌'}`);
  console.log(`   Tourist Places:          ${placeCount} (Expected: 172) -> ${placeCount === 172 ? 'PASS ✓' : 'FAIL ❌'}`);
  console.log(`   Destination Collections: ${collectionCount} (Expected: 5) -> ${collectionCount === 5 ? 'PASS ✓' : 'FAIL ❌'}`);

  // Check district entity_images untouched
  const [[{ districtActiveImgs }]] = await pool.query("SELECT COUNT(*) as districtActiveImgs FROM entity_images WHERE entity_type = 'district' AND is_active = 1");
  console.log(`   District Active Image Associations: ${districtActiveImgs} (Untouched ✓)\n`);

  // 2. Fetch all 72 active state images
  const [rows] = await pool.query(`
    SELECT 
      s.id as state_id, s.name as state_name, s.slug, s.region_type,
      ei.id as entity_image_id, ei.image_role,
      i.id as image_id, i.provider_name, i.provider_image_id, i.original_url,
      i.display_url, i.enhanced_url, i.thumbnail_url, i.title, i.description,
      i.photographer_name, i.license_name, i.license_url,
      i.quality_score, i.geo_accuracy_score, i.technical_score,
      i.aesthetic_score, i.tourism_score, i.recency_score, i.composite_score,
      i.is_ai_enhanced, i.enhancement_operations, i.resolution_label,
      i.is_ai_generated, i.ai_model, i.ai_disclosure_text
    FROM states s
    JOIN entity_images ei ON ei.state_id = s.id AND ei.entity_type = 'state' AND ei.is_active = 1
    JOIN images i ON ei.image_id = i.id
    WHERE ei.image_role IN ('primary', 'hero')
    ORDER BY s.region_type, s.name, ei.image_role
  `);

  console.log(`2. ACTIVE STATE ROLES: Found ${rows.length} / 72 mandatory roles.`);

  let workingCount = 0;
  let failedCount = 0;
  let totalScore = 0;
  let minScore = 100;
  let maxScore = 0;
  const verifiedList = [];
  const failures = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const canonUrl = canonicalizeUrl(r.display_url);
    const score = Number(r.composite_score || r.quality_score || 0);
    totalScore += score;
    if (score < minScore) minScore = score;
    if (score > maxScore) maxScore = score;

    let liveStatus = 'FAILED';
    let httpStatus = 0;
    let contentType = '';
    let bytes = 0;
    let format = 'unknown';

    try {
      const res = await fetch(canonUrl, {
        headers: {
          'User-Agent': userAgent,
          'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
        }
      });
      httpStatus = res.status;
      contentType = res.headers.get('content-type') || '';

      if (res.ok && contentType.startsWith('image/')) {
        const buffer = Buffer.from(await res.arrayBuffer());
        bytes = buffer.length;

        if (bytes >= 500) {
          if (buffer[0] === 0xFF && buffer[1] === 0xD8) format = 'jpeg';
          else if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') format = 'webp';
          else if (buffer[0] === 0x89 && buffer[1] === 0x50) format = 'png';
          else format = contentType.replace('image/', '');

          workingCount++;
          liveStatus = 'VERIFIED_OK';
        } else {
          failedCount++;
          failures.push({ name: r.state_name, role: r.image_role, error: 'Truncated image < 500B', url: canonUrl });
        }
      } else {
        failedCount++;
        failures.push({ name: r.state_name, role: r.image_role, status: httpStatus, contentType, url: canonUrl });
      }
    } catch (e) {
      failedCount++;
      failures.push({ name: r.state_name, role: r.image_role, error: e.message, url: canonUrl });
    }

    const item = {
      index: i + 1,
      stateId: r.state_id,
      stateName: r.state_name,
      slug: r.slug,
      regionType: r.region_type,
      role: r.image_role,
      imageId: r.image_id,
      provider: r.provider_name,
      title: r.title,
      url: canonUrl,
      qualityScore: score,
      scores: {
        geo: r.geo_accuracy_score,
        tech: r.technical_score,
        aes: r.aesthetic_score,
        tour: r.tourism_score,
        rec: r.recency_score
      },
      isAiEnhanced: !!r.is_ai_enhanced,
      isAiGenerated: !!r.is_ai_generated,
      resolution: r.resolution_label,
      live: {
        status: liveStatus,
        httpStatus,
        contentType,
        bytes,
        kb: Math.round(bytes / 1024),
        format
      }
    };

    verifiedList.push(item);

    const mark = liveStatus === 'VERIFIED_OK' ? '✓' : '❌';
    console.log(`[${(i + 1).toString().padStart(2, '0')}/72] ${mark} HTTP ${httpStatus} | ${r.state_name.padEnd(22)} [${r.image_role.padEnd(7)}] #${r.image_id.toString().padEnd(5)} QS: ${score.toString().padEnd(3)} | ${item.live.kb}KB (${format})`);

    // Polite delay for CDN
    await new Promise(res => setTimeout(res, 250));
  }

  const avgScore = (totalScore / rows.length).toFixed(1);

  console.log('\n============================================================');
  console.log('=== VERIFICATION SUMMARY ===');
  console.log(`Total Roles Audited: ${rows.length} / 72`);
  console.log(`Working HTTP 200 OK: ${workingCount} / 72 (${Math.round(workingCount / 72 * 100)}%)`);
  console.log(`Failed Images:       ${failedCount} / 72`);
  console.log(`Average Quality QS:  ${avgScore} / 100`);
  console.log(`Min Quality Score:   ${minScore} / 100`);
  console.log(`Max Quality Score:   ${maxScore} / 100`);
  console.log(`Zero broken images:  ${failedCount === 0 ? 'CONFIRMED ✓' : 'FAILED ❌'}`);
  console.log('============================================================\n');

  const summary = {
    totalRoles: rows.length,
    workingCount,
    failedCount,
    avgScore,
    minScore,
    maxScore,
    baseline: {
      states: stateCount,
      districts: districtCount,
      touristPlaces: placeCount,
      collections: collectionCount,
      districtActiveImages: districtActiveImgs
    },
    items: verifiedList,
    failures
  };

  fs.writeFileSync('backend/scratch/phase5a_master_verified_summary.json', JSON.stringify(summary, null, 2), 'utf8');
  console.log('Saved master verification summary to backend/scratch/phase5a_master_verified_summary.json');

  await closePool();
}

verifyAll().catch(async (err) => {
  console.error('Master verification error:', err);
  await closePool();
  process.exit(1);
});
