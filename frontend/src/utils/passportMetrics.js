/**
 * Travel Passport — Pure Visit Schema, Validation, Metrics, Stamp Derivation,
 * Regional Progress, and Safe JSON Export/Import Helpers.
 *
 * Zero React or IndexedDB dependencies so all business rules are testable in Node.
 * All visit records are strictly self-reported decorative travel logs.
 */

export const PASSPORT_APP_NAME = 'Explore India';
export const PASSPORT_FEATURE_NAME = 'Travel Passport';
export const PASSPORT_SCHEMA_VERSION = 1;
export const PASSPORT_RECORD_SOURCE = 'self_reported';
export const MAX_NOTE_LENGTH = 500;
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMPORT_RECORDS = 10000;
export const UNAVAILABLE_DESTINATION_MESSAGE =
  'Destination no longer listed in the current public catalogue.';

export const PASSPORT_PRIVACY_DISCLOSURE =
  'In the MVP, Passport visit records are stored locally in IndexedDB and are not submitted to the Explore India backend.';

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Generates a cryptographically secure UUID v4. Never uses Math.random().
 */
export function generateVisitId(cryptoObj = globalThis.crypto) {
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID().toLowerCase();
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error('Secure UUID generation is unavailable in this browser environment.');
}

export function isValidUuidV4(value) {
  return typeof value === 'string' && UUID_V4_RE.test(value.trim());
}

/**
 * Returns the visitor's local calendar date as YYYY-MM-DD (never UTC-shifted).
 */
export function getLocalTodayIso(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Validates a YYYY-MM-DD date string using explicit calendar component round-tripping.
 */
export function validateVisitDate(rawDate, { todayIso = getLocalTodayIso() } = {}) {
  if (typeof rawDate !== 'string') {
    return { valid: false, error: 'Visit date must be a valid YYYY-MM-DD date.' };
  }
  const trimmed = rawDate.trim();
  const match = trimmed.match(DATE_ONLY_RE);
  if (!match) {
    return { valid: false, error: 'Visit date must follow YYYY-MM-DD format.' };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) {
    return { valid: false, error: 'Visit date is outside the valid calendar range.' };
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return { valid: false, error: 'Visit date is not a real calendar date.' };
  }
  if (todayIso && trimmed > todayIso) {
    return { valid: false, error: 'Visit date cannot be in the future.' };
  }
  return { valid: true, value: trimmed };
}

/**
 * Formats a YYYY-MM-DD date string for display without UTC timezone shift.
 */
export function formatVisitDateDisplay(dateOnly) {
  if (typeof dateOnly !== 'string') return '';
  const match = dateOnly.trim().match(DATE_ONLY_RE);
  if (!match) return dateOnly;
  const monthNames = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (monthIdx < 0 || monthIdx > 11) return dateOnly;
  return `${day} ${monthNames[monthIdx]} ${year}`;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj) {
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

function normalizePositiveInt(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function normalizeRequiredString(value, maxLen = 200) {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length > maxLen) return null;
  return cleaned;
}

function normalizeOptionalString(value, maxLen = 200) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  return cleaned.length <= maxLen ? cleaned : null;
}

function normalizeSlug(value, maxLen = 150) {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().toLowerCase();
  if (!cleaned || cleaned.length > maxLen || !SLUG_RE.test(cleaned)) return null;
  return cleaned;
}

export function normalizeNote(rawNote) {
  if (rawNote === null || rawNote === undefined) return { valid: true, value: '' };
  if (typeof rawNote !== 'string') {
    return { valid: false, error: 'Personal note must be plain text.' };
  }
  const normalized = rawNote.replace(/\r\n/g, '\n').trim();
  if (normalized.length > MAX_NOTE_LENGTH) {
    return { valid: false, error: `Personal note cannot exceed ${MAX_NOTE_LENGTH} characters.` };
  }
  return { valid: true, value: normalized };
}

function isValidIsoTimestamp(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!ISO_TIMESTAMP_RE.test(trimmed)) return false;
  return Number.isFinite(Date.parse(trimmed));
}

/**
 * Validates and constructs a strictly allow-listed Passport visit record from
 * raw/untrusted input (UI draft or imported JSON). Never copies unknown keys.
 */
