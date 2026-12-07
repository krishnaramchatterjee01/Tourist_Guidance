import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../database/research/darjeeling');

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
const ALLOWED_FEE_STATUS = new Set(['confirmed_free', 'confirmed_paid', 'unconfirmed']);
const ALLOWED_DIST_MODE = new Set(['road_driving', 'local_same_locality', 'unknown']);

export function validateDarjeelingDatasets(dataDir = DATA_DIR) {
  const spots = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-tourist-spots.json'), 'utf8'));
  const topRated = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-top-rated-dataset.json'), 'utf8'));
  const offbeat = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-offbeat-dataset.json'), 'utf8'));
  const accommodations = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-accommodations.json'), 'utf8'));
  const sources = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-research-sources.json'), 'utf8'));
  const cimsMappings = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-cims-mappings.json'), 'utf8'));
  const imageBacklog = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-image-backlog.json'), 'utf8'));
  const distances = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-distances.json'), 'utf8'));
  const excluded = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-excluded-entries.json'), 'utf8'));
  const classChanges = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-classification-changes.json'), 'utf8'));

  const errors = [];
  const warnings = [];
  const slugs = new Set();
  const sourceIds = new Set();
  const accIds = new Set(accommodations.map((a) => a.sourceId));
  const srcRegistryIds = new Set(sources.map((s) => s.id));
  const excludedSlugs = new Set(excluded.map((e) => e.slug));

  if (topRated.length + offbeat.length !== spots.length) {
    errors.push(`Top Rated (${topRated.length}) + Offbeat (${offbeat.length}) != total spots (${spots.length})`);
  }

  for (const s of spots) {
    if (!s.name || !s.slug || !s.sourceId) errors.push(`Missing core identity on spot: ${JSON.stringify(s)}`);
    if (s.stateSlug !== 'west-bengal' || s.districtSlug !== 'darjeeling') {
      errors.push(`Wrong state/district slug on ${s.slug}: ${s.stateSlug}/${s.districtSlug}`);
    }
    if (slugs.has(s.slug)) errors.push(`Duplicate slug: ${s.slug}`);
    slugs.add(s.slug);
    if (sourceIds.has(s.sourceId)) errors.push(`Duplicate sourceId: ${s.sourceId}`);
    sourceIds.add(s.sourceId);

    // Tier mutual exclusivity
    if (Boolean(s.isTopRated) === Boolean(s.isOffbeat)) {
      errors.push(`Spot ${s.slug} must be exclusively Top Rated or Offbeat`);
    }
    if ((s.isTopRated && s.badge !== 'Top Rated') || (s.isOffbeat && s.badge !== 'Offbeat')) {
      errors.push(`Badge mismatch on ${s.slug}: badge=${s.badge}`);
    }

    if (!ALLOWED_PUB.has(s.publicationStatus)) errors.push(`Invalid publicationStatus on ${s.slug}: ${s.publicationStatus}`);
    if (!ALLOWED_PHYSICAL.has(s.physicalAccessibility)) errors.push(`Invalid physicalAccessibility on ${s.slug}`);
    if (!ALLOWED_ACCESS.has(s.publicAccessStatus)) errors.push(`Invalid publicAccessStatus on ${s.slug}`);
    if (!ALLOWED_ADVISORY.has(s.travelAdvisoryStatus)) errors.push(`Invalid travelAdvisoryStatus on ${s.slug}`);
    if (!ALLOWED_MAP_VER.has(s.mapVerificationStatus)) errors.push(`Invalid mapVerificationStatus on ${s.slug}`);

    if (!ALLOWED_FEE_STATUS.has(s.visitorInfo?.entryFeeStatus)) {
      errors.push(`Invalid Purulia-compatible entryFeeStatus on ${s.slug}: ${s.visitorInfo?.entryFeeStatus}`);
    }
    if (typeof s.highlights !== 'string' || !s.highlights.trim()) {
      errors.push(`highlights must be non-empty TEXT string on ${s.slug}`);
    }

    // Darjeeling BBox check
    if (s.latitude != null && s.longitude != null) {
      if (s.latitude < 26.65 || s.latitude > 27.25 || s.longitude < 87.95 || s.longitude > 88.55) {
        errors.push(`Coordinate out of Darjeeling bbox on ${s.slug}: ${s.latitude}, ${s.longitude}`);
      }
    }

    // Strict map_search_only & directionsEnabled invariant
    if (s.mapVerificationStatus === 'map_search_only') {
      if (s.latitude != null || s.longitude != null || s.directionsEnabled) {
        errors.push(`Spot ${s.slug} is map_search_only yet exposes coords or directionsEnabled=true`);
      }
    } else if (['verified_pin', 'verified_entrance'].includes(s.mapVerificationStatus)) {
      if (s.latitude == null || s.longitude == null) {
        errors.push(`Spot ${s.slug} marks ${s.mapVerificationStatus} with null coordinates`);
      }
    }

    if (!s.verificationMetadata?.coordSourceCategory) {
      errors.push(`Missing coordSourceCategory provenance on ${s.slug}`);
    }

    // Rating & fee anti-fabrication checks
    if (s.ratingValue != null && (!s.ratingSource || s.ratingReviewCount == null)) {
      errors.push(`Spot ${s.slug} sets ratingValue without verified ratingSource & ratingReviewCount`);
    }
    if (['informational_only', 'pending_verification', 'rejected_merged'].includes(s.publicationStatus) && s.directionsEnabled) {
      errors.push(`Spot ${s.slug} (${s.publicationStatus}) illegally enables Get Directions`);
    }
    if (s.visitorInfo?.entryFeeStatus === 'unconfirmed' && /₹\s*0|\bfree\b/i.test(s.visitorInfo?.entryFeeText || '')) {
      errors.push(`Spot ${s.slug} exposes unconfirmed entry fee as free/₹0`);
    }

    // Nearby attractions validation (must be slug strings!)
    const seenNearby = new Set();
    for (const n of s.nearbyAttractions || []) {
      if (typeof n !== 'string') {
        errors.push(`nearbyAttractions on ${s.slug} must be slug string, got ${typeof n}`);
        continue;
      }
      if (n === s.slug) errors.push(`Self-referencing nearby attraction on ${s.slug}`);
      if (seenNearby.has(n)) errors.push(`Duplicate nearby attraction '${n}' on ${s.slug}`);
      if (excludedSlugs.has(n)) errors.push(`Excluded attraction '${n}' linked in nearbyAttractions of ${s.slug}`);
      seenNearby.add(n);
    }

    // FK checks
    for (const aId of s.accommodationIds || []) {
      if (!accIds.has(aId)) errors.push(`Missing accommodation reference '${aId}' on spot ${s.slug}`);
    }
    if ((s.accommodationIds || []).length === 0) {
      warnings.push(`Zero nearby circuit stays linked on spot ${s.slug}`);
    }
    for (const rId of s.sourceIds || []) {
      if (!srcRegistryIds.has(rId)) errors.push(`Missing research source reference '${rId}' on spot ${s.slug}`);
    }
    if (!s.visitorInfo?.restrictionsVerificationDate) {
      errors.push(`Missing restrictionsVerificationDate on ${s.slug}`);
    }
  }

  for (const s of spots) {
    for (const n of s.nearbyAttractions || []) {
      if (typeof n === 'string' && !slugs.has(n)) errors.push(`Unknown nearby attraction slug '${n}' on ${s.slug}`);
    }
  }

  // Distance register validation (<=25 km circuit proximity, zero foot_trek driving leaks)
  for (const d of distances) {
    if (!slugs.has(d.spotSlug)) errors.push(`Distance record references unknown spot '${d.spotSlug}'`);
    if (!accIds.has(d.accommodationId)) errors.push(`Distance record references unknown stay '${d.accommodationId}'`);
    if (!ALLOWED_DIST_MODE.has(d.distanceMode)) errors.push(`Invalid distanceMode '${d.distanceMode}' on ${d.spotSlug}`);
    if (d.distanceMode === 'unknown') {
      if (d.distanceKm != null || !d.reason) errors.push(`Unknown distance row on ${d.spotSlug} missing null/reason`);
    } else {
      if (typeof d.distanceKm !== 'number' || d.distanceKm < 0 || d.distanceKm > 25) {
        errors.push(`Computed distance out of 25km circuit bound (${d.distanceKm} km) on ${d.spotSlug} -> ${d.accommodationId}`);
      }
    }
  }

  // CIMS exact reconciliation check
  const cimsSlugs = new Set(cimsMappings.map(m => m.spotSlug));
  const nonOverlapBacklog = imageBacklog.filter(b => !b.overlapWithCimsMappings);
  if (cimsSlugs.size + nonOverlapBacklog.length !== spots.length) {
    errors.push(`CIMS (${cimsSlugs.size}) + non-overlap backlog (${nonOverlapBacklog.length}) != total spots (${spots.length})`);
  }

  for (const m of cimsMappings) {
    if (!sourceIds.has(m.spotSourceId)) errors.push(`CIMS mapping references unknown spot ${m.spotSourceId}`);
    if (!m.displayUrl || !m.thumbnailUrl || !m.licenseName || !m.sourcePageUrl || !m.wikimediaTitle) {
      errors.push(`Incomplete CIMS attribution/urls on ${m.spotSlug}`);
    }
    if (/Saint-Savin|Savin Hill|Bangladesh|Satpura/i.test(m.wikimediaTitle)) {
      errors.push(`Invalid/off-topic Wikimedia file leaked into CIMS mapping on ${m.spotSlug}: ${m.wikimediaTitle}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      totalApprovedSpots: spots.length,
      topRated: topRated.length,
      offbeat: offbeat.length,
      classificationChanges: classChanges.length,
      excludedOrMerged: excluded.length,
      accommodations: accommodations.length,
      sources: sources.length,
      cimsMappings: cimsMappings.length,
      missingApprovedImage: nonOverlapBacklog.length,
      backlogTotal: imageBacklog.length,
      distances: distances.length,
      verifiedPinOrEntrance: spots.filter((s) => ['verified_pin', 'verified_entrance'].includes(s.mapVerificationStatus)).length,
      mapSearchOnly: spots.filter((s) => s.mapVerificationStatus === 'map_search_only').length
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const result = validateDarjeelingDatasets();
  console.log(JSON.stringify(result, null, 2));
  if (!result.valid) process.exit(1);
}
