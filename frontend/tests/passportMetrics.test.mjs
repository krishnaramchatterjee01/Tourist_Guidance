import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSPORT_APP_NAME,
  PASSPORT_FEATURE_NAME,
  PASSPORT_SCHEMA_VERSION,
  MAX_IMPORT_FILE_BYTES,
  generateVisitId,
  isValidUuidV4,
  validateVisitDate,
  formatVisitDateDisplay,
  buildNormalizedVisitRecord,
  areVisitContentsEqual,
  resolveStampTheme,
  computePassportMetrics,
  deriveUniqueStamps,
  computeRegionalProgress,
  buildVisitOrdinalMap,
  filterAndSortVisits,
  buildPassportExportEnvelope,
  parseAndClassifyImportPayload
} from '../src/utils/passportMetrics.js';

function makeVisit(overrides = {}) {
  const id = overrides.id || '11111111-1111-4111-8111-111111111111';
  const built = buildNormalizedVisitRecord(
    {
      id,
      placeId: 101,
      visitedOn: '2026-10-15',
      note: 'Great morning view',
      snapshotName: 'Ahaldara Viewpoint',
      snapshotSlug: 'ahaldara-viewpoint',
      snapshotCategory: 'Mountain Viewpoint',
      snapshotStateId: 28,
      snapshotStateName: 'West Bengal',
      snapshotStateSlug: 'west-bengal',
      snapshotDistrictId: 20,
      snapshotDistrictName: 'Darjeeling',
      snapshotDistrictSlug: 'darjeeling',
      source: 'self_reported',
      createdAt: '2026-10-15T06:00:00.000Z',
      updatedAt: '2026-10-15T06:00:00.000Z',
      schemaVersion: 1,
      ...overrides
    },
    { todayIso: '2026-12-31', requireTimestamps: true }
  );
  assert.equal(built.valid, true, JSON.stringify(built.errors));
  return built.record;
}