export function buildNormalizedVisitRecord(raw, { todayIso = getLocalTodayIso(), requireTimestamps = false } = {}) {
  const errors = [];
  if (!isPlainObject(raw)) {
    return { valid: false, errors: ['Visit record must be a plain object.'], record: null };
  }
  if (hasForbiddenOwnKey(raw)) {
    return { valid: false, errors: ['Visit record contains disallowed prototype keys.'], record: null };
  }

  const idRaw = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : '';
  if (!isValidUuidV4(idRaw)) {
    errors.push('Visit ID must be a valid UUID v4.');
  }

  const placeId = normalizePositiveInt(raw.placeId);
  if (!placeId) {
    errors.push('Destination placeId must be a positive integer.');
  }

  const dateResult = validateVisitDate(raw.visitedOn, { todayIso });
  if (!dateResult.valid) {
    errors.push(dateResult.error);
  }

  const noteResult = normalizeNote(raw.note);
  if (!noteResult.valid) {
    errors.push(noteResult.error);
  }

  const snapshotName = normalizeRequiredString(raw.snapshotName, 180);
  if (!snapshotName) errors.push('snapshotName is required.');

  const snapshotSlug = normalizeSlug(raw.snapshotSlug, 160);
  if (!snapshotSlug) errors.push('snapshotSlug must be a valid URL slug.');

  const snapshotCategory = raw.snapshotCategory == null || raw.snapshotCategory === ''
    ? null
    : normalizeOptionalString(raw.snapshotCategory, 120);
  if (raw.snapshotCategory != null && raw.snapshotCategory !== '' && !snapshotCategory) {
    errors.push('snapshotCategory must be a valid string up to 120 characters.');
  }

  const snapshotStateId = normalizePositiveInt(raw.snapshotStateId);
  if (!snapshotStateId) errors.push('snapshotStateId must be a positive integer.');

  const snapshotStateName = normalizeRequiredString(raw.snapshotStateName, 120);
  if (!snapshotStateName) errors.push('snapshotStateName is required.');

  const snapshotStateSlug = normalizeSlug(raw.snapshotStateSlug, 120);
  if (!snapshotStateSlug) errors.push('snapshotStateSlug must be a valid URL slug.');

  const snapshotDistrictId = normalizePositiveInt(raw.snapshotDistrictId);
  if (!snapshotDistrictId) errors.push('snapshotDistrictId must be a positive integer.');

  const snapshotDistrictName = normalizeRequiredString(raw.snapshotDistrictName, 120);
  if (!snapshotDistrictName) errors.push('snapshotDistrictName is required.');

  const snapshotDistrictSlug = normalizeSlug(raw.snapshotDistrictSlug, 120);
  if (!snapshotDistrictSlug) errors.push('snapshotDistrictSlug must be a valid URL slug.');

  const source = raw.source === undefined ? PASSPORT_RECORD_SOURCE : raw.source;
  if (source !== PASSPORT_RECORD_SOURCE) {
    errors.push(`Invalid source value '${String(source)}'.`);
  }

  const schemaVersion = raw.schemaVersion === undefined ? PASSPORT_SCHEMA_VERSION : raw.schemaVersion;
  if (schemaVersion !== PASSPORT_SCHEMA_VERSION) {
    errors.push(`Unsupported record schemaVersion '${String(schemaVersion)}'.`);
  }

  const nowIso = new Date().toISOString();
  let createdAt = raw.createdAt;
  let updatedAt = raw.updatedAt;
  if (requireTimestamps) {
    if (!isValidIsoTimestamp(createdAt)) errors.push('createdAt must be a valid ISO timestamp.');
    if (!isValidIsoTimestamp(updatedAt)) errors.push('updatedAt must be a valid ISO timestamp.');
  } else {
    createdAt = isValidIsoTimestamp(createdAt) ? new Date(createdAt).toISOString() : nowIso;
    updatedAt = isValidIsoTimestamp(updatedAt) ? new Date(updatedAt).toISOString() : createdAt;
  }

  if (errors.length > 0) {
    return { valid: false, errors, record: null };
  }

  return {
    valid: true,
    errors: [],
    record: {
      id: idRaw,
      placeId,
      visitedOn: dateResult.value,
      note: noteResult.value,
      snapshotName,
      snapshotSlug,
      snapshotCategory,
      snapshotStateId,
      snapshotStateName,
      snapshotStateSlug,
      snapshotDistrictId,
      snapshotDistrictName,
      snapshotDistrictSlug,
      source: PASSPORT_RECORD_SOURCE,
      createdAt,
      updatedAt,
      schemaVersion: PASSPORT_SCHEMA_VERSION
    }
  };
}

