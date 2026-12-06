import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../database/research/purulia');

const ALLOWED_PUB = new Set([
  'publishable',
  'publishable_with_advisory',
  'informational_only',
  'pending_verification',
  'rejected_merged'
]);
const ALLOWED_PHYSICAL = new Set(['easy', 'moderate', 'difficult', 'unknown']);
const ALLOWED_ACCESS = new Set(['open', 'permission_required', 'seasonal', 'temporarily_closed', 'restricted', 'unconfirmed']);
const ALLOWED_ADVISORY = new Set(['none_identified', 'precautions_required', 'significant_hazards', 'visit_not_recommended', 'insufficient_info']);
const ALLOWED_MAP_VER = new Set(['verified_pin', 'verified_entrance', 'map_search_only', 'unverified']);

export function validatePuruliaDatasets(dataDir = DATA_DIR) {
  const spots = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-tourist-spots.json'), 'utf8'));
  const accommodations = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-accommodations.json'), 'utf8'));
  const sources = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-research-sources.json'), 'utf8'));
  const cimsMappings = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-cims-mappings.json'), 'utf8'));

  const errors = [];
  const warnings = [];
  const slugs = new Set();
  const sourceIds = new Set();
  const accIds = new Set(accommodations.map((a) => a.sourceId));
  const srcRegistryIds = new Set(sources.map((s) => s.id));

  for (const s of spots) {
    if (!s.name || !s.slug || !s.sourceId) errors.push(`Missing core identity on spot: ${JSON.stringify(s)}`);
    if (slugs.has(s.slug)) errors.push(`Duplicate slug: ${s.slug}`);
    slugs.add(s.slug);
    if (sourceIds.has(s.sourceId)) errors.push(`Duplicate sourceId: ${s.sourceId}`);
    sourceIds.add(s.sourceId);

    if (!ALLOWED_PUB.has(s.publicationStatus)) errors.push(`Invalid publicationStatus on ${s.slug}: ${s.publicationStatus}`);
    if (!ALLOWED_PHYSICAL.has(s.physicalAccessibility)) errors.push(`Invalid physicalAccessibility on ${s.slug}`);
    if (!ALLOWED_ACCESS.has(s.publicAccessStatus)) errors.push(`Invalid publicAccessStatus on ${s.slug}`);
    if (!ALLOWED_ADVISORY.has(s.travelAdvisoryStatus)) errors.push(`Invalid travelAdvisoryStatus on ${s.slug}`);
    if (!ALLOWED_MAP_VER.has(s.mapVerificationStatus)) errors.push(`Invalid mapVerificationStatus on ${s.slug}`);

    // Geographic bounds check for Purulia district (only for non-rejected entries with coordinates)
    if (s.publicationStatus !== 'rejected_merged' && s.latitude != null && s.longitude != null) {
      if (s.latitude < 22.65 || s.latitude > 23.85 || s.longitude < 85.75 || s.longitude > 86.95) {
        errors.push(`Coordinate out of Purulia bbox on ${s.slug}: ${s.latitude}, ${s.longitude}`);
      }
    }

    // Policy checks: editorial Top Rated allowed without fabricated numerical score;
    // any populated numerical rating must have verified source & review count.
    if (s.ratingValue != null && (!s.ratingSource || s.ratingReviewCount == null)) {
      errors.push(`Spot ${s.slug} sets ratingValue without verified ratingSource & ratingReviewCount`);
    }
    if (
      ['informational_only', 'pending_verification', 'rejected_merged'].includes(s.publicationStatus) &&
      s.directionsEnabled
    ) {
      errors.push(`Spot ${s.slug} (${s.publicationStatus}) illegally enables Get Directions`);
    }
    if (s.visitorInfo?.entryFeeStatus === 'unconfirmed' && /₹\s*0|free/i.test(s.visitorInfo?.entryFeeText || '')) {
      errors.push(`Spot ${s.slug} exposes unconfirmed entry fee as free/₹0`);
    }

    // Foreign key reference checks
    for (const aId of s.accommodationIds || []) {
      if (!accIds.has(aId)) errors.push(`Missing accommodation reference '${aId}' on spot ${s.slug}`);
    }
    for (const rId of s.sourceIds || []) {
      if (!srcRegistryIds.has(rId)) errors.push(`Missing research source reference '${rId}' on spot ${s.slug}`);
    }
  }

  for (const m of cimsMappings) {
    if (!sourceIds.has(m.spotSourceId)) errors.push(`CIMS mapping references unknown spot ${m.spotSourceId}`);
    if (!m.displayUrl || !m.licenseName || !m.sourcePageUrl) {
      errors.push(`Incomplete CIMS attribution on ${m.spotSlug}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      spots: spots.length,
      accommodations: accommodations.length,
      sources: sources.length,
      cimsMappings: cimsMappings.length
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const result = validatePuruliaDatasets();
  console.log(JSON.stringify(result, null, 2));
  if (!result.valid) process.exit(1);
}
