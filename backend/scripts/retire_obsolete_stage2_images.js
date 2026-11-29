import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';

async function retireObsoleteImages() {
  const pool = getPool();
  console.log('============================================================');
  console.log('=== CIMS PHASE 4 STAGE 2: RETIRE OBSOLETE DATABASE IMAGES ===');
  console.log('============================================================\n');

  // Load protected districts manifest to ensure zero touch
  const manifestPath = path.resolve('backend/scratch/protected_districts_manifest.json');
  const protectedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const protectedDistrictIds = new Set(protectedManifest.map(d => d.districtId));

  // Find all old_image_ids replaced during CIMS Stage 2
  const [replacements] = await pool.query(`
    SELECT DISTINCT old_image_id, entity_id
    FROM image_replacement_history
    WHERE reason LIKE '%CIMS Stage 2%' AND old_image_id IS NOT NULL
  `);

  console.log(`Total replaced records recorded in history: ${replacements.length}`);

  // Filter out any image that is:
  // 1. Used in any active entity_image (state, district, place, collection)
  // 2. Used in any protected district
  // 3. Used in any other active state/place/collection entity_images
  const [activeImages] = await pool.query(`
    SELECT DISTINCT image_id FROM entity_images WHERE is_active = 1
  `);
  const activeImageIds = new Set(activeImages.map(r => r.image_id));

  const [nonDistrictImages] = await pool.query(`
    SELECT DISTINCT image_id FROM entity_images WHERE entity_type IN ('state', 'place', 'collection')
  `);
  const nonDistrictImageIds = new Set(nonDistrictImages.map(r => r.image_id));

  const eligibleForRetirement = [];
  const protectedOrActiveSkipped = [];

  for (const rep of replacements) {
    const imgId = rep.old_image_id;
    if (activeImageIds.has(imgId)) {
      protectedOrActiveSkipped.push({ imgId, reason: 'Still active in entity_images' });
      continue;
    }
    if (nonDistrictImageIds.has(imgId)) {
      protectedOrActiveSkipped.push({ imgId, reason: 'Used in state/place/collection' });
      continue;
    }
    if (protectedDistrictIds.has(rep.entity_id)) {
      protectedOrActiveSkipped.push({ imgId, reason: 'Belongs to protected district' });
      continue;
    }
    eligibleForRetirement.push(imgId);
  }

  const uniqueRetireIds = [...new Set(eligibleForRetirement)];
  console.log(`Eligible images to mark 'replaced': ${uniqueRetireIds.length}`);
  console.log(`Images preserved (shared or active): ${protectedOrActiveSkipped.length}`);

  if (uniqueRetireIds.length > 0) {
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    try {
      // Update images status to 'replaced'
      const [upd] = await conn.query(`
        UPDATE images
        SET status = 'replaced'
        WHERE id IN (?) AND status != 'replaced'
      `, [uniqueRetireIds]);

      console.log(`✓ Successfully updated ${upd.affectedRows} image records to status = 'replaced'.`);

      await conn.commit();
      conn.release();
    } catch (err) {
      await conn.rollback();
      conn.release();
      console.error('Retirement Transaction Failed:', err);
      throw err;
    }
  }

  await closePool();
}

retireObsoleteImages().catch(async (e) => {
  console.error('Error retiring images:', e);
  await closePool();
  process.exit(1);
});