/**
 * Extracts a canonical, deterministic logical-content fingerprint for
 * idempotency and JSON import duplicate-vs-conflict comparisons.
 * Ignores UI state, timestamps, and record schemaVersion wrapper metadata.
 */
export function normalizeVisitContentKey(record) {
  if (!record) return '';
  return JSON.stringify({
    placeId: Number(record.placeId),
    visitedOn: typeof record.visitedOn === 'string' ? record.visitedOn.trim() : '',
    note: typeof record.note === 'string' ? record.note.replace(/\r\n/g, '\n').trim() : '',
    snapshotName: typeof record.snapshotName === 'string' ? record.snapshotName.trim().replace(/\s+/g, ' ') : '',
    snapshotSlug: typeof record.snapshotSlug === 'string' ? record.snapshotSlug.trim().toLowerCase() : '',
    snapshotCategory: record.snapshotCategory ? String(record.snapshotCategory).trim().replace(/\s+/g, ' ') : null,
    snapshotStateId: Number(record.snapshotStateId),
    snapshotStateName: typeof record.snapshotStateName === 'string' ? record.snapshotStateName.trim().replace(/\s+/g, ' ') : '',
    snapshotStateSlug: typeof record.snapshotStateSlug === 'string' ? record.snapshotStateSlug.trim().toLowerCase() : '',
    snapshotDistrictId: Number(record.snapshotDistrictId),
    snapshotDistrictName: typeof record.snapshotDistrictName === 'string' ? record.snapshotDistrictName.trim().replace(/\s+/g, ' ') : '',
    snapshotDistrictSlug: typeof record.snapshotDistrictSlug === 'string' ? record.snapshotDistrictSlug.trim().toLowerCase() : '',
    source: record.source || PASSPORT_RECORD_SOURCE
  });
}

export function areVisitContentsEqual(a, b) {
  return normalizeVisitContentKey(a) === normalizeVisitContentKey(b);
}

/**
 * Builds a snapshot draft object from a canonical public destination record
 * (returned by GET /api/passport/destinations or SpotDetail).
 */
export function buildVisitDraftFromDestination(destination, { visitedOn = getLocalTodayIso(), note = '' } = {}) {
  if (!destination) return null;
  return {
    placeId: Number(destination.id),
    visitedOn,
    note,
    snapshotName: destination.name || '',
    snapshotSlug: destination.slug || '',
    snapshotCategory: destination.category || null,
    snapshotStateId: Number(destination.stateId),
    snapshotStateName: destination.stateName || '',
    snapshotStateSlug: destination.stateSlug || '',
    snapshotDistrictId: Number(destination.districtId),
    snapshotDistrictName: destination.districtName || '',
    snapshotDistrictSlug: destination.districtSlug || '',
    source: PASSPORT_RECORD_SOURCE
  };
}

/**
 * Maps canonical destination category text onto a decorative SVG stamp theme.
 * Does not invent categories or imply official verification.
 */
export function resolveStampTheme(category = '') {
  const c = String(category || '').toLowerCase();
  if (/waterfall|cascade|lake|dam|river|spring|wetland/.test(c)) return 'water';
  if (/beach|coast|island/.test(c)) return 'coastal';
  if (/mountain|hill|peak|ridge|valley|viewpoint|summit/.test(c)) return 'mountain';
  if (/wildlife|sanctuary|national park|forest|eco|bird|zoo/.test(c)) return 'wildlife';
  if (/temple|monastery|church|pilgrim|spiritual|shrine|sacred|mosque|jain|buddhist/.test(c)) return 'spiritual';
  if (/heritage|historic|palace|fort|museum|archaeolog|deul|monument|ruin|colonial|railway/.test(c)) return 'heritage';
  if (/tea|rural|village|hamlet|orchard/.test(c)) return 'rural';
  if (/culture|craft|art|gallery|chhau|folk/.test(c)) return 'culture';
  if (/nature|garden|park|meadow|pine/.test(c)) return 'nature';
  return 'general';
}

export function compareVisitsNewestFirst(a, b) {
  if (a.visitedOn !== b.visitedOn) return b.visitedOn.localeCompare(a.visitedOn);
  if (a.createdAt !== b.createdAt) return String(b.createdAt).localeCompare(String(a.createdAt));
  return String(b.id).localeCompare(String(a.id));
}

export function compareVisitsOldestFirst(a, b) {
  return compareVisitsNewestFirst(b, a);
}

