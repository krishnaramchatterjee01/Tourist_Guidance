import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStateFilterChange,
  applyDistrictFilterChange,
  applyResetFilters,
  createLatestRequestTracker,
  computePaginationRange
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
});
