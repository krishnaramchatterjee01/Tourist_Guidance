import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../src/config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKUP_DIR = path.resolve(__dirname, '../database/backups');
const ROLLBACK_DIR = path.resolve(__dirname, '../database/rollbacks');

async function main() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.mkdirSync(ROLLBACK_DIR, { recursive: true });

  const conn = await mysql.createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME
  });

  try {
    const [[dbRow]] = await conn.query('SELECT DATABASE() AS db');
    const [[counts]] = await conn.query(`
      SELECT
        (SELECT COUNT(*) FROM states) AS states,
        (SELECT COUNT(*) FROM districts) AS districts,
        (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
        (SELECT COUNT(*) FROM accommodations) AS accommodations,
        (SELECT COUNT(*) FROM tourist_place_accommodations) AS tourist_place_accommodations,
        (SELECT COUNT(*) FROM tourist_place_sources) AS tourist_place_sources,
        (SELECT COUNT(*) FROM images) AS images,
        (SELECT COUNT(*) FROM entity_images) AS entity_images
    `);

    const [darjDistrict] = await conn.query("SELECT * FROM districts WHERE id = 6 AND slug = 'darjeeling'");
    const [darjPlaces] = await conn.query('SELECT * FROM tourist_places WHERE district_id = 6 ORDER BY id ASC');
    const placeIds = darjPlaces.map(p => p.id);
    const [darjEi] = await conn.query(
      `SELECT * FROM entity_images WHERE district_id = 6 OR place_id IN (?)`,
      [placeIds.length ? placeIds : [-1]]
    );
    const imgIds = [...new Set(darjEi.map(e => e.image_id).filter(Boolean))];
    const [darjImgs] = imgIds.length
      ? await conn.query('SELECT * FROM images WHERE id IN (?)', [imgIds])
      : [[]];
    const [darjAccLinks] = placeIds.length
      ? await conn.query('SELECT * FROM tourist_place_accommodations WHERE place_id IN (?)', [placeIds])
      : [[]];
    const [darjSources] = placeIds.length
      ? await conn.query('SELECT * FROM tourist_place_sources WHERE place_id IN (?)', [placeIds])
      : [[]];
    const [histCols] = await conn.query('SHOW COLUMNS FROM image_replacement_history').catch(() => [[]]);

    const snapshot = {
      capturedAt: new Date().toISOString(),
      database: dbRow.db,
      baselineCounts: counts,
      darjeelingDistrict: darjDistrict[0] || null,
      existingDarjeelingPlaceIds: placeIds,
      existingDarjeelingPlaces: darjPlaces,
      existingEntityImages: darjEi,
      existingImages: darjImgs,
      existingAccommodationLinks: darjAccLinks,
      existingSources: darjSources,
      imageReplacementHistoryColumns: histCols.map(c => c.Field)
    };

    const backupFile = path.join(BACKUP_DIR, 'darjeeling-pre-integration-backup-2026-12-07.json');
    fs.writeFileSync(backupFile, JSON.stringify(snapshot, null, 2));

    console.log(JSON.stringify({
      ok: true,
      backupFile,
      database: dbRow.db,
      baselineCounts: counts,
      existingDarjeelingPlaceIds: placeIds,
      histCols: snapshot.imageReplacementHistoryColumns
    }, null, 2));
  } finally {
    await conn.end();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
