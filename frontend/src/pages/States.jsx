import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { getStates } from '../services/api';
import { regionsData } from '../data/regionsData';
import { useHeadingReveal } from '../hooks/useHeadingReveal';
import {
  STATE_CATEGORY_TABS,
  buildStateRegionsUrl,
  getRegionTargetUrl,
  filterAndSortRegions,
  getRegionAutocompleteMatches
} from '../utils/stateDirectory';

export default function States() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const initialQuery = searchParams.get('search') || '';
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);
  const blurTimerRef = useRef(null);

  const [regions, setRegions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const headingContainerRef = useRef(null);

  useHeadingReveal(headingContainerRef, {
    groups: [
      {
        headingSelector: '.directory-title',
        subheadingSelector: '.directory-subtitle'
      }
    ]
  });

  const fetchRegions = useCallback((signal) => {
    setLoading(true);
    setError(null);

    getStates(null, { signal })
      .then((data) => {
        setRegions(Array.isArray(data) ? data : []);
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
    document.title = 'Explore India by State — 28 States & 8 Union Territories';

    const controller = new AbortController();
    fetchRegions(controller.signal);

    return () => {
      controller.abort();
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    };
  }, [fetchRegions]);

  useEffect(() => {
    const q = searchParams.get('search');
    if (q !== null && q !== searchQuery) {
      setSearchQuery(q);
    }
  }, [searchParams]);

  const dedupedRegions = useMemo(() => {
    const source = regions.length > 0 ? regions : regionsData;
    return filterAndSortRegions(source, { category: 'all' });
  }, [regions]);

  const trimmedQuery = searchQuery.trim();

  const suggestions = useMemo(
    () => getRegionAutocompleteMatches(dedupedRegions, trimmedQuery, 6),
    [dedupedRegions, trimmedQuery]
  );

  const handleSearchChange = (e) => {
    const nextVal = e.target.value;
    setSearchQuery(nextVal);
    setActiveSuggestionIdx(-1);
    setIsSuggestionsOpen(nextVal.trim().length > 0);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    if (isSuggestionsOpen && activeSuggestionIdx >= 0 && suggestions[activeSuggestionIdx]) {
      setIsSuggestionsOpen(false);
      navigate(getRegionTargetUrl(suggestions[activeSuggestionIdx]));
      return;
    }
    setIsSuggestionsOpen(false);
    navigate(buildStateRegionsUrl({ category: 'all', search: trimmedQuery }));
  };

  const handleKeyDown = (e) => {
    if (!isSuggestionsOpen || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev + 1 < suggestions.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev - 1 >= 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === 'Escape') {
      setIsSuggestionsOpen(false);
      setActiveSuggestionIdx(-1);
    }
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setIsSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
    if (searchParams.has('search')) {
      setSearchParams({});
    }
  };

  return (
    <main className="states-landing-page" id="main-content">
      <section className="states-landing-stage" aria-label="Explore India by State directory">
        {/* Layer 1: Owner-Approved Aesthetic Indian Map Background */}
        <div className="states-landing-bg" aria-hidden="true">
          <img
            src="/images/state-directory-india-background.webp"
            alt=""
            className="states-landing-bg-img"
            loading="eager"
            decoding="async"
            fetchPriority="high"
          />
        </div>

        {/* Layer 2: Adaptive Light/Dark Contrast Scrim */}
        <div className="states-landing-overlay" aria-hidden="true" />

        {/* Layer 3: Foreground Interactive Content */}
        <div className="states-landing-content" ref={headingContainerRef}>
          <span className="directory-badge">Complete Pan-India Directory</span>
          <h1 className="directory-title">Explore India by State</h1>
          <p className="directory-subtitle">
            Discover the 28 vibrant states and 8 union territories of India, each rich in distinctive culture, heritage, and landscapes.
          </p>

          {/* Route-Based Region Search Bar */}
          <form
            className="search-container directory-search-form"
            onSubmit={handleSearchSubmit}
            style={{ maxWidth: '600px', margin: '0 auto' }}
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
              value={searchQuery}
              onChange={handleSearchChange}
              onFocus={() => {
                if (trimmedQuery) setIsSuggestionsOpen(true);
              }}
              onBlur={() => {
                blurTimerRef.current = setTimeout(() => setIsSuggestionsOpen(false), 160);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search states, capitals, or union territories..."
              aria-label="Search states, capitals, or union territories"
              autoComplete="off"
            />
            {searchQuery && (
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

            {isSuggestionsOpen && trimmedQuery && (
              <div
                className="search-suggestions visible state-search-suggestions"
                id="state-search-suggestions"
                data-lenis-prevent=""
                role="listbox"
                aria-label="Matching states and union territories"
              >
                {suggestions.length > 0 ? (
                  <>
                    {suggestions.map((region, idx) => (
                      <div
                        key={`${region.category}-${region.name}`}
                        className={`suggestion-item ${idx === activeSuggestionIdx ? 'active' : ''}`}
                        role="option"
                        aria-selected={idx === activeSuggestionIdx}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setIsSuggestionsOpen(false);
                          navigate(getRegionTargetUrl(region));
                        }}
                      >
                        <span className="suggestion-title">{region.name}</span>
                        <span className="suggestion-meta">
                          {region.capital ? `Capital: ${region.capital} • ` : ''}
                          {region.category === 'ut' ? 'Union Territory' : 'State'}
                        </span>
                      </div>
                    ))}
                    <div
                      className="suggestion-item state-search-all-item"
                      role="option"
                      aria-selected={false}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setIsSuggestionsOpen(false);
                        navigate(buildStateRegionsUrl({ category: 'all', search: trimmedQuery }));
                      }}
                    >
                      <span className="suggestion-title">
                        View matching regions for &ldquo;{trimmedQuery}&rdquo;
                      </span>
                      <span className="suggestion-meta">Open Directory Listing</span>
                    </div>
                  </>
                ) : (
                  <div
                    className="suggestion-item"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setIsSuggestionsOpen(false);
                      navigate(buildStateRegionsUrl({ category: 'all', search: trimmedQuery }));
                    }}
                  >
                    <span className="suggestion-title">Search for &ldquo;{trimmedQuery}&rdquo;</span>
                    <span className="suggestion-meta">View results in Region Directory</span>
                  </div>
                )}
              </div>
            )}
          </form>

          {/* Enlarged Primary Category Navigation Buttons */}
          <nav
            className="states-category-cta-group"
            data-lenis-prevent-horizontal=""
            aria-label="Browse Indian states and union territories"
          >
            {STATE_CATEGORY_TABS.map((tab) => (
              <Link
                key={tab.key}
                to={buildStateRegionsUrl({ category: tab.key, search: trimmedQuery })}
                className="states-category-btn"
                data-category={tab.key}
              >
                {tab.label}
              </Link>
            ))}
          </nav>

          {error && !loading && (
            <div className="states-landing-error" role="status">
              <span>Unable to sync live region list ({error}).</span>
              <button type="button" className="states-landing-retry-btn" onClick={() => fetchRegions()}>
                Retry
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
