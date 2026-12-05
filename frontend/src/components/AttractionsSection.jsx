import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useImperativeHandle,
  forwardRef
} from 'react';
import { Link } from 'react-router-dom';
import SmartImage from './common/SmartImage';
import { getEntityImageProps } from '../utils/imageFallback';
import {
  computeAttractionsLayout,
  clampStartIndex,
  getAlignedScrollLeft,
  getNearestAlignedIndex,
  computeRevealStartIndex
} from '../utils/attractionsCarousel';

const AttractionsSection = forwardRef(function AttractionsSection(
  {
    destinations = [],
    id = 'attractions',
    discoverMoreUrl = '/explore'
  },
  ref
) {
  const sectionRef = useRef(null);
  const containerRef = useRef(null);
  const trackRef = useRef(null);
  const cardRefs = useRef([]);
  const linkRefs = useRef([]);

  const layoutRef = useRef(
    computeAttractionsLayout({
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1440,
      containerInnerWidth: typeof window !== 'undefined' ? Math.min(1272, window.innerWidth - 48) : 1272,
      itemCount: destinations.length
    })
  );
  const activeStartIndexRef = useRef(0);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticTimerRef = useRef(null);
  const scrollSettleTimerRef = useRef(null);

  // Distinct states for hover, selection, and keyboard focus
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [hoveredIndex, setHoveredIndex] = useState(null);
  const [focusedIndex, setFocusedIndex] = useState(null);
  const [isInteracting, setIsInteracting] = useState(false);
  const [isSectionVisible, setIsSectionVisible] = useState(true);
  const [isDocHidden, setIsDocHidden] = useState(
    typeof document !== 'undefined' ? document.hidden : false
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(layoutRef.current.hasOverflow);

  const [canScrollPrev, setCanScrollPrev] = useState(false);
  const [canScrollNext, setCanScrollNext] = useState(layoutRef.current.hasOverflow);

  // Active card: keyboard focus has highest priority, then hover, then explicit click/touch selection
  const activeIndex = focusedIndex !== null ? focusedIndex : (hoveredIndex !== null ? hoveredIndex : selectedIndex);

  const getCardOffsets = useCallback(() => {
    const count = destinations.length;
    const offsets = new Array(count);
    for (let i = 0; i < count; i += 1) {
      const el = cardRefs.current[i];
      if (!el) return [];
      offsets[i] = el.offsetLeft;
    }
    return offsets;
  }, [destinations.length]);

  // Update scroll boundaries
  const updateScrollState = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const { scrollLeft, scrollWidth, clientWidth } = track;
    const overflow = scrollWidth - clientWidth > 4;
    setHasOverflow(overflow);
    setCanScrollPrev(overflow && scrollLeft > 4);
    setCanScrollNext(overflow && scrollLeft < scrollWidth - clientWidth - 4);
  }, []);

  const syncIndexFromScroll = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const layout = layoutRef.current;
    const nearest = getNearestAlignedIndex(track.scrollLeft, {
      cardOffsets: getCardOffsets(),
      stepWidth: layout.stepWidth,
      padX: layout.padX,
      maxIndex: layout.maxIndex
    });
    activeStartIndexRef.current = nearest;
    isProgrammaticScrollRef.current = false;
    updateScrollState();
  }, [getCardOffsets, updateScrollState]);

  const scrollToCardIndex = useCallback(
    (targetIndex, behaviorOverride = null) => {
      const track = trackRef.current;
      if (!track) return;
      const layout = layoutRef.current;
      const clampedIdx = clampStartIndex(targetIndex, layout.maxIndex);
      const maxScrollLeft = Math.max(0, track.scrollWidth - track.clientWidth);
      const targetLeft = layout.hasOverflow
        ? getAlignedScrollLeft(clampedIdx, {
            cardOffsets: getCardOffsets(),
            stepWidth: layout.stepWidth,
            padX: layout.padX,
            maxIndex: layout.maxIndex,
            maxScrollLeft
          })
        : 0;

      const behavior =
        behaviorOverride || (prefersReducedMotion ? 'auto' : 'smooth');

      activeStartIndexRef.current = clampedIdx;
      isProgrammaticScrollRef.current = behavior === 'smooth';
      if (programmaticTimerRef.current) clearTimeout(programmaticTimerRef.current);
      if (isProgrammaticScrollRef.current) {
        programmaticTimerRef.current = setTimeout(() => {
          isProgrammaticScrollRef.current = false;
        }, 550);
      }

      setCanScrollPrev(layout.hasOverflow && clampedIdx > 0);
      setCanScrollNext(layout.hasOverflow && clampedIdx < layout.maxIndex);
      track.scrollTo({ left: targetLeft, behavior });
    },
    [getCardOffsets, prefersReducedMotion]
  );

  const applyResponsiveLayout = useCallback(
    (realign = true) => {
      const container = containerRef.current;
      const track = trackRef.current;
      if (!container || !track || typeof window === 'undefined') return;

      const cs = window.getComputedStyle(container);
      const padLeft = parseFloat(cs.paddingLeft) || 0;
      const padRight = parseFloat(cs.paddingRight) || 0;
      const containerInnerWidth = container.clientWidth - padLeft - padRight;
      if (containerInnerWidth <= 0) return;

      const nextLayout = computeAttractionsLayout({
        viewportWidth: window.innerWidth,
        containerInnerWidth,
        itemCount: destinations.length
      });
      layoutRef.current = nextLayout;

      track.style.setProperty('--att-visible', String(nextLayout.visibleCount));
      track.style.setProperty('--att-gap', `${nextLayout.gap}px`);
      track.style.setProperty('--att-pad-x', `${nextLayout.padX}px`);
      track.style.setProperty('--att-card-w', `${nextLayout.cardWidth}px`);
      track.style.setProperty('--att-card-h', `${nextLayout.cardHeight}px`);
      track.style.setProperty('--att-track-w', `${nextLayout.trackWidth}px`);

      const clampedIndex = clampStartIndex(activeStartIndexRef.current, nextLayout.maxIndex);
      activeStartIndexRef.current = clampedIndex;
      setHasOverflow(nextLayout.hasOverflow);

      if (realign) {
        isProgrammaticScrollRef.current = false;
        const maxScrollLeft = Math.max(0, track.scrollWidth - track.clientWidth);
        const alignedLeft = nextLayout.hasOverflow
          ? getAlignedScrollLeft(clampedIndex, {
              cardOffsets: getCardOffsets(),
              stepWidth: nextLayout.stepWidth,
              padX: nextLayout.padX,
              maxIndex: nextLayout.maxIndex,
              maxScrollLeft
            })
          : 0;
        track.scrollTo({ left: alignedLeft, behavior: 'auto' });
      }

      updateScrollState();
    },
    [destinations.length, getCardOffsets, updateScrollState]
  );

  useLayoutEffect(() => {
    cardRefs.current = cardRefs.current.slice(0, destinations.length);
    applyResponsiveLayout(true);
  }, [applyResponsiveLayout, destinations.length]);

  useEffect(() => {
    const container = containerRef.current;
    const track = trackRef.current;
    if (!container || !track || typeof window === 'undefined') return;

    const handleResize = () => applyResponsiveLayout(true);
    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => applyResponsiveLayout(true));
      ro.observe(container);
    }

    const handleScrollEnd = () => syncIndexFromScroll();
    track.addEventListener('scrollend', handleScrollEnd);
    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('orientationchange', handleResize, { passive: true });

    return () => {
      if (ro) ro.disconnect();
      track.removeEventListener('scrollend', handleScrollEnd);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      if (programmaticTimerRef.current) clearTimeout(programmaticTimerRef.current);
      if (scrollSettleTimerRef.current) clearTimeout(scrollSettleTimerRef.current);
    };
  }, [applyResponsiveLayout, syncIndexFromScroll]);

  const handleTrackScroll = useCallback(() => {
    updateScrollState();
    if (scrollSettleTimerRef.current) clearTimeout(scrollSettleTimerRef.current);
    scrollSettleTimerRef.current = setTimeout(() => {
      if (!isProgrammaticScrollRef.current) {
        syncIndexFromScroll();
      } else {
        isProgrammaticScrollRef.current = false;
      }
    }, 140);
  }, [syncIndexFromScroll, updateScrollState]);

  useEffect(() => {
    const mq =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mq) {
      setPrefersReducedMotion(mq.matches);
      const handler = (e) => setPrefersReducedMotion(e.matches);
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
  }, []);

  useEffect(() => {
    const handleVisibility = () => setIsDocHidden(document.hidden);
    document.addEventListener('visibilitychange', handleVisibility);

    let io;
    if (typeof IntersectionObserver !== 'undefined' && sectionRef.current) {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) setIsSectionVisible(entry.isIntersecting);
        },
        { threshold: 0.02 }
      );
      io.observe(sectionRef.current);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (io) io.disconnect();
    };
  }, []);

  // Gentle auto-swipe for overflowing Attractions carousel; pauses cleanly on user interaction
  const isAutoplayPaused =
    hoveredIndex !== null ||
    focusedIndex !== null ||
    selectedIndex !== null ||
    isInteracting ||
    prefersReducedMotion ||
    !hasOverflow ||
    !isSectionVisible ||
    isDocHidden;

  useEffect(() => {
    if (isAutoplayPaused) return undefined;
    const timerId = setInterval(() => {
      const track = trackRef.current;
      if (!track) return;
      const layout = layoutRef.current;
      if (!layout.hasOverflow || layout.maxIndex <= 0) return;

      const { scrollLeft, scrollWidth, clientWidth } = track;
      const currentIdx = getNearestAlignedIndex(scrollLeft, {
        cardOffsets: getCardOffsets(),
        stepWidth: layout.stepWidth,
        padX: layout.padX,
        maxIndex: layout.maxIndex
      });

      if (currentIdx >= layout.maxIndex || scrollLeft + clientWidth >= scrollWidth - 4) {
        scrollToCardIndex(0, 'smooth');
      } else {
        scrollToCardIndex(currentIdx + 1, 'smooth');
      }
    }, 3200);

    return () => clearInterval(timerId);
  }, [isAutoplayPaused, getCardOffsets, scrollToCardIndex]);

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
        const layout = layoutRef.current;
        const targetStart = computeRevealStartIndex(matchIdx, {
          currentStartIndex: activeStartIndexRef.current,
          visibleCount: layout.visibleCount,
          itemCount: destinations.length
        });
        if (sectionRef.current) {
          sectionRef.current.scrollIntoView({
            behavior: prefersReducedMotion ? 'auto' : 'smooth',
            block: 'nearest'
          });
        }
        scrollToCardIndex(targetStart);
        return true;
      }
      return false;
    }
  }));

  // Scroll controls
  const scrollByCard = (direction) => {
    const track = trackRef.current;
    if (!track) return;
    const layout = layoutRef.current;
    const baseIdx = isProgrammaticScrollRef.current
      ? activeStartIndexRef.current
      : getNearestAlignedIndex(track.scrollLeft, {
          cardOffsets: getCardOffsets(),
          stepWidth: layout.stepWidth,
          padX: layout.padX,
          maxIndex: layout.maxIndex
        });

    const nextIdx = direction === 'prev' ? baseIdx - 1 : baseIdx + 1;
    scrollToCardIndex(nextIdx);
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

  const handleTrackKeyDown = (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      scrollByCard('prev');
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      scrollByCard('next');
    }
  };

  return (
    <section ref={sectionRef} className="section attractions-section home-attractions-section" id={id} aria-label="Attractions">
      <div className="attractions-header">
        <h2 className="attractions-title">ATTRACTIONS</h2>
        <div className="attractions-tagline-wrapper">
          <span className="attractions-tagline-line" aria-hidden="true"></span>
          <p className="attractions-tagline">worth a thousand stories</p>
          <span className="attractions-tagline-line" aria-hidden="true"></span>
        </div>
      </div>

      <div className="attractions-container" ref={containerRef}>
        {/* Scrollable Track */}
        <div
          className={`attractions-track${!hasOverflow ? ' is-centered' : ''}`}
          ref={trackRef}
          onScroll={handleTrackScroll}
          onPointerDown={() => {
            isProgrammaticScrollRef.current = false;
            setIsInteracting(true);
          }}
          onPointerUp={() => setIsInteracting(false)}
          onPointerCancel={() => setIsInteracting(false)}
          onTouchStart={() => {
            isProgrammaticScrollRef.current = false;
            setIsInteracting(true);
          }}
          onTouchEnd={() => setIsInteracting(false)}
          onWheel={() => {
            isProgrammaticScrollRef.current = false;
          }}
          onKeyDown={handleTrackKeyDown}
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
                onPointerEnter={(e) => {
                  if (e.pointerType !== 'touch') setHoveredIndex(idx);
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType !== 'touch') {
                    setHoveredIndex((prev) => (prev === idx ? null : prev));
                  }
                }}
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
