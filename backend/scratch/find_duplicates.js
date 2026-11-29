import { getPool, closePool } from '../src/config/db.js';

async function findDuplicates() {
  const pool = getPool();
  const [rows] = await pool.query(`
    SELECT s.name as state_name, d.image_url, COUNT(*) as cnt, GROUP_CONCAT(d.name) as district_names, GROUP_CONCAT(d.id) as district_ids
    FROM districts d
    JOIN states s ON d.state_id = s.id
    GROUP BY s.name, d.image_url
    HAVING cnt > 1
  `);

  console.log(`Found ${rows.length} duplicate URL sets within states:`);
  for (const r of rows) {
    console.log(`State: ${r.state_name} (${r.cnt} duplicates) -> Districts: ${r.district_names} (IDs: ${r.district_ids})`);
    console.log(`  URL: ${r.image_url.slice(0, 100)}...`);
  }

  await closePool();
}

findDuplicates().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
