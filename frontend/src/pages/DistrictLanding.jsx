import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { getDistrictDetails } from '../services/api';
import SmartImage from '../components/common/SmartImage';
import { useHeadingReveal } from '../hooks/useHeadingReveal';
import {
  DISTRICT_CATEGORY_OPTIONS,
  normalizeSlug,
  buildDistrictPlacesUrl,
  filterDistrictAttractions,
  resolveDistrictAboutText,
  resolveDistrictHeroProps
} from '../utils/districtPlaces';

export default function DistrictLanding() {
  const { stateSlug: paramStateSlug, districtSlug: paramDistrictSlug } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const stateHint = normalizeSlug(paramStateSlug || searchParams.get('state'), 'west-bengal');
  const slug = normalizeSlug(
    paramDistrictSlug || searchParams.get('name') || searchParams.get('district'),
    'darjeeling'
  );

  const [district, setDistrict] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [query, setQuery] = useState('');
  const [isAutocompleteOpen, setIsAutocompleteOpen] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  const [searchNotice, setSearchNotice] = useState('');

  const inputRef = useRef(null);
  const blurTimerRef = useRef(null);
  const pageRef = useRef(null);

  const fetchDistrict = useCallback(
    (signal) => {
      setLoading(true);
      setError(null);
      setQuery('');
      setIsAutocompleteOpen(false);
      setActiveSuggestionIndex(-1);
      setSearchNotice('');

      getDistrictDetails(stateHint, slug, { signal })
        .then((distData) => {
          setDistrict(distData);
          setLoading(false);
        })
        .catch((err) => {
          if (err.name !== 'AbortError') {
            setDistrict(null);
            setError(err.status === 404 ? null : err.message || 'Unable to connect to the database');
            setLoading(false);
          }
        });
    },
    [stateHint, slug]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchDistrict(controller.signal);
    return () => {
      controller.abort();
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    };
  }, [fetchDistrict]);

  const resolvedStateName = district?.stateName || 'West Bengal';
  const resolvedStateSlug = district?.stateSlug || stateHint;
  const resolvedDistrictSlug = district?.slug || slug;
  const backToStateUrl = `/west-bengal.html?state=${encodeURIComponent(resolvedStateSlug)}`;

  useEffect(() => {
    if (district) {
      document.title = `${district.name} — Explore ${resolvedStateName} | Explore India`;
    } else if (!loading) {
      document.title = 'District Not Found — Explore India';
    }
  }, [district, resolvedStateName, loading]);

  // Autocomplete stays strictly scoped to the selected district's places (text-only suggestions, never renders cards)
  const districtAttractions = useMemo(() => district?.attractions || [], [district]);
  const autocompleteMatches = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return [];
    return filterDistrictAttractions(districtAttractions, trimmed).slice(0, 6);
  }, [districtAttractions, query]);

  const heroImageProps = useMemo(() => resolveDistrictHeroProps(district), [district]);

  useHeadingReveal(pageRef, {
    groups: [
      {
        scopeSelector: '.dl-heading-block',
        headingSelector: '#district-name',
        subheadingSelector: '#district-tagline',
        secondarySelector: '#district-about'
      }
    ],
    enabled: !loading && !error && Boolean(district),
    deps: [resolvedStateSlug, resolvedDistrictSlug]
  });

  const handleSearchNavigate = (term) => {
    const trimmed = typeof term === 'string' ? term.trim() : '';
    if (!trimmed) {
      setSearchNotice(`Type a tourist spot name in ${district?.name || 'this district'} or pick a category below.`);
      setIsAutocompleteOpen(false);
      inputRef.current?.focus();
      return;
    }
    setSearchNotice('');
    setIsAutocompleteOpen(false);
    navigate(buildDistrictPlacesUrl(resolvedStateSlug, resolvedDistrictSlug, { search: trimmed }));
  };

  const handleInputChange = (e) => {
    const nextVal = e.target.value;
    setQuery(nextVal);
    if (searchNotice) setSearchNotice('');
    const hasText = nextVal.trim().length > 0;
    setIsAutocompleteOpen(hasText && filterDistrictAttractions(districtAttractions, nextVal).length > 0);
    setActiveSuggestionIndex(-1);
  };

  const handleClear = () => {
    setQuery('');
    setIsAutocompleteOpen(false);
    setActiveSuggestionIndex(-1);
    setSearchNotice('');
    inputRef.current?.focus();
  };

  const handleInputKeyDown = (e) => {
    if (isAutocompleteOpen && autocompleteMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveSuggestionIndex((prev) => (prev + 1) % autocompleteMatches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveSuggestionIndex((prev) => (prev - 1 + autocompleteMatches.length) % autocompleteMatches.length);
        return;
      }
      if (e.key === 'Escape') {
        setIsAutocompleteOpen(false);
        setActiveSuggestionIndex(-1);
        return;
      }
      if (e.key === 'Enter' && activeSuggestionIndex >= 0 && autocompleteMatches[activeSuggestionIndex]) {
        e.preventDefault();
        handleSearchNavigate(autocompleteMatches[activeSuggestionIndex].name);
        return;
      }
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      handleSearchNavigate(query);
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    if (isAutocompleteOpen && activeSuggestionIndex >= 0 && autocompleteMatches[activeSuggestionIndex]) {
      handleSearchNavigate(autocompleteMatches[activeSuggestionIndex].name);
      return;
    }
    handleSearchNavigate(query);
  };

  if (loading) {
    return (
      <main className="dl-page dl-state-screen" id="main-content">
        <div className="dl-state-card" data-route-loading="true" role="status" aria-live="polite">
          <div className="dl-spinner" aria-hidden="true" />
          <p>Loading district experience...</p>
        </div>
      </main>
    );
  }

  if (error || !district) {
    return (
      <main className="dl-page dl-state-screen" id="main-content">
        <div className="no-results-card dl-not-found-card" id="district-not-found" style={{ display: 'block' }}>
          <div className="no-results-icon" aria-hidden="true">🗺️</div>
          <h2>{error ? 'Service Unavailable' : 'District Not Found'}</h2>
          <p id="not-found-desc">
            {error || `We could not find the district '${slug}' in '${resolvedStateName}'. Please choose from our verified district directories.`}
          </p>
          <div className="dl-error-actions">
            {error ? (
              <button className="btn" type="button" onClick={() => fetchDistrict()}>
                Retry Connection
              </button>
            ) : (
              <>
                <Link to={backToStateUrl} className="btn">
                  Explore {resolvedStateName} Districts
                </Link>
                <Link to="/states.html" className="btn btn-outline">
                  All States &amp; UTs
                </Link>
              </>
            )}
          </div>
        </div>
      </main>
    );
  }

  const subtitle =
    district.tagline ||
    district.shortDescription ||
    `Discover the timeless heritage and natural beauty of ${district.name}.`;
  const rawDivision = typeof district?.division === 'string' ? district.division.trim() : '';
  const adminBadgeText =
    rawDivision &&
    rawDivision.toLowerCase() !== 'official district' &&
    rawDivision.toLowerCase() !== subtitle.trim().toLowerCase()
      ? rawDivision
      : '';
  const aboutText = resolveDistrictAboutText(district);

  return (
    <main className="dl-page" id="main-content" ref={pageRef}>
      <section className="dl-hero" id="district-hero" aria-label={`${district.name} district landing`}>
        {/* Full-screen CIMS-integrated background */}
        <div className="dl-bg-media" aria-hidden="true">
          <SmartImage
            className="dl-bg-img"
            src={heroImageProps.src}
            alt={`${district.name}, ${resolvedStateName}`}
            loading="eager"
            decoding="async"
            fetchPriority="high"
            onlineImageId={heroImageProps.onlineImageId}
            provider={heroImageProps.provider}
            photographer={heroImageProps.photographer}
            license={heroImageProps.license}
            attribution={heroImageProps.attribution}
            sourcePageUrl={heroImageProps.sourcePageUrl}
            backupImage={heroImageProps.backupImage}
            backupOnlineImageId={heroImageProps.backupOnlineImageId}
            backupImageMeta={heroImageProps.backupImageMeta}
          />
          <div className="dl-hero-overlay" />
        </div>

        <div className="dl-hero-content">
          {/* Breadcrumbs & State Return Navigation */}
          <nav className="breadcrumbs dl-breadcrumbs" aria-label="Breadcrumb">
            <Link to="/">Home</Link>
            <span className="separator" aria-hidden="true">/</span>
            <Link to={backToStateUrl} id="breadcrumb-state-link">
              {resolvedStateName}
            </Link>
            <span className="separator" aria-hidden="true">/</span>
            <span className="current" id="breadcrumb-district-name">
              {district.name}
            </span>
          </nav>

          {/* Centered District Heading, Administrative Division Badge & Dynamic Tagline */}
          <header className="dl-heading-block">
            <h1 className="dl-title" id="district-name">
              {district.name}
            </h1>
            {adminBadgeText && (
              <span className="dl-division-badge" id="district-division">
                {adminBadgeText}
              </span>
            )}
            <p className="dl-tagline" id="district-tagline">
              {subtitle}
            </p>
            {aboutText && (
              <p className="dl-about-text" id="district-about">
                {aboutText}
              </p>
            )}
          </header>

          {/* District-Scoped Glassmorphic Search Bar */}
          <form className="dl-search-form" onSubmit={handleFormSubmit} role="search" aria-label={`Search tourist places in ${district.name}`}>
            <div className="dl-search-bar">
              <span className="dl-search-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8"></circle>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                </svg>
              </span>

              <input
                ref={inputRef}
                id="dl-search-input"
                type="text"
                className="dl-search-input"
                value={query}
                onChange={handleInputChange}
                onKeyDown={handleInputKeyDown}
                onFocus={() => {
                  if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                  if (autocompleteMatches.length > 0) setIsAutocompleteOpen(true);
                }}
                onBlur={() => {
                  blurTimerRef.current = setTimeout(() => setIsAutocompleteOpen(false), 180);
                }}
                placeholder={`Search tourist places in ${district.name}...`}
                autoComplete="off"
                spellCheck="false"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={isAutocompleteOpen && autocompleteMatches.length > 0}
                aria-controls="dl-autocomplete-list"
              />

              {query && (
                <button
                  type="button"
                  id="dl-search-clear"
                  className="dl-clear-btn"
                  onClick={handleClear}
                  aria-label="Clear search query"
                  title="Clear"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                  </svg>
                </button>
              )}

              <button
                type="submit"
                id="dl-search-submit"
                className="dl-submit-btn"
                aria-label={`Search tourist places in ${district.name}`}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="5" y1="12" x2="19" y2="12"></line>
                  <polyline points="12 5 19 12 12 19"></polyline>
                </svg>
              </button>

              {isAutocompleteOpen && autocompleteMatches.length > 0 && (
                <ul
                  id="dl-autocomplete-list"
                  className="dl-autocomplete"
                  role="listbox"
                  aria-label={`Tourist spot suggestions in ${district.name}`}
                >
                  {autocompleteMatches.map((spot, idx) => (
                    <li
                      key={`${spot.slug || spot.name}-${idx}`}
                      role="option"
                      aria-selected={idx === activeSuggestionIndex}
                      className={`dl-suggestion-item ${idx === activeSuggestionIndex ? 'active' : ''}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSearchNavigate(spot.name);
                      }}
                      onMouseEnter={() => setActiveSuggestionIndex(idx)}
                    >
                      <span className="dl-suggestion-name">{spot.name}</span>
                      {spot.location && <span className="dl-suggestion-loc">{spot.location}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {searchNotice && (
              <p className="dl-search-notice" role="status" aria-live="polite">
                {searchNotice}
              </p>
            )}
          </form>

          {/* Three Category Navigation Buttons (none active by default; zero cards below) */}
          <nav className="dl-category-row" aria-label={`Browse ${district.name} categories`}>
            {DISTRICT_CATEGORY_OPTIONS.map((cat) => (
              <Link
                key={cat.key}
                to={buildDistrictPlacesUrl(resolvedStateSlug, resolvedDistrictSlug, { category: cat.key })}
                className="dl-category-btn"
                data-category={cat.key}
              >
                {cat.label}
              </Link>
            ))}
          </nav>
        </div>
      </section>
    </main>
  );
}