/**
 * Computes all derived Passport metrics strictly from the underlying visit list.
 * Invariant: totalVisits === uniqueDestinations + repeatVisits, and
 * uniqueStamps === uniqueDestinations.
 */
export function computePassportMetrics(visits = []) {
  const list = Array.isArray(visits) ? visits.filter(Boolean) : [];
  const totalVisits = list.length;
  const uniquePlaceIds = new Set();
  const uniqueStateIds = new Set();
  const uniqueDistrictIds = new Set();
  let firstVisitDate = null;
  let recentVisitDate = null;

  for (const v of list) {
    if (v.placeId != null) uniquePlaceIds.add(Number(v.placeId));
    if (v.snapshotStateId != null) uniqueStateIds.add(Number(v.snapshotStateId));
    if (v.snapshotDistrictId != null) uniqueDistrictIds.add(Number(v.snapshotDistrictId));
    if (typeof v.visitedOn === 'string' && DATE_ONLY_RE.test(v.visitedOn)) {
      if (!firstVisitDate || v.visitedOn < firstVisitDate) firstVisitDate = v.visitedOn;
      if (!recentVisitDate || v.visitedOn > recentVisitDate) recentVisitDate = v.visitedOn;
    }
  }

  const uniqueDestinations = uniquePlaceIds.size;
  const repeatVisits = Math.max(0, totalVisits - uniqueDestinations);

  return {
    totalVisits,
    uniqueDestinations,
    uniqueStamps: uniqueDestinations,
    repeatVisits,
    visitedStates: uniqueStateIds.size,
    visitedDistricts: uniqueDistrictIds.size,
    firstVisitDate,
    recentVisitDate
  };
}

/**
 * Derives exactly one decorative digital stamp per unique visited destination.
 * `firstVisitedOn` reflects the earliest remaining visit date and recalculates
 * automatically when visits are edited or deleted.
 */
export function deriveUniqueStamps(visits = []) {
  const byPlace = new Map();
  for (const v of Array.isArray(visits) ? visits : []) {
    if (!v || v.placeId == null) continue;
    const pid = Number(v.placeId);
    const existing = byPlace.get(pid);
    if (!existing) {
      byPlace.set(pid, {
        placeId: pid,
        name: v.snapshotName,
        slug: v.snapshotSlug,
        category: v.snapshotCategory || null,
        theme: resolveStampTheme(v.snapshotCategory),
        stateId: v.snapshotStateId,
        stateName: v.snapshotStateName,
        stateSlug: v.snapshotStateSlug,
        districtId: v.snapshotDistrictId,
        districtName: v.snapshotDistrictName,
        districtSlug: v.snapshotDistrictSlug,
        firstVisitedOn: v.visitedOn,
        latestVisitedOn: v.visitedOn,
        visitCount: 1,
        source: PASSPORT_RECORD_SOURCE
      });
    } else {
      existing.visitCount += 1;
      if (v.visitedOn < existing.firstVisitedOn) {
        existing.firstVisitedOn = v.visitedOn;
      }
      if (v.visitedOn >= existing.latestVisitedOn) {
        existing.latestVisitedOn = v.visitedOn;
        existing.name = v.snapshotName;
        existing.slug = v.snapshotSlug;
        existing.category = v.snapshotCategory || existing.category;
        existing.theme = resolveStampTheme(existing.category);
      }
    }
  }

  return Array.from(byPlace.values()).sort((a, b) => {
    if (a.firstVisitedOn !== b.firstVisitedOn) return b.firstVisitedOn.localeCompare(a.firstVisitedOn);
    return (a.name || '').localeCompare(b.name || '', 'en');
  });
}

/**
 * Groups historical regional progress strictly by stored `snapshotStateId` and
 * `snapshotDistrictId` so historical visits stay consistent even if the live
 * catalogue changes.
 */
