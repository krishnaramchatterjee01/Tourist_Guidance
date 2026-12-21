import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESEARCH_ROOT = path.resolve(__dirname, '../database/research/batch-01');
const DARJEELING_DEST = path.resolve(__dirname, '../database/research/darjeeling/darjeeling-tourist-spots.json');
const PURULIA_DEST = path.resolve(__dirname, '../database/research/purulia/purulia-tourist-spots.json');

const DISTRICTS = ['kalimpong', 'jalpaiguri', 'alipurduar'];
const BBOX = {
  kalimpong: { minLat: 26.84, maxLat: 27.22, minLon: 88.42, maxLon: 88.92 },
  jalpaiguri: { minLat: 26.40, maxLat: 27.04, minLon: 88.35, maxLon: 89.15 },
  alipurduar: { minLat: 26.38, maxLat: 26.88, minLon: 89.05, maxLon: 89.88 }
};
const ALLOWED_LIC = /^(CC[\s-]*(?:BY(?:-SA)?|0)|Public\s*domain|PD)/i;
const ALLOWED_FEE = new Set(['free', 'paid', 'unconfirmed']);
const ALLOWED_HOURS = new Set(['verified_schedule', 'daylight_only', 'unconfirmed']);

function readJson(p, errors) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (err) {
    errors.push(`Invalid JSON or missing file ${p}: ${err.message}`);
    return null;
  }
}

