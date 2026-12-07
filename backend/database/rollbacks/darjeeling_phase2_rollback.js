import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../../src/config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_BACKUP = path.resolve(__dirname, '../backups/darjeeling-pre-integration-backup-2026-12-07.json');

export async function rollbackDarjeelingIntegration(conn, backupPath = DEFAULT_BACKUP) {
  const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  const origPlaceIds = new Set(backup.existingDarjeelingPlaceIds || [20, 21, 22, 23, 24]);

  await conn.beginTransaction();
  try {
    // 1. Restore original Darjeeling district about_description
    if (backup.darjeelingDistrict) {
      await conn.query('UPDATE districts SET about_description = ? WHERE id = 6', [
        backup.darjeelingDistrict.about_description ?? null
      ]);
    }

    // 2. Find all current Darjeeling places
    const [curPlaces] = await conn.query('SELECT id FROM tourist_places WHERE district_id = 6');
    const allCurIds = curPlaces.map((p) => p.id);
    const addedIds = allCurIds.filter((id) => !origPlaceIds.has(id));

    // 3. Remove Phase 2 CIMS mappings, sources, and stay links for Darjeeling
    if (allCurIds.length) {
      await conn.query('DELETE FROM entity_images WHERE district_id = 6 OR place_id IN (?)', [allCurIds]);
      await conn.query('DELETE FROM tourist_place_accommodations WHERE place_id IN (?)', [allCurIds]);
      await conn.query('DELETE FROM tourist_place_sources WHERE place_id IN (?)', [allCurIds]);
      await conn.query(
        "DELETE FROM image_replacement_history WHERE replaced_by = 'darjeeling_phase2_importer' AND entity_id IN (?)",
        [allCurIds]
      );
    }

    // 4. Delete newly inserted Darjeeling places
    if (addedIds.length) {
      await conn.query('DELETE FROM tourist_places WHERE district_id = 6 AND id IN (?)', [addedIds]);
    }

    // 5. Delete Darjeeling accommodations
    await conn.query('DELETE FROM accommodations WHERE district_id = 6');

    // 6. Restore original 5 tourist_places rows cleanly
    for (const p of backup.existingDarjeelingPlaces || []) {
      await conn.query(
        `UPDATE tourist_places SET
          administrative_block=?, name=?, bengali_name=?, alternative_names=?, category=?,
          secondary_categories=?, location=?, nearest_town_village=?, parent_place_slug=?,
          description=?, about_text=?, history_text=?, cultural_natural_significance=?,
          local_legends=?, image_url=?, map_query=?, map_url=?, latitude=?, longitude=?,
          map_verification_status=?, directions_enabled=?, physical_accessibility=?,
          public_access_status=?, travel_advisory_status=?, publication_status=?,
          decision_reason=?, highlights=?, things_to_do=?, local_food_culture=?,
          nearby_attractions_json=?, best_time_to_visit=?, visitor_info_json=?,
          transport_info_json=?, accessibility_details_json=?, safety_notes=?,
          budget_info_json=?, verification_metadata_json=?, badge=?, is_popular=?,
          is_offbeat=?, is_top_rated=?
        WHERE id = ?`,
        [
          p.administrative_block, p.name, p.bengali_name,
          typeof p.alternative_names === 'string' ? p.alternative_names : JSON.stringify(p.alternative_names),
          p.category,
          typeof p.secondary_categories === 'string' ? p.secondary_categories : JSON.stringify(p.secondary_categories),
          p.location, p.nearest_town_village, p.parent_place_slug,
          p.description, p.about_text, p.history_text, p.cultural_natural_significance,
          p.local_legends, p.image_url, p.map_query, p.map_url, p.latitude, p.longitude,
          p.map_verification_status, p.directions_enabled, p.physical_accessibility,
          p.public_access_status, p.travel_advisory_status, p.publication_status,
          p.decision_reason, p.highlights,
          typeof p.things_to_do === 'string' ? p.things_to_do : JSON.stringify(p.things_to_do),
          p.local_food_culture,
          typeof p.nearby_attractions_json === 'string' ? p.nearby_attractions_json : JSON.stringify(p.nearby_attractions_json),
          p.best_time_to_visit,
          typeof p.visitor_info_json === 'string' ? p.visitor_info_json : JSON.stringify(p.visitor_info_json),
          typeof p.transport_info_json === 'string' ? p.transport_info_json : JSON.stringify(p.transport_info_json),
          typeof p.accessibility_details_json === 'string' ? p.accessibility_details_json : JSON.stringify(p.accessibility_details_json),
          p.safety_notes,
          typeof p.budget_info_json === 'string' ? p.budget_info_json : JSON.stringify(p.budget_info_json),
          typeof p.verification_metadata_json === 'string' ? p.verification_metadata_json : JSON.stringify(p.verification_metadata_json),
          p.badge, p.is_popular, p.is_offbeat, p.is_top_rated, p.id
        ]
      );
    }

    // 7. Restore original entity_images rows
    for (const ei of backup.existingEntityImages || []) {
      await conn.query(
        `INSERT INTO entity_images (id, entity_type, state_id, district_id, place_id, image_id, image_role, display_order, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE is_active = VALUES(is_active), image_id = VALUES(image_id)`,
        [ei.id, ei.entity_type, ei.state_id, ei.district_id, ei.place_id, ei.image_id, ei.image_role, ei.display_order || 0, ei.is_active]
      );
    }

    await conn.commit();
    return { ok: true, restoredPlaces: (backup.existingDarjeelingPlaces || []).length, removedNewPlaces: addedIds.length };
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const apply = process.argv.includes('--execute');
  if (!apply) {
    console.log('Dry check: pass --execute to rollback Darjeeling Phase 2 changes using darjeeling-pre-integration-backup-2026-12-07.json');
    process.exit(0);
  }
  const conn = await mysql.createConnection({
    host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME
  });
  try {
    const res = await rollbackDarjeelingIntegration(conn);
    console.log(JSON.stringify(res, null, 2));
  } finally {
    await conn.end();
  }
}
