import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';

async function main() {
  const pool = getPool();
  console.log('=== CIMS PHASE 5A: PRE-EXECUTION SAFETY AUDIT & ROLLBACK BACKUP ===\n');

  // 1. Verify Database Baseline
  const [[distRow]] = await pool.query('SELECT count(*) as count FROM districts');
  const [[placesRow]] = await pool.query('SELECT count(*) as count FROM tourist_places');
  const [[collRow]] = await pool.query('SELECT count(*) as count FROM destination_collections');
  const [[imgCountRow]] = await pool.query('SELECT count(*) as count FROM images');
  const [[eiCountRow]] = await pool.query('SELECT count(*) as count FROM entity_images');

  console.log('Database Baselines:');
  console.log(`- Districts: ${distRow.count} (Expected 784)`);
  console.log(`- Tourist Places: ${placesRow.count} (Expected 172)`);
  console.log(`- Collections: ${collRow.count} (Expected 5)`);
  console.log(`- Total Images in DB: ${imgCountRow.count}`);
  console.log(`- Total Entity Images: ${eiCountRow.count}`);

  // 2. Identify all 72 target image associations
  const [states] = await pool.query('SELECT * FROM states ORDER BY region_type, name');
  console.log(`\nStates & UTs count: ${states.length} (Expected 36)`);

  const [activeStateImages] = await pool.query(`
    SELECT 
      s.id as state_id, s.name as state_name, s.slug, s.region_type,
      s.image_url as state_image_url, s.hero_image_url as state_hero_image_url,
      ei.id as entity_image_id, ei.image_id, ei.image_role, ei.display_order, ei.is_active,
      i.original_url, i.display_url, i.thumbnail_url, i.source_page_url,
      i.title, i.description, i.alt_text, i.photographer_name,
      i.license_name, i.license_url, i.attribution_text,
      i.width, i.height, i.format, i.provider_name, i.provider_image_id,
      i.quality_score, i.geo_accuracy_score, i.technical_score, i.aesthetic_score,
      i.tourism_score, i.recency_score, i.composite_score,
      i.is_ai_enhanced, i.enhancement_operations, i.enhanced_url, i.resolution_label
    FROM states s
    JOIN entity_images ei ON ei.state_id = s.id AND ei.entity_type = 'state' AND ei.is_active = 1
    JOIN images i ON ei.image_id = i.id
    WHERE ei.image_role IN ('primary', 'hero')
    ORDER BY s.region_type, s.name, ei.image_role
  `);

  console.log(`Target Active State Image Associations: ${activeStateImages.length} (Expected 72)`);

  // 3. Check for Shared Images with non-target entities
  const stateImgIds = activeStateImages.map(r => r.image_id);
  const [sharedRows] = await pool.query(`
    SELECT image_id, entity_type, state_id, district_id, place_id, count(*) as cnt
    FROM entity_images
    WHERE image_id IN (?) AND entity_type != 'state'
    GROUP BY image_id, entity_type, state_id, district_id, place_id
  `, [stateImgIds]);

  console.log(`Shared Images with Non-Target Entities: ${sharedRows.length}`);
  if (sharedRows.length > 0) {
    console.warn('Notice: The following image IDs are shared with non-target entities:', sharedRows);
  }

  // 4. Check Cloudinary Configuration
  const cloudinaryConfig = {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME ? 'CONFIGURED' : 'NOT_SET',
    apiKey: process.env.CLOUDINARY_API_KEY ? 'CONFIGURED' : 'NOT_SET',
    apiSecret: process.env.CLOUDINARY_API_SECRET ? 'CONFIGURED' : 'NOT_SET'
  };
  console.log('\nCloudinary Configuration Status:', cloudinaryConfig);

  // 5. Construct Rollback Backup Payload
  const backupPayload = {
    timestamp: new Date().toISOString(),
    phase: 'CIMS_PHASE_5A',
    description: 'Pre-migration baseline backup prior to Phase 5A Geographically Accurate Cinematic AI Image Migration',
    baselines: {
      districts: distRow.count,
      tourist_places: placesRow.count,
      destination_collections: collRow.count,
      total_images: imgCountRow.count,
      total_entity_images: eiCountRow.count,
      target_states_count: states.length,
      target_roles_count: activeStateImages.length
    },
    states: states.map(s => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      region_type: s.region_type,
      image_url: s.image_url,
      hero_image_url: s.hero_image_url
    })),
    active_target_image_associations: activeStateImages,
    shared_image_records: sharedRows
  };

  const backupDir = path.resolve('backend/database/backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  const backupFile = path.join(backupDir, 'phase5a_pre_migration_backup_20261128.json');
  fs.writeFileSync(backupFile, JSON.stringify(backupPayload, null, 2), 'utf8');

  // 6. Verify Backup Integrity
  const stats = fs.statSync(backupFile);
  console.log(`\n✓ Backup saved: ${backupFile}`);
  console.log(`✓ Backup size: ${stats.size} bytes`);

  const readBack = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  if (readBack.active_target_image_associations.length === 72) {
    console.log('✓ Backup integrity verified: Exactly 72 target image associations preserved in JSON.');
  } else {
    throw new Error(`Integrity verification failed: captured ${readBack.active_target_image_associations.length} associations, expected 72.`);
  }

  await closePool();
}

main().catch(async (err) => {
  console.error('Fatal backup error:', err);
  await closePool();
  process.exit(1);
});
