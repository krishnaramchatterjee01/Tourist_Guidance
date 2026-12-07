import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { env } from '../src/config/env.js';
import { AIQualityAssessor } from '../src/services/images/aiQualityAssessor.js';
import { isBlockedHostname, normalizeImageUrl } from '../src/utils/urlSecurity.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../database/research/darjeeling');

export const DARJEELING_DISTRICT_ABOUT =
  'Discover Darjeeling, the Queen of the Hills in northern West Bengal, renowned for panoramic Kanchenjunga sunrises, heritage Darjeeling tea estates, UNESCO Darjeeling Himalayan Railway routes, cloud-kissed Buddhist monasteries, and serene eco-tourism hamlets from Kurseong and Mirik to Singalila Ridge.';

const CANONICAL_PLACEHOLDER = '/images/destination-placeholder.svg';

function loadDatasets(dataDir = DATA_DIR) {
  const spots = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-tourist-spots.json'), 'utf8'));
  const accommodations = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-accommodations.json'), 'utf8'));
  const sources = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-research-sources.json'), 'utf8'));
  const cimsMappings = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-cims-mappings.json'), 'utf8'));
  const excluded = JSON.parse(fs.readFileSync(path.join(dataDir, 'darjeeling-excluded-entries.json'), 'utf8'));
  return { spots, accommodations, sources, cimsMappings, excluded };
}

function validateSafeHttpsUrl(rawUrl, label) {
  const safe = normalizeImageUrl(rawUrl, { allowRelative: false, allowDataSvg: false });
  if (!safe) throw new Error(`Invalid URL (${label})`);
  const parsed = new URL(safe);
  if (parsed.protocol !== 'https:' || isBlockedHostname(parsed.hostname)) {
    throw new Error(`Blocked or non-HTTPS URL (${label}): ${parsed.hostname}`);
  }
  return safe;
}

export async function analyzeDarjeelingDryRun(conn, dataDir = DATA_DIR) {
  const { spots, accommodations, sources, cimsMappings, excluded } = loadDatasets(dataDir);
  const [[dbInfo]] = await conn.query('SELECT DATABASE() AS db');
  const [distRows] = await conn.query(
    `SELECT d.id, d.state_id, d.name, d.slug, s.slug AS state_slug
       FROM districts d
       JOIN states s ON d.state_id = s.id
      WHERE d.slug = 'darjeeling' AND s.slug = 'west-bengal'
      LIMIT 1`
  );
  const darj = distRows[0] || null;
  const [existingPlaces] = darj
    ? await conn.query('SELECT id, source_id, name, slug FROM tourist_places WHERE district_id = ? ORDER BY id ASC', [darj.id])
    : [[]];

  const bySourceId = new Map(existingPlaces.map((p) => [p.source_id, p]));
  const bySlug = new Map(existingPlaces.map((p) => [p.slug, p]));

  const proposedNewPlaces = [];
  const proposedUpdatedPlaces = [];

  for (const spot of spots) {
    if (spot.publicationStatus === 'rejected_merged' || spot.publicationStatus === 'pending_verification') continue;
    const ex = bySourceId.get(spot.sourceId) || bySlug.get(spot.slug);
    if (ex) {
      proposedUpdatedPlaces.push({
        existingId: ex.id,
        sourceId: spot.sourceId,
        slug: spot.slug,
        existingName: ex.name,
        newName: spot.name,
        isTopRated: spot.isTopRated,
        isOffbeat: spot.isOffbeat
      });
    } else {
      proposedNewPlaces.push({
        sourceId: spot.sourceId,
        slug: spot.slug,
        name: spot.name,
        isTopRated: spot.isTopRated,
        isOffbeat: spot.isOffbeat
      });
    }
  }

  return {
    database: dbInfo?.db || null,
    darjeelingDistrictFound: Boolean(darj),
    darjeelingDistrictId: darj?.id || null,
    existingPlacesCount: existingPlaces.length,
    existingIds: existingPlaces.map((p) => p.id),
    proposedUpdatedCount: proposedUpdatedPlaces.length,
    proposedNewCount: proposedNewPlaces.length,
    totalApprovedTarget: spots.length,
    topRatedTarget: spots.filter((s) => s.isTopRated).length,
    offbeatTarget: spots.filter((s) => s.isOffbeat).length,
    excludedCount: excluded.length,
    accommodationsCount: accommodations.length,
    sourcesCount: sources.length,
    cimsStagedTotal: cimsMappings.length,
    cimsPreserveExisting: cimsMappings.filter((m) => m.cimsAction === 'preserve_existing_cims').length,
    cimsReplaceCorrupted: cimsMappings.filter((m) => m.cimsAction === 'replace_corrupted_cims').length,
    cimsNewReady: cimsMappings.filter((m) => m.cimsAction === 'ready_verified_cims').length,
    proposedUpdatedPlaces
  };
}

