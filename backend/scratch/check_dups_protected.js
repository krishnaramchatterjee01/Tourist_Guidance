import fs from 'fs';
import path from 'path';

const manifest = JSON.parse(fs.readFileSync('backend/scratch/protected_districts_manifest.json', 'utf8'));
const protectedIds = new Set(manifest.map(m => m.districtId));

const checkIds = [36, 37, 98, 109, 139, 150, 745, 746, 254, 255, 764, 772, 593, 586, 627, 636];
for (const id of checkIds) {
  const p = manifest.find(m => m.districtId === id);
  console.log(`District ID ${id}: ${p ? `PROTECTED (${p.districtName}, ${p.stateName})` : 'ELIGIBLE (NOT PROTECTED)'}`);
}
