import { getPool, closePool } from '../src/config/db.js';

async function checkProgress() {
  const pool = getPool();
  const [places] = await pool.query('SELECT COUNT(*) as total, SUM(CASE WHEN image_url LIKE "%1280px%" THEN 1 ELSE 0 END) as updated FROM tourist_places');
  const [collections] = await pool.query('SELECT COUNT(*) as total, SUM(CASE WHEN image_url LIKE "%1280px%" THEN 1 ELSE 0 END) as updated FROM collection_items');
  console.log('Tourist Places:', places[0]);
  console.log('Collection Items:', collections[0]);
  await closePool();
}

checkProgress().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
