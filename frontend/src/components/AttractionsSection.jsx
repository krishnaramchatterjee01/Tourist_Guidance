import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useImperativeHandle,
  forwardRef
} from 'react';
import { Link } from 'react-router-dom';
import SmartImage from './common/SmartImage';
import DiscoveryCategoryPicture from './DiscoveryCategoryPicture';
import { getEntityImageProps } from '../utils/imageFallback';
import { syncSmoothScrollPosition } from '../utils/scrollPolicy';
import {
  computeAttractionsLayout,
  computeRevealStartIndex,
  wrapLoopX
} from '../utils/attractionsCarousel';

const SET_COUNT = 5;
const MIDDLE_SET_INDEX = 2;
const AUTOPLAY_INTERVAL_MS = 2000;
const SLIDE_DURATION_MS = 420;

const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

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
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const cardRefs = useRef([]);
  const linkRefs = useRef([]);

  const n = destinations.length;

  const [layout, setLayout] = useState(() =>
    computeAttractionsLayout({
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1440,
      containerInnerWidth: typeof window !== 'undefined' ? Math.min(1272, window.innerWidth - 48) : 1272,
      itemCount: n
    })
  );
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  // Distinct active states so hover, focus, or click/tap cleanly pauses autoplay
  const [selectedFlatIdx, setSelectedFlatIdx] = useState(null);
  const [hoveredFlatIdx, setHoveredFlatIdx] = useState(null);
  const [focusedFlatIdx, setFocusedFlatIdx] = useState(null);
  const [isSectionVisible, setIsSectionVisible] = useState(true);
  const [isDocHidden, setIsDocHidden] = useState(
    typeof document !== 'undefined' ? document.hidden : false
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  // Seamless loop translation & animation refs
  const currentXRef = useRef(0);
  const targetXRef = useRef(0);
  const startXRef = useRef(0);
  const animStartTimeRef = useRef(0);
  const animDurationRef = useRef(SLIDE_DURATION_MS);
  const isSlidingRef = useRef(false);
  const slideSourceRef = useRef('autoplay');
  const interruptedSlideRef = useRef(false);
  const animFrameIdRef = useRef(null);
  const autoplayTimerRef = useRef(null);
  const lastSlideStartRef = useRef(0);

  // Touch swipe tracking refs
  const touchStartPosRef = useRef({ x: 0, y: 0 });
  const dragStartXRef = useRef(0);
  const isDraggingRef = useRef(false);
  const gestureLockRef = useRef(null);
  const suppressClickUntilRef = useRef(0);
  const suppressOutsideClearUntilRef = useRef(0);

  const shouldClone = n > layout.visibleCount;
  const allFitStationary = !layout.hasOverflow;

  const renderedItems = useMemo(() => {
    if (!n) return [];
    if (!shouldClone) {
      return destinations.map((d, i) => ({
        ...d,
        _setIndex: 0,
        _origIndex: i,
        _uniqueKey: `0-${i}-${d.title || d.destination || i}`
      }));
    }
    const items = [];
    for (let setIdx = 0; setIdx < SET_COUNT; setIdx += 1) {
      for (let i = 0; i < n; i += 1) {
        items.push({
          ...destinations[i],
          _setIndex: setIdx,
          _origIndex: i,
          _uniqueKey: `${setIdx}-${i}-${destinations[i].title || destinations[i].destination || i}`
        });
      }
    }
    return items;
  }, [destinations, n, shouldClone]);

  const activeFlatIdx =
    focusedFlatIdx !== null
      ? focusedFlatIdx
      : hoveredFlatIdx !== null
      ? hoveredFlatIdx
      : selectedFlatIdx;

  const setTrackTransform = useCallback((x) => {
    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
    }
  }, []);

  const shiftActiveFlatIndices = useCallback(
    (deltaCards) => {
      if (!deltaCards) return;
      const total = SET_COUNT * n;
      const shift = (prev) => {
        if (prev === null) return null;
        return ((prev + deltaCards) % total + total) % total;
      };
      setSelectedFlatIdx(shift);
      setHoveredFlatIdx(shift);
      setFocusedFlatIdx(shift);
    },
    [n]
  );

  const wrapPosition = useCallback(() => {
    const activeLayout = layoutRef.current;
    if (!n || !activeLayout.hasOverflow) return;
    const setLength = n * activeLayout.stepWidth;
    const { x, deltaSets } = wrapLoopX(currentXRef.current, setLength);
    if (deltaSets !== 0) {
      currentXRef.current = x;
      targetXRef.current += deltaSets * setLength;
      startXRef.current += deltaSets * setLength;
      setTrackTransform(x);
      shiftActiveFlatIndices(-deltaSets * n);
    }
  }, [n, setTrackTransform, shiftActiveFlatIndices]);

  // Compute and apply exact responsive card/track sizing before paint & on resize
  const recomputeLayout = useCallback(() => {
    const container = containerRef.current;
    if (!container || typeof window === 'undefined') return;

    const cs = window.getComputedStyle(container);
    const padLeft = parseFloat(cs.paddingLeft) || 0;
    const padRight = parseFloat(cs.paddingRight) || 0;
    const containerInnerWidth = container.clientWidth - padLeft - padRight;
    if (containerInnerWidth <= 0) return;

    const nextLayout = computeAttractionsLayout({
      viewportWidth: window.innerWidth,
      containerInnerWidth,
      itemCount: n
    });

    const prevLayout = layoutRef.current;
    const layoutChanged =
      prevLayout.visibleCount !== nextLayout.visibleCount ||
      prevLayout.gap !== nextLayout.gap ||
      prevLayout.padX !== nextLayout.padX ||
      prevLayout.cardWidth !== nextLayout.cardWidth ||
      prevLayout.cardHeight !== nextLayout.cardHeight ||
      prevLayout.trackWidth !== nextLayout.trackWidth ||
      prevLayout.hasOverflow !== nextLayout.hasOverflow;

    // Preserve leftmost card alignment seamlessly across viewport transitions
    if (n > 0 && nextLayout.hasOverflow) {
      let alignedOrigIdx = 0;
      if (prevLayout.hasOverflow && prevLayout.stepWidth > 0) {
        const prevBase = -(MIDDLE_SET_INDEX * n * prevLayout.stepWidth);
        const offsetFromBase = Math.round((prevBase - currentXRef.current) / prevLayout.stepWidth);
        alignedOrigIdx = ((offsetFromBase % n) + n) % n;
      }
      const nextBase = -(MIDDLE_SET_INDEX * n * nextLayout.stepWidth);
      const nextX = nextBase - alignedOrigIdx * nextLayout.stepWidth;
      const setLen = n * nextLayout.stepWidth;
      const { x: wrappedX } = wrapLoopX(nextX, setLen);
      currentXRef.current = wrappedX;
      targetXRef.current = wrappedX;
      isSlidingRef.current = false;
      interruptedSlideRef.current = false;
      setTrackTransform(wrappedX);
    } else {
      currentXRef.current = 0;
      targetXRef.current = 0;
      isSlidingRef.current = false;
      interruptedSlideRef.current = false;
      setTrackTransform(0);
    }

    if (layoutChanged) {
      layoutRef.current = nextLayout;
      setLayout(nextLayout);
    }
  }, [n, setTrackTransform]);

  useLayoutEffect(() => {
    const targetCount = shouldClone ? SET_COUNT * n : n;
    cardRefs.current = cardRefs.current.slice(0, targetCount);
    recomputeLayout();
  }, [recomputeLayout, n, shouldClone]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof window === 'undefined') return undefined;

    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => recomputeLayout());
      ro.observe(container);
    }

    window.addEventListener('resize', recomputeLayout, { passive: true });
    window.addEventListener('orientationchange', recomputeLayout, { passive: true });

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', recomputeLayout);
      window.removeEventListener('orientationchange', recomputeLayout);
    };
  }, [recomputeLayout]);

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
    return undefined;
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

  // Autoplay pauses cleanly during user interaction, selection, offscreen, or reduced-motion
  const isAutoplayPaused =
    hoveredFlatIdx !== null ||
    focusedFlatIdx !== null ||
    selectedFlatIdx !== null ||
    prefersReducedMotion ||
    allFitStationary ||
    !isSectionVisible ||
    isDocHidden;

  const isAutoplayPausedRef = useRef(isAutoplayPaused);
  isAutoplayPausedRef.current = isAutoplayPaused;

  const startSlideTo = useCallback(
    (targetX, duration = SLIDE_DURATION_MS, onDone = null, source = 'autoplay') => {
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
      }
      if (autoplayTimerRef.current) {
        clearTimeout(autoplayTimerRef.current);
        autoplayTimerRef.current = null;
      }

      slideSourceRef.current = source;

      if (prefersReducedMotion || duration <= 0) {
        currentXRef.current = targetX;
        targetXRef.current = targetX;
        isSlidingRef.current = false;
        interruptedSlideRef.current = false;
        setTrackTransform(targetX);
        wrapPosition();
        if (onDone) onDone();
        return;
      }

      startXRef.current = currentXRef.current;
      targetXRef.current = targetX;
      animStartTimeRef.current = performance.now();
      animDurationRef.current = duration;
      isSlidingRef.current = true;
      interruptedSlideRef.current = false;

      const tick = (now) => {
        const elapsed = now - animStartTimeRef.current;
        const progress = Math.min(1, elapsed / animDurationRef.current);
        const eased = easeOutCubic(progress);
        const nextX = startXRef.current + (targetXRef.current - startXRef.current) * eased;

        currentXRef.current = nextX;
        setTrackTransform(nextX);

        if (progress < 1) {
          animFrameIdRef.current = requestAnimationFrame(tick);
        } else {
          currentXRef.current = targetXRef.current;
          setTrackTransform(targetXRef.current);
          isSlidingRef.current = false;
          interruptedSlideRef.current = false;
          animFrameIdRef.current = null;
          wrapPosition();
          if (onDone) onDone();
        }
      };

      animFrameIdRef.current = requestAnimationFrame(tick);
    },
    [prefersReducedMotion, setTrackTransform, wrapPosition]
  );

  // Strict forward 2000ms autoplay step
  const triggerAutoplaySlide = useCallback(() => {
    const activeLayout = layoutRef.current;
    if (
      isAutoplayPausedRef.current ||
      isDraggingRef.current ||
      !n ||
      !activeLayout.hasOverflow ||
      prefersReducedMotion
    ) {
      return;
    }

    wrapPosition();
    const stepSize = activeLayout.stepWidth;
    const base = -(MIDDLE_SET_INDEX * n * stepSize);
    const nearestOffset = Math.round((currentXRef.current - base) / stepSize);
    const nextTargetX = base + (nearestOffset - 1) * stepSize;

    lastSlideStartRef.current = performance.now();
    startSlideTo(nextTargetX, SLIDE_DURATION_MS, () => {
      if (!isAutoplayPausedRef.current && !isDraggingRef.current) {
        const elapsed = performance.now() - lastSlideStartRef.current;
        const delay = Math.max(200, AUTOPLAY_INTERVAL_MS - elapsed);
        autoplayTimerRef.current = setTimeout(() => {
          triggerAutoplaySlide();
        }, delay);
      }
    });
  }, [n, prefersReducedMotion, startSlideTo, wrapPosition]);

  useEffect(() => {
    return () => {
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
      }
      if (autoplayTimerRef.current) {
        clearTimeout(autoplayTimerRef.current);
        autoplayTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (isAutoplayPaused) {
      if (animFrameIdRef.current && slideSourceRef.current === 'autoplay') {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
        if (isSlidingRef.current) {
          interruptedSlideRef.current = true;
          isSlidingRef.current = false;
        }
      }
      if (autoplayTimerRef.current) {
        clearTimeout(autoplayTimerRef.current);
        autoplayTimerRef.current = null;
      }
    } else if (isSlidingRef.current) {
      // A user-initiated snap or scroll slide is already in flight; its onDone schedules autoplay
    } else if (interruptedSlideRef.current && Math.abs(targetXRef.current - currentXRef.current) > 0.5) {
      const stepSize = Math.max(1, layoutRef.current.stepWidth);
      const remaining = Math.abs(targetXRef.current - currentXRef.current);
      const remainingDuration = Math.max(80, Math.round((remaining / stepSize) * SLIDE_DURATION_MS));
      lastSlideStartRef.current = performance.now();
      startSlideTo(targetXRef.current, remainingDuration, () => {
        if (!isAutoplayPausedRef.current) {
          const elapsed = performance.now() - lastSlideStartRef.current;
          const delay = Math.max(200, AUTOPLAY_INTERVAL_MS - elapsed);
          autoplayTimerRef.current = setTimeout(() => {
            triggerAutoplaySlide();
          }, delay);
        }
      }, 'autoplay');
    } else {
      autoplayTimerRef.current = setTimeout(() => {
        triggerAutoplaySlide();
      }, AUTOPLAY_INTERVAL_MS);
    }

    return () => {
      if (autoplayTimerRef.current) {
        clearTimeout(autoplayTimerRef.current);
        autoplayTimerRef.current = null;
      }
    };
  }, [isAutoplayPaused, startSlideTo, triggerAutoplaySlide]);

  // Manual navigation controls (prev moves backward 1 card, next moves forward 1 card)
  const scrollByCard = useCallback(
    (direction) => {
      const activeLayout = layoutRef.current;
      if (!n || !activeLayout.hasOverflow) return;

      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
      }
      if (autoplayTimerRef.current) {
        clearTimeout(autoplayTimerRef.current);
        autoplayTimerRef.current = null;
      }
      interruptedSlideRef.current = false;
      wrapPosition();

      const stepSize = activeLayout.stepWidth;
      const base = -(MIDDLE_SET_INDEX * n * stepSize);
      const refX = isSlidingRef.current ? targetXRef.current : currentXRef.current;
      const nearestOffset = Math.round((refX - base) / stepSize);
      const stepDelta = direction === 'prev' ? 1 : -1;
      const targetX = base + (nearestOffset + stepDelta) * stepSize;

      lastSlideStartRef.current = performance.now();
      startSlideTo(targetX, SLIDE_DURATION_MS, () => {
        if (!isAutoplayPausedRef.current) {
          autoplayTimerRef.current = setTimeout(() => {
            triggerAutoplaySlide();
          }, AUTOPLAY_INTERVAL_MS);
        }
      }, 'user');
    },
    [n, startSlideTo, triggerAutoplaySlide, wrapPosition]
  );

  // Imperative handle for search autocomplete integration
  useImperativeHandle(ref, () => ({
    revealCard: (name) => {
      if (!name || !n) return false;
      const cleanName = name.toLowerCase().trim();
      let matchIdx = destinations.findIndex(
        (d) =>
          (d.title && d.title.toLowerCase().trim() === cleanName) ||
          (d.destination && d.destination.toLowerCase().trim() === cleanName)
      );
      if (matchIdx === -1) {
        matchIdx = destinations.findIndex(
          (d) =>
            (d.title && d.title.toLowerCase().includes(cleanName)) ||
            (d.destination && d.destination.toLowerCase().includes(cleanName))
        );
      }

      if (matchIdx === -1) return false;

      if (autoplayTimerRef.current) {
        clearTimeout(autoplayTimerRef.current);
        autoplayTimerRef.current = null;
      }
      interruptedSlideRef.current = false;
      suppressOutsideClearUntilRef.current = Date.now() + 450;

      const activeLayout = layoutRef.current;
      if (!activeLayout.hasOverflow) {
        setSelectedFlatIdx(matchIdx);
        if (sectionRef.current) {
          syncSmoothScrollPosition();
          sectionRef.current.scrollIntoView({
            behavior: prefersReducedMotion ? 'auto' : 'smooth',
            block: 'center'
          });
        }
        return true;
      }

      wrapPosition();
      const stepSize = activeLayout.stepWidth;
      const base = -(MIDDLE_SET_INDEX * n * stepSize);
      const offsetFromBase = Math.round((base - currentXRef.current) / stepSize);
      const normCurrent = ((offsetFromBase % n) + n) % n;

      const targetStart = computeRevealStartIndex(matchIdx, {
        currentStartIndex: normCurrent,
        visibleCount: activeLayout.visibleCount,
        itemCount: n
      });

      let targetFlatIdx = MIDDLE_SET_INDEX * n + matchIdx;
      for (let off = 0; off < activeLayout.visibleCount; off += 1) {
        if ((targetStart + off) % n === matchIdx) {
          const setShift = Math.floor((targetStart + off) / n);
          targetFlatIdx = (MIDDLE_SET_INDEX + setShift) * n + matchIdx;
          break;
        }
      }

      setSelectedFlatIdx(targetFlatIdx);
      if (sectionRef.current) {
        syncSmoothScrollPosition();
        sectionRef.current.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'center'
        });
      }
      startSlideTo(base - targetStart * stepSize, 450, null, 'user');
      return true;
    }
  }));

  // Touch swipe handlers (avoid React state churn during vertical or horizontal swipes)
  const handleTouchStart = (e) => {
    if (allFitStationary) return;
    if (e.touches && e.touches.length > 1) {
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        const activeLayout = layoutRef.current;
        const stepSize = activeLayout.stepWidth;
        const base = -(MIDDLE_SET_INDEX * n * stepSize);
        const snapIdx = Math.round((currentXRef.current - base) / stepSize);
        startSlideTo(base + snapIdx * stepSize, 200, null, 'user');
      }
      gestureLockRef.current = 'multitouch';
      return;
    }
    if (animFrameIdRef.current) {
      cancelAnimationFrame(animFrameIdRef.current);
      animFrameIdRef.current = null;
      if (isSlidingRef.current) {
        interruptedSlideRef.current = true;
        isSlidingRef.current = false;
      }
    }
    if (autoplayTimerRef.current) {
      clearTimeout(autoplayTimerRef.current);
      autoplayTimerRef.current = null;
    }

    const touch = e.touches && e.touches[0];
    if (!touch) return;
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    dragStartXRef.current = currentXRef.current;
    isDraggingRef.current = false;
    gestureLockRef.current = null;
  };

  const handleTouchMove = (e) => {
    if (allFitStationary || gestureLockRef.current === 'vertical' || gestureLockRef.current === 'multitouch') return;
    if (e.touches && e.touches.length > 1) {
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        const activeLayout = layoutRef.current;
        const stepSize = activeLayout.stepWidth;
        const base = -(MIDDLE_SET_INDEX * n * stepSize);
        const snapIdx = Math.round((currentXRef.current - base) / stepSize);
        startSlideTo(base + snapIdx * stepSize, 200, null, 'user');
      }
      gestureLockRef.current = 'multitouch';
      return;
    }
    const touch = e.touches && e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - touchStartPosRef.current.x;
    const dy = touch.clientY - touchStartPosRef.current.y;

    if (!isDraggingRef.current) {
      if (Math.abs(dy) >= Math.abs(dx) && Math.abs(dy) > 6) {
        gestureLockRef.current = 'vertical';
        return;
      }
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        gestureLockRef.current = 'horizontal';
        isDraggingRef.current = true;
        interruptedSlideRef.current = false;
      }
    }

    if (isDraggingRef.current) {
      const setLen = n * layoutRef.current.stepWidth;
      const { x: wrapped, deltaSets } = wrapLoopX(dragStartXRef.current + dx, setLen);
      if (deltaSets !== 0) {
        dragStartXRef.current += deltaSets * setLen;
      }
      currentXRef.current = wrapped;
      setTrackTransform(wrapped);
    }
  };

  const handleTouchEnd = (e) => {
    const remainingTouches = e?.touches ? e.touches.length : 0;
    if (e?.type !== 'touchcancel' && remainingTouches > 0) return;
    const wasDragging = isDraggingRef.current;
    gestureLockRef.current = null;
    if (allFitStationary) return;
    if (wasDragging) {
      isDraggingRef.current = false;
      suppressClickUntilRef.current = Date.now() + 250;

      const activeLayout = layoutRef.current;
      const stepSize = activeLayout.stepWidth;
      const base = -(MIDDLE_SET_INDEX * n * stepSize);
      const startGridIdx = Math.round((dragStartXRef.current - base) / stepSize);
      let snapIdx = Math.round((currentXRef.current - base) / stepSize);

      const endTouch = e.changedTouches && e.changedTouches[0];
      const dx = endTouch ? endTouch.clientX - touchStartPosRef.current.x : 0;
      if (snapIdx === startGridIdx && Math.abs(dx) >= 36) {
        snapIdx = startGridIdx + (dx < 0 ? -1 : 1);
      }

      const snappedX = base + snapIdx * stepSize;
      startSlideTo(snappedX, 250, () => {
        if (!isAutoplayPausedRef.current && !isDraggingRef.current) {
          autoplayTimerRef.current = setTimeout(() => {
            triggerAutoplaySlide();
          }, AUTOPLAY_INTERVAL_MS);
        }
      }, 'user');
    } else if (!isAutoplayPausedRef.current && !autoplayTimerRef.current) {
      autoplayTimerRef.current = setTimeout(() => {
        triggerAutoplaySlide();
      }, AUTOPLAY_INTERVAL_MS);
    }
  };

  // Clear selection when tapping/clicking outside carousel viewport
  useEffect(() => {
    if (selectedFlatIdx === null) return undefined;
    const handleOutside = (e) => {
      if (Date.now() < suppressOutsideClearUntilRef.current) return;
      if (viewportRef.current && !viewportRef.current.contains(e.target)) {
        setSelectedFlatIdx(null);
      }
    };
    window.addEventListener('click', handleOutside);
    window.addEventListener('touchend', handleOutside);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('touchend', handleOutside);
    };
  }, [selectedFlatIdx]);

  // Card click/tap selection
  const handleCardSelect = (flatIdx) => {
    if (Date.now() < suppressClickUntilRef.current) return;
    setSelectedFlatIdx((prev) => (prev === flatIdx ? null : flatIdx));
  };

  const handleTriggerKeyDown = (e, flatIdx) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleCardSelect(flatIdx);
    } else if (e.key === 'Escape') {
      setSelectedFlatIdx(null);
      setFocusedFlatIdx(null);
    }
  };

  const handleViewportKeyDown = (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      scrollByCard('prev');
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      scrollByCard('next');
    }
  };

  const viewportStyle = {
    '--att-visible': layout.visibleCount,
    '--att-gap': `${layout.gap}px`,
    '--att-pad-x': `${layout.padX}px`,
    '--att-card-w': `${layout.cardWidth}px`,
    '--att-card-h': `${layout.cardHeight}px`,
    '--att-track-w': `${layout.trackWidth}px`
  };

  return (
    <section
      ref={sectionRef}
      className="section attractions-section home-attractions-section"
      id={id}
      aria-label="Attractions"
    >
      {/* Decorative Collage Background Layer + Adaptive Scrim */}
      <div className="attractions-bg-layer" aria-hidden="true">
        <img
          src="/images/home-adventure-section-background.webp"
          alt=""
          className="attractions-bg-img"
          loading="lazy"
          decoding="async"
        />
        <div className="attractions-bg-overlay" />
      </div>

      <div className="attractions-header">
        <h2 className="attractions-title">ATTRACTIONS</h2>
        <div className="attractions-tagline-wrapper">
          <span className="attractions-tagline-line" aria-hidden="true"></span>
          <p className="attractions-tagline">worth a thousand stories</p>
          <span className="attractions-tagline-line" aria-hidden="true"></span>
        </div>
      </div>

      <div className="attractions-container" ref={containerRef}>
        <div
          className="attractions-viewport"
          ref={viewportRef}
          style={viewportStyle}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onKeyDown={handleViewportKeyDown}
          role="region"
          aria-label="Attractions destination cards carousel"
          tabIndex={0}
        >
          {/* Seamless Infinite Sliding Track */}
          <div
            className={`attractions-track${allFitStationary ? ' is-centered' : ''}`}
            ref={trackRef}
          >
            {renderedItems.map((dest, flatIdx) => {
              const isCanonicalSet = !shouldClone || dest._setIndex === MIDDLE_SET_INDEX;
              const isRaised = activeFlatIdx === flatIdx;
              const title = dest.title || dest.destination;
              const destUrl = dest.buttonUrl || '/explore';

              return (
                <div
                  key={dest._uniqueKey}
                  ref={(el) => (cardRefs.current[flatIdx] = el)}
                  className={`attraction-card-wrapper ${isRaised ? 'is-active' : ''}`}
                  aria-hidden={!isCanonicalSet ? true : undefined}
                  onPointerEnter={(e) => {
                    if (e.pointerType !== 'touch') setHoveredFlatIdx(flatIdx);
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType !== 'touch') {
                      setHoveredFlatIdx((prev) => (prev === flatIdx ? null : prev));
                    }
                  }}
                >
                  <div className="attraction-card">
                    {dest.responsiveImages ? (
                      <DiscoveryCategoryPicture
                        responsiveImages={dest.responsiveImages}
                        alt={isCanonicalSet ? (dest.alt || title) : ''}
                        className="attraction-card-img"
                        loading={isCanonicalSet && dest._origIndex < layout.visibleCount ? 'eager' : 'lazy'}
                        decoding="async"
                        fetchPriority={isCanonicalSet && dest._origIndex < layout.visibleCount ? 'high' : undefined}
                      />
                    ) : (
                      <SmartImage
                        src={dest.image}
                        alt={isCanonicalSet ? (dest.alt || title) : ''}
                        className="attraction-card-img"
                        loading={!shouldClone || isCanonicalSet ? 'eager' : 'lazy'}
                        decoding="async"
                        {...getEntityImageProps(dest)}
                      />
                    )}
                    <div className="attraction-card-gradient" aria-hidden="true"></div>

                    <button
                      type="button"
                      className="attraction-card-trigger"
                      tabIndex={isCanonicalSet ? 0 : -1}
                      onClick={() => handleCardSelect(flatIdx)}
                      onKeyDown={(e) => handleTriggerKeyDown(e, flatIdx)}
                      aria-label={isCanonicalSet ? `Select ${title} attraction` : undefined}
                      aria-pressed={isCanonicalSet ? isRaised : undefined}
                    >
                      {isCanonicalSet && <span className="sr-only">Select {title}</span>}
                    </button>

                    <div className="attraction-card-content">
                      <h3 className="attraction-card-name">{title}</h3>
                      <Link
                        to={destUrl}
                        ref={(el) => (linkRefs.current[flatIdx] = el)}
                        className="attraction-explore-btn"
                        tabIndex={isCanonicalSet && isRaised ? 0 : -1}
                        aria-hidden={!(isCanonicalSet && isRaised)}
                        onFocus={() => setFocusedFlatIdx(flatIdx)}
                        onBlur={() => setFocusedFlatIdx((prev) => (prev === flatIdx ? null : prev))}
                      >
                        Explore
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Carousel Navigation Arrows */}
        <div className="attractions-nav-controls">
          <button
            type="button"
            className="attractions-nav-arrow"
            onClick={() => scrollByCard('prev')}
            disabled={allFitStationary}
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
            disabled={allFitStationary}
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

export default React.memo(AttractionsSection);
