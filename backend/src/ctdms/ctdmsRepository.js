import crypto from 'node:crypto';
import { verifyConnectionDatabase } from './dbSafety.js';

function stableSortValue(val) {
  if (Array.isArray(val)) return val.map(stableSortValue);
  if (val && typeof val === 'object' && !(val instanceof Date)) {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      if (val[k] !== undefined) out[k] = stableSortValue(val[k]);
    }
    return out;
  }
  return val;
}

export function canonicalJson(val) {
  return JSON.stringify(stableSortValue(val ?? null));
}

export function parseDbJson(raw, fallback = null) {
  if (raw == null) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }
  return raw;
}

export function formatDbDate(val) {
  if (val == null) return null;
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val);
  return str.length >= 10 ? str.slice(0, 10) : str;
}

export function normalizeDecimal(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? Number(num.toFixed(7)) : null;
}

/**
 * Fetches full administrative context, district-scoped catalog state, and global collision maps
 * strictly via parameterized read queries after confirming isolated database binding.
 */
export async function fetchDistrictContext(conn, targetDb, stateSlug, districtSlug) {
  await verifyConnectionDatabase(conn, targetDb);

  const [stateRows] = await conn.query(
    'SELECT id, name, slug, region_type FROM states WHERE slug = ? LIMIT 1',
    [stateSlug]
  );
  const state = stateRows[0] || null;
  if (!state) {
    return { targetDb, state: null, district: null };
  }

  const [distRows] = await conn.query(
    'SELECT id, state_id, name, slug, about_description FROM districts WHERE state_id = ? AND slug = ? LIMIT 1',
    [state.id, districtSlug]
  );
  const district = distRows[0] || null;
  if (!district) {
    return { targetDb, state, district: null };
  }

  const [districtPlaces] = await conn.query(
    `SELECT
      id, source_id, state_id, district_id, administrative_block, name, bengali_name,
      alternative_names, slug, category, secondary_categories, location, nearest_town_village,
      parent_place_slug, description, about_text, history_text, cultural_natural_significance,
      local_legends, image_url, map_query, map_url, latitude, longitude, map_verification_status,
      google_place_id, directions_enabled, physical_accessibility, public_access_status,
      travel_advisory_status, publication_status, decision_reason, highlights, things_to_do,
      local_food_culture, nearby_attractions_json, best_time_to_visit, visitor_info_json,
      transport_info_json, accessibility_details_json, safety_notes, budget_info_json,
      verification_metadata_json, badge, is_popular, is_offbeat, is_top_rated, rating_value,
      rating_scale, rating_source, rating_review_count, rating_last_checked, display_order
    FROM tourist_places
    WHERE district_id = ?
    ORDER BY id ASC`,
    [district.id]
  );

  const [allPlaceIdentities] = await conn.query(
    'SELECT id, source_id, state_id, district_id, slug, name FROM tourist_places ORDER BY id ASC'
  );

  const [districtAccommodations] = await conn.query(
    `SELECT
      id, source_id, state_id, district_id, zone_name, name, accommodation_type,
      operator_name, registration_info, address, pincode, phone, email, official_website,
      booking_url, google_maps_url, image_url, latitude, longitude, rating_value, rating_source,
      review_count, tariff_range, published_facilities_json, safety_evidence_json,
      verification_status, last_verified_at
    FROM accommodations
    WHERE district_id = ?
    ORDER BY id ASC`,
    [district.id]
  );

  const [allAccIdentities] = await conn.query(
    'SELECT id, source_id, district_id, name FROM accommodations ORDER BY id ASC'
  );

  const placeIds = districtPlaces.map((p) => p.id);
  let stayLinks = [];
  let placeSources = [];
  let entityImages = [];

  if (placeIds.length > 0) {
    const placeholders = placeIds.map(() => '?').join(', ');
    [stayLinks] = await conn.query(
      `SELECT tpa.id, tpa.place_id, tpa.accommodation_id, a.source_id AS accommodation_source_id, tpa.distance_km, tpa.distance_notes
       FROM tourist_place_accommodations tpa
       JOIN accommodations a ON a.id = tpa.accommodation_id
       WHERE tpa.place_id IN (${placeholders})
       ORDER BY tpa.place_id ASC, a.source_id ASC`,
      placeIds
    );
    [placeSources] = await conn.query(
      `SELECT id, place_id, source_title, source_url, publisher, source_type, publication_date,
              accessed_at, last_verified_at, supported_fields_json, limitations
       FROM tourist_place_sources
       WHERE place_id IN (${placeholders})
       ORDER BY place_id ASC, id ASC`,
      placeIds
    );
    [entityImages] = await conn.query(
      `SELECT ei.id AS entity_image_id, ei.entity_type, ei.place_id, ei.image_role, ei.is_active,
              i.id AS image_id, i.provider_name, i.provider_image_id, i.original_url, i.display_url, i.status
       FROM entity_images ei
       JOIN images i ON i.id = ei.image_id
       WHERE ei.entity_type = 'tourist_place' AND ei.place_id IN (${placeholders})
       ORDER BY ei.place_id ASC, ei.id ASC`,
      placeIds
    );
  }

  return {
    targetDb,
    state,
    district,
    districtPlaces,
    allPlaceIdentities,
    districtAccommodations,
    allAccIdentities,
    stayLinks,
    placeSources,
    entityImages
  };
}