async function upsertImageAndGetId(conn, m, assessor) {
  const safeDisplay = validateSafeHttpsUrl(m.displayUrl, `${m.spotSlug}.displayUrl`);
  const safeThumb = validateSafeHttpsUrl(m.thumbnailUrl || m.displayUrl, `${m.spotSlug}.thumbnailUrl`);
  const safeSource = validateSafeHttpsUrl(m.sourcePageUrl, `${m.spotSlug}.sourcePageUrl`);

  const assessed = assessor.assess(
    {
      title: m.wikimediaTitle || m.spotName,
      license: m.licenseName,
      license_name: m.licenseName,
      provider_name: 'wikimedia',
      photographer_name: m.photographerName || m.photographer,
      attribution_text: m.attributionText || m.attribution,
      state: 'West Bengal',
      district: 'Darjeeling',
      format: 'jpeg',
      width: m.width || 1280,
      height: m.height || 800,
      description: `${m.spotName} Darjeeling West Bengal`
    },
    { stateName: 'West Bengal', regionType: 'tourist_place', role: 'primary', landmarkKeywords: [m.spotName, 'Darjeeling'] }
  );
  if (!assessed.isEligible) {
    throw new Error(`AIQualityAssessor rejected ${m.spotSlug}: ${assessed.rejectionReason}`);
  }

  const [existingImg] = await conn.query('SELECT id FROM images WHERE display_url = ? LIMIT 1', [safeDisplay]);
  if (existingImg[0]?.id) return { imageId: existingImg[0].id, safeDisplay };

  const [insImg] = await conn.query(
    `INSERT INTO images (
      provider_name, provider_image_id, original_url, display_url, thumbnail_url,
      source_page_url, title, alt_text, photographer_name, license_name,
      attribution_text, width, height, state, district, status, review_status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'West Bengal', 'Darjeeling', 'verified', 'manual_approved')`,
    [
      'wikimedia',
      m.wikimediaTitle || m.spotName,
      safeDisplay,
      safeDisplay,
      safeThumb,
      safeSource,
      m.spotName,
      m.spotName,
      m.photographerName || m.photographer || 'Wikimedia Commons Contributor',
      m.licenseName || 'CC BY-SA 4.0',
      m.attributionText || m.attribution,
      m.width || null,
      m.height || null
    ]
  );
  return { imageId: insImg.insertId, safeDisplay };
}

