/**
 * Pure helper utilities for AdminImages state transitions, dependent geographic
 * filters, stale-response protection, and pagination range computation.
 */

export function applyStateFilterChange(currentState, nextStateId) {
  return {
    ...currentState,
    selectedStateId: nextStateId || '',
    selectedDistrictId: '',
    selectedPlaceId: '',
    page: 1
  };
}

export function applyDistrictFilterChange(currentState, nextDistrictId) {
  return {
    ...currentState,
    selectedDistrictId: nextDistrictId || '',
    selectedPlaceId: '',
    page: 1
  };
}

export function applyResetFilters(currentState) {
  return {
    ...currentState,
    filterStatus: 'all',
    selectedStateId: '',
    selectedDistrictId: '',
    selectedPlaceId: '',
    filterEntityType: 'all',
    filterRole: 'all',
    searchInput: '',
    debouncedSearch: '',
    page: 1
  };
}

export function createLatestRequestTracker() {
  let latestSeq = 0;
  return {
    begin() {
      latestSeq += 1;
      return latestSeq;
    },
    isCurrent(seq, signal) {
      return seq === latestSeq && !(signal && signal.aborted);
    },
    current() {
      return latestSeq;
    }
  };
}

export function computePaginationRange(total, page, limit) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const safeLimit = Math.max(1, Number(limit) || 25);
  const safePage = Math.max(1, Number(page) || 1);
  if (safeTotal === 0) {
    return { startRange: 0, endRange: 0 };
  }
  const startRange = (safePage - 1) * safeLimit + 1;
  const endRange = Math.min(safePage * safeLimit, safeTotal);
  return { startRange, endRange };
}