export function validateBatch01({ writeReport = false } = {}) {
  const errors = [];
  const warnings = [];
  const districtStats = {};

  // Load reference districts to check cross-district uniqueness
  const refSlugs = new Map();
  for (const [district, file] of [['darjeeling', DARJEELING_DEST], ['purulia', PURULIA_DEST]]) {
    const ref = readJson(file, errors);
    const list = Array.isArray(ref) ? ref : ref?.destinations;
    if (!Array.isArray(list) || !list.length || list.some(d => typeof d?.slug !== 'string' || !d.slug.trim())) {
      errors.push(`Missing or invalid required reference dataset: ${district}`);
      continue;
    }
    for (const d of list) refSlugs.set(d.slug, district);
  }

  const batchSlugs = new Map();
  const batchSourceIds = new Set();

  for (const dist of DISTRICTS) {
    const dir = path.join(RESEARCH_ROOT, dist);
    const requiredFiles = [
      `${dist}-candidates.json`, `${dist}-destinations.json`, `${dist}-classification.json`,
      `${dist}-gps-register.json`, `${dist}-accessibility-register.json`, `${dist}-accommodations.json`,
      `${dist}-accommodation-gps.json`, `${dist}-distances.json`, `${dist}-nearby-attractions.json`,
      `${dist}-image-candidates.json`, `${dist}-image-backlog.json`, `${dist}-excluded-entries.json`,
      `${dist}-pending-verification.json`, `${dist}-source-register.json`, `${dist}-research-report.md`
    ];
    for (const f of requiredFiles) {
      if (!fs.existsSync(path.join(dir, f))) errors.push(`Missing required artifact: ${dist}/${f}`);
    }

    const destData = readJson(path.join(dir, `${dist}-destinations.json`), errors);
    const accData = readJson(path.join(dir, `${dist}-accommodations.json`), errors);
    const distData = readJson(path.join(dir, `${dist}-distances.json`), errors);
    const imgCandData = readJson(path.join(dir, `${dist}-image-candidates.json`), errors);
    const imgBacklogData = readJson(path.join(dir, `${dist}-image-backlog.json`), errors);
    const candData = readJson(path.join(dir, `${dist}-candidates.json`), errors);
    const clsData = readJson(path.join(dir, `${dist}-classification.json`), errors);
    if (!destData || !accData || !distData || !imgCandData || !imgBacklogData || !candData || !clsData) continue;

    const dests = destData.destinations || [];
    const accs = accData.accommodations || [];
    const accIds = new Set(accs.map(a => a.sourceId));
    const slugSet = new Set();
    const bbox = BBOX[dist];

    for (const d of dests) {
      if (!d.sourceId || !d.slug || !d.name || !d.description || !d.aboutText) {
        errors.push(`[${dist}] Missing core field on ${d.slug || d.name}`);
      }
      if (d.districtSlug !== dist) errors.push(`[${dist}] Wrong districtSlug ${d.districtSlug} on ${d.slug}`);
      if (batchSourceIds.has(d.sourceId)) errors.push(`[${dist}] Duplicate sourceId ${d.sourceId}`);
      batchSourceIds.add(d.sourceId);

      if (slugSet.has(d.slug)) errors.push(`[${dist}] Duplicate slug ${d.slug}`);
      slugSet.add(d.slug);

      if (batchSlugs.has(d.slug)) {
        errors.push(`Cross-district duplicate slug ${d.slug} in ${batchSlugs.get(d.slug)} and ${dist}`);
      }
      batchSlugs.set(d.slug, dist);

      if (refSlugs.has(d.slug)) {
        errors.push(`Duplicate slug ${d.slug} collides with existing district ${refSlugs.get(d.slug)}`);
      }

      if (Boolean(d.isTopRated) === Boolean(d.isOffbeat)) {
        errors.push(`[${dist}] Classification overlap/missing on ${d.slug}`);
      }
      if (d.ratingValue !== null) {
        errors.push(`[${dist}] Fabricated numeric rating on ${d.slug}`);
      }
      if (!ALLOWED_FEE.has(d.visitorInfo?.entryFeeStatus)) {
        errors.push(`[${dist}] Invalid entryFeeStatus on ${d.slug}`);
      }
      if (!ALLOWED_HOURS.has(d.visitorInfo?.openingHoursStatus)) {
        errors.push(`[${dist}] Invalid openingHoursStatus on ${d.slug}`);
      }

      if (d.mapVerificationStatus === 'map_search_only') {
        if (d.latitude !== null || d.longitude !== null || d.directionsEnabled !== false) {
          errors.push(`[${dist}] map_search_only invariant broken on ${d.slug}`);
        }
        if (!String(d.mapUrl || '').includes('google.com/maps/search/')) {
          errors.push(`[${dist}] Invalid search-only mapUrl on ${d.slug}`);
        }
      } else {
        if (typeof d.latitude !== 'number' || typeof d.longitude !== 'number') {
          errors.push(`[${dist}] Non-numeric coordinates on ${d.slug}`);
        } else if (d.latitude < bbox.minLat || d.latitude > bbox.maxLat || d.longitude < bbox.minLon || d.longitude > bbox.maxLon) {
          errors.push(`[${dist}] Coordinates (${d.latitude},${d.longitude}) outside ${dist} bbox on ${d.slug}`);
        }
        if (d.accessibilityDetails?.trekDistanceKm && d.directionsEnabled && d.roadAccess?.includes('No direct motor')) {
          warnings.push(`[${dist}] directionsEnabled true on trek-only ${d.slug}`);
        }
      }

      for (const aid of d.accommodationIds || []) {
        if (!accIds.has(aid)) errors.push(`[${dist}] Unknown accommodationId ${aid} on ${d.slug}`);
      }
    }

    // Distance validation
    for (const row of distData.distances || []) {
      if (row.routeSegmentType === 'trek_trail_and_road_hybrid' && row.roadDistanceKm !== null) {
        errors.push(`[${dist}] Trek route conflates roadDistanceKm on ${row.destinationSlug}`);
      }
      if (row.verificationStatus === 'pending_osrm_calculation') {
        errors.push(`[${dist}] Unfinished OSRM calculation on ${row.destinationSlug}->${row.accommodationSourceId}`);
      }
      if (row.verificationStatus === 'verified_osrm_road_driving') {
        if (typeof row.roadDistanceKm !== 'number' || row.roadDistanceKm < 0) {
          errors.push(`[${dist}] Invalid OSRM roadDistanceKm on ${row.destinationSlug}`);
        }
      }
    }

    // Image candidates validation
    const imgSlugs = new Set();
    for (const c of imgCandData.candidates || []) {
      if (!ALLOWED_LIC.test(c.license || '')) {
        errors.push(`[${dist}] Disallowed license "${c.license}" on ${c.destinationSlug}`);
      }
      if (/\.pdf$/i.test(c.commonsTitle || '') || /caterpillar|agamemnon|beetle|scarab/i.test(c.commonsTitle || '')) {
        errors.push(`[${dist}] Forbidden subject/file "${c.commonsTitle}" on ${c.destinationSlug}`);
      }
      imgSlugs.add(c.destinationSlug);
    }

    districtStats[dist] = {
      candidatesReviewed: candData.candidates?.length || 0,
      approved: dests.length,
      topRated: dests.filter(d => !d.isOffbeat).length,
      offbeat: dests.filter(d => d.isOffbeat).length,
      verifiedCoordinates: dests.filter(d => d.latitude !== null).length,
      searchOnlyMaps: dests.filter(d => d.latitude === null).length,
      accommodations: accs.length,
      verifiedAccCoordinates: accs.filter(a => a.latitude !== null).length,
      distancesTotal: distData.distances?.length || 0,
      verifiedOsrmRoad: (distData.distances || []).filter(x => x.verificationStatus === 'verified_osrm_road_driving').length,
      trekOnlyRoutes: (distData.distances || []).filter(x => x.verificationStatus === 'trek_verified_no_motor_final_access').length,
      unknownRoutes: (distData.distances || []).filter(x => x.verificationStatus === 'unknown_coordinates_unpinned').length,
      eligibleImages: imgCandData.candidates?.length || 0,
      imageBacklog: imgBacklogData.backlog?.length || 0
    };
  }

  // Root & Workstream B required artifacts check
  for (const rel of [
    'batch-01-cross-district-reconciliation.json',
    'batch-01-source-register.json',
    'existing-accommodation-images/accommodation-image-audit.json',
    'existing-accommodation-images/accommodation-image-candidates.json',
    'existing-accommodation-images/accommodation-image-dry-run.json',
    'existing-accommodation-images/accommodation-image-backlog.json'
  ]) {
    if (!fs.existsSync(path.join(RESEARCH_ROOT, rel))) errors.push(`Missing root/Workstream-B file: ${rel}`);
  }

  const report = {
    validatedAt: new Date().toISOString(),
    valid: errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors,
    warnings,
    districtStats
  };
  if (writeReport) fs.writeFileSync(path.join(RESEARCH_ROOT, 'batch-01-validation-report.json'), JSON.stringify(report, null, 2));
  return report;
}

if (process.argv[1] && process.argv[1].endsWith('validateBatch01Datasets.js')) {
  const res = validateBatch01();
  console.log(JSON.stringify(res, null, 2));
  if (!res.valid) process.exit(1);
}
