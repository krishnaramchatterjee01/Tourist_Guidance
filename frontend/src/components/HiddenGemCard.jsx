import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import SmartImage from './common/SmartImage';
import RestrictionBadge from './common/RestrictionBadge';
import {
  resolveDiscoveryNarrative,
  buildInformationIndicators,
  formatAccessibilityLabel,
  selectPrimaryRestrictionNote,
  truncateExcerpt
} from '../utils/hiddenGems';

/**
 * HiddenGemCard — Displays a single publicly eligible offbeat destination with
 * evidence-backed narrative hierarchy, visible advisories, honest information
 * availability indicators, safe source/image attribution disclosures, and
 * deterministic related Hidden Gems navigation.
 */
export default function HiddenGemCard({ place, onSelectInterest, onSelectRegion }) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  if (!place) return null;

  const narrative = resolveDiscoveryNarrative(place);
  const indicators = buildInformationIndicators(place);
  const restrictionNote = selectPrimaryRestrictionNote(place);
  const isMissingImage = !place.image?.hasActivePrimaryImage || place.image?.isPlaceholder;
  const locationLine = [place.districtName, place.stateName].filter(Boolean).join(', ');
  const accessLabel = formatAccessibilityLabel(place.physicalAccessibility);
  const hasSafetyDetails = Boolean(place.safetyNotes || (place.advisories && place.advisories.length > 0));
  const normalizeCmp = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').toLowerCase() : '');
  const primarySafetyText = place.safetyNotes?.trim() || '';
  const permText = place.visitorInfo?.requiredPermissions?.trim() || '';
  const seasonalText = place.visitorInfo?.seasonalRestrictions?.trim() || '';
  const showPermDetail = Boolean(permText && normalizeCmp(permText) !== normalizeCmp(primarySafetyText));
  const showSeasonalDetail = Boolean(
    seasonalText &&
      normalizeCmp(seasonalText) !== normalizeCmp(primarySafetyText) &&
      normalizeCmp(seasonalText) !== normalizeCmp(permText)
  );
  const hasSources = Array.isArray(place.sources) && place.sources.length > 0;
  const hasImageAttribution = Boolean(
    !isMissingImage &&
      (place.image?.attribution || place.image?.photographer || place.image?.license)
  );
  const detailsId = `hg-details-${place.id}`;

  return (
    <article
      className="hg-card"
      data-place-id={place.id}
      data-place-slug={place.slug}
      data-publication-status={place.publicationStatus}
      data-access-status={place.publicAccessStatus}
      data-advisory-status={place.travelAdvisoryStatus}
    >
      <div className="hg-card-media">
        <SmartImage
          src={place.image?.url}
          alt={
            isMissingImage
              ? `Image unavailable for ${place.name}`
              : `${place.name}${locationLine ? ` in ${locationLine}` : ''}`
          }
          className={`hg-card-img${isMissingImage ? ' is-placeholder' : ''}`}
          loading="lazy"
          decoding="async"
          backupImage={place.image?.backupImage || undefined}
          onlineImageId={place.image?.onlineImageId || undefined}
          provider={place.image?.provider || undefined}
          photographer={place.image?.photographer || undefined}
          license={place.image?.license || undefined}
          attribution={place.image?.attribution || undefined}
          sourcePageUrl={place.image?.sourcePageUrl || undefined}
        />
        <div className="hg-card-badges">
          <span className="hg-badge hg-badge-offbeat">Offbeat</span>
          {isMissingImage && (
            <span className="hg-badge hg-badge-muted">No photo available</span>
          )}
        </div>
      </div>

      <div className="hg-card-body">
        <div className="hg-card-head">
          {locationLine && (
            <p className="hg-card-location">
              {place.districtSlug && place.stateSlug ? (
                <button
                  type="button"
                  className="hg-location-link"
                  onClick={() => onSelectRegion?.(place.stateSlug, place.districtSlug)}
                >
                  {locationLine}
                </button>
              ) : (
                locationLine
              )}
            </p>
          )}
          <h3 className="hg-card-title">
            {place.canonicalUrl ? (
              <Link to={place.canonicalUrl} className="hg-card-title-link">
                {place.name}
              </Link>
            ) : (
              place.name
            )}
          </h3>
        </div>

        {/* Always-visible access / hazard / permit advisory (never hover-only) */}
        {restrictionNote && (
          <div className="hg-card-advisory">
            <RestrictionBadge
              warning={restrictionNote}
              id={`hg-restriction-${place.id}`}
              className="hg-restriction-inline"
            />
          </div>
        )}

        {narrative && (
          <div className="hg-card-narrative">
            <p className="hg-narrative-label">{narrative.heading}</p>
            <p className="hg-narrative-text">{truncateExcerpt(narrative.text, 175)}</p>
          </div>
        )}

        {place.interests?.length > 0 && (
          <ul className="hg-tag-list" aria-label="Destination interests">
            {place.interests.map((slug, idx) => {
              const label = place.interestLabels?.[idx] || slug;
              return (
                <li key={slug}>
                  <button
                    type="button"
                    className="hg-interest-chip"
                    onClick={() => onSelectInterest?.(slug)}
                  >
                    {label}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <dl className="hg-meta-grid">
          <div className="hg-meta-row">
            <dt>Recorded season</dt>
            <dd>
              {place.bestTimeToVisit ? place.bestTimeToVisit : 'Seasonal information unavailable'}
            </dd>
          </div>
          <div className="hg-meta-row">
            <dt>Physical effort</dt>
            <dd>{accessLabel}</dd>
          </div>
        </dl>

        <ul className="hg-indicator-list" aria-label="Information availability">
          {indicators.map((ind) => (
            <li key={ind.key} className={`hg-indicator hg-indicator-${ind.tone}`}>
              {ind.label}
            </li>
          ))}
        </ul>

        <div className="hg-card-actions">
          {place.canonicalUrl && (
            <Link to={place.canonicalUrl} className="hg-primary-cta">
              View destination details
            </Link>
          )}
          <button
            type="button"
            className="hg-details-toggle"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            onClick={() => setDetailsOpen((prev) => !prev)}
          >
            {detailsOpen ? 'Hide notes & sources' : 'Advisories, sources & related'}
          </button>
        </div>

        {detailsOpen && (
          <div id={detailsId} className="hg-disclosure">
            {hasSafetyDetails && (
              <section className="hg-disclosure-section">
                <h4 className="hg-disclosure-heading">Access &amp; safety notes</h4>
                {place.safetyNotes ? (
                  <p className="hg-disclosure-text">{place.safetyNotes}</p>
                ) : (
                  <p className="hg-disclosure-text">
                    No specific travel advisory is recorded in the available destination information.
                  </p>
                )}
                {showPermDetail && (
                  <p className="hg-disclosure-text">
                    <strong>Permissions:</strong> {permText}
                  </p>
                )}
                {showSeasonalDetail && (
                  <p className="hg-disclosure-text">
                    <strong>Seasonal restrictions:</strong> {seasonalText}
                  </p>
                )}
                {place.visitorInfo?.entryFeeStatus === 'unconfirmed' && (
                  <p className="hg-disclosure-text">
                    <strong>Entry fee:</strong> Unconfirmed — verify locally before visiting.
                  </p>
                )}
              </section>
            )}

            {!hasSafetyDetails && place.travelAdvisoryStatus === 'none_identified' && (
              <section className="hg-disclosure-section">
                <h4 className="hg-disclosure-heading">Safety advisory status</h4>
                <p className="hg-disclosure-text">
                  No specific travel advisory is recorded in the available destination information.
                </p>
              </section>
            )}

            {hasSources && (
              <section className="hg-disclosure-section">
                <h4 className="hg-disclosure-heading">Reference sources</h4>
                <ul className="hg-source-list">
                  {place.sources.map((src, idx) => (
                    <li key={`${src.title}-${idx}`} className="hg-source-item">
                      {src.url ? (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hg-source-link"
                        >
                          {src.title}
                        </a>
                      ) : (
                        <span>{src.title}</span>
                      )}
                      {src.publisher && <span className="hg-source-meta"> · {src.publisher}</span>}
                      {src.lastVerifiedAt && (
                        <span className="hg-source-meta"> · Checked {src.lastVerifiedAt}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {hasImageAttribution && (
              <section className="hg-disclosure-section">
                <h4 className="hg-disclosure-heading">Image attribution</h4>
                <p className="hg-disclosure-text">
                  {place.image.attribution ||
                    `Photo by ${place.image.photographer || 'attributed author'}${
                      place.image.license ? ` (${place.image.license})` : ''
                    }`}
                  {place.image.sourcePageUrl && (
                    <>
                      {' · '}
                      <a
                        href={place.image.sourcePageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hg-source-link"
                      >
                        Image source
                      </a>
                    </>
                  )}
                </p>
                <p className="hg-disclosure-note">
                  Photo comes from the existing verified image catalog; destination-specific visual
                  relevance has not been independently re-audited in this phase.
                </p>
              </section>
            )}

            {place.relatedDestinations?.length > 0 && (
              <section className="hg-disclosure-section">
                <h4 className="hg-disclosure-heading">Related offbeat destinations</h4>
                <ul className="hg-related-list">
                  {place.relatedDestinations.map((rel) => (
                    <li key={rel.id} className="hg-related-item">
                      <Link to={rel.canonicalUrl} className="hg-related-link">
                        {rel.name}
                      </Link>
                      <span className="hg-related-reason">{rel.reasonLabel}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
