import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import fs from 'fs';
import path from 'path';
import { getPool, closePool } from '../src/config/db.js';

const TARGET_SLUGS = [
  'andhra-pradesh',
  'goa',
  'kerala',
  'karnataka',
  'jharkhand',
  'maharashtra',
  'madhya-pradesh',
  'odisha',
  'rajasthan',
  'punjab',
  'telangana',
  'uttar-pradesh',
  'tripura',
  'uttarakhand',
  'andaman-and-nicobar-islands',
  'chandigarh',
  'delhi',
  'dadra-and-nagar-haveli-and-daman-and-diu',
  'puducherry'
];

async function main() {
  const pool = getPool();

  console.log('=== STAGE 1: BENCHMARK INSPECTION & TARGET AUDIT ===\n');

  // 1. Inspect India Gate Sunset reference
  console.log('1. Checking Approved Benchmark (India Gate Sunset)...');
  const userAgent = 'ExploreIndia/2.0 (https://exploreindia.org; contact@exploreindia.org) Node/24';
  const wikiApiUrl = 'https://commons.wikimedia.org/w/api.php?action=query&titles=File:India_Gate_Sunset.jpg&prop=imageinfo&iiprop=url|size|extmetadata|mime&format=json';

  try {
    const res = await fetch(wikiApiUrl, { headers: { 'User-Agent': userAgent } });
    const data = await res.json();
    const pages = data.query?.pages || {};
    const page = Object.values(pages)[0];
    if (page && page.imageinfo && page.imageinfo[0]) {
      const info = page.imageinfo[0];
      const meta = info.extmetadata || {};
      console.log('✓ Found Benchmark File: File:India_Gate_Sunset.jpg');
      console.log('  Original URL:  ', info.url);
      console.log('  Dimensions:    ', `${info.width} x ${info.height} (${info.mime})`);
      console.log('  Artist/Author: ', meta.Artist?.value?.replace(/<[^>]+>/g, '') || 'Unknown');
      console.log('  License:       ', meta.LicenseShortName?.value || 'CC');
      console.log('  License URL:   ', meta.LicenseUrl?.value || '');
      console.log('  Description:   ', meta.ImageDescription?.value?.replace(/<[^>]+>/g, '')?.slice(0, 100) || '');

      // Test thumbnail generation URL
      const thumb1920 = info.url.replace('/commons/', '/commons/thumb/') + '/1920px-India_Gate_Sunset.jpg';
      const testThumb = await fetch(thumb1920, { headers: { 'User-Agent': userAgent } });
      console.log('  1920px Thumb:  ', thumb1920);
      console.log('  Thumb Status:  ', testThumb.status, testThumb.headers.get('content-type'));
    } else {
      console.warn('Could not fetch File:India_Gate_Sunset.jpg info from Wikimedia API:', data);
    }
  } catch (err) {
    console.error('Benchmark fetch error:', err.message);
  }

  // 2. Verify target regions and map IDs
  console.log('\n2. Verifying 19 Target Regions in Database...');
  const [targetStates] = await pool.query(
    'SELECT id, name, slug, region_type, image_url, hero_image_url FROM states WHERE slug IN (?) ORDER BY region_type, name',
    [TARGET_SLUGS]
  );
  console.log(`Found ${targetStates.length} / 19 target states/UTs in database.`);

  const [nonTargetStates] = await pool.query(
    'SELECT id, name, slug, region_type FROM states WHERE slug NOT IN (?) ORDER BY region_type, name',
    [TARGET_SLUGS]
  );
  console.log(`Identified ${nonTargetStates.length} / 17 protected non-target states/UTs.`);

  // Baseline counts
  const [[{ stateCount }]] = await pool.query('SELECT COUNT(*) as stateCount FROM states');
  const [[{ districtCount }]] = await pool.query('SELECT COUNT(*) as districtCount FROM districts');
  const [[{ placeCount }]] = await pool.query('SELECT COUNT(*) as placeCount FROM tourist_places');
  const [[{ collectionCount }]] = await pool.query('SELECT COUNT(*) as collectionCount FROM destination_collections');
  const [[{ districtActiveImgs }]] = await pool.query("SELECT COUNT(*) as districtActiveImgs FROM entity_images WHERE entity_type = 'district' AND is_active = 1");

  console.log('\n3. Database Baseline Counts:');
  console.log(`   States:                  ${stateCount} (Expected: 36)`);
  console.log(`   Districts:               ${districtCount} (Expected: 784)`);
  console.log(`   Tourist Places:          ${placeCount} (Expected: 172)`);
  console.log(`   Destination Collections: ${collectionCount} (Expected: 5)`);
  console.log(`   District Active Images:  ${districtActiveImgs} (Expected: 1533)`);

  // 4. Fetch the exact 38 target image associations
  const [targetEntityImages] = await pool.query(`
    SELECT 
      s.id as state_id, s.name as state_name, s.slug, s.region_type,
      ei.id as entity_image_id, ei.image_role, ei.display_order, ei.is_active,
      i.id as image_id, i.provider_name, i.provider_image_id, i.original_url,
      i.display_url, i.enhanced_url, i.thumbnail_url, i.source_page_url,
      i.title, i.description, i.alt_text, i.photographer_name,
      i.license_name, i.license_url, i.attribution_text,
      i.width, i.height, i.format, i.quality_score, i.composite_score,
      i.geo_accuracy_score, i.technical_score, i.aesthetic_score,
      i.tourism_score, i.recency_score, i.resolution_label,
      i.is_ai_enhanced, i.enhancement_operations,
      i.is_ai_generated, i.generation_prompt, i.ai_model, i.ai_disclosure_text
    FROM states s
    JOIN entity_images ei ON ei.state_id = s.id AND ei.entity_type = 'state' AND ei.is_active = 1
    JOIN images i ON ei.image_id = i.id
    WHERE s.slug IN (?) AND ei.image_role IN ('primary', 'hero')
    ORDER BY s.region_type, s.name, ei.image_role
  `, [TARGET_SLUGS]);

  console.log(`\n4. Target Image Associations: Found ${targetEntityImages.length} / 38 active target roles.`);

  // 5. Fetch non-target state associations to verify unchanged later
  const [nonTargetEntityImages] = await pool.query(`
    SELECT 
      s.id as state_id, s.name as state_name, s.slug,
      ei.id as entity_image_id, ei.image_role, ei.image_id, i.display_url
    FROM states s
    JOIN entity_images ei ON ei.state_id = s.id AND ei.entity_type = 'state' AND ei.is_active = 1
    JOIN images i ON ei.image_id = i.id
    WHERE s.slug NOT IN (?) AND ei.image_role IN ('primary', 'hero')
    ORDER BY s.region_type, s.name, ei.image_role
  `, [TARGET_SLUGS]);

  console.log(`   Non-Target Image Associations: Found ${nonTargetEntityImages.length} / 34 active protected roles.`);

  // 6. Check for shared image IDs
  const targetImageIds = targetEntityImages.map(r => r.image_id);
  const [sharedWithDistricts] = await pool.query(`
    SELECT ei.id, ei.district_id, ei.image_id, d.name as district_name
    FROM entity_images ei
    JOIN districts d ON ei.district_id = d.id
    WHERE ei.entity_type = 'district' AND ei.image_id IN (?)
  `, [targetImageIds]);

  console.log(`\n5. Shared Image IDs Audit: ${sharedWithDistricts.length} target state image IDs are shared with district records.`);
  if (sharedWithDistricts.length > 0) {
    console.log('   Shared Details:', sharedWithDistricts.map(s => `Image #${s.image_id} shared with District ${s.district_name}`).join(', '));
    console.log('   SAFEGUARD ACTIVE: State updates will insert new image records or update entity_images exclusively where entity_type = "state".');
  }

  // 7. Write comprehensive timestamped rollback backup
  const backup = {
    timestamp: new Date().toISOString(),
    purpose: 'CIMS Premium Cinematic Image Migration - Pre-Migration Rollback Backup (38 Target Roles)',
    targetSlugs: TARGET_SLUGS,
    baselineCounts: {
      states: stateCount,
      districts: districtCount,
      touristPlaces: placeCount,
      collections: collectionCount,
      districtActiveImages: districtActiveImgs,
      targetRolesCount: targetEntityImages.length,
      nonTargetRolesCount: nonTargetEntityImages.length
    },
    targetStates,
    nonTargetStates,
    targetEntityImages,
    nonTargetEntityImagesSummary: nonTargetEntityImages,
    sharedDistrictAssociations: sharedWithDistricts
  };

  const backupDir = path.resolve('backend/database/backups');
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, 'premium_migration_pre_backup_20261129.json');
  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2), 'utf8');

  console.log(`\n✓ Pre-Migration Rollback Backup successfully created:`);
  console.log(`  Path: ${backupPath}`);
  console.log(`  Size: ${fs.statSync(backupPath).size} bytes`);

  // Verify backup readability
  const readBack = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  console.log(`  Verification: Read back ${readBack.targetEntityImages.length} target records and ${readBack.nonTargetEntityImagesSummary.length} non-target records. PASS ✓\n`);

  await closePool();
}

main().catch(async (e) => {
  console.error('Stage 1 Error:', e);
  await closePool();
  process.exit(1);
});
