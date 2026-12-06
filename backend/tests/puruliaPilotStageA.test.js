import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import request from 'supertest';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = 'cims_test_user';
process.env.DB_PASSWORD = process.env.CIMS_TEST_DB_PASSWORD || 'cims_isolated_test_pass_2026!';
process.env.DB_NAME = 'explore_india_cims_test';
process.env.DISABLE_CIMS_SCHEDULER = 'true';
process.env.DISABLE_CIMS_BACKGROUND_RECOVERY = 'true';
process.env.NODE_ENV = 'test';

const [
  { default: app },
  { closePool },
  { validatePuruliaDatasets },
  { applyPuruliaIntegration, analyzePuruliaDryRun },
  {
    ISOLATED_DB_NAME,
    ISOLATED_DB_USER,
    ISOLATED_DB_HOST,
    ISOLATED_DB_PASSWORD,
    createIsolatedTestPool,
    resetAndSeedSyntheticFixtures
  }
] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/db.js'),
  import('../scripts/validatePuruliaDataset.js'),
  import('../scripts/importPuruliaPilot.js'),
  import('./helpers/isolatedDb.js')
]);

describe('Purulia Pilot Stage A — Migration 005, Idempotent Import, Search, Detail & Rollback (Isolated DB)', () => {
  let isoPool;
  let ddlConn;

  before(async () => {
    isoPool = await createIsolatedTestPool();
    await resetAndSeedSyntheticFixtures(isoPool);

    // Ensure Purulia & Darjeeling exist in West Bengal fixture
    const [[wbState]] = await isoPool.query("SELECT id FROM states WHERE slug = 'west-bengal'");
    await isoPool.query(
      `INSERT IGNORE INTO districts (state_id, name, slug, headquarters, division, tagline, short_description)
       VALUES (?, 'Purulia', 'purulia', 'Purulia', 'Medinipur Division', 'The Land of Ayodhya Hills and Chhau Dance', 'Synthetic Purulia base row')`,
      [wbState.id]
    );
    const [[purRow]] = await isoPool.query("SELECT id FROM districts WHERE slug = 'purulia' AND state_id = ?", [wbState.id]);

    // Seed all 4 original explore_india Purulia records so preservation & approved corrections are tested identically
    await isoPool.query(
      `INSERT IGNORE INTO tourist_places (state_id, district_id, source_id, name, slug, category, location, description, badge, display_order) VALUES
       (?, ?, 'west-bengal-purulia-ayodhya-hills-ajodhya-hills', 'Ayodhya Hills (Ajodhya Hills)', 'ayodhya-hills-ajodhya-hills', 'Scenic Attraction', 'Baghmundi, Purulia', 'Original preserved Ayodhya Hills summary', 'Attraction', 1),
       (?, ?, 'west-bengal-purulia-garhpanchkot-ruins-panchet-dam', 'Garhpanchkot Ruins & Panchet Dam', 'garhpanchkot-ruins-panchet-dam', 'Scenic Attraction', 'Neturia, Purulia', 'Original conflated description', 'Attraction', 2),
       (?, ?, 'west-bengal-purulia-joychandi-pahar', 'Joychandi Pahar', 'joychandi-pahar', 'Scenic Attraction', 'Raghunathpur, Purulia', 'Original preserved Joychandi Pahar summary', 'Attraction', 3),
       (?, ?, 'west-bengal-purulia-muruguma-dam-lake', 'Muruguma Dam & Lake', 'muruguma-dam-lake', 'Scenic Attraction', 'Baghmundi, Purulia', 'Original mislocated block', 'Attraction', 4)`,
      [wbState.id, purRow.id, wbState.id, purRow.id, wbState.id, purRow.id, wbState.id, purRow.id]
    );

    ddlConn = await mysql.createConnection({
      host: process.env.DB_HOST || ISOLATED_DB_HOST,
      port: Number(process.env.DB_PORT) || 3306,
      user: ISOLATED_DB_USER,
      password: ISOLATED_DB_PASSWORD,
      database: ISOLATED_DB_NAME,
      multipleStatements: true
    });

    // Guarded clean apply of Migration 005 on isolated DB
    const [cols] = await ddlConn.query("SHOW COLUMNS FROM tourist_places LIKE 'publication_status'");
    if (cols.length === 0) {
      const migSql = fs.readFileSync(
        path.resolve(__dirname, '../database/migrations/005_purulia_pilot_enrichment.sql'),
        'utf8'
      );
      await ddlConn.query(migSql);
      await ddlConn.query(
        "INSERT IGNORE INTO schema_migrations (version) VALUES ('005_purulia_pilot_enrichment.sql')"
      );
    }
  });

  after(async () => {
    try {
      if (ddlConn) {
        const [cols] = await ddlConn.query("SHOW COLUMNS FROM tourist_places LIKE 'publication_status'");
        if (cols.length > 0) {
          const rbSql = fs.readFileSync(
            path.resolve(__dirname, '../database/rollbacks/005_purulia_pilot_enrichment_rollback.sql'),
            'utf8'
          );
          await ddlConn.query(rbSql);
        }
      }
      if (isoPool) {
        await resetAndSeedSyntheticFixtures(isoPool);
      }
    } finally {
      if (ddlConn) await ddlConn.end().catch(() => {});
      if (isoPool) await isoPool.end().catch(() => {});
      await closePool().catch(() => {});
    }
  });

  test('1. Dataset schema & policy validator passes with zero errors', () => {
    const res = validatePuruliaDatasets();
    assert.equal(res.valid, true, JSON.stringify(res.errors));
    assert.ok(res.summary.spots >= 80);
    assert.ok(res.summary.accommodations >= 15);
    assert.ok(res.summary.cimsMappings >= 20);
  });

  test('2. Dry-run and idempotent transactional import populate isolated DB safely (strict 52+4 scope)', async () => {
    const dryBefore = await analyzePuruliaDryRun(ddlConn);
    assert.equal(dryBefore.database, ISOLATED_DB_NAME);
    assert.equal(dryBefore.migration005Applied, true);
    assert.equal(dryBefore.proposedNewPlaces.length, 52);
    assert.equal(dryBefore.proposedUpdatedPlaces.length, 4);
    assert.equal(dryBefore.excludedPendingCount, 12);
    assert.equal(dryBefore.excludedAdditional12Count, 12);
    assert.equal(dryBefore.excludedOutsidePuruliaCount, 2);

    const first = await applyPuruliaIntegration(ddlConn);
    assert.equal(first.database, ISOLATED_DB_NAME);
    assert.equal(first.addedPlaces, 52);
    assert.equal(first.updatedPlaces, 4);
    assert.ok(first.cimsMappingsAdded >= 20);

    // Repeat sync must be strictly idempotent (0 new places, 0 new duplicate CIMS mappings)
    const second = await applyPuruliaIntegration(ddlConn);
    assert.equal(second.addedPlaces, 0);
    assert.equal(second.cimsMappingsAdded, 0);

    // Verify existing record preservation vs approved corrections
    const [[ayodhyaRow]] = await ddlConn.query("SELECT description FROM tourist_places WHERE slug = 'ayodhya-hills-ajodhya-hills'");
    assert.equal(ayodhyaRow.description, 'Original preserved Ayodhya Hills summary');
    const [[garhRow]] = await ddlConn.query("SELECT name FROM tourist_places WHERE slug = 'garhpanchkot-ruins-panchet-dam'");
    assert.equal(garhRow.name, 'Garh Panchakot Fort & Temples');
    const [[murgumaRow]] = await ddlConn.query("SELECT administrative_block FROM tourist_places WHERE slug = 'muruguma-dam-lake'");
    assert.equal(murgumaRow.administrative_block, 'Jhalda II');
  });

  test('3. All (56), Top Rated (19), Offbeat (37), Scoped Search, and Excluded Candidates work via API', async () => {
    const allRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=all');
    assert.equal(allRes.status, 200);
    assert.equal(allRes.body.data.count, 56);
    assert.ok(allRes.body.data.district.aboutDescription.includes('Purulia'));
    // Pending, outside-Purulia, and unapproved 12 extras must not appear
    const slugs = new Set(allRes.body.data.places.map((p) => p.slug));
    assert.equal(slugs.has('kurpahar-spring'), false);
    assert.equal(slugs.has('ganpur-temple'), false);
    assert.equal(slugs.has('district-science-centre-purulia'), false);

    const topRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=top-rated');
    assert.equal(topRes.status, 200);
    assert.equal(topRes.body.data.classificationAvailable, true);
    assert.equal(topRes.body.data.count, 19);

    const offRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=offbeat');
    assert.equal(offRes.status, 200);
    assert.equal(offRes.body.data.classificationAvailable, true);
    assert.equal(offRes.body.data.count, 37);

    // Alias, Bengali & special spot searches
    for (const q of ['Garhpanchkot', 'Pakbira', 'Tarpania', 'অযোধ্যা', 'Kashipur Rajbari', 'Charan Pahari', 'Patloi']) {
      const sRes = await request(app).get(`/api/states/west-bengal/districts/purulia/places?search=${encodeURIComponent(q)}`);
      assert.equal(sRes.status, 200);
      assert.ok(sRes.body.data.count >= 1, `Expected search '${q}' to match in Purulia`);
    }

    // Pending/rejected search leaks nothing
    const hiddenRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?search=Ganpur');
    assert.equal(hiddenRes.status, 200);
    assert.equal(hiddenRes.body.data.count, 0);
  });

  test('4. Individual Tourist Spot Detail endpoint returns full verified metadata, stays, sources & special notes', async () => {
    const bamniRes = await request(app).get('/api/states/west-bengal/districts/purulia/places/bamni-falls');
    assert.equal(bamniRes.status, 200);
    const { place, accommodations, sources } = bamniRes.body.data;
    assert.equal(place.name, 'Bamni Falls');
    assert.equal(place.mapVerificationStatus, 'verified_pin');
    assert.equal(place.directionsEnabled, true);
    assert.ok(place.safetyNotes.includes('400'));
    assert.ok(accommodations.length >= 2);
    assert.ok(sources.length >= 3);

    const kashipurRes = await request(app).get('/api/states/west-bengal/districts/purulia/places/kashipur-rajbari');
    assert.equal(kashipurRes.status, 200);
    assert.equal(kashipurRes.body.data.place.visitorInfo.openingHours, 'Open to visitors only during Durga Puja.');

    const punchaRes = await request(app).get('/api/states/west-bengal/districts/purulia/places/charan-pahari-puncha');
    assert.equal(punchaRes.status, 200);
    assert.equal(punchaRes.body.data.place.name, 'Puncha Charan Pahari');

    const telkupiRes = await request(app).get('/api/states/west-bengal/districts/purulia/places/telkupi-temples');
    assert.equal(telkupiRes.status, 200);
    assert.equal(telkupiRes.body.data.place.publicationStatus, 'informational_only');
    assert.equal(telkupiRes.body.data.place.directionsEnabled, false);

    // Generic /api/places/:slug endpoint also works
    const genericRes = await request(app).get('/api/places/banda-deul');
    assert.equal(genericRes.status, 200);
    assert.equal(genericRes.body.data.slug, 'banda-deul');

    // Pending spot detail must 404
    const pendingRes = await request(app).get('/api/states/west-bengal/districts/purulia/places/kurpahar-spring');
    assert.equal(pendingRes.status, 404);
  });

  test('5. Live explore_india Stage A write safety lock rejects accidental mutation', async () => {
    const fakeExploreConn = {
      query: async (sql) => (sql.includes('DATABASE()') ? [[{ db: 'explore_india' }]] : [[]])
    };
    await assert.rejects(
      () => applyPuruliaIntegration(fakeExploreConn),
      /BLOCKED: Stage A safety lock/
    );
  });

  test('6. Rollback 005 cleanly removes pilot schema extensions on isolated DB', async () => {
    const rbSql = fs.readFileSync(
      path.resolve(__dirname, '../database/rollbacks/005_purulia_pilot_enrichment_rollback.sql'),
      'utf8'
    );
    await ddlConn.query(rbSql);

    const [tpCols] = await ddlConn.query("SHOW COLUMNS FROM tourist_places LIKE 'publication_status'");
    assert.equal(tpCols.length, 0);
    const [dCols] = await ddlConn.query("SHOW COLUMNS FROM districts LIKE 'about_description'");
    assert.equal(dCols.length, 0);
    const [accTbl] = await ddlConn.query("SHOW TABLES LIKE 'accommodations'");
    assert.equal(accTbl.length, 0);

    // Confirm backwards-compatible district API still works on unmigrated base schema
    const allBaseRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=all');
    assert.equal(allBaseRes.status, 200);
    assert.equal(allBaseRes.body.data.district.aboutDescription, null);
    assert.equal(allBaseRes.body.data.classificationAvailable, true);
    assert.ok(allBaseRes.body.data.count >= 1);

    const topBaseRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=top-rated');
    assert.equal(topBaseRes.status, 200);
    assert.equal(topBaseRes.body.data.classificationAvailable, false);

    // Individual spot detail still succeeds gracefully without enrichment tables/columns
    const detailBaseRes = await request(app).get('/api/states/west-bengal/districts/purulia/places/bamni-falls');
    assert.equal(detailBaseRes.status, 200);
    assert.deepEqual(detailBaseRes.body.data.accommodations, []);
    assert.deepEqual(detailBaseRes.body.data.sources, []);
  });
});
