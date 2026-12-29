import React from 'react';
import { Link } from 'react-router-dom';
import SmartImage from './common/SmartImage';
import {
  formatConfidenceMeta,
  resolveResultDestinationUrl
} from '../utils/perfectMatch';

export default function PerfectMatchResultCard({ item, index }) {
  const destinationUrl = resolveResultDestinationUrl(item);
  const confidence = formatConfidenceMeta(item.confidenceLevel);
  const hasScore = typeof item.matchScore === 'number' && Number.isFinite(item.matchScore);
  const advisories = Array.isArray(item.advisories) ? item.advisories : [];
  const reasons = Array.isArray(item.matchedReasons) ? item.matchedReasons : [];
  const missingNotes = Array.isArray(item.missingDataNotes) ? item.missingDataNotes : [];
  const locationText = [item.districtName, item.stateName].filter(Boolean).join(', ');

  return (
    <article
      className="pm-result-card"
      data-place-id={item.id}
      data-confidence={item.confidenceLevel}
    >
      <div className="pm-result-media">
        <SmartImage
          src={item.image || item.thumbnailUrl}
          backupImage={item.backupImage || null}
          alt={item.name}
          className="pm-result-img"
          loading={index < 3 ? 'eager' : 'lazy'}
          decoding="async"
        />
        <div className="pm-result-score-overlay">
          {hasScore ? (
            <span className="pm-score-pill" aria-label={`${item.matchScore} percent match`}>
              {item.matchScore}% Match
            </span>
          ) : (
            <span className="pm-score-pill pm-score-pill-neutral">Curated Match</span>
          )}
          <span className={`pm-confidence-chip is-${confidence.key}`}>
            {confidence.label}
          </span>
        </div>
      </div>

      <div className="pm-result-body">
        <div className="pm-result-heading">
          {locationText && (
            <p className="pm-result-location">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
              <span>{locationText}</span>
            </p>
          )}
          <h3 className="pm-result-title">{item.name}</h3>
        </div>

        {/* Score basis & data coverage kept explicitly separate from match percentage */}
        <div className="pm-coverage-box" aria-label="Match evidence summary">
          <div className="pm-coverage-row">
            <span className="pm-coverage-basis">{item.scoreBasisLabel}</span>
            <span className="pm-coverage-pct">{item.weightedDataCoverage}% data</span>
          </div>
          <div className="pm-coverage-track" aria-hidden="true">
            <div
              className={`pm-coverage-fill is-${confidence.key}`}
              style={{ width: `${Math.max(0, Math.min(100, item.weightedDataCoverage || 0))}%` }}
            />
          </div>
          {confidence.notice && (
            <p className="pm-limited-notice">{confidence.notice}</p>
          )}
        </div>

        {item.description && (
          <p className="pm-result-desc">{item.description}</p>
        )}

        {reasons.length > 0 && (
          <div className="pm-reasons-block">
            <h4 className="pm-meta-heading">Why it matches</h4>
            <ul className="pm-reasons-list">
              {reasons.slice(0, 4).map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        )}

        {advisories.length > 0 && (
          <div className="pm-advisories-block" role="note" aria-label="Travel advisories">
            {advisories.slice(0, 2).map((adv) => (
              <p key={adv.code} className={`pm-advisory-pill is-${adv.code}`}>
                <strong>{adv.label}:</strong> {adv.detail}
              </p>
            ))}
          </div>
        )}

        {missingNotes.length > 0 && (
          <p className="pm-missing-notes">
            <strong>Data notes:</strong> {missingNotes.slice(0, 3).join(' · ')}
          </p>
        )}

        <div className="pm-result-footer">
          {destinationUrl ? (
            <Link to={destinationUrl} className="btn pm-view-btn">
              <span>View Destination</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="12 5 19 12 12 19" />
              </svg>
            </Link>
          ) : (
            <span className="pm-view-unavailable">Destination page unavailable</span>
          )}
        </div>
      </div>
    </article>
  );
}
