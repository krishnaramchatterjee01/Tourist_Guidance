import fs from 'fs';
import { getPool, closePool } from '../src/config/db.js';

async function main() {
  const pool = getPool();
  const manifest = JSON.parse(fs.readFileSync('backend/scratch/protected_districts_manifest.json', 'utf8'));
  const protectedIds = new Set(manifest.map(d => d.districtId));

  const [districts] = await pool.query(`
    SELECT d.id, d.name, d.slug, s.name as state_name, d.image_url,
           i.id as image_id, i.title, i.width, i.height, i.quality_score, i.photographer_name
    FROM districts d
    JOIN states s ON d.state_id = s.id
    LEFT JOIN entity_images ei ON ei.district_id = d.id AND ei.entity_type = 'district' AND ei.image_role = 'primary' AND ei.is_active = 1
    LEFT JOIN images i ON ei.image_id = i.id
    ORDER BY s.name, d.name
  `);

  const eligible = districts.filter(d => !protectedIds.has(d.id));
  console.log(`Total eligible districts to replace: ${eligible.length}`);

  let lowResCount = 0;
  let unscaledCount = 0;
  let sub80Count = 0;

  for (const d of eligible) {
    if ((d.width || 0) < 1200) lowResCount++;
    if (d.image_url && d.image_url.includes('thumbnail_unscaled')) unscaledCount++;
    if ((d.quality_score || 0) < 80) sub80Count++;
  }

  console.log(`Eligible with width < 1200: ${lowResCount}`);
  console.log(`Eligible with unscaled raw URL: ${unscaledCount}`);
  console.log(`Eligible with QS < 80: ${sub80Count}`);
  console.log('\nSample 10 eligible districts currently in DB:');
  console.log(eligible.slice(0, 10).map(d => ({
    name: d.name,
    state: d.state_name,
    title: d.title,
    dimensions: `${d.width}x${d.height}`,
    qs: d.quality_score,
    photographer: d.photographer_name
  })));

  await closePool();
}

main().catch(console.error);
