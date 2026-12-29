import React from 'react';
import SmartImage from './common/SmartImage';

/**
 * ExploreFeatureCard — Reference A ("me.moozi.ai") inspired portrait feature card
 * for the Explore Page 3D layered coverflow showcase.
 *
 * Interaction model:
 * - Outer .ef-card-slot owns coverflow positioning & GSAP Stage A/B transforms.
 * - Stretched semantic <button type="button" className="ef-card-trigger"> provides accessible
 *   keyboard focus & click/tap handling without nesting block headings/lists inside <button>.
 * - Inner .ef-card-surface owns local hover/focus/active lift, 3D shadow depth, subtle photo zoom,
 *   dark readability overlay, and smooth feature-list reveal.
 */
export default function ExploreFeatureCard({
  feature,
  offset,
  isCenter,
  isExpanded,
  isWrappingBack = false,
  slotStyle,
  slotRef,
  cardWidth,
  cardHeight,
  onSelect,
  onHoverChange,
  onFocusChange
}) {
  const absOffset = Math.abs(offset);
  const slotClass =
    absOffset === 0
      ? 'is-center'
      : absOffset === 1
      ? offset < 0
        ? 'is-flank-left-1'
        : 'is-flank-right-1'
      : offset < 0
      ? 'is-flank-left-2'
      : 'is-flank-right-2';

  const detailsId = `ef-card-details-${feature.id}`;

  return (
    <article
      ref={slotRef}
      className={`ef-card-slot ${slotClass}${isExpanded ? ' is-expanded' : ''}${
        isWrappingBack ? ' is-wrapping-back' : ''
      }`}
      data-feature-id={feature.id}
      data-feature-number={feature.number}
      data-offset={offset}
      style={{
        width: `${cardWidth}px`,
        height: `${cardHeight}px`,
        ...slotStyle
      }}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') onHoverChange?.(feature.id, true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'touch') onHoverChange?.(feature.id, false);
      }}
    >
      <div className="ef-card-surface">
        <div className="ef-card-media">
          <SmartImage
            src={feature.image.src}
            alt={feature.image.alt}
            className="ef-card-img"
            loading="eager"
            decoding="async"
            onlineImageId={feature.image.onlineImageId}
            provider={feature.image.provider}
            photographer={feature.image.photographer}
            license={feature.image.license}
            attribution={feature.image.attribution}
            sourcePageUrl={feature.image.sourcePageUrl}
            backupImage={feature.image.backupImage}
          />
        </div>

        <div className="ef-card-scrim" aria-hidden="true" />
        <div className="ef-card-rim" aria-hidden="true" />

        <button
          type="button"
          className="ef-card-trigger"
          aria-expanded={Boolean(isExpanded)}
          aria-controls={detailsId}
          aria-label={
            feature.isAvailable && isCenter
              ? `${feature.number} ${feature.title}: ${feature.kicker}. Open ${feature.title}`
              : `${feature.number} ${feature.title}: ${feature.kicker}. ${
                  isExpanded ? 'Hide feature preview' : 'Preview feature highlights'
                }`
          }
          onClick={(e) => onSelect?.(feature.id, offset, e)}
          onFocus={() => onFocusChange?.(feature.id, true)}
          onBlur={() => onFocusChange?.(feature.id, false)}
        />

        <div className="ef-card-top-meta">
          <span className="ef-card-index">{feature.number}</span>
          {isCenter && <span className="ef-card-location">{feature.locationLabel}</span>}
        </div>

        <div className="ef-card-copy">
          <div className="ef-card-header-block">
            <h2 className="ef-card-title">{feature.title}</h2>
            <p className="ef-card-kicker">{feature.kicker}</p>
          </div>

          <div id={detailsId} className="ef-card-details">
            <p className="ef-card-desc">{feature.description}</p>
            <ul className="ef-card-highlights">
              {feature.highlights.map((bullet, idx) => (
                <li
                  key={bullet}
                  className="ef-card-highlight-item"
                  style={{ '--ef-item-delay': `${55 + idx * 42}ms` }}
                >
                  <span className="ef-highlight-dot" aria-hidden="true" />
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
            {feature.isAvailable ? (
              <span className="ef-card-phase-tag ef-card-live-tag">
                Open {feature.title} &rarr;
              </span>
            ) : (
              <span className="ef-card-phase-tag">Phase {feature.targetPhase} Experience</span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
