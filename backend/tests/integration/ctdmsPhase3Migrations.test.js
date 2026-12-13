import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../../src/config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIG_DIR = path.resolve(__dirname, '../../database/migrations');
const ROLLBACK_DIR = path.resolve(__dirname, '../../database/rollbacks/phase-03');
const TEST_DB = 'explore_india_phase3_mig_spec';

function stripUseLive(sql) {
  return sql.replace(/^\s*USE\s+`?explore_india`?\s*;\s*$/gim, '');
}

test('CTDMS Phase 3 Migrations (006-009): forward, FK RESTRICT, rollback & repeatability on disposable DB', async (t) => {
  if (TEST_DB === 'explore_india') throw new Error('Safety guard triggered');
  const conn = await mysql.createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    multipleStatements: true
  });

  t.after(async () => {
    await conn.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
    await conn.end();
  });

  await conn.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
  await conn.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`USE \`${TEST_DB}\``);

  for (const base of [
    '001_initial_schema.sql',
    '002_centralized_image_system.sql',
    '003_ai_enhanced_cims.sql',
    '004_cims_phase5_ai_generation.sql',
    '005_purulia_pilot_enrichment.sql'
  ]) {
    const raw = await fs.readFile(path.join(MIG_DIR, base), 'utf8');
    await conn.query(stripUseLive(raw));
  }

  // Seed minimal hierarchical state -> district -> place -> accommodation
  await conn.query(`INSERT INTO states (name, slug, region_type) VALUES ('Test State', 'test-state', 'state')`);
  await conn.query(`INSERT INTO districts (state_id, name, slug) VALUES (1, 'Test District', 'test-district')`);
  await conn.query(`INSERT INTO tourist_places (source_id, state_id, district_id, name, slug) VALUES ('test-src-1', 1, 1, 'Test Place', 'test-place')`);
  await conn.query(`INSERT INTO accommodations (source_id, state_id, district_id, zone_name, name, accommodation_type) VALUES ('acc-1', 1, 1, 'Z1', 'Test Stay', 'Resort')`);

  const fwd = [
    '006_ctdms_cims_lookup_indexes.sql',
    '007_ctdms_district_listing_indexes.sql',
    '008_ctdms_redundant_index_cleanup.sql',
    '009_ctdms_admin_fk_integrity.sql'
  ];
  for (const f of fwd) {
    const sql = await fs.readFile(path.join(MIG_DIR, f), 'utf8');
    assert.equal(/^\s*USE\s+/im.test(sql), false, `${f} must not hardcode USE <db>`);
    await conn.query(sql);
  }

  // Assert idx_ei_* & idx_places_district_list present and idx_states_slug dropped
  const [eiIdx] = await conn.query(`SELECT DISTINCT index_name FROM information_schema.statistics WHERE table_schema = ? AND table_name = 'entity_images'`, [TEST_DB]);
  const eiNames = new Set(eiIdx.map(r => r.index_name || r.INDEX_NAME));
  assert.ok(eiNames.has('idx_ei_place_lookup'));
  assert.ok(eiNames.has('idx_ei_district_lookup'));
  assert.ok(eiNames.has('idx_ei_state_lookup'));

  const [tpIdx] = await conn.query(`SELECT DISTINCT index_name FROM information_schema.statistics WHERE table_schema = ? AND table_name = 'tourist_places'`, [TEST_DB]);
  assert.ok(tpIdx.some(r => (r.index_name || r.INDEX_NAME) === 'idx_places_district_list'));

  const [stIdx] = await conn.query(`SELECT DISTINCT index_name FROM information_schema.statistics WHERE table_schema = ? AND table_name = 'states'`, [TEST_DB]);
  const stNames = new Set(stIdx.map(r => r.index_name || r.INDEX_NAME));
  assert.ok(!stNames.has('idx_states_slug'));
  assert.ok(stNames.has('slug'));

  // Assert ON DELETE RESTRICT enforces parent integrity
  await assert.rejects(() => conn.query('DELETE FROM states WHERE id = 1'), { code: 'ER_ROW_IS_REFERENCED_2' });
  await assert.rejects(() => conn.query('DELETE FROM districts WHERE id = 1'), { code: 'ER_ROW_IS_REFERENCED_2' });

  // Reverse 009 -> 006 and verify restoration
  const rev = [
    '009_ctdms_admin_fk_integrity_rollback.sql',
    '008_ctdms_redundant_index_cleanup_rollback.sql',
    '007_ctdms_district_listing_indexes_rollback.sql',
    '006_ctdms_cims_lookup_indexes_rollback.sql'
  ];
  for (const f of rev) {
    await conn.query(await fs.readFile(path.join(ROLLBACK_DIR, f), 'utf8'));
  }

  const [restoredStIdx] = await conn.query(`SELECT DISTINCT index_name FROM information_schema.statistics WHERE table_schema = ? AND table_name = 'states'`, [TEST_DB]);
  assert.ok(restoredStIdx.some(r => (r.index_name || r.INDEX_NAME) === 'idx_states_slug'));

  // Repeat forward apply cleanly
  for (const f of fwd) {
    await conn.query(await fs.readFile(path.join(MIG_DIR, f), 'utf8'));
  }
});
