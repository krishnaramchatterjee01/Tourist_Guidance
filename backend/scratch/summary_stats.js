import { getPool, closePool } from '../src/config/db.js';

async function summaryStats() {
  const pool = getPool();

  const [stateSummary] = await pool.query(`
    SELECT s.name as state_name, s.region_type, COUNT(d.id) as total_districts
    FROM states s
    JOIN districts d ON d.state_id = s.id
    GROUP BY s.id, s.name, s.region_type
    ORDER BY s.region_type, s.name
  `);

  const [newImagesStats] = await pool.query(`
    SELECT
      COUNT(*) as count,
      AVG(quality_score) as avg_qs,
      MIN(quality_score) as min_qs,
      MAX(quality_score) as max_qs,
      AVG(width) as avg_width,
      AVG(height) as avg_height
    FROM images
    WHERE ai_assessment_method = 'cims_district_curator_v4'
  `);

  const [statusBreakdown] = await pool.query(`
    SELECT status, COUNT(*) as count
    FROM images
    GROUP BY status
  `);

  console.log('--- STATS SUMMARY ---');
  console.log('States Count:', stateSummary.length);
  console.log('New Images Stats:', newImagesStats[0]);
  console.log('Images Status Breakdown:', statusBreakdown);

  await closePool();
}

summaryStats().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
