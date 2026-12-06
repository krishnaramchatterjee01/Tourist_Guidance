import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { fileURLToPath } from 'node:url';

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
  { validatePuruliaDatasets },
  {
    dryRunPuruliaReplacements,
    applyPuruliaReplacements,
    rollbackPuruliaReplacements
  },
  {
    ISOLATED_DB_NAME,
    ISOLATED_DB_USER,
    ISOLATED_DB_HOST,
    ISOLATED_DB_PASSWORD,
    createIsolatedTestPool,
    resetAndSeedSyntheticFixtures
  }
] = await Promise.all([
  import('../scripts/validatePuruliaDataset.js'),
  import('../scripts/replacePuruliaApprovedImages.js'),
  import('./helpers/isolatedDb.js')
]);

describe('Purulia Safe Image Replacement — Dry Run, Idempotency, History Preservation, Rollback & SSRF Guard', () => {
  let pool;
  let ddlConn;
  let tmpDir;
  let wbId;
  let puruliaId;
  const seeded = [];

  before(async () => {
    pool = await createIsolatedTestPool();
    await resetAndSeedSyntheticFixtures(pool);

    const [[wbState]] = await pool.query("SELECT id FROM states WHERE slug = 'west-bengal'");
    wbId = wbState.id;
    await pool.query(
      `INSERT IGNORE INTO districts (state_id, name, slug, headquarters, division, tagline, short_description)
       VALUES (?, 'Purulia', 'purulia', 'Purulia', 'Medinipur Division', 'The Land of Ayodhya Hills and Chhau Dance', 'Synthetic Purulia base row')`,
      [wbId]
    );
    const [[purRow]] = await pool.query("SELECT id FROM districts WHERE slug = 'purulia' AND state_id = ?", [wbId]);
    puruliaId = purRow.id;

    ddlConn = await mysql.createConnection({
      host: process.env.DB_HOST || ISOLATED_DB_HOST,
      port: Number(process.env.DB_PORT) || 3306,
      user: ISOLATED_DB_USER,
      password: ISOLATED_DB_PASSWORD,
      database: ISOLATED_DB_NAME
    });

    const targets = [
      ['ayodhya-hills-ajodhya-hills', 'Ayodhya Hills (Ajodhya Hills)', 'https://example.org/old_mahua.jpg'],
      ['garhpanchkot-ruins-panchet-dam', 'Garh Panchakot Fort & Temples', 'https://example.org/old_road.jpg'],
      ['ppsp-upper-dam', 'PPSP Upper Dam (Ajodhya)', 'https://example.org/old_sign.jpg'],
      ['pakbirra-jain-temple', 'Pakbirra Jain Temple Complex', 'https://example.org/old_tiles.jpg']
    ];

    for (const [slug, name, oldUrl] of targets) {
      const [pRes] = await ddlConn.query(
        `INSERT INTO tourist_places (state_id, district_id, name, slug, category, location, description, image_url)
         VALUES (?, ?, ?, ?, 'Scenic Attraction', 'Purulia', 'Synthetic place', ?)`,
        [wbId, puruliaId, name, slug, oldUrl]
      );
      const [iRes] = await ddlConn.query(
        `INSERT INTO images (provider_name, provider_image_id, original_url, display_url, title, status, review_status)
         VALUES ('wikimedia', ?, ?, ?, ?, 'verified', 'auto_approved')`,
        [`Old:${slug}`, oldUrl, oldUrl, name]
      );
      const [eRes] = await ddlConn.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
         VALUES ('tourist_place', ?, ?, ?, ?, 'primary', TRUE)`,
        [wbId, puruliaId, pRes.insertId, iRes.insertId]
      );
      seeded.push({ slug, placeId: pRes.insertId, oldImageId: iRes.insertId, oldEiId: eRes.insertId, oldUrl });
    }

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'purulia-replace-test-'));
  });

  after(async () => {
    if (ddlConn) await ddlConn.end();
    if (pool) await pool.end();
    if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Purulia dataset validator passes on updated purulia-cims-mappings.json', () => {
    const res = validatePuruliaDatasets();
    assert.equal(res.valid, true, JSON.stringify(res.errors));
  });

  test('dryRunPuruliaReplacements reports 4 planned replacements without mutating DB', async () => {
    const plan = await dryRunPuruliaReplacements(ddlConn);
    assert.equal(plan.mode, 'DRY_RUN_READ_ONLY');
    assert.equal(plan.plannedCount, 4);
    for (const item of plan.plan) {
      assert.equal(item.action, 'DEACTIVATE_OLD_AND_INSERT_NEW_PRIMARY');
      assert.equal(item.previousActiveMappings.length, 1);
      assert.ok(item.replacement.aiScore >= 80);
    }

    const [[activeCnt]] = await ddlConn.query(
      "SELECT COUNT(*) AS cnt FROM entity_images WHERE entity_type='tourist_place' AND district_id=? AND is_active=1",
      [puruliaId]
    );
    assert.equal(Number(activeCnt.cnt), 4);
  });

  test('applyPuruliaReplacements rejects unsafe SSRF URLs without mutating DB', async () => {
    const badPath = path.join(tmpDir, 'bad-ssrf.json');
    fs.writeFileSync(
      badPath,
      JSON.stringify([
        {
          spotSlug: 'ayodhya-hills-ajodhya-hills',
          spotName: 'Ayodhya Hills',
          providerName: 'wikimedia',
          displayUrl: 'http://127.0.0.1/internal.jpg',
          thumbnailUrl: 'http://127.0.0.1/internal.jpg',
          sourcePageUrl: 'https://commons.wikimedia.org/wiki/File:Ajodhya_Purulia_08.jpg',
          photographerName: 'Tester',
          licenseName: 'CC BY-SA 4.0',
          attributionText: 'Tester',
          altTitle: 'Bad',
          verificationStatus: 'verified'
        }
      ])
    );

    await assert.rejects(
      () =>
        applyPuruliaReplacements(ddlConn, {
          targetSlugs: ['ayodhya-hills-ajodhya-hills'],
          cimsPath: badPath
        }),
      /Security URL validation|Unsafe HTTPS\/SSRF/i
    );
  });

  test('applyPuruliaReplacements deactivates old primaries, preserves history, is idempotent, and rolls back cleanly', async () => {
    const manifestPath = path.join(tmpDir, 'manifest.json');
    const applied = await applyPuruliaReplacements(ddlConn, { manifestPath });
    assert.equal(applied.mode, 'APPLIED');
    assert.equal(applied.operations.length, 4);
    assert.ok(applied.operations.every((op) => op.status === 'replaced_and_enhanced'));

    // Old mappings remain in entity_images as is_active = 0 (history preserved), and 4 new primaries are active
    for (const s of seeded) {
      const [rows] = await ddlConn.query(
        `SELECT ei.id, ei.image_id, ei.is_active, i.display_url, i.is_ai_enhanced
         FROM entity_images ei
         JOIN images i ON i.id = ei.image_id
         WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary'
         ORDER BY ei.id`,
        [s.placeId]
      );
      assert.equal(rows.length, 2, `Expected 1 inactive historical + 1 active primary for ${s.slug}`);
      assert.equal(rows[0].id, s.oldEiId);
      assert.equal(Number(rows[0].is_active), 0);
      assert.equal(Number(rows[1].is_active), 1);
      assert.equal(Number(rows[1].is_ai_enhanced), 1);
      assert.notEqual(rows[1].display_url, s.oldUrl);
    }

    // Idempotent second run must perform no duplicate inserts
    const secondRun = await applyPuruliaReplacements(ddlConn);
    assert.ok(secondRun.operations.every((op) => op.status === 'already_active_target'));
    const [[totalEiAfterSecond]] = await ddlConn.query(
      "SELECT COUNT(*) AS cnt FROM entity_images WHERE entity_type='tourist_place' AND district_id=?",
      [puruliaId]
    );
    assert.equal(Number(totalEiAfterSecond.cnt), 8);

    // Rollback must cleanly restore previous active primaries and legacy URLs
    const rb = await rollbackPuruliaReplacements(ddlConn, applied);
    assert.equal(rb.mode, 'ROLLED_BACK');
    assert.ok(rb.rolledBack.every((r) => r.status === 'restored_previous_primary'));

    for (const s of seeded) {
      const [activeAfterRb] = await ddlConn.query(
        `SELECT ei.id, ei.image_id FROM entity_images ei
         WHERE ei.entity_type = 'tourist_place' AND ei.place_id = ? AND ei.image_role = 'primary' AND ei.is_active = TRUE`,
        [s.placeId]
      );
      assert.equal(activeAfterRb.length, 1);
      assert.equal(activeAfterRb[0].id, s.oldEiId);
      assert.equal(activeAfterRb[0].image_id, s.oldImageId);

      const [[placeRow]] = await ddlConn.query('SELECT image_url FROM tourist_places WHERE id = ?', [s.placeId]);
      assert.equal(placeRow.image_url, s.oldUrl);
    }
  });
});
