import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

const TEST_ADMIN_KEY = 'wb-pilot-sync-regression-key-2026';

process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = 'cims_test_user';
process.env.DB_PASSWORD = process.env.CIMS_TEST_DB_PASSWORD || 'cims_isolated_test_pass_2026!';
process.env.DB_NAME = 'explore_india_cims_test';
process.env.DISABLE_CIMS_SCHEDULER = 'true';
process.env.DISABLE_CIMS_BACKGROUND_RECOVERY = 'true';
process.env.CIMS_ADMIN_KEY = TEST_ADMIN_KEY;
process.env.NODE_ENV = 'development';

const [
  { default: app },
  { closePool },
  { default: imageCollector },
  {
    ISOLATED_DB_NAME,
    ISOLATED_DB_USER,
    createIsolatedTestPool,
    resetAndSeedSyntheticFixtures
  }
] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/db.js'),
  import('../src/services/images/imageCollector.js'),
  import('./helpers/isolatedDb.js')
]);

describe('BUG-01: West Bengal Pilot Sync Contract, Counts, Idempotency & Rollback Regression Suite', () => {
  let isoPool;
  let fixtures;

  before(async () => {
    isoPool = await createIsolatedTestPool();
    const [[identity]] = await isoPool.query('SELECT DATABASE() AS db, CURRENT_USER() AS usr');
    assert.equal(identity.db, ISOLATED_DB_NAME);
    assert.equal(identity.usr.split('@')[0], ISOLATED_DB_USER);
  });

  after(async () => {
    if (isoPool) await isoPool.end();
    await closePool();
  });

  const loadWbIds = async () => {
    const [[wbState]] = await isoPool.query(`SELECT id FROM states WHERE slug = 'west-bengal'`);
    const [wbDists] = await isoPool.query(`SELECT id, slug FROM districts WHERE state_id = ?`, [wbState.id]);
    const distMap = Object.fromEntries(wbDists.map((d) => [d.slug, d.id]));
    return {
      wbId: wbState.id,
      darjeelingId: distMap.darjeeling,
      howrahId: distMap.howrah
    };
  };

  test('1. First WB pilot sync adds all 5 synthetic mappings cleanly (28 -> 33 active)', async () => {
    fixtures = await resetAndSeedSyntheticFixtures(isoPool);
    const { wbId } = await loadWbIds();

    const [[beforeActive]] = await isoPool.query('SELECT COUNT(*) AS cnt FROM entity_images WHERE is_active = TRUE');
    const [[beforeWb]] = await isoPool.query(
      `SELECT COUNT(*) AS cnt FROM entity_images ei
       LEFT JOIN districts d ON ei.district_id = d.id
       WHERE ei.is_active = TRUE AND (ei.state_id = ? OR d.state_id = ?)`,
      [wbId, wbId]
    );
    assert.equal(Number(beforeActive.cnt), 28);
    assert.equal(Number(beforeWb.cnt), 0);

    const res = await imageCollector.collectWestBengalPilot({ pool: isoPool });
    assert.equal(res.success, true);
    assert.equal(res.added, 5);
    assert.equal(res.updated, 0);
    assert.equal(res.unchanged, 0);
    assert.equal(res.errors, 0);
    assert.equal(res.districtsCovered, 2);
    assert.equal(res.backupsConfigured, 1);
    assert.equal(res.totalDistricts, 2);
    assert.deepEqual(res.data, {
      districtsCovered: 2,
      backupsConfigured: 1,
      totalDistricts: 2,
      added: 5,
      updated: 0,
      unchanged: 0,
      errors: 0
    });

    const [[afterActive]] = await isoPool.query('SELECT COUNT(*) AS cnt FROM entity_images WHERE is_active = TRUE');
    const [[afterWb]] = await isoPool.query(
      `SELECT COUNT(*) AS cnt FROM entity_images ei
       LEFT JOIN districts d ON ei.district_id = d.id
       WHERE ei.is_active = TRUE AND (ei.state_id = ? OR d.state_id = ?)`,
      [wbId, wbId]
    );
    assert.equal(Number(afterActive.cnt), 33);
    assert.equal(Number(afterWb.cnt), 5);
  });

  test('2. Repeat WB pilot sync is idempotent and does not miscount unchanged records as updates', async () => {
    fixtures = await resetAndSeedSyntheticFixtures(isoPool);
    const first = await imageCollector.collectWestBengalPilot({ pool: isoPool });
    assert.equal(first.added, 5);

    const [[beforeRows]] = await isoPool.query('SELECT COUNT(*) AS total, SUM(is_active = TRUE) AS active FROM entity_images');
    const second = await imageCollector.collectWestBengalPilot({ pool: isoPool });

    assert.equal(second.success, true);
    assert.equal(second.added, 0);
    assert.equal(second.updated, 0);
    assert.equal(second.unchanged, 5);
    assert.equal(second.errors, 0);
    assert.equal(second.districtsCovered, 2);
    assert.equal(second.backupsConfigured, 1);
    assert.equal(second.totalDistricts, 2);
    assert.deepEqual(second.data, {
      districtsCovered: 2,
      backupsConfigured: 1,
      totalDistricts: 2,
      added: 0,
      updated: 0,
      unchanged: 5,
      errors: 0
    });

    const [[afterRows]] = await isoPool.query('SELECT COUNT(*) AS total, SUM(is_active = TRUE) AS active FROM entity_images');
    assert.equal(Number(afterRows.total), Number(beforeRows.total));
    assert.equal(Number(afterRows.active), Number(beforeRows.active));
  });

  test('3. Sync distinguishes genuine adds, genuine updates, and unchanged mappings accurately', async () => {
    fixtures = await resetAndSeedSyntheticFixtures(isoPool);
    const { wbId, darjeelingId, howrahId } = await loadWbIds();
    await imageCollector.collectWestBengalPilot({ pool: isoPool });

    // Remove state hero mapping (should be counted as added = 1)
    await isoPool.query(
      `DELETE FROM entity_images WHERE entity_type = 'state' AND state_id = ? AND image_role = 'hero'`,
      [wbId]
    );
    // Deactivate Darjeeling backup mapping (should be counted as updated = 1)
    await isoPool.query(
      `UPDATE entity_images SET is_active = FALSE WHERE entity_type = 'district' AND district_id = ? AND image_role = 'backup'`,
      [darjeelingId]
    );
    // Mark Howrah primary image as broken (repair should be counted as updated = +1 -> updated = 2)
    await isoPool.query(
      `UPDATE images i
       JOIN entity_images ei ON ei.image_id = i.id
       SET i.status = 'broken'
       WHERE ei.entity_type = 'district' AND ei.district_id = ? AND ei.image_role = 'primary'`,
      [howrahId]
    );

    const res = await imageCollector.collectWestBengalPilot({ pool: isoPool });
    assert.equal(res.success, true);
    assert.equal(res.added, 1);
    assert.equal(res.updated, 2);
    assert.equal(res.unchanged, 2);
    assert.equal(res.errors, 0);

    const [[afterWb]] = await isoPool.query(
      `SELECT COUNT(*) AS cnt FROM entity_images ei
       LEFT JOIN districts d ON ei.district_id = d.id
       WHERE ei.is_active = TRUE AND (ei.state_id = ? OR d.state_id = ?)`,
      [wbId, wbId]
    );
    assert.equal(Number(afterWb.cnt), 5);
  });

  test('4. Transaction rollback reports errors >= 1 with added = 0, updated = 0 and preserves DB state', async () => {
    fixtures = await resetAndSeedSyntheticFixtures(isoPool);
    const [[beforeActive]] = await isoPool.query('SELECT COUNT(*) AS cnt FROM entity_images WHERE is_active = TRUE');

    let rolledBack = false;
    const realConn = await isoPool.getConnection();
    const failingPool = {
      query: (...args) => isoPool.query(...args),
      async getConnection() {
        return {
          beginTransaction: () => realConn.beginTransaction(),
          commit: () => realConn.commit(),
          async rollback() {
            rolledBack = true;
            return realConn.rollback();
          },
          release: () => realConn.release(),
          async query(sql, params) {
            if (typeof sql === 'string' && sql.includes('INSERT INTO entity_images')) {
              throw new Error('Synthetic mid-sync SQL failure');
            }
            return realConn.query(sql, params);
          }
        };
      }
    };

    const res = await imageCollector.collectWestBengalPilot({ pool: failingPool });
    assert.equal(rolledBack, true);
    assert.equal(res.success, false);
    assert.equal(res.added, 0);
    assert.equal(res.updated, 0);
    assert.equal(res.unchanged, 0);
    assert.ok(res.errors >= 1);
    assert.match(res.error || res.message, /Synthetic mid-sync SQL failure/);
    assert.equal(res.data.added, 0);
    assert.equal(res.data.updated, 0);

    const [[afterActive]] = await isoPool.query('SELECT COUNT(*) AS cnt FROM entity_images WHERE is_active = TRUE');
    assert.equal(Number(afterActive.cnt), Number(beforeActive.cnt));
  });

  test('5. HTTP POST /api/admin/images/collect-wb enforces auth/CSRF and returns normalized first & repeat counts', async () => {
    fixtures = await resetAndSeedSyntheticFixtures(isoPool);

    const unauth = await request(app).post('/api/admin/images/collect-wb');
    assert.equal(unauth.status, 403);

    const login = await request(app).post('/api/admin/auth/login').send({ adminKey: TEST_ADMIN_KEY });
    assert.equal(login.status, 200);
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    const csrf = login.body.csrfToken;

    const missingCsrf = await request(app)
      .post('/api/admin/images/collect-wb')
      .set('Cookie', cookie);
    assert.equal(missingCsrf.status, 403);

    const firstHttp = await request(app)
      .post('/api/admin/images/collect-wb')
      .set('Cookie', cookie)
      .set('x-csrf-token', csrf);
    assert.equal(firstHttp.status, 200);
    assert.equal(firstHttp.body.success, true);
    assert.equal(firstHttp.body.added, 5);
    assert.equal(firstHttp.body.updated, 0);
    assert.equal(firstHttp.body.unchanged, 0);
    assert.equal(firstHttp.body.errors, 0);
    assert.equal(firstHttp.body.data.added, 5);
    assert.equal(firstHttp.body.data.updated, 0);
    assert.equal(firstHttp.body.data.errors, 0);

    const repeatHttp = await request(app)
      .post('/api/admin/images/collect-wb')
      .set('Cookie', cookie)
      .set('x-csrf-token', csrf);
    assert.equal(repeatHttp.status, 200);
    assert.equal(repeatHttp.body.success, true);
    assert.equal(repeatHttp.body.added, 0);
    assert.equal(repeatHttp.body.updated, 0);
    assert.equal(repeatHttp.body.unchanged, 5);
    assert.equal(repeatHttp.body.errors, 0);
    assert.equal(repeatHttp.body.data.added, 0);
    assert.equal(repeatHttp.body.data.updated, 0);
    assert.equal(repeatHttp.body.data.unchanged, 5);
  });

  test('6. Dataset entries with omitted nullable fields (sourcePageUrl/attribution) stay idempotent on repeat sync', async () => {
    fixtures = await resetAndSeedSyntheticFixtures(isoPool);
    const origGetDataset = imageCollector.getVerifiedDataset.bind(imageCollector);
    imageCollector.getVerifiedDataset = () => ({
      state: {
        hero: {
          providerImageId: 'opt-wb-hero',
          originalUrl: 'https://upload.wikimedia.org/synthetic/opt-wb-hero.jpg',
          displayUrl: 'https://upload.wikimedia.org/synthetic/opt-wb-hero.jpg',
          title: 'WB Optional Fields Hero'
        },
        card: {
          providerImageId: 'opt-wb-card',
          originalUrl: 'https://upload.wikimedia.org/synthetic/opt-wb-card.jpg',
          displayUrl: 'https://upload.wikimedia.org/synthetic/opt-wb-card.jpg',
          title: 'WB Optional Fields Card'
        }
      },
      districts: {
        darjeeling: {
          primary: {
            providerImageId: 'opt-darj-1',
            originalUrl: 'https://upload.wikimedia.org/synthetic/opt-darj-1.jpg',
            displayUrl: 'https://upload.wikimedia.org/synthetic/opt-darj-1.jpg',
            title: 'Darjeeling Optional Primary'
          },
          backup: {
            providerImageId: 'opt-darj-bkp',
            originalUrl: 'https://upload.wikimedia.org/synthetic/opt-darj-bkp.jpg',
            displayUrl: 'https://upload.wikimedia.org/synthetic/opt-darj-bkp.jpg',
            title: 'Darjeeling Optional Backup'
          }
        },
        howrah: {
          primary: {
            providerImageId: 'opt-howrah-1',
            originalUrl: 'https://upload.wikimedia.org/synthetic/opt-howrah-1.jpg',
            displayUrl: 'https://upload.wikimedia.org/synthetic/opt-howrah-1.jpg',
            title: 'Howrah Optional Primary'
          }
        }
      }
    });

    try {
      const first = await imageCollector.collectWestBengalPilot({ pool: isoPool });
      assert.equal(first.success, true);
      assert.equal(first.added, 5);
      assert.equal(first.updated, 0);
      assert.equal(first.unchanged, 0);

      const second = await imageCollector.collectWestBengalPilot({ pool: isoPool });
      assert.equal(second.success, true);
      assert.equal(second.added, 0);
      assert.equal(second.updated, 0);
      assert.equal(second.unchanged, 5);
      assert.equal(second.errors, 0);
    } finally {
      imageCollector.getVerifiedDataset = origGetDataset;
    }
  });
});
