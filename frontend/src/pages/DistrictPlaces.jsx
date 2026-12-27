import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { getDistrictPlaces } from '../services/api';
import SmartImage from '../components/common/SmartImage';
import AttractionModal from '../components/AttractionModal';
import { useCardReveal } from '../hooks/useCardReveal';
import { useHeadingReveal } from '../hooks/useHeadingReveal';
import { createLatestRequestTracker } from '../utils/adminDashboardState';
import {
  DISTRICT_CATEGORY_OPTIONS,
  normalizeSlug,
  normalizeDistrictCategory,
  buildDistrictLandingPath,
  buildDistrictPlacesUrl,
  buildDistrictSpotDetailUrl,
  getDistrictListingHeading,
  partitionDistrictPlacesByVisibility
} from '../utils/districtPlaces';
import { buildGoogleMapsDestinationUrl } from '../utils/spotDetailViewModel';

export default function DistrictPlaces() {
  const { stateSlug: paramStateSlug, districtSlug: paramDistrictSlug } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const stateHint = normalizeSlug(paramStateSlug || searchParams.get('state'), 'west-bengal');
  const districtSlug = normalizeSlug(
    paramDistrictSlug || searchParams.get('name') || searchParams.get('district'),
    'purulia'
  );

  const rawCategory = searchParams.get('category') || '';
  const rawSearch = searchParams.get('search') || '';
  const trimmedSearch = rawSearch.trim();
  const categoryState = normalizeDistrictCategory(rawCategory, { hasSearch: Boolean(trimmedSearch) });

  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [invalidCategoryError, setInvalidCategoryError] = useState(null);
  const [searchInput, setSearchInput] = useState(trimmedSearch);
  const [activeSpot, setActiveSpot] = useState(null);
  const [minResultsHeight, setMinResultsHeight] = useState(null);

  const requestTrackerRef = useRef(createLatestRequestTracker());
  const pageRef = useRef(null);
  const resultsSectionRef = useRef(null);
  const loadedDistrictKeyRef = useRef(null);
  const requestDistrictKey = `${stateHint}:${districtSlug}`;

  useEffect(() => {
    setSearchInput(trimmedSearch);
  }, [trimmedSearch]);

  const fetchPlaces = useCallback(
    (signal) => {
      const seq = requestTrackerRef.current.begin();
      const isSameDistrict = loadedDistrictKeyRef.current === requestDistrictKey;
      if (!isSameDistrict) {
        loadedDistrictKeyRef.current = null;
        setPayload(null);
        setMinResultsHeight(null);
      } else {
        const currentHeight = resultsSectionRef.current?.offsetHeight || 0;
        setMinResultsHeight(currentHeight > 0 ? currentHeight : null);
      }
      setLoading(true);
      setError(null);
      setInvalidCategoryError(null);

      const queryCategory = categoryState.valid ? categoryState.category : rawCategory.trim().toLowerCase();

      getDistrictPlaces(stateHint, districtSlug, {
        category: queryCategory || undefined,
        search: trimmedSearch || undefined,
        includeInformational: !queryCategory || queryCategory === 'all',
        signal
      })
        .then((data) => {
          if (!requestTrackerRef.current.isCurrent(seq, signal)) return;
          loadedDistrictKeyRef.current = requestDistrictKey;
          setPayload(data);
          setMinResultsHeight(null);
          setLoading(false);
        })
        .catch((err) => {
          if (err.name === 'AbortError') return;
          if (!requestTrackerRef.current.isCurrent(seq, signal)) return;

          setMinResultsHeight(null);

          if (err.status === 400 && err.data?.invalidCategory) {
            loadedDistrictKeyRef.current = err.data?.district ? requestDistrictKey : null;
            setPayload(err.data?.district ? { district: err.data.district, places: [] } : null);
            setInvalidCategoryError(err.message || `Unsupported category '${err.data.requestedCategory}'`);
            setLoading(false);
            return;
          }

          if (err.status === 404) {
            loadedDistrictKeyRef.current = null;
            setPayload(null);
            setError(null);
            setLoading(false);
            return;
          }

          loadedDistrictKeyRef.current = null;
          setPayload(null);
          setError(err.message || 'Unable to connect to the database');
          setLoading(false);
        });
    },
    [stateHint, districtSlug, requestDistrictKey, categoryState.valid, categoryState.category, rawCategory, trimmedSearch]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchPlaces(controller.signal);
    return () => controller.abort();
  }, [fetchPlaces]);

  const district = payload?.district || null;
  const resolvedStateSlug = district?.stateSlug || stateHint;
  const resolvedDistrictSlug = district?.slug || districtSlug;
  const districtName = district?.name || districtSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const stateName = district?.stateName || resolvedStateSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  const districtLandingPath = buildDistrictLandingPath(resolvedStateSlug, resolvedDistrictSlug);
  const backToStateUrl = `/west-bengal.html?state=${encodeURIComponent(resolvedStateSlug)}`;

  const heading = getDistrictListingHeading({
    districtName,
    category: categoryState.category,
    search: trimmedSearch,
    validCategory: categoryState.valid && !invalidCategoryError
  });

  useEffect(() => {
    if (district) {
      document.title = `${heading} — ${stateName} | Explore India`;
    } else if (!loading) {
      document.title = 'District Not Found — Explore India';
    }
  }, [district, heading, stateName, loading]);

  const { visitablePlaces: places, informationalPlaces } = partitionDistrictPlacesByVisibility(
    payload?.places || [],
    (!categoryState.category || categoryState.category === 'all') ? (payload?.informationalPlaces || []) : []
  );
  const classificationAvailable = payload?.classificationAvailable !== false;
  const unavailableReason = payload?.unavailableReason || '';

  useCardReveal(resultsSectionRef, {
    family: 'destination-card',
    selector: '.dpl-spot-card',
    enabled: !loading && categoryState.valid && !invalidCategoryError && places.length > 0,
    deps: [resolvedDistrictSlug, categoryState.category, trimmedSearch, places.length]
  });

  useCardReveal(resultsSectionRef, {
    family: 'info-section',
    selector: '.dpl-informational-section',
    enabled: !loading && categoryState.valid && !invalidCategoryError && informationalPlaces.length > 0,
    deps: [resolvedDistrictSlug, categoryState.category, trimmedSearch, informationalPlaces.length]
  });

  useHeadingReveal(pageRef, {
    groups: [
      {
        scopeSelector: '.dpl-title-row',
        headingSelector: '#dpl-heading',
        subheadingSelector: '.dpl-subtitle'
      },
      {
        scopeSelector: '.dpl-informational-section',
        headingSelector: '.dpl-informational-heading',
        subheadingSelector: '.dpl-informational-subtitle'
      }
    ],
    enabled: Boolean(district) && !error,
    deps: [resolvedStateSlug, resolvedDistrictSlug, Boolean(district), informationalPlaces.length]
  });

  const handleCategorySwitch = (categoryKey) => {
    navigate(
      buildDistrictPlacesUrl(resolvedStateSlug, resolvedDistrictSlug, {
        category: categoryKey
      })
    );
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const cleaned = searchInput.trim();
    if (!cleaned) {
      navigate(
        buildDistrictPlacesUrl(resolvedStateSlug, resolvedDistrictSlug, {
          category: categoryState.valid && categoryState.category ? categoryState.category : 'all'
        })
      );
      return;
    }
    navigate(
      buildDistrictPlacesUrl(resolvedStateSlug, resolvedDistrictSlug, {
        search: cleaned
      })
    );
  };

  const handleClearSearch = () => {
    setSearchInput('');
    navigate(
      buildDistrictPlacesUrl(resolvedStateSlug, resolvedDistrictSlug, {
        category: 'all'
      })
    );
  };

  const hasLoadedSameDistrict = Boolean(
    payload?.district && loadedDistrictKeyRef.current === requestDistrictKey
  );

  if (loading && !hasLoadedSameDistrict) {
    return (
      <main className="dpl-page" id="main-content">
        <div className="dpl-state-box" id="dpl-loading" data-route-loading="true" role="status" aria-live="polite">
          <div className="dl-spinner" aria-hidden="true" />
          <p>Loading tourist places in {districtName}...</p>
        </div>
      </main>
    );
  }

  if (error || !district) {
    return (
      <main className="dpl-page" id="main-content">
        <div className="no-results-card dpl-empty-card" id="dpl-error" style={{ display: 'block', marginTop: '140px' }}>
          <div className="no-results-icon" aria-hidden="true">🗺️</div>
          <h2>{error ? 'Service Unavailable' : 'District Not Found'}</h2>
          <p>
            {error || `We could not find tourist listings for '${districtSlug}' in '${stateHint}'.`}
          </p>
          <div className="dl-error-actions">
            {error ? (
              <button className="btn" id="dpl-retry-btn" type="button" onClick={() => fetchPlaces()}>
                Retry Connection
              </button>
            ) : (
              <>
                <Link to={backToStateUrl} className="btn">
                  Browse {stateName} Districts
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

  const isClassificationUnavailable =
    !trimmedSearch &&
    categoryState.valid &&
    !invalidCategoryError &&
    classificationAvailable === false &&
    (categoryState.category === 'top-rated' || categoryState.category === 'offbeat');

  return (
    <main className="dpl-page" id="main-content" ref={pageRef}>
      {/* Compact Header & Controls */}
      <header className="dpl-header">
        <div className="dpl-header-inner">
          <div className="dpl-top-nav">
            <Link to={districtLandingPath} className="dpl-back-btn" id="dpl-back-to-district">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
              </svg>
              Back to {district.name}
            </Link>

            <nav className="breadcrumbs" aria-label="Breadcrumb">
              <Link to="/">Home</Link>
              <span className="separator" aria-hidden="true">/</span>
              <Link to={backToStateUrl}>{stateName}</Link>
              <span className="separator" aria-hidden="true">/</span>
              <Link to={districtLandingPath}>{district.name}</Link>
              <span className="separator" aria-hidden="true">/</span>
              <span className="current">{trimmedSearch ? 'Search' : (categoryState.category || 'Places')}</span>
            </nav>
          </div>

          <div className="dpl-title-row">
            <div>
              <h1 className="dpl-title" id="dpl-heading">{heading}</h1>
              <p className="dpl-subtitle">
                {trimmedSearch
                  ? `Showing district-scoped search matches in ${district.name} for "${trimmedSearch}".`
                  : district.tagline || `Curated destination guide across ${district.name}, ${stateName}.`}
              </p>
            </div>
            <span className="district-counter-badge" id="dpl-count-badge">
              {loading
                ? 'Updating...'
                : `${places.length} ${places.length === 1 ? 'Tourist Spot' : 'Tourist Spots'}`}
            </span>
          </div>

          {/* Category Tabs + District-Scoped Search Filter */}
          <div className="dpl-controls-bar">
            <div className="dpl-category-pills" role="navigation" aria-label="Tourist spot categories">
              {DISTRICT_CATEGORY_OPTIONS.map((cat) => {
                const isActive = !trimmedSearch && categoryState.valid && categoryState.category === cat.key;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    className={`dpl-pill-btn ${isActive ? 'active' : ''}`}
                    data-category={cat.key}
                    aria-pressed={isActive}
                    onClick={() => handleCategorySwitch(cat.key)}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            <form className="dpl-search-form" onSubmit={handleSearchSubmit} role="search" aria-label={`Filter spots in ${district.name}`}>
              <input
                type="text"
                id="dpl-search-input"
                className="dpl-search-input"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={`Search in ${district.name}...`}
                aria-label={`Search tourist spots in ${district.name}`}
              />
              {searchInput && (
                <button
                  type="button"
                  className="dpl-search-clear"
                  onClick={handleClearSearch}
                  aria-label="Clear search filter"
                >
                  ×
                </button>
              )}
              <button type="submit" className="dpl-search-btn">
                Search
              </button>
            </form>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <section
        ref={resultsSectionRef}
        className="dpl-results-section"
        aria-label={`${district.name} tourist spots list`}
        style={minResultsHeight ? { minHeight: `${minResultsHeight}px` } : undefined}
      >
        {loading && (
          <div className="dpl-state-box" id="dpl-loading" data-route-loading="true" role="status" aria-live="polite">
            <div className="dl-spinner" aria-hidden="true" />
            <p>Updating tourist places in {district.name}...</p>
          </div>
        )}

        {/* Unsupported Category State */}
        {!loading && (invalidCategoryError || !categoryState.valid) && (
          <div className="no-results-card dpl-empty-card" id="dpl-invalid-category" style={{ display: 'block' }}>
            <div className="no-results-icon" aria-hidden="true">🧭</div>
            <h2>Unsupported Category</h2>
            <p>
              {invalidCategoryError || `The category "${rawCategory}" is not recognized. Please choose All, Top Rated, or Offbeat.`}
            </p>
            <div className="dl-error-actions">
              <button type="button" className="btn" onClick={() => handleCategorySwitch('all')}>
                View All Places in {district.name}
              </button>
              <Link to={districtLandingPath} className="btn btn-outline">
                Back to {district.name}
              </Link>
            </div>
          </div>
        )}

        {/* Honest Unavailable-Data State for Top Rated / Offbeat when DB lacks classification metadata */}
        {!loading && categoryState.valid && !invalidCategoryError && isClassificationUnavailable && (
          <div className="no-results-card dpl-empty-card" id="dpl-unavailable-state" style={{ display: 'block' }}>
            <div className="no-results-icon" aria-hidden="true">
              {categoryState.category === 'top-rated' ? '⭐' : '🌿'}
            </div>
            <h2>
              {categoryState.category === 'top-rated'
                ? `Top Rated Data Pending for ${district.name}`
                : `Offbeat Curations Pending for ${district.name}`}
            </h2>
            <p>
              {unavailableReason ||
                `Verified ${categoryState.category === 'top-rated' ? 'rating' : 'offbeat'} classifications are not yet available for ${district.name}. You can explore all verified tourist spots currently listed in ${district.name}.`}
            </p>
            <div className="dl-error-actions">
              <button type="button" className="btn" onClick={() => handleCategorySwitch('all')}>
                Explore All Places in {district.name}
              </button>
              <Link to={districtLandingPath} className="btn btn-outline">
                Back to {district.name}
              </Link>
            </div>
          </div>
        )}

        {/* Empty Results State (e.g. search term matched no spots in this district) */}
        {!loading &&
          categoryState.valid &&
          !invalidCategoryError &&
          !isClassificationUnavailable &&
          places.length === 0 && (
            <div className="no-results-card dpl-empty-card" id="dpl-empty-state" style={{ display: 'block' }}>
              <div className="no-results-icon" aria-hidden="true">🔍</div>
              <h2>No Matching Places in {district.name}</h2>
              <p>
                {trimmedSearch
                  ? `No tourist spots matching "${trimmedSearch}" were found in ${district.name}, ${stateName}. Searches are strictly scoped to ${district.name}.`
                  : `Tourist spot records for ${district.name} are currently being curated.`}
              </p>
              <div className="dl-error-actions">
                <button type="button" className="btn" onClick={handleClearSearch}>
                  View All Places in {district.name}
                </button>
                <Link to={districtLandingPath} className="btn btn-outline">
                  Back to {district.name}
                </Link>
              </div>
            </div>
          )}

        {/* Tourist Spot Cards Grid (Reusing shared .attractions-grid & .dpl-spots-grid styles) */}
        {!loading && categoryState.valid && !invalidCategoryError && !isClassificationUnavailable && places.length > 0 && (
          <div className="attractions-grid dpl-spots-grid" id="dpl-spots-grid">
            {places.map((spot, idx) => {
              const isSearchOnlyMap =
                spot.directionsEnabled === false ||
                spot.mapVerificationStatus === 'map_search_only';
              const googleMapsUrl =
                buildGoogleMapsDestinationUrl(spot, district.name, stateName) ||
                `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  spot.mapQuery || `${spot.name}, ${district.name}, ${stateName}`
                )}`;
              const spotDetailUrl = spot.slug
                ? buildDistrictSpotDetailUrl(resolvedStateSlug, resolvedDistrictSlug, spot.slug)
                : null;

              return (
                <article key={spot.id || `${spot.slug || spot.name}-${idx}`} className="attraction-card dpl-spot-card">
                  <div className="card-3d-surface">
                    <div className="attraction-media dpl-spot-media">
                      <SmartImage
                        src={spot.image}
                        alt={spot.name}
                        loading={idx < 6 ? 'eager' : 'lazy'}
                        decoding="async"
                        onlineImageId={spot.onlineImageId}
                        provider={spot.provider}
                        photographer={spot.photographer}
                        license={spot.license}
                        attribution={spot.attribution}
                        sourcePageUrl={spot.sourcePageUrl}
                        backupImage={spot.backupImage}
                        backupOnlineImageId={spot.backupOnlineImageId}
                        backupImageMeta={spot.backupImageMeta}
                      />
                      {spot.isOffbeat && (
                        <div className="dpl-media-badges">
                          <span className="dpl-offbeat-badge">Offbeat</span>
                        </div>
                      )}
                    </div>

                    <div className="attraction-card-body attraction-body dpl-spot-body">
                      <h2 className="attraction-name">{spot.name}</h2>
                      {spot.location && <p className="dpl-card-location">{spot.location}</p>}
                      {spot.ratingValue != null && spot.ratingReviewCount != null && (
                        <p className="dpl-card-rating">
                          ★ {spot.ratingValue} / {spot.ratingScale || 5} ({spot.ratingReviewCount} reviews)
                        </p>
                      )}
                      <p className="attraction-desc">{spot.description}</p>
                      <div className="attraction-actions">
                        <a
                          href={googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-maps"
                          data-map-mode={isSearchOnlyMap ? 'search-only' : 'verified'}
                          aria-label={isSearchOnlyMap ? `Search ${spot.name} on Google Maps` : `View ${spot.name} on Google Maps`}
                        >
                          Google Maps
                        </a>
                        {spotDetailUrl ? (
                          <Link
                            to={spotDetailUrl}
                            className="btn-detail open-modal-btn"
                            aria-label={`Explore ${spot.name}`}
                          >
                            Explore
                          </Link>
                        ) : (
                          <button
                            type="button"
                            className="btn-detail open-modal-btn"
                            onClick={() => setActiveSpot(spot)}
                            aria-label={`Explore ${spot.name}`}
                          >
                            Explore
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {!loading && categoryState.valid && !invalidCategoryError && !isClassificationUnavailable && informationalPlaces.length > 0 && (
          <aside className="dpl-informational-section" id="dpl-informational-references" aria-label="Informational reference entries">
            <h2 className="dpl-informational-heading">Informational &amp; Access-Restricted References</h2>
            <p className="dpl-informational-subtitle">
              These documented sites in {district.name} are listed strictly for informational awareness and are excluded from ordinary tourist recommendations due to unconfirmed, seasonal, or restricted public access.
            </p>
            <ul className="dpl-informational-list">
              {informationalPlaces.map((infoSpot, idx) => {
                const infoDetailUrl = infoSpot.slug
                  ? buildDistrictSpotDetailUrl(resolvedStateSlug, resolvedDistrictSlug, infoSpot.slug)
                  : null;
                const accessStatusLabel =
                  infoSpot.publicAccessStatus === 'restricted'
                    ? 'Public access restricted'
                    : infoSpot.publicAccessStatus === 'permission_required'
                      ? 'Prior permit required'
                      : 'Public access unconfirmed';
                return (
                  <li key={infoSpot.id || `${infoSpot.slug || infoSpot.name}-info-${idx}`} className="dpl-informational-item">
                    <div>
                      <strong>{infoSpot.name}</strong>
                      <span className="dpl-informational-note"> — {accessStatusLabel}</span>
                    </div>
                    {infoDetailUrl && (
                      <Link to={infoDetailUrl} className="btn btn-outline dpl-informational-link">
                        View Advisory Details
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
      </section>

      <AttractionModal spot={activeSpot} onClose={() => setActiveSpot(null)} />
    </main>
  );
}
