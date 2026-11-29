import { getPool, closePool } from '../src/config/db.js';

async function checkAbsent() {
  const pool = getPool();
  const checks = [
    { state: 'Andhra Pradesh', term: 'Anantapur' },
    { state: 'Gujarat', term: 'Chhota' },
    { state: 'Nagaland', term: 'Zun' },
    { state: 'Odisha', term: 'Kendu' },
    { state: 'Rajasthan', term: 'Ganga' },
    { state: 'Tamil Nadu', term: 'Tirupa' }
  ];

  for (const c of checks) {
    const [rows] = await pool.query(
      `SELECT d.id, d.name, s.name as state_name
       FROM districts d
       JOIN states s ON d.state_id = s.id
       WHERE s.name = ? AND d.name LIKE ?`,
      [c.state, `%${c.term}%`]
    );
    console.log(`${c.state} matching "${c.term}":`, rows);
  }

  await closePool();
}

checkAbsent().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
