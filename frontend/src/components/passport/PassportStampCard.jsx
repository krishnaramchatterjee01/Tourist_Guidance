import React from 'react';
import { Link } from 'react-router-dom';
import { formatVisitDateDisplay, UNAVAILABLE_DESTINATION_MESSAGE } from '../../utils/passportMetrics';

function StampMotif({ theme }) {
  switch (theme) {
    case 'mountain':
      return (
        <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M4 24L17 6l7 10 5-6 15 14H4z" strokeLinejoin="round" />
          <path d="M13 12l4 3 4-3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'water':
      return (
        <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M4 12c5-4 10 4 15 0s10 4 15 0 7 2 10 0" strokeLinecap="round" />
          <path d="M4 20c5-4 10 4 15 0s10 4 15 0 7 2 10 0" strokeLinecap="round" />
        </svg>
      );
    case 'heritage':
      return (
        <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M6 24h36M10 24V12M19 24V12M29 24V12M38 24V12M6 12h36L24 3 6 12z" strokeLinejoin="round" />
        </svg>
      );
    case 'spiritual':
      return (
        <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M24 4c4 6 6 11 6 15a6 6 0 1 1-12 0c0-4 2-9 6-15z" strokeLinejoin="round" />
          <path d="M10 24h28" strokeLinecap="round" />
        </svg>
      );
    case 'wildlife':
    case 'nature':
    case 'rural':
      return (
        <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M24 25V9M24 14c-6 0-10-4-10-9 6 0 10 4 10 9zm0 4c6 0 10-4 10-9-6 0-10 4-10 9z" strokeLinejoin="round" />
        </svg>
      );
    case 'coastal':
      return (
        <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="24" cy="11" r="5" />
          <path d="M4 21c6-3 12 3 18 0s12 3 22 0" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="24" cy="14" r="9" />
          <path d="M24 5v18M15 14h18" strokeLinecap="round" />
        </svg>
      );
  }
}

/**
 * Decorative self-reported digital passport stamp — one per unique destination.
 * Never claims official, government, GPS, or partner verification.
 */
export default function PassportStampCard({ stamp, isCatalogueAvailable = true }) {
  if (!stamp) return null;

  const destinationUrl =
    isCatalogueAvailable && stamp.stateSlug && stamp.districtSlug && stamp.slug
      ? `/states/${encodeURIComponent(stamp.stateSlug)}/${encodeURIComponent(stamp.districtSlug)}/places/${encodeURIComponent(stamp.slug)}`
      : null;

  const ariaLabel = `Self-reported digital stamp for ${stamp.name}, ${stamp.districtName}, ${stamp.stateName}, first visited ${formatVisitDateDisplay(stamp.firstVisitedOn)}${stamp.visitCount > 1 ? `, visited ${stamp.visitCount} times` : ''}`;

  return (
    <article
      className={`tp-stamp tp-stamp-${stamp.theme || 'general'}`}
      aria-label={ariaLabel}
      data-stamp-place-id={stamp.placeId}
    >
      <div className="tp-stamp-ring">
        <span className="tp-stamp-kicker">Self-Reported · Explore India</span>
        <div className="tp-stamp-motif">
          <StampMotif theme={stamp.theme} />
        </div>
        <h3 className="tp-stamp-name">
          {destinationUrl ? (
            <Link to={destinationUrl} className="tp-stamp-link">
              {stamp.name}
            </Link>
          ) : (
            stamp.name
          )}
        </h3>
        <p className="tp-stamp-region">
          {stamp.districtName}, {stamp.stateName}
        </p>
        <div className="tp-stamp-footer">
          <span className="tp-stamp-date">First: {formatVisitDateDisplay(stamp.firstVisitedOn)}</span>
          {stamp.visitCount > 1 && (
            <span className="tp-stamp-repeat">{stamp.visitCount} visits</span>
          )}
        </div>
        {!isCatalogueAvailable && (
          <p className="tp-stamp-unavailable">{UNAVAILABLE_DESTINATION_MESSAGE}</p>
        )}
      </div>
    </article>
  );
}
