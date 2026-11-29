import { getPool, closePool } from '../src/config/db.js';

async function listPlaces() {
  const pool = getPool();
  const [rows] = await pool.query('SELECT id, name, image_url FROM tourist_places WHERE id BETWEEN 45 AND 65');
  console.log(rows);
  await closePool();
}

listPlaces().catch(console.error);
