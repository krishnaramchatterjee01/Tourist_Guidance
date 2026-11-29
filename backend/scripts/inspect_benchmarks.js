import { getPool, closePool } from '../src/config/db.js';

async function main() {
  const pool = getPool();
  const [benchmarks] = await pool.query(`
    SELECT d.id, d.name, d.slug, s.name as state_name, d.image_url, i.id as image_id, i.title, i.photographer_name, i.width, i.height, i.quality_score
    FROM districts d
    JOIN states s ON d.state_id = s.id
    LEFT JOIN entity_images ei ON ei.district_id = d.id AND ei.entity_type = 'district' AND ei.image_role = 'primary' AND ei.is_active = 1
    LEFT JOIN images i ON ei.image_id = i.id
    WHERE d.name IN ('Dr. B.R. Ambedkar Konaseema', 'Parvathipuram Manyam', 'Banda')
  `);
  console.log('Approved Visual Benchmarks in DB:');
  console.log(benchmarks);
  await closePool();
}
main();
