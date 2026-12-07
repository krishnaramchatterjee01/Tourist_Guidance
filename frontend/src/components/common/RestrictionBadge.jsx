import React from 'react';

function BadgeGlyph({ level, icon }) {
  if (level === 'informational') {
    return (
      <svg
        className="restriction-badge-icon"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="6.5" />
        <line x1="8" y1="7" x2="8" y2="11.5" strokeLinecap="round" />
        <circle cx="8" cy="4.7" r="0.7" fill="currentColor" stroke="none" />
      </svg>
    );
  }

  if (icon === '⛔') {
    return (
      <svg
        className="restriction-badge-icon"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="6.5" />
        <line x1="4.8" y1="8" x2="11.2" y2="8" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <svg
      className="restriction-badge-icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <path d="M8 2.2 14.2 13H1.8L8 2.2Z" strokeLinejoin="round" />
      <line x1="8" y1="6.3" x2="8" y2="9.6" strokeLinecap="round" />
      <circle cx="8" cy="11.4" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * Compact internal restriction badge rendered conditionally inside destination cards.
 * Returns null without wrapper markup when no verified restriction qualifies.
 */
export default function RestrictionBadge({ warning, compact = false, className = '' }) {
  if (!warning || !warning.badgeLabel) return null;

  const level = warning.level || 'caution';
  const classes = [
    'restriction-badge',
    `restriction-badge-${level}`,
    compact ? 'restriction-badge-compact' : '',
    className
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span
      className={classes}
      title={warning.detail || warning.label || warning.badgeLabel}
      aria-label={warning.label || warning.badgeLabel}
      data-restriction-type={warning.badgeType || level}
    >
      <BadgeGlyph level={level} icon={warning.icon} />
      <span className="restriction-badge-text">{warning.badgeLabel}</span>
    </span>
  );
}
