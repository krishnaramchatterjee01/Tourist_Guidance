import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

async function testHead(url) {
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

    const ct = res.headers.get('content-type') || '';
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (!ct.startsWith('image/')) return { ok: false, status: res.status, error: `Content-Type: ${ct}` };
    return { ok: true, status: res.status, contentType: ct };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function auditIntegrity() {
  const pool = getPool();
  console.log('============================================================');
  console.log('=== CIMS PHASE 4 STAGE 2: NATIONWIDE INTEGRITY AUDIT ===');
  console.log('============================================================\n');

  // Load protected manifest
  const manifestPath = path.resolve('backend/scratch/protected_districts_manifest.json');
  const protectedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const protectedMap = new Map(protectedManifest.map(d => [d.districtId, d]));

  // Load pre-migration backup for baseline cross-check
  const backupPath = path.resolve('backend/database/backups/cims_phase4_stage2_pre_migration_backup_20261129.json');
  const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  const baselineDistricts = new Map(backup.districts.map(d => [d.id, d]));

  // Fetch all current districts from DB
  const [currentDistricts] = await pool.query(`
    SELECT d.id, d.state_id, d.name, d.slug, d.image_url, s.name as state_name, s.region_type,
           ei.id as entity_image_id, ei.image_id, i.display_url, i.quality_score, i.status, i.is_ai_enhanced, i.is_ai_generated
    FROM districts d
    JOIN states s ON d.state_id = s.id
    LEFT JOIN entity_images ei ON ei.district_id = d.id AND ei.entity_type = 'district' AND ei.image_role = 'primary' AND ei.is_active = 1
    LEFT JOIN images i ON ei.image_id = i.id
    ORDER BY s.region_type, s.name, d.name
  `);

  console.log(`Total districts loaded from DB: ${currentDistricts.length}`);
  console.log(`Protected districts baseline count: ${protectedMap.size}`);

  let protectedUntouchedCount = 0;
  let protectedViolations = [];
  let eligibleCount = 0;
  let eligibleUpgradedCount = 0;
  let eligibleRetainedCount = 0;
  let missingEntityImages = [];
  let qualityScores = [];

  for (const d of currentDistricts) {
    if (protectedMap.has(d.id)) {
      // Must be 100% identical to baseline
      const baseline = baselineDistricts.get(d.id);
      const isUrlMatch = d.image_url === baseline.image_url;
      if (isUrlMatch) {
        protectedUntouchedCount++;
      } else {
        protectedViolations.push({
          districtId: d.id,
          name: d.name,
          state: d.state_name,
          baselineUrl: baseline.image_url,
          currentUrl: d.image_url
        });
      }
    } else {
      eligibleCount++;
      const baseline = baselineDistricts.get(d.id);
      if (d.image_url !== baseline.image_url) {
        eligibleUpgradedCount++;
      } else {
        eligibleRetainedCount++;
      }
      if (d.quality_score) {
        qualityScores.push(d.quality_score);
      }
    }

    if (!d.entity_image_id || !d.image_id) {
      missingEntityImages.push(d);
    }
  }

  console.log('\n--- AUDIT RESULTS ---');
  console.log(`Total Districts: ${currentDistricts.length}`);
  console.log(`Protected Districts Checked: ${protectedMap.size}`);
  console.log(`Protected Districts 100% Untouched: ${protectedUntouchedCount} / ${protectedMap.size}`);
  if (protectedViolations.length > 0) {
    console.error(`❌ PROTECTED VIOLATIONS DETECTED:`, protectedViolations);
  } else {
    console.log(`✓ 100% Protected District Integrity Confirmed!`);
  }

  console.log(`\nEligible Districts Checked: ${eligibleCount}`);
  console.log(`Eligible Districts Upgraded/Replaced: ${eligibleUpgradedCount}`);
  console.log(`Eligible Districts Retained Working: ${eligibleRetainedCount}`);
  console.log(`Missing Primary Active Entity_Images: ${missingEntityImages.length}`);

  if (qualityScores.length > 0) {
    const avgScore = (qualityScores.reduce((a, b) => a + b, 0) / qualityScores.length).toFixed(1);
    const minScore = Math.min(...qualityScores);
    const maxScore = Math.max(...qualityScores);
    console.log(`Quality Score Stats (Eligible): Avg: ${avgScore}, Min: ${minScore}, Max: ${maxScore}`);
  }

  // Check obsolete candidate images for safe cleanup
  console.log('\n--- RETIRED IMAGES CANDIDATE ANALYSIS ---');
  const [retiredCandidateImages] = await pool.query(`
    SELECT DISTINCT h.old_image_id
    FROM image_replacement_history h
    WHERE h.reason LIKE '%CIMS Stage 2%'
      AND h.old_image_id IS NOT NULL
      AND h.old_image_id NOT IN (
        SELECT image_id FROM entity_images WHERE is_active = 1
      )
      AND h.old_image_id NOT IN (
        SELECT image_id FROM entity_images WHERE entity_type IN ('state', 'place', 'collection')
      )
  `);
  console.log(`Safe unshared retired images eligible for database retirement: ${retiredCandidateImages.length}`);

  await closePool();
}

auditIntegrity().catch(async (e) => {
  console.error('Audit Error:', e);
  await closePool();
  process.exit(1);
});
