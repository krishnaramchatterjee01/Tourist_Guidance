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
  { validateDarjeelingDatasets },
  { analyzeDarjeelingDryRun, applyDarjeelingIntegration },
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
  import('../scripts/validateDarjeelingDataset.js'),
  import('../scripts/importDarjeelingDistrict.js'),
  import('./helpers/isolatedDb.js')
]);

describe('Darjeeling Phase 2 — Dataset Validation, Idempotent Import, CIMS Replacement & API Integration (Isolated DB)', () => {
  let isoPool;
  let ddlConn;
  let origIds = [];

  before(async () => {
    isoPool = await createIsolatedTestPool();
    await resetAndSeedSyntheticFixtures(isoPool);

    const [[wbState]] = await isoPool.query("SELECT id FROM states WHERE slug = 'west-bengal'");
    await isoPool.query(
      `INSERT IGNORE INTO districts (state_id, name, slug, headquarters, division, tagline, short_description)
       VALUES (?, 'Darjeeling', 'darjeeling', 'Darjeeling', 'Jalpaiguri Division', 'The Queen of the Hills', 'Synthetic Darjeeling base row')`,
      [wbState.id]
    );
    await isoPool.query(
      `INSERT IGNORE INTO districts (state_id, name, slug, headquarters, division, tagline, short_description)
       VALUES (?, 'Purulia', 'purulia', 'Purulia', 'Medinipur Division', 'Land of Chhau', 'Synthetic Purulia control row')`,
      [wbState.id]
    );

    const [[darjRow]] = await isoPool.query("SELECT id FROM districts WHERE slug = 'darjeeling' AND state_id = ?", [wbState.id]);
    const [[purRow]] = await isoPool.query("SELECT id FROM districts WHERE slug = 'purulia' AND state_id = ?", [wbState.id]);

    // Seed synthetic baseline of the 5 live Darjeeling destinations + corrupted images on Tiger Hill & DHR
    const seeds = [
      ['west-bengal-darjeeling-tiger-hill', 'Tiger Hill', 'tiger-hill', 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/4e/Amazing_Landscape_%40Satpura_Tiger_Reserve.jpg/1280px-Amazing_Landscape_%40Satpura_Tiger_Reserve.jpg'],
      ['west-bengal-darjeeling-batasia-loop-war-memorial', 'Batasia Loop & War Memorial', 'batasia-loop-war-memorial', 'https://upload.wikimedia.org/wikipedia/commons/thumb/7/7b/Batasia_Loop_War_Memorial_of_Darjeeling.jpg/1280px-Batasia_Loop_War_Memorial_of_Darjeeling.jpg'],
      ['west-bengal-darjeeling-darjeeling-himalayan-railway-toy-train', 'Darjeeling Himalayan Railway (Toy Train)', 'darjeeling-himalayan-railway-toy-train', 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/ea/Kanchenjunga_view_from_Bangladesh.jpg/1280px-Kanchenjunga_view_from_Bangladesh.jpg'],
      ['west-bengal-darjeeling-ghoom-monastery-yiga-choeling', 'Ghoom Monastery (Yiga Choeling)', 'ghoom-monastery-yiga-choeling', 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e1/Yiga_Choeling_Monastery%2C_Ghum_01.jpg/1280px-Yiga_Choeling_Monastery%2C_Ghum_01.jpg'],
      ['west-bengal-darjeeling-padmaja-naidu-himalayan-zoological-park', 'Padmaja Naidu Himalayan Zoological Park', 'padmaja-naidu-himalayan-zoological-park', 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/2c/Himalayan_Zoo%2C_Darjeeling_%287168725187%29.jpg/1280px-Himalayan_Zoo%2C_Darjeeling_%287168725187%29.jpg']
    ];

    for (let i = 0; i < seeds.length; i++) {
      const [srcId, name, slug, url] = seeds[i];
      await isoPool.query(
        `INSERT IGNORE INTO tourist_places (state_id, district_id, source_id, name, slug, category, location, description, image_url, badge, display_order)
         VALUES (?, ?, ?, ?, ?, 'Scenic Attraction', 'Darjeeling', 'Original seeded summary', ?, 'Attraction', ?)`,
        [wbState.id, darjRow.id, srcId, name, slug, url, i + 1]
      );
      const [[pRow]] = await isoPool.query('SELECT id FROM tourist_places WHERE source_id = ?', [srcId]);
      origIds.push(pRow.id);

      const [insImg] = await isoPool.query(
        `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, thumbnail_url, title, alt_text, state, district, status, review_status)
         VALUES ('wikimedia', ?, ?, ?, ?, ?, ?, 'West Bengal', 'Darjeeling', 'verified', 'manual_approved')`,
        [slug, url, url, url, name, name]
      );
      await isoPool.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
         VALUES ('tourist_place', ?, ?, ?, ?, 'primary', TRUE)`,
        [wbState.id, darjRow.id, pRow.id, insImg.insertId]
      );
    }

    // Seed unrelated control row in Purulia to confirm zero cross-district touch
    await isoPool.query(
      `INSERT IGNORE INTO tourist_places (state_id, district_id, source_id, name, slug, category, location, description, badge, display_order)
       VALUES (?, ?, 'west-bengal-purulia-ayodhya-control', 'Ayodhya Hills Control', 'ayodhya-control', 'Scenic Attraction', 'Purulia', 'Unmodified Purulia control', 'Attraction', 1)`,
      [wbState.id, purRow.id]
    );

    ddlConn = await mysql.createConnection({
      host: process.env.DB_HOST || ISOLATED_DB_HOST,
      port: Number(process.env.DB_PORT) || 3306,
      user: ISOLATED_DB_USER,
      password: ISOLATED_DB_PASSWORD,
      database: ISOLATED_DB_NAME,
      multipleStatements: true
    });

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

  test('1. Darjeeling Stage A validator passes with 0 errors and 0 warnings', () => {
    const res = validateDarjeelingDatasets();
    assert.equal(res.valid, true, JSON.stringify(res.errors));
    assert.equal(res.warnings.length, 0);
    assert.equal(res.summary.totalApprovedSpots, 78);
    assert.equal(res.summary.topRated, 32);
    assert.equal(res.summary.offbeat, 46);
    assert.equal(res.summary.excludedOrMerged, 5);
    assert.equal(res.summary.cimsMappings, 52);
    assert.equal(res.summary.missingApprovedImage, 26);
  });

  test('2. Idempotent import preserves existing IDs, replaces corrupted CIMS images safely, and preserves Purulia', async () => {
    const dry = await analyzeDarjeelingDryRun(ddlConn);
    assert.equal(dry.database, ISOLATED_DB_NAME);
    assert.equal(dry.existingPlacesCount, 5);
    assert.equal(dry.proposedUpdatedCount, 5);
    assert.equal(dry.proposedNewCount, 73);

    const first = await applyDarjeelingIntegration(ddlConn);
    assert.equal(first.addedPlaces, 73);
    assert.equal(first.updatedPlaces, 5);
    assert.equal(first.accommodationsUpserted, 32);
    assert.equal(first.cimsPreserved, 3);
    assert.equal(first.cimsReplaced, 2);
    assert.equal(first.cimsInserted, 47);

    // Repeat run must be strictly idempotent
    const second = await applyDarjeelingIntegration(ddlConn);
    assert.equal(second.addedPlaces, 0);
    assert.equal(second.updatedPlaces, 78);
    assert.equal(second.cimsPreserved, 52);
    assert.equal(second.cimsReplaced, 0);
    assert.equal(second.cimsInserted, 0);

    // Check existing IDs preserved & Purulia control untouched
    const [afterOrig] = await ddlConn.query('SELECT id FROM tourist_places WHERE id IN (?) ORDER BY id', [origIds]);
    assert.equal(afterOrig.length, 5);
    const [[purCtrl]] = await ddlConn.query("SELECT description FROM tourist_places WHERE slug = 'ayodhya-control'");
    assert.equal(purCtrl.description, 'Unmodified Purulia control');
  });

  test('3. Darjeeling API endpoints return 78 places, accurate category split, CIMS images, neutral placeholders & unknown distance handling', async () => {
    const rAll = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?category=all');
    assert.equal(rAll.status, 200);
    assert.equal(rAll.body.data.places.length, 78);

    const rTop = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?category=top-rated');
    assert.equal(rTop.status, 200);
    assert.equal(rTop.body.data.places.length, 32);

    const rOff = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?category=offbeat');
    assert.equal(rOff.status, 200);
    assert.equal(rOff.body.data.places.length, 46);

    // Excluded outside-district places must never leak into Darjeeling API
    const rExcluded = await request(app).get('/api/states/west-bengal/districts/darjeeling/places?search=Bengal%20Safari');
    assert.equal(rExcluded.status, 200);
    assert.equal(rExcluded.body.data.places.length, 0);

    // Corrupted Tiger Hill replacement active
    const rTiger = await request(app).get('/api/states/west-bengal/districts/darjeeling/places/tiger-hill');
    assert.equal(rTiger.status, 200);
    assert.match(rTiger.body.data.place.image, /View_from_Tiger_Hill/);
    assert.equal(rTiger.body.data.place.directionsEnabled, true);
    assert.ok(rTiger.body.data.nearbyAttractions.length >= 3);

    // Unpinned map_search_only destination disables directions & sets null coords
    const rGanga = await request(app).get('/api/states/west-bengal/districts/darjeeling/places/ganga-maya-park');
    assert.equal(rGanga.status, 200);
    assert.equal(rGanga.body.data.place.mapVerificationStatus, 'map_search_only');
    assert.equal(rGanga.body.data.place.directionsEnabled, false);
    assert.equal(rGanga.body.data.place.latitude, null);

    // Missing image falls back honestly to neutral placeholder
    const rSavin = await request(app).get('/api/states/west-bengal/districts/darjeeling/places/savin-kingdom');
    assert.equal(rSavin.status, 200);
    assert.equal(rSavin.body.data.place.isPlaceholder, true);
    assert.equal(rSavin.body.data.place.image, '/images/destination-placeholder.svg');

    // Restricted high-altitude unknown trail distance preserves null distanceNotes
    const rPhalut = await request(app).get('/api/states/west-bengal/districts/darjeeling/places/phalut');
    assert.equal(rPhalut.status, 200);
    assert.equal(rPhalut.body.data.accommodations[0].distanceKm, null);
    assert.equal(rPhalut.body.data.accommodations[0].distanceNotes, null);
  });

  test('4. Safety lock rejects unflagged writes to live explore_india', async () => {
    const fakeConn = {
      query: async (sql) => (sql.includes('DATABASE()') ? [[{ db: 'explore_india' }]] : [[]])
    };
    await assert.rejects(
      () => applyDarjeelingIntegration(fakeConn),
      /BLOCKED:/
    );
  });
});
