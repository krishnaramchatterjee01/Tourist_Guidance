import { getPool, closePool } from '../src/config/db.js';

async function main() {
  const pool = getPool();
  const [districts] = await pool.query('SELECT id, name, slug FROM districts WHERE state_id = (SELECT id FROM states WHERE slug = "gujarat")');
  console.log(districts);
  await closePool();
}
main();
