import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import { getPool, closePool } from '../src/config/db.js';
import aiQualityAssessor from '../src/services/images/aiQualityAssessor.js';
import { REGIONAL_PROFILES } from '../src/services/images/regionalVisualProfiles.js';

async function main() {
  const pool = getPool();

  const [rows] = await pool.query(`
    SELECT s.name as state_name, s.slug, ei.image_role, i.*
    FROM states s
    JOIN entity_images ei ON ei.state_id = s.id AND ei.entity_type = 'state' AND ei.is_active = 1
    JOIN images i ON ei.image_id = i.id
    WHERE ei.image_role IN ('primary', 'hero')
    ORDER BY s.region_type, s.name, ei.image_role
  `);

  console.log(`Re-evaluating all ${rows.length} active images with refined evaluator...\n`);

  let minScore = 100;
  let maxScore = 0;
  let totalScore = 0;
  const scoreDist = { '95-100': 0, '90-94': 0, '85-89': 0, '80-84': 0, '<80': 0 };

  for (const r of rows) {
    const profile = REGIONAL_PROFILES[r.slug] || {};
    const spec = profile[r.image_role] || {};
    const context = {
      stateName: r.state_name,
      regionType: r.country ? 'state' : 'ut',
      role: r.image_role,
      landmarkKeywords: [
        spec.subject,
        profile.name,
        ...(spec.searchQueries || [])
      ]
    };

    const assess = aiQualityAssessor.assess(r, context);
    const score = assess.totalScore;
    totalScore += score;
    if (score < minScore) minScore = score;
    if (score > maxScore) maxScore = score;

    if (score >= 95) scoreDist['95-100']++;
    else if (score >= 90) scoreDist['90-94']++;
    else if (score >= 85) scoreDist['85-89']++;
    else if (score >= 80) scoreDist['80-84']++;
    else scoreDist['<80']++;

    // Update DB record
    await pool.query(`
      UPDATE images SET
        quality_score = ?,
        composite_score = ?,
        geo_accuracy_score = ?,
        technical_score = ?,
        aesthetic_score = ?,
        tourism_score = ?,
        recency_score = ?,
        ai_assessed_at = CURRENT_TIMESTAMP,
        ai_assessment_method = 'cims_cinematic_evaluator_v5',
        resolution_label = ?
      WHERE id = ?
    `, [
      score, score,
      assess.scores.geo, assess.scores.technical, assess.scores.aesthetic,
      assess.scores.tourism, assess.scores.recency,
      assess.resolutionLabel,
      r.id
    ]);

    console.log(`[${r.state_name.padEnd(20)}][${r.image_role.padEnd(7)}] #${r.id.toString().padEnd(5)} QS: ${score} (${assess.tier}) - Geo: ${assess.scores.geo}, Tech: ${assess.scores.technical}, Aes: ${assess.scores.aesthetic}, Tour: ${assess.scores.tourism}`);
  }

  const avg = (totalScore / rows.length).toFixed(1);
  console.log('\n============================================================');
  console.log(`RE-ASSESSMENT COMPLETE:`);
  console.log(`Total Images Evaluated: ${rows.length}`);
  console.log(`Average Quality Score:  ${avg} / 100`);
  console.log(`Min Quality Score:      ${minScore} / 100`);
  console.log(`Max Quality Score:      ${maxScore} / 100`);
  console.log(`Distribution:`, JSON.stringify(scoreDist, null, 2));
  console.log('============================================================\n');

  await closePool();
}

main().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
