import React, { useEffect, useRef } from 'react';
import SmartImage from './common/SmartImage';
import RestrictionBadge from './common/RestrictionBadge';
import { formatAccessWarningSummary } from '../utils/districtPlaces';
import { buildGoogleMapsDestinationUrl } from '../utils/spotDetailViewModel';
import {
  acquireScrollLock,
  releaseScrollLock,
  registerOverlayEscape,
  unregisterOverlayEscape,
  getTopmostOverlayId
} from '../utils/scrollPolicy';

const ATTRACTION_MODAL_LOCK_OWNER = 'attraction-modal';
const ATTRACTION_MODAL_PRIORITY = 10000;

export default function AttractionModal({ spot, onClose }) {
  const closeBtnRef = useRef(null);
  const openerFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const restoreFocusOnCloseRef = useRef(false);
  onCloseRef.current = onClose;

  const dismissByUser = () => {
    restoreFocusOnCloseRef.current = true;
    onCloseRef.current();
  };

  useEffect(() => {
    if (!spot) {
      releaseScrollLock(ATTRACTION_MODAL_LOCK_OWNER);
      unregisterOverlayEscape(ATTRACTION_MODAL_LOCK_OWNER);
      return undefined;
    }

    openerFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null;
    restoreFocusOnCloseRef.current = false;
    acquireScrollLock(ATTRACTION_MODAL_LOCK_OWNER);
    registerOverlayEscape(ATTRACTION_MODAL_LOCK_OWNER, {
      priority: ATTRACTION_MODAL_PRIORITY,
      onEscape: dismissByUser,
      restoreFocus: () => {
        closeBtnRef.current?.focus({ preventScroll: true });
      }
    });

    if (getTopmostOverlayId() === ATTRACTION_MODAL_LOCK_OWNER) {
      closeBtnRef.current?.focus({ preventScroll: true });
    }

    return () => {
      releaseScrollLock(ATTRACTION_MODAL_LOCK_OWNER);
      const remaining = unregisterOverlayEscape(ATTRACTION_MODAL_LOCK_OWNER);
      if (restoreFocusOnCloseRef.current) {
        restoreFocusOnCloseRef.current = false;
        if (remaining && typeof remaining.restoreFocus === 'function') {
          remaining.restoreFocus();
        } else if (openerFocusRef.current?.isConnected && typeof openerFocusRef.current.focus === 'function') {
          openerFocusRef.current.focus({ preventScroll: true });
        }
      }
    };
  }, [Boolean(spot)]);

  if (!spot) return null;

  const isSearchOnlyMap =
    spot.directionsEnabled === false ||
    spot.mapVerificationStatus === 'map_search_only';
  const googleMapsUrl =
    buildGoogleMapsDestinationUrl(spot, spot.location || '', '') ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      spot.mapsQuery || spot.mapQuery || `${spot.name}, ${spot.location || ''}`
    )}`;
  const accessSummary = formatAccessWarningSummary(spot);

  return (
    <div
      className={`attraction-modal-overlay ${spot ? 'active' : ''}`}
      id="attraction-modal"
      role="dialog"
      aria-modal="true"
      aria-hidden={!spot}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissByUser();
      }}
    >
      <div className="attraction-modal">
        <button
          ref={closeBtnRef}
          type="button"
          className="modal-close-btn"
          id="modal-close-btn"
          aria-label="Close attraction details"
          onClick={dismissByUser}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>

        <div className="modal-media">
          <SmartImage
            id="modal-img"
            src={spot.image}
            alt={spot.name}
            onlineImageId={spot.onlineImageId}
            provider={spot.provider}
            photographer={spot.photographer}
            license={spot.license}
            attribution={spot.attribution}
            sourcePageUrl={spot.sourcePageUrl}
            backupImage={spot.backupImage}
            backupImageMeta={spot.backupImageMeta}
          />
        </div>

        <div className="modal-body">
          <h3 className="modal-title" id="modal-title">{spot.name}</h3>
          <span className="modal-location" id="modal-location">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
              <circle cx="12" cy="10" r="3"></circle>
            </svg>
            <span id="modal-loc-text">{spot.location}</span>
          </span>

          <p className="modal-desc" id="modal-desc">{spot.description}</p>

          {accessSummary && <RestrictionBadge warning={accessSummary} id="attraction-restriction-note" />}

          <div className="modal-highlights" id="modal-highlights">
            <strong>Key Highlights:</strong> <span id="modal-high-text">{spot.highlights || '-'}</span>
          </div>

          {spot.accommodation && (
            <div
              className="modal-accommodation"
              id="modal-accommodation"
              style={{
                display: 'block',
                marginBottom: '20px',
                fontSize: '0.88rem',
                color: 'var(--text-secondary)',
                lineHeight: 1.5
              }}
            >
              <strong>🏨 Verified Stays:</strong> <span id="modal-stay-text">{spot.accommodation}</span>
            </div>
          )}

          <a
            id="modal-maps-link"
            href={googleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-maps"
            data-map-mode={isSearchOnlyMap ? 'search-only' : 'verified'}
            style={{ width: '100%', padding: '14px', fontSize: '0.95rem' }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>
              <line x1="8" y1="2" x2="8" y2="18"></line>
              <line x1="16" y1="6" x2="16" y2="22"></line>
            </svg>
            {isSearchOnlyMap ? 'Search Location on Google Maps' : 'Open Location in Google Maps'}
          </a>
        </div>
      </div>
    </div>
  );
}
