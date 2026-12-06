import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { fileURLToPath } from 'url';
import { env } from '../src/config/env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../database/research/purulia');

export const PURULIA_DISTRICT_ABOUT =
  'Discover Purulia, a scenic district in western West Bengal, known for its rolling hills, waterfalls, ancient temples, red soil landscapes and traditional Chhau dance. From famous attractions to lesser-known villages and hidden natural wonders, Purulia offers a unique blend of nature, history and culture.';

function loadDatasets(dataDir = DATA_DIR, { scope = 'approved-52' } = {}) {
  const allSpots = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-tourist-spots.json'), 'utf8'));
  const accommodations = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-accommodations.json'), 'utf8'));
  const sources = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-research-sources.json'), 'utf8'));
  const allCimsMappings = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-cims-mappings.json'), 'utf8'));
  const register = JSON.parse(fs.readFileSync(path.join(dataDir, 'purulia-70-tracking-register.json'), 'utf8'));

  if (scope === 'approved-52') {
    const approvedEntries = register.candidates.filter((c) =>
      ['EXISTING_VERIFIED', 'EXISTING_REQUIRES_CORRECTION', 'MISSING_VERIFIED_READY_TO_ADD'].includes(c.primaryResolutionStatus)
    );
    const regBySlug = new Map(approvedEntries.map((e) => [e.slug, e]));
    const spotBySlug = new Map(allSpots.map((s) => [s.slug, s]));
    const scopedSpots = approvedEntries
      .map((entry) => {
        const s = spotBySlug.get(entry.slug);
        if (!s) throw new Error(`Approved candidate '${entry.slug}' missing from purulia-tourist-spots.json`);
        return {
          ...s,
          _resolutionStatus: entry.primaryResolutionStatus,
          _preserveCoreIdentity: entry.primaryResolutionStatus === 'EXISTING_VERIFIED'
        };
      });
    const scopedSourceIds = new Set(scopedSpots.map((s) => s.sourceId));
    const scopedCims = allCimsMappings.filter((m) => scopedSourceIds.has(m.spotSourceId));

    return {
      scope,
      spots: scopedSpots,
      accommodations,
      sources,
      cimsMappings: scopedCims,
      counts: {
        totalApprovedSpots: scopedSpots.length,
        excludedPendingCount: register.candidates.filter((c) => c.primaryResolutionStatus === 'VERIFICATION_PENDING').length,
        excludedOutsidePuruliaCount: register.candidates.filter((c) => c.primaryResolutionStatus === 'OUTSIDE_PURULIA').length,
        excludedAdditional12Count: allSpots.filter((s) => s.additionalFutureCandidate).length
      }
    };
  }

  return {
    scope: 'full',
    spots: allSpots,
    accommodations,
    sources,
    cimsMappings: allCimsMappings,
    counts: {
      totalApprovedSpots: allSpots.length,
      excludedPendingCount: 0,
      excludedOutsidePuruliaCount: 0,
      excludedAdditional12Count: 0
    }
  };
}

async function detectMigration005(conn) {
  const [cols] = await conn.query("SHOW COLUMNS FROM tourist_places LIKE 'publication_status'");
  const [tbls] = await conn.query("SHOW TABLES LIKE 'accommodations'");
  return cols.length > 0 && tbls.length > 0;
}

/**
 * Pure read-only dry-run comparison against any target MySQL connection.
 * Guarantees 0 INSERT/UPDATE/DELETE statements.
 */
