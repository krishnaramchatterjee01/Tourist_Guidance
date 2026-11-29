import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';

async function retireStage3ObsoleteImages() {
  const pool = getPool();
  console.log('============================================================');
  console.log('=== CIMS PHASE 4 STAGE 3: RETIRE OBSOLETE DATABASE IMAGES ===');
  console.log('============================================================\n');

  // Load protected manifest
  const protectedManifest = JSON.parse(fs.readFileSync('backend/scratch/stage3_protected_manifest.json', 'utf8'));
  const protectedDistrictIds = new Set(protectedManifest.protectedDistrictIds);
  const protectedStateCardIds = new Set(protectedManifest.protectedStateCardIds);

  // Load replacement history for Stage 3
  const [replacements] = await pool.query(`
    SELECT DISTINCT old_image_id, entity_type, entity_id
    FROM image_replacement_history
    WHERE reason LIKE '%Stage 3%' AND old_image_id IS NOT NULL
  `);

  console.log(`Total replaced records recorded in Stage 3 history: ${replacements.length}`);

  // Fetch all active images in entity_images
  const [activeRows] = await pool.query('SELECT DISTINCT image_id FROM entity_images WHERE is_active = 1');
  const activeImageIds = new Set(activeRows.map(r => r.image_id));

  const eligibleForRetirement = [];
  const preservedCount = { active: 0, protected: 0 };

  for (const rep of replacements) {
    const imgId = rep.old_image_id;
    if (activeImageIds.has(imgId)) {
      preservedCount.active++;
      continue;
    }
    if (rep.entity_type === 'district' && protectedDistrictIds.has(rep.entity_id)) {
      preservedCount.protected++;
      continue;
    }
    if (rep.entity_type === 'state' && protectedStateCardIds.has(rep.entity_id)) {
      preservedCount.protected++;
      continue;
    }
    eligibleForRetirement.push(imgId);
  }

  const uniqueRetireIds = [...new Set(eligibleForRetirement)];
  console.log(`Eligible images to mark 'replaced': ${uniqueRetireIds.length}`);
  console.log(`Images preserved (active or protected): ${preservedCount.active + preservedCount.protected}`);

  if (uniqueRetireIds.length > 0) {
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    try {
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

retireStage3ObsoleteImages().catch(async (e) => {
  console.error('Error retiring images:', e);
  await closePool();
  process.exit(1);
});
