import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getDistrictPlaceDetail, getPlaceById } from '../services/api';
import SmartImage from '../components/common/SmartImage';
import RestrictionBadge from '../components/common/RestrictionBadge';
import VisitRecordModal from '../components/passport/VisitRecordModal';
import passportStore from '../utils/passportStore';
import {
  buildDistrictLandingPath,
  buildDistrictPlacesUrl,
  buildDistrictSpotDetailUrl,
  formatAccessWarningSummary
} from '../utils/districtPlaces';
import {
  extractVisitorInfoItems,
  buildGoogleMapsDestinationUrl,
  extractTravelAndSafetyData,
  extractTransportItems,
  formatHotelCards,
  dedupeNearbyAttractions,
  cleanTextOrNull
} from '../utils/spotDetailViewModel';
import { applyPhase1ReferencePreview } from '../data/puruliaReferencePreview';
import { createLatestRequestTracker } from '../utils/adminDashboardState';
import { useCardReveal } from '../hooks/useCardReveal';
import { useHeadingReveal } from '../hooks/useHeadingReveal';

function VisitorFieldIcon({ kind }) {
  switch (kind) {
    case 'clock':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <polyline points="12 7 12 12 15 14" />
        </svg>
      );
    case 'ticket':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V9z" />
          <line x1="9" y1="7" x2="9" y2="17" />
        </svg>
      );
    case 'calendar':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      );
    case 'parking':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <path d="M9 17V7h4a3 3 0 0 1 0 6H9" />
        </svg>
      );
    case 'permit':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="9" y1="15" x2="15" y2="15" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
        </svg>
      );
  }
}

function MapPinIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="17" height="17" aria-hidden="true">
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}

function ExternalArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14" aria-hidden="true">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