export async function analyzePuruliaDryRun(conn, dataDir = DATA_DIR, { scope = 'approved-52' } = {}) {
  const { spots, accommodations, sources, cimsMappings, counts } = loadDatasets(dataDir, { scope });
  const [distRows] = await conn.query(
    `SELECT d.id, d.state_id, d.name, d.slug, s.slug AS state_slug
       FROM districts d
       JOIN states s ON d.state_id = s.id
      WHERE d.slug = 'purulia'
      LIMIT 1`
  );
  const purulia = distRows[0] || null;
  const migration005Applied = await detectMigration005(conn);

  const [existingPlaces] = purulia
    ? await conn.query('SELECT id, source_id, name, slug, category, location, map_query, map_url FROM tourist_places WHERE district_id = ?', [purulia.id])
    : [[]];

  const bySourceId = new Map(existingPlaces.map((p) => [p.source_id, p]));
  const bySlug = new Map(existingPlaces.map((p) => [p.slug, p]));

  const plan = {
    scope,
    database: null,
    puruliaDistrictFound: Boolean(purulia),
    puruliaDistrictId: purulia?.id || null,
    migration005Applied,
    existingPlacesCount: existingPlaces.length,
    proposedNewPlaces: [],
    proposedUpdatedPlaces: [],
    unchangedPlaces: [],
    excludedPendingCount: counts.excludedPendingCount,
    excludedOutsidePuruliaCount: counts.excludedOutsidePuruliaCount,
    excludedAdditional12Count: counts.excludedAdditional12Count,
    topRatedProposedCount: spots.filter((s) => s.isTopRated).length,
    offbeatProposedCount: spots.filter((s) => s.isOffbeat).length,
    accommodationsToUpsert: accommodations.length,
    sourcesToRegister: sources.length,
    cimsMappingsToStage: cimsMappings.length
  };

  const [[dbInfo]] = await conn.query('SELECT DATABASE() AS db');
  plan.database = dbInfo?.db || null;

  for (const spot of spots) {
    if (spot.publicationStatus === 'rejected_merged' || spot.publicationStatus === 'pending_verification') {
      continue;
    }
    const existing = bySourceId.get(spot.sourceId) || bySlug.get(spot.slug);
    if (!existing) {
      plan.proposedNewPlaces.push({
        sourceId: spot.sourceId,
        slug: spot.slug,
        name: spot.name,
        publicationStatus: spot.publicationStatus,
        isTopRated: Boolean(spot.isTopRated),
        isOffbeat: Boolean(spot.isOffbeat)
      });
    } else {
      plan.proposedUpdatedPlaces.push({
        existingId: existing.id,
        sourceId: spot.sourceId,
        slug: spot.slug,
        existingName: existing.name,
        newName: spot._preserveCoreIdentity ? existing.name : spot.name,
        resolutionStatus: spot._resolutionStatus || 'EXISTING',
        publicationStatus: spot.publicationStatus
      });
    }
  }

  return plan;
}

/**
 * Idempotent Stage B integration executor.
 * Enforces explicit safety checks so it cannot accidentally run against live explore_india
 * without explicit user-authorized flag confirmation.
 */
