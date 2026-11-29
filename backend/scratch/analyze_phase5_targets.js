import { getPool, closePool } from '../src/config/db.js';

async function main() {
  const pool = getPool();
  const [rows] = await pool.query(`
    SELECT s.name, s.slug, ei.image_role, i.quality_score, i.composite_score, i.title, i.provider_name
    FROM states s
    JOIN entity_images ei ON ei.state_id = s.id AND ei.entity_type = 'state' AND ei.is_active = 1
    JOIN images i ON ei.image_id = i.id
    WHERE ei.image_role IN ('primary', 'hero')
    ORDER BY s.region_type, s.name, ei.image_role
  `);
  console.log('Total active roles:', rows.length);
  const perfect = rows.filter(r => (r.composite_score || r.quality_score) >= 95);
  const good = rows.filter(r => (r.composite_score || r.quality_score) >= 85 && (r.composite_score || r.quality_score) < 95);
  const acceptable = rows.filter(r => (r.composite_score || r.quality_score) < 85);
  console.log({ perfect: perfect.length, good: good.length, acceptable: acceptable.length });
  console.log('Acceptable (<85):', acceptable.map(r => r.name + ' ' + r.image_role + ' (' + (r.composite_score || r.quality_score) + ')'));
  await closePool();
}

main().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
