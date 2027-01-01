import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getPassportDestinations } from '../services/api';
import passportStore from '../utils/passportStore';
import {
  MAX_IMPORT_FILE_BYTES,
  PASSPORT_PRIVACY_DISCLOSURE,
  UNAVAILABLE_DESTINATION_MESSAGE,
  computePassportMetrics,
  deriveUniqueStamps,
  computeRegionalProgress,
  buildVisitOrdinalMap,
  filterAndSortVisits,
  formatVisitDateDisplay,
  getLocalTodayIso
} from '../utils/passportMetrics';
import PassportStampCard from '../components/passport/PassportStampCard';
import VisitRecordModal from '../components/passport/VisitRecordModal';

const PICKER_PAGE_SIZE = 12;

export default function TravelPassport() {
  const [visits, setVisits] = useState([]);
  const [storeLoading, setStoreLoading] = useState(true);
  const [storeError, setStoreError] = useState(null);

  // Live public catalogue availability index (for detecting delisted historical visits honestly)
  const [catalogueIds, setCatalogueIds] = useState(null);

  // Destination Picker state
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerData, setPickerData] = useState({ items: [], pagination: { page: 1, limit: PICKER_PAGE_SIZE, total: 0, totalPages: 0 } });
  const [pickerLoading, setPickerLoading] = useState(true);
  const [pickerError, setPickerError] = useState(null);
  const [pickerRetryToken, setPickerRetryToken] = useState(0);

  // Timeline filters
  const [sortOrder, setSortOrder] = useState('newest');
  const [filterYear, setFilterYear] = useState('');
  const [filterStateId, setFilterStateId] = useState('');
  const [filterDistrictId, setFilterDistrictId] = useState('');
  const [filterText, setFilterText] = useState('');

  // Modal & feedback state
  const [modalState, setModalState] = useState({ open: false, mode: 'create', destination: null, existingVisit: null });
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // Backup Export / Import state
  const [importPreview, setImportPreview] = useState(null);
  const [importError, setImportError] = useState(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef(null);
  const pickerRef = useRef(null);

  const loadVisits = useCallback(async () => {
    setStoreLoading(true);
    setStoreError(null);
    try {
      const rows = await passportStore.getAllVisits();
      setVisits(rows);
    } catch (err) {
      setStoreError(err?.message || 'Unable to access local Travel Passport storage.');
    } finally {
      setStoreLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'Travel Passport — Personal Journey Journal | Explore India';
    loadVisits();
  }, [loadVisits]);

  // Fetch bounded public eligible destination IDs so historical records can detect delisted places
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const first = await getPassportDestinations({ page: 1, limit: 50, signal: controller.signal });
        const ids = new Set(first.items.map((i) => Number(i.id)));
        const totalPages = Math.min(first.pagination?.totalPages || 1, 20);
        if (totalPages > 1) {
          const rest = await Promise.all(
            Array.from({ length: totalPages - 1 }, (_, idx) =>
              getPassportDestinations({ page: idx + 2, limit: 50, signal: controller.signal })
            )
          );
          for (const pageRes of rest) {
            for (const item of pageRes.items) ids.add(Number(item.id));
          }
        }
        if (!controller.signal.aborted) {
          setCatalogueIds(ids);
        }
      } catch {
        // Leave catalogueIds null when catalogue check fails so we never falsely claim a place was delisted
      }
    })();
    return () => controller.abort();
  }, []);

  // Debounced destination picker search against GET /api/passport/destinations
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setPickerLoading(true);
      setPickerError(null);
      getPassportDestinations({
        q: pickerQuery,
        page: pickerPage,
        limit: PICKER_PAGE_SIZE,
        signal: controller.signal
      })
        .then((res) => {
          if (controller.signal.aborted) return;
          setPickerData(res);
          setPickerLoading(false);
        })
        .catch((err) => {
          if (err.name === 'AbortError' || controller.signal.aborted) return;
          setPickerError(err?.message || 'Unable to load destinations right now.');
          setPickerLoading(false);
        });
    }, pickerQuery ? 240 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pickerQuery, pickerPage, pickerRetryToken]);

  const metrics = useMemo(() => computePassportMetrics(visits), [visits]);
  const stamps = useMemo(() => deriveUniqueStamps(visits), [visits]);
  const regionalProgress = useMemo(() => computeRegionalProgress(visits), [visits]);
  const ordinals = useMemo(() => buildVisitOrdinalMap(visits), [visits]);

  const availableYears = useMemo(() => {
    const years = new Set();
    for (const v of visits) {
      if (typeof v.visitedOn === 'string' && v.visitedOn.length >= 4) {
        years.add(v.visitedOn.slice(0, 4));
      }
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [visits]);

  const availableDistrictOptions = useMemo(() => {
    if (!filterStateId) return [];
    const region = regionalProgress.find((r) => String(r.stateId) === String(filterStateId));
    return region ? region.districts : [];
  }, [regionalProgress, filterStateId]);

  const filteredVisits = useMemo(
    () =>
      filterAndSortVisits(visits, {
        sortOrder,
        year: filterYear,
        stateId: filterStateId,
        districtId: filterDistrictId,
        query: filterText
      }),
    [visits, sortOrder, filterYear, filterStateId, filterDistrictId, filterText]
  );

  const isPlaceAvailable = useCallback(
    (placeId) => {
      if (catalogueIds === null) return true; // inconclusive network state: do not falsely warn delisted
      return catalogueIds.has(Number(placeId));
    },
    [catalogueIds]
  );

  const showToast = (tone, message) => {
    setFeedback({ tone, message, at: Date.now() });
  };

  const handleSaveVisit = async (action) => {
    if (action.mode === 'create') {
      const res = await passportStore.createVisit(action.payload);
      await loadVisits();
      if (res.status === 'idempotent') {
        showToast('info', 'This visit was already recorded with the same save ID.');
      } else {
        const isFirst = visits.length === 0;
        showToast(
          'success',
          isFirst
            ? `First digital stamp collected for ${res.record.snapshotName}!`
            : `Visit recorded for ${res.record.snapshotName}.`
        );
      }
    } else {
      const updated = await passportStore.updateVisit(action.id, action.updates);
      await loadVisits();
      showToast('success', `Updated visit for ${updated.snapshotName}.`);
    }
  };

  const handleDeleteConfirmed = async (visit) => {
    try {
      await passportStore.deleteVisit(visit.id);
      setConfirmDeleteId(null);
      await loadVisits();
      showToast('success', `Removed visit record for ${visit.snapshotName}.`);
    } catch (err) {
      showToast('error', err?.message || 'Unable to delete visit record.');
    }
  };

  const handleExportJson = async () => {
    try {
      const envelope = await passportStore.exportPassportJson();
      const json = JSON.stringify(envelope, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `explore-india-travel-passport-${getLocalTodayIso()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('success', `Exported ${envelope.visits.length} visit ${envelope.visits.length === 1 ? 'record' : 'records'} to JSON.`);
    } catch (err) {
      showToast('error', err?.message || 'Failed to export Passport backup.');
    }
  };

  const handleSelectImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setImportPreview(null);
    setImportError(null);
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setImportError('Backup file exceeds the 5 MB safety limit.');
      return;
    }
    try {
      const text = await file.text();
      const preview = await passportStore.previewImportJson(text, { byteLength: file.size });
      if (!preview.ok) {
        setImportError(preview.error);
        return;
      }
      setImportPreview({ ...preview, fileName: file.name });
    } catch (err) {
      setImportError(err?.message || 'Unable to read backup file.');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview || !importPreview.toImport?.length || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      const result = await passportStore.commitImportRecords(importPreview.toImport);
      await loadVisits();
      showToast(
        'success',
        `Imported ${result.importedCount} new ${result.importedCount === 1 ? 'visit' : 'visits'}${
          result.skippedCount > 0 ? `, skipped ${result.skippedCount} already present` : ''
        }${result.conflictCount > 0 ? `, ${result.conflictCount} conflicts kept unchanged` : ''}.`
      );
      setImportPreview(null);
    } catch (err) {
      setImportError(err?.message || 'Import transaction failed; existing records were preserved.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <main className="tp-page" id="main-content">
      <div className="tp-container">
        <nav className="tp-breadcrumb" aria-label="Breadcrumb">
          <Link to="/discover" className="tp-breadcrumb-link">
            <span aria-hidden="true">&larr;</span>
            <span>Back to Discover</span>
          </Link>
        </nav>

        {/* HERO */}
        <header className="tp-hero">
          <p className="tp-eyebrow">Discover · Personal Journey Journal</p>
          <h1 className="tp-title">Travel Passport</h1>
          <p className="tp-subtitle">
            Record your journeys, collect destination-inspired digital stamps, and preserve your
            personal travel history across India. Stamps are decorative and self-reported — not
            government-issued or officially verified.
          </p>
          <div className="tp-hero-actions">
            <button
              type="button"
              className="tp-btn-primary"
              onClick={() => pickerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              Record a visit
            </button>
            <button
              type="button"
              className="tp-btn-secondary"
              onClick={handleExportJson}
              disabled={storeLoading || Boolean(storeError)}
            >
              Export JSON backup
            </button>
          </div>
        </header>

        {/* PRIVACY & STORAGE DISCLOSURE */}
        <section className="tp-disclosure-box" aria-label="Local storage and privacy notice">
          <p className="tp-disclosure-lead">{PASSPORT_PRIVACY_DISCLOSURE}</p>
          <p className="tp-disclosure-detail">
            IndexedDB is not an encrypted vault: device profile access, same-origin scripts, or
            extensions with site permissions may access local data, and clearing browser storage
            removes records. Keep a portable backup using JSON Export. Destination search and
            uncached pages still require network access. Local-first storage reduces centralized
            collection but does not exempt the application from applicable privacy obligations.
          </p>
        </section>

        {feedback && (
          <div
            className={`tp-feedback tp-feedback-${feedback.tone}`}
            role="status"
            aria-live="polite"
          >
            <span>{feedback.message}</span>
            <button
              type="button"
              className="tp-feedback-dismiss"
              aria-label="Dismiss message"
              onClick={() => setFeedback(null)}
            >
              &times;
            </button>
          </div>
        )}

        {storeError && (
          <div className="tp-error-panel" role="alert">
            <h2>Local Passport storage unavailable</h2>
            <p>{storeError}</p>
            <button type="button" className="tp-btn-secondary" onClick={loadVisits}>
              Retry storage access
            </button>
          </div>
        )}

        {/* DASHBOARD STATS */}
        <section className="tp-panel" aria-labelledby="tp-stats-heading">
          <div className="tp-section-head">
            <h2 id="tp-stats-heading" className="tp-section-title">Passport summary</h2>
            <p className="tp-section-sub">Derived directly from your saved self-reported visits</p>
          </div>
          <div className="tp-stats-grid">
            <div className="tp-stat-card">
              <span className="tp-stat-value">{storeLoading ? '—' : metrics.totalVisits}</span>
              <span className="tp-stat-label">Total visits</span>
            </div>
            <div className="tp-stat-card">
              <span className="tp-stat-value">{storeLoading ? '—' : metrics.uniqueDestinations}</span>
              <span className="tp-stat-label">Unique destinations</span>
            </div>
            <div className="tp-stat-card">
              <span className="tp-stat-value">{storeLoading ? '—' : metrics.uniqueStamps}</span>
              <span className="tp-stat-label">Digital stamps</span>
            </div>
            <div className="tp-stat-card">
              <span className="tp-stat-value">{storeLoading ? '—' : metrics.repeatVisits}</span>
              <span className="tp-stat-label">Repeat visits</span>
            </div>
            <div className="tp-stat-card">
              <span className="tp-stat-value">{storeLoading ? '—' : metrics.visitedStates}</span>
              <span className="tp-stat-label">States / UTs visited</span>
            </div>
            <div className="tp-stat-card">
              <span className="tp-stat-value">{storeLoading ? '—' : metrics.visitedDistricts}</span>
              <span className="tp-stat-label">Districts visited</span>
            </div>
          </div>
          {!storeLoading && metrics.firstVisitDate && (
            <p className="tp-date-span">
              First recorded visit: <strong>{formatVisitDateDisplay(metrics.firstVisitDate)}</strong>
              {' · '}
              Most recent: <strong>{formatVisitDateDisplay(metrics.recentVisitDate)}</strong>
            </p>
          )}
        </section>

        {/* EMPTY PASSPORT ONBOARDING */}
        {!storeLoading && !storeError && visits.length === 0 && (
          <section className="tp-empty-hero" aria-label="Empty Travel Passport">
            <h2>Your Travel Passport is ready for its first stamp</h2>
            <p>
              Search eligible public destinations below or open any destination page and choose{' '}
              <strong>Mark as Visited</strong> to record your journey and collect a decorative
              digital stamp.
            </p>
            <button
              type="button"
              className="tp-btn-primary"
              onClick={() => pickerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              Find a destination to log
            </button>
          </section>
        )}

        {/* DIGITAL STAMPS */}
        {stamps.length > 0 && (
          <section className="tp-panel" aria-labelledby="tp-stamps-heading">
            <div className="tp-section-head">
              <h2 id="tp-stamps-heading" className="tp-section-title">
                Digital stamp collection ({stamps.length})
              </h2>
              <p className="tp-section-sub">
                One decorative stamp per unique destination · self-reported
              </p>
            </div>
            <div className="tp-stamp-grid">
              {stamps.map((stamp) => (
                <PassportStampCard
                  key={stamp.placeId}
                  stamp={stamp}
                  isCatalogueAvailable={isPlaceAvailable(stamp.placeId)}
                />
              ))}
            </div>
          </section>
        )}

        {/* DESTINATION PICKER (GET /api/passport/destinations) */}
        <section
          ref={pickerRef}
          id="tp-picker"
          className="tp-panel"
          aria-labelledby="tp-picker-heading"
        >
          <div className="tp-section-head">
            <h2 id="tp-picker-heading" className="tp-section-title">Add a visited destination</h2>
            <p className="tp-section-sub">
              Browse eligible public destinations by name, district, or state
            </p>
          </div>

          <div className="tp-picker-bar">
            <label htmlFor="tp-picker-search" className="tp-sr-only">
              Search destinations, districts, or states
            </label>
            <input
              id="tp-picker-search"
              type="search"
              className="tp-input"
              maxLength={100}
              placeholder="Search destination, district, or state..."
              value={pickerQuery}
              onChange={(e) => {
                setPickerQuery(e.target.value);
                setPickerPage(1);
              }}
            />
          </div>

          {pickerLoading && (
            <p className="tp-muted-note" aria-live="polite">Loading eligible public destinations...</p>
          )}

          {!pickerLoading && pickerError && (
            <div className="tp-inline-error" role="alert">
              <p>{pickerError}</p>
              <button
                type="button"
                className="tp-btn-secondary"
                onClick={() => setPickerRetryToken((n) => n + 1)}
              >
                Retry search
              </button>
            </div>
          )}

          {!pickerLoading && !pickerError && pickerData.items.length === 0 && (
            <p className="tp-muted-note" role="status">
              No eligible public destinations matched &ldquo;{pickerQuery}&rdquo;.
            </p>
          )}

          {!pickerLoading && !pickerError && pickerData.items.length > 0 && (
            <>
              <ul className="tp-picker-grid">
                {pickerData.items.map((dest) => {
                  const priorCount = visits.filter((v) => Number(v.placeId) === Number(dest.id)).length;
                  return (
                    <li key={dest.id} className="tp-picker-card">
                      <div className="tp-picker-meta">
                        <h3 className="tp-picker-name">{dest.name}</h3>
                        <p className="tp-picker-region">
                          {dest.districtName}, {dest.stateName}
                          {dest.category ? ` · ${dest.category}` : ''}
                        </p>
                        {priorCount > 0 && (
                          <span className="tp-pill-subtle">
                            Already logged {priorCount} {priorCount === 1 ? 'time' : 'times'}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="tp-btn-primary tp-picker-cta"
                        disabled={Boolean(storeError)}
                        onClick={() =>
                          setModalState({
                            open: true,
                            mode: 'create',
                            destination: dest,
                            existingVisit: null
                          })
                        }
                      >
                        {priorCount > 0 ? 'Add repeat visit' : 'Mark as Visited'}
                      </button>
                    </li>
                  );
                })}
              </ul>

              {pickerData.pagination.totalPages > 1 && (
                <nav className="tp-pagination" aria-label="Destination picker pagination">
                  <button
                    type="button"
                    className="tp-btn-secondary"
                    disabled={pickerData.pagination.page <= 1}
                    onClick={() => setPickerPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <span className="tp-page-status">
                    Page {pickerData.pagination.page} of {pickerData.pagination.totalPages} ({pickerData.pagination.total} eligible)
                  </span>
                  <button
                    type="button"
                    className="tp-btn-secondary"
                    disabled={pickerData.pagination.page >= pickerData.pagination.totalPages}
                    onClick={() => setPickerPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </nav>
              )}
            </>
          )}
        </section>

        {/* REGIONAL PROGRESS */}
        {regionalProgress.length > 0 && (
          <section className="tp-panel" aria-labelledby="tp-regional-heading">
            <div className="tp-section-head">
              <h2 id="tp-regional-heading" className="tp-section-title">Regional progress</h2>
              <p className="tp-section-sub">
                Grouped by recorded historical State &amp; District identifiers (interactive map deferred)
              </p>
            </div>
            <div className="tp-region-grid">
              {regionalProgress.map((region) => (
                <article key={region.stateId} className="tp-region-card">
                  <div className="tp-region-head">
                    <h3>{region.stateName}</h3>
                    <span className="tp-pill-subtle">
                      {region.uniqueDestinations} {region.uniqueDestinations === 1 ? 'place' : 'places'} · {region.totalVisits} {region.totalVisits === 1 ? 'visit' : 'visits'}
                    </span>
                  </div>
                  <ul className="tp-district-list">
                    {region.districts.map((dist) => (
                      <li key={dist.districtId} className="tp-district-row">
                        <span>{dist.districtName}</span>
                        <span className="tp-muted-count">
                          {dist.uniqueDestinations} {dist.uniqueDestinations === 1 ? 'place' : 'places'} ({dist.totalVisits} {dist.totalVisits === 1 ? 'visit' : 'visits'})
                        </span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* TRAVEL TIMELINE */}
        {visits.length > 0 && (
          <section className="tp-panel" aria-labelledby="tp-timeline-heading">
            <div className="tp-section-head">
              <h2 id="tp-timeline-heading" className="tp-section-title">
                Travel timeline ({filteredVisits.length})
              </h2>
              <p className="tp-section-sub">Every recorded visit chronologically</p>
            </div>

            <div className="tp-filter-bar">
              <div className="tp-field">
                <label htmlFor="tp-tl-sort" className="tp-label">Order</label>
                <select
                  id="tp-tl-sort"
                  className="tp-input"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </div>
              <div className="tp-field">
                <label htmlFor="tp-tl-year" className="tp-label">Year</label>
                <select
                  id="tp-tl-year"
                  className="tp-input"
                  value={filterYear}
                  onChange={(e) => setFilterYear(e.target.value)}
                >
                  <option value="">All years</option>
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>{yr}</option>
                  ))}
                </select>
              </div>
              <div className="tp-field">
                <label htmlFor="tp-tl-state" className="tp-label">State</label>
                <select
                  id="tp-tl-state"
                  className="tp-input"
                  value={filterStateId}
                  onChange={(e) => {
                    setFilterStateId(e.target.value);
                    setFilterDistrictId('');
                  }}
                >
                  <option value="">All visited states</option>
                  {regionalProgress.map((r) => (
                    <option key={r.stateId} value={String(r.stateId)}>{r.stateName}</option>
                  ))}
                </select>
              </div>
              <div className="tp-field">
                <label htmlFor="tp-tl-dist" className="tp-label">District</label>
                <select
                  id="tp-tl-dist"
                  className="tp-input"
                  value={filterDistrictId}
                  disabled={!filterStateId}
                  onChange={(e) => setFilterDistrictId(e.target.value)}
                >
                  <option value="">{filterStateId ? 'All districts' : 'Select state first'}</option>
                  {availableDistrictOptions.map((d) => (
                    <option key={d.districtId} value={String(d.districtId)}>{d.districtName}</option>
                  ))}
                </select>
              </div>
              <div className="tp-field">
                <label htmlFor="tp-tl-text" className="tp-label">Search history</label>
                <input
                  id="tp-tl-text"
                  type="search"
                  className="tp-input"
                  placeholder="Name or note..."
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
              </div>
            </div>

            {filteredVisits.length === 0 ? (
              <p className="tp-muted-note" role="status">
                No recorded visits match the active timeline filters.
              </p>
            ) : (
              <ol className="tp-timeline">
                {filteredVisits.map((visit) => {
                  const ord = ordinals.get(visit.id);
                  const available = isPlaceAvailable(visit.placeId);
                  const url =
                    available && visit.snapshotStateSlug && visit.snapshotDistrictSlug && visit.snapshotSlug
                      ? `/states/${encodeURIComponent(visit.snapshotStateSlug)}/${encodeURIComponent(visit.snapshotDistrictSlug)}/places/${encodeURIComponent(visit.snapshotSlug)}`
                      : null;

                  return (
                    <li key={visit.id} className="tp-timeline-item">
                      <div className="tp-timeline-date">{formatVisitDateDisplay(visit.visitedOn)}</div>
                      <div className="tp-timeline-body">
                        <div className="tp-timeline-head">
                          <h3 className="tp-timeline-name">
                            {url ? <Link to={url}>{visit.snapshotName}</Link> : visit.snapshotName}
                          </h3>
                          {ord && ord.total > 1 && (
                            <span className="tp-pill-subtle">
                              Visit {ord.ordinal} of {ord.total}
                            </span>
                          )}
                        </div>
                        <p className="tp-timeline-region">
                          {visit.snapshotDistrictName}, {visit.snapshotStateName}
                          {visit.snapshotCategory ? ` · ${visit.snapshotCategory}` : ''}
                        </p>
                        {!available && (
                          <p className="tp-unavailable-note">{UNAVAILABLE_DESTINATION_MESSAGE}</p>
                        )}
                        {visit.note && <p className="tp-timeline-note">{visit.note}</p>}
                        <div className="tp-timeline-actions">
                          <button
                            type="button"
                            className="tp-btn-secondary tp-btn-sm"
                            onClick={() =>
                              setModalState({
                                open: true,
                                mode: 'edit',
                                destination: null,
                                existingVisit: visit
                              })
                            }
                          >
                            Edit
                          </button>
                          {confirmDeleteId === visit.id ? (
                            <>
                              <button
                                type="button"
                                className="tp-btn-danger tp-btn-sm"
                                onClick={() => handleDeleteConfirmed(visit)}
                              >
                                Confirm delete
                              </button>
                              <button
                                type="button"
                                className="tp-btn-secondary tp-btn-sm"
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Keep
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="tp-btn-secondary tp-btn-sm"
                              onClick={() => setConfirmDeleteId(visit.id)}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        )}

        {/* BACKUP EXPORT & IMPORT */}
        <section className="tp-panel" aria-labelledby="tp-backup-heading">
          <div className="tp-section-head">
            <h2 id="tp-backup-heading" className="tp-section-title">Backup &amp; recovery (JSON)</h2>
            <p className="tp-section-sub">
              Non-destructive import: never overwrites or deletes existing local records
            </p>
          </div>
          <div className="tp-backup-actions">
            <button
              type="button"
              className="tp-btn-secondary"
              onClick={handleExportJson}
              disabled={storeLoading || Boolean(storeError)}
            >
              Download backup JSON
            </button>
            <input
              ref={fileInputRef}
              id="tp-import-input"
              type="file"
              accept=".json,application/json"
              className="tp-sr-only"
              onChange={handleSelectImportFile}
            />
            <button
              type="button"
              className="tp-btn-secondary"
              onClick={() => fileInputRef.current?.click()}
              disabled={storeLoading || Boolean(storeError) || importing}
            >
              Import backup JSON
            </button>
          </div>

          {importError && (
            <p className="tp-error-banner" role="alert" style={{ marginTop: '14px' }}>
              {importError}
            </p>
          )}

          {importPreview && (
            <div className="tp-import-preview" role="region" aria-label="Import preview">
              <h3>Import preview: {importPreview.fileName}</h3>
              <ul className="tp-import-counts">
                <li><strong>{importPreview.summary.newCount}</strong> new records eligible to import</li>
                <li><strong>{importPreview.summary.alreadyImportedCount}</strong> already imported (will skip)</li>
                <li><strong>{importPreview.summary.conflictCount}</strong> conflicts (will keep existing)</li>
                <li><strong>{importPreview.summary.invalidCount}</strong> invalid records (excluded)</li>
              </ul>

              {importPreview.conflicts.length > 0 && (
                <div className="tp-import-notes">
                  <strong>Conflicts kept untouched:</strong>
                  <ul>
                    {importPreview.conflicts.slice(0, 5).map((c) => (
                      <li key={c.id}>{c.name} ({c.visitedOn}): {c.reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {importPreview.invalid.length > 0 && (
                <div className="tp-import-notes">
                  <strong>Invalid records excluded:</strong>
                  <ul>
                    {importPreview.invalid.slice(0, 5).map((inv) => (
                      <li key={`inv-${inv.index}`}>Row #{inv.index}: {inv.reasons.join('; ')}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="tp-modal-actions">
                <button
                  type="button"
                  className="tp-btn-secondary"
                  disabled={importing}
                  onClick={() => setImportPreview(null)}
                >
                  Cancel import
                </button>
                <button
                  type="button"
                  className="tp-btn-primary"
                  disabled={importing || importPreview.summary.newCount === 0}
                  onClick={handleConfirmImport}
                >
                  {importing ? 'Importing...' : `Import ${importPreview.summary.newCount} new`}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      <VisitRecordModal
        isOpen={modalState.open}
        mode={modalState.mode}
        destination={modalState.destination}
        existingVisit={modalState.existingVisit}
        existingPlaceVisits={visits}
        onClose={() => setModalState({ open: false, mode: 'create', destination: null, existingVisit: null })}
        onSave={handleSaveVisit}
      />
    </main>
  );
}