export function computeRegionalProgress(visits = []) {
  const statesMap = new Map();
  for (const v of Array.isArray(visits) ? visits : []) {
    if (!v || v.snapshotStateId == null || v.snapshotDistrictId == null) continue;
    const sId = Number(v.snapshotStateId);
    const dId = Number(v.snapshotDistrictId);
    if (!statesMap.has(sId)) {
      statesMap.set(sId, {
        stateId: sId,
        stateName: v.snapshotStateName,
        stateSlug: v.snapshotStateSlug,
        uniquePlaces: new Set(),
        totalVisits: 0,
        districts: new Map()
      });
    }
    const sEntry = statesMap.get(sId);
    sEntry.uniquePlaces.add(Number(v.placeId));
    sEntry.totalVisits += 1;

    if (!sEntry.districts.has(dId)) {
      sEntry.districts.set(dId, {
        districtId: dId,
        districtName: v.snapshotDistrictName,
        districtSlug: v.snapshotDistrictSlug,
        uniquePlaces: new Set(),
        totalVisits: 0
      });
    }
    const dEntry = sEntry.districts.get(dId);
    dEntry.uniquePlaces.add(Number(v.placeId));
    dEntry.totalVisits += 1;
  }

  return Array.from(statesMap.values())
    .sort((a, b) => (a.stateName || '').localeCompare(b.stateName || '', 'en'))
    .map((s) => ({
      stateId: s.stateId,
      stateName: s.stateName,
      stateSlug: s.stateSlug,
      uniqueDestinations: s.uniquePlaces.size,
      totalVisits: s.totalVisits,
      districtCount: s.districts.size,
      districts: Array.from(s.districts.values())
        .sort((a, b) => (a.districtName || '').localeCompare(b.districtName || '', 'en'))
        .map((d) => ({
          districtId: d.districtId,
          districtName: d.districtName,
          districtSlug: d.districtSlug,
          uniqueDestinations: d.uniquePlaces.size,
          totalVisits: d.totalVisits
        }))
    }));
}

/**
 * Annotates chronological visit ordinal metadata (e.g. "Visit 2 of 3")
 * per destination so repeat visits are immediately legible in the timeline.
 */
export function buildVisitOrdinalMap(visits = []) {
  const byPlace = new Map();
  for (const v of Array.isArray(visits) ? visits : []) {
    if (!v || v.placeId == null) continue;
    const pid = Number(v.placeId);
    if (!byPlace.has(pid)) byPlace.set(pid, []);
    byPlace.get(pid).push(v);
  }
  const map = new Map();
  for (const list of byPlace.values()) {
    list.sort(compareVisitsOldestFirst);
    const total = list.length;
    list.forEach((v, idx) => {
      map.set(v.id, { ordinal: idx + 1, total });
    });
  }
  return map;
}

export function filterAndSortVisits(
  visits = [],
  { sortOrder = 'newest', year = '', stateId = '', districtId = '', query = '' } = {}
) {
  const cleanQuery = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const stateNum = stateId !== '' && stateId != null ? Number(stateId) : null;
  const distNum = districtId !== '' && districtId != null ? Number(districtId) : null;

  const filtered = (Array.isArray(visits) ? visits : []).filter((v) => {
    if (!v) return false;
    if (year && !String(v.visitedOn || '').startsWith(`${year}-`)) return false;
    if (stateNum !== null && Number.isFinite(stateNum) && Number(v.snapshotStateId) !== stateNum) return false;
    if (distNum !== null && Number.isFinite(distNum) && Number(v.snapshotDistrictId) !== distNum) return false;
    if (cleanQuery) {
      const hay = `${v.snapshotName || ''} ${v.snapshotDistrictName || ''} ${v.snapshotStateName || ''} ${v.note || ''}`.toLowerCase();
      if (!hay.includes(cleanQuery)) return false;
    }
    return true;
  });

  filtered.sort(sortOrder === 'oldest' ? compareVisitsOldestFirst : compareVisitsNewestFirst);
  return filtered;
}

/**
 * Builds the versioned JSON export envelope (strictly Passport visit records only).
 */
export function buildPassportExportEnvelope(visits = [], { exportedAt = new Date().toISOString() } = {}) {
  const sorted = [...(Array.isArray(visits) ? visits : [])].sort(compareVisitsNewestFirst);
  const safeVisits = sorted
    .map((v) => buildNormalizedVisitRecord(v, { requireTimestamps: true, todayIso: null }))
    .filter((r) => r.valid)
    .map((r) => r.record);

  return {
    application: PASSPORT_APP_NAME,
    feature: PASSPORT_FEATURE_NAME,
    schemaVersion: PASSPORT_SCHEMA_VERSION,
    exportedAt,
    visits: safeVisits
  };
}

/**
 * Parses, validates, and classifies a Passport backup JSON payload against
 * existing stored visits WITHOUT mutating storage.
 */
