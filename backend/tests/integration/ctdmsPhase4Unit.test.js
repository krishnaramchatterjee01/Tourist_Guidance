import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertAllowedTargetDatabaseName,
  assertSafeSql,
  inspectSqlSafety,
  sanitizeSqlDumpForIsolatedDb
} from '../../src/ctdms/dbSafety.js';
import {
  DEFAULT_RESEARCH_ROOT,
  loadManifest,
  resolveSafeApprovedPath
} from '../../src/ctdms/manifestLoader.js';
import { validateLoadedDataset } from '../../src/ctdms/schemaValidator.js';
import { reconcileManifestWithDb } from '../../src/ctdms/reconciliationEngine.js';
import { evaluateCimsCandidateCompatibility } from '../../src/ctdms/cimsCompatibility.js';
import {
  buildInvalidationHandoffEvent,
  emitInvalidationHandoff,
  readLatestInvalidationHandoff
} from '../../src/ctdms/cacheInvalidationHandoff.js';
import { runOsrmDistanceWorker } from '../../src/ctdms/workers/osrmWorker.js';
import { runNominatimGeocodeWorker } from '../../src/ctdms/workers/nominatimWorker.js';
import { runWikimediaCandidateWorker } from '../../src/ctdms/workers/wikimediaWorker.js';
import {
  executeWorkerQueue,
  mapWorkerStateToImageJobStatus
} from '../../src/ctdms/workers/workerRunner.js';

const tmpDirs = [];
function makeTmpDir(prefix = 'ctdms-unit-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function buildValidFixtureManifest(dir, overrides = {}) {
  const destinations = overrides.destinations ?? [
    {
      sourceId: 'west-bengal-darjeeling-sample-spot',
      stateSlug: 'west-bengal',
      districtSlug: 'darjeeling',
      slug: 'sample-spot',
      name: 'Sample Hill Point',
      description: 'Scenic Himalayan viewpoint.',
      category: 'Viewpoint',
      isTopRated: false,
      isOffbeat: true,
      badge: 'Offbeat',
      ratingValue: null,
      latitude: 27.01,
      longitude: 88.25,
      mapVerificationStatus: 'verified_pin',
      mapUrl: 'https://www.google.com/maps/search/?api=1&query=27.01,88.25',
      directionsEnabled: true,
      publicationStatus: 'publishable',
      physicalAccessibility: 'easy',
      publicAccessStatus: 'open',
      travelAdvisoryStatus: 'none_identified',
      visitorInfo: { entryFeeStatus: 'confirmed_free', openingHoursStatus: 'daylight_only' },
      accommodationIds: ['acc-sample-1'],
      sourceIds: ['src-sample-1']
    }
  ];
  const accommodations = overrides.accommodations ?? [
    {
      sourceId: 'acc-sample-1',
      stateSlug: 'west-bengal',
      districtSlug: 'darjeeling',
      zoneName: 'Sample Zone',
      name: 'Sample Lodge',
      accommodationType: 'Heritage Homestay',
      imageUrl: null,
      verificationStatus: 'operator_listed'
    }
  ];
  const distances = overrides.distances ?? [
    {
      destinationSlug: 'sample-spot',
      destinationSourceId: 'west-bengal-darjeeling-sample-spot',
      accommodationSourceId: 'acc-sample-1',
      routeSegmentType: 'road_driving',
      roadDistanceKm: 4.5,
      verificationStatus: 'verified_osrm_road_driving'
    }
  ];
  const imageCandidates = overrides.imageCandidates ?? [
    {
      spotSourceId: 'west-bengal-darjeeling-sample-spot',
      spotSlug: 'sample-spot',
      spotName: 'Sample Hill Point',
      providerName: 'wikimedia',
      commonsTitle: 'File:Sample Hill.jpg',
      displayUrl: 'https://upload.wikimedia.org/wikipedia/commons/sample.jpg',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Sample_Hill.jpg',
      photographerName: 'Test Photographer',
      licenseName: 'CC BY-SA 4.0',
      authenticityVerified: true
    }
  ];
  const sources = overrides.sources ?? [
    { id: 'src-sample-1', title: 'Official Darjeeling District Portal', publisher: 'Govt WB', accessedAt: '2026-12-07' }
  ];
  const reconciliationRules = overrides.reconciliationRules ?? { specialBoundaryResolutions: [] };

  fs.writeFileSync(path.join(dir, 'dest.json'), JSON.stringify(destinations, null, 2));
  fs.writeFileSync(path.join(dir, 'acc.json'), JSON.stringify(accommodations, null, 2));
  fs.writeFileSync(path.join(dir, 'dist.json'), JSON.stringify(distances, null, 2));
  fs.writeFileSync(path.join(dir, 'img.json'), JSON.stringify(imageCandidates, null, 2));
  fs.writeFileSync(path.join(dir, 'src.json'), JSON.stringify(sources, null, 2));
  fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify(reconciliationRules, null, 2));

  const manifest = {
    manifestVersion: '1.0.0',
    stateSlug: 'west-bengal',
    districtSlug: 'darjeeling',
    districtIdExpected: 6,
    districtAbout: 'Sample district summary.',
    inputs: {
      destinations: './dest.json',
      accommodations: './acc.json',
      distances: './dist.json',
      imageCandidates: './img.json',
      sources: './src.json',
      reconciliationRules: './rules.json'
    },
    legacyReconciliation: [],
    policyFlags: {
      allowNewDistrictInsertion: false,
      allowSchemaMigration: false,
      activateCimsMappings: false,
      requireDryRunApproval: true
    },
    ...(overrides.manifestOverrides || {})
  };
  const manifestPath = path.join(dir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return manifestPath;
}