/**
 * Computes a deterministic baseline fingerprint covering district rows, child tables,
 * and total table counts (catching both targeted district writes and zero-write verification checks).
 */
export async function computeDatabaseFingerprint(conn, targetDb, districtId) {
  await verifyConnectionDatabase(conn, targetDb);

  const [[globalCounts]] = await conn.query(
    `SELECT
      (SELECT COUNT(*) FROM states) AS states,
      (SELECT COUNT(*) FROM districts) AS districts,
      (SELECT COUNT(*) FROM tourist_places) AS tourist_places,
      (SELECT COUNT(*) FROM accommodations) AS accommodations,
      (SELECT COUNT(*) FROM tourist_place_accommodations) AS tourist_place_accommodations,
      (SELECT COUNT(*) FROM tourist_place_sources) AS tourist_place_sources,
      (SELECT COUNT(*) FROM images) AS images,
      (SELECT COUNT(*) FROM entity_images) AS entity_images,
      (SELECT COUNT(*) FROM image_jobs) AS image_jobs,
      (SELECT COALESCE(MAX(updated_at), '') FROM tourist_places) AS max_place_updated,
      (SELECT COALESCE(MAX(updated_at), '') FROM accommodations) AS max_acc_updated`
  );

  let districtDigest = 'none';
  if (Number.isInteger(districtId)) {
    const [dRow] = await conn.query('SELECT id, about_description FROM districts WHERE id = ?', [districtId]);
    const [pRows] = await conn.query(
      `SELECT id, source_id, state_id, district_id, administrative_block, name, bengali_name,
              alternative_names, slug, category, secondary_categories, location, nearest_town_village,
              parent_place_slug, description, about_text, history_text, cultural_natural_significance,
              local_legends, image_url, map_query, map_url, latitude, longitude, map_verification_status,
              google_place_id, directions_enabled, physical_accessibility, public_access_status,
              travel_advisory_status, publication_status, decision_reason, highlights, things_to_do,
              local_food_culture, nearby_attractions_json, best_time_to_visit, visitor_info_json,
              transport_info_json, accessibility_details_json, safety_notes, budget_info_json,
              verification_metadata_json, badge, is_popular, is_offbeat, is_top_rated, rating_value,
              rating_scale, rating_source, rating_review_count, rating_last_checked, display_order
       FROM tourist_places WHERE district_id = ? ORDER BY id ASC`,
      [districtId]
    );
    const [aRows] = await conn.query(
      `SELECT id, source_id, state_id, district_id, zone_name, name, accommodation_type,
              operator_name, registration_info, address, pincode, phone, email, official_website,
              booking_url, google_maps_url, image_url, latitude, longitude, tariff_range,
              published_facilities_json, safety_evidence_json, verification_status, last_verified_at
       FROM accommodations WHERE district_id = ? ORDER BY id ASC`,
      [districtId]
    );
    const [lRows] = await conn.query(
      `SELECT tpa.place_id, tpa.accommodation_id, tpa.distance_km, tpa.distance_notes
       FROM tourist_place_accommodations tpa
       JOIN tourist_places p ON p.id = tpa.place_id
       WHERE p.district_id = ? ORDER BY tpa.place_id ASC, tpa.accommodation_id ASC`,
      [districtId]
    );
    const [sRows] = await conn.query(
      `SELECT tps.place_id, tps.source_title, tps.source_url, tps.last_verified_at
       FROM tourist_place_sources tps
       JOIN tourist_places p ON p.id = tps.place_id
       WHERE p.district_id = ? ORDER BY tps.place_id ASC, tps.source_title ASC`,
      [districtId]
    );
    const payload = canonicalJson({ dRow, pRows, aRows, lRows, sRows });
    districtDigest = crypto.createHash('sha256').update(payload).digest('hex');
  }

  const globalHash = crypto
    .createHash('sha256')
    .update(canonicalJson({ ...globalCounts, districtDigest }))
    .digest('hex');

  return {
    targetDb,
    districtId: districtId || null,
    globalCounts: {
      states: Number(globalCounts.states),
      districts: Number(globalCounts.districts),
      tourist_places: Number(globalCounts.tourist_places),
      accommodations: Number(globalCounts.accommodations),
      tourist_place_accommodations: Number(globalCounts.tourist_place_accommodations),
      tourist_place_sources: Number(globalCounts.tourist_place_sources),
      images: Number(globalCounts.images),
      entity_images: Number(globalCounts.entity_images),
      image_jobs: Number(globalCounts.image_jobs)
    },
    districtDigest,
    fingerprintSha256: globalHash
  };
}

export default {
  canonicalJson,
  parseDbJson,
  formatDbDate,
  normalizeDecimal,
  fetchDistrictContext,
  computeDatabaseFingerprint
};