export async function applyDarjeelingIntegration(conn, { dataDir = DATA_DIR, allowLiveExploreIndia = false } = {}) {
  const [[dbInfo]] = await conn.query('SELECT DATABASE() AS db');
  const dbName = dbInfo?.db || '';
  if (dbName === 'explore_india' && !allowLiveExploreIndia) {
    throw new Error('BLOCKED: explicit --confirm-target=explore_india required to modify live explore_india.');
  }

  const { spots, accommodations, sources, cimsMappings } = loadDatasets(dataDir);
  const srcById = new Map(sources.map((s) => [s.id, s]));
  const cimsBySourceId = new Map(cimsMappings.map((m) => [m.spotSourceId, m]));

  const [distRows] = await conn.query(
    "SELECT id, state_id FROM districts WHERE slug = 'darjeeling' LIMIT 1"
  );
  if (!distRows[0]) throw new Error("Target database does not contain 'darjeeling' district row.");
  const { id: districtId, state_id: stateId } = distRows[0];

  const assessor = new AIQualityAssessor();

  await conn.beginTransaction();
  try {
    // 1. Update Darjeeling district about_description cleanly
    await conn.query('UPDATE districts SET about_description = ? WHERE id = ?', [
      DARJEELING_DISTRICT_ABOUT,
      districtId
    ]);

    // 2. Idempotently upsert all 32 Accommodations
    const accIdMap = new Map();
    for (const acc of accommodations) {
      await conn.query(
        `INSERT INTO accommodations (
          source_id, state_id, district_id, zone_name, name, accommodation_type,
          operator_name, registration_info, address, pincode, phone, email,
          official_website, booking_url, google_maps_url, image_url, latitude, longitude, tariff_range,
          published_facilities_json, safety_evidence_json, verification_status, last_verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          latitude = VALUES(latitude),
          longitude = VALUES(longitude),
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
          acc.imageUrl || null, acc.latitude ?? null, acc.longitude ?? null, acc.tariffRange || null,
          JSON.stringify(acc.publishedFacilities || []),
          JSON.stringify({ note: acc.safetyEvidence || null, coordVerificationStatus: acc.coordVerificationStatus || null }),
          acc.verificationStatus === 'verified_operational' || acc.verificationStatus === 'operator_listed' || acc.verificationStatus === 'unverified'
            ? acc.verificationStatus
            : 'operator_listed',
          acc.lastVerifiedAt || null
        ]
      );
      const [[accRow]] = await conn.query('SELECT id FROM accommodations WHERE source_id = ? LIMIT 1', [acc.sourceId]);
      accIdMap.set(acc.sourceId, accRow.id);
    }

    // 3. Preserve existing IDs 20-24 & upsert new destinations
    let added = 0;
    let updated = 0;
    const placeIdBySource = new Map();

    for (let idx = 0; idx < spots.length; idx++) {
      const spot = spots[idx];
      if (spot.publicationStatus === 'rejected_merged' || spot.publicationStatus === 'pending_verification') continue;

      const [existingRows] = await conn.query(
        'SELECT id, image_url FROM tourist_places WHERE source_id = ? OR (district_id = ? AND slug = ?) LIMIT 1',
        [spot.sourceId, districtId, spot.slug]
      );
      const existing = existingRows[0];

      const cimsMeta = cimsBySourceId.get(spot.sourceId);
      const targetImageUrl =
        cimsMeta?.displayUrl && cimsMeta.displayUrl.length <= 500
          ? cimsMeta.displayUrl
          : CANONICAL_PLACEHOLDER;

      if (existing) {
        await conn.query(
          `UPDATE tourist_places SET
            source_id = ?,
            administrative_block = ?,
            nearest_town_village = ?,
            parent_place_slug = ?,
            name = ?,
            bengali_name = ?,
            alternative_names = ?,
            category = ?,
            secondary_categories = ?,
            location = ?,
            description = ?,
            about_text = ?,
            history_text = ?,
            cultural_natural_significance = ?,
            local_legends = ?,
            highlights = ?,
            things_to_do = ?,
            local_food_culture = ?,
            nearby_attractions_json = ?,
            best_time_to_visit = ?,
            badge = ?,
            is_popular = ?,
            is_offbeat = ?,
            is_top_rated = ?,
            latitude = ?,
            longitude = ?,
            map_query = ?,
            map_url = ?,
            map_verification_status = ?,
            directions_enabled = ?,
            physical_accessibility = ?,
            public_access_status = ?,
            travel_advisory_status = ?,
            publication_status = ?,
            decision_reason = ?,
            visitor_info_json = ?,
            transport_info_json = ?,
            accessibility_details_json = ?,
            safety_notes = ?,
            budget_info_json = ?,
            verification_metadata_json = ?,
            display_order = ?
          WHERE id = ?`,
          [
            spot.sourceId,
            spot.administrativeBlock || null,
            spot.nearestTownVillage || null,
            spot.parentPlaceSlug || null,
            spot.name,
            spot.bengaliName || null,
            JSON.stringify(spot.alternativeNames || []),
            spot.category,
            JSON.stringify(spot.secondaryCategories || []),
            spot.location || null,
            spot.description || null,
            spot.aboutText || null,
            spot.historyText || null,
            spot.culturalNaturalSignificance || null,
            spot.localLegends || null,
            spot.highlights || null,
            JSON.stringify(spot.thingsToDo || []),
            spot.localFoodCulture || null,
            JSON.stringify(spot.nearbyAttractions || []),
            spot.bestTimeToVisit || null,
            spot.badge || 'Attraction',
            spot.isPopular ? 1 : 0,
            spot.isOffbeat ? 1 : 0,
            spot.isTopRated ? 1 : 0,
            spot.latitude ?? null,
            spot.longitude ?? null,
            spot.mapQuery || null,
            spot.mapUrl || null,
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
            idx + 1,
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
            targetImageUrl,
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

      // Clean sync of accommodation links (preserving NULL distance_notes on unknown routes!)
      await conn.query('DELETE FROM tourist_place_accommodations WHERE place_id = ?', [placeId]);
      for (const dRow of spot.verifiedStayDistances || []) {
        const accId = accIdMap.get(dRow.accommodationId);
        if (!accId) continue;
        const isKnown = dRow.distanceMode !== 'unknown' && dRow.distanceKm != null;
        const distKm = isKnown ? dRow.distanceKm : null;
        const distNotes = isKnown
          ? dRow.distanceMode === 'local_same_locality'
            ? 'Located in immediate locality'
            : `~${Number(dRow.distanceKm).toFixed(1).replace(/\.0$/, '')} km by road`
          : null;
        await conn.query(
          `INSERT INTO tourist_place_accommodations (place_id, accommodation_id, distance_km, distance_notes)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE distance_km = VALUES(distance_km), distance_notes = VALUES(distance_notes)`,
          [placeId, accId, distKm, distNotes]
        );
      }

      // Clean sync of internal source citations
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
            JSON.stringify(['identity', 'geography_and_access']), src.limitations
          ]
        );
      }
    }

    // 4. Initial CIMS Image Integration (preserve 3, replace 2 corrupted, add 47 new)
    let cimsPreserved = 0;
    let cimsReplaced = 0;
    let cimsInserted = 0;

    for (const m of cimsMappings) {
      const placeId = placeIdBySource.get(m.spotSourceId);
      if (!placeId) continue;

      const [activeRows] = await conn.query(
        "SELECT ei.id, ei.image_id, i.display_url FROM entity_images ei JOIN images i ON ei.image_id = i.id WHERE ei.entity_type='tourist_place' AND ei.place_id=? AND ei.image_role='primary' AND ei.is_active=TRUE",
        [placeId]
      );

      if (m.cimsAction === 'preserve_existing_cims') {
        if (activeRows.length > 0) {
          cimsPreserved += 1;
          continue;
        }
      }

      const { imageId, safeDisplay } = await upsertImageAndGetId(conn, m, assessor);

      if (m.cimsAction === 'replace_corrupted_cims') {
        // Already replaced to target safeDisplay cleanly? (idempotency guard!)
        if (activeRows.length === 1 && activeRows[0].display_url === safeDisplay) {
          cimsPreserved += 1;
          continue;
        }

        const oldImageId = activeRows[0]?.image_id || null;
        if (activeRows.length > 0) {
          await conn.query(
            "UPDATE entity_images SET is_active = FALSE WHERE entity_type='tourist_place' AND place_id=? AND image_role='primary' AND is_active=TRUE",
            [placeId]
          );
        }

        await conn.query(
          `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
           VALUES ('tourist_place', ?, ?, ?, ?, 'primary', TRUE)`,
          [stateId, districtId, placeId, imageId]
        );
        await conn.query('UPDATE tourist_places SET image_url = ? WHERE id = ?', [safeDisplay, placeId]);

        await conn.query(
          `INSERT INTO image_replacement_history (entity_type, entity_id, old_image_id, new_image_id, reason, replaced_by)
           VALUES ('tourist_place', ?, ?, ?, ?, 'darjeeling_phase2_importer')`,
          [placeId, oldImageId, imageId, m.existingDbIssue || 'Replaced corrupted Darjeeling active primary image']
        );
        cimsReplaced += 1;
        continue;
      }

      // Standard new CIMS activation
      if (activeRows.length > 0) {
        cimsPreserved += 1;
        continue;
      }

      await conn.query(
        `INSERT INTO entity_images (entity_type, state_id, district_id, place_id, image_id, image_role, is_active)
         VALUES ('tourist_place', ?, ?, ?, ?, 'primary', TRUE)`,
        [stateId, districtId, placeId, imageId]
      );
      await conn.query('UPDATE tourist_places SET image_url = ? WHERE id = ?', [safeDisplay, placeId]);
      cimsInserted += 1;
    }

    await conn.commit();
    return {
      database: dbName,
      districtId,
      addedPlaces: added,
      updatedPlaces: updated,
      accommodationsUpserted: accommodations.length,
      cimsPreserved,
      cimsReplaced,
      cimsInserted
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
      const report = await analyzeDarjeelingDryRun(conn);
      console.log(JSON.stringify({ mode: 'DRY_RUN_READ_ONLY', ...report }, null, 2));
    } else {
      const res = await applyDarjeelingIntegration(conn, { allowLiveExploreIndia: allowLive });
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
