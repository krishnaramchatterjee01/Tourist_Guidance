import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useImperativeHandle,
  forwardRef
} from 'react';
import { Link } from 'react-router-dom';
import SmartImage from './common/SmartImage';
import { getEntityImageProps } from '../utils/imageFallback';
import { syncSmoothScrollPosition } from '../utils/scrollPolicy';

const TravelDiariesSection = forwardRef(function TravelDiariesSection(
  {
    destinations = [],
    id = 'top-places',
    discoverMoreUrl = '/top-places.html'
  },
  ref
) {
  const sectionRef = useRef(null);
  const containerRef = useRef(null);
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const cardRefs = useRef([]);
  const linkRefs = useRef([]);

  // Distinct flat-index states so only the exact active card lifts
  const [selectedFlatIdx, setSelectedFlatIdx] = useState(null);
  const [hoveredFlatIdx, setHoveredFlatIdx] = useState(null);
  const [focusedFlatIdx, setFocusedFlatIdx] = useState(null);

  // Additional pause conditions
  const [isViewportFocused, setIsViewportFocused] = useState(false);
  const [isManualPaused, setIsManualPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [allFitStationary, setAllFitStationary] = useState(false);
  const [isSectionVisible, setIsSectionVisible] = useState(true);
  const [isDocHidden, setIsDocHidden] = useState(
    typeof document !== 'undefined' ? document.hidden : false
  );

  // Animation & position tracking refs
  const currentXRef = useRef(0);
  const targetXRef = useRef(0);
  const startXRef = useRef(0);
  const animStartTimeRef = useRef(0);
  const animDurationRef = useRef(450);
  const isSlidingRef = useRef(false);
  const slideSourceRef = useRef('autoplay');
  const interruptedSlideRef = useRef(false);
  const animFrameIdRef = useRef(null);
  const restTimerRef = useRef(null);

  // Touch swipe refs
  const touchStartPosRef = useRef({ x: 0, y: 0 });
  const isDraggingRef = useRef(false);
  const gestureLockRef = useRef(null);
  const dragStartXRef = useRef(0);
  const suppressClickUntilRef = useRef(0);
  const suppressOutsideClearUntilRef = useRef(0);

  // Number of repeated sets for seamless infinite loop (5 sets)
  const SET_COUNT = 5;
  const MIDDLE_SET_INDEX = 2;
  const n = destinations.length;

  // Render cloned destination array (5 sets)
  const clonedItems = React.useMemo(() => {
    if (!n) return [];
    const arr = [];
    for (let setIdx = 0; setIdx < SET_COUNT; setIdx++) {
      for (let i = 0; i < n; i++) {
        arr.push({
          ...destinations[i],
          _setIndex: setIdx,
          _origIndex: i,
          _uniqueKey: `${setIdx}-${i}-${destinations[i].title || i}`
        });
      }
    }
    return arr;
  }, [destinations, n]);

  // Read current CSS horizontal gap dynamically across responsive breakpoints
  const getGap = useCallback(() => {
    if (!trackRef.current || typeof window === 'undefined') return 20;
    const cs = window.getComputedStyle(trackRef.current);
    const parsedGap = parseFloat(cs.columnGap || cs.gap);
    return Number.isFinite(parsedGap) ? parsedGap : 20;
  }, []);

  // Compute step distance (card width + dynamic CSS gap; use bounding width to prevent subpixel drift)
  const getStep = useCallback(() => {
    const gap = getGap();
    if (!trackRef.current) return 272 + gap;
    const firstCard = trackRef.current.querySelector('.travel-diaries-card-wrapper');
    if (!firstCard) return 272 + gap;
    const rectWidth = firstCard.getBoundingClientRect().width;
    return (rectWidth > 0 ? rectWidth : firstCard.offsetWidth) + gap;
  }, [getGap]);

  // Total width of one full set of destinations
  const getSetLength = useCallback(() => {
    if (!n) return 0;
    return n * getStep();
  }, [n, getStep]);

  // Base starting offset (middle set)
  const getBaseOffset = useCallback(() => {
    return -(MIDDLE_SET_INDEX * getSetLength());
  }, [getSetLength]);

  // Check if all destinations fit within inner viewport width (excluding horizontal shadow gutters)
  const updateStationaryState = useCallback(() => {
    if (!viewportRef.current || !n) return;
    const cs = typeof window !== 'undefined' ? window.getComputedStyle(viewportRef.current) : null;
    const padLeft = cs ? parseFloat(cs.paddingLeft) || 0 : 0;
    const padRight = cs ? parseFloat(cs.paddingRight) || 0 : 0;
    const innerViewportWidth = viewportRef.current.clientWidth - padLeft - padRight;
    const totalContentWidth = n * getStep() - getGap(); // n cards + (n - 1) gaps
    setAllFitStationary(innerViewportWidth >= totalContentWidth - 1);
  }, [n, getStep, getGap]);

  // Check prefers-reduced-motion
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

  // Apply track transform
  const setTrackTransform = (x) => {
    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
    }
  };

  // Cubic ease-out
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

  // Seamless wrapping bounds: keep currentX in [-3L, -L]
  const wrapPosition = useCallback(() => {
    const L = getSetLength();
    if (!L) return;
    let x = currentXRef.current;
    let changed = false;
    while (x > -1 * L) {
      x -= L;
      changed = true;
    }
    while (x < -3 * L) {
      x += L;
      changed = true;
    }
    if (changed) {
      currentXRef.current = x;
      setTrackTransform(x);
    }
  }, [getSetLength]);

  // Initialize and keep position valid across responsive resizes
  useEffect(() => {
    if (!n) return;
    let lastStep = getStep();

    const initOrRecalc = () => {
      updateStationaryState();
      if (!isSlidingRef.current && !interruptedSlideRef.current) {
        const base = getBaseOffset();
        currentXRef.current = base;
        targetXRef.current = base;
        setTrackTransform(base);
      }
    };

    const handleResize = () => {
      updateStationaryState();
      const newStep = getStep();
      if (Math.abs(newStep - lastStep) > 0.5) {
        const prevBase = -(MIDDLE_SET_INDEX * n * lastStep);
        const cardOffset = Math.round((currentXRef.current - prevBase) / lastStep);
        const newBase = -(MIDDLE_SET_INDEX * n * newStep);
        currentXRef.current = newBase + cardOffset * newStep;
        targetXRef.current = currentXRef.current;
        lastStep = newStep;
        wrapPosition();
        setTrackTransform(currentXRef.current);
      }
    };

    initOrRecalc();
    let ro;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      ro = new ResizeObserver(() => handleResize());
      ro.observe(containerRef.current);
    }
    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('orientationchange', handleResize, { passive: true });
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, [n, getStep, getBaseOffset, updateStationaryState, wrapPosition]);

  // Pause autoplay timers & RAF cleanly when section is offscreen or document tab is hidden
  useEffect(() => {
    const handleVisibility = () => {
      setIsDocHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);

    let io;
    if (typeof IntersectionObserver !== 'undefined' && sectionRef.current) {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) {
            setIsSectionVisible(entry.isIntersecting);
          }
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

  // Whether carousel is currently paused
  const isPaused =
    hoveredFlatIdx !== null ||
    focusedFlatIdx !== null ||
    selectedFlatIdx !== null ||
    isViewportFocused ||
    isManualPaused ||
    prefersReducedMotion ||
    allFitStationary ||
    !isSectionVisible ||
    isDocHidden;

  const isPausedRef = useRef(isPaused);
  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  // Smooth slide to target position with duration (ms)
  const startSlideTo = useCallback(
    (targetX, duration = 450, onDone = null, source = 'autoplay') => {
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
      }
      if (restTimerRef.current) {
        clearTimeout(restTimerRef.current);
        restTimerRef.current = null;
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

      const step = (now) => {
        const elapsed = now - animStartTimeRef.current;
        const progress = Math.min(1, elapsed / animDurationRef.current);
        const eased = easeOutCubic(progress);
        const newX = startXRef.current + (targetXRef.current - startXRef.current) * eased;

        currentXRef.current = newX;
        setTrackTransform(newX);

        if (progress < 1) {
          animFrameIdRef.current = requestAnimationFrame(step);
        } else {
          isSlidingRef.current = false;
          interruptedSlideRef.current = false;
          animFrameIdRef.current = null;
          wrapPosition();
          if (onDone) onDone();
        }
      };

      animFrameIdRef.current = requestAnimationFrame(step);
    },
    [wrapPosition, prefersReducedMotion]
  );

  // Autoplay step: moves row physically left-to-right (+step pixels, new card enters from left)
  const triggerAutoplaySlide = useCallback(() => {
    if (isPausedRef.current || isDraggingRef.current || allFitStationary || prefersReducedMotion) return;
    wrapPosition();
    const stepSize = getStep();
    const base = getBaseOffset();
    const nearestCardIndex = Math.round((currentXRef.current - base) / stepSize);
    const targetX = base + (nearestCardIndex + 1) * stepSize;

    startSlideTo(targetX, 450, () => {
      if (!isPausedRef.current && !isDraggingRef.current) {
        restTimerRef.current = setTimeout(() => {
          triggerAutoplaySlide();
        }, 3000);
      }
    }, 'autoplay');
  }, [allFitStationary, prefersReducedMotion, getStep, getBaseOffset, startSlideTo, wrapPosition]);

  // Manage Autoplay cycle and immediate pause / mid-slide resume
  useEffect(() => {
    if (isPaused) {
      if (animFrameIdRef.current && slideSourceRef.current === 'autoplay') {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
        if (isSlidingRef.current) {
          interruptedSlideRef.current = true;
          isSlidingRef.current = false;
        }
      }
      if (restTimerRef.current) {
        clearTimeout(restTimerRef.current);
        restTimerRef.current = null;
      }
    } else if (isSlidingRef.current) {
      // A user-initiated slide is already in flight; its onDone schedules autoplay
    } else {
      if (interruptedSlideRef.current && Math.abs(targetXRef.current - currentXRef.current) > 0.5) {
        const stepSize = getStep();
        const remaining = Math.abs(targetXRef.current - currentXRef.current);
        const remainingDuration = Math.max(80, Math.round((remaining / stepSize) * 450));
        startSlideTo(targetXRef.current, remainingDuration, () => {
          if (!isPausedRef.current) {
            restTimerRef.current = setTimeout(() => {
              triggerAutoplaySlide();
            }, 3000);
          }
        }, 'autoplay');
      } else {
        restTimerRef.current = setTimeout(() => {
          triggerAutoplaySlide();
        }, 3000);
      }
    }

    return () => {
      if (restTimerRef.current) {
        clearTimeout(restTimerRef.current);
        restTimerRef.current = null;
      }
    };
  }, [isPaused, triggerAutoplaySlide, startSlideTo, getStep]);

  useEffect(() => {
    return () => {
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
        animFrameIdRef.current = null;
      }
      if (restTimerRef.current) {
        clearTimeout(restTimerRef.current);
        restTimerRef.current = null;
      }
    };
  }, []);

  // Arrow controls: move row 1 card in indicated direction
  const handleArrowClick = (direction) => {
    if (allFitStationary) return;
    if (animFrameIdRef.current) {
      cancelAnimationFrame(animFrameIdRef.current);
      animFrameIdRef.current = null;
    }
    if (restTimerRef.current) {
      clearTimeout(restTimerRef.current);
      restTimerRef.current = null;
    }
    interruptedSlideRef.current = false;
    wrapPosition();

    const stepSize = getStep();
    const delta = direction === 'left' ? -stepSize : stepSize;
    const base = getBaseOffset();
    const currentGridX = isSlidingRef.current ? targetXRef.current : currentXRef.current;
    // Snap cleanly to grid + 1 step
    const nearestCardIndex = Math.round((currentGridX - base) / stepSize);
    const targetX = base + nearestCardIndex * stepSize + delta;

    startSlideTo(targetX, 450, () => {
      if (!isPausedRef.current) {
        restTimerRef.current = setTimeout(() => {
          triggerAutoplaySlide();
        }, 3000);
      }
    }, 'user');
  };

  // Touch drag / swipe handlers (avoid React state churn during vertical or horizontal swipes)
  const handleTouchStart = (e) => {
    if (allFitStationary) return;
    if (e.touches && e.touches.length > 1) {
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        const stepSize = getStep();
        const base = getBaseOffset();
        const snappedOffset = Math.round((currentXRef.current - base) / stepSize) * stepSize + base;
        startSlideTo(snappedOffset, 200, null, 'user');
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
    if (restTimerRef.current) {
      clearTimeout(restTimerRef.current);
      restTimerRef.current = null;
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
        const stepSize = getStep();
        const base = getBaseOffset();
        const snappedOffset = Math.round((currentXRef.current - base) / stepSize) * stepSize + base;
        startSlideTo(snappedOffset, 200, null, 'user');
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
        return; // Preserve normal vertical page scroll momentum
      }
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        gestureLockRef.current = 'horizontal';
        isDraggingRef.current = true;
        interruptedSlideRef.current = false;
      }
    }

    if (isDraggingRef.current) {
      let newX = dragStartXRef.current + dx;
      const L = getSetLength();
      if (L) {
        while (newX > -1 * L) {
          newX -= L;
          dragStartXRef.current -= L;
        }
        while (newX < -3 * L) {
          newX += L;
          dragStartXRef.current += L;
        }
      }
      currentXRef.current = newX;
      setTrackTransform(newX);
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
      const stepSize = getStep();
      const base = getBaseOffset();
      const snappedOffset = Math.round((currentXRef.current - base) / stepSize) * stepSize + base;

      startSlideTo(snappedOffset, 250, () => {
        if (!isPausedRef.current && !isDraggingRef.current) {
          restTimerRef.current = setTimeout(() => {
            triggerAutoplaySlide();
          }, 3000);
        }
      }, 'user');
    } else if (!isPausedRef.current && !restTimerRef.current) {
      restTimerRef.current = setTimeout(() => {
        triggerAutoplaySlide();
      }, 3000);
    }
  };

  // Card click / tap selection
  const handleCardClick = (flatIdx) => {
    if (Date.now() < suppressClickUntilRef.current) return;
    setSelectedFlatIdx((prev) => (prev === flatIdx ? null : flatIdx));
  };

  // Tap/click outside carousel clears selection and allows autoplay to resume
  useEffect(() => {
    const handleOutside = (e) => {
      if (selectedFlatIdx === null) return;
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

  // Imperative handle for Search Autocomplete match
  useImperativeHandle(ref, () => ({
    revealCard: (name) => {
      if (!name || !destinations.length) return false;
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

      if (restTimerRef.current) {
        clearTimeout(restTimerRef.current);
        restTimerRef.current = null;
      }
      interruptedSlideRef.current = false;
      suppressOutsideClearUntilRef.current = Date.now() + 450;

      const targetFlatIdx = MIDDLE_SET_INDEX * n + matchIdx;
      setSelectedFlatIdx(targetFlatIdx);

      if (!allFitStationary) {
        wrapPosition();
        const stepSize = getStep();
        const base = getBaseOffset();
        const targetX = base - matchIdx * stepSize;
        startSlideTo(targetX, 500, null, 'user');
      }

      if (sectionRef.current) {
        syncSmoothScrollPosition();
        sectionRef.current.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'center'
        });
      }
      return true;
    }
  }));

  // Keyboard trigger handling
  const handleTriggerKeyDown = (e, flatIdx) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleCardClick(flatIdx);
    } else if (e.key === 'Escape') {
      setSelectedFlatIdx(null);
      setFocusedFlatIdx(null);
    }
  };

  // Active card index: keyboard focus > hover > click/tap selection
  const activeFlatIdx =
    focusedFlatIdx !== null
      ? focusedFlatIdx
      : hoveredFlatIdx !== null
      ? hoveredFlatIdx
      : selectedFlatIdx;

  return (
    <section
      className="section travel-diaries-section home-travel-diaries-section"
      id={id}
      ref={sectionRef}
      aria-label="India's Most Loved Destinations"
    >
      <div className="travel-diaries-header">
        <h2 className="travel-diaries-title">India's Most Loved Destinations</h2>
        <p className="travel-diaries-subtitle">Travel Diaries</p>
      </div>

      <div
        className="travel-diaries-container"
        ref={containerRef}
        onFocusCapture={(e) => {
          if (e.target && e.target.matches && e.target.matches(':focus-visible')) {
            setIsViewportFocused(true);
          } else if (viewportRef.current && viewportRef.current.contains(e.target)) {
            setIsViewportFocused(true);
          }
        }}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            setIsViewportFocused(false);
            setFocusedFlatIdx(null);
          }
        }}
      >
        {/* Infinite Carousel Viewport */}
        <div
          className="travel-diaries-viewport"
          ref={viewportRef}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onKeyDown={(e) => {
            if (e.target === viewportRef.current) {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                handleArrowClick('left');
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                handleArrowClick('right');
              }
            }
          }}
          role="region"
          aria-label="India's Most Loved Destinations travel diaries carousel"
          tabIndex={0}
        >
          {/* Hardware accelerated sliding track */}
          <div className="travel-diaries-track" ref={trackRef}>
            {clonedItems.map((item, flatIdx) => {
              const isRaised = activeFlatIdx === flatIdx;
              const title = item.title || item.destination;
              const destUrl = item.buttonUrl || '/top-places.html';
              const locationStr = item.location || '';
              const badgeStr = item.badge || '';
              const metaText =
                locationStr && badgeStr ? `${locationStr} | ${badgeStr}` : locationStr || badgeStr;

              return (
                <div
                  key={item._uniqueKey}
                  ref={(el) => (cardRefs.current[flatIdx] = el)}
                  className={`travel-diaries-card-wrapper ${isRaised ? 'is-active' : ''}`}
                  onPointerEnter={(e) => {
                    if (e.pointerType !== 'touch') setHoveredFlatIdx(flatIdx);
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType !== 'touch') {
                      setHoveredFlatIdx((prev) => (prev === flatIdx ? null : prev));
                    }
                  }}
                >
                  <div className="travel-diaries-card">
                    {/* Top Image: ~160px */}
                    <div className="travel-diaries-card-img-wrapper">
                      <SmartImage
                        src={item.image}
                        alt={item.alt || title}
                        className="travel-diaries-card-img"
                        loading={item._setIndex === MIDDLE_SET_INDEX ? 'eager' : 'lazy'}
                        decoding="async"
                        {...getEntityImageProps(item)}
                      />
                    </div>

                    {/* Transparent semantic button trigger for touch, click, & keyboard focus */}
                    <button
                      type="button"
                      className="travel-diaries-card-trigger"
                      onClick={() => handleCardClick(flatIdx)}
                      onKeyDown={(e) => handleTriggerKeyDown(e, flatIdx)}
                      aria-label={`Select ${title}`}
                      aria-pressed={isRaised}
                    >
                      <span className="sr-only">Select {title}</span>
                    </button>

                    {/* Bottom Solid Black Panel */}
                    <div className="travel-diaries-card-panel">
                      {metaText && <div className="travel-diaries-card-meta">{metaText}</div>}
                      <h3 className="travel-diaries-card-title">{title}</h3>

                      {/* Explore Button: revealed on active card with 180ms ease-out */}
                      <Link
                        to={destUrl}
                        ref={(el) => (linkRefs.current[flatIdx] = el)}
                        className="travel-diaries-explore-btn"
                        tabIndex={isRaised ? 0 : -1}
                        aria-hidden={!isRaised}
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

        {/* Carousel Navigation Arrows & Accessible Pause/Play */}
        <div className="travel-diaries-nav-controls">
          <button
            type="button"
            className="travel-diaries-nav-arrow"
            onClick={() => handleArrowClick('left')}
            disabled={allFitStationary}
            aria-label="Move carousel left"
            title="Move carousel left"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="19" y1="12" x2="5" y2="12"></line>
              <polyline points="12 19 5 12 12 5"></polyline>
            </svg>
          </button>

          {/* Accessible Play/Pause Toggle */}
          <button
            type="button"
            className="travel-diaries-play-pause-btn"
            onClick={() => setIsManualPaused((prev) => !prev)}
            aria-label={isManualPaused ? 'Play destination carousel' : 'Pause destination carousel'}
            aria-pressed={isManualPaused}
            title={isManualPaused ? 'Play' : 'Pause'}
          >
            {isManualPaused ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="6,4 20,12 6,20" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            )}
          </button>

          <button
            type="button"
            className="travel-diaries-nav-arrow"
            onClick={() => handleArrowClick('right')}
            disabled={allFitStationary}
            aria-label="Move carousel right"
            title="Move carousel right"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="5" y1="12" x2="19" y2="12"></line>
              <polyline points="12 5 19 12 12 19"></polyline>
            </svg>
          </button>
        </div>

        {/* Discover More Button */}
        <div className="travel-diaries-cta-wrapper">
          <Link to={discoverMoreUrl} className="travel-diaries-discover-more-btn">
            Discover more
          </Link>
        </div>
      </div>
    </section>
  );
});

export default React.memo(TravelDiariesSection);
