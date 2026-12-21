import { beforeEach, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

// Exercise the model SQL in memory without importing live environment or pool configuration.
const dbUrl = new URL('../../src/config/db.js', import.meta.url).href;
const envUrl = new URL('../../src/config/env.js', import.meta.url).href;
const guard = registerHooks({
  load(url, context, next) {
    const module = source => ({ format: 'module', source, shortCircuit: true });
    if (url === envUrl) return module('export const env = {}');
    if (url === dbUrl) return module(`
      export const pool = {};
      export const getPool = () => pool;
      export const queryWithTimeout = (...args) => pool.query(...args);
    `);
    return next(url, context);
  }
});
const { pool } = await import('../../src/config/db.js');
const { resetSchemaCapabilityCache } = await import('../../src/config/schemaCapabilities.js');
const { SearchModel } = await import('../../src/models/Search.js');
guard.deregister();

let db;
beforeEach(() => {
  resetSchemaCapabilityCache();
  db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE states (id, name, slug, region_type, capital, short_description, button_url, image_url, description, display_order);
    CREATE TABLE districts (id, state_id, name, slug, headquarters, tagline, short_description, image_url);
    CREATE TABLE tourist_places (id INTEGER PRIMARY KEY, name, location, description, category, badge, image_url, publication_status);
    CREATE TABLE entity_images (entity_type, state_id, district_id, place_id, image_role, is_active, image_id);
    CREATE TABLE images (id, status, provider_image_id, display_url, thumbnail_url, provider_name, photographer_name,
                         license_name, license_url, attribution_text, source_page_url);
  `);
  pool.query = async (sql, args = []) => {
    if (sql.includes('information_schema.COLUMNS')) {
      const columns = db.prepare('PRAGMA table_info(tourist_places)').all();
      return [[{ cap_key: 'col_publication_status', present: Number(columns.some(c => c.name === 'publication_status')) }]];
    }
    return [db.prepare(sql).all(...args)];
  };
});
afterEach(() => db.close());

for (const field of ['name', 'location', 'description', 'category']) {
  test('place visibility applies to matches by ' + field + ' (excluding informational_only from ordinary search)', async () => {
    const insert = db.prepare('INSERT INTO tourist_places (' + field + ',publication_status) VALUES (?,?)');
    for (const status of ['pending_verification', 'publishable', 'rejected', 'publishable_with_advisory',
      'informational_only', null, 'unknown']) insert.run('Hidden or visible', status);
    const rows = await SearchModel.search('  visible ');
    assert.deepEqual(rows.map(r => r.id), ['place-2', 'place-4', 'place-6']);
    assert.equal(rows.some(r => r.id === 'place-5'), false);
    assert.deepEqual(await SearchModel.search("visible' OR 1=1 --"), []);
  });
}

test('visibility precedes the place limit and preserves mixed results, prefix ranking, DTO and overall cap', async () => {
  db.exec(`
    INSERT INTO states (id, name, display_order) VALUES (1,'A lake',1),(2,'Lake state',2);
    INSERT INTO districts (id, state_id, name) VALUES (3,2,'Lake district');
  `);
  const insert = db.prepare("INSERT INTO tourist_places (name, location, badge, publication_status) VALUES ('Lake', 'West', 'Park', ?)");
  for (let i = 0; i < 8; i++) insert.run('pending_verification');
  for (let i = 0; i < 9; i++) insert.run('publishable');
  const rows = await SearchModel.search('Lake');
  assert.equal(rows.length, 11);
  assert.deepEqual(rows.slice(0, 4).map(r => r.id), ['state-2', 'state-1', 'district-3', 'place-9']);
  assert.deepEqual(await SearchModel.search('Lake', 4), rows.slice(0, 4));
  assert.deepEqual([rows[3].name, rows[3].type, rows[3].subtitle, rows[3].url], ['Lake', 'Park', 'West', '/top-places.html']);
  assert.ok(rows.slice(3).every(r => !('publication_status' in r) && 'thumbnailUrl' in r));
});

test('pre-enrichment schema remains searchable', async () => {
  db.exec("ALTER TABLE tourist_places DROP COLUMN publication_status; INSERT INTO tourist_places(name) VALUES ('Hill')");
  assert.deepEqual((await SearchModel.search('Hill')).map(r => r.id), ['place-1']);
});

test('unknown visibility fails closed, empty queries skip reads and capability errors are not cached', async () => {
  const query = pool.query;
  let calls = 0;
  pool.query = async (sql, args) => {
    calls++;
    if (sql.includes('information_schema.COLUMNS')) throw new Error('catalog unavailable');
    return query(sql, args);
  };
  assert.deepEqual(await SearchModel.search(' '), []);
  assert.equal(calls, 0);
  await assert.rejects(SearchModel.search('Hill'), /catalog unavailable/);
  assert.equal(calls, 3);
  pool.query = query;
  db.exec("INSERT INTO tourist_places(name,publication_status) VALUES ('Hill','pending_verification')");
  assert.deepEqual(await SearchModel.search('Hill'), []);
});
