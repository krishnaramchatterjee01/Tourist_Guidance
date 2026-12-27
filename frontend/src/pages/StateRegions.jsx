import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { getStates } from '../services/api';
import RegionCard from '../components/RegionCard';
import { useCardReveal } from '../hooks/useCardReveal';
import { useHeadingReveal } from '../hooks/useHeadingReveal';
import {
  STATE_DIRECTORY_LANDING_PATH,
  STATE_CATEGORY_TABS,
  parseStateDirectoryCategory,
  buildStateRegionsUrl,
  filterAndSortRegions
} from '../utils/stateDirectory';

export default function StateRegions() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const rawCategory = searchParams.get('category') || '';
  const urlSearch = searchParams.get('search') || '';
  const categoryState = parseStateDirectoryCategory(rawCategory);
  const [searchInput, setSearchInput] = useState(urlSearch);

  const [regions, setRegions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const containerRef = useRef(null);

  useEffect(() => {
    setSearchInput(urlSearch);
  }, [urlSearch]);

  const fetchRegions = useCallback((signal) => {
    setLoading(true);
    setError(null);

    getStates(null, { signal })
      .then((data) => {
        setRegions(data);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Unable to connect to the tourism database');
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchRegions(controller.signal);
    return () => controller.abort();
  }, [fetchRegions]);

  useEffect(() => {
    if (!categoryState.valid) {
      document.title = 'Invalid Region Category — Explore India';
      return;
    }
    document.title = `${categoryState.tab.title} — Explore India`;
  }, [categoryState.valid, categoryState.tab]);

  const categoryRegions = useMemo(() => {
    if (!categoryState.valid) return [];
    return filterAndSortRegions(regions, { category: categoryState.key });
  }, [regions, categoryState.valid, categoryState.key]);

  const filteredRegions = useMemo(() => {
    if (!categoryState.valid) return [];
    return filterAndSortRegions(regions, {
      category: categoryState.key,
      search: searchInput
    });
  }, [regions, categoryState.valid, categoryState.key, searchInput]);

  const handleSearchChange = (e) => {
    const val = e.target.value;
    setSearchInput(val);
    if (!categoryState.valid) return;
    const next = new URLSearchParams(searchParams);
    if (val.trim()) {
      next.set('search', val);
    } else {
      next.delete('search');
    }
    if (!next.get('category')) {
      next.set('category', categoryState.key);
    }
    setSearchParams(next, { replace: true });
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const targetCategory = categoryState.valid ? categoryState.key : 'all';
    navigate(buildStateRegionsUrl({ category: targetCategory, search: searchInput }));
  };

  const handleClearSearch = () => {
    setSearchInput('');
    const targetCategory = categoryState.valid ? categoryState.key : 'all';
    navigate(buildStateRegionsUrl({ category: targetCategory }));
  };

  const handleResetAll = () => {
    setSearchInput('');
    const targetCategory = categoryState.valid ? categoryState.key : 'all';
    navigate(buildStateRegionsUrl({ category: targetCategory }));
  };

  const trimmedQuery = searchInput.trim();
  const activeTab = categoryState.tab;
  const searchPlaceholder = activeTab?.searchPlaceholder || 'Search regions, states, or capitals...';

  useHeadingReveal(containerRef, {
    groups: [
      {
        scopeSelector: '.states-listing-heading-block',
        headingSelector: '#states-listing-heading',
        subheadingSelector: '.states-listing-subtitle'
      }
    ],
    deps: [categoryState.valid, categoryState.key]
  });

  useCardReveal(containerRef, {
    family: 'state-card',
    selector: '.state-card',
    enabled: !loading && !error && categoryState.valid && filteredRegions.length > 0,
    deps: [filteredRegions.length, categoryState.key, trimmedQuery]
  });

  return (
    <main className="states-listing-page" id="main-content" ref={containerRef}>
      {/* Dedicated Listing Page Header (structurally independent from Landing Hero) */}
      <header className="states-listing-header">
        <div className="states-listing-top-bar">
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <Link to="/">Home</Link>
            <span className="separator">/</span>
            <Link to={STATE_DIRECTORY_LANDING_PATH}>States</Link>
            <span className="separator">/</span>
            <span className="current">
              {categoryState.valid ? activeTab.title : 'Region Directory'}
            </span>
          </nav>

          <Link to={STATE_DIRECTORY_LANDING_PATH} className="states-listing-back-btn">
            ← Back to State Directory
          </Link>
        </div>

        <div className="states-listing-heading-block">
          <h1 className="states-listing-title" id="states-listing-heading">
            {categoryState.valid ? activeTab.title : 'Unsupported Region Category'}
          </h1>
          <p className="states-listing-subtitle">
            {categoryState.valid
              ? activeTab.subtitle
              : 'Select a valid region category below to browse Indian states and union territories.'}
          </p>
        </div>

        {categoryState.valid && (
          <form
            className="search-container directory-search-form states-listing-search"
            onSubmit={handleSearchSubmit}
          >
            <div className="search-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
            </div>
            <input
              type="text"
              id="state-search-input"
              className="search-input"
              value={searchInput}
              onChange={handleSearchChange}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              autoComplete="off"
            />
            {searchInput && (
              <button
                className="directory-clear-btn"
                id="state-search-clear"
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search"
              >
                Clear
              </button>
            )}
            <button
              className="directory-submit-btn"
              id="state-search-submit"
              type="submit"
              aria-label="Search regions"
            >
              Search
            </button>
          </form>
        )}
      </header>

      <section className="states-listing-results">
        {!categoryState.valid ? (
          <div className="no-results-card" id="invalid-region-category" style={{ display: 'block', maxWidth: '640px', margin: '12px auto 40px' }}>
            <div className="no-results-icon" aria-hidden="true">🧭</div>
            <h2>Unsupported Region Category</h2>
            <p>
              The region category &ldquo;{categoryState.requestedCategory}&rdquo; is not valid. Choose a region directory below:
            </p>
            <div className="dl-error-actions" style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap', marginTop: '18px' }}>
              <Link to={buildStateRegionsUrl({ category: 'all' })} className="btn">
                All
              </Link>
              <Link to={buildStateRegionsUrl({ category: 'states' })} className="btn btn-outline">
                28 States
              </Link>
              <Link to={buildStateRegionsUrl({ category: 'union-territories' })} className="btn btn-outline">
                8 Union Territories
              </Link>
              <Link to={STATE_DIRECTORY_LANDING_PATH} className="btn btn-outline">
                Back to State Directory
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="directory-stats-bar states-listing-stats">
              <div className="directory-count" id="directory-region-count">
                {loading
                  ? 'Loading regions...'
                  : (
                    <>
                      Showing <span id="visible-count">{filteredRegions.length}</span> of {categoryRegions.length} Regions
                    </>
                  )}
              </div>
              <div className="directory-hint-text">
                {trimmedQuery
                  ? `Filtered in ${activeTab.title} for "${trimmedQuery}"`
                  : 'Click any card to explore'}
              </div>
            </div>

            {loading && (
              <div data-route-loading="true" style={{ textAlign: 'center', padding: '60px 20px' }}>
                <div style={{
                  width: '40px',
                  height: '40px',
                  border: '3px solid rgba(0, 113, 227, 0.2)',
                  borderTopColor: 'var(--accent)',
                  borderRadius: '50%',
                  margin: '0 auto 16px',
                  animation: 'spin 0.8s linear infinite'
                }} />
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
                  Loading {activeTab.title}...
                </p>
              </div>
            )}

            {error && !loading && (
              <div className="no-results-card" style={{ display: 'block', maxWidth: '600px', margin: '40px auto' }}>
                <div className="no-results-icon">⚠️</div>
                <h3>Service Unavailable</h3>
                <p>{error}</p>
                <button className="btn" type="button" onClick={() => fetchRegions()}>
                  Retry Connection
                </button>
              </div>
            )}

            {!loading && !error && filteredRegions.length > 0 && (
              <div className="states-grid" id="states-grid">
                {filteredRegions.map((region, idx) => (
                  <RegionCard
                    key={`${region.category}-${region.name}-${idx}`}
                    region={region}
                    eager={idx < 6}
                  />
                ))}
              </div>
            )}

            {!loading && !error && filteredRegions.length === 0 && (
              <div className="no-results-card" id="no-states-found" style={{ display: 'block' }}>
                <div className="no-results-icon">🔍</div>
                <h3>No Regions Found</h3>
                <p id="no-states-text">
                  No matching regions were found in {activeTab.title}. Try another search or clear filters.
                </p>
                <button className="btn" id="reset-state-search-btn" type="button" onClick={handleResetAll}>
                  Reset Search
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
