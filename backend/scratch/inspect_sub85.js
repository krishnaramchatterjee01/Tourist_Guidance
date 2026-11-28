import { getPool, closePool } from '../src/config/db.js';

async function main() {
  const pool = getPool();
  const [rows] = await pool.query(`
    SELECT s.name, ei.image_role, i.id, i.title, i.quality_score, i.composite_score, 
           i.geo_accuracy_score, i.technical_score, i.aesthetic_score, i.tourism_score, i.recency_score
    FROM states s
    JOIN entity_images ei ON ei.state_id = s.id AND ei.entity_type = 'state' AND ei.is_active = 1
    JOIN images i ON ei.image_id = i.id
    WHERE (i.composite_score < 85 OR i.quality_score < 85)
    ORDER BY s.name, ei.image_role
  `);
  console.log(JSON.stringify(rows, null, 2));
  await closePool();
}
main();
