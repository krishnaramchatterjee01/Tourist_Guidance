import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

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
  {
    ISOLATED_DB_NAME,
    ISOLATED_DB_USER,
    createIsolatedTestPool,
    resetAndSeedSyntheticFixtures
  }
] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/db.js'),
  import('./helpers/isolatedDb.js')
]);

describe('District Landing & Scoped Tourist Spot Listing API Suite', () => {
  let isoPool;
  let puruliaId;

  before(async () => {
    isoPool = await createIsolatedTestPool();
    const [[identity]] = await isoPool.query('SELECT DATABASE() AS db, CURRENT_USER() AS usr');
    assert.equal(identity.db, ISOLATED_DB_NAME);
    assert.equal(identity.usr.split('@')[0], ISOLATED_DB_USER);

    await resetAndSeedSyntheticFixtures(isoPool);
    const [[wbState]] = await isoPool.query(`SELECT id FROM states WHERE slug = 'west-bengal'`);
    const [[darjDist]] = await isoPool.query(`SELECT id FROM districts WHERE slug = 'darjeeling' AND state_id = ?`, [wbState.id]);

    const [purRes] = await isoPool.query(
      `INSERT INTO districts (state_id, name, slug, headquarters, division, tagline, short_description)
       VALUES (?, 'Purulia', 'purulia', 'Purulia', 'Medinipur Division', 'Discover the beauty beyond the familiar.', 'Synthetic Purulia fixture')`,
      [wbState.id]
    );
    puruliaId = purRes.insertId;

    await isoPool.query(
      `INSERT INTO tourist_places (state_id, district_id, name, slug, category, location, description, highlights, badge, display_order) VALUES
       (?, ?, 'Ayodhya Hills (Ajodhya Hills)', 'ayodhya-hills', 'Scenic Attraction', 'Baghmundi, Purulia', 'Synthetic plateau hills and waterfalls', 'Bamni Falls, Turga Dam', 'Attraction', 1),
       (?, ?, 'Joychandi Pahar', 'joychandi-pahar', 'Scenic Attraction', 'Raghunathpur, Purulia', 'Synthetic rock climbing peak', '500 Steps, Chandi Mata Temple', 'Attraction', 2),
       (?, ?, 'Tiger Hill Sunrise Viewpoint', 'tiger-hill', 'Scenic Attraction', 'Darjeeling', 'Cross-district fixture spot', 'Kanchenjunga Sunrise', 'Attraction', 1)`,
      [wbState.id, puruliaId, wbState.id, puruliaId, wbState.id, darjDist.id]
    );
  });

  after(async () => {
    if (isoPool) await isoPool.end();
    await closePool();
  });

  test('1. GET /api/states/west-bengal/districts/purulia/places?category=all returns only Purulia spots', async () => {
    const res = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=all');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.district.name, 'Purulia');
    assert.equal(res.body.data.classificationAvailable, true);
    assert.equal(res.body.data.count, 2);
    assert.deepEqual(
      res.body.data.places.map((p) => p.name),
      ['Ayodhya Hills (Ajodhya Hills)', 'Joychandi Pahar']
    );
  });

  test('2. Top Rated and Offbeat report honest classificationAvailable: false without fabricating ratings', async () => {
    const topRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=top-rated');
    assert.equal(topRes.status, 200);
    assert.equal(topRes.body.data.classificationAvailable, false);
    assert.equal(topRes.body.data.places.length, 0);
    assert.ok(topRes.body.data.unavailableReason.length > 10);

    const offRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=offbeat');
    assert.equal(offRes.status, 200);
    assert.equal(offRes.body.data.classificationAvailable, false);
    assert.equal(offRes.body.data.places.length, 0);
    assert.ok(offRes.body.data.unavailableReason.length > 10);
  });

  test('3. District search performs case-insensitive partial matching and blocks cross-district leakage', async () => {
    const matchRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?search=%20AYODHYA%20');
    assert.equal(matchRes.status, 200);
    assert.equal(matchRes.body.data.count, 1);
    assert.equal(matchRes.body.data.places[0].name, 'Ayodhya Hills (Ajodhya Hills)');

    const crossRes = await request(app).get('/api/states/west-bengal/districts/purulia/places?search=Tiger%20Hill');
    assert.equal(crossRes.status, 200);
    assert.equal(crossRes.body.data.count, 0);
    assert.equal(crossRes.body.data.places.length, 0);
  });

  test('4. Handles invalid category (400 with district context) and invalid district (404) gracefully', async () => {
    const badCat = await request(app).get('/api/states/west-bengal/districts/purulia/places?category=luxury-hotels');
    assert.equal(badCat.status, 400);
    assert.equal(badCat.body.invalidCategory, true);
    assert.equal(badCat.body.district.name, 'Purulia');

    const badDist = await request(app).get('/api/states/west-bengal/districts/nonexistent-dist/places?category=all');
    assert.equal(badDist.status, 404);
    assert.equal(badDist.body.success, false);
  });
});
