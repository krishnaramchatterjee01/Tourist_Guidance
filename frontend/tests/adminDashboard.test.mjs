import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import viteConfig from '../vite.config.js';
import {
  applyStateFilterChange,
  applyDistrictFilterChange,
  applyResetFilters,
  createLatestRequestTracker,
  computePaginationRange,
  formatSyncPilotNotice
} from '../src/utils/adminDashboardState.js';

describe('Frontend AdminImages Dependent Filters, Stale Response Guard & Pagination Suite', () => {
  test('Selecting State clears dependent District and Place filters and resets page to 1', () => {
    const initial = {
      filterStatus: 'verified',
      selectedStateId: '36',
      selectedDistrictId: '102',
      selectedPlaceId: '501',
      filterEntityType: 'district',
      filterRole: 'primary',
      searchInput: 'darj',
      debouncedSearch: 'darj',
      page: 4
    };

    const afterState = applyStateFilterChange(initial, '21');
    assert.equal(afterState.selectedStateId, '21');
    assert.equal(afterState.selectedDistrictId, '');
    assert.equal(afterState.selectedPlaceId, '');
    assert.equal(afterState.page, 1);
    assert.equal(afterState.filterStatus, 'verified');

    const afterDistrict = applyDistrictFilterChange(
      { ...afterState, selectedPlaceId: '999', page: 3 },
      '350'
    );
    assert.equal(afterDistrict.selectedDistrictId, '350');
    assert.equal(afterDistrict.selectedPlaceId, '');
    assert.equal(afterDistrict.page, 1);

    const afterReset = applyResetFilters(afterDistrict);
    assert.equal(afterReset.selectedStateId, '');
    assert.equal(afterReset.selectedDistrictId, '');
    assert.equal(afterReset.selectedPlaceId, '');
    assert.equal(afterReset.filterStatus, 'all');
    assert.equal(afterReset.filterEntityType, 'all');
    assert.equal(afterReset.filterRole, 'all');
    assert.equal(afterReset.searchInput, '');
    assert.equal(afterReset.debouncedSearch, '');
    assert.equal(afterReset.page, 1);
  });

  test('Stale async response tracker rejects outdated requests and aborted controllers', () => {
    const tracker = createLatestRequestTracker();
    const req1 = tracker.begin();
    const req2 = tracker.begin();

    assert.equal(tracker.isCurrent(req1, { aborted: false }), false);
    assert.equal(tracker.isCurrent(req2, { aborted: false }), true);
    assert.equal(tracker.isCurrent(req2, { aborted: true }), false);
  });

  test('Filtered pagination range computes accurate start and end counts', () => {
    assert.deepEqual(computePaginationRange(0, 1, 25), { startRange: 0, endRange: 0 });
    assert.deepEqual(computePaginationRange(84, 1, 25), { startRange: 1, endRange: 25 });
    assert.deepEqual(computePaginationRange(84, 4, 25), { startRange: 76, endRange: 84 });
    assert.deepEqual(computePaginationRange(28, 2, 25), { startRange: 26, endRange: 28 });
  });

  test('WB Pilot Sync notification renders exact first-sync, repeat-sync, missing-metric, and error states', () => {
    const firstSync = formatSyncPilotNotice({
      success: true,
      districtsCovered: 2,
      backupsConfigured: 1,
      totalDistricts: 2,
      added: 5,
      updated: 0,
      unchanged: 0,
      errors: 0,
      data: {
        districtsCovered: 2,
        backupsConfigured: 1,
        totalDistricts: 2,
        added: 5,
        updated: 0,
        unchanged: 0,
        errors: 0
      }
    });
    assert.equal(firstSync.type, 'success');
    assert.equal(firstSync.message, 'Sync complete! Added: 5, Updated: 0, Unchanged: 0, Errors: 0 (2/2 districts covered)');

    const repeatSync = formatSyncPilotNotice({
      success: true,
      districtsCovered: 2,
      backupsConfigured: 1,
      totalDistricts: 2,
      added: 0,
      updated: 0,
      unchanged: 5,
      errors: 0,
      data: {
        districtsCovered: 2,
        backupsConfigured: 1,
        totalDistricts: 2,
        added: 0,
        updated: 0,
        unchanged: 5,
        errors: 0
      }
    });
    assert.equal(repeatSync.type, 'success');
    assert.equal(repeatSync.message, 'Sync complete! Added: 0, Updated: 0, Unchanged: 5, Errors: 0 (2/2 districts covered)');

    const omittedMetrics = formatSyncPilotNotice({
      success: true,
      districtsCovered: 2
    });
    assert.equal(omittedMetrics.type, 'warning');
    assert.doesNotMatch(omittedMetrics.message, /Added:\s*0/);

    const failedSync = formatSyncPilotNotice({
      success: false,
      message: 'Sync rolled back safely'
    });
    assert.equal(failedSync.type, 'error');
    assert.match(failedSync.message, /Sync rolled back safely/);
  });

  test('Vite dev and preview proxies prioritize /api/admin -> cims_worker (5001) before /api -> public_api (5000) without exposing secrets', () => {
    const devKeys = Object.keys(viteConfig.server.proxy || {});
    const previewKeys = Object.keys(viteConfig.preview.proxy || {});
    assert.deepEqual(devKeys, ['/api/admin', '/api']);
    assert.deepEqual(previewKeys, ['/api/admin', '/api']);
    assert.match(viteConfig.server.proxy['/api/admin'].target, /127\.0\.0\.1:5001$/);
    assert.match(viteConfig.server.proxy['/api'].target, /127\.0\.0\.1:5000$/);

    const apiClientSrc = fs.readFileSync(new URL('../src/services/api.js', import.meta.url), 'utf8');
    assert.doesNotMatch(apiClientSrc, /CIMS_ADMIN_KEY|DB_PASSWORD|CIMS_DB_/);
  });
});
