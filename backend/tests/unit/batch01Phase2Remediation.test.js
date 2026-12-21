import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateDryRunPlan, computePreservationPreimageDigest } from '../../src/ctdms/dryRunPlanner.js';
import { applyApprovedPlan } from '../../src/ctdms/transactionalApplier.js';
import {
  buildRollbackArtifact,
  executeScopedRollback
} from '../../src/ctdms/rollbackGenerator.js';
import { reconcileManifestWithDb } from '../../src/ctdms/reconciliationEngine.js';
import { loadManifest } from '../../src/ctdms/manifestLoader.js';
import { computeDatabaseFingerprint } from '../../src/ctdms/ctdmsRepository.js';

const tmpDirs = [];
function makeTmpDir(prefix = 'ctdms-p2-rem-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

/**
 * Pure offline in-memory InnoDB-like relational simulator (zero external MySQL connection)
 * supporting BEGIN/COMMIT/ROLLBACK, GET_LOCK/RELEASE_LOCK, ON DELETE CASCADE,
 * and all SQL queries used by ctdmsRepository / transactionalApplier / rollbackGenerator.
 */
function createOfflineMemoryConn({
  dbName = 'explore_india_offline_phase2_test',
  states = [{ id: 28, name: 'West Bengal', slug: 'west-bengal', region_type: 'state' }],
  districts = [
    { id: 11, state_id: 28, name: 'Kalimpong', slug: 'kalimpong', about_description: null },
    { id: 6, state_id: 28, name: 'Darjeeling', slug: 'darjeeling', about_description: 'Darjeeling Hills' }
  ],
  tourist_places = [],
  accommodations = [],
  tourist_place_accommodations = [],
  tourist_place_sources = [],
  entity_images = [],
  images = [],
  image_jobs = [],
  failCommitOnce = false,
  failOnQueryPattern = null
} = {}) {
  let state = {
    states: structuredClone(states),
    districts: structuredClone(districts),
    tourist_places: structuredClone(tourist_places),
    accommodations: structuredClone(accommodations),
    tourist_place_accommodations: structuredClone(tourist_place_accommodations),
    tourist_place_sources: structuredClone(tourist_place_sources),
    entity_images: structuredClone(entity_images),
    images: structuredClone(images),
    image_jobs: structuredClone(image_jobs)
  };
  let nextPlaceId = Math.max(100, ...state.tourist_places.map((p) => p.id)) + 1;
  let nextAccId = Math.max(200, ...state.accommodations.map((a) => a.id)) + 1;
  let nextLinkId = Math.max(500, ...state.tourist_place_accommodations.map((l) => l.id)) + 1;
  let nextSrcId = Math.max(600, ...state.tourist_place_sources.map((s) => s.id)) + 1;

  let txBackup = null;
  const locks = new Set();
  const forUpdateQueries = [];
  let commitShouldFail = failCommitOnce;

  const normalizeSql = (sql) => String(sql).replace(/\s+/g, ' ').trim();

  const PLACE_ORDER = [
    'source_id', 'state_id', 'district_id', 'administrative_block', 'name', 'bengali_name',
    'alternative_names', 'slug', 'category', 'secondary_categories', 'location',
    'nearest_town_village', 'parent_place_slug', 'description', 'about_text', 'history_text',
    'cultural_natural_significance', 'local_legends', 'image_url', 'map_query', 'map_url',
    'latitude', 'longitude', 'map_verification_status', 'google_place_id', 'directions_enabled',
    'physical_accessibility', 'public_access_status', 'travel_advisory_status',
    'publication_status', 'decision_reason', 'highlights', 'things_to_do', 'local_food_culture',
    'nearby_attractions_json', 'best_time_to_visit', 'visitor_info_json', 'transport_info_json',
    'accessibility_details_json', 'safety_notes', 'budget_info_json', 'verification_metadata_json',
    'badge', 'is_popular', 'is_offbeat', 'is_top_rated', 'rating_value', 'rating_scale',
    'rating_source', 'rating_review_count', 'rating_last_checked', 'display_order'
  ];

  const ACC_ORDER = [
    'source_id', 'state_id', 'district_id', 'zone_name', 'name', 'accommodation_type',
    'operator_name', 'registration_info', 'address', 'pincode', 'phone', 'email',
    'official_website', 'booking_url', 'google_maps_url', 'image_url', 'latitude', 'longitude',
    'tariff_range', 'published_facilities_json', 'safety_evidence_json', 'verification_status',
    'last_verified_at'
  ];

  const cloneAll = (s) => structuredClone(s);

  return {
    snapshotState() {
      return cloneAll(state);
    },
    getForUpdateQueries() {
      return [...forUpdateQueries];
    },
    async beginTransaction() {
      txBackup = {
        state: cloneAll(state),
        nextPlaceId,
        nextAccId,
        nextLinkId,
        nextSrcId
      };
    },
    async commit() {
      if (commitShouldFail) {
        commitShouldFail = false;
        const err = new Error('Lost connection to MySQL server during commit');
        err.code = 'PROTOCOL_CONNECTION_LOST';
        throw err;
      }
      txBackup = null;
    },
    async rollback() {
      if (txBackup) {
        state = txBackup.state;
        nextPlaceId = txBackup.nextPlaceId;
        nextAccId = txBackup.nextAccId;
        nextLinkId = txBackup.nextLinkId;
        nextSrcId = txBackup.nextSrcId;
        txBackup = null;
      }
    },
    async query(rawSql, params = []) {
      const normalized = normalizeSql(rawSql);
      if (/\bFOR\s+UPDATE$/i.test(normalized)) {
        forUpdateQueries.push(normalized);
      }
      const sql = normalized.replace(/\s+FOR\s+UPDATE$/i, '');
      if (failOnQueryPattern && failOnQueryPattern(sql, params)) {
        throw new Error(`SIMULATED_SQL_FAILURE: ${sql}`);
      }

      if (sql === 'SELECT DATABASE() AS db') {
        return [[{ db: dbName }]];
      }
      if (sql.startsWith('SELECT GET_LOCK(')) {
        locks.add(params[0]);
        return [[{ got_lock: 1 }]];
      }
      if (sql.startsWith('SELECT RELEASE_LOCK(')) {
        locks.delete(params[0]);
        return [[{ released: 1 }]];
      }
      if (sql.startsWith("SHOW TABLES LIKE 'cache_invalidation_outbox'")) {
        return [[]];
      }
      if (sql.startsWith('SELECT id, name, slug, region_type FROM states WHERE slug = ?')) {
        return [state.states.filter((s) => s.slug === params[0]).slice(0, 1)];
      }
      if (sql.startsWith('SELECT id, state_id, name, slug, about_description FROM districts WHERE state_id = ? AND slug = ?')) {
        return [state.districts.filter((d) => d.state_id === params[0] && d.slug === params[1]).slice(0, 1)];
      }
      if (sql.startsWith('SELECT * FROM districts WHERE id = ?')) {
        return [state.districts.filter((d) => d.id === params[0])];
      }
      if (sql.startsWith('SELECT id, about_description FROM districts WHERE id = ?')) {
        return [state.districts.filter((d) => d.id === params[0]).map((d) => ({ id: d.id, about_description: d.about_description }))];
      }
      if (sql.startsWith('SELECT s.id AS state_id, s.slug AS state_slug FROM districts d JOIN states s')) {
        const d = state.districts.find((x) => x.id === params[0]);
        const s = d ? state.states.find((x) => x.id === d.state_id) : null;
        return [s ? [{ state_id: s.id, state_slug: s.slug }] : []];
      }
      if (sql === 'UPDATE districts SET about_description = ? WHERE id = ?') {
        const d = state.districts.find((x) => x.id === params[1]);
        if (d) d.about_description = params[0];
        return [{ affectedRows: d ? 1 : 0 }];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM tourist_places WHERE district_id = ?')) {
        return [state.tourist_places.filter((p) => p.district_id === params[0]).sort((a, b) => a.id - b.id)];
      }
      if (sql === 'SELECT id, source_id, state_id, district_id, slug, name FROM tourist_places ORDER BY id ASC') {
        return [state.tourist_places.map((p) => ({
          id: p.id, source_id: p.source_id, state_id: p.state_id, district_id: p.district_id, slug: p.slug, name: p.name
        })).sort((a, b) => a.id - b.id)];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM tourist_places WHERE id IN (')) {
        const set = new Set(params);
        return [state.tourist_places.filter((p) => set.has(p.id)).sort((a, b) => a.id - b.id)];
      }
      if (sql.startsWith('SELECT * FROM tourist_places WHERE id = ?')) {
        return [state.tourist_places.filter((p) => p.id === params[0])];
      }
      if (sql.startsWith('SELECT name, publication_status, badge, is_popular, is_top_rated, is_offbeat FROM tourist_places WHERE id = ?') ||
          sql.startsWith('SELECT name, publication_status, is_top_rated FROM tourist_places WHERE id = ?')) {
        return [state.tourist_places.filter((p) => p.id === params[0])];
      }
      if (sql.startsWith('SELECT * FROM accommodations WHERE id = ?')) {
        return [state.accommodations.filter((a) => a.id === params[0])];
      }
      if (sql.startsWith('SELECT name, verification_status FROM accommodations WHERE id = ?')) {
        return [state.accommodations.filter((a) => a.id === params[0])];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM accommodations WHERE district_id = ?')) {
        return [state.accommodations.filter((a) => a.district_id === params[0]).sort((a, b) => a.id - b.id)];
      }
      if (sql === 'SELECT id, source_id, district_id, name FROM accommodations ORDER BY id ASC') {
        return [state.accommodations.map((a) => ({
          id: a.id, source_id: a.source_id, district_id: a.district_id, name: a.name
        })).sort((a, b) => a.id - b.id)];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM accommodations WHERE id IN (')) {
        const set = new Set(params);
        return [state.accommodations.filter((a) => set.has(a.id)).sort((a, b) => a.id - b.id)];
      }
      if (sql === 'SELECT COUNT(*) AS cnt FROM tourist_place_accommodations WHERE place_id = ?') {
        return [[{ cnt: state.tourist_place_accommodations.filter((l) => l.place_id === params[0]).length }]];
      }
      if (sql.includes('FROM tourist_place_accommodations tpa JOIN accommodations a ON a.id = tpa.accommodation_id WHERE tpa.place_id = ?')) {
        return [state.tourist_place_accommodations
          .filter((l) => l.place_id === params[0])
          .map((l) => ({
            accommodation_source_id: state.accommodations.find((a) => a.id === l.accommodation_id)?.source_id || null,
            distance_km: l.distance_km,
            distance_notes: l.distance_notes
          }))
          .sort((a, b) => String(a.accommodation_source_id).localeCompare(String(b.accommodation_source_id)))];
      }
      if (sql.includes('FROM tourist_place_accommodations tpa JOIN accommodations a ON a.id = tpa.accommodation_id WHERE tpa.place_id IN')) {
        const set = new Set(params);
        return [state.tourist_place_accommodations
          .filter((l) => set.has(l.place_id))
          .map((l) => ({
            ...l,
            accommodation_source_id: state.accommodations.find((a) => a.id === l.accommodation_id)?.source_id || null
          }))
          .sort((a, b) => a.place_id - b.place_id || String(a.accommodation_source_id).localeCompare(String(b.accommodation_source_id)))];
      }
      if (sql.startsWith('SELECT id FROM tourist_place_accommodations WHERE place_id = ?')) {
        return [state.tourist_place_accommodations.filter((l) => l.place_id === params[0]).map((l) => ({ id: l.id }))];
      }
      if (sql.startsWith('SELECT accommodation_id, distance_km, distance_notes FROM tourist_place_accommodations WHERE place_id = ?')) {
        return [state.tourist_place_accommodations
          .filter((l) => l.place_id === params[0])
          .map((l) => ({ accommodation_id: l.accommodation_id, distance_km: l.distance_km, distance_notes: l.distance_notes }))
          .sort((a, b) => a.accommodation_id - b.accommodation_id)];
      }
      if (sql.startsWith('SELECT id FROM tourist_place_sources WHERE place_id = ?')) {
        return [state.tourist_place_sources.filter((s) => s.place_id === params[0]).map((s) => ({ id: s.id }))];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM tourist_place_accommodations WHERE place_id IN (')) {
        const set = new Set(params);
        return [state.tourist_place_accommodations.filter((l) => set.has(l.place_id)).sort((a, b) => a.id - b.id)];
      }
      if (sql.includes('FROM tourist_place_accommodations tpa JOIN tourist_places p ON p.id = tpa.place_id WHERE p.district_id = ?')) {
        const pIds = new Set(state.tourist_places.filter((p) => p.district_id === params[0]).map((p) => p.id));
        return [state.tourist_place_accommodations
          .filter((l) => pIds.has(l.place_id))
          .map((l) => ({
            place_id: l.place_id,
            accommodation_id: l.accommodation_id,
            distance_km: l.distance_km ?? null,
            distance_notes: l.distance_notes ?? null
          }))
          .sort((a, b) => a.place_id - b.place_id || a.accommodation_id - b.accommodation_id)];
      }
      if (sql === 'SELECT COUNT(*) AS cnt FROM tourist_place_sources WHERE place_id = ?') {
        return [[{ cnt: state.tourist_place_sources.filter((s) => s.place_id === params[0]).length }]];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM tourist_place_sources WHERE place_id = ?')) {
        return [state.tourist_place_sources
          .filter((s) => s.place_id === params[0])
          .sort((a, b) => `${a.source_title}|${a.source_url}`.localeCompare(`${b.source_title}|${b.source_url}`))];
      }
      if (sql.startsWith('SELECT ') && sql.includes('FROM tourist_place_sources WHERE place_id IN (')) {
        const set = new Set(params);
        return [state.tourist_place_sources.filter((s) => set.has(s.place_id)).sort((a, b) => a.place_id - b.place_id || a.id - b.id)];
      }
      if (sql.includes('FROM tourist_place_sources tps JOIN tourist_places p ON p.id = tps.place_id WHERE p.district_id = ?')) {
        const pIds = new Set(state.tourist_places.filter((p) => p.district_id === params[0]).map((p) => p.id));
        return [state.tourist_place_sources
          .filter((s) => pIds.has(s.place_id))
          .map((s) => ({
            place_id: s.place_id,
            source_title: s.source_title,
            source_url: s.source_url ?? null,
            last_verified_at: s.last_verified_at ?? null
          }))
          .sort((a, b) => a.place_id - b.place_id || String(a.source_title).localeCompare(String(b.source_title)))];
      }
      if (sql.includes('FROM entity_images ei JOIN images i')) {
        const set = new Set(params);
        return [state.entity_images.filter((e) => set.has(e.place_id))];
      }
      if (sql.includes("FROM entity_images WHERE entity_type = 'tourist_place' AND place_id IN")) {
        const set = new Set(params);
        return [state.entity_images.filter((e) => set.has(e.place_id))];
      }
      if (sql.includes('AS states,') && sql.includes('AS districts,')) {
        return [[{
          states: state.states.length,
          districts: state.districts.length,
          tourist_places: state.tourist_places.length,
          accommodations: state.accommodations.length,
          tourist_place_accommodations: state.tourist_place_accommodations.length,
          tourist_place_sources: state.tourist_place_sources.length,
          images: state.images.length,
          entity_images: state.entity_images.length,
          image_jobs: state.image_jobs.length,
          max_place_updated: '2026-12-21',
          max_acc_updated: '2026-12-21'
        }]];
      }
      if (sql.includes('AS null_fks,') && sql.includes('AS mismatch_states')) {
        const dist = state.districts.find((d) => d.id === params[0]);
        const places = state.tourist_places.filter((p) => p.district_id === params[0]);
        return [[{
          null_fks: places.filter((p) => p.state_id == null || p.district_id == null).length,
          mismatch_states: dist ? places.filter((p) => p.state_id !== dist.state_id).length : 0
        }]];
      }
      if (sql.startsWith('INSERT INTO accommodations (')) {
        const row = { id: nextAccId++, updated_at: '2026-12-21' };
        ACC_ORDER.forEach((col, i) => { row[col] = params[i]; });
        state.accommodations.push(row);
        return [{ insertId: row.id, affectedRows: 1 }];
      }
      if (sql.startsWith('UPDATE accommodations SET ')) {
        const setPart = sql.slice('UPDATE accommodations SET '.length, sql.indexOf(' WHERE id = ?'));
        const cols = setPart.split(',').map((s) => s.replace('= ?', '').trim());
        const id = params[params.length - 1];
        const row = state.accommodations.find((a) => a.id === id);
        if (row) cols.forEach((c, i) => { row[c] = params[i]; });
        return [{ affectedRows: row ? 1 : 0 }];
      }
      if (sql.startsWith('DELETE FROM accommodations WHERE id = ?')) {
        const before = state.accommodations.length;
        state.accommodations = state.accommodations.filter((a) => a.id !== params[0]);
        return [{ affectedRows: before - state.accommodations.length }];
      }
      if (sql.startsWith('INSERT INTO tourist_places (')) {
        const row = { id: nextPlaceId++, updated_at: '2026-12-21' };
        PLACE_ORDER.forEach((col, i) => { row[col] = params[i]; });
        state.tourist_places.push(row);
        return [{ insertId: row.id, affectedRows: 1 }];
      }
      if (sql.startsWith('UPDATE tourist_places SET ')) {
        const setPart = sql.slice('UPDATE tourist_places SET '.length, sql.indexOf(' WHERE id = ?'));
        const cols = setPart.split(',').map((s) => s.replace('= ?', '').trim());
        const id = params[params.length - 1];
        const row = state.tourist_places.find((p) => p.id === id);
        if (row) cols.forEach((c, i) => { row[c] = params[i]; });
        return [{ affectedRows: row ? 1 : 0 }];
      }
      if (sql.startsWith('DELETE FROM tourist_places WHERE id = ?')) {
        const before = state.tourist_places.length;
        state.tourist_places = state.tourist_places.filter((p) => p.id !== params[0]);
        // Mirror InnoDB ON DELETE CASCADE for child rows
        state.tourist_place_accommodations = state.tourist_place_accommodations.filter((l) => l.place_id !== params[0]);
        state.tourist_place_sources = state.tourist_place_sources.filter((s) => s.place_id !== params[0]);
        return [{ affectedRows: before - state.tourist_places.length }];
      }
      if (sql.startsWith('DELETE FROM tourist_place_accommodations WHERE place_id = ?')) {
        const before = state.tourist_place_accommodations.length;
        state.tourist_place_accommodations = state.tourist_place_accommodations.filter((l) => l.place_id !== params[0]);
        return [{ affectedRows: before - state.tourist_place_accommodations.length }];
      }
      if (sql.startsWith('INSERT INTO tourist_place_accommodations (id,')) {
        const row = {
          id: params[0],
          place_id: params[1],
          accommodation_id: params[2],
          distance_km: params[3],
          distance_notes: params[4]
        };
        if (params[0] >= nextLinkId) nextLinkId = params[0] + 1;
        state.tourist_place_accommodations.push(row);
        return [{ insertId: row.id, affectedRows: 1 }];
      }
      if (sql.startsWith('INSERT INTO tourist_place_accommodations')) {
        const row = {
          id: nextLinkId++,
          place_id: params[0],
          accommodation_id: params[1],
          distance_km: params[2],
          distance_notes: params[3]
        };
        state.tourist_place_accommodations.push(row);
        return [{ insertId: row.id, affectedRows: 1 }];
      }
      if (sql.startsWith('DELETE FROM tourist_place_sources WHERE place_id = ?')) {
        const before = state.tourist_place_sources.length;
        state.tourist_place_sources = state.tourist_place_sources.filter((s) => s.place_id !== params[0]);
        return [{ affectedRows: before - state.tourist_place_sources.length }];
      }
      if (sql.startsWith('INSERT INTO tourist_place_sources (id,')) {
        const row = {
          id: params[0],
          place_id: params[1],
          source_title: params[2],
          source_url: params[3],
          publisher: params[4],
          source_type: params[5],
          publication_date: params[6],
          accessed_at: params[7],
          last_verified_at: params[8],
          supported_fields_json: params[9],
          limitations: params[10]
        };
        if (params[0] >= nextSrcId) nextSrcId = params[0] + 1;
        state.tourist_place_sources.push(row);
        return [{ insertId: row.id, affectedRows: 1 }];
      }
      if (sql.startsWith('INSERT INTO tourist_place_sources')) {
        const row = {
          id: nextSrcId++,
          place_id: params[0],
          source_title: params[1],
          source_url: params[2],
          publisher: params[3],
          source_type: params[4],
          publication_date: params[5],
          accessed_at: params[6],
          last_verified_at: params[7],
          supported_fields_json: params[8],
          limitations: params[9]
        };
        state.tourist_place_sources.push(row);
        return [{ insertId: row.id, affectedRows: 1 }];
      }
      throw new Error(`UNHANDLED_OFFLINE_SQL: ${sql}`);
    }
  };
}

function makePlaceRow(overrides = {}) {
  return {
    id: 41,
    source_id: 'west-bengal-kalimpong-deolo-hill',
    state_id: 28,
    district_id: 11,
    administrative_block: 'Kalimpong I',
    name: 'Deolo Hill',
    bengali_name: 'দেওলো পাহাড়',
    alternative_names: JSON.stringify(['Deolo Park']),
    slug: 'deolo-hill',
    category: 'Hilltop Park & Viewpoint',
    secondary_categories: JSON.stringify(['Viewpoint']),
    location: 'Kalimpong Ridge',
    nearest_town_village: 'Kalimpong',
    parent_place_slug: null,
    description: 'Panoramic summit above Kalimpong.',
    about_text: 'Existing about text from DB.',
    history_text: 'Historic water reservoir summit.',
    cultural_natural_significance: 'Major hill crest.',
    local_legends: null,
    image_url: '/uploads/deolo-verified.jpg',
    map_query: 'Deolo Hill, Kalimpong',
    map_url: 'https://www.google.com/maps?q=27.08876,88.502641',
    latitude: 27.08876,
    longitude: 88.502641,
    map_verification_status: 'verified_pin',
    google_place_id: 'ChIJ_EXISTING_PLACE_ID',
    directions_enabled: 1,
    physical_accessibility: 'moderate',
    public_access_status: 'open',
    travel_advisory_status: 'none_identified',
    publication_status: 'publishable',
    decision_reason: 'Verified.',
    highlights: 'Kanchenjunga views',
    things_to_do: JSON.stringify(['Sunrise view']),
    local_food_culture: 'Momos',
    nearby_attractions_json: JSON.stringify(['morgan-house']),
    best_time_to_visit: 'October to May',
    visitor_info_json: JSON.stringify({ entryFeeStatus: 'confirmed_free' }),
    transport_info_json: JSON.stringify({ lastMileRoute: '8 km from town' }),
    accessibility_details_json: JSON.stringify({ roadAccess: 'Paved' }),
    safety_notes: null,
    budget_info_json: JSON.stringify({ note: 'Budget Rs 200' }),
    verification_metadata_json: JSON.stringify({ verifiedAt: '2026-12-09' }),
    badge: 'Top Rated',
    is_popular: 1,
    is_offbeat: 0,
    is_top_rated: 1,
    rating_value: null,
    rating_scale: null,
    rating_source: null,
    rating_review_count: null,
    rating_last_checked: null,
    display_order: 1,
    ...overrides
  };
}

function makeAccRow(overrides = {}) {
  return {
    id: 201,
    source_id: 'acc-kal-deolo',
    state_id: 28,
    district_id: 11,
    zone_name: 'Deolo',
    name: 'Deolo Lodge',
    accommodation_type: 'Lodge',
    operator_name: null,
    registration_info: null,
    address: null,
    pincode: null,
    phone: null,
    email: null,
    official_website: null,
    booking_url: null,
    google_maps_url: null,
    image_url: null,
    latitude: null,
    longitude: null,
    tariff_range: null,
    published_facilities_json: '[]',
    safety_evidence_json: JSON.stringify({ coordVerificationStatus: null, note: null }),
    verification_status: 'verified_operational',
    last_verified_at: '2026-12-21',
    ...overrides
  };
}

function makeSpotPayload(overrides = {}) {
  return {
    sourceId: 'west-bengal-kalimpong-deolo-hill',
    stateSlug: 'west-bengal',
    districtSlug: 'kalimpong',
    existingDbPlaceId: 41,
    name: 'Deolo Hill',
    bengaliName: 'দেওলো পাহাড়',
    alternativeNames: ['Deolo Park'],
    slug: 'deolo-hill',
    administrativeBlock: 'Kalimpong I',
    category: 'Hilltop Park & Viewpoint',
    secondaryCategories: ['Viewpoint'],
    location: 'Kalimpong Ridge',
    nearestTownVillage: 'Kalimpong',
    description: 'Panoramic summit above Kalimpong.',
    aboutText: 'Existing about text from DB.',
    historyText: 'Historic water reservoir summit.',
    culturalNaturalSignificance: 'Major hill crest.',
    localLegends: null,
    mapQuery: 'Deolo Hill, Kalimpong',
    mapUrl: 'https://www.google.com/maps?q=27.08876,88.502641',
    latitude: 27.08876,
    longitude: 88.502641,
    mapVerificationStatus: 'verified_pin',
    googlePlaceId: 'ChIJ_EXISTING_PLACE_ID',
    directionsEnabled: true,
    physicalAccessibility: 'moderate',
    publicAccessStatus: 'open',
    travelAdvisoryStatus: 'none_identified',
    publicationStatus: 'publishable',
    decisionReason: 'Verified.',
    highlights: 'Kanchenjunga views',
    thingsToDo: ['Sunrise view'],
    localFoodCulture: 'Momos',
    nearbyAttractions: ['morgan-house'],
    bestTimeToVisit: 'October to May',
    visitorInfo: { entryFeeStatus: 'confirmed_free' },
    transportInfo: '8 km from town',
    accessibilityDetails: { roadAccess: 'Paved' },
    safetyNotes: null,
    budgetInfo: { note: 'Budget Rs 200' },
    verificationMetadata: { verifiedAt: '2026-12-09' },
    badge: 'Top Rated',
    isPopular: true,
    isOffbeat: false,
    isTopRated: true,
    ratingValue: null,
    accommodationIds: [],
    sourceIds: [],
    ...overrides
  };
}

function writeManifestFixture(dir, {
  destinations = [makeSpotPayload()],
  accommodations = [{
    sourceId: 'acc-kal-deolo',
    stateSlug: 'west-bengal',
    districtSlug: 'kalimpong',
    zoneName: 'Deolo',
    name: 'Deolo Lodge',
    accommodationType: 'Lodge',
    imageUrl: null,
    verificationStatus: 'verified_operational',
    lastVerifiedAt: '2026-12-21'
  }],
  distances = [],
  sources = [{
    id: 'src-kal-1',
    title: 'Kalimpong Official',
    url: 'https://kalimpong.gov.in/',
    publisher: 'NIC',
    sourceType: 'official_government',
    accessedAt: '2026-12-21'
  }],
  legacyReconciliation = [{ sourceId: 'west-bengal-kalimpong-deolo-hill', existingDbPlaceId: 41, preserveCoreIdentity: true }],
  policyFlags = {}
} = {}) {
  fs.writeFileSync(path.join(dir, 'dest.json'), JSON.stringify(destinations, null, 2));
  fs.writeFileSync(path.join(dir, 'acc.json'), JSON.stringify(accommodations, null, 2));
  fs.writeFileSync(path.join(dir, 'dist.json'), JSON.stringify(distances, null, 2));
  fs.writeFileSync(path.join(dir, 'img.json'), JSON.stringify([], null, 2));
  fs.writeFileSync(path.join(dir, 'src.json'), JSON.stringify(sources, null, 2));
  fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify({ specialBoundaryResolutions: [] }, null, 2));
  const mp = path.join(dir, 'manifest.json');
  fs.writeFileSync(mp, JSON.stringify({
    manifestVersion: '1.0.0',
    stateSlug: 'west-bengal',
    districtSlug: 'kalimpong',
    districtIdExpected: 11,
    districtAbout: null,
    inputs: {
      destinations: './dest.json',
      accommodations: './acc.json',
      distances: './dist.json',
      imageCandidates: './img.json',
      sources: './src.json',
      reconciliationRules: './rules.json'
    },
    legacyReconciliation,
    policyFlags: {
      allowNewDistrictInsertion: false,
      allowSchemaMigration: false,
      activateCimsMappings: false,
      requireDryRunApproval: true,
      ...policyFlags
    }
  }, null, 2));
  return mp;
}

describe('Batch 01 Phase 2 Remediation — Tasks A, B, C (Offline Requirement-Based Suite)', () => {
  after(() => {
    for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
  });

  test('Task A1–A3: Child-only mutations (stay-links only, sources only, combined) with EMPTY preimages roll back cleanly', async () => {
    for (const mode of ['links_only', 'sources_only', 'both']) {
      const dir = makeTmpDir();
      const artDir = path.join(dir, 'artifacts');
      const unrelatedPlace = makePlaceRow({ id: 99, source_id: 'west-bengal-kalimpong-unrelated', slug: 'unrelated-spot', name: 'Unrelated Spot' });
      const foreignPlace = makePlaceRow({ id: 105, district_id: 6, source_id: 'west-bengal-darjeeling-other', slug: 'other-darj-spot', name: 'Darjeeling Unrelated' });
      const conn = createOfflineMemoryConn({
        tourist_places: [makePlaceRow(), unrelatedPlace, foreignPlace],
        accommodations: [makeAccRow()],
        tourist_place_accommodations: [{ id: 501, place_id: 99, accommodation_id: 201, distance_km: 5, distance_notes: 'Unrelated link' }],
        tourist_place_sources: [{ id: 601, place_id: 99, source_title: 'Unrelated Source', source_url: 'https://example.org', publisher: 'NIC', source_type: 'official_government', accessed_at: '2026-12-01', last_verified_at: '2026-12-01', supported_fields_json: '[]' }]
      });

      const beforeSnap = conn.snapshotState();
      const beforeFp = await computeDatabaseFingerprint(conn, 'explore_india_offline_phase2_test', 11);
      const mp = writeManifestFixture(dir, {
        destinations: [makeSpotPayload({
          accommodationIds: mode === 'sources_only' ? [] : ['acc-kal-deolo'],
          sourceIds: mode === 'links_only' ? [] : ['src-kal-1']
        })],
        distances: mode === 'sources_only' ? [] : [{
          destinationSlug: 'deolo-hill',
          destinationSourceId: 'west-bengal-kalimpong-deolo-hill',
          accommodationSourceId: 'acc-kal-deolo',
          routeSegmentType: 'road_driving',
          roadDistanceKm: 2.5,
          verificationStatus: 'verified_osrm_road_driving'
        }]
      });

      const plan = await generateDryRunPlan(conn, {
        manifestPath: mp,
        targetDatabase: 'explore_india_offline_phase2_test',
        approvedRoots: [dir]
      });
      const op = plan.places[0];
      assert.equal(op.operation, 'UPDATED');
      assert.deepEqual(op.diffs, {}); // Strictly scalar-unchanged!
      assert.equal(op.stayLinksChanged, mode !== 'sources_only');
      assert.equal(op.sourcesChanged, mode !== 'links_only');

      const applyRes = await applyApprovedPlan(conn, {
        manifestPath: mp,
        plan,
        approvalHash: plan.planHash,
        confirmApproval: true,
        targetDatabase: 'explore_india_offline_phase2_test',
        approvedRoots: [dir],
        artifactDir: artDir
      });
      assert.equal(applyRes.updated, 1);

      const rbArt = JSON.parse(fs.readFileSync(applyRes.rollbackFilePath, 'utf8'));
      assert.deepEqual(rbArt.updatedPlacePostExpectations, []);
      assert.equal(rbArt.updatedPlaceChildPostExpectations.length, 1);
      assert.equal(rbArt.updatedPlaceChildPostExpectations[0].id, 41);

      const rbRes = await executeScopedRollback(conn, rbArt, { handoffDir: path.join(artDir, 'handoff') });
      assert.equal(rbRes.restoredPlaces, 0);
      assert.equal(rbRes.restoredChildPlaces, 1);
      assert.equal(rbRes.deletedPlaces, 0);

      const afterRbFp = await computeDatabaseFingerprint(conn, 'explore_india_offline_phase2_test', 11);
      assert.deepEqual(conn.snapshotState(), beforeSnap, `mode=${mode} stayMut=${JSON.stringify(rbArt.stayLinksMutatedPlaceIds)} srcMut=${JSON.stringify(rbArt.sourcesMutatedPlaceIds)}`);
      assert.equal(afterRbFp.districtDigest, beforeFp.districtDigest);
      assert.deepEqual(afterRbFp.globalCounts, beforeFp.globalCounts);

      // Unrelated local & foreign records completely preserved (including original link/source IDs)
      const st = conn.snapshotState();
      assert.equal(st.tourist_place_accommodations.find((l) => l.place_id === 99)?.id, 501);
      assert.equal(st.tourist_place_sources.find((s) => s.place_id === 99)?.id, 601);
      assert.equal(st.tourist_places.some((p) => p.id === 105), true);
    }
  });

  test('Task A4–A8: Non-empty preimages preserve untouched child PKs, handle ADDED+UPDATED+child-only mix, fail closed on stale tamper, support repeated idempotent rollback & partial failure atomic tx rollback', async () => {
    const dir = makeTmpDir();
    const artDir = path.join(dir, 'artifacts');
    const conn = createOfflineMemoryConn({
      tourist_places: [makePlaceRow()],
      accommodations: [
        makeAccRow({ id: 201, source_id: 'acc-kal-deolo', zone_name: 'Deolo', name: 'Deolo Lodge' }),
        makeAccRow({ id: 202, source_id: 'acc-kal-old', zone_name: 'Town', name: 'Old Stay', safety_evidence_json: '{}' })
      ],
      tourist_place_accommodations: [
        { id: 555, place_id: 41, accommodation_id: 202, distance_km: 3.1, distance_notes: '~3.1 km by road' }
      ],
      tourist_place_sources: [
        { id: 666, place_id: 41, source_title: 'Kalimpong Official', source_url: 'https://kalimpong.gov.in/', publisher: 'NIC', source_type: 'official_government', publication_date: null, accessed_at: '2026-12-21', last_verified_at: '2026-12-21', supported_fields_json: JSON.stringify(['identity', 'geography_or_context']), limitations: null }
      ]
    });

    const beforeFp = await computeDatabaseFingerprint(conn, 'explore_india_offline_phase2_test', 11);

    const addedSpot = makeSpotPayload({
      sourceId: 'west-bengal-kalimpong-new-peak',
      existingDbPlaceId: null,
      slug: 'new-peak',
      name: 'New Peak',
      accommodationIds: ['acc-kal-deolo'],
      sourceIds: ['src-kal-1']
    });
    const updatedDeolo = makeSpotPayload({
      accommodationIds: ['acc-kal-deolo'], // changes link from acc-kal-old (555) to acc-kal-deolo
      sourceIds: ['src-kal-1'] // UNCHANGED citations -> should keep original row id 666 intact after rollback!
    });

    const mp = writeManifestFixture(dir, {
      destinations: [updatedDeolo, addedSpot],
      distances: [
        { destinationSlug: 'deolo-hill', destinationSourceId: 'west-bengal-kalimpong-deolo-hill', accommodationSourceId: 'acc-kal-deolo', routeSegmentType: 'road_driving', roadDistanceKm: 2.0 },
        { destinationSlug: 'new-peak', destinationSourceId: 'west-bengal-kalimpong-new-peak', accommodationSourceId: 'acc-kal-deolo', routeSegmentType: 'road_driving', roadDistanceKm: 4.0 }
      ]
    });

    // Rejected wildcard, mismatched-preimage, and unapproved child-removal attempts MUST block apply eligibility
    const blockedChildPlan = await generateDryRunPlan(conn, {
      manifestPath: mp,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir],
      customBbox: { minLat: 26.8, maxLat: 27.3, minLon: 88.2, maxLon: 89.0 }
    });
    assert.equal(blockedChildPlan.canApply, false);
    assert.equal(blockedChildPlan.places[0].operation, 'BLOCKED');
    assert.ok(blockedChildPlan.lossReport.blockedPreservationConflicts.some((c) => c.code === 'CHILD_LINK_DROP_CONFLICT'));

    // Wildcard '*' removal MUST be rejected even if supplied at runtime
    const wildcardChildPlan = await generateDryRunPlan(conn, {
      manifestPath: mp,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir],
      customBbox: { minLat: 26.8, maxLat: 27.3, minLon: 88.2, maxLon: 89.0 },
      approvedOwnerChildRemovals: [
        { entityType: 'tourist_place', existingId: 41, sourceId: 'west-bengal-kalimpong-deolo-hill', slug: 'deolo-hill', relation: 'tourist_place_accommodations', removedIds: '*', allowAll: true }
      ]
    });
    assert.equal(wildcardChildPlan.canApply, false);

    // Exact identity- and preimage-bound owner removal approval passes and hashes into deterministic planHash!
    const preimageLinks = [{ accommodationSourceId: 'acc-kal-old', distance_km: 3.1, distance_notes: '~3.1 km by road' }];
    const plan = await generateDryRunPlan(conn, {
      manifestPath: mp,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir],
      customBbox: { minLat: 26.8, maxLat: 27.3, minLon: 88.2, maxLon: 89.0 },
      approvedOwnerChildRemovals: [
        {
          entityType: 'tourist_place',
          existingId: 41,
          sourceId: 'west-bengal-kalimpong-deolo-hill',
          slug: 'deolo-hill',
          relation: 'tourist_place_accommodations',
          removedItemKeys: ['acc-kal-old'],
          preimageDigest: computePreservationPreimageDigest(preimageLinks)
        }
      ]
    });
    assert.notEqual(plan.planHash, blockedChildPlan.planHash);
    assert.equal(plan.summaryCounts.addedPlaces, 1);
    assert.equal(plan.summaryCounts.updatedPlaces, 1);
    assert.equal(plan.places[0].stayLinksChanged, true);
    assert.equal(plan.places[0].sourcesChanged, false);

    // Partial failure inside transaction must roll back completely without committing AND leave zero stray pre-commit rollback files (B5)
    await assert.rejects(
      () => applyApprovedPlan(conn, {
        manifestPath: mp,
        plan,
        approvalHash: plan.planHash,
        confirmApproval: true,
        targetDatabase: 'explore_india_offline_phase2_test',
        approvedRoots: [dir],
        artifactDir: artDir,
        beforeCommitHook: async () => { throw new Error('INJECTED_CHILD_WRITE_ABORT'); }
      }),
      /INJECTED_CHILD_WRITE_ABORT/
    );
    const midFp = await computeDatabaseFingerprint(conn, 'explore_india_offline_phase2_test', 11);
    assert.equal(midFp.districtDigest, beforeFp.districtDigest);
    assert.equal(fs.existsSync(artDir) ? fs.readdirSync(artDir).filter((f) => f.endsWith('-rollback.json')).length : 0, 0);

    // Actual committed apply
    const applied = await applyApprovedPlan(conn, {
      manifestPath: mp,
      plan,
      approvalHash: plan.planHash,
      confirmApproval: true,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir],
      artifactDir: artDir
    });
    assert.equal(applied.dbCommitted, true);
    assert.equal(applied.added, 1);
    assert.equal(applied.updated, 1);

    const rbArt = JSON.parse(fs.readFileSync(applied.rollbackFilePath, 'utf8'));
    assert.ok(Array.isArray(rbArt.createdPlacePostExpectations) && rbArt.createdPlacePostExpectations.length === 1);
    assert.ok(rbArt.createdPlacePostExpectations[0].expectedPostDigest);

    // Counterexample 1: Corrupted rollbackSha256 artifact MUST be rejected!
    await assert.rejects(
      () => executeScopedRollback(conn, { ...rbArt, rollbackSha256: '0'.repeat(64) }),
      /CTDMS_ROLLBACK_ARTIFACT_INVALID/
    );

    // Counterexample 2: Operational stale overrides (forceStale, staleOverrideApproval, allowStaleOverrideInIsolatedTest) are ALL denied!
    await assert.rejects(() => executeScopedRollback(conn, rbArt, { forceStale: true }), /CTDMS_ROLLBACK_OVERRIDE_DENIED/);
    await assert.rejects(
      () => executeScopedRollback(conn, rbArt, {
        staleOverrideApproval: { approvedBy: 'owner', reason: 'Fabricated override token', overrideToken: 'ovr-12345678' }
      }),
      /CTDMS_ROLLBACK_OVERRIDE_DENIED/
    );
    await assert.rejects(
      () => executeScopedRollback(conn, rbArt, { allowStaleOverrideInIsolatedTest: true }),
      /CTDMS_ROLLBACK_OVERRIDE_DENIED/
    );

    // Counterexample 3: External child tamper fails closed; reverting external tamper lets clean rollback succeed & preserve PKs (link id=555, citation id=666)!
    await conn.query(
      'INSERT INTO tourist_place_accommodations (place_id, accommodation_id, distance_km, distance_notes) VALUES (?, ?, ?, ?)',
      [41, 202, 9.9, 'External extra link']
    );
    await assert.rejects(() => executeScopedRollback(conn, rbArt), /CTDMS_ROLLBACK_STALE_CONFLICT/);

    // Partial deletion counterexample: deleting created place id=101 while keeping updated child mutation on id=41 is STALE_CONFLICT, NOT ALREADY_RESTORED!
    await conn.query('DELETE FROM tourist_places WHERE id = ?', [rbArt.createdPlaceIds[0]]);
    await assert.rejects(() => executeScopedRollback(conn, rbArt), /CTDMS_ROLLBACK_STALE_CONFLICT/);

    // Revert manual DB test SQL back to clean post-apply state for clean rollback verification
    // Instead re-run on fresh post-apply clone for clean restore + empty-child counterexample:
    const rbCleanConn = createOfflineMemoryConn({
      tourist_places: [makePlaceRow()],
      accommodations: [
        makeAccRow({ id: 201, source_id: 'acc-kal-deolo', zone_name: 'Deolo', name: 'Deolo Lodge' }),
        makeAccRow({ id: 202, source_id: 'acc-kal-old', zone_name: 'Town', name: 'Old Stay', safety_evidence_json: '{}' })
      ],
      tourist_place_accommodations: [
        { id: 555, place_id: 41, accommodation_id: 202, distance_km: 3.1, distance_notes: '~3.1 km by road' }
      ],
      tourist_place_sources: [
        { id: 666, place_id: 41, source_title: 'Kalimpong Official', source_url: 'https://kalimpong.gov.in/', publisher: 'NIC', source_type: 'official_government', publication_date: null, accessed_at: '2026-12-21', last_verified_at: '2026-12-21', supported_fields_json: JSON.stringify(['identity', 'geography_or_context']), limitations: null }
      ]
    });
    const cleanApplied = await applyApprovedPlan(rbCleanConn, {
      manifestPath: mp,
      plan,
      approvalHash: plan.planHash,
      confirmApproval: true,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir],
      artifactDir: artDir
    });
    const cleanRbArt = JSON.parse(fs.readFileSync(cleanApplied.rollbackFilePath, 'utf8'));
    const rb1 = await executeScopedRollback(rbCleanConn, cleanRbArt, { handoffDir: path.join(artDir, 'h1') });
    assert.equal(rb1.deletedPlaces, 1);
    assert.equal(rb1.restoredChildPlaces, 1);
    assert.equal(rbCleanConn.snapshotState().tourist_place_sources.find((s) => s.place_id === 41)?.id, 666);
    assert.equal(rbCleanConn.snapshotState().tourist_place_accommodations.find((l) => l.place_id === 41)?.id, 555);
    assert.ok(rbCleanConn.getForUpdateQueries().some((q) => q.includes('SELECT * FROM tourist_places WHERE id = ? FOR UPDATE')));

    // Immediate 2nd rollback on already-restored baseline distinguishes ALREADY_RESTORED from external tamper!
    await assert.rejects(() => executeScopedRollback(rbCleanConn, cleanRbArt), /CTDMS_ROLLBACK_ALREADY_RESTORED/);

    const finalFp = await computeDatabaseFingerprint(rbCleanConn, 'explore_india_offline_phase2_test', 11);
    assert.equal(finalFp.districtDigest, beforeFp.districtDigest);
    assert.deepEqual(finalFp.globalCounts, beforeFp.globalCounts);
  });

  test('Task A9: Commit ambiguity does not fake transaction rollback and blocks blind replay', async () => {
    const dir = makeTmpDir();
    const artDir = path.join(dir, 'artifacts');
    const conn = createOfflineMemoryConn({
      tourist_places: [makePlaceRow()],
      accommodations: [{ id: 201, source_id: 'acc-kal-deolo', state_id: 28, district_id: 11, zone_name: 'Deolo', name: 'Deolo Lodge', accommodation_type: 'Lodge', published_facilities_json: '[]', safety_evidence_json: '{}', verification_status: 'verified_operational', last_verified_at: '2026-12-21' }],
      failCommitOnce: true
    });
    const mp = writeManifestFixture(dir, {
      destinations: [makeSpotPayload({ sourceIds: ['src-kal-1'] })]
    });
    const plan = await generateDryRunPlan(conn, { manifestPath: mp, targetDatabase: 'explore_india_offline_phase2_test', approvedRoots: [dir] });
    const ambErr = await assert.rejects(
      () => applyApprovedPlan(conn, {
        manifestPath: mp, plan, approvalHash: plan.planHash, confirmApproval: true,
        targetDatabase: 'explore_india_offline_phase2_test', approvedRoots: [dir], artifactDir: artDir
      }),
      (err) => {
        assert.match(err.message, /CTDMS_COMMIT_AMBIGUOUS/);
        // B5: Durable compensation rollback artifact was written BEFORE conn.commit() and preserved on commit ambiguity!
        assert.ok(err.rollbackFilePath && fs.existsSync(err.rollbackFilePath));
        assert.ok(err.rollbackSha256);
        return true;
      }
    );
    const logsDir = path.join(artDir, 'audit-logs');
    const logContents = fs.readdirSync(logsDir).map((f) => fs.readFileSync(path.join(logsDir, f), 'utf8')).join('\n');
    assert.match(logContents, /COMMIT_OUTCOME_AMBIGUOUS/);
    assert.doesNotMatch(logContents, /APPLY_ROLLED_BACK/);
  });

  test('Task B: Preserves existing rating 4.5, coords, descriptions, images, metadata, accommodations & child links across null/missing/empty inputs while supporting authorized clears and conflict blocking', async () => {
    const dir = makeTmpDir();
    const existingAcc = {
      id: 201,
      source_id: 'acc-kal-deolo',
      state_id: 28,
      district_id: 11,
      zone_name: 'Deolo Ridge',
      name: 'Deolo Lodge',
      accommodation_type: 'Lodge',
      operator_name: 'Existing GTA',
      registration_info: 'REG-123',
      address: 'Deolo Top',
      pincode: '734301',
      phone: '+91-111111',
      email: 'stay@example.com',
      official_website: 'https://example.com',
      booking_url: 'https://booking.example.com',
      google_maps_url: 'https://www.google.com/maps?q=27.08,88.50',
      image_url: '/uploads/existing-acc.jpg',
      latitude: 27.0881,
      longitude: 88.5019,
      tariff_range: 'INR 2500-4000',
      published_facilities_json: JSON.stringify(['Wi-Fi', 'Parking']),
      safety_evidence_json: JSON.stringify({ existingAuditKey: 'preserve-me', coordVerificationStatus: 'verified_pin' }),
      verification_status: 'verified_operational',
      last_verified_at: '2026-12-01'
    };

    const existingRatedPlace = makePlaceRow({
      id: 34,
      district_id: 11,
      source_id: 'west-bengal-kalimpong-deolo-hill',
      rating_value: 4.5,
      rating_scale: 5,
      rating_source: 'Google',
      rating_review_count: 1420,
      rating_last_checked: '2026-01-15'
    });

    const conn = createOfflineMemoryConn({
      tourist_places: [existingRatedPlace],
      accommodations: [existingAcc],
      tourist_place_accommodations: [
        { id: 501, place_id: 34, accommodation_id: 201, distance_km: 1.2, distance_notes: '~1.2 km by road' }
      ],
      tourist_place_sources: [
        { id: 601, place_id: 34, source_title: 'Existing Live Source', source_url: 'https://wb.gov.in', publisher: 'Govt WB', source_type: 'official_government', accessed_at: '2026-11-01', last_verified_at: '2026-11-01', supported_fields_json: JSON.stringify(['identity']), limitations: null }
      ]
    });

    // 1. Incoming attempts null/missing/empty values -> must PRESERVE all existing values without wiping!
    const incomingDegraded = makeSpotPayload({
      existingDbPlaceId: 34,
      bengaliName: undefined,
      alternativeNames: [],
      secondaryCategories: [],
      aboutText: '   ',
      historyText: null,
      googlePlaceId: null,
      latitude: null,
      longitude: null,
      mapVerificationStatus: 'unverified',
      mapUrl: 'https://www.google.com/maps/search/?api=1&query=Deolo+Hill%2C+Kalimpong',
      directionsEnabled: true,
      physicalAccessibility: 'unknown',
      publicAccessStatus: 'unconfirmed',
      travelAdvisoryStatus: 'insufficient_info',
      visitorInfo: {},
      transportInfo: '',
      accessibilityDetails: {},
      budgetInfo: null,
      verificationMetadata: {},
      ratingValue: null,
      ratingScale: null,
      ratingSource: null,
      ratingReviewCount: null,
      ratingLastChecked: null,
      accommodationIds: [],
      sourceIds: []
    });
    const incomingAccDegraded = {
      sourceId: 'acc-kal-deolo',
      stateSlug: 'west-bengal',
      districtSlug: 'kalimpong',
      zoneName: 'Deolo Ridge',
      name: 'Deolo Lodge',
      accommodationType: 'Lodge',
      operatorName: '',
      registrationInfo: null,
      phone: undefined,
      imageUrl: null,
      latitude: null,
      longitude: null,
      publishedFacilities: [],
      verificationStatus: 'operator_listed',
      lastVerifiedAt: null
    };

    const mp = writeManifestFixture(dir, {
      destinations: [incomingDegraded],
      accommodations: [incomingAccDegraded],
      legacyReconciliation: [{ sourceId: 'west-bengal-kalimpong-deolo-hill', existingDbPlaceId: 34, preserveCoreIdentity: true }],
      policyFlags: { allowProtectedLegacyIdsInTest: true }
    });

    const plan = await generateDryRunPlan(conn, {
      manifestPath: mp,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir]
    });

    assert.equal(plan.canApply, true);
    const pOp = plan.places[0];
    const aOp = plan.accommodations[0];

    // Zero rating / coord / description / child loss!
    assert.equal(pOp.fields.rating_value, 4.5);
    assert.equal(pOp.fields.rating_scale, 5);
    assert.equal(pOp.fields.rating_source, 'Google');
    assert.equal(pOp.fields.rating_review_count, 1420);
    assert.equal(pOp.fields.rating_last_checked, '2026-01-15');
    assert.equal(pOp.fields.latitude, 27.08876);
    assert.equal(pOp.fields.longitude, 88.502641);
    assert.equal(pOp.fields.map_verification_status, 'verified_pin');
    assert.equal(pOp.fields.directions_enabled, 1);
    assert.equal(pOp.fields.history_text, 'Historic water reservoir summit.');
    assert.equal(pOp.fields.about_text, 'Existing about text from DB.');
    assert.equal(pOp.fields.image_url, '/uploads/deolo-verified.jpg');
    assert.equal(pOp.fields.budget_info_json.note, 'Budget Rs 200');
    assert.equal(pOp.desiredStayLinks.length, 1);
    assert.equal(pOp.desiredSources.length, 1);
    assert.equal(pOp.operation, 'UNCHANGED');
    assert.deepEqual(pOp.diffs, {});

    assert.equal(aOp.fields.operator_name, 'Existing GTA');
    assert.equal(aOp.fields.image_url, '/uploads/existing-acc.jpg');
    assert.equal(aOp.fields.latitude, 27.0881);
    assert.equal(aOp.fields.longitude, 88.5019);
    assert.deepEqual(aOp.fields.published_facilities_json, ['Wi-Fi', 'Parking']);
    assert.equal(aOp.fields.safety_evidence_json.existingAuditKey, 'preserve-me');
    assert.equal(aOp.fields.verification_status, 'verified_operational');
    assert.equal(aOp.fields.last_verified_at, '2026-12-01');
    assert.ok(plan.lossReport.preservedCount >= 10);

    // 2. Strict conflict mode flags unapproved null overwrite; authorizedClearFields clears intentionally!
    const dirStrict = makeTmpDir();
    const mpStrict = writeManifestFixture(dirStrict, {
      destinations: [incomingDegraded],
      accommodations: [incomingAccDegraded],
      legacyReconciliation: [{ sourceId: 'west-bengal-kalimpong-deolo-hill', existingDbPlaceId: 34, preserveCoreIdentity: true }],
      policyFlags: { allowProtectedLegacyIdsInTest: true, blockAmbiguousOverwrites: true }
    });
    const strictPlan = await generateDryRunPlan(conn, {
      manifestPath: mpStrict,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dirStrict]
    });
    assert.equal(strictPlan.canApply, false);
    assert.equal(strictPlan.places[0].operation, 'BLOCKED');
    assert.ok(strictPlan.lossReport.blockedPreservationConflicts.some((c) => c.code === 'DATA_PRESERVATION_CONFLICT'));

    // 3. C4: Manifest-embedded authorizedClearFields WITHOUT options.approvedOwnerClears MUST block!
    const dirAuth = makeTmpDir();
    const mpAuth = writeManifestFixture(dirAuth, {
      destinations: [makeSpotPayload({
        existingDbPlaceId: 34,
        ratingValue: null,
        authorizedClearFields: ['rating_value'],
        imageUrl: 'https://example.org/unauthorized-overwrite.jpg'
      })],
      legacyReconciliation: [{ sourceId: 'west-bengal-kalimpong-deolo-hill', existingDbPlaceId: 34, preserveCoreIdentity: true }],
      policyFlags: { allowProtectedLegacyIdsInTest: true }
    });
    const unapprovedClearPlan = await generateDryRunPlan(conn, {
      manifestPath: mpAuth,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dirAuth]
    });
    assert.equal(unapprovedClearPlan.canApply, false);
    assert.ok(unapprovedClearPlan.lossReport.blockedPreservationConflicts.some((c) => c.code === 'UNAUTHORIZED_CLEAR_REQUEST'));

    // With exact identity- and preimage-bound owner clear approval for rating_value, only the unauthorized image overwrite remains blocked!
    const imgConflictPlan = await generateDryRunPlan(conn, {
      manifestPath: mpAuth,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dirAuth],
      approvedOwnerClears: [
        {
          entityType: 'tourist_place',
          existingId: 34,
          sourceId: 'west-bengal-kalimpong-deolo-hill',
          slug: 'deolo-hill',
          field: 'rating_value',
          preimageDigest: computePreservationPreimageDigest(4.5)
        }
      ]
    });
    assert.equal(imgConflictPlan.canApply, false);
    assert.ok(!imgConflictPlan.lossReport.blockedPreservationConflicts.some((c) => c.code === 'UNAUTHORIZED_CLEAR_REQUEST'));
    assert.ok(imgConflictPlan.lossReport.blockedPreservationConflicts.some((c) => c.code === 'IMAGE_OVERWRITE_CONFLICT'));

    // Mismatched preimageDigest OR wildcard clear approval MUST be rejected!
    const badPreimageClear = await generateDryRunPlan(conn, {
      manifestPath: mpAuth,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dirAuth],
      approvedOwnerClears: [
        {
          entityType: 'tourist_place',
          existingId: 34,
          sourceId: 'west-bengal-kalimpong-deolo-hill',
          slug: 'deolo-hill',
          field: 'rating_value',
          preimageDigest: computePreservationPreimageDigest(9.9)
        }
      ]
    });
    assert.equal(badPreimageClear.canApply, false);
    assert.ok(badPreimageClear.lossReport.blockedPreservationConflicts.some((c) => c.code === 'PREIMAGE_MISMATCH_APPROVAL_REJECTED'));
  });

  test('Task C: Global slug collision triggers even alongside matching local slug, blocks source_id hijack, blocks duplicate acc/slug, and maps parent_place_slug', async () => {
    const dir = makeTmpDir();
    const mp = writeManifestFixture(dir, {
      destinations: [makeSpotPayload({ existingDbPlaceId: 41, parentPlaceSlug: 'morgan-house' })],
      legacyReconciliation: [{ sourceId: 'west-bengal-kalimpong-deolo-hill', existingDbPlaceId: 41, preserveCoreIdentity: true }]
    });
    const loaded = loadManifest(mp, { approvedRoots: [dir] });

    // Local match + Foreign match sharing the SAME slug must still raise GLOBAL_SLUG_COLLISION!
    const dualCollisionRec = reconcileManifestWithDb(loaded, {
      state: { id: 28, slug: 'west-bengal' },
      district: { id: 11, slug: 'kalimpong' },
      districtPlaces: [{ id: 41, source_id: 'west-bengal-kalimpong-deolo-hill', state_id: 28, district_id: 11, slug: 'deolo-hill', name: 'Deolo Hill' }],
      allPlaceIdentities: [
        { id: 41, source_id: 'west-bengal-kalimpong-deolo-hill', state_id: 28, district_id: 11, slug: 'deolo-hill', name: 'Deolo Hill' },
        { id: 88, source_id: 'west-bengal-darjeeling-deolo-hill', state_id: 28, district_id: 6, slug: 'deolo-hill', name: 'Deolo Hill Clone' }
      ],
      districtAccommodations: [],
      allAccIdentities: []
    });
    assert.equal(dualCollisionRec.hasBlockingConflicts, true);
    assert.ok(dualCollisionRec.destinationResults[0].conflicts.some((c) => c.code === 'GLOBAL_SLUG_COLLISION'));

    // Matching local slug with DIFFERENT existing non-null source_id must block hijack!
    const hijackRec = reconcileManifestWithDb(loaded, {
      state: { id: 28, slug: 'west-bengal' },
      district: { id: 11, slug: 'kalimpong' },
      districtPlaces: [{ id: 41, source_id: 'west-bengal-kalimpong-other-entity', state_id: 28, district_id: 11, slug: 'deolo-hill', name: 'Deolo Hill' }],
      allPlaceIdentities: [{ id: 41, source_id: 'west-bengal-kalimpong-other-entity', state_id: 28, district_id: 11, slug: 'deolo-hill', name: 'Deolo Hill' }],
      districtAccommodations: [],
      allAccIdentities: []
    });
    assert.equal(hijackRec.hasBlockingConflicts, true);
    assert.ok(hijackRec.destinationResults[0].conflicts.some((c) => c.code === 'SOURCE_ID_MISMATCH_ON_MATCHED_PLACE'));

    // parent_place_slug resolves via retainedSlugs cleanly
    const dirParent = makeTmpDir();
    const mpParent = writeManifestFixture(dirParent, {
      destinations: [
        makeSpotPayload({ sourceId: 'west-bengal-kalimpong-morgan-house', existingDbPlaceId: 42, slug: 'morgan-house', name: 'Morgan House' }),
        makeSpotPayload({ sourceId: 'west-bengal-kalimpong-deolo-hill', existingDbPlaceId: 41, parentPlaceSlug: 'morgan-house', nearbyAttractions: undefined, nearbyAttractionSlugs: ['morgan-house'] })
      ],
      legacyReconciliation: [
        { sourceId: 'west-bengal-kalimpong-morgan-house', existingDbPlaceId: 42, preserveCoreIdentity: true },
        { sourceId: 'west-bengal-kalimpong-deolo-hill', existingDbPlaceId: 41, preserveCoreIdentity: true }
      ]
    });
    const conn = createOfflineMemoryConn({
      tourist_places: [
        makePlaceRow({ id: 41 }),
        makePlaceRow({ id: 42, source_id: 'west-bengal-kalimpong-morgan-house', slug: 'retained-morgan-house-legacy', name: 'Morgan House' })
      ]
    });
    const parentPlan = await generateDryRunPlan(conn, { manifestPath: mpParent, targetDatabase: 'explore_india_offline_phase2_test', approvedRoots: [dirParent] });
    const deoloOp = parentPlan.places.find((p) => p.slug === 'deolo-hill');
    assert.equal(deoloOp.fields.parent_place_slug, 'retained-morgan-house-legacy');
    assert.deepEqual(deoloOp.fields.nearby_attractions_json, ['retained-morgan-house-legacy']);
  });

  test('C1 & Section 5: Safety search-only policy overrides Gorumara/Jaldapara stale DB pins & Chapramari directions while preserving Darjeeling/Purulia null compatibility', async () => {
    const dir = makeTmpDir();
    const jaldaparaDb = makePlaceRow({
      id: 1,
      district_id: 11,
      source_id: 'west-bengal-alipurduar-jaldapara',
      slug: 'jaldapara-national-park',
      name: 'Jaldapara National Park',
      category: null,
      image_url: null,
      latitude: 26.68,
      longitude: 89.28,
      map_verification_status: 'verified_pin',
      map_url: 'https://www.google.com/maps?q=26.68,89.28',
      directions_enabled: 1
    });
    const gorumaraDb = makePlaceRow({
      id: 33,
      district_id: 11,
      source_id: 'west-bengal-jalpaiguri-gorumara',
      slug: 'gorumara-national-park',
      name: 'Gorumara National Park',
      latitude: 26.71,
      longitude: 88.80,
      map_verification_status: 'verified_pin',
      map_url: 'https://www.google.com/maps?q=26.71,88.80',
      directions_enabled: 1
    });
    const chapramariDb = makePlaceRow({
      id: 50,
      district_id: 11,
      source_id: 'west-bengal-jalpaiguri-chapramari',
      slug: 'chapramari-wildlife-sanctuary',
      name: 'Chapramari Wildlife Sanctuary',
      latitude: 26.87,
      longitude: 88.85,
      map_verification_status: 'verified_pin',
      directions_enabled: 1
    });
    const puruliaRefDb = makePlaceRow({
      id: 78,
      district_id: 11,
      source_id: 'west-bengal-purulia-ajodhya',
      slug: 'ayodhya-hills-ajodhya-hills',
      name: 'Ayodhya Hills',
      category: null,
      image_url: null,
      directions_enabled: 1
    });

    const conn = createOfflineMemoryConn({
      tourist_places: [jaldaparaDb, gorumaraDb, chapramariDb, puruliaRefDb]
    });

    const mp = writeManifestFixture(dir, {
      destinations: [
        makeSpotPayload({
          sourceId: 'west-bengal-alipurduar-jaldapara',
          existingDbPlaceId: 1,
          slug: 'jaldapara-national-park',
          name: 'Jaldapara National Park',
          latitude: null,
          longitude: null,
          mapVerificationStatus: 'map_search_only',
          coordinatePurpose: 'unconfirmed_authorized_gate_search_only',
          mapUrl: 'https://www.google.com/maps/search/?api=1&query=Jaldapara+Gate',
          directionsEnabled: false,
          publicAccessStatus: 'permission_required',
          travelAdvisoryStatus: 'significant_hazards',
          publicationStatus: 'publishable_with_advisory',
          category: 'Wildlife Sanctuary'
        }),
        makeSpotPayload({
          sourceId: 'west-bengal-jalpaiguri-gorumara',
          existingDbPlaceId: 33,
          slug: 'gorumara-national-park',
          name: 'Gorumara National Park',
          latitude: null,
          longitude: null,
          mapVerificationStatus: 'map_search_only',
          coordinatePurpose: 'unconfirmed_authorized_gate_search_only',
          mapUrl: 'https://www.google.com/maps/search/?api=1&query=Gorumara+Lataguri+Gate',
          directionsEnabled: false,
          publicAccessStatus: 'permission_required',
          travelAdvisoryStatus: 'significant_hazards',
          publicationStatus: 'publishable_with_advisory'
        }),
        makeSpotPayload({
          sourceId: 'west-bengal-jalpaiguri-chapramari',
          existingDbPlaceId: 50,
          slug: 'chapramari-wildlife-sanctuary',
          name: 'Chapramari Wildlife Sanctuary',
          latitude: 26.87,
          longitude: 88.85,
          mapVerificationStatus: 'verified_pin',
          directionsEnabled: false,
          publicAccessStatus: 'permission_required',
          travelAdvisoryStatus: 'significant_hazards',
          publicationStatus: 'publishable_with_advisory'
        }),
        makeSpotPayload({
          sourceId: 'west-bengal-purulia-ajodhya',
          existingDbPlaceId: 78,
          slug: 'ayodhya-hills-ajodhya-hills',
          name: 'Ayodhya Hills',
          category: 'Hill Station',
          imageUrl: undefined
        })
      ],
      legacyReconciliation: [
        { sourceId: 'west-bengal-alipurduar-jaldapara', existingDbPlaceId: 1, preserveCoreIdentity: true },
        { sourceId: 'west-bengal-purulia-ajodhya', existingDbPlaceId: 78, preserveCoreIdentity: true }
      ]
    });

    const plan = await generateDryRunPlan(conn, {
      manifestPath: mp,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir]
    });
    assert.equal(plan.canApply, true);

    const jOp = plan.places.find((p) => p.existingId === 1);
    assert.equal(jOp.fields.latitude, null);
    assert.equal(jOp.fields.longitude, null);
    assert.equal(jOp.fields.map_verification_status, 'map_search_only');
    assert.equal(jOp.fields.directions_enabled, 0);
    assert.equal(jOp.fields.map_url, 'https://www.google.com/maps/search/?api=1&query=Jaldapara+Gate');

    const gOp = plan.places.find((p) => p.existingId === 33);
    assert.equal(gOp.fields.latitude, null);
    assert.equal(gOp.fields.longitude, null);
    assert.equal(gOp.fields.map_verification_status, 'map_search_only');
    assert.equal(gOp.fields.directions_enabled, 0);
    assert.equal(gOp.fields.map_url, 'https://www.google.com/maps/search/?api=1&query=Gorumara+Lataguri+Gate');

    const cOp = plan.places.find((p) => p.existingId === 50);
    assert.equal(cOp.fields.latitude, 26.87);
    assert.equal(cOp.fields.directions_enabled, 0);

    // C1 authoritative non-advisory override: explicit directionsEnabled: false ALWAYS overrides DB directions_enabled=1 even without safety advisories!
    const dirNonAdvisory = makeTmpDir();
    const mpNonAdv = writeManifestFixture(dirNonAdvisory, {
      destinations: [makeSpotPayload({
        sourceId: 'west-bengal-jalpaiguri-chapramari',
        existingDbPlaceId: 50,
        slug: 'chapramari-wildlife-sanctuary',
        name: 'Chapramari Wildlife Sanctuary',
        latitude: null,
        longitude: null,
        mapVerificationStatus: 'map_search_only',
        mapUrl: 'https://www.google.com/maps/search/?api=1&query=Chapramari',
        directionsEnabled: false,
        publicAccessStatus: 'open',
        travelAdvisoryStatus: 'none_identified',
        publicationStatus: 'publishable'
      })]
    });
    const nonAdvPlan = await generateDryRunPlan(conn, {
      manifestPath: mpNonAdv,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dirNonAdvisory]
    });
    const naOp = nonAdvPlan.places.find((p) => p.existingId === 50);
    assert.equal(naOp.fields.directions_enabled, 0);
    assert.equal(naOp.fields.map_verification_status, 'map_search_only');
    assert.equal(naOp.fields.latitude, null);
    assert.equal(naOp.fields.longitude, null);

    // Section 5 compatibility: null DB image_url stays null AND preserveCoreIdentity keeps null DB category!
    const pOp = plan.places.find((p) => p.existingId === 78);
    assert.equal(pOp.fields.image_url, null);
    assert.equal(pOp.fields.category, null);
  });

  test('C3 accommodations & C4 nested type mismatch counterexamples + empty-child rollback counterexample', async () => {
    const dir = makeTmpDir();
    const conn = createOfflineMemoryConn({
      tourist_places: [makePlaceRow({
        id: 41,
        visitor_info_json: JSON.stringify({ nested: { permitDesk: 'SDM', timings: '08:00' } })
      })],
      accommodations: [makeAccRow({ id: 201, source_id: 'acc-kal-deolo', name: 'Deolo Lodge' })]
    });

    // Destructive nested JSON type change (object -> primitive string) MUST block with JSON_TYPE_MISMATCH_CONFLICT and preserve existing object!
    const mpTypeErr = writeManifestFixture(dir, {
      destinations: [makeSpotPayload({
        visitorInfo: { nested: 'corrupted-primitive-string' }
      })]
    });
    const typePlan = await generateDryRunPlan(conn, { manifestPath: mpTypeErr, targetDatabase: 'explore_india_offline_phase2_test', approvedRoots: [dir] });
    assert.equal(typePlan.canApply, false);
    assert.ok(typePlan.lossReport.blockedPreservationConflicts.some((c) => c.code === 'JSON_TYPE_MISMATCH_CONFLICT'));

    // Empty-child newly created place MUST reject external stray stay-link insertion before rollback!
    const mpEmptyChild = writeManifestFixture(dir, {
      destinations: [makeSpotPayload({
        sourceId: 'west-bengal-kalimpong-empty-child-spot',
        existingDbPlaceId: null,
        slug: 'empty-child-spot',
        name: 'Empty Child Spot',
        accommodationIds: [],
        sourceIds: []
      })]
    });
    const emptyPlan = await generateDryRunPlan(conn, { manifestPath: mpEmptyChild, targetDatabase: 'explore_india_offline_phase2_test', approvedRoots: [dir] });
    const emptyApplied = await applyApprovedPlan(conn, {
      manifestPath: mpEmptyChild,
      plan: emptyPlan,
      approvalHash: emptyPlan.planHash,
      confirmApproval: true,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir],
      artifactDir: path.join(dir, 'art-empty')
    });
    const emptyRb = JSON.parse(fs.readFileSync(emptyApplied.rollbackFilePath, 'utf8'));
    await conn.query(
      'INSERT INTO tourist_place_accommodations (place_id, accommodation_id, distance_km, distance_notes) VALUES (?, ?, ?, ?)',
      [emptyApplied.createdPlaceIds[0], 201, 1.5, 'Unplanned stray link']
    );
    await assert.rejects(() => executeScopedRollback(conn, emptyRb), /CTDMS_ROLLBACK_STALE_CONFLICT/);

    // Accommodation case/accent collation collision in reconciliationEngine MUST block!
    const dirCol = makeTmpDir();
    const mpCol = writeManifestFixture(dirCol, {
      destinations: [],
      accommodations: [{
        sourceId: 'ACC-KAL-DEOLO',
        stateSlug: 'west-bengal',
        districtSlug: 'kalimpong',
        zoneName: 'Deolo Ridge',
        name: 'Deolo Lodge Variant',
        accommodationType: 'Lodge',
        verificationStatus: 'verified_operational'
      }]
    });
    const accRec = reconcileManifestWithDb(loadManifest(mpCol, { approvedRoots: [dirCol] }), {
      state: { id: 28, slug: 'west-bengal' },
      district: { id: 11, slug: 'kalimpong' },
      districtPlaces: [],
      allPlaceIdentities: [],
      districtAccommodations: [{ id: 201, source_id: 'acc-kal-deolo', district_id: 11, name: 'Deolo Lodge' }],
      allAccIdentities: [{ id: 201, source_id: 'acc-kal-deolo', district_id: 11, name: 'Deolo Lodge' }]
    });
    assert.equal(accRec.hasBlockingConflicts, true);
    assert.ok(accRec.accommodationResults[0].conflicts.some((c) => c.code === 'ACCOMMODATION_COLLATION_CONFLICT'));
  });

  test('B3, C3 & C4: Field-level postimage digest detects silent non-core edits, collation normalizes diacritics/case, and nested JSON keys are preserved', async () => {
    const dir = makeTmpDir();
    const acc = {
      id: 201,
      source_id: 'acc-kal-deolo',
      state_id: 28,
      district_id: 11,
      zone_name: 'Deolo Ridge',
      name: 'Deolo Lodge',
      accommodation_type: 'Lodge',
      safety_evidence_json: JSON.stringify({ audit: { verifier: 'NIC', year: 2025 }, legacyTag: 'keep' }),
      published_facilities_json: JSON.stringify(['Parking']),
      verification_status: 'verified_operational',
      last_verified_at: '2026-12-01'
    };
    const place = makePlaceRow({
      id: 41,
      safety_notes: 'Original note',
      visitor_info_json: JSON.stringify({ entryFee: 'INR 50', nested: { permitDesk: 'Kalimpong SDM', timings: '08:00-17:00' } }),
      transport_info_json: JSON.stringify({ nearestRail: 'NJP', notes: 'Shared jeep' }),
      accessibility_details_json: JSON.stringify({ wheelchair: 'partial', steps: '12 steps' }),
      budget_info_json: JSON.stringify({ estimatedPerDay: 600, breakdown: { stay: 400, entry: 50 } }),
      verification_metadata_json: JSON.stringify({ reviewedBy: 'Phase5', checks: { gps: true } })
    });
    const conn = createOfflineMemoryConn({
      tourist_places: [place],
      accommodations: [acc]
    });

    const mp = writeManifestFixture(dir, {
      destinations: [makeSpotPayload({
        safetyNotes: 'Updated note',
        visitorInfo: { nested: { timings: '07:00-18:00' } },
        transportInfo: { notes: 'Private cab also available' },
        accessibilityDetails: { steps: '14 steps' },
        budgetInfo: { breakdown: { entry: 60 } },
        verificationMetadata: { checks: { signage: true } }
      })],
      accommodations: [{
        sourceId: 'acc-kal-deolo',
        stateSlug: 'west-bengal',
        districtSlug: 'kalimpong',
        zoneName: 'Deolo Ridge',
        name: 'Deolo Lodge',
        accommodationType: 'Lodge',
        safetyEvidence: { audit: { score: 92 } },
        verificationStatus: 'verified_operational'
      }]
    });

    // C4 nested JSON key preservation
    const plan = await generateDryRunPlan(conn, {
      manifestPath: mp,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir]
    });
    const pOp = plan.places[0];
    assert.equal(pOp.fields.visitor_info_json.entryFee, 'INR 50');
    assert.equal(pOp.fields.visitor_info_json.nested.permitDesk, 'Kalimpong SDM');
    assert.equal(pOp.fields.visitor_info_json.nested.timings, '07:00-18:00');
    assert.equal(pOp.fields.transport_info_json.nearestRail, 'NJP');
    assert.equal(pOp.fields.accessibility_details_json.wheelchair, 'partial');
    assert.equal(pOp.fields.budget_info_json.breakdown.stay, 400);
    assert.equal(pOp.fields.budget_info_json.breakdown.entry, 60);
    assert.equal(pOp.fields.verification_metadata_json.reviewedBy, 'Phase5');
    assert.equal(pOp.fields.verification_metadata_json.checks.gps, true);
    assert.equal(plan.accommodations[0].fields.safety_evidence_json.legacyTag, 'keep');
    assert.equal(plan.accommodations[0].fields.safety_evidence_json.audit.verifier, 'NIC');
    assert.equal(plan.accommodations[0].fields.safety_evidence_json.audit.score, 92);

    // B3: Apply, then tamper ONLY safety_notes (leaving name, publication_status, is_top_rated untouched!) -> rollback MUST detect tamper!
    const artDir = path.join(dir, 'artifacts-b3');
    const applied = await applyApprovedPlan(conn, {
      manifestPath: mp,
      plan,
      approvalHash: plan.planHash,
      confirmApproval: true,
      targetDatabase: 'explore_india_offline_phase2_test',
      approvedRoots: [dir],
      artifactDir: artDir
    });
    const rbArt = JSON.parse(fs.readFileSync(applied.rollbackFilePath, 'utf8'));
    await conn.query('UPDATE tourist_places SET safety_notes = ? WHERE id = ?', ['Silent post-apply edit', 41]);
    await assert.rejects(() => executeScopedRollback(conn, rbArt), /CTDMS_ROLLBACK_STALE_CONFLICT/);

    // C3: Collation-aware slug/sourceId normalization catches accent & case collisions
    const dirCol = makeTmpDir();
    const mpCol = writeManifestFixture(dirCol, {
      destinations: [makeSpotPayload({ sourceId: 'WEST-BENGAL-KALIMPONG-DEOLO-HILL', slug: 'Déolo-Hill', existingDbPlaceId: null })]
    });
    const recCol = reconcileManifestWithDb(loadManifest(mpCol, { approvedRoots: [dirCol] }), {
      state: { id: 28, slug: 'west-bengal' },
      district: { id: 11, slug: 'kalimpong' },
      districtPlaces: [{ id: 41, source_id: 'west-bengal-kalimpong-deolo-hill', state_id: 28, district_id: 11, slug: 'deolo-hill', name: 'Deolo Hill' }],
      allPlaceIdentities: [{ id: 41, source_id: 'west-bengal-kalimpong-deolo-hill', state_id: 28, district_id: 11, slug: 'deolo-hill', name: 'Deolo Hill' }],
      districtAccommodations: [],
      allAccIdentities: []
    });
    assert.equal(recCol.hasBlockingConflicts, true);
    assert.ok(recCol.destinationResults[0].conflicts.some((c) => c.code === 'LOCAL_COLLATION_SLUG_COLLISION'));
    assert.ok(recCol.destinationResults[0].conflicts.some((c) => c.code === 'SOURCE_ID_COLLATION_COLLISION'));
  });
});
