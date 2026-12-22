import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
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

const DESTINATION_MODAL_LOCK_OWNER = 'destination-modal';
const DESTINATION_MODAL_PRIORITY = 2000;

export default function DestinationModal({ item, onClose, type = 'explore' }) {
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
    if (!item) {
      releaseScrollLock(DESTINATION_MODAL_LOCK_OWNER);
      unregisterOverlayEscape(DESTINATION_MODAL_LOCK_OWNER);
      return undefined;
    }

    openerFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null;
    restoreFocusOnCloseRef.current = false;
    acquireScrollLock(DESTINATION_MODAL_LOCK_OWNER);
    registerOverlayEscape(DESTINATION_MODAL_LOCK_OWNER, {
      priority: DESTINATION_MODAL_PRIORITY,
      onEscape: dismissByUser,
      restoreFocus: () => {
        closeBtnRef.current?.focus({ preventScroll: true });
      }
    });

    if (getTopmostOverlayId() === DESTINATION_MODAL_LOCK_OWNER) {
      closeBtnRef.current?.focus({ preventScroll: true });
    }

    return () => {
      releaseScrollLock(DESTINATION_MODAL_LOCK_OWNER);
      const remaining = unregisterOverlayEscape(DESTINATION_MODAL_LOCK_OWNER);
      if (restoreFocusOnCloseRef.current) {
        restoreFocusOnCloseRef.current = false;
        if (remaining && typeof remaining.restoreFocus === 'function') {
          remaining.restoreFocus();
        } else if (openerFocusRef.current?.isConnected && typeof openerFocusRef.current.focus === 'function') {
          openerFocusRef.current.focus({ preventScroll: true });
        }
      }
    };
  }, [Boolean(item)]);

  if (!item) return null;

  const isExplore = type === 'explore';
  const highlights = item.highlights ? item.highlights.split(',').map((h) => h.trim()) : [];
  
  const exploreLink =
    item.spotUrl ||
    (item.name === 'Darjeeling' || item.name === 'West Bengal'
      ? '/district/darjeeling?state=west-bengal'
      : `/coming-soon?title=${encodeURIComponent(item.name)}`);

  const isSearchOnlyMap =
    item.directionsEnabled === false ||
    item.mapVerificationStatus === 'map_search_only';
  const mapsLink =
    buildGoogleMapsDestinationUrl(item, item.location || '', '') ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      item.mapQuery || `${item.name}, ${item.location || ''}`
    )}`;
  const accessSummary = formatAccessWarningSummary(item);

  return (
    <div
      className={`detail-modal-overlay ${item ? 'active' : ''}`}
      id="detail-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissByUser();
      }}
    >
      <div className="detail-modal detail-modal-card">
        <button
          ref={closeBtnRef}
          type="button"
          className="detail-modal-close"
          id="modal-close-btn"
          aria-label="Close modal"
          onClick={dismissByUser}
        >
          &times;
        </button>

        <div className="detail-modal-header detail-modal-image">
          <SmartImage
            id="modal-img"
            src={item.img || item.image}
            alt={item.name}
            onlineImageId={item.onlineImageId}
            provider={item.provider}
            photographer={item.photographer}
            license={item.license}
            attribution={item.attribution}
            sourcePageUrl={item.sourcePageUrl}
            backupImage={item.backupImage}
            backupImageMeta={item.backupImageMeta}
          />
          <span className="detail-modal-badge" id="modal-badge">
            {item.badge || (isExplore ? 'Destination' : 'Attraction')}
          </span>
        </div>

        <div className="detail-modal-body detail-modal-content">
          <h3 className="detail-modal-title" id="modal-title">{item.name}</h3>
          <span className="detail-modal-location" id="modal-location">
            {item.state || item.location}
          </span>
          <p className="detail-modal-desc" id="modal-desc">{item.desc}</p>

          {accessSummary && <RestrictionBadge warning={accessSummary} id="destination-restriction-note" />}

          {isExplore && (
            <div className="detail-modal-meta">
              {highlights.length > 0 && (
                <div className="detail-modal-meta-item">
                  <span className="detail-modal-meta-label">Highlights</span>
                  <div className="detail-modal-tags" id="modal-highlights">
                    {highlights.map((h, idx) => (
                      <span key={idx} className="detail-modal-tag">{h}</span>
                    ))}
                  </div>
                </div>
              )}
              {item.best && (
                <div className="detail-modal-meta-item">
                  <span className="detail-modal-meta-label">Best Time to Visit</span>
                  <span className="detail-modal-meta-value" id="modal-best-time">{item.best}</span>
                </div>
              )}
            </div>
          )}

          <div className="detail-modal-actions">
            {isExplore ? (
              <Link to={exploreLink} className="btn btn-primary" id="modal-explore-link">
                Explore More &rarr;
              </Link>
            ) : (
              <a
                href={mapsLink}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary"
                id="modal-maps-link"
                data-map-mode={isSearchOnlyMap ? 'search-only' : 'verified'}
              >
                {isSearchOnlyMap ? 'Search on Google Maps →' : 'Open in Google Maps →'}
              </a>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              id="modal-dismiss-btn"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