export async function applyPuruliaIntegration(conn, { dataDir = DATA_DIR, allowLiveExploreIndia = false, scope = 'approved-52' } = {}) {
  const [[dbInfo]] = await conn.query('SELECT DATABASE() AS db');
  const dbName = dbInfo?.db || '';
  if (dbName === 'explore_india' && !allowLiveExploreIndia) {
    throw new Error('BLOCKED: Stage A safety lock prevents writing to live explore_india without explicit Stage B approval.');
  }

  const hasMigration005 = await detectMigration005(conn);
  if (!hasMigration005) {
    throw new Error('Migration 005 must be applied to the target database before importing Purulia pilot data.');
  }

  const { spots, accommodations, sources, cimsMappings } = loadDatasets(dataDir, { scope });
  const srcById = new Map(sources.map((s) => [s.id, s]));

  const [distRows] = await conn.query(
    "SELECT id, state_id FROM districts WHERE slug = 'purulia' LIMIT 1"
  );
  if (!distRows[0]) {
    throw new Error("Target database does not contain 'purulia' district record.");
  }
  const { id: districtId, state_id: stateId } = distRows[0];

  await conn.beginTransaction();
  try {
    // 1. Update District About Description cleanly
    await conn.query(
      'UPDATE districts SET about_description = COALESCE(about_description, ?) WHERE id = ?',
      [PURULIA_DISTRICT_ABOUT, districtId]
    );

    // 2. Upsert Accommodations cleanly (idempotent on source_id)
    const accIdMap = new Map();
    for (const acc of accommodations) {
      await conn.query(
        `INSERT INTO accommodations (
          source_id, state_id, district_id, zone_name, name, accommodation_type,
          operator_name, registration_info, address, pincode, phone, email,
          official_website, booking_url, google_maps_url, image_url, tariff_range,
          published_facilities_json, safety_evidence_json, verification_status, last_verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          zone_name = VALUES(zone_name),
          name = VALUES(name),
          accommodation_type = VALUES(accommodation_type),
          operator_name = COALESCE(VALUES(operator_name), operator_name),
          registration_info = COALESCE(VALUES(registration_info), registration_info),
          address = COALESCE(VALUES(address), address),
          pincode = COALESCE(VALUES(pincode), pincode),
          phone = COALESCE(VALUES(phone), phone),
          email = COALESCE(VALUES(email), email),
          official_website = COALESCE(VALUES(official_website), official_website),
          booking_url = COALESCE(VALUES(booking_url), booking_url),
          google_maps_url = COALESCE(VALUES(google_maps_url), google_maps_url),
          image_url = VALUES(image_url),
          tariff_range = COALESCE(VALUES(tariff_range), tariff_range),
          published_facilities_json = VALUES(published_facilities_json),
          safety_evidence_json = VALUES(safety_evidence_json),
          verification_status = VALUES(verification_status),
          last_verified_at = VALUES(last_verified_at)`,
        [
          acc.sourceId, stateId, districtId, acc.zoneName, acc.name, acc.accommodationType,
          acc.operatorName || null, acc.registrationInfo || null, acc.address || null,
          acc.pincode || null, acc.phone || null, acc.email || null,
          acc.officialWebsite || null, acc.bookingUrl || null, acc.googleMapsUrl || null,
          acc.imageUrl || null, acc.tariffRange || null, JSON.stringify(acc.publishedFacilities || []),
          JSON.stringify(acc.safetyEvidence || {}), acc.verificationStatus || 'operator_listed',
          acc.lastVerifiedAt || null
        ]
      );
      const [[accRow]] = await conn.query('SELECT id FROM accommodations WHERE source_id = ? LIMIT 1', [acc.sourceId]);
      accIdMap.set(acc.sourceId, accRow.id);
    }

    // 3. Upsert Tourist Places (excluding rejected_merged from tourist_places, while never clobbering existing verified fields with NULL!)
    let added = 0;
    let updated = 0;
    const placeIdBySource = new Map();

    for (let idx = 0; idx < spots.length; idx++) {
      const spot = spots[idx];
      if (spot.publicationStatus === 'rejected_merged') continue;

      const [existingRows] = await conn.query(
        'SELECT id FROM tourist_places WHERE source_id = ? OR (district_id = ? AND slug = ?) LIMIT 1',
        [spot.sourceId, districtId, spot.slug]
      );
      const existing = existingRows[0];

      if (existing) {
        const preserveCore = Boolean(spot._preserveCoreIdentity);
        await conn.query(
          `UPDATE tourist_places SET
            name = IF(?, name, ?),
            bengali_name = COALESCE(?, bengali_name),
            alternative_names = ?,
            administrative_block = COALESCE(?, administrative_block),
            nearest_town_village = COALESCE(?, nearest_town_village),
            parent_place_slug = COALESCE(?, parent_place_slug),
            category = IF(?, category, ?),
            secondary_categories = ?,
            location = IF(?, COALESCE(NULLIF(location, ''), ?), COALESCE(?, location)),
            description = IF(?, COALESCE(NULLIF(description, ''), ?), COALESCE(?, description)),
            about_text = COALESCE(?, about_text),
            history_text = COALESCE(?, history_text),
            cultural_natural_significance = COALESCE(?, cultural_natural_significance),
            local_legends = COALESCE(?, local_legends),
            highlights = IF(?, COALESCE(NULLIF(highlights, ''), ?), COALESCE(?, highlights)),
            things_to_do = ?,
            local_food_culture = COALESCE(?, local_food_culture),
            nearby_attractions_json = ?,
            best_time_to_visit = COALESCE(?, best_time_to_visit),
            badge = IF(?, COALESCE(NULLIF(badge, ''), ?), COALESCE(?, badge)),
            is_popular = ?,
            is_offbeat = ?,
            is_top_rated = ?,
            latitude = COALESCE(?, latitude),
            longitude = COALESCE(?, longitude),
            map_query = IF(?, COALESCE(NULLIF(map_query, ''), ?), COALESCE(?, map_query)),
            map_url = IF(?, COALESCE(NULLIF(map_url, ''), ?), COALESCE(?, map_url)),
            map_verification_status = ?,
            directions_enabled = ?,
            physical_accessibility = ?,
            public_access_status = ?,
            travel_advisory_status = ?,
            publication_status = ?,
            decision_reason = COALESCE(?, decision_reason),
            visitor_info_json = ?,
            transport_info_json = ?,
            accessibility_details_json = ?,
            safety_notes = COALESCE(?, safety_notes),
            budget_info_json = COALESCE(?, budget_info_json),
            verification_metadata_json = ?
          WHERE id = ?`,
          [
            preserveCore ? 1 : 0, spot.name,
            spot.bengaliName || null,
            JSON.stringify(spot.alternativeNames || []),
            spot.administrativeBlock || null,
            spot.nearestTownVillage || null,
            spot.parentPlaceSlug || null,
            preserveCore ? 1 : 0, spot.category,
            JSON.stringify(spot.secondaryCategories || []),
            preserveCore ? 1 : 0, spot.location || null, spot.location || null,
            preserveCore ? 1 : 0, spot.description || null, spot.description || null,
            spot.aboutText || null,
            spot.historyText || null,
            spot.culturalNaturalSignificance || null,
            spot.localLegends || null,
            preserveCore ? 1 : 0, spot.highlights || null, spot.highlights || null,
            JSON.stringify(spot.thingsToDo || []),
            spot.localFoodCulture || null,
            JSON.stringify(spot.nearbyAttractions || []),
            spot.bestTimeToVisit || null,
            preserveCore ? 1 : 0, spot.badge || null, spot.badge || null,
            spot.isPopular ? 1 : 0,
            spot.isOffbeat ? 1 : 0,
            spot.isTopRated ? 1 : 0,
            spot.latitude ?? null,
            spot.longitude ?? null,
            preserveCore ? 1 : 0, spot.mapQuery || null, spot.mapQuery || null,
            preserveCore ? 1 : 0, spot.mapUrl || null, spot.mapUrl || null,
            spot.mapVerificationStatus,
            spot.directionsEnabled ? 1 : 0,
            spot.physicalAccessibility,
            spot.publicAccessStatus,
            spot.travelAdvisoryStatus,
            spot.publicationStatus,
            spot.decisionReason || null,
            JSON.stringify(spot.visitorInfo || {}),
            JSON.stringify(spot.transportInfo || {}),
            JSON.stringify(spot.accessibilityDetails || {}),
            spot.safetyNotes || null,
            spot.budgetInfo ? JSON.stringify(spot.budgetInfo) : null,
            JSON.stringify(spot.verificationMetadata || {}),
            existing.id
          ]
        );
        updated += 1;
        placeIdBySource.set(spot.sourceId, existing.id);
      } else {
        const [ins] = await conn.query(
          `INSERT INTO tourist_places (
            source_id, state_id, district_id, administrative_block, name, bengali_name, alternative_names,
            slug, category, secondary_categories, location, nearest_town_village, parent_place_slug,
            description, about_text, history_text, cultural_natural_significance, local_legends,
            image_url, map_query, map_url, latitude, longitude, map_verification_status,
            directions_enabled, physical_accessibility, public_access_status, travel_advisory_status,
            publication_status, decision_reason, highlights, things_to_do, local_food_culture,
            nearby_attractions_json, best_time_to_visit, visitor_info_json, transport_info_json,
            accessibility_details_json, safety_notes, budget_info_json, verification_metadata_json,
            badge, is_popular, is_offbeat, is_top_rated, display_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            spot.sourceId, stateId, districtId, spot.administrativeBlock || null,
            spot.name, spot.bengaliName || null, JSON.stringify(spot.alternativeNames || []),
            spot.slug, spot.category, JSON.stringify(spot.secondaryCategories || []),
            spot.location || null, spot.nearestTownVillage || null, spot.parentPlaceSlug || null,
            spot.description || null, spot.aboutText || null, spot.historyText || null,
            spot.culturalNaturalSignificance || null, spot.localLegends || null,
            spot.cimsImage?.displayUrl && spot.cimsImage.displayUrl.length <= 500
              ? spot.cimsImage.displayUrl
              : '/images/destination-placeholder.svg',
            spot.mapQuery || null, spot.mapUrl || null,
            spot.latitude ?? null, spot.longitude ?? null, spot.mapVerificationStatus,
            spot.directionsEnabled ? 1 : 0, spot.physicalAccessibility, spot.publicAccessStatus,
            spot.travelAdvisoryStatus, spot.publicationStatus, spot.decisionReason || null,
            spot.highlights || null, JSON.stringify(spot.thingsToDo || []), spot.localFoodCulture || null,
            JSON.stringify(spot.nearbyAttractions || []), spot.bestTimeToVisit || null,
            JSON.stringify(spot.visitorInfo || {}), JSON.stringify(spot.transportInfo || {}),
            JSON.stringify(spot.accessibilityDetails || {}), spot.safetyNotes || null,
            spot.budgetInfo ? JSON.stringify(spot.budgetInfo) : null,
            JSON.stringify(spot.verificationMetadata || {}),
            spot.badge || 'Attraction', spot.isPopular ? 1 : 0, spot.isOffbeat ? 1 : 0,
            spot.isTopRated ? 1 : 0, idx + 1
          ]
        );
        added += 1;
        placeIdBySource.set(spot.sourceId, ins.insertId);
      }

      const placeId = placeIdBySource.get(spot.sourceId);

      // Link accommodations idempotently
      for (const accSrcId of spot.accommodationIds || []) {
        const accId = accIdMap.get(accSrcId);
        if (!accId) continue;
        const isKushalAyodhya =
          spot.slug === 'ayodhya-hills-ajodhya-hills' && accSrcId === 'acc_kushal_pally';
        const distKm = isKushalAyodhya ? 3.3 : null;
        const distNotes = isKushalAyodhya
          ? '~3.3 km from central plateau pin (Hill Top zone)'
          : null;
        await conn.query(
          `INSERT INTO tourist_place_accommodations (place_id, accommodation_id, distance_km, distance_notes)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE distance_km = VALUES(distance_km), distance_notes = VALUES(distance_notes)`,
          [placeId, accId, distKm, distNotes]
        );
      }

      // Sync source citations cleanly per place
      await conn.query('DELETE FROM tourist_place_sources WHERE place_id = ?', [placeId]);
      for (const sId of spot.sourceIds || []) {
        const src = srcById.get(sId);
        if (!src) continue;
        await conn.query(
          `INSERT INTO tourist_place_sources (
            place_id, source_title, source_url, publisher, source_type,
            publication_date, accessed_at, last_verified_at, supported_fields_json, limitations
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            placeId, src.title, src.url, src.publisher, src.sourceType,
            src.publicationDate, src.accessedAt, src.lastVerifiedAt,
            JSON.stringify(['identity', 'geography_or_context']), src.limitations
          ]
        );
      }
    }

    // 4. Idempotently map verified CIMS images for Purulia spots missing an active primary image
    let cimsInserted = 0;
    for (const m of cimsMappings) {
      const placeId = placeIdBySource.get(m.spotSourceId);
      if (!placeId) continue;
      const [activeImg] = await conn.query(
        "SELECT id FROM entity_images WHERE entity_type='tourist_place' AND place_id=? AND image_role='primary' AND is_active=TRUE LIMIT 1",
        [placeId]
      );
      if (activeImg.length > 0) continue; // Preserve existing verified active CIMS mapping!

      const [existingImg] = await conn.query(
        'SELECT id FROM images WHERE display_url = ? LIMIT 1',
        [m.displayUrl]
      );
      let imageId = existingImg[0]?.id || null;
      if (!imageId) {
        const [insImg] = await conn.query(
          `INSERT INTO images (
            provider_name, provider_image_id, original_url, display_url, thumbnail_url,
            source_page_url, title, alt_text, photographer_name, license_name,
            attribution_text, state, district, status, review_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'West Bengal', 'Purulia', 'verified', 'manual_approved')`,
          [
            m.providerName, m.altTitle, m.displayUrl, m.displayUrl, m.thumbnailUrl,
            m.sourcePageUrl, m.spotName, m.spotName, m.photographerName,
            m.licenseName, m.attributionText
          ]
        );
        imageId = insImg.insertId;
      }

      await conn.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
         VALUES ('tourist_place', ?, ?, ?, ?, 'primary', TRUE)`,
        [stateId, districtId, placeId, imageId]
      );
      cimsInserted += 1;
    }

    await conn.commit();
    return {
      database: dbName,
      addedPlaces: added,
      updatedPlaces: updated,
      accommodationsUpserted: accommodations.length,
      cimsMappingsAdded: cimsInserted
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const dbArg = args.find((a) => a.startsWith('--database='));
  const targetDb = dbArg ? dbArg.split('=')[1] : env.DB_NAME;
  const allowLive = args.includes('--confirm-target=explore_india');

  const conn = await mysql.createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: targetDb
  });

  try {
    if (!apply) {
      const report = await analyzePuruliaDryRun(conn);
      console.log(JSON.stringify({ mode: 'DRY_RUN_READ_ONLY', ...report }, null, 2));
    } else {
      const res = await applyPuruliaIntegration(conn, { allowLiveExploreIndia: allowLive });
      console.log(JSON.stringify({ mode: 'APPLIED', ...res }, null, 2));
    }
  } finally {
    await conn.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
