import React from 'react';

function NoteGlyph({ level, icon }) {
  if (level === 'informational') {
    return (
      <svg
        className="sd-restriction-note-icon"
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
        className="sd-restriction-note-icon"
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
      className="sd-restriction-note-icon"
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
 * Compact inline restriction note rendered strictly inside individual destination
 * detail pages when verified access conditions, permits, or hazards apply.
 */
export default function RestrictionBadge({ warning, id = 'sd-restriction-note', className = '' }) {
  const noteText = warning?.detailNote || warning?.label;
  if (!warning || !noteText) return null;

  const level = warning.level || 'caution';
  const classes = ['sd-restriction-note', `sd-restriction-note-${level}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <p
      id={id}
      className={classes}
      role="note"
      data-restriction-type={warning.badgeType || level}
    >
      <NoteGlyph level={level} icon={warning.icon} />
      <span className="sd-restriction-note-text">{noteText}</span>
    </p>
  );
}