describe('CTDMS Phase 4 — Manifests, Validation, Reconciliation, Safety, CIMS, Workers & Handoff', () => {
  after(() => {
    for (const d of tmpDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  test('1. Valid manifest loading resolves real Purulia (56) and Darjeeling (78) manifests with deterministic checksums', () => {
    const purManifest = path.join(DEFAULT_RESEARCH_ROOT, 'manifests/purulia.test-manifest.json');
    const darManifest = path.join(DEFAULT_RESEARCH_ROOT, 'manifests/darjeeling.test-manifest.json');

    const p1 = loadManifest(purManifest);
    const p2 = loadManifest(purManifest);
    assert.equal(p1.datasets.destinations.length, 56);
    assert.equal(p1.datasets.imageCandidates.length, 27);
    assert.equal(p1.compositeInputChecksum, p2.compositeInputChecksum);

    const d1 = loadManifest(darManifest);
    assert.equal(d1.datasets.destinations.length, 78);
    assert.equal(d1.datasets.imageCandidates.length, 52);

    assert.equal(validateLoadedDataset(p1).valid, true);
    assert.equal(validateLoadedDataset(d1).valid, true);
  });

  test('2. Invalid manifest version is rejected cleanly', () => {
    const dir = makeTmpDir();
    const mp = buildValidFixtureManifest(dir, { manifestOverrides: { manifestVersion: '2.0.0' } });
    assert.throws(() => loadManifest(mp, { approvedRoots: [dir] }), /Unsupported manifestVersion/);
  });

  test('3. Missing or malformed input files are rejected cleanly', () => {
    const dir = makeTmpDir();
    const mp = buildValidFixtureManifest(dir);
    fs.unlinkSync(path.join(dir, 'dist.json'));
    assert.throws(() => loadManifest(mp, { approvedRoots: [dir] }), /does not exist/);

    const dir2 = makeTmpDir();
    const mp2 = buildValidFixtureManifest(dir2);
    fs.writeFileSync(path.join(dir2, 'acc.json'), '{ invalid json ');
    assert.throws(() => loadManifest(mp2, { approvedRoots: [dir2] }), /Invalid JSON/);
  });

  test('4. Path traversal and escapes outside approved directories are blocked', () => {
    const dir = makeTmpDir();
    const outsideDir = makeTmpDir('ctdms-outside-');
    const outsideFile = path.join(outsideDir, 'secret.json');
    fs.writeFileSync(outsideFile, '[]');

    assert.throws(
      () => resolveSafeApprovedPath(dir, outsideFile, [dir], 'inputs.destinations'),
      /CTDMS_SECURITY_BLOCKED/
    );
    assert.throws(
      () => resolveSafeApprovedPath(dir, `../${path.basename(outsideDir)}/secret.json`, [dir], 'inputs.destinations'),
      /CTDMS_SECURITY_BLOCKED/
    );

    const mp = buildValidFixtureManifest(dir);
    assert.throws(
      () => loadManifest(mp, { approvedRoots: [DEFAULT_RESEARCH_ROOT] }),
      /CTDMS_SECURITY_BLOCKED/
    );
  });

  test('5. Administrative hierarchy mismatch is rejected', () => {
    const dir = makeTmpDir();
    const mp = buildValidFixtureManifest(dir, {
      destinations: [{
        sourceId: 'west-bengal-kalimpong-wrong-spot',
        stateSlug: 'west-bengal',
        districtSlug: 'kalimpong',
        slug: 'wrong-spot',
        name: 'Wrong District Spot',
        description: 'Belongs to another district.',
        category: 'Hills',
        isTopRated: false,
        isOffbeat: true,
        badge: 'Offbeat',
        ratingValue: null,
        latitude: 27.01,
        longitude: 88.25,
        mapVerificationStatus: 'verified_pin',
        mapUrl: 'https://www.google.com/maps/search/?api=1&query=27.01,88.25',
        directionsEnabled: true,
        publicationStatus: 'publishable'
      }]
    });
    const res = validateLoadedDataset(loadManifest(mp, { approvedRoots: [dir] }));
    assert.equal(res.valid, false);
    assert.match(res.errors.join(' | '), /Hierarchy mismatch/);
  });

  test('6. Duplicate sourceId rejection in validation & reconciliation', () => {
    const dir = makeTmpDir();
    const base = {
      sourceId: 'west-bengal-darjeeling-dup-1',
      stateSlug: 'west-bengal',
      districtSlug: 'darjeeling',
      name: 'Dup One',
      description: 'Spot A',
      category: 'Park',
      isTopRated: true,
      isOffbeat: false,
      badge: 'Top Rated',
      ratingValue: null,
      mapVerificationStatus: 'map_search_only',
      mapUrl: 'https://www.google.com/maps/search/?api=1&query=Dup+One',
      directionsEnabled: false,
      publicationStatus: 'publishable',
      accommodationIds: [],
      sourceIds: ['src-sample-1']
    };
    const mp = buildValidFixtureManifest(dir, {
      destinations: [
        { ...base, slug: 'dup-a' },
        { ...base, slug: 'dup-b' }
      ],
      distances: [],
      imageCandidates: []
    });
    const loaded = loadManifest(mp, { approvedRoots: [dir] });
    assert.equal(validateLoadedDataset(loaded).valid, false);
    const rec = reconcileManifestWithDb(loaded, {
      state: { id: 28, slug: 'west-bengal' },
      district: { id: 6, state_id: 28, slug: 'darjeeling' },
      districtPlaces: [],
      allPlaceIdentities: []
    });
    assert.equal(rec.hasBlockingConflicts, true);
    assert.ok(rec.destinationResults[1].conflicts.some((c) => c.code === 'MANIFEST_DUPLICATE_SOURCE_ID'));
  });

  test('7 & 8. Cross-district slug collision & conflicting identity match are blocked without guessing', () => {
    const dir = makeTmpDir();
    const mp = buildValidFixtureManifest(dir, {
      destinations: [
        {
          sourceId: 'west-bengal-darjeeling-global-slug-hit',
          stateSlug: 'west-bengal',
          districtSlug: 'darjeeling',
          slug: 'deolo-hill',
          name: 'Deolo Clone',
          description: 'Collides globally',
          category: 'Hill',
          isTopRated: false,
          isOffbeat: true,
          badge: 'Offbeat',
          ratingValue: null,
          mapVerificationStatus: 'map_search_only',
          mapUrl: 'https://www.google.com/maps/search/?api=1&query=Deolo',
          directionsEnabled: false,
          publicationStatus: 'publishable'
        },
        {
          sourceId: 'west-bengal-darjeeling-tiger-hill',
          existingDbPlaceId: 21,
          stateSlug: 'west-bengal',
          districtSlug: 'darjeeling',
          slug: 'tiger-hill',
          name: 'Tiger Hill Conflict',
          description: 'Explicit ID points to 21 while source/slug point to 20',
          category: 'Hill',
          isTopRated: true,
          isOffbeat: false,
          badge: 'Top Rated',
          ratingValue: null,
          mapVerificationStatus: 'map_search_only',
          mapUrl: 'https://www.google.com/maps/search/?api=1&query=Tiger+Hill',
          directionsEnabled: false,
          publicationStatus: 'publishable'
        }
      ],
      distances: [],
      imageCandidates: []
    });
    const loaded = loadManifest(mp, { approvedRoots: [dir] });
    const rec = reconcileManifestWithDb(loaded, {
      state: { id: 28, slug: 'west-bengal' },
      district: { id: 6, state_id: 28, slug: 'darjeeling' },
      districtPlaces: [
        { id: 20, source_id: 'west-bengal-darjeeling-tiger-hill', state_id: 28, district_id: 6, slug: 'tiger-hill', name: 'Tiger Hill' },
        { id: 21, source_id: 'west-bengal-darjeeling-batasia-loop-war-memorial', state_id: 28, district_id: 6, slug: 'batasia-loop-war-memorial', name: 'Batasia Loop' }
      ],
      allPlaceIdentities: [
        { id: 41, source_id: 'west-bengal-kalimpong-deolo-hill', state_id: 28, district_id: 11, slug: 'deolo-hill', name: 'Deolo Hill' },
        { id: 20, source_id: 'west-bengal-darjeeling-tiger-hill', state_id: 28, district_id: 6, slug: 'tiger-hill', name: 'Tiger Hill' },
        { id: 21, source_id: 'west-bengal-darjeeling-batasia-loop-war-memorial', state_id: 28, district_id: 6, slug: 'batasia-loop-war-memorial', name: 'Batasia Loop' }
      ]
    });

    assert.equal(rec.hasBlockingConflicts, true);
    assert.ok(rec.destinationResults[0].conflicts.some((c) => c.code === 'GLOBAL_SLUG_COLLISION'));
    assert.ok(rec.destinationResults[1].conflicts.some((c) => c.code === 'CONFLICTING_IDENTITY_MATCH'));
  });

  test('9, 10, 11, 12 & 13. Enforces map_search_only, coordinates bbox, road vs trek separation, null rating & stay deps', () => {
    const dir = makeTmpDir();
    const mp = buildValidFixtureManifest(dir, {
      destinations: [{
        sourceId: 'west-bengal-darjeeling-bad-spot',
        stateSlug: 'west-bengal',
        districtSlug: 'darjeeling',
        slug: 'bad-spot',
        name: 'Bad Spot',
        description: 'Violates contracts',
        category: 'Hill',
        isTopRated: true,
        isOffbeat: true,
        badge: 'Mixed',
        ratingValue: 4.8,
        latitude: 27.01,
        longitude: 88.25,
        mapVerificationStatus: 'map_search_only',
        mapUrl: 'https://www.google.com/maps?q=27.01,88.25',
        directionsEnabled: true,
        publicationStatus: 'unsupported_custom_status',
        accommodationIds: ['acc-missing']
      }],
      distances: [{
        destinationSlug: 'bad-spot',
        accommodationSourceId: 'acc-sample-1',
        routeSegmentType: 'trek_only_final_segment',
        roadDistanceKm: 12.4
      }],
      imageCandidates: []
    });
    const res = validateLoadedDataset(loadManifest(mp, { approvedRoots: [dir] }));
    assert.equal(res.valid, false);
    const joined = res.errors.join('\n');
    assert.match(joined, /isTopRated XOR isOffbeat/);
    assert.match(joined, /ratingValue must remain null/);
    assert.match(joined, /latitude must be null/);
    assert.match(joined, /directionsEnabled must be false/);
    assert.match(joined, /Unsupported publicationStatus/);
    assert.match(joined, /unknown accommodation 'acc-missing'/);
    assert.match(joined, /illegally populates roadDistanceKm=12.4/);

    // Also test out-of-range WGS84 & bbox rejection explicitly
    const dir2 = makeTmpDir();
    const mp2 = buildValidFixtureManifest(dir2, {
      destinations: [{
        sourceId: 'west-bengal-darjeeling-oob',
        stateSlug: 'west-bengal',
        districtSlug: 'darjeeling',
        slug: 'oob',
        name: 'Out of Bounds',
        description: 'Coordinates in Purulia instead of Darjeeling',
        category: 'Hill',
        isTopRated: false,
        isOffbeat: true,
        badge: 'Offbeat',
        ratingValue: null,
        latitude: 23.19,
        longitude: 86.09,
        mapVerificationStatus: 'verified_pin',
        mapUrl: 'https://www.google.com/maps?q=23.19,86.09',
        directionsEnabled: true,
        publicationStatus: 'publishable',
        accommodationIds: [],
        sourceIds: ['src-sample-1']
      }],
      distances: [],
      imageCandidates: []
    });
    const res2 = validateLoadedDataset(loadManifest(mp2, { approvedRoots: [dir2] }));
    assert.equal(res2.valid, false);
    assert.match(res2.errors.join(' | '), /outside district bbox/);
  });

  test('14 & 15. Image provenance, SSRF rejection, accommodation entity block & CIMS duplicate protection', () => {
    const badCand = evaluateCimsCandidateCompatibility({
      spotSlug: 'ssrf-spot',
      providerName: 'wikimedia',
      commonsTitle: 'File:Test.jpg',
      displayUrl: 'http://127.0.0.1/local.jpg',
      sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
      photographerName: 'Photographer',
      licenseName: 'All Rights Reserved',
      authenticityVerified: false
    });
    assert.equal(badCand.compatible, false);

    const accRejected = evaluateCimsCandidateCompatibility(
      {
        providerName: 'wikimedia',
        commonsTitle: 'File:Hotel.jpg',
        displayUrl: 'https://upload.wikimedia.org/hotel.jpg',
        sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Hotel.jpg',
        photographerName: 'Alice',
        licenseName: 'CC BY-SA 4.0',
        authenticityVerified: true
      },
      { entityType: 'accommodation' }
    );
    assert.equal(accRejected.compatible, false);
    assert.equal(accRejected.action, 'REJECTED_UNSUPPORTED_ENTITY_TYPE');

    const dupPreserved = evaluateCimsCandidateCompatibility(
      {
        spotSourceId: 'west-bengal-purulia-ayodhya-hills-ajodhya-hills',
        spotName: 'Ayodhya Hills',
        providerName: 'wikimedia',
        commonsTitle: 'File:Ajodhya Purulia 08.jpg',
        displayUrl: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/96/Ajodhya_Purulia_08.jpg/1280px-Ajodhya_Purulia_08.jpg',
        sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Ajodhya_Purulia_08.jpg',
        photographerName: 'Paramanu Sarkar',
        licenseName: 'CC BY-SA 4.0',
        authenticityVerified: true
      },
      {
        entityType: 'tourist_place',
        stateName: 'West Bengal',
        districtName: 'Purulia',
        existingImages: [{ id: 2617, provider_name: 'wikimedia', provider_image_id: 'File:Ajodhya Purulia 08.jpg', display_url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/96/Ajodhya_Purulia_08.jpg/1280px-Ajodhya_Purulia_08.jpg' }],
        existingActiveMappings: [{ is_active: true, image_role: 'primary', place_id: 78, image_id: 2617, spot_source_id: 'west-bengal-purulia-ayodhya-hills-ajodhya-hills' }]
      }
    );
    assert.equal(dupPreserved.compatible, true);
    assert.equal(dupPreserved.action, 'PRESERVE_EXISTING_VERIFIED_PRIMARY');
    assert.equal(dupPreserved.duplicateImageId, 2617);
  });

  test('20 & 21. Database safety guards unconditionally reject explore_india, missing DB, DDL and INSERT IGNORE', () => {
    assert.throws(() => assertAllowedTargetDatabaseName('explore_india'), /CTDMS_SAFETY_BLOCKED/);
    assert.throws(() => assertAllowedTargetDatabaseName('EXPLORE_INDIA'), /CTDMS_SAFETY_BLOCKED/);
    assert.throws(() => assertAllowedTargetDatabaseName(''), /CTDMS_SAFETY_BLOCKED/);
    assert.throws(() => assertAllowedTargetDatabaseName('mysql'), /CTDMS_SAFETY_BLOCKED/);
    assert.throws(() => assertAllowedTargetDatabaseName('arbitrary_db'), /CTDMS_SAFETY_BLOCKED/);
    assert.equal(assertAllowedTargetDatabaseName('explore_india_phase4_test'), 'explore_india_phase4_test');

    assert.equal(inspectSqlSafety('INSERT IGNORE INTO tourist_places VALUES (1)', 'explore_india_phase4_test').safe, false);
    assert.equal(inspectSqlSafety('REPLACE INTO tourist_places VALUES (1)', 'explore_india_phase4_test').safe, false);
    assert.equal(inspectSqlSafety('SELECT * FROM explore_india.states', 'explore_india_phase4_test').safe, false);
    assert.throws(() => assertSafeSql('DROP TABLE tourist_places', 'explore_india_phase4_test'), /CTDMS_SAFETY_BLOCKED/);

    assert.throws(
      () => sanitizeSqlDumpForIsolatedDb('SELECT * FROM explore_india.states;', 'explore_india_phase4_test'),
      /qualified explore_india/
    );
  });

  test('27 & 28. Background workers enforce rate limits, transient retries, Retry-After, cancellation & checkpoint resume', async () => {
    const dir = makeTmpDir('ctdms-workers-');
    const sleeps = [];
    let currentClock = 0;
    const mockSleep = async (ms) => {
      sleeps.push(ms);
      currentClock += ms;
    };
    const mockNow = () => currentClock;

    // 1. OSRM worker: trek separation + pair deduplication + Retry-After on transient 429 + no retry on 404
    let calls = 0;
    const osrmOut = await runOsrmDistanceWorker(
      [
        { destinationSlug: 'spot-1', accommodationSourceId: 'acc-1', originLat: 27.0, originLon: 88.2, destLat: 27.02, destLon: 88.22 },
        { destinationSlug: 'spot-2', accommodationSourceId: 'acc-1', originLat: 27.0, originLon: 88.2, destLat: 27.02, destLon: 88.22 },
        { destinationSlug: 'spot-trek', accommodationSourceId: 'acc-2', trekOnly: true, trekDistanceKm: 6.5 },
        { destinationSlug: 'spot-perm', accommodationSourceId: 'acc-3', originLat: 27.1, originLon: 88.3, destLat: 27.2, destLon: 88.4 }
      ],
      async (reqItem) => {
        calls += 1;
        if (reqItem.destinationSlug === 'spot-1' && calls === 1) {
          throw Object.assign(new Error('Too many requests'), { status: 429, retryAfter: '2' });
        }
        if (reqItem.destinationSlug === 'spot-perm') {
          throw Object.assign(new Error('Not found'), { status: 404 });
        }
        return { roadDistanceKm: 5.2, durationMinutes: 14 };
      },
      { minIntervalMs: 250, sleepFn: mockSleep, nowFn: mockNow }
    );
    assert.equal(osrmOut.metrics.retriesExecuted, 1);
    assert.ok(sleeps.includes(2000));
    assert.equal(osrmOut.results.find((r) => r.key === 'spot-2->acc-1').data.cachedRouteHit, true);
    assert.equal(osrmOut.results.find((r) => r.key === 'spot-trek->acc-2').data.roadDistanceKm, null);
    assert.equal(osrmOut.results.find((r) => r.key === 'spot-perm->acc-3').status, 'failed_permanent');

    // 2. Nominatim worker enforces bbox bounds & minimum interval
    const nomOut = await runNominatimGeocodeWorker(
      [{ slug: 'inside', query: 'Tiger Hill' }, { slug: 'outside', query: 'Invalid Hill' }],
      async (item) => item.slug === 'inside'
        ? { latitude: 27.0, longitude: 88.2 }
        : { latitude: 10.0, longitude: 70.0 },
      { minIntervalMs: 1100, bbox: { minLat: 26.6, maxLat: 27.3, minLon: 87.9, maxLon: 88.6 }, sleepFn: mockSleep, nowFn: mockNow }
    );
    assert.equal(nomOut.results.find((r) => r.key === 'inside').data.status, 'osm_verified');
    assert.equal(nomOut.results.find((r) => r.key === 'outside').status, 'failed_permanent');
    assert.ok(sleeps.includes(1100));

    // 3. Wikimedia worker SSRF / timeout checks & retry schedule [1000, 3000, 9000]
    let wikiCalls = 0;
    const wikiSleeps = [];
    const wikiOut = await runWikimediaCandidateWorker(
      [{
        spotSourceId: 's1',
        spotSlug: 's1',
        providerName: 'wikimedia',
        commonsTitle: 'File:S1.jpg',
        displayUrl: 'https://upload.wikimedia.org/s1.jpg',
        sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:S1.jpg',
        photographerName: 'Tester',
        licenseName: 'CC BY 4.0',
        authenticityVerified: true
      }],
      async () => {
        wikiCalls += 1;
        if (wikiCalls <= 3) throw Object.assign(new Error('503 Gateway'), { status: 503 });
        return { status: 200, ok: true };
      },
      { minIntervalMs: 250, sleepFn: async (ms) => { wikiSleeps.push(ms); }, nowFn: () => 1000 }
    );
    assert.equal(wikiOut.metrics.succeeded, 1);
    assert.deepEqual(wikiOut.metrics.retryScheduleUsedMs, [1000, 3000, 9000]);

    // 4. Checkpoint recovery & cancellation + image_jobs mapping compatibility
    const ckptPath = path.join(dir, 'worker-ckpt.json');
    const ac = new AbortController();
    const items25 = Array.from({ length: 15 }, (_, i) => ({ key: `k-${i}`, dedupeKey: `k-${i}` }));
    let processedFirstRun = 0;
    const partial = await executeWorkerQueue(
      items25,
      async (item) => {
        processedFirstRun += 1;
        if (processedFirstRun === 11) ac.abort();
        return { ok: item.key };
      },
      { concurrency: 1, minIntervalMs: 0, checkpointPath: ckptPath, checkpointEvery: 10, signal: ac.signal }
    );
    assert.equal(partial.metrics.cancelled, true);
    assert.equal(fs.existsSync(ckptPath), true);

    let processedSecondRun = 0;
    const resumed = await executeWorkerQueue(
      items25,
      async (item) => {
        processedSecondRun += 1;
        return { ok: item.key };
      },
      { concurrency: 1, minIntervalMs: 0, checkpointPath: ckptPath, checkpointEvery: 10 }
    );
    assert.ok(resumed.metrics.resumedFromCheckpoint >= 10);
    assert.equal(resumed.metrics.resumedFromCheckpoint + resumed.metrics.succeeded, 15);
    assert.equal(mapWorkerStateToImageJobStatus('running'), 'processing');
    assert.equal(mapWorkerStateToImageJobStatus('succeeded'), 'completed');
    assert.equal(mapWorkerStateToImageJobStatus('failed_permanent'), 'failed');
  });

  test('29. Cache invalidation handoff emits deterministic cross-process artifacts and notifies isolated consumers', async () => {
    const dir = makeTmpDir('ctdms-handoff-');
    const seenEvents = [];
    const emitted = await emitInvalidationHandoff(
      {
        targetDatabase: 'explore_india_phase4_test',
        planHash: 'abc123',
        stateId: 28,
        stateSlug: 'west-bengal',
        districtId: 21,
        districtSlug: 'purulia',
        affectedPlaceIds: [78, 79],
        affectedPlaceSlugs: ['ayodhya-hills-ajodhya-hills', 'garhpanchkot-ruins-panchet-dam'],
        affectedAccommodationIds: [1, 2]
      },
      {
        handoffDir: dir,
        consumer: (evt) => {
          seenEvents.push(evt.eventId);
          return { invalidatedKeys: evt.affectedApiResources.length };
        }
      }
    );

    assert.equal(seenEvents.length, 1);
    assert.ok(emitted.consumerAck.invalidatedKeys >= 6);
    const readBack = readLatestInvalidationHandoff('west-bengal', 'purulia', dir);
    assert.equal(readBack.eventId, emitted.event.eventId);
    assert.ok(readBack.affectedApiResources.includes('place_detail:west-bengal:purulia:ayodhya-hills-ajodhya-hills'));

    const evtDirect = buildInvalidationHandoffEvent({
      targetDatabase: 'explore_india_phase4_test',
      planHash: 'abc123',
      stateId: 28,
      stateSlug: 'west-bengal',
      districtId: 21,
      districtSlug: 'purulia'
    });
    assert.match(evtDirect.crossProcessNote, /separate Express API/i);
  });
});
