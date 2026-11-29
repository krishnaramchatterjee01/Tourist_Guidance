import { getPool, closePool } from '../src/config/db.js';

async function main() {
  const pool = getPool();
  const [cols] = await pool.query('SHOW COLUMNS FROM districts');
  console.log('Districts columns:', cols.map(c => c.Field));

  const [[{ count }]] = await pool.query('SELECT COUNT(*) as count FROM districts');
  console.log('Total districts count in DB:', count);

  const [sample] = await pool.query('SELECT id, state_id, name, slug, image_url FROM districts LIMIT 3');
  console.log('Sample districts:', sample);

  const [eiCols] = await pool.query('SHOW COLUMNS FROM entity_images');
  console.log('entity_images columns:', eiCols.map(c => c.Field));

  const [districtEI] = await pool.query(`
    SELECT ei.id, ei.entity_type, ei.district_id, ei.image_id, ei.image_role, ei.display_order, ei.is_active, i.display_url
    FROM entity_images ei
    JOIN images i ON ei.image_id = i.id
    WHERE ei.entity_type = 'district' AND ei.is_active = 1
    LIMIT 5
  `);
  console.log('Sample active district entity_images:', districtEI);

  const [[{ activeDistrictEICount }]] = await pool.query(`
    SELECT COUNT(*) as count FROM entity_images WHERE entity_type = 'district' AND is_active = 1
  `);
  console.log('Total active district entity_images in DB:', activeDistrictEICount);

  const [roles] = await pool.query(`
    SELECT image_role, COUNT(*) as cnt FROM entity_images WHERE entity_type = 'district' AND is_active = 1 GROUP BY image_role
  `);
  console.log('Active district image roles:', roles);

  await closePool();
}

main().catch(console.error);
