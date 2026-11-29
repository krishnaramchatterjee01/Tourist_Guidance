import { getPool, closePool } from '../src/config/db.js';

const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';

async function sampleVerify() {
  const pool = getPool();
  const [rows] = await pool.query(`
    SELECT d.id, d.name, s.name as state_name, d.image_url, i.quality_score
    FROM districts d
    JOIN states s ON d.state_id = s.id
    JOIN entity_images ei ON ei.district_id = d.id AND ei.is_active = 1 AND ei.image_role = 'primary'
    JOIN images i ON ei.image_id = i.id
    WHERE i.ai_assessment_method = 'cims_district_curator_v4'
    ORDER BY RAND() LIMIT 10
  `);
  console.log('Sample 10 upgraded districts (paced 600ms):');
  let passCount = 0;
  for (const r of rows) {
    try {
      await new Promise(res => setTimeout(res, 600));
      const res = await fetch(r.image_url, { headers: { 'User-Agent': userAgent } });
      const ct = res.headers.get('content-type') || '';
      const ok = res.ok && ct.startsWith('image/');
      if (ok) passCount++;
      console.log(`  ${ok ? '✓' : '✗'} [${r.state_name}] ${r.name}: HTTP ${res.status}, ${ct}, QS: ${r.quality_score}`);
    } catch (e) {
      console.log(`  ✗ [${r.state_name}] ${r.name}: ${e.message}`);
    }
  }
  console.log(`\nSample verification: ${passCount}/${rows.length} passed.`);
  await closePool();
}

sampleVerify().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