describe('Travel Passport — Metrics, Schema, Stamps & Backup Validation', () => {
  test('Generates valid cryptographically secure UUID v4 and validates calendar dates without UTC drift', () => {
    const id = generateVisitId();
    assert.equal(isValidUuidV4(id), true);
    assert.equal(isValidUuidV4('not-a-uuid'), false);

    assert.equal(validateVisitDate('2026-12-30', { todayIso: '2026-12-31' }).valid, true);
    assert.equal(validateVisitDate('2024-02-29', { todayIso: '2026-12-31' }).valid, true); // leap year
    assert.equal(validateVisitDate('2026-02-29', { todayIso: '2026-12-31' }).valid, false); // non-leap
    assert.equal(validateVisitDate('2026-04-31', { todayIso: '2026-12-31' }).valid, false);
    assert.equal(validateVisitDate('2027-01-01', { todayIso: '2026-12-31' }).valid, false); // future
    assert.equal(validateVisitDate('2026-12-31T10:00:00Z', { todayIso: '2026-12-31' }).valid, false);
    assert.equal(formatVisitDateDisplay('2026-12-30'), '30 Dec 2026');
  });

  test('Handles empty passport, single visit, repeat visits, same-day repeats, first/last recalculation & historical snapshots', () => {
    assert.deepEqual(computePassportMetrics([]), {
      totalVisits: 0,
      uniqueDestinations: 0,
      uniqueStamps: 0,
      repeatVisits: 0,
      visitedStates: 0,
      visitedDistricts: 0,
      firstVisitDate: null,
      recentVisitDate: null
    });

    const v1 = makeVisit({ id: '11111111-1111-4111-8111-000000000001', placeId: 101, visitedOn: '2025-03-01' });
    const v2 = makeVisit({ id: '11111111-1111-4111-8111-000000000002', placeId: 101, visitedOn: '2026-05-10' });
    const v3 = makeVisit({ id: '11111111-1111-4111-8111-000000000003', placeId: 101, visitedOn: '2026-05-10', note: 'Same-day evening return' });
    const v4 = makeVisit({
      id: '11111111-1111-4111-8111-000000000004',
      placeId: 202,
      visitedOn: '2026-08-20',
      snapshotName: 'Ajodhya Hills',
      snapshotSlug: 'ajodhya-hills',
      snapshotCategory: 'Waterfall & Hills',
      snapshotDistrictId: 21,
      snapshotDistrictName: 'Purulia',
      snapshotDistrictSlug: 'purulia'
    });

    const all = [v1, v2, v3, v4];
    const m = computePassportMetrics(all);
    assert.equal(m.totalVisits, 4);
    assert.equal(m.uniqueDestinations, 2);
    assert.equal(m.uniqueStamps, 2);
    assert.equal(m.repeatVisits, 2);
    assert.equal(m.totalVisits, m.uniqueDestinations + m.repeatVisits);
    assert.equal(m.visitedStates, 1);
    assert.equal(m.visitedDistricts, 2);
    assert.equal(m.firstVisitDate, '2025-03-01');
    assert.equal(m.recentVisitDate, '2026-08-20');

    // Deleting earliest visit recalculates firstVisitDate and stamp firstVisitedOn
    const withoutEarliest = [v2, v3, v4];
    assert.equal(computePassportMetrics(withoutEarliest).firstVisitDate, '2026-05-10');
    const stamps = deriveUniqueStamps(withoutEarliest);
    assert.equal(stamps.length, 2);
    assert.equal(stamps.find((s) => s.placeId === 101).firstVisitedOn, '2026-05-10');

    // Deleting last remaining visit for a destination removes its derived stamp
    assert.equal(deriveUniqueStamps([v4]).length, 1);
    assert.equal(deriveUniqueStamps([v4])[0].placeId, 202);

    // Ordinals & filtering
    const ordinals = buildVisitOrdinalMap(all);
    assert.deepEqual(ordinals.get(v1.id), { ordinal: 1, total: 3 });
    assert.deepEqual(ordinals.get(v3.id), { ordinal: 3, total: 3 });
    assert.equal(filterAndSortVisits(all, { districtId: '21' }).length, 1);
    assert.equal(filterAndSortVisits(all, { year: '2025' }).length, 1);
    assert.equal(filterAndSortVisits(all, { sortOrder: 'oldest' })[0].id, v1.id);

    // Regional progress groups by snapshotStateId / snapshotDistrictId even after rename
    const vRenamed = makeVisit({
      id: '11111111-1111-4111-8111-000000000005',
      placeId: 303,
      snapshotStateId: 28,
      snapshotStateName: 'West Bengal (Legacy)',
      snapshotDistrictId: 20,
      snapshotDistrictName: 'Darjeeling'
    });
    const reg = computeRegionalProgress([v1, vRenamed]);
    assert.equal(reg.length, 1);
    assert.equal(reg[0].districtCount, 1);
    assert.equal(reg[0].uniqueDestinations, 2);
    assert.equal(resolveStampTheme('Buddhist Monastery'), 'spiritual');
    assert.equal(resolveStampTheme('Waterfall & Cascade'), 'water');
  });

  test('Validates JSON export/import round-trip, conflicts, prototype pollution, oversized files, and unavailable destinations', () => {
    const v1 = makeVisit({ id: '11111111-1111-4111-8111-000000000010', note: 'Original' });
    const vDelisted = makeVisit({
      id: '11111111-1111-4111-8111-000000000011',
      placeId: 999999,
      snapshotName: 'Removed Historic Site',
      snapshotSlug: 'removed-historic-site'
    });
    const exported = buildPassportExportEnvelope([v1, vDelisted], { exportedAt: '2026-12-30T10:00:00.000Z' });
    assert.equal(exported.application, PASSPORT_APP_NAME);
    assert.equal(exported.feature, PASSPORT_FEATURE_NAME);
    assert.equal(exported.schemaVersion, PASSPORT_SCHEMA_VERSION);
    assert.equal(exported.visits.length, 2);

    // Exact round-trip against empty DB imports both (including delisted ID 999999)
    const freshPreview = parseAndClassifyImportPayload(JSON.stringify(exported), [], { todayIso: '2026-12-31' });
    assert.equal(freshPreview.ok, true);
    assert.equal(freshPreview.summary.newCount, 2);

    // Re-importing with modified v1 reports conflict, skips identical delisted, and imports new v3
    const v1Conflict = { ...v1, note: 'Tampered note' };
    const v3New = makeVisit({ id: '11111111-1111-4111-8111-000000000012', note: 'Fresh visit' });
    const vInvalidDate = { ...v3New, id: '11111111-1111-4111-8111-000000000013', visitedOn: '2029-01-01' };
    const mixedEnvelope = {
      ...exported,
      visits: [v1Conflict, vDelisted, v3New, vInvalidDate]
    };
    const mixedPreview = parseAndClassifyImportPayload(JSON.stringify(mixedEnvelope), [v1, vDelisted], { todayIso: '2026-12-31' });
    assert.equal(mixedPreview.ok, true);
    assert.equal(mixedPreview.summary.newCount, 1);
    assert.equal(mixedPreview.summary.alreadyImportedCount, 1);
    assert.equal(mixedPreview.summary.conflictCount, 1);
    assert.equal(mixedPreview.summary.invalidCount, 1);

    // Malformed JSON, wrong version, oversized, prototype pollution
    assert.equal(parseAndClassifyImportPayload('{bad', []).ok, false);
    assert.equal(parseAndClassifyImportPayload(JSON.stringify({ ...exported, schemaVersion: 99 }), []).ok, false);
    assert.equal(parseAndClassifyImportPayload(JSON.stringify(exported), [], { byteLength: MAX_IMPORT_FILE_BYTES + 1 }).ok, false);
    const protoJson = '{"application":"Explore India","feature":"Travel Passport","schemaVersion":1,"visits":[{"__proto__":{"polluted":true}}]}';
    const protoRes = parseAndClassifyImportPayload(protoJson, []);
    assert.equal(protoRes.ok, true);
    assert.equal(protoRes.summary.invalidCount, 1);
    assert.equal(({}).polluted, undefined);
    assert.equal(areVisitContentsEqual(v1, { ...v1, uiTemp: true }), true);
    assert.equal(areVisitContentsEqual(v1, v1Conflict), false);
  });
});