export function parseAndClassifyImportPayload(
  rawText,
  existingVisits = [],
  { byteLength = null, todayIso = getLocalTodayIso() } = {}
) {
  const actualBytes = byteLength !== null
    ? byteLength
    : (typeof rawText === 'string' ? new TextEncoder().encode(rawText).byteLength : Infinity);

  if (actualBytes > MAX_IMPORT_FILE_BYTES) {
    return {
      ok: false,
      error: `Backup file exceeds the maximum allowed size (${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB).`
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Selected file is not valid JSON.' };
  }

  if (!isPlainObject(parsed) || hasForbiddenOwnKey(parsed)) {
    return { ok: false, error: 'Backup JSON must be a valid plain object.' };
  }

  if (parsed.application !== PASSPORT_APP_NAME || parsed.feature !== PASSPORT_FEATURE_NAME) {
    return { ok: false, error: 'This file is not an Explore India Travel Passport backup.' };
  }

  if (parsed.schemaVersion !== PASSPORT_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup schema version '${String(parsed.schemaVersion)}'. Expected version ${PASSPORT_SCHEMA_VERSION}.`
    };
  }

  if (!Array.isArray(parsed.visits)) {
    return { ok: false, error: 'Backup file must contain a visits array.' };
  }

  if (parsed.visits.length > MAX_IMPORT_RECORDS) {
    return {
      ok: false,
      error: `Backup file exceeds the maximum allowed record count (${MAX_IMPORT_RECORDS}).`
    };
  }

  const existingById = new Map();
  for (const v of Array.isArray(existingVisits) ? existingVisits : []) {
    if (v?.id) existingById.set(String(v.id).toLowerCase(), v);
  }

  const seenInFile = new Map();
  const toImport = [];
  const alreadyImported = [];
  const conflicts = [];
  const invalid = [];

  parsed.visits.forEach((rawItem, idx) => {
    const validated = buildNormalizedVisitRecord(rawItem, { todayIso, requireTimestamps: true });
    if (!validated.valid) {
      invalid.push({
        index: idx + 1,
        id: typeof rawItem?.id === 'string' ? rawItem.id : null,
        reasons: validated.errors
      });
      return;
    }

    const rec = validated.record;
    // Duplicate UUID within the same backup file
    const fileExisting = seenInFile.get(rec.id);
    if (fileExisting) {
      if (areVisitContentsEqual(fileExisting, rec)) {
        alreadyImported.push({ id: rec.id, name: rec.snapshotName, visitedOn: rec.visitedOn, source: 'duplicate-in-file' });
      } else {
        conflicts.push({ id: rec.id, name: rec.snapshotName, visitedOn: rec.visitedOn, reason: 'Conflicting duplicate UUID inside backup file.' });
      }
      return;
    }
    seenInFile.set(rec.id, rec);

    const existing = existingById.get(rec.id);
    if (!existing) {
      toImport.push(rec);
    } else if (areVisitContentsEqual(existing, rec)) {
      alreadyImported.push({ id: rec.id, name: rec.snapshotName, visitedOn: rec.visitedOn, source: 'existing' });
    } else {
      conflicts.push({
        id: rec.id,
        name: rec.snapshotName,
        visitedOn: rec.visitedOn,
        reason: 'A different visit record with this UUID already exists on this device.'
      });
    }
  });

  return {
    ok: true,
    error: null,
    summary: {
      totalInFile: parsed.visits.length,
      newCount: toImport.length,
      alreadyImportedCount: alreadyImported.length,
      conflictCount: conflicts.length,
      invalidCount: invalid.length
    },
    toImport,
    alreadyImported,
    conflicts,
    invalid
  };
}

export default {
  PASSPORT_APP_NAME,
  PASSPORT_FEATURE_NAME,
  PASSPORT_SCHEMA_VERSION,
  PASSPORT_RECORD_SOURCE,
  MAX_NOTE_LENGTH,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_RECORDS,
  UNAVAILABLE_DESTINATION_MESSAGE,
  PASSPORT_PRIVACY_DISCLOSURE,
  generateVisitId,
  isValidUuidV4,
  getLocalTodayIso,
  validateVisitDate,
  formatVisitDateDisplay,
  normalizeNote,
  buildNormalizedVisitRecord,
  normalizeVisitContentKey,
  areVisitContentsEqual,
  buildVisitDraftFromDestination,
  resolveStampTheme,
  compareVisitsNewestFirst,
  compareVisitsOldestFirst,
  computePassportMetrics,
  deriveUniqueStamps,
  computeRegionalProgress,
  buildVisitOrdinalMap,
  filterAndSortVisits,
  buildPassportExportEnvelope,
  parseAndClassifyImportPayload
};
