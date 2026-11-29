import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';

async function createBackup() {
  const pool = getPool();
  console.log('=== CREATING CIMS STAGE 2 PRE-MIGRATION SAFETY BACKUP ===\n');

  // Baseline counts
  const [[{ stateCount }]] = await pool.query('SELECT COUNT(*) as stateCount FROM states');
  const [[{ districtCount }]] = await pool.query('SELECT COUNT(*) as districtCount FROM districts');
  const [[{ placeCount }]] = await pool.query('SELECT COUNT(*) as placeCount FROM tourist_places');
  const [[{ collectionCount }]] = await pool.query('SELECT COUNT(*) as collectionCount FROM destination_collections');
  const [[{ districtActiveImgs }]] = await pool.query("SELECT COUNT(*) as districtActiveImgs FROM entity_images WHERE entity_type = 'district' AND is_active = 1");

  console.log('1. Database Baseline Counts:');
  console.log(`   States:                  ${stateCount} (Expected: 36)`);
  console.log(`   Districts:               ${districtCount} (Expected: 784)`);
  console.log(`   Tourist Places:          ${placeCount} (Expected: 172)`);
  console.log(`   Destination Collections: ${collectionCount} (Expected: 5)`);
  console.log(`   District Active Images:  ${districtActiveImgs} (Expected: 1533)`);

  // Load protected districts manifest
  const manifestPath = path.resolve('backend/scratch/protected_districts_manifest.json');
  const protectedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const protectedDistrictIds = protectedManifest.map(d => d.districtId);

  // Fetch all 784 districts
  const [districts] = await pool.query('SELECT id, state_id, name, slug, image_url, hero_image_url FROM districts ORDER BY state_id, id');

  // Fetch all active district entity_images
  const [districtEntityImages] = await pool.query(`
    SELECT ei.id, ei.entity_type, ei.district_id, ei.image_id, ei.image_role, ei.display_order, ei.is_active,
           i.display_url, i.original_url, i.title, i.photographer_name, i.license_name, i.quality_score
    FROM entity_images ei
    JOIN images i ON ei.image_id = i.id
    WHERE ei.entity_type = 'district' AND ei.is_active = 1
    ORDER BY ei.district_id, ei.image_role
  `);

  // Shared image IDs check
  const districtImageIds = [...new Set(districtEntityImages.map(ei => ei.image_id))];
  const [sharedWithStates] = await pool.query(`
    SELECT ei.id, ei.state_id, ei.image_id, s.name as state_name, ei.image_role
    FROM entity_images ei
    JOIN states s ON ei.state_id = s.id
    WHERE ei.entity_type = 'state' AND ei.image_id IN (?)
  `, [districtImageIds]);

  const [sharedWithPlaces] = await pool.query(`
    SELECT ei.id, ei.place_id, ei.image_id, p.name as place_name, ei.image_role
    FROM entity_images ei
    JOIN tourist_places p ON ei.place_id = p.id
    WHERE ei.entity_type = 'place' AND ei.image_id IN (?)
  `, [districtImageIds]);

  console.log(`\n2. Shared Records Audit:`);
  console.log(`   District image IDs shared with States: ${sharedWithStates.length}`);
  console.log(`   District image IDs shared with Tourist Places: ${sharedWithPlaces.length}`);

  const backupData = {
    timestamp: new Date().toISOString(),
    purpose: 'CIMS Phase 4 Stage 2: Nationwide District Image Transformation Pre-Migration Safety Backup',
    baselineCounts: {
      states: stateCount,
      districts: districtCount,
      touristPlaces: placeCount,
      collections: collectionCount,
      districtActiveImages: districtActiveImgs,
      protectedDistrictsCount: protectedManifest.length,
      eligibleDistrictsCount: districtCount - protectedManifest.length
    },
    protectedDistricts: protectedManifest,
    districts,
    districtEntityImages,
    sharedWithStates,
    sharedWithPlaces
  };

  const backupDir = path.resolve('backend/database/backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(backupDir, 'cims_phase4_stage2_pre_migration_backup_20261129.json');

  fs.writeFileSync(backupFile, JSON.stringify(backupData, null, 2), 'utf8');

  console.log(`\n✓ Pre-Migration Safety Backup successfully created:`);
  console.log(`  Path: ${backupFile}`);
  console.log(`  Size: ${fs.statSync(backupFile).size} bytes`);

  // Verify readability
  const readBack = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  console.log(`  Verification: Read back ${readBack.districts.length} districts and ${readBack.districtEntityImages.length} entity image associations. PASS ✓\n`);

  await closePool();
}

createBackup().catch(console.error);
