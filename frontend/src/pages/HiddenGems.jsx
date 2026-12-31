import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { getHiddenGems, getHiddenGemsFacets } from '../services/api';
import HiddenGemCard from '../components/HiddenGemCard';
import {
  HIDDEN_GEMS_PAGE_SIZE,
  parseHiddenGemsSearchParams,
  buildHiddenGemsSearchParams,
  toggleInterestSelection,
  hasActiveHiddenGemsFilters,
  buildContextualSummaryText
} from '../utils/hiddenGems';

export default function HiddenGems() {
  const location = useLocation();
  const [, setSearchParams] = useSearchParams();

  const urlState = useMemo(
    () => parseHiddenGemsSearchParams(location.search),
    [location.search]
  );

  const [facets, setFacets] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [errorStatus, setErrorStatus] = useState(null);
  const [retryToken, setRetryToken] = useState(0);

  const resultsRef = useRef(null);
  const explorerRef = useRef(null);

  useEffect(() => {
    document.title = 'Hidden Gems — Offbeat Destination Discovery | Explore India';
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setErrorStatus(null);

    const requestFilters = {
      interests: urlState.interests,
      state: urlState.state,
      district: urlState.district,
      season: urlState.season
    };

    Promise.all([
      getHiddenGemsFacets({ ...requestFilters, signal: controller.signal }),
      getHiddenGems({
        ...requestFilters,
        page: urlState.page,
        limit: HIDDEN_GEMS_PAGE_SIZE,
        signal: controller.signal
      })
    ])
      .then(([facetsData, listData]) => {
        if (controller.signal.aborted) return;
        setFacets(facetsData);
        setResult(listData);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError' || controller.signal.aborted) return;
        setError(err.message || 'Unable to load Hidden Gems right now.');
        setErrorStatus(err.status || null);
        setResult(null);
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    urlState.interests.join(','),
    urlState.state,
    urlState.district,
    urlState.season,
    urlState.page,
    retryToken
  ]);

  const commitFilters = useCallback(
    (next) => {
      const params = buildHiddenGemsSearchParams(next);
      setSearchParams(params);
    },
    [setSearchParams]
  );

  const handleToggleInterest = useCallback(
    (slug) => {
      const nextInterests = toggleInterestSelection(urlState.interests, slug);
      commitFilters({
        interests: nextInterests,
        state: urlState.state,
        district: urlState.district,
        season: urlState.season,
        page: 1
      });
    },
    [urlState, commitFilters]
  );

  const handleSelectSingleInterest = useCallback(
    (slug) => {
      commitFilters({
        interests: [slug],
        state: urlState.state,
        district: urlState.district,
        season: urlState.season,
        page: 1
      });
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [urlState, commitFilters]
  );

  const handleStateChange = useCallback(
    (nextState) => {
      // Changing State always resets dependent District and pagination
      commitFilters({
        interests: urlState.interests,
        state: nextState,
        district: '',
        season: urlState.season,
        page: 1
      });
    },
    [urlState, commitFilters]
  );

  const handleDistrictChange = useCallback(
    (nextDistrict) => {
      if (!urlState.state) return;
      commitFilters({
        interests: urlState.interests,
        state: urlState.state,
        district: nextDistrict,
        season: urlState.season,
        page: 1
      });
    },
    [urlState, commitFilters]
  );

  const handleSeasonChange = useCallback(
    (nextSeason) => {
      commitFilters({
        interests: urlState.interests,
        state: urlState.state,
        district: urlState.district,
        season: nextSeason,
        page: 1
      });
    },
    [urlState, commitFilters]
  );

  const handleSelectRegion = useCallback(
    (stateSlug, districtSlug = '') => {
      commitFilters({
        interests: urlState.interests,
        state: stateSlug,
        district: districtSlug,
        season: urlState.season,
        page: 1
      });
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [urlState, commitFilters]
  );

  const handleClearAll = useCallback(() => {
    setSearchParams(new URLSearchParams());
  }, [setSearchParams]);

  const handlePageChange = useCallback(
    (nextPage) => {
      commitFilters({
        interests: urlState.interests,
        state: urlState.state,
        district: urlState.district,
        season: urlState.season,
        page: nextPage
      });
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [urlState, commitFilters]
  );

  const activeFilters = hasActiveHiddenGemsFilters(urlState);
  const items = result?.items || [];
  const pagination = result?.pagination || null;
  const totalEligible = facets?.totalEligible ?? result?.totalEligible ?? null;
  const populatedInterests = useMemo(
    () => (facets?.interests || []).filter((o) => o.available),
    [facets]
  );
  const populatedRegions = facets?.populatedRegions || [];
  const stateOptions = facets?.states || [];
  const districtOptions = urlState.state ? (facets?.districts || []) : [];
  const seasonOptions = facets?.seasons || [];
  const contextSummary = useMemo(
    () => buildContextualSummaryText(urlState, facets),
    [urlState, facets]
  );

  const accessibilitySummary = facets?.accessibilitySummary || null;
  const imageSummary = facets?.imageSummary || null;

  return (
    <main
      className="hg-page"
      data-route-loading={loading ? 'true' : 'false'}
    >
      <div className="hg-container">
        <nav className="hg-breadcrumb" aria-label="Breadcrumb">
          <Link to="/discover" className="hg-breadcrumb-link">
            <span aria-hidden="true">&larr;</span>
            <span>Back to Discover</span>
          </Link>
        </nav>

        {/* SECTION 01 — HERO & INTRODUCTION */}
        <header className="hg-hero">
          <p className="hg-eyebrow">Discover · Offbeat Destinations</p>
          <h1 className="hg-title">Hidden Gems</h1>
          <p className="hg-subtitle">
            Explore publicly eligible offbeat destinations through real geographical context,
            recorded seasonal guidance, transparent access advisories, and linked reference
            sources — without fabricated rankings or unverified safety claims.
          </p>

          <div className="hg-hero-stats" aria-live="polite">
            {totalEligible !== null && (
              <span className="hg-stat-pill">
                {totalEligible} eligible offbeat {totalEligible === 1 ? 'destination' : 'destinations'}
              </span>
            )}
            {populatedRegions.length > 0 && (
              <span className="hg-stat-pill">
                {populatedRegions.length} {populatedRegions.length === 1 ? 'state' : 'states/UTs'} currently populated
              </span>
            )}
            {imageSummary && imageSummary.withoutActivePrimaryImage > 0 && (
              <span className="hg-stat-pill">
                {imageSummary.withActivePrimaryImage} with catalog photos · {imageSummary.withoutActivePrimaryImage} pending photo
              </span>
            )}
          </div>

          {facets?.meta?.coverageNote && (
            <p className="hg-coverage-note">{facets.meta.coverageNote}</p>
          )}

          <a
            href="#hg-explorer"
            className="hg-hero-cta"
            onClick={(e) => {
              e.preventDefault();
              explorerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            Start contextual exploration
          </a>
        </header>

        {/* SECTION 02 — CONTEXTUAL EXPLORATION */}
        <section
          id="hg-explorer"
          ref={explorerRef}
          className="hg-panel"
          aria-labelledby="hg-explorer-heading"
        >
          <div className="hg-section-head">
            <h2 id="hg-explorer-heading" className="hg-section-title">
              Explore by context
            </h2>
            <p className="hg-section-sub">
              Combine multiple interests (OR) with State, District, and Season (AND).
            </p>
          </div>

          {urlState.hasInvalidDistrictWithoutState && (
            <p className="hg-inline-alert" role="status">
              Select a State first to filter by District. Showing results without an orphaned
              District parameter.
            </p>
          )}

          <div className="hg-filter-grid">
            <div className="hg-field">
              <label htmlFor="hg-state-select" className="hg-field-label">
                State
              </label>
              <select
                id="hg-state-select"
                className="hg-select"
                value={urlState.state}
                onChange={(e) => handleStateChange(e.target.value)}
                disabled={!facets && loading}
              >
                <option value="">All available states</option>
                {stateOptions.map((st) => (
                  <option key={st.slug} value={st.slug}>
                    {st.name} ({st.count})
                  </option>
                ))}
              </select>
            </div>

            <div className="hg-field">
              <label htmlFor="hg-district-select" className="hg-field-label">
                District
              </label>
              <select
                id="hg-district-select"
                className="hg-select"
                value={urlState.district}
                onChange={(e) => handleDistrictChange(e.target.value)}
                disabled={!urlState.state || districtOptions.length === 0}
              >
                <option value="">
                  {urlState.state ? 'All districts in selected state' : 'Select a state first'}
                </option>
                {districtOptions.map((dist) => (
                  <option key={dist.slug} value={dist.slug}>
                    {dist.name} ({dist.count})
                  </option>
                ))}
              </select>
            </div>

            <div className="hg-field">
              <label htmlFor="hg-season-select" className="hg-field-label">
                Recorded season
              </label>
              <select
                id="hg-season-select"
                className="hg-select"
                value={urlState.season}
                onChange={(e) => handleSeasonChange(e.target.value)}
                disabled={!facets && loading}
              >
                <option value="">Any recorded season</option>
                {seasonOptions.map((se) => (
                  <option key={se.slug} value={se.slug} disabled={!se.available && urlState.season !== se.slug}>
                    {se.label} ({se.count})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="hg-interests-block">
            <span className="hg-field-label" id="hg-interests-label">
              Interests (multi-select · matches any selected interest)
            </span>
            <div className="hg-interest-pills" role="group" aria-labelledby="hg-interests-label">
              {(facets?.interests || []).map((opt) => {
                const isActive = urlState.interests.includes(opt.slug);
                const isDisabled = !opt.available && !isActive;
                return (
                  <button
                    key={opt.slug}
                    type="button"
                    aria-pressed={isActive}
                    disabled={isDisabled}
                    className={`hg-filter-chip${isActive ? ' is-active' : ''}`}
                    onClick={() => handleToggleInterest(opt.slug)}
                    title={isDisabled ? 'No eligible Hidden Gems match this interest in the current context' : undefined}
                  >
                    <span>{opt.label}</span>
                    <span className="hg-chip-count">{opt.count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="hg-filter-footer">
            <p className="hg-context-note">
              {facets?.meta?.multiLabelInterestsNote ||
                'Destinations may belong to multiple interests, so interest counts can exceed total unique destinations.'}
            </p>
            {activeFilters && (
              <button
                type="button"
                className="hg-clear-btn"
                onClick={handleClearAll}
              >
                Clear all filters
              </button>
            )}
          </div>
        </section>

        {/* SECTION 03 & 04 — LIVE INTEREST & REGIONAL PATHWAYS */}
        {(populatedInterests.length > 0 || populatedRegions.length > 0) && (
          <div className="hg-pathways-grid">
            {populatedInterests.length > 0 && (
              <section className="hg-panel" aria-labelledby="hg-interest-pathways-heading">
                <div className="hg-section-head">
                  <h2 id="hg-interest-pathways-heading" className="hg-section-title">
                    Interest pathways
                  </h2>
                  <p className="hg-section-sub">Populated categories from live data</p>
                </div>
                <div className="hg-pathway-list">
                  {populatedInterests.map((opt) => {
                    const active = urlState.interests.includes(opt.slug);
                    return (
                      <button
                        key={opt.slug}
                        type="button"
                        className={`hg-pathway-card${active ? ' is-active' : ''}`}
                        onClick={() => handleSelectSingleInterest(opt.slug)}
                      >
                        <span className="hg-pathway-name">{opt.label}</span>
                        <span className="hg-pathway-count">
                          {opt.count} {opt.count === 1 ? 'destination' : 'destinations'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {populatedRegions.length > 0 && (
              <section className="hg-panel" aria-labelledby="hg-regional-pathways-heading">
                <div className="hg-section-head">
                  <h2 id="hg-regional-pathways-heading" className="hg-section-title">
                    Regional discovery
                  </h2>
                  <p className="hg-section-sub">Only regions with eligible destinations</p>
                </div>
                {populatedRegions.map((region) => (
                  <div key={region.stateSlug} className="hg-region-block">
                    <button
                      type="button"
                      className={`hg-pathway-card${
                        urlState.state === region.stateSlug && !urlState.district ? ' is-active' : ''
                      }`}
                      onClick={() => handleSelectRegion(region.stateSlug, '')}
                    >
                      <span className="hg-pathway-name">All in {region.stateName}</span>
                      <span className="hg-pathway-count">
                        {region.count} eligible offbeat {region.count === 1 ? 'destination' : 'destinations'}
                      </span>
                    </button>
                    <div className="hg-region-districts">
                      {region.districts.map((dist) => {
                        const distActive =
                          urlState.state === region.stateSlug && urlState.district === dist.districtSlug;
                        return (
                          <button
                            key={dist.districtSlug}
                            type="button"
                            className={`hg-filter-chip${distActive ? ' is-active' : ''}`}
                            onClick={() => handleSelectRegion(region.stateSlug, dist.districtSlug)}
                          >
                            <span>{dist.districtName}</span>
                            <span className="hg-chip-count">{dist.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {facets?.meta?.coverageNote && (
                  <p className="hg-region-note">{facets.meta.coverageNote}</p>
                )}
              </section>
            )}
          </div>
        )}

        {/* SECTION 05 — HIDDEN GEMS COLLECTION */}
        <section
          ref={resultsRef}
          className="hg-results-section"
          aria-labelledby="hg-results-heading"
          aria-busy={loading}
        >
          <div className="hg-results-bar">
            <div>
              <h2 id="hg-results-heading" className="hg-section-title">
                Eligible Hidden Gems
              </h2>
              <p className="hg-results-summary" aria-live="polite">
                {error
                  ? 'Unable to load destinations for the current query.'
                  : loading
                    ? 'Loading eligible offbeat destinations…'
                    : contextSummary}
              </p>
            </div>
            {pagination && !loading && !error && (
              <span className="hg-results-count" aria-live="polite">
                {pagination.totalCount} {pagination.totalCount === 1 ? 'match' : 'matches'}
                {pagination.totalPages > 1 ? ` · Page ${pagination.page} of ${pagination.totalPages}` : ''}
              </span>
            )}
          </div>

          {loading && (
            <div className="hg-skeleton-grid" aria-label="Loading Hidden Gems">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="hg-skeleton-card" />
              ))}
            </div>
          )}

          {!loading && error && (
            <div className="hg-state-box" role="alert">
              <h3 className="hg-state-title">
                {errorStatus === 400 ? 'Invalid filter combination' : 'Could not load Hidden Gems'}
              </h3>
              <p className="hg-state-text">{error}</p>
              <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
                {errorStatus === 400 ? (
                  <button type="button" className="hg-clear-btn" onClick={handleClearAll}>
                    Reset filters
                  </button>
                ) : (
                  <button
                    type="button"
                    className="hg-clear-btn"
                    onClick={() => setRetryToken((t) => t + 1)}
                  >
                    Try again
                  </button>
                )}
              </div>
            </div>
          )}

          {!loading && !error && items.length === 0 && (
            <div className="hg-state-box" role="status">
              <h3 className="hg-state-title">
                {totalEligible === 0
                  ? 'No eligible Hidden Gems available yet'
                  : 'No destinations match the selected context'}
              </h3>
              <p className="hg-state-text">
                {totalEligible === 0
                  ? 'There are currently no publicly eligible offbeat destinations published in the catalog.'
                  : 'Selected filters remain active so you never see unrelated results unexpectedly. Adjust one or more filters or clear all selections to browse the full catalog.'}
              </p>
              {activeFilters && (
                <button type="button" className="hg-clear-btn" onClick={handleClearAll}>
                  Clear all filters
                </button>
              )}
            </div>
          )}

          {!loading && !error && items.length > 0 && (
            <>
              <div className="hg-grid">
                {items.map((place) => (
                  <HiddenGemCard
                    key={place.id}
                    place={place}
                    onSelectInterest={handleSelectSingleInterest}
                    onSelectRegion={handleSelectRegion}
                  />
                ))}
              </div>

              {pagination && pagination.totalPages > 1 && (
                <nav className="hg-pagination" aria-label="Hidden Gems pagination">
                  <button
                    type="button"
                    className="hg-page-btn"
                    disabled={!pagination.hasPrevious}
                    onClick={() => handlePageChange(Math.max(1, pagination.page - 1))}
                  >
                    Previous
                  </button>
                  <span className="hg-page-status">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    className="hg-page-btn"
                    disabled={!pagination.hasMore}
                    onClick={() => handlePageChange(pagination.page + 1)}
                  >
                    Next
                  </button>
                </nav>
              )}
            </>
          )}
        </section>

        {/* SECTION 06 — TRUST, DATA TRANSPARENCY & LIMITATIONS */}
        <section className="hg-panel" style={{ marginTop: '28px' }} aria-labelledby="hg-trust-heading">
          <div className="hg-section-head">
            <h2 id="hg-trust-heading" className="hg-section-title">
              Data transparency &amp; travel notes
            </h2>
            <p className="hg-section-sub">How Hidden Gems represents recorded information</p>
          </div>
          <div className="hg-trust-grid">
            <article className="hg-trust-card">
              <h3 className="hg-trust-title">Eligibility &amp; advisories</h3>
              <p className="hg-trust-text">
                Lists only records marked offbeat with public publication status. Significant
                hazards, permit requirements, seasonal windows, and unconfirmed entry fees remain
                explicitly labelled rather than suppressed.
              </p>
            </article>
            <article className="hg-trust-card">
              <h3 className="hg-trust-title">Recorded physical terrain</h3>
              <p className="hg-trust-text">
                {accessibilitySummary
                  ? `Across current eligible entries: ${accessibilitySummary.easy} easy, ${accessibilitySummary.moderate} moderate, and ${accessibilitySummary.difficult} difficult${
                      accessibilitySummary.unknown > 0 ? `, ${accessibilitySummary.unknown} unconfirmed` : ''
                    }. Mobility or family suitability is never assumed from missing data.`
                  : 'Physical effort labels reflect recorded terrain difficulty only; missing data is never treated as confirmed accessible.'}
              </p>
            </article>
            <article className="hg-trust-card">
              <h3 className="hg-trust-title">Seasonal wording &amp; photos</h3>
              <p className="hg-trust-text">
                Seasonal filters normalize recorded best-time-to-visit text; shared regional wording
                is shown as recorded rather than as independently verified spot-level dates. Missing
                photos display an honest placeholder.
              </p>
            </article>
          </div>
        </section>
      </div>
    </main>
  );
}
