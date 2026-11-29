import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';

async function verifyIsolation() {
  const pool = getPool();
  const backupPath = path.resolve('backend/database/backups/premium_migration_pre_backup_20261129.json');
  const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));

  const nonTargetExpected = backup.nonTargetEntityImagesSummary;

  const [currentNonTarget] = await pool.query(`
    SELECT 
      s.id as state_id, s.name as state_name, s.slug,
      ei.id as entity_image_id, ei.image_role, ei.image_id, i.display_url
    FROM states s
    JOIN entity_images ei ON ei.state_id = s.id AND ei.entity_type = 'state' AND ei.is_active = 1
    JOIN images i ON ei.image_id = i.id
    WHERE s.slug NOT IN (?) AND ei.image_role IN ('primary', 'hero')
    ORDER BY s.region_type, s.name, ei.image_role
  `, [backup.targetSlugs]);

  let changed = 0;
  for (let i = 0; i < currentNonTarget.length; i++) {
    const cur = currentNonTarget[i];
    const exp = nonTargetExpected.find(e => e.slug === cur.slug && e.image_role === cur.image_role);
    if (!exp || exp.image_id !== cur.image_id || exp.display_url !== cur.display_url) {
      console.error(`Mismatch on non-target region ${cur.state_name} [${cur.image_role}]: Expected #${exp?.image_id}, Got #${cur.image_id}`);
      changed++;
    }
  }

  console.log(`Non-Target Protection Check: ${currentNonTarget.length} / 34 protected roles checked.`);
  console.log(`Unauthorized Changes Detected: ${changed}`);
  console.log(`Protected Baseline Status: ${changed === 0 ? '100% UNTOUCHED ✓' : 'VIOLATION DETECTED ❌'}`);

  await closePool();
}

verifyIsolation().catch(console.error);
