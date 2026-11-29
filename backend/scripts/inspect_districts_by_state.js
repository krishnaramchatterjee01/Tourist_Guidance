import { getPool, closePool } from '../src/config/db.js';

async function main() {
  const pool = getPool();
  const [states] = await pool.query(`
    SELECT s.id, s.name, s.slug, COUNT(d.id) as district_count
    FROM states s
    LEFT JOIN districts d ON d.state_id = s.id
    GROUP BY s.id, s.name, s.slug
    ORDER BY s.region_type, s.name
  `);
  console.log('States and district counts:');
  console.table(states);

  const [goaDistricts] = await pool.query(`
    SELECT d.id, d.name, d.slug, d.image_url, i.title, i.photographer_name
    FROM districts d
    LEFT JOIN entity_images ei ON ei.district_id = d.id AND ei.entity_type = 'district' AND ei.image_role = 'primary' AND ei.is_active = 1
    LEFT JOIN images i ON ei.image_id = i.id
    WHERE d.state_id = (SELECT id FROM states WHERE slug = 'goa')
  `);
  console.log('Goa Districts:');
  console.log(goaDistricts);

  await closePool();
}

main().catch(console.error);
