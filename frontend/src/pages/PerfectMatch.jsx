import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { findPerfectMatches, getRecommendationFacets } from '../services/api';
import PerfectMatchResultCard from '../components/PerfectMatchResultCard';
import {
  PERFECT_MATCH_STEPS,
  buildMatchPayload,
  countActivePreferenceGroups,
  createInitialPreferences,
  formatAppliedSummaryItems,
  formatGeographicScopeText,
  hasMeaningfulPreference,
  parseInitialInterestFromSearch,
  toggleArraySelection
} from '../utils/perfectMatch';

const RESULTS_PAGE_SIZE = 12;

export default function PerfectMatch() {
  const location = useLocation();
  const [, setSearchParams] = useSearchParams();
  const parsedQueryInterest = useMemo(
    () => parseInitialInterestFromSearch(location.search),
    [location.search]
  );

  const [facets, setFacets] = useState(null);
  const [facetsLoading, setFacetsLoading] = useState(true);
  const [facetsError, setFacetsError] = useState(null);

  // Temporary client-side state only (no localStorage / sessionStorage / DB writes)
  const [step, setStep] = useState(1);
  const [preferences, setPreferences] = useState(() =>
    createInitialPreferences(parsedQueryInterest.interestSlug)
  );
  const [validationError, setValidationError] = useState(null);
  const appliedSearchRef = useRef(location.search);

  const [viewMode, setViewMode] = useState('wizard'); // 'wizard' | 'review' | 'results'
  const [submitting, setSubmitting] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [matchError, setMatchError] = useState(null);
  const [matchData, setMatchData] = useState(null);

  const activeRequestRef = useRef(null);
  const submittingRef = useRef(false);
  const headingRef = useRef(null);

  const loadFacets = useCallback((signal) => {
    setFacetsLoading(true);
    setFacetsError(null);
    getRecommendationFacets({ signal })
      .then((data) => {
        setFacets(data);
        setPreferences((prev) => {
          if (!prev.interests.length) return prev;
          const availableSet = new Set((data?.availableInterests || []).map((o) => o.slug));
          if (!availableSet.size) return prev;
          const valid = prev.interests.filter((slug) => availableSet.has(slug));
          return valid.length === prev.interests.length ? prev : { ...prev, interests: valid };
        });
        setFacetsLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setFacetsError(err.message || 'Unable to load destination preferences right now.');
        setFacetsLoading(false);
      });
  }, []);

  useEffect(() => {
    if (appliedSearchRef.current === location.search) return;
    appliedSearchRef.current = location.search;
    if (parsedQueryInterest.isValid && parsedQueryInterest.interestSlug) {
      // Valid category link overrides stale previously selected interests without altering other preferences
      setPreferences((prev) => ({
        ...prev,
        interests: [parsedQueryInterest.interestSlug]
      }));
      setValidationError(null);
      setMatchError(null);
      setMatchData(null);
      setViewMode('wizard');
      setStep(1);
    }
  }, [location.search, parsedQueryInterest]);

  useEffect(() => {
    document.title = 'Perfect Match — Personalized Destination Discovery | Explore India';
    const controller = new AbortController();
    loadFacets(controller.signal);
    return () => {
      controller.abort();
      if (activeRequestRef.current) {
        activeRequestRef.current.abort();
      }
    };
  }, [loadFacets]);

  const districtsForState = useMemo(() => {
    if (!facets?.availableDistricts || !preferences.stateSlug) return [];
    return facets.availableDistricts.filter((d) => d.stateSlug === preferences.stateSlug);
  }, [facets, preferences.stateSlug]);

  const appliedSummary = useMemo(
    () => formatAppliedSummaryItems(preferences, facets),
    [preferences, facets]
  );

  const selectionLimits = facets?.selectionLimits || {
    interests: 6,
    seasons: 5,
    pace: 3,
    durations: 4
  };

  const canSubmit = hasMeaningfulPreference(preferences);
  const activeCount = countActivePreferenceGroups(preferences);

  const focusHeading = () => {
    if (headingRef.current && typeof headingRef.current.focus === 'function') {
      headingRef.current.focus();
    }
  };

  const handleToggleArray = (field, slug, maxLen) => {
    setValidationError(null);
    setPreferences((prev) => ({
      ...prev,
      [field]: toggleArraySelection(prev[field], slug, maxLen)
    }));
  };

  const handleToggleBoolean = (field) => {
    setValidationError(null);
    setPreferences((prev) => ({ ...prev, [field]: !prev[field] }));
  };

  const handleStateChange = (stateSlug) => {
    setValidationError(null);
    setPreferences((prev) => ({
      ...prev,
      stateSlug,
      districtSlug: ''
    }));
  };

  const handleReset = () => {
    setPreferences(createInitialPreferences());
    setValidationError(null);
    setMatchError(null);
    setMatchData(null);
    setViewMode('wizard');
    setStep(1);
    if (location.search) {
      appliedSearchRef.current = '';
      setSearchParams({}, { replace: true });
    }
    setTimeout(focusHeading, 0);
  };

  const handleRefine = () => {
    setMatchError(null);
    setViewMode('wizard');
    setStep(1);
    setTimeout(focusHeading, 0);
  };

  const runMatch = async ({ page = 1, append = false } = {}) => {
    if (submittingRef.current) return;
    if (!canSubmit) {
      setValidationError('Select at least one meaningful preference before finding matches.');
      setViewMode('wizard');
      return;
    }

    setValidationError(null);
    setMatchError(null);
    submittingRef.current = true;
    if (append) {
      setLoadingMore(true);
    } else {
      setSubmitting(true);
    }

    if (activeRequestRef.current) {
      activeRequestRef.current.abort();
    }
    const controller = new AbortController();
    activeRequestRef.current = controller;

    try {
      const payload = buildMatchPayload(preferences, {
        page,
        limit: RESULTS_PAGE_SIZE
      });
      const response = await findPerfectMatches(payload, { signal: controller.signal });
      setMatchData((prev) => {
        if (!append || !prev) return response;
        return {
          ...response,
          results: [...(prev.results || []), ...(response?.results || [])]
        };
      });
      setViewMode('results');
      if (!append) {
        setTimeout(focusHeading, 0);
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      const serverMsg = Array.isArray(err?.data?.errors) && err.data.errors.length
        ? err.data.errors.join(' ')
        : err.message;
      setMatchError(serverMsg || 'Unable to compute personalized matches right now.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setLoadingMore(false);
    }
  };

  const handleNextStep = () => {
    setValidationError(null);
    if (step < 3) {
      setStep((s) => s + 1);
      setTimeout(focusHeading, 0);
    } else {
      if (!canSubmit) {
        setValidationError('Select at least one meaningful preference before reviewing or submitting.');
        return;
      }
      setViewMode('review');
      setTimeout(focusHeading, 0);
    }
  };

  const handleBackStep = () => {
    setValidationError(null);
    if (viewMode === 'review') {
      setViewMode('wizard');
      setStep(3);
      setTimeout(focusHeading, 0);
      return;
    }
    if (step > 1) {
      setStep((s) => s - 1);
      setTimeout(focusHeading, 0);
    }
  };

  const hasAnyOptions =
    facets &&
    ((facets.availableInterests?.length || 0) > 0 ||
      (facets.availableSeasons?.length || 0) > 0 ||
      (facets.availableTravelSuitability?.length || 0) > 0 ||
      (facets.availablePaceOptions?.length || 0) > 0 ||
      (facets.availableDurationOptions?.length || 0) > 0 ||
      (facets.availableEntryFeeOptions?.length || 0) > 0);

  return (
    <main className="pm-page">
      <div className="pm-container">
        <nav className="pm-breadcrumb" aria-label="Breadcrumb">
          <Link to="/discover" className="pm-breadcrumb-link">
            &larr; Back to Discover
          </Link>
        </nav>

        <header className="pm-hero">
          <h1 className="pm-title" ref={headingRef} tabIndex={-1}>
            {viewMode === 'results' ? 'Your Perfect Matches' : 'Perfect Match'}
          </h1>
          <p className="pm-subtitle">
            {viewMode === 'results'
              ? 'Deterministic recommendations matched strictly against publicly available destination data.'
              : 'Tell us what draws you to a journey and we will rank destinations transparently using verified and derived catalog data.'}
          </p>
          {facets && !facetsError && (
            <p className="pm-scope-note" data-testid="pm-scope-note">
              {formatGeographicScopeText(facets)}
            </p>
          )}
        </header>

        {/* Loading Facets */}
        {facetsLoading && (
          <div className="pm-state-card" role="status" aria-live="polite" data-route-loading="true">
            <div className="pm-spinner" aria-hidden="true" />
            <p>Loading available travel preferences...</p>
          </div>
        )}

        {/* Facets Error */}
        {!facetsLoading && facetsError && (
          <div className="pm-state-card is-error" role="alert">
            <h2>Preferences Unavailable</h2>
            <p>{facetsError}</p>
            <button type="button" className="btn pm-primary-btn" onClick={() => loadFacets()}>
              Retry Loading Options
            </button>
          </div>
        )}

        {/* Empty Catalog */}
        {!facetsLoading && !facetsError && !hasAnyOptions && (
          <div className="pm-state-card">
            <h2>No Preference Options Available</h2>
            <p>There are currently no publicly available destination preference options to search.</p>
            <Link to="/discover" className="btn pm-secondary-btn">Return to Discover</Link>
          </div>
        )}

        {/* Multi-Step Preference Wizard */}
        {!facetsLoading && !facetsError && hasAnyOptions && viewMode === 'wizard' && (
          <section className="pm-panel" aria-label="Travel preference builder">
            {/* Step Progress Indicator */}
            <ol className="pm-stepper" aria-label="Preference steps">
              {PERFECT_MATCH_STEPS.map((s) => {
                const isActive = s.id === step;
                const isCompleted = s.id < step;
                return (
                  <li
                    key={s.id}
                    className={`pm-step-item${isActive ? ' is-active' : ''}${isCompleted ? ' is-completed' : ''}`}
                    aria-current={isActive ? 'step' : undefined}
                  >
                    <button
                      type="button"
                      className="pm-step-btn"
                      onClick={() => {
                        setValidationError(null);
                        setStep(s.id);
                      }}
                    >
                      <span className="pm-step-num" aria-hidden="true">{s.id}</span>
                      <span className="pm-step-label">
                        {s.label}
                        {s.optional && <span className="pm-step-opt"> (optional)</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>

            {/* Step 1: Travel Interests */}
            {step === 1 && (
              <div className="pm-step-body">
                <div className="pm-step-header">
                  <h2>What experiences interest you?</h2>
                  <p>
                    Choose up to {selectionLimits.interests} travel interests. You can also skip ahead and choose
                    suitability, season, or entry-fee preferences instead.
                  </p>
                </div>

                <div className="pm-option-grid" role="group" aria-label="Travel interests">
                  {(facets.availableInterests || []).map((opt) => {
                    const selected = preferences.interests.includes(opt.slug);
                    const disabled = !selected && preferences.interests.length >= selectionLimits.interests;
                    return (
                      <button
                        key={opt.slug}
                        type="button"
                        className={`pm-option-card${selected ? ' is-selected' : ''}`}
                        aria-pressed={selected}
                        disabled={disabled}
                        onClick={() => handleToggleArray('interests', opt.slug, selectionLimits.interests)}
                      >
                        <span className="pm-option-label">{opt.label}</span>
                        <span className="pm-option-count">{opt.count} places</span>
                      </button>
                    );
                  })}
                </div>

                {facets.offbeatDestinationsCount > 0 && (
                  <div className="pm-inline-toggle-row">
                    <button
                      type="button"
                      className={`pm-chip-toggle${preferences.preferOffbeat ? ' is-selected' : ''}`}
                      aria-pressed={preferences.preferOffbeat}
                      onClick={() => handleToggleBoolean('preferOffbeat')}
                    >
                      <span>Prefer offbeat destinations</span>
                      <span className="pm-chip-count">{facets.offbeatDestinationsCount}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Step 2: Travel Suitability, Season, Effort, Duration */}
            {step === 2 && (
              <div className="pm-step-body">
                <div className="pm-step-header">
                  <h2>Suitability, timing &amp; pace</h2>
                  <p>
                    All options in this step are optional. Unknown destination metadata is never assumed positive or negative.
                  </p>
                </div>

                {(facets.availableTravelSuitability || []).length > 0 && (
                  <fieldset className="pm-fieldset">
                    <legend className="pm-legend">Travel Suitability</legend>
                    <p className="pm-field-hint">
                      Only verified family and senior suitability fields are supported. Solo and romantic filters are unavailable pending reliable data.
                    </p>
                    <div className="pm-chip-row">
                      {facets.availableTravelSuitability.map((opt) => {
                        const field = opt.slug === 'family' ? 'familyFriendly' : 'seniorFriendly';
                        const selected = Boolean(preferences[field]);
                        return (
                          <button
                            key={opt.slug}
                            type="button"
                            className={`pm-chip-toggle${selected ? ' is-selected' : ''}`}
                            aria-pressed={selected}
                            onClick={() => handleToggleBoolean(field)}
                          >
                            <span>{opt.label}</span>
                            <span className="pm-chip-count">{opt.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                {(facets.availableSeasons || []).length > 0 && (
                  <fieldset className="pm-fieldset">
                    <legend className="pm-legend">Preferred Season</legend>
                    <div className="pm-chip-row">
                      {facets.availableSeasons.map((opt) => {
                        const selected = preferences.seasons.includes(opt.slug);
                        const disabled = !selected && preferences.seasons.length >= selectionLimits.seasons;
                        return (
                          <button
                            key={opt.slug}
                            type="button"
                            className={`pm-chip-toggle${selected ? ' is-selected' : ''}`}
                            aria-pressed={selected}
                            disabled={disabled}
                            onClick={() => handleToggleArray('seasons', opt.slug, selectionLimits.seasons)}
                          >
                            <span>{opt.label}</span>
                            <span className="pm-chip-count">{opt.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                {(facets.availablePaceOptions || []).length > 0 && (
                  <fieldset className="pm-fieldset">
                    <legend className="pm-legend">Physical Effort</legend>
                    <div className="pm-chip-row">
                      {facets.availablePaceOptions.map((opt) => {
                        const selected = preferences.pace.includes(opt.slug);
                        return (
                          <button
                            key={opt.slug}
                            type="button"
                            className={`pm-chip-toggle${selected ? ' is-selected' : ''}`}
                            aria-pressed={selected}
                            onClick={() => handleToggleArray('pace', opt.slug, selectionLimits.pace)}
                          >
                            <span>{opt.label}</span>
                            <span className="pm-chip-count">{opt.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                {(facets.availableDurationOptions || []).length > 0 && (
                  <fieldset className="pm-fieldset">
                    <legend className="pm-legend">Visit Duration</legend>
                    <div className="pm-chip-row">
                      {facets.availableDurationOptions.map((opt) => {
                        const selected = preferences.durations.includes(opt.slug);
                        return (
                          <button
                            key={opt.slug}
                            type="button"
                            className={`pm-chip-toggle${selected ? ' is-selected' : ''}`}
                            aria-pressed={selected}
                            onClick={() => handleToggleArray('durations', opt.slug, selectionLimits.durations)}
                          >
                            <span>{opt.label}</span>
                            <span className="pm-chip-count">{opt.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}
              </div>
            )}

            {/* Step 3: Location, Entry Fee & Disabled Whole-Trip Budget */}
            {step === 3 && (
              <div className="pm-step-body">
                <div className="pm-step-header">
                  <h2>Location &amp; entry preferences</h2>
                  <p>Narrow by integrated state or district, or choose confirmed entry-fee preference.</p>
                </div>

                <div className="pm-select-grid">
                  <div className="pm-select-group">
                    <label htmlFor="pm-state-select" className="pm-legend">State / UT (optional)</label>
                    <select
                      id="pm-state-select"
                      className="pm-select"
                      value={preferences.stateSlug}
                      onChange={(e) => handleStateChange(e.target.value)}
                    >
                      <option value="">All available states</option>
                      {(facets.availableStates || []).map((st) => (
                        <option key={st.slug} value={st.slug}>
                          {st.name} ({st.count})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="pm-select-group">
                    <label htmlFor="pm-district-select" className="pm-legend">District (optional)</label>
                    <select
                      id="pm-district-select"
                      className="pm-select"
                      value={preferences.districtSlug}
                      disabled={!preferences.stateSlug || districtsForState.length === 0}
                      onChange={(e) => setPreferences((prev) => ({ ...prev, districtSlug: e.target.value }))}
                    >
                      <option value="">
                        {preferences.stateSlug ? 'All districts in selected state' : 'Select a state first'}
                      </option>
                      {districtsForState.map((d) => (
                        <option key={`${d.stateSlug}:${d.slug}`} value={d.slug}>
                          {d.name} ({d.count})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <fieldset className="pm-fieldset">
                  <legend className="pm-legend">Entry Fee Preference</legend>
                  <p className="pm-field-hint">
                    Entry fee applies strictly to attraction tickets, not total travel or stay cost.
                    {facets.entryFeeInformationalCounts?.unconfirmed > 0
                      ? ` ${facets.entryFeeInformationalCounts.unconfirmed} destinations currently have unconfirmed entry fee data.`
                      : ''}
                  </p>
                  <div className="pm-chip-row">
                    {[
                      { slug: 'no-preference', label: 'No preference', count: null },
                      ...(facets.availableEntryFeeOptions || [])
                    ].map((opt) => {
                      const selected = preferences.entryFee === opt.slug;
                      return (
                        <button
                          key={opt.slug}
                          type="button"
                          className={`pm-chip-toggle${selected ? ' is-selected' : ''}`}
                          aria-pressed={selected}
                          onClick={() => {
                            setValidationError(null);
                            setPreferences((prev) => ({ ...prev, entryFee: opt.slug }));
                          }}
                        >
                          <span>{opt.label}</span>
                          {opt.count != null && <span className="pm-chip-count">{opt.count}</span>}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="pm-budget-disabled" aria-disabled="true">
                  <div className="pm-budget-head">
                    <span className="pm-legend">Whole-Trip Budget</span>
                    <span className="pm-coming-badge">Coming Soon</span>
                  </div>
                  <p>
                    {facets.wholeTripBudgetAvailability?.message ||
                      'Whole-trip budget recommendations are coming soon as reliable cost data becomes available.'}
                  </p>
                </div>
              </div>
            )}

            {(validationError || matchError) && (
              <div className="pm-inline-error" role="alert">
                {validationError || matchError}
              </div>
            )}

            <div className="pm-actions-bar">
              <div className="pm-actions-left">
                {step > 1 && (
                  <button type="button" className="btn pm-secondary-btn" onClick={handleBackStep}>
                    Back
                  </button>
                )}
                <button type="button" className="btn pm-ghost-btn" onClick={handleReset}>
                  Reset Preferences
                </button>
              </div>

              <div className="pm-actions-right">
                {activeCount > 0 && (
                  <span className="pm-selected-count" aria-live="polite">
                    {activeCount} group{activeCount === 1 ? '' : 's'} selected
                  </span>
                )}
                {step < 3 && (
                  <button
                    type="button"
                    className="btn pm-secondary-btn"
                    onClick={handleNextStep}
                  >
                    {step === 1 && preferences.interests.length === 0 ? 'Skip Interests' : 'Next'}
                  </button>
                )}
                {step === 3 && (
                  <button
                    type="button"
                    className="btn pm-secondary-btn"
                    disabled={!canSubmit}
                    onClick={handleNextStep}
                  >
                    Review Preferences
                  </button>
                )}
                <button
                  type="button"
                  className="btn pm-primary-btn"
                  disabled={!canSubmit || submitting}
                  onClick={() => runMatch({ page: 1, append: false })}
                >
                  {submitting ? 'Finding Matches...' : 'Find My Perfect Match'}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Review Step */}
        {!facetsLoading && !facetsError && viewMode === 'review' && (
          <section className="pm-panel" aria-label="Review selected preferences">
            <h2>Review Preferences</h2>
            <p className="pm-field-hint">
              Confirm your selections below. Whole-trip budget remains unavailable until reliable cost data is added.
            </p>
            <div className="pm-summary-chips">
              {appliedSummary.map((chip) => (
                <span key={chip.key} className="pm-summary-chip">{chip.label}</span>
              ))}
            </div>

            {matchError && (
              <div className="pm-inline-error" role="alert">{matchError}</div>
            )}

            <div className="pm-actions-bar">
              <div className="pm-actions-left">
                <button type="button" className="btn pm-secondary-btn" onClick={handleBackStep}>
                  Back
                </button>
                <button type="button" className="btn pm-ghost-btn" onClick={handleReset}>
                  Reset Preferences
                </button>
              </div>
              <div className="pm-actions-right">
                <button
                  type="button"
                  className="btn pm-primary-btn"
                  disabled={!canSubmit || submitting}
                  onClick={() => runMatch({ page: 1, append: false })}
                >
                  {submitting ? 'Finding Matches...' : 'Find My Perfect Match'}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Results View */}
        {!facetsLoading && !facetsError && viewMode === 'results' && matchData && (
          <section className="pm-results-section" aria-label="Personalized recommendations">
            <div className="pm-results-toolbar">
              <div className="pm-results-meta">
                <strong>{matchData.pagination?.totalCount || 0}</strong> matching destination
                {matchData.pagination?.totalCount === 1 ? '' : 's'}
                {matchData.meta?.evaluatedCandidates != null && (
                  <span className="pm-results-eval-note">
                    {' '}from {matchData.meta.evaluatedCandidates} publicly available candidate
                    {matchData.meta.evaluatedCandidates === 1 ? '' : 's'}
                  </span>
                )}
              </div>
              <div className="pm-results-actions">
                <button type="button" className="btn pm-secondary-btn" onClick={handleRefine}>
                  Refine Preferences
                </button>
                <button type="button" className="btn pm-ghost-btn" onClick={handleReset}>
                  Start Again
                </button>
              </div>
            </div>

            {appliedSummary.length > 0 && (
              <div className="pm-summary-chips pm-results-chips" aria-label="Applied preferences">
                {appliedSummary.map((chip) => (
                  <span key={chip.key} className="pm-summary-chip">{chip.label}</span>
                ))}
              </div>
            )}

            {matchError && (
              <div className="pm-inline-error" role="alert">{matchError}</div>
            )}

            {Array.isArray(matchData.results) && matchData.results.length > 0 ? (
              <>
                <div className="pm-results-grid" data-testid="pm-results-grid">
                  {matchData.results.map((item, idx) => (
                    <PerfectMatchResultCard key={item.id} item={item} index={idx} />
                  ))}
                </div>

                {matchData.pagination?.hasMore && (
                  <div className="pm-load-more-wrap">
                    <button
                      type="button"
                      className="btn pm-secondary-btn"
                      disabled={loadingMore}
                      onClick={() =>
                        runMatch({
                          page: (matchData.pagination?.page || 1) + 1,
                          append: true
                        })
                      }
                    >
                      {loadingMore ? 'Loading more...' : 'Load More Matches'}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="pm-state-card" data-testid="pm-empty-state">
                <h2>No Matching Destinations Found</h2>
                <p>
                  No eligible destinations matched your current combination of preferences.
                  {matchData.meta?.excludedBySuitabilityConflict > 0
                    ? ` ${matchData.meta.excludedBySuitabilityConflict} destination(s) were excluded due to explicit suitability warnings.`
                    : ''}
                  {matchData.meta?.insufficientDataCount > 0
                    ? ` ${matchData.meta.insufficientDataCount} candidate(s) lacked sufficient metadata to evaluate your selected criteria.`
                    : ''}
                </p>
                <div className="pm-empty-actions">
                  <button type="button" className="btn pm-primary-btn" onClick={handleRefine}>
                    Broaden Preferences
                  </button>
                  <button type="button" className="btn pm-secondary-btn" onClick={handleReset}>
                    Start Again
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
