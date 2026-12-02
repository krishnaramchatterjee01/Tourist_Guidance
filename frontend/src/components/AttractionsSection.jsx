import React, { useState, useRef, useEffect, useCallback, useImperativeHandle, forwardRef } from 'react';
import { Link } from 'react-router-dom';
import SmartImage from './common/SmartImage';
import { getEntityImageProps } from '../utils/imageFallback';

const AttractionsSection = forwardRef(function AttractionsSection(
  {
    destinations = [],
    id = 'attractions',
    discoverMoreUrl = '/explore'
  },
  ref
) {
  const trackRef = useRef(null);
  const cardRefs = useRef([]);
  const linkRefs = useRef([]);

  // Distinct states for hover, selection, and keyboard focus
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [hoveredIndex, setHoveredIndex] = useState(null);
  const [focusedIndex, setFocusedIndex] = useState(null);

  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(true);

  // Active card: keyboard focus has highest priority, then hover, then explicit click/touch selection
  const activeIndex = focusedIndex !== null ? focusedIndex : (hoveredIndex !== null ? hoveredIndex : selectedIndex);

  // Update scroll boundaries
  const updateScrollState = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const { scrollLeft, scrollWidth, clientWidth } = track;
    setCanScrollPrev(scrollLeft > 5);
    setCanScrollNext(scrollLeft < scrollWidth - clientWidth - 5);
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    updateScrollState();
    window.addEventListener('resize', updateScrollState, { passive: true });
    return () => window.removeEventListener('resize', updateScrollState);
  }, [updateScrollState, destinations]);

  // Imperative handle for search autocomplete integration
  useImperativeHandle(ref, () => ({
    revealCard: (name) => {
      if (!name || !destinations.length) return false;
      const cleanName = name.toLowerCase().trim();
      const matchIdx = destinations.findIndex(
        (d) =>
          (d.title && d.title.toLowerCase().includes(cleanName)) ||
          (d.destination && d.destination.toLowerCase().includes(cleanName))
      );

      if (matchIdx !== -1) {
        setSelectedIndex(matchIdx);
        const cardEl = cardRefs.current[matchIdx];
        if (cardEl && trackRef.current) {
          cardEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
        }
        return true;
      }
      return false;
    }
  }));

  // Scroll controls
  const scrollByCard = (direction) => {
    const track = trackRef.current;
    if (!track) return;
    const card = track.querySelector('.attraction-card-wrapper');
    const step = card ? card.offsetWidth + 10 : 282;
    track.scrollBy({
      left: direction === 'prev' ? -step : step,
      behavior: 'smooth'
    });
  };

  // Touch and click selection
  const handleCardSelect = (idx) => {
    setSelectedIndex((prev) => (prev === idx ? null : idx));
  };

  // Keyboard navigation on trigger button
  const handleTriggerKeyDown = (e, idx) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleCardSelect(idx);
    }
  };

  return (
    <section className="section attractions-section home-attractions-section" id={id} aria-label="Attractions">
      <div className="attractions-header">
        <h2 className="attractions-title">ATTRACTIONS</h2>
        <div className="attractions-tagline-wrapper">
          <span className="attractions-tagline-line" aria-hidden="true"></span>
          <p className="attractions-tagline">worth a thousand stories</p>
          <span className="attractions-tagline-line" aria-hidden="true"></span>
        </div>
      </div>

      <div className="attractions-container">
        {/* Scrollable Track */}
        <div
          className="attractions-track"
          ref={trackRef}
          onScroll={updateScrollState}
          role="region"
          aria-label="Attractions destination cards carousel"
          tabIndex={0}
        >
          {destinations.map((dest, idx) => {
            const isRaised = activeIndex === idx;
            const title = dest.title || dest.destination;
            const destUrl = dest.buttonUrl || '/explore';

            return (
              <div
                key={`${title}-${idx}`}
                ref={(el) => (cardRefs.current[idx] = el)}
                className={`attraction-card-wrapper ${isRaised ? 'is-active' : ''}`}
                onMouseEnter={() => setHoveredIndex(idx)}
                onMouseLeave={() => setHoveredIndex(null)}
              >
                {/* Visual Card Surface */}
                <div className="attraction-card">
                  <SmartImage
                    src={dest.image}
                    alt={dest.alt || title}
                    className="attraction-card-img"
                    loading={idx < 4 ? 'eager' : 'lazy'}
                    decoding="async"
                    {...getEntityImageProps(dest)}
                  />
                  <div className="attraction-card-gradient" aria-hidden="true"></div>

                  {/* Semantic selection trigger for click, touch, and keyboard activation */}
                  <button
                    type="button"
                    className="attraction-card-trigger"
                    onClick={() => handleCardSelect(idx)}
                    onKeyDown={(e) => handleTriggerKeyDown(e, idx)}
                    aria-label={`Select ${title} attraction`}
                    aria-pressed={isRaised}
                  >
                    <span className="sr-only">Select {title}</span>
                  </button>

                  {/* Card Content & Revealed Explore Button */}
                  <div className="attraction-card-content">
                    <h3 className="attraction-card-name">{title}</h3>
                    <Link
                      to={destUrl}
                      ref={(el) => (linkRefs.current[idx] = el)}
                      className="attraction-explore-btn"
                      tabIndex={isRaised ? 0 : -1}
                      aria-hidden={!isRaised}
                      onFocus={() => setFocusedIndex(idx)}
                      onBlur={() => setFocusedIndex(null)}
                    >
                      Explore
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Carousel Navigation Arrows */}
        <div className="attractions-nav-controls">
          <button
            type="button"
            className="attractions-nav-arrow"
            onClick={() => scrollByCard('prev')}
            disabled={!canScrollPrev}
            aria-label="Previous attractions"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="19" y1="12" x2="5" y2="12"></line>
              <polyline points="12 19 5 12 12 5"></polyline>
            </svg>
          </button>

          <button
            type="button"
            className="attractions-nav-arrow"
            onClick={() => scrollByCard('next')}
            disabled={!canScrollNext}
            aria-label="Next attractions"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="12" x2="19" y2="12"></line>
              <polyline points="12 5 19 12 12 19"></polyline>
            </svg>
          </button>
        </div>

        {/* Discover More Button */}
        <div className="attractions-cta-wrapper">
          <Link to={discoverMoreUrl} className="attractions-discover-more-btn">
            Discover more
          </Link>
        </div>
      </div>
    </section>
  );
});

export default AttractionsSection;