export default function SpotDetail() {
  const { stateSlug, districtSlug, spotSlug } = useParams();

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [placeVisits, setPlaceVisits] = useState([]);
  const [visitModalOpen, setVisitModalOpen] = useState(false);
  const [passportFeedback, setPassportFeedback] = useState(null);
  const requestTrackerRef = useRef(createLatestRequestTracker());
  const pageRef = useRef(null);

  const fetchDetail = useCallback(
    (signal) => {
      const seq = requestTrackerRef.current.begin();
      setLoading(true);
      setError(null);

      const reqPromise = stateSlug && districtSlug
        ? getDistrictPlaceDetail(stateSlug, districtSlug, spotSlug, { signal })
        : getPlaceById(spotSlug, { signal }).then((placeData) =>
            placeData
              ? {
                  district: {
                    name: placeData.districtName || 'District',
                    slug: placeData.districtSlug || '',
                    stateName: placeData.stateName || 'India',
                    stateSlug: placeData.stateSlug || ''
                  },
                  place: placeData,
                  accommodations: placeData.accommodations || [],
                  sources: placeData.sources || [],
                  nearbyAttractions: placeData.nearbyAttractions || []
                }
              : null
          );

      reqPromise
        .then((data) => {
          if (!requestTrackerRef.current.isCurrent(seq, signal)) return;
          setDetail(data ? applyPhase1ReferencePreview(data) : null);
          setLoading(false);
        })
        .catch((err) => {
          if (err.name === 'AbortError') return;
          if (!requestTrackerRef.current.isCurrent(seq, signal)) return;
          if (err.status === 404) {
            setDetail(null);
            setError(null);
            setLoading(false);
            return;
          }
          setDetail(null);
          setError(err.message || 'Unable to load destination details');
          setLoading(false);
        });
    },
    [stateSlug, districtSlug, spotSlug]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchDetail(controller.signal);
    return () => controller.abort();
  }, [fetchDetail]);

  const spot = detail?.place || null;
  const district = detail?.district || null;
  const rawAccommodations = detail?.accommodations || [];
  const rawNearby = detail?.nearbyAttractions || [];

  const resolvedStateSlug = district?.stateSlug || stateSlug || '';
  const resolvedStateName = district?.stateName || 'India';
  const resolvedDistrictSlug = district?.slug || districtSlug || '';
  const resolvedDistrictName = district?.name || 'District';

  useEffect(() => {
    if (spot) {
      document.title = `${spot.name} — ${resolvedDistrictName}, ${resolvedStateName} | Explore India`;
    } else if (!loading) {
      document.title = 'Destination Not Found — Explore India';
    }
  }, [spot, resolvedDistrictName, resolvedStateName, loading]);

  useEffect(() => {
    let active = true;
    setVisitModalOpen(false);
    setPassportFeedback(null);
    if (!spot?.id) {
      setPlaceVisits([]);
      return undefined;
    }
    passportStore
      .getVisitsByPlaceId(spot.id)
      .then((rows) => {
        if (active) setPlaceVisits(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        // Never break public destination pages when IndexedDB is unavailable or blocked
        if (active) setPlaceVisits([]);
      });
    return () => {
      active = false;
    };
  }, [spot?.id]);

  useCardReveal(pageRef, {
    family: 'accommodation-card',
    selector: '.sd-acc-card',
    enabled: !loading && !error && Boolean(spot) && rawAccommodations.length > 0,
    deps: [resolvedDistrictSlug, spotSlug, rawAccommodations.length]
  });

  useCardReveal(pageRef, {
    family: 'nearby-card',
    selector: '.sd-nearby-item',
    enabled: !loading && !error && Boolean(spot) && rawNearby.length > 0,
    deps: [resolvedDistrictSlug, spotSlug, rawNearby.length]
  });

  useCardReveal(pageRef, {
    family: 'info-section',
    selector: '.sd-card:not(.sd-hero)',
    enabled: !loading && !error && Boolean(spot),
    deps: [resolvedDistrictSlug, spotSlug, rawAccommodations.length, rawNearby.length]
  });

  useHeadingReveal(pageRef, {
    groups: [
      {
        scopeSelector: '#sd-hero',
        headingSelector: '#sd-spot-title',
        subheadingSelector: '.sd-short-summary'
      },
      {
        scopeSelector: '.sd-card:not(.sd-hero)',
        headingSelector: 'h2'
      }
    ],
    enabled: !loading && !error && Boolean(spot),
    deps: [resolvedStateSlug, resolvedDistrictSlug, spotSlug]
  });

  if (loading) {
    return (
      <main className="sd-page" id="main-content">
        <div className="dpl-state-box" id="sd-loading" data-route-loading="true" role="status" aria-live="polite">
          <div className="dl-spinner" aria-hidden="true" />
          <p>Loading destination guide...</p>
        </div>
      </main>
    );
  }

  if (error || !spot) {
    return (
      <main className="sd-page" id="main-content">
        <div className="no-results-card dpl-empty-card" id="sd-not-found" style={{ display: 'block', marginTop: '120px' }}>
          <div className="no-results-icon" aria-hidden="true">🧭</div>
          <h2>{error ? 'Service Unavailable' : 'Destination Not Found'}</h2>
          <p>{error || `The requested destination '${spotSlug}' is currently unavailable.`}</p>
          <div className="dl-error-actions">
            {error ? (
              <button type="button" id="sd-retry-btn" className="btn" onClick={() => fetchDetail()}>
                Retry
              </button>
            ) : (
              <Link to={buildDistrictPlacesUrl(resolvedStateSlug, resolvedDistrictSlug, { category: 'all' })} className="btn">
                Browse All Places in {resolvedDistrictName}
              </Link>
            )}
          </div>
        </div>
      </main>
    );
  }

  const warning = formatAccessWarningSummary(spot);

  const visitorItems = extractVisitorInfoItems(spot);
  const googleMapsUrl = buildGoogleMapsDestinationUrl(spot, resolvedDistrictName, resolvedStateName);
  const resolvedStateId = Number(spot.stateId);
  const resolvedDistrictId = Number(spot.districtId || district?.id);
  const isPassportEligible =
    (spot.publicationStatus === 'publishable' || spot.publicationStatus === 'publishable_with_advisory') &&
    Number.isSafeInteger(Number(spot.id)) &&
    Number(spot.id) > 0 &&
    Number.isSafeInteger(resolvedStateId) &&
    resolvedStateId > 0 &&
    Number.isSafeInteger(resolvedDistrictId) &&
    resolvedDistrictId > 0;
  const passportDestination = isPassportEligible
    ? {
        id: Number(spot.id),
        name: spot.name,
        slug: spot.slug,
        category: spot.category || null,
        stateId: resolvedStateId,
        stateName: resolvedStateName,
        stateSlug: resolvedStateSlug,
        districtId: resolvedDistrictId,
        districtName: resolvedDistrictName,
        districtSlug: resolvedDistrictSlug
      }
    : null;

  const handleSavePassportVisit = async (action) => {
    if (action.mode !== 'create' || !passportDestination) return;
    const res = await passportStore.createVisit(action.payload);
    const updated = await passportStore.getVisitsByPlaceId(passportDestination.id);
    setPlaceVisits(Array.isArray(updated) ? updated : []);
    setPassportFeedback({
      tone: res.status === 'idempotent' ? 'info' : 'success',
      message:
        res.status === 'idempotent'
          ? 'This visit was already recorded in your Travel Passport.'
          : `Saved visit to ${passportDestination.name} in your local Travel Passport.`
    });
  };
  const travelSafety = extractTravelAndSafetyData(spot);
  const transportItems = extractTransportItems(spot);
  const hotelCards = formatHotelCards(rawAccommodations, 6);
  const nearbyCards = dedupeNearbyAttractions(rawNearby, spot, 6);

  const historyText = cleanTextOrNull(spot.historyText);
  const culturalSignificance = cleanTextOrNull(spot.culturalNaturalSignificance);
  const localLegends = cleanTextOrNull(spot.localLegends);
  const hasCultureHistory = Boolean(historyText || culturalSignificance || localLegends);

  const thingsToDo = Array.isArray(spot.thingsToDo)
    ? spot.thingsToDo.map((t) => cleanTextOrNull(t)).filter(Boolean)
    : [];
  const localFoodCulture = cleanTextOrNull(spot.localFoodCulture);
  const budgetText = cleanTextOrNull(
    typeof spot.budgetInfo === 'string' ? spot.budgetInfo : spot.budgetInfo?.summary || null
  );

  const galleryImages = [];
  if (spot.image && !spot.isPlaceholder) {
    galleryImages.push({
      src: spot.image,
      alt: `${spot.name} landscape`,
      photographer: spot.photographer,
      license: spot.license,
      sourcePageUrl: spot.sourcePageUrl
    });
  }
  if (spot.backupImage && spot.backupImage !== spot.image) {
    galleryImages.push({
      src: spot.backupImage,
      alt: `${spot.name} alternate view`,
      photographer: spot.backupPhotographer,
      license: spot.backupLicense,
      sourcePageUrl: spot.backupSourcePageUrl
    });
  }

  return (
    <main className="sd-page" id="main-content" ref={pageRef}>
      <div className="sd-top-shell">
        <div className="sd-nav-bar">
          <Link
            to={buildDistrictPlacesUrl(resolvedStateSlug, resolvedDistrictSlug, { category: 'all' })}
            className="dpl-back-btn"
            id="sd-back-to-list"
          >
            ← All Places in {resolvedDistrictName}
          </Link>
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <Link to="/">Home</Link>
            <span className="separator" aria-hidden="true">/</span>
            <Link to={`/west-bengal.html?state=${encodeURIComponent(resolvedStateSlug)}`}>{resolvedStateName}</Link>
            <span className="separator" aria-hidden="true">/</span>
            <Link to={buildDistrictLandingPath(resolvedStateSlug, resolvedDistrictSlug)}>{resolvedDistrictName}</Link>
            <span className="separator" aria-hidden="true">/</span>
            <span className="current">{spot.name}</span>
          </nav>
        </div>

        {/* HERO */}
        <header className="sd-hero" id="sd-hero">
          <div className="sd-hero-media">
            <SmartImage
              src={spot.image}
              alt={spot.name}
              loading="eager"
              fetchPriority="high"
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
          </div>

          <div className="sd-hero-meta">
            <div className="sd-badges-row">
              {spot.category && <span className="sd-badge">{spot.category}</span>}
              {spot.isOffbeat && <span className="sd-badge sd-badge-offbeat">Offbeat</span>}
              {spot.isPopular && <span className="sd-badge sd-badge-popular">Popular</span>}
              {spot.ratingValue != null && spot.ratingReviewCount != null && spot.ratingSource && (
                <span className="sd-badge sd-badge-rating" id="sd-verified-rating">
                  ★ {spot.ratingValue} / {spot.ratingScale || 5} ({spot.ratingReviewCount} reviews)
                </span>
              )}
            </div>

            <h1 className="sd-title" id="sd-spot-title">{spot.name}</h1>
            {spot.bengaliName && (
              <p className="sd-bengali-name" lang="bn">{spot.bengaliName}</p>
            )}

            <p className="sd-location-line">
              {spot.location || `${resolvedDistrictName}, ${resolvedStateName}`}
            </p>

            {spot.description && (
              <p className="sd-short-summary">{spot.description}</p>
            )}

            {warning && <RestrictionBadge warning={warning} id="sd-restriction-note" />}

            {(googleMapsUrl || passportDestination) && (
              <div className="sd-hero-actions">
                {googleMapsUrl && (
                  <a
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="sd-gmaps-btn"
                    id="sd-view-maps-btn"
                    data-map-mode={
                      spot.mapVerificationStatus === 'map_search_only' || spot.directionsEnabled === false
                        ? 'search-only'
                        : 'verified'
                    }
                  >
                    <MapPinIcon />
                    <span>
                      {spot.mapVerificationStatus === 'map_search_only' || spot.directionsEnabled === false
                        ? 'Search on Google Maps'
                        : 'View on Google Maps'}
                    </span>
                  </a>
                )}
                {passportDestination && (
                  <button
                    type="button"
                    className="sd-passport-btn"
                    id="sd-passport-visit-btn"
                    onClick={() => setVisitModalOpen(true)}
                  >
                    <span aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16">
                        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                        <polyline points="9 11 11.5 13.5 16 9" />
                      </svg>
                    </span>
                    <span>
                      {placeVisits.length > 0
                        ? `Visited (${placeVisits.length}) — Log Again`
                        : 'Mark as Visited'}
                    </span>
                  </button>
                )}
              </div>
            )}
            {passportFeedback && (
              <p
                className={`tp-feedback tp-feedback-${passportFeedback.tone}`}
                id="sd-passport-feedback"
                role="status"
                style={{ marginTop: '10px', marginBottom: 0 }}
              >
                {passportFeedback.message}{' '}
                <Link to="/explore/travel-passport" style={{ color: 'inherit', fontWeight: 600, textDecoration: 'underline' }}>
                  Open Travel Passport
                </Link>
              </p>
            )}
          </div>
        </header>
      </div>

      <div className="sd-content-grid">
        {/* OVERVIEW / ABOUT */}
        {(spot.aboutText || spot.description || spot.highlights) && (
          <section className="sd-card" id="sd-about">
            <h2>About {spot.name}</h2>
            {(spot.aboutText || spot.description) && (
              <p>{spot.aboutText || spot.description}</p>
            )}
            {cleanTextOrNull(spot.highlights) && (
              <p className="sd-highlights-line">
                <strong>Highlights:</strong> {spot.highlights}
              </p>
            )}
          </section>
        )}

        {/* VISITOR INFORMATION (Only when >= 1 verified field exists) */}
        {visitorItems.length > 0 && (
          <section className="sd-card" id="sd-visitor-info">
            <h2>Visitor Information</h2>
            <div className="sd-visitor-grid">
              {visitorItems.map((item) => (
                <div key={item.key} className="sd-visitor-tile" id={`sd-visitor-${item.key}`}>
                  <span className="sd-visitor-icon">
                    <VisitorFieldIcon kind={item.icon} />
                  </span>
                  <div className="sd-visitor-copy">
                    <span className="sd-visitor-label">{item.label}</span>
                    <span className="sd-visitor-value">{item.value}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* HISTORY, HERITAGE & LOCAL TRADITIONS */}
        {hasCultureHistory && (
          <section className="sd-card" id="sd-history-culture">
            <h2>Heritage &amp; Cultural Notes</h2>
            {historyText && (
              <div className="sd-subblock">
                <h3>Historical Context</h3>
                <p>{historyText}</p>
              </div>
            )}
            {culturalSignificance && (
              <div className="sd-subblock">
                <h3>Natural &amp; Cultural Significance</h3>
                <p>{culturalSignificance}</p>
              </div>
            )}
            {localLegends && (
              <div className="sd-subblock sd-folklore-box">
                <h3>Local Lore &amp; Traditions</h3>
                <p>{localLegends}</p>
              </div>
            )}
          </section>
        )}

        {/* PHOTO GALLERY (Rendered only when additional alternate imagery exists beyond hero) */}
        {galleryImages.length > 1 && (
          <section className="sd-card" id="sd-gallery">
            <h2>Photo Gallery</h2>
            <div className="sd-gallery-grid">
              {galleryImages.map((img, i) => (
                <figure key={i} className="sd-gallery-item">
                  <img src={img.src} alt={img.alt} loading="lazy" />
                  {(img.photographer || img.license) && (
                    <figcaption>
                      {img.photographer ? `Photo: ${img.photographer}` : ''}
                      {img.photographer && img.license ? ' · ' : ''}
                      {img.license || ''}
                    </figcaption>
                  )}
                </figure>
              ))}
            </div>
          </section>
        )}

        {/* THINGS TO DO & LOCAL CULTURE */}
        {(thingsToDo.length > 0 || localFoodCulture) && (
          <section className="sd-card" id="sd-things-to-do">
            <h2>Experiences &amp; Things to Do</h2>
            {thingsToDo.length > 0 && (
              <ul className="sd-list">
                {thingsToDo.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            )}
            {localFoodCulture && (
              <p className="sd-food-note">
                <strong>Local Food &amp; Culture:</strong> {localFoodCulture}
              </p>
            )}
          </section>
        )}

        {/* HOW TO REACH (Rendered only when verified transit details exist) */}
        {transportItems.length > 0 && (
          <section className="sd-card" id="sd-how-to-reach">
            <h2>How to Reach</h2>
            <dl className="sd-dl">
              {transportItems.map((t) => (
                <div key={t.key}>
                  <dt>{t.label}</dt>
                  <dd>{t.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {/* TRAVEL & SAFETY INFORMATION (Rendered only when verified advisories/access facts exist) */}
        {travelSafety && (
          <section className="sd-card sd-safety-card" id="sd-safety">
            <h2>Travel &amp; Safety Information</h2>
            {travelSafety.advisoryNote && (
              <p className="sd-safety-notes-text" id="sd-safety-notes">
                {travelSafety.advisoryNote}
              </p>
            )}
            {travelSafety.seasonalNotice && (
              <p className="sd-safety-seasonal" id="sd-seasonal-notice">
                <strong>Seasonal Access:</strong> {travelSafety.seasonalNotice}
              </p>
            )}
            {travelSafety.detailFields.length > 0 && (
              <dl className="sd-dl">
                {travelSafety.detailFields.map((field) => (
                  <div key={field.key}>
                    <dt>{field.label}</dt>
                    <dd>{field.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        )}

        {/* BUDGET (Only if verified data exists) */}
        {budgetText && (
          <section className="sd-card" id="sd-budget">
            <h2>Estimated Budget</h2>
            <p>{budgetText}</p>
          </section>
        )}

        {/* NEARBY HOTELS & STAYS (Rendered only when >= 1 verified stay exists) */}
        {hotelCards.length > 0 && (
          <section className="sd-card" id="sd-accommodations">
            <h2>Nearby Hotels &amp; Stays</h2>
            <div className="sd-acc-grid">
              {hotelCards.map((hotel) => (
                <article
                  key={hotel.id}
                  className={`sd-acc-card${hotel.imageUrl ? ' has-bg-image' : ''}`}
                >
                  <div className="card-3d-surface">
                    {hotel.imageUrl && (
                      <img
                        className="sd-acc-bg-img"
                        src={hotel.imageUrl}
                        alt={hotel.imageAlt}
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    )}
                    <div className="sd-acc-overlay" aria-hidden="true" />
                    <div className="sd-acc-content">
                      {hotel.category && (
                        <span className="sd-acc-zone">{hotel.category}</span>
                      )}
                      <h3 className="sd-acc-title">{hotel.name}</h3>
                      <p className="sd-acc-location">{hotel.location}</p>
                      {(hotel.distanceText || hotel.ratingText) && (
                        <p className="sd-acc-meta-row">
                          {hotel.ratingText && <span className="sd-acc-rating">{hotel.ratingText}</span>}
                          {hotel.ratingText && hotel.distanceText && <span aria-hidden="true"> · </span>}
                          {hotel.distanceText && <span className="sd-acc-distance">{hotel.distanceText}</span>}
                        </p>
                      )}
                      <div className="sd-acc-links">
                        {hotel.googleMapsUrl && (
                          <a
                            href={hotel.googleMapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="sd-acc-btn sd-acc-btn-primary"
                          >
                            <MapPinIcon />
                            <span>Google Maps</span>
                          </a>
                        )}
                        {hotel.officialWebsiteUrl && (
                          <a
                            href={hotel.officialWebsiteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="sd-acc-btn"
                          >
                            <span>Website</span>
                            <ExternalArrowIcon />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* NEARBY ATTRACTIONS (Preserved & enhanced with attraction cards + dynamic district name) */}
        {nearbyCards.length > 0 && (
          <section className="sd-card" id="sd-nearby">
            <h2>Nearby Attractions in {resolvedDistrictName}</h2>
            <div className="sd-nearby-grid">
              {nearbyCards.map((nb) => (
                <Link
                  key={nb.id || nb.slug}
                  to={buildDistrictSpotDetailUrl(resolvedStateSlug, resolvedDistrictSlug, nb.slug)}
                  className="sd-nearby-item"
                >
                  <div className="card-3d-surface">
                    <div className="sd-nearby-thumb">
                      <SmartImage
                        src={nb.image}
                        alt={nb.name}
                        loading="lazy"
                        onlineImageId={nb.onlineImageId}
                        provider={nb.provider}
                        photographer={nb.photographer}
                        license={nb.license}
                        attribution={nb.attribution}
                        sourcePageUrl={nb.sourcePageUrl}
                        backupImage={nb.backupImage}
                        backupOnlineImageId={nb.backupOnlineImageId}
                        backupImageMeta={nb.backupImageMeta}
                      />
                    </div>
                    <div className="sd-nearby-copy">
                      <strong>{nb.name}</strong>
                      {nb.category && <span>{nb.category}</span>}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
      {passportDestination && (
        <VisitRecordModal
          isOpen={visitModalOpen}
          mode="create"
          destination={passportDestination}
          existingPlaceVisits={placeVisits}
          onClose={() => setVisitModalOpen(false)}
          onSave={handleSavePassportVisit}
        />
      )}
    </main>
  );
}
