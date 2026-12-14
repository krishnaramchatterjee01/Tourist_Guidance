import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  getAdminAuthStatus,
  loginAdminSession,
  logoutAdminSession,
  getAdminImageOverview,
  getAdminImageFilters,
  getAdminImagesList,
  verifyAdminImage,
  collectWestBengalPilot
} from '../services/api';
import SmartImage from '../components/common/SmartImage';
import {
  applyStateFilterChange,
  applyDistrictFilterChange,
  applyResetFilters,
  createLatestRequestTracker,
  computePaginationRange,
  formatSyncPilotNotice
} from '../utils/adminDashboardState';

const STATUS_OPTIONS = [
  { key: 'all', label: 'All Statuses' },
  { key: 'verified', label: 'Verified' },
  { key: 'broken', label: 'Broken' },
  { key: 'temporarily_unavailable', label: 'Temp Unavailable' },
  { key: 'pending', label: 'Pending' },
  { key: 'replaced', label: 'Replaced' }
];

const ENTITY_TYPE_LABELS = {
  state: 'State / UT',
  district: 'District',
  tourist_place: 'Tourist Place',
  unassigned: 'Unassigned'
};

export default function AdminImages() {
  const [overview, setOverview] = useState(null);
  const [images, setImages] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 25, totalPages: 1 });
  const [filterOptions, setFilterOptions] = useState({ states: [], districts: [], touristPlaces: [] });

  const [loading, setLoading] = useState(true);
  const [listLoading, setListLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [verifyingId, setVerifyingId] = useState(null);
  const [error, setError] = useState(null);
  const [actionNotice, setActionNotice] = useState(null);
  const [authState, setAuthState] = useState({
    checked: false,
    authRequired: false,
    authenticated: false,
    submitting: false,
    authError: null
  });
  const [adminKeyInput, setAdminKeyInput] = useState('');

  // Filters & pagination state
  const [filterStatus, setFilterStatus] = useState('all');
  const [selectedStateId, setSelectedStateId] = useState('');
  const [selectedDistrictId, setSelectedDistrictId] = useState('');
  const [selectedPlaceId, setSelectedPlaceId] = useState('');
  const [filterEntityType, setFilterEntityType] = useState('all');
  const [filterRole, setFilterRole] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);

  const listReqTrackerRef = useRef(createLatestRequestTracker());
  const filterReqTrackerRef = useRef(createLatestRequestTracker());

  // Check initial admin authentication state
  useEffect(() => {
    const controller = new AbortController();
    getAdminAuthStatus({ signal: controller.signal })
      .then((res) => {
        setAuthState({
          checked: true,
          authRequired: Boolean(res?.authRequired),
          authenticated: Boolean(res?.authenticated),
          submitting: false,
          authError: null
        });
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setAuthState({
            checked: true,
            authRequired: true,
            authenticated: false,
            submitting: false,
            authError: err.message || 'Unable to verify admin authentication status'
          });
        }
      });
    return () => controller.abort();
  }, []);

  const handleAdminLogin = async (e) => {
    e.preventDefault();
    const trimmed = adminKeyInput.trim();
    if (!trimmed) {
      setAuthState((prev) => ({ ...prev, authError: 'Please enter the administrator key.' }));
      return;
    }

    setAuthState((prev) => ({ ...prev, submitting: true, authError: null }));
    try {
      const res = await loginAdminSession(trimmed);
      setAdminKeyInput('');
      setAuthState({
        checked: true,
        authRequired: Boolean(res?.authRequired ?? true),
        authenticated: Boolean(res?.authenticated ?? true),
        submitting: false,
        authError: null
      });
      setLoading(true);
    } catch (err) {
      setAuthState((prev) => ({
        ...prev,
        submitting: false,
        authenticated: false,
        authError: err.message || 'Authentication failed'
      }));
    }
  };

  const handleAdminLogout = async () => {
    try {
      await logoutAdminSession();
    } catch {
      // Ignore network errors during logout cleanup
    }
    setOverview(null);
    setImages([]);
    setActionNotice(null);
    setAuthState((prev) => ({
      ...prev,
      authenticated: false,
      authError: null
    }));
  };

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Load overview metrics
  const loadOverview = useCallback(async (signal) => {
    if (!authState.checked || !authState.authenticated) return;
    try {
      const overviewData = await getAdminImageOverview({ signal });
      setOverview(overviewData);
    } catch (err) {
      if (err.status === 403 || err.status === 401) {
        setAuthState((prev) => ({ ...prev, authRequired: true, authenticated: false }));
        return;
      }
      if (err.name !== 'AbortError') {
        console.warn('Overview fetch failed:', err.message);
      }
    }
  }, [authState.checked, authState.authenticated]);

  useEffect(() => {
    if (!authState.checked || !authState.authenticated) return;
    const controller = new AbortController();
    loadOverview(controller.signal);
    return () => controller.abort();
  }, [loadOverview, authState.checked, authState.authenticated]);

  // Load dependent cascading filter options (States -> Districts -> Tourist Places)
  const loadFilterOptions = useCallback(
    async (signal) => {
      if (!authState.checked || !authState.authenticated) return;
      const reqId = filterReqTrackerRef.current.begin();
      try {
        const opts = await getAdminImageFilters({
          stateId: selectedStateId || undefined,
          districtId: selectedDistrictId || undefined,
          signal
        });
        if (!filterReqTrackerRef.current.isCurrent(reqId, signal)) return;
        setFilterOptions({
          states: opts.states || [],
          districts: opts.districts || [],
          touristPlaces: opts.touristPlaces || []
        });
      } catch (err) {
        if (err.status === 403 || err.status === 401) {
          setAuthState((prev) => ({ ...prev, authRequired: true, authenticated: false }));
          return;
        }
        if (err.name !== 'AbortError') {
          console.warn('Filter options fetch failed:', err.message);
        }
      }
    },
    [selectedStateId, selectedDistrictId, authState.checked, authState.authenticated]
  );

  useEffect(() => {
    if (!authState.checked || !authState.authenticated) return;
    const controller = new AbortController();
    loadFilterOptions(controller.signal);
    return () => controller.abort();
  }, [loadFilterOptions, authState.checked, authState.authenticated]);

  // Load paginated nationwide admin images list with stale-response cancellation
  const loadImages = useCallback(
    async (signal) => {
      if (!authState.checked || !authState.authenticated) return;
      const reqId = listReqTrackerRef.current.begin();
      try {
        setListLoading(true);
        setError(null);
        const result = await getAdminImagesList({
          status: filterStatus,
          stateId: selectedStateId || undefined,
          districtId: selectedDistrictId || undefined,
          placeId: selectedPlaceId || undefined,
          entityType: filterEntityType,
          imageRole: filterRole,
          search: debouncedSearch,
          page,
          limit,
          signal
        });
        if (!listReqTrackerRef.current.isCurrent(reqId, signal)) return;
        setImages(result.items || []);
        setPagination({
          total: result.total || 0,
          page: result.page || page,
          limit: result.limit || limit,
          totalPages: result.totalPages || 0
        });
      } catch (err) {
        if (err.status === 403 || err.status === 401) {
          setAuthState((prev) => ({ ...prev, authRequired: true, authenticated: false }));
          return;
        }
        if (err.name !== 'AbortError' && listReqTrackerRef.current.isCurrent(reqId, signal)) {
          setError(err.message || 'Failed to load image management data.');
        }
      } finally {
        if (listReqTrackerRef.current.isCurrent(reqId, signal)) {
          setLoading(false);
          setListLoading(false);
        }
      }
    },
    [
      filterStatus,
      selectedStateId,
      selectedDistrictId,
      selectedPlaceId,
      filterEntityType,
      filterRole,
      debouncedSearch,
      page,
      limit,
      authState.checked,
      authState.authenticated
    ]
  );

  useEffect(() => {
    if (!authState.checked || !authState.authenticated) return;
    const controller = new AbortController();
    loadImages(controller.signal);
    return () => controller.abort();
  }, [loadImages, authState.checked, authState.authenticated]);

  // Filter change handlers with parent-child cleanup
  const applyFilterState = (next) => {
    setFilterStatus(next.filterStatus);
    setSelectedStateId(next.selectedStateId);
    setSelectedDistrictId(next.selectedDistrictId);
    setSelectedPlaceId(next.selectedPlaceId);
    setFilterEntityType(next.filterEntityType);
    setFilterRole(next.filterRole);
    setSearchInput(next.searchInput);
    setDebouncedSearch(next.debouncedSearch);
    setPage(next.page);
  };

  const currentFilterState = {
    filterStatus,
    selectedStateId,
    selectedDistrictId,
    selectedPlaceId,
    filterEntityType,
    filterRole,
    searchInput,
    debouncedSearch,
    page
  };

  const handleStateChange = (e) => {
    applyFilterState(applyStateFilterChange(currentFilterState, e.target.value));
  };

  const handleDistrictChange = (e) => {
    applyFilterState(applyDistrictFilterChange(currentFilterState, e.target.value));
  };

  const handlePlaceChange = (e) => {
    setSelectedPlaceId(e.target.value);
    setPage(1);
  };

  const handleResetFilters = () => {
    applyFilterState(applyResetFilters(currentFilterState));
  };

  const hasActiveFilters =
    filterStatus !== 'all' ||
    Boolean(selectedStateId) ||
    Boolean(selectedDistrictId) ||
    Boolean(selectedPlaceId) ||
    filterEntityType !== 'all' ||
    filterRole !== 'all' ||
    Boolean(debouncedSearch);

  const handleSyncPilot = async () => {
    try {
      setSyncing(true);
      setActionNotice({ type: 'info', message: 'Syncing West Bengal Pilot images from Wikimedia Commons...' });
      const res = await collectWestBengalPilot();
      const notice = formatSyncPilotNotice(res);
      setActionNotice(notice);
      if (res && res.success) {
        await Promise.all([loadOverview(), loadImages()]);
      }
    } catch (err) {
      if (err.status === 403 || err.status === 401) {
        setAuthState((prev) => ({
          ...prev,
          authRequired: true,
          authenticated: false,
          authError: err.message || 'Session expired or unauthorized. Please sign in again.'
        }));
        return;
      }
      setActionNotice({ type: 'error', message: err.message || 'Failed to sync pilot images.' });
    } finally {
      setSyncing(false);
    }
  };

  const handleVerifyImage = async (imageId) => {
    try {
      setVerifyingId(imageId);
      const res = await verifyAdminImage(imageId);
      if (res && res.success && res.isAccessible) {
        setActionNotice({
          type: 'success',
          message: `Image #${imageId} verified successfully (${res.latencyMs || 0}ms).`
        });
      } else if (res && res.isRateLimited) {
        setActionNotice({
          type: 'info',
          message: `Image #${imageId} verification backed off due to upstream rate limit (HTTP 429).`
        });
      } else {
        setActionNotice({
          type: 'error',
          message: `Image #${imageId} check failed: ${res?.error || 'Unavailable'}`
        });
      }
      await Promise.all([loadOverview(), loadImages()]);
    } catch (err) {
      if (err.status === 403 || err.status === 401) {
        setAuthState((prev) => ({
          ...prev,
          authRequired: true,
          authenticated: false,
          authError: err.message || 'Session expired or unauthorized. Please sign in again.'
        }));
        return;
      }
      setActionNotice({ type: 'error', message: `Verification error: ${err.message}` });
    } finally {
      setVerifyingId(null);
    }
  };

  const { startRange, endRange } = computePaginationRange(
    pagination.total,
    pagination.page,
    pagination.limit
  );

  if (!authState.checked) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--bg-primary)', padding: '120px 24px 60px', textAlign: 'center' }}>
        <div style={{ width: '36px', height: '36px', border: '3px solid rgba(0, 113, 227, 0.2)', borderTopColor: 'var(--accent)', borderRadius: '50%', margin: '0 auto 12px', animation: 'spin 0.8s linear infinite' }} />
        <p style={{ color: 'var(--text-secondary)' }}>Checking CIMS administrator session...</p>
      </div>
    );
  }

  if (!authState.authenticated) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--bg-primary)', padding: '120px 24px 60px' }}>
        <div style={{ maxWidth: '460px', margin: '0 auto', background: 'var(--bg-glass-heavy)', backdropFilter: 'blur(16px)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '32px' }}>
          <div style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 'var(--radius-full)', background: 'var(--accent-light)', color: 'var(--accent)', fontSize: '0.82rem', fontWeight: 600, marginBottom: '12px' }}>
            Protected Admin Registry
          </div>
          <h1 style={{ fontSize: '1.6rem', fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 8px' }}>
            CIMS Administrator Sign In
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', marginBottom: '20px' }}>
            Enter your server-configured CIMS administrator key to establish an encrypted HttpOnly session.
          </p>
          {authState.authError && (
            <div style={{ padding: '10px 14px', borderRadius: 'var(--radius-md)', background: 'rgba(255, 59, 48, 0.1)', border: '1px solid rgba(255, 59, 48, 0.3)', color: '#d32f2f', fontSize: '0.88rem', marginBottom: '16px' }}>
              {authState.authError}
            </div>
          )}
          <form onSubmit={handleAdminLogin} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <input
              type="password"
              aria-label="Administrator key"
              placeholder="Enter CIMS Admin Key"
              value={adminKeyInput}
              onChange={(e) => setAdminKeyInput(e.target.value)}
              autoComplete="current-password"
              style={{
                padding: '10px 14px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border)',
                background: 'var(--bg-primary)',
                color: 'var(--text-primary)',
                fontSize: '0.95rem'
              }}
            />
            <button
              type="submit"
              disabled={authState.submitting}
              style={{
                padding: '10px 18px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--accent)',
                color: '#ffffff',
                border: 'none',
                fontWeight: 600,
                fontSize: '0.95rem',
                cursor: authState.submitting ? 'wait' : 'pointer',
                opacity: authState.submitting ? 0.7 : 1
              }}
            >
              {authState.submitting ? 'Verifying...' : 'Unlock Dashboard'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-primary)', padding: '100px 24px 60px' }}>
      <div style={{ maxWidth: '1280px', margin: '0 auto' }}>
        {/* Header */}
        <div style={{ marginBottom: '32px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <div style={{ display: 'inline-block', padding: '4px 12px', borderRadius: 'var(--radius-full)', background: 'var(--accent-light)', color: 'var(--accent)', fontSize: '0.85rem', fontWeight: 600, marginBottom: '8px' }}>
              Nationwide Registry • 36 States &amp; UTs
            </div>
            <h1 style={{ fontSize: 'clamp(1.75rem, 3vw, 2.4rem)', fontWeight: 700, color: 'var(--text-primary)', letterSpacing: '-0.02em', margin: '4px 0 8px' }}>
              Centralized Image Management System (CIMS)
            </h1>
            <p style={{ color: 'var(--text-secondary)', fontSize: '1.05rem', maxWidth: '780px' }}>
              Zero-cost, database-driven online image architecture across all Indian States, Union Territories,
              Districts, and Tourist Places with automated health verification and multi-tier fallback protection.
            </p>
          </div>
          {authState.authRequired && (
            <button
              type="button"
              onClick={handleAdminLogout}
              style={{
                padding: '8px 14px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border)',
                background: 'var(--bg-glass-heavy)',
                color: 'var(--text-primary)',
                fontSize: '0.85rem',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Sign Out
            </button>
          )}
        </div>

        {/* Action Notice Banner */}
        {actionNotice && (
          <div
            style={{
              padding: '14px 20px',
              borderRadius: 'var(--radius-md)',
              marginBottom: '24px',
              background:
                actionNotice.type === 'error'
                  ? 'rgba(255, 59, 48, 0.1)'
                  : actionNotice.type === 'success'
                    ? 'rgba(52, 199, 89, 0.12)'
                    : 'var(--accent-light)',
              border: `1px solid ${
                actionNotice.type === 'error'
                  ? 'rgba(255, 59, 48, 0.3)'
                  : actionNotice.type === 'success'
                    ? 'rgba(52, 199, 89, 0.3)'
                    : 'var(--accent)'
              }`,
              color:
                actionNotice.type === 'error'
                  ? '#d32f2f'
                  : actionNotice.type === 'success'
                    ? '#2e7d32'
                    : 'var(--accent)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}
          >
            <span style={{ fontWeight: 500 }}>{actionNotice.message}</span>
            <button
              type="button"
              aria-label="Dismiss notice"
              onClick={() => setActionNotice(null)}
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', fontSize: '1.2rem', color: 'inherit' }}
            >
              &times;
            </button>
          </div>
        )}

        {/* Overview Metric Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '28px' }}>
          <div style={{ background: 'var(--bg-glass-heavy)', backdropFilter: 'blur(16px)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '20px' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-tertiary)', fontWeight: 500, textTransform: 'uppercase' }}>Total Registry</span>
            <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '4px' }}>
              {overview?.totalImages ?? '—'}
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Active mappings: {overview?.activeEntityImages ?? '—'} • Replaced: {overview?.statusCounts?.replaced ?? 0}
            </span>
          </div>

          <div style={{ background: 'var(--bg-glass-heavy)', backdropFilter: 'blur(16px)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '20px' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-tertiary)', fontWeight: 500, textTransform: 'uppercase' }}>Nationwide Districts</span>
            <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--accent)', marginTop: '4px' }}>
              {overview?.coverage ? `${overview.coverage.districtsCovered} / ${overview.coverage.districtsTotal}` : '—'}
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              States/UTs: {overview?.coverage?.statesCovered ?? 0}/{overview?.coverage?.statesTotal ?? 36} • Places: {overview?.coverage?.placesCovered ?? 0}
            </span>
          </div>

          <div style={{ background: 'var(--bg-glass-heavy)', backdropFilter: 'blur(16px)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '20px' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-tertiary)', fontWeight: 500, textTransform: 'uppercase' }}>Verified Healthy</span>
            <div style={{ fontSize: '2rem', fontWeight: 700, color: '#34c759', marginTop: '4px' }}>
              {overview?.statusCounts?.verified ?? '—'}
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Broken: {overview?.statusCounts?.broken ?? 0} • Backups: {overview?.backupCount ?? 0}
            </span>
          </div>

          <div style={{ background: 'var(--bg-glass-heavy)', backdropFilter: 'blur(16px)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '20px' }}>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-tertiary)', fontWeight: 500, textTransform: 'uppercase' }}>Provider Policy</span>
            <div style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', marginTop: '8px' }}>
              Wikimedia &amp; Openverse
            </div>
            <span style={{ fontSize: '0.8rem', color: '#34c759', fontWeight: 600 }}>
              $0.00 Cost • CC Open License
            </span>
          </div>
        </div>

        {/* Status Filter Pills + Sync Button */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {STATUS_OPTIONS.map((st) => (
              <button
                key={st.key}
                type="button"
                onClick={() => {
                  setFilterStatus(st.key);
                  setPage(1);
                }}
                style={{
                  padding: '8px 14px',
                  borderRadius: 'var(--radius-full)',
                  border: filterStatus === st.key ? '1px solid var(--accent)' : '1px solid var(--border)',
                  background: filterStatus === st.key ? 'var(--accent)' : 'var(--bg-glass-heavy)',
                  color: filterStatus === st.key ? '#ffffff' : 'var(--text-primary)',
                  fontWeight: 600,
                  fontSize: '0.82rem',
                  cursor: 'pointer'
                }}
              >
                {st.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleSyncPilot}
            disabled={syncing}
            style={{
              padding: '8px 18px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--accent)',
              color: '#ffffff',
              border: 'none',
              fontWeight: 600,
              fontSize: '0.88rem',
              cursor: syncing ? 'not-allowed' : 'pointer',
              opacity: syncing ? 0.7 : 1
            }}
          >
            {syncing ? 'Syncing...' : 'Sync WB Pilot'}
          </button>
        </div>

        {/* Nationwide Cascading Dropdowns & Search */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: '12px',
            marginBottom: '20px',
            padding: '16px',
            background: 'var(--bg-glass-heavy)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-lg)'
          }}
        >
          <select
            aria-label="Filter by State or Union Territory"
            value={selectedStateId}
            onChange={handleStateChange}
            style={{
              padding: '9px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              background: 'var(--bg-primary)',
              color: 'var(--text-primary)',
              fontSize: '0.88rem'
            }}
          >
            <option value="">All States &amp; UTs ({filterOptions.states.length || 36})</option>
            {filterOptions.states.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by District"
            value={selectedDistrictId}
            onChange={handleDistrictChange}
            style={{
              padding: '9px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              background: 'var(--bg-primary)',
              color: 'var(--text-primary)',
              fontSize: '0.88rem'
            }}
          >
            <option value="">All Districts ({filterOptions.districts.length})</option>
            {filterOptions.districts.map((d) => (
              <option key={d.id} value={d.id}>
                {selectedStateId ? d.name : `${d.name} (${d.stateName})`}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Tourist Place"
            value={selectedPlaceId}
            onChange={handlePlaceChange}
            style={{
              padding: '9px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              background: 'var(--bg-primary)',
              color: 'var(--text-primary)',
              fontSize: '0.88rem'
            }}
          >
            <option value="">All Tourist Places ({filterOptions.touristPlaces.length})</option>
            {filterOptions.touristPlaces.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Entity Type"
            value={filterEntityType}
            onChange={(e) => {
              setFilterEntityType(e.target.value);
              setPage(1);
            }}
            style={{
              padding: '9px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              background: 'var(--bg-primary)',
              color: 'var(--text-primary)',
              fontSize: '0.88rem'
            }}
          >
            <option value="all">All Entity Types</option>
            <option value="state">State / UT</option>
            <option value="district">District</option>
            <option value="tourist_place">Tourist Place</option>
          </select>

          <select
            aria-label="Filter by Image Role"
            value={filterRole}
            onChange={(e) => {
              setFilterRole(e.target.value);
              setPage(1);
            }}
            style={{
              padding: '9px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              background: 'var(--bg-primary)',
              color: 'var(--text-primary)',
              fontSize: '0.88rem'
            }}
          >
            <option value="all">All Roles</option>
            <option value="primary">Primary</option>
            <option value="backup">Backup</option>
            <option value="hero">Hero</option>
          </select>

          <div style={{ display: 'flex', gap: '8px' }}>
            <input
              type="text"
              aria-label="Search images"
              placeholder="Search ID, place, author..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              style={{
                flex: 1,
                minWidth: '140px',
                padding: '9px 12px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border)',
                background: 'var(--bg-primary)',
                color: 'var(--text-primary)',
                fontSize: '0.88rem'
              }}
            />
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                style={{
                  padding: '9px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border)',
                  background: 'transparent',
                  color: 'var(--text-secondary)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Filtered Results Summary & Page Size */}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '12px', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
          <div>
            Showing <strong>{startRange}–{endRange}</strong> of <strong>{pagination.total}</strong> image records
            {listLoading && !loading ? ' (updating...)' : ''}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <label htmlFor="admin-page-size">Per page:</label>
            <select
              id="admin-page-size"
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              style={{
                padding: '4px 8px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border)',
                background: 'var(--bg-primary)',
                color: 'var(--text-primary)'
              }}
            >
              <option value={12}>12</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
        </div>

        {/* Data Table */}
        <div style={{ background: 'var(--bg-glass-heavy)', backdropFilter: 'blur(16px)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
          {loading ? (
            <div style={{ padding: '60px 20px', textAlign: 'center' }}>
              <div style={{ width: '36px', height: '36px', border: '3px solid rgba(0, 113, 227, 0.2)', borderTopColor: 'var(--accent)', borderRadius: '50%', margin: '0 auto 12px', animation: 'spin 0.8s linear infinite' }} />
              <p style={{ color: 'var(--text-secondary)' }}>Loading nationwide image registry...</p>
            </div>
          ) : error ? (
            <div style={{ padding: '60px 20px', textAlign: 'center' }}>
              <p style={{ color: '#d32f2f', fontWeight: 600 }}>{error}</p>
              <button
                type="button"
                onClick={() => loadImages()}
                style={{ marginTop: '12px', padding: '8px 16px', borderRadius: 'var(--radius-md)', background: 'var(--accent)', color: '#fff', border: 'none', cursor: 'pointer' }}
              >
                Retry
              </button>
            </div>
          ) : images.length === 0 ? (
            <div style={{ padding: '60px 20px', textAlign: 'center', color: 'var(--text-secondary)' }}>
              <p>No images found matching your filter criteria.</p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  style={{ marginTop: '12px', padding: '8px 16px', borderRadius: 'var(--radius-md)', background: 'var(--accent)', color: '#fff', border: 'none', cursor: 'pointer' }}
                >
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-secondary)', color: 'var(--text-tertiary)', textTransform: 'uppercase', fontSize: '0.75rem', letterSpacing: '0.05em' }}>
                    <th style={{ padding: '14px 16px' }}>Image</th>
                    <th style={{ padding: '14px 16px' }}>Target Entity</th>
                    <th style={{ padding: '14px 16px' }}>Role</th>
                    <th style={{ padding: '14px 16px' }}>Title &amp; Author</th>
                    <th style={{ padding: '14px 16px' }}>License</th>
                    <th style={{ padding: '14px 16px' }}>Status</th>
                    <th style={{ padding: '14px 16px' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {images.map((img) => {
                    const isVerifying = verifyingId === img.id;
                    const rowKey = img.rowKey || (img.entityImageId ? `ei-${img.entityImageId}` : `img-${img.id}`);
                    return (
                      <tr key={rowKey} style={{ borderBottom: '1px solid var(--border)', transition: 'background 0.2s' }}>
                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ width: '72px', height: '52px', borderRadius: 'var(--radius-sm)', overflow: 'hidden', background: '#e5e5ea' }}>
                            <SmartImage
                              src={img.thumbnailUrl || img.url}
                              fallbackSrc={img.url}
                              alt={img.title || img.entityName || 'Preview'}
                              loading="lazy"
                              onlineImageId={img.imageId}
                              provider={img.provider}
                              photographer={img.photographer}
                              license={img.license}
                              attribution={img.attribution}
                              sourcePageUrl={img.sourcePageUrl}
                              disableFailureReport={true}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          </div>
                        </td>

                        <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--text-primary)' }}>
                          <div>{img.entityName || img.districtName || img.stateName || 'Unassigned'}</div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-tertiary)', fontWeight: 400 }}>
                            {img.stateName ? `${img.stateName} • ` : ''}
                            {ENTITY_TYPE_LABELS[img.entityType] || img.entityType || 'Record'} • #{img.id}
                          </div>
                        </td>

                        <td style={{ padding: '12px 16px' }}>
                          <span
                            style={{
                              fontSize: '0.78rem',
                              padding: '3px 8px',
                              borderRadius: '4px',
                              background: img.imageRole === 'primary' ? 'var(--accent-light)' : 'rgba(0,0,0,0.06)',
                              color: img.imageRole === 'primary' ? 'var(--accent)' : 'var(--text-secondary)',
                              fontWeight: 600,
                              textTransform: 'capitalize'
                            }}
                          >
                            {img.imageRole || 'unassigned'}
                          </span>
                        </td>

                        <td style={{ padding: '12px 16px', maxWidth: '280px' }}>
                          <div style={{ fontWeight: 500, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {img.title || 'Wikimedia Image'}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            by {img.photographer || 'Wikimedia Contributor'} ({img.provider || 'wikimedia'})
                          </div>
                        </td>

                        <td style={{ padding: '12px 16px' }}>
                          <span style={{ fontSize: '0.75rem', padding: '3px 8px', borderRadius: '4px', background: 'rgba(52, 199, 89, 0.1)', color: '#2e7d32', fontWeight: 600 }}>
                            {img.license || 'Open License'}
                          </span>
                        </td>

                        <td style={{ padding: '12px 16px' }}>
                          <span
                            style={{
                              fontSize: '0.75rem',
                              padding: '3px 8px',
                              borderRadius: '4px',
                              background:
                                img.status === 'verified'
                                  ? 'rgba(52, 199, 89, 0.12)'
                                  : img.status === 'broken'
                                    ? 'rgba(255, 59, 48, 0.12)'
                                    : 'rgba(255, 149, 0, 0.12)',
                              color:
                                img.status === 'verified'
                                  ? '#2e7d32'
                                  : img.status === 'broken'
                                    ? '#d32f2f'
                                    : '#e65100',
                              fontWeight: 700,
                              textTransform: 'uppercase'
                            }}
                          >
                            {img.status || 'verified'}
                          </span>
                        </td>

                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => handleVerifyImage(img.id)}
                              disabled={isVerifying}
                              style={{
                                padding: '4px 10px',
                                borderRadius: 'var(--radius-sm)',
                                background: 'transparent',
                                border: '1px solid var(--accent)',
                                color: 'var(--accent)',
                                fontSize: '0.8rem',
                                fontWeight: 600,
                                cursor: isVerifying ? 'wait' : 'pointer',
                                opacity: isVerifying ? 0.6 : 1
                              }}
                            >
                              {isVerifying ? 'Checking...' : 'Verify'}
                            </button>

                            {img.sourcePageUrl && (
                              <a
                                href={img.sourcePageUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: 'var(--radius-sm)',
                                  background: 'transparent',
                                  border: '1px solid var(--border)',
                                  color: 'var(--text-secondary)',
                                  fontSize: '0.8rem',
                                  textDecoration: 'none',
                                  fontWeight: 500
                                }}
                              >
                                Source ↗
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Footer */}
          {pagination.totalPages > 1 && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
                padding: '14px 18px',
                borderTop: '1px solid var(--border)',
                background: 'var(--bg-secondary)'
              }}
            >
              <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                Page <strong>{pagination.page}</strong> of <strong>{pagination.totalPages}</strong>
              </span>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button
                  type="button"
                  disabled={pagination.page <= 1 || listLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  style={{
                    padding: '6px 14px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border)',
                    background: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                    cursor: pagination.page <= 1 ? 'not-allowed' : 'pointer',
                    opacity: pagination.page <= 1 ? 0.5 : 1,
                    fontWeight: 600,
                    fontSize: '0.84rem'
                  }}
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages || listLoading}
                  onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  style={{
                    padding: '6px 14px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border)',
                    background: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                    cursor: pagination.page >= pagination.totalPages ? 'not-allowed' : 'pointer',
                    opacity: pagination.page >= pagination.totalPages ? 0.5 : 1,
                    fontWeight: 600,
                    fontSize: '0.84rem'
                  }}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
