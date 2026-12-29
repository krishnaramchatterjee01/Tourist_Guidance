import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import gsap from 'gsap';
import ExploreFeatureCard from './ExploreFeatureCard';
import {
  EXPLORE_FEATURES,
  FEATURE_CARDS_COUNT,
  computeFeatureDeckMetrics,
  getDeckSlotTransform,
  resolveCircularOffset,
  resolveFeatureCardAction
} from '../data/exploreFeaturesData';

const AUTOPLAY_INTERVAL_MS = 2800;
const TRANSITION_WRAP_MS = 700;
const SWIPE_THRESHOLD_PX = 38;
const IDLE_RESUME_MS = 2200;
const DRAG_CLICK_SUPPRESS_PX = 8;

// Tab-session once-only entrance flag (resets automatically on new browser tab / full reload,
// persists across internal SPA route navigation within the same tab session without web storage).
let hasExploreEntrancePlayedThisSession = false;

function readReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function ExploreFeaturesHero() {
  const navigate = useNavigate();
  const sectionRef = useRef(null);
  const bgPlaneRef = useRef(null);
  const headerRefs = useRef({ title: null, tagline: null });
  const slotRefs = useRef([]);

  const [reducedMotion, setReducedMotion] = useState(readReducedMotion);
  const [stage, setStage] = useState(() =>
    readReducedMotion() || hasExploreEntrancePlayedThisSession ? 'ready' : 'entering'
  );
  const [transitionsReady, setTransitionsReady] = useState(() =>
    readReducedMotion() || hasExploreEntrancePlayedThisSession
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [wrappingCardId, setWrappingCardId] = useState(null);

  const [hoveredId, setHoveredId] = useState(null);
  const [focusedId, setFocusedId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [isCooldown, setIsCooldown] = useState(false);
  const [isDocHidden, setIsDocHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );
  const [isSectionVisible, setIsSectionVisible] = useState(true);
  const [dragDeltaX, setDragDeltaX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const [metrics, setMetrics] = useState(() =>
    computeFeatureDeckMetrics(typeof window !== 'undefined' ? window.innerWidth : 1440)
  );

  // Touch & pointer interaction coordination refs
  const touchStartRef = useRef({ x: 0, y: 0 });
  const pointerDownRef = useRef({ active: false, x: 0, y: 0, moved: false });
  const gestureAxisRef = useRef(null);
  const dragXRef = useRef(0);
  const suppressClickUntilRef = useRef(0);
  const prevActiveRef = useRef(0);
  const wrapTimerRef = useRef(null);
  const cooldownTimerRef = useRef(null);
  const parallaxRafRef = useRef(null);
  const entranceStartedRef = useRef(hasExploreEntrancePlayedThisSession);

  const activeFeature = EXPLORE_FEATURES[activeIndex];

  // Track reduced motion preference updates cleanly
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => {
      const reduced = Boolean(e.matches);
      setReducedMotion(reduced);
      if (reduced) {
        hasExploreEntrancePlayedThisSession = true;
        setStage('ready');
        setTransitionsReady(true);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Responsive deck geometry across 320px..1920px
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => {
      setMetrics(computeFeatureDeckMetrics(window.innerWidth));
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Track visibility & intersection so autoplay never runs offscreen/background
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVis = () => setIsDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);

    let io;
    const secEl = sectionRef.current;
    if (secEl && typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          if (entries[0]) {
            setIsSectionVisible(entries[0].isIntersecting && entries[0].intersectionRatio > 0.08);
          }
        },
        { threshold: [0, 0.08, 0.25] }
      );
      io.observe(secEl);
    }

    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (io) io.disconnect();
    };
  }, []);

  // Outside tap closes mobile expanded preview cleanly
  useEffect(() => {
    if (!expandedId) return undefined;
    const onDocPointerDown = (e) => {
      if (sectionRef.current && !sectionRef.current.querySelector('.ef-stage')?.contains(e.target)) {
        setExpandedId(null);
      }
    };
    document.addEventListener('pointerdown', onDocPointerDown);
    return () => document.removeEventListener('pointerdown', onDocPointerDown);
  }, [expandedId]);

  // Clear timers on unmount
  useEffect(() => {
    return () => {
      if (wrapTimerRef.current) clearTimeout(wrapTimerRef.current);
      if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);
      if (parallaxRafRef.current) cancelAnimationFrame(parallaxRafRef.current);
    };
  }, []);

  // STAGE A (Entrance) -> STAGE B (Card Assembly) via one GSAP master timeline.
  // Runs strictly once per browser-tab session; never calls clearProps on cards before
  // React commits stage="ready" (eliminates the flash-to-center / duplicate fan-out replay).
  useLayoutEffect(() => {
    const secEl = sectionRef.current;
    if (!secEl) return undefined;

    if (reducedMotion || hasExploreEntrancePlayedThisSession || entranceStartedRef.current) {
      if (hasExploreEntrancePlayedThisSession || reducedMotion) {
        hasExploreEntrancePlayedThisSession = true;
        entranceStartedRef.current = true;
        setStage((prev) => (prev === 'ready' ? prev : 'ready'));
      }
      return undefined;
    }

    entranceStartedRef.current = true;
    const ctx = gsap.context(() => {
      const m = computeFeatureDeckMetrics(
        typeof window !== 'undefined' ? window.innerWidth : 1440
      );
      const cards = slotRefs.current.filter(Boolean);
      const headerNodes = [
        headerRefs.current.title,
        headerRefs.current.tagline
      ].filter(Boolean);

      // Prepare Stage A starting poses synchronously before first paint (zero flash)
      if (headerNodes.length) {
        gsap.set(headerNodes, { y: 18, opacity: 0 });
      }
      cards.forEach((cardEl, idx) => {
        const offset = resolveCircularOffset(idx, 0, FEATURE_CARDS_COUNT);
        const slot = getDeckSlotTransform(offset, m);
        gsap.set(cardEl, {
          x: 0,
          y: 44,
          scale: 0.84,
          rotationY: 0,
          transformPerspective: 1100,
          opacity: 0,
          zIndex: slot.zIndex
        });
      });

      const tl = gsap.timeline({
        onComplete: () => {
          hasExploreEntrancePlayedThisSession = true;
          // Header nodes have no React inline transform/opacity, so clearing is safe.
          // Cards keep GSAP's exact final assembled transforms until React overwrites
          // style.transform/opacity/zIndex in the single "ready" commit (0px delta, zero jump).
          if (headerNodes.length) {
            gsap.set(headerNodes, { clearProps: 'transform,opacity,translate,rotate,scale' });
          }
          gsap.set(cards, { clearProps: 'translate,rotate,scale' });
          gsap.killTweensOf(cards);
          setStage('ready');
        }
      });

      if (headerNodes.length) {
        tl.to(
          headerNodes,
          {
            y: 0,
            opacity: 1,
            duration: 0.5,
            stagger: 0.06,
            ease: 'power3.out'
          },
          0.02
        );
      }

      // Stage A: staggered vertical entrance into condensed deck center
      tl.to(
        cards,
        {
          y: 0,
          opacity: 1,
          duration: 0.52,
          stagger: 0.075,
          ease: 'power3.out'
        },
        0.08
      );

      // Stage B: coordinated fan-out assembly into exact 3D coverflow slots
      // matching React's stage="ready" transform geometry and perspective
      tl.call(() => setStage('assembling'), null, 0.58);
      cards.forEach((cardEl, idx) => {
        const offset = resolveCircularOffset(idx, 0, FEATURE_CARDS_COUNT);
        const slot = getDeckSlotTransform(offset, m);
        tl.to(
          cardEl,
          {
            x: slot.x,
            scale: slot.scale,
            rotationY: slot.rotateY,
            transformPerspective: 1100,
            opacity: slot.opacity,
            zIndex: slot.zIndex,
            duration: 0.64,
            ease: 'power3.inOut'
          },
          0.6
        );
      });
    }, sectionRef);

    return () => {
      ctx.revert();
      // If React StrictMode aborted the first dev mount before completion, allow the
      // immediate paired remount to play the single entrance sequence cleanly.
      if (!hasExploreEntrancePlayedThisSession) {
        entranceStartedRef.current = false;
      }
    };
  }, [reducedMotion]);

  // Enable CSS slot transitions one frame AFTER React commits stage="ready",
  // preventing any matrix-order interpolation flicker on the GSAP -> React handoff.
  useEffect(() => {
    if (stage !== 'ready' || transitionsReady) return undefined;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setTransitionsReady(true);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [stage, transitionsReady]);

  const scheduleCooldown = useCallback(() => {
    setIsCooldown(true);
    if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);
    cooldownTimerRef.current = setTimeout(() => {
      cooldownTimerRef.current = null;
      setIsCooldown(false);
    }, IDLE_RESUME_MS);
  }, []);

  const stepToIndex = useCallback(
    (nextIdx, { fromAutoplay = false } = {}) => {
      const normalized = ((nextIdx % FEATURE_CARDS_COUNT) + FEATURE_CARDS_COUNT) % FEATURE_CARDS_COUNT;
      const oldActive = prevActiveRef.current;
      if (normalized === oldActive) return;

      // Identify the single card crossing the rear seam (-2 <-> +2) so it passes strictly behind center stack
      let crossingId = null;
      for (let i = 0; i < FEATURE_CARDS_COUNT; i += 1) {
        const oldOff = resolveCircularOffset(i, oldActive, FEATURE_CARDS_COUNT);
        const newOff = resolveCircularOffset(i, normalized, FEATURE_CARDS_COUNT);
        if (Math.abs(newOff - oldOff) >= 3) {
          crossingId = EXPLORE_FEATURES[i].id;
          break;
        }
      }

      if (wrapTimerRef.current) clearTimeout(wrapTimerRef.current);
      setWrappingCardId(crossingId);
      if (crossingId) {
        wrapTimerRef.current = setTimeout(() => {
          wrapTimerRef.current = null;
          setWrappingCardId(null);
        }, TRANSITION_WRAP_MS);
      }

      prevActiveRef.current = normalized;
      setActiveIndex(normalized);
      if (!fromAutoplay) {
        scheduleCooldown();
      }
    },
    [scheduleCooldown]
  );

  // STAGE C: Single controlled continuous autoplay timer (starts ONLY after Stage B assembly finishes)
  const isAutoplayActive =
    stage === 'ready' &&
    !reducedMotion &&
    !hoveredId &&
    !focusedId &&
    !expandedId &&
    !isDragging &&
    !isCooldown &&
    !isDocHidden &&
    isSectionVisible;

  useEffect(() => {
    if (!isAutoplayActive) return undefined;
    const timer = setInterval(() => {
      stepToIndex(prevActiveRef.current + 1, { fromAutoplay: true });
    }, AUTOPLAY_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [isAutoplayActive, stepToIndex]);

  // Subtle GPU-composited desktop pointer parallax for Stage 10 background depth
  const handleSectionPointerMove = useCallback(
    (e) => {
      if (reducedMotion || metrics.isMobileTier || !bgPlaneRef.current) return;
      if (e.pointerType === 'touch') return;
      const rect = sectionRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0 || rect.height === 0) return;

      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      if (parallaxRafRef.current) cancelAnimationFrame(parallaxRafRef.current);
      parallaxRafRef.current = requestAnimationFrame(() => {
        parallaxRafRef.current = null;
        if (bgPlaneRef.current) {
          bgPlaneRef.current.style.setProperty('--ef-px', `${(-nx * 14).toFixed(2)}px`);
          bgPlaneRef.current.style.setProperty('--ef-py', `${(-ny * 10).toFixed(2)}px`);
        }
      });
    },
    [metrics.isMobileTier, reducedMotion]
  );

  const handleSectionPointerLeave = useCallback(() => {
    if (parallaxRafRef.current) {
      cancelAnimationFrame(parallaxRafRef.current);
      parallaxRafRef.current = null;
    }
    if (bgPlaneRef.current) {
      bgPlaneRef.current.style.setProperty('--ef-px', '0px');
      bgPlaneRef.current.style.setProperty('--ef-py', '0px');
    }
  }, []);

  // Touch swipe vs clean tap disambiguation (mirrors AttractionsSection)
  const handleTouchStart = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    gestureAxisRef.current = null;
    dragXRef.current = 0;
  };

  const handleTouchMove = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;

    if (!gestureAxisRef.current) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      gestureAxisRef.current = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (gestureAxisRef.current === 'x') {
        setIsDragging(true);
      }
    }

    if (gestureAxisRef.current === 'x') {
      const clamped = Math.max(-110, Math.min(110, dx));
      dragXRef.current = clamped;
      setDragDeltaX(clamped);
    }
  };

  const handleTouchEnd = () => {
    if (gestureAxisRef.current === 'x') {
      const dx = dragXRef.current;
      suppressClickUntilRef.current = Date.now() + 280;
      if (Math.abs(dx) >= SWIPE_THRESHOLD_PX) {
        setExpandedId(null);
        stepToIndex(prevActiveRef.current + (dx < 0 ? 1 : -1));
      }
    }
    gestureAxisRef.current = null;
    dragXRef.current = 0;
    setDragDeltaX(0);
    setIsDragging(false);
  };

  const handleStagePointerDown = (e) => {
    if (e.pointerType === 'touch') return;
    pointerDownRef.current = { active: true, x: e.clientX, y: e.clientY, moved: false };
  };

  const handleStagePointerMove = (e) => {
    if (!pointerDownRef.current.active || e.pointerType === 'touch') return;
    const dx = Math.abs(e.clientX - pointerDownRef.current.x);
    const dy = Math.abs(e.clientY - pointerDownRef.current.y);
    if (dx >= DRAG_CLICK_SUPPRESS_PX || dy >= DRAG_CLICK_SUPPRESS_PX) {
      pointerDownRef.current.moved = true;
    }
  };

  const handleStagePointerUp = () => {
    if (pointerDownRef.current.moved) {
      suppressClickUntilRef.current = Date.now() + 280;
    }
    pointerDownRef.current = { active: false, x: 0, y: 0, moved: false };
  };

  const handleCardSelect = useCallback(
    (featureId, offset) => {
      const idx = EXPLORE_FEATURES.findIndex((f) => f.id === featureId);
      if (idx === -1) return;

      const feature = EXPLORE_FEATURES[idx];
      const action = resolveFeatureCardAction({
        feature,
        offset,
        stage,
        isDragging,
        isWrappingBack: wrappingCardId === featureId,
        clickSuppressed: Date.now() < suppressClickUntilRef.current
      });

      if (action.type === 'ignore') return;
      if (action.type === 'focus') {
        stepToIndex(idx);
        setExpandedId(featureId);
      } else if (action.type === 'navigate' && action.route) {
        navigate(action.route);
      } else {
        setExpandedId((prev) => (prev === featureId ? null : featureId));
        scheduleCooldown();
      }
    },
    [isDragging, navigate, scheduleCooldown, stage, stepToIndex, wrappingCardId]
  );

  const handleHoverChange = useCallback((featureId, entering) => {
    setHoveredId((prev) => {
      if (entering) return featureId;
      return prev === featureId ? null : prev;
    });
  }, []);

  const handleFocusChange = useCallback((featureId, focused) => {
    setFocusedId((prev) => {
      if (focused) return featureId;
      return prev === featureId ? null : prev;
    });
  }, []);

  const handleStageKeyDown = (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setExpandedId(null);
      stepToIndex(prevActiveRef.current - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setExpandedId(null);
      stepToIndex(prevActiveRef.current + 1);
    } else if (e.key === 'Escape' && expandedId) {
      e.preventDefault();
      setExpandedId(null);
    }
  };

  return (
    <section
      ref={sectionRef}
      id="explore-features"
      className="explore-features-section"
      data-animation-stage={stage}
      data-transitions-ready={transitionsReady ? 'true' : 'false'}
      data-active-feature={activeFeature.id}
      aria-label="Explore India Signature Experiences"
      onPointerMove={handleSectionPointerMove}
      onPointerLeave={handleSectionPointerLeave}
    >
      {/* Cinematic Layered 3D Background inspired by Homepage Section 2 */}
      <div className="ef-bg-layer" aria-hidden="true">
        <div className="ef-bg-plane" ref={bgPlaneRef}>
          <img
            src="/images/home-adventure-section-background.webp"
            alt=""
            className="ef-bg-img"
            loading="lazy"
            decoding="async"
          />
        </div>
        <div className="ef-bg-atmosphere" />
      </div>

      <div className="ef-shell">
        <header className="ef-header">
          <h1
            className="ef-title"
            ref={(el) => {
              headerRefs.current.title = el;
            }}
          >
            EXPLORE INDIA
          </h1>
          <div
            className="ef-tagline-wrapper"
            ref={(el) => {
              headerRefs.current.tagline = el;
            }}
          >
            <span className="ef-tagline-line" aria-hidden="true" />
            <p className="ef-tagline">five ways to journey deeper</p>
            <span className="ef-tagline-line" aria-hidden="true" />
          </div>
        </header>

        {/* Reference A Stepped 3D Perspective Card Stack */}
        <div
          className="ef-stage"
          role="region"
          aria-roledescription="carousel"
          aria-label="Explore India feature showcase"
          tabIndex={0}
          style={{ height: `${metrics.stageHeight}px` }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerUp}
          onKeyDown={handleStageKeyDown}
        >
          <div className="ef-deck">
            {EXPLORE_FEATURES.map((feature, idx) => {
              const offset = resolveCircularOffset(idx, activeIndex, FEATURE_CARDS_COUNT);
              const geom = getDeckSlotTransform(offset, metrics);
              const isCenter = offset === 0;
              const isExpanded =
                hoveredId === feature.id ||
                focusedId === feature.id ||
                expandedId === feature.id;
              const isWrappingBack = wrappingCardId === feature.id;

              const slotStyle =
                stage === 'ready'
                  ? {
                      transform: `translate3d(${
                        geom.x + (isDragging ? dragDeltaX * (isCenter ? 0.36 : 0.16) : 0)
                      }px, 0, 0) scale(${geom.scale}) perspective(1100px) rotateY(${geom.rotateY}deg)`,
                      zIndex: isExpanded ? 35 : isWrappingBack ? 2 : geom.zIndex,
                      opacity: isWrappingBack ? 0.42 : geom.opacity,
                      '--ef-card-brightness':
                        isCenter || isExpanded ? 1 : geom.brightness
                    }
                  : {
                      '--ef-card-brightness': isCenter ? 1 : geom.brightness
                    };

              return (
                <ExploreFeatureCard
                  key={feature.id}
                  feature={feature}
                  offset={offset}
                  isCenter={isCenter}
                  isExpanded={isExpanded}
                  isWrappingBack={isWrappingBack}
                  slotStyle={slotStyle}
                  slotRef={(el) => {
                    slotRefs.current[idx] = el;
                  }}
                  cardWidth={metrics.cardWidth}
                  cardHeight={metrics.cardHeight}
                  onSelect={handleCardSelect}
                  onHoverChange={handleHoverChange}
                  onFocusChange={handleFocusChange}
                />
              );
            })}
          </div>
        </div>

        {/* Restrained Carousel Navigation Controls */}
        <div className="ef-controls-bar">
          <button
            type="button"
            className="ef-nav-arrow"
            onClick={() => {
              setExpandedId(null);
              stepToIndex(activeIndex - 1);
            }}
            aria-label="Previous feature card"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
          </button>

          <div className="ef-dots" role="tablist" aria-label="Select feature card">
            {EXPLORE_FEATURES.map((feat, idx) => (
              <button
                key={feat.id}
                type="button"
                role="tab"
                aria-selected={idx === activeIndex}
                aria-label={`${feat.number} ${feat.title}`}
                className={`ef-dot${idx === activeIndex ? ' is-active' : ''}`}
                onClick={() => {
                  setExpandedId(null);
                  stepToIndex(idx);
                }}
              />
            ))}
          </div>

          <button
            type="button"
            className="ef-nav-arrow"
            onClick={() => {
              setExpandedId(null);
              stepToIndex(activeIndex + 1);
            }}
            aria-label="Next feature card"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
          </button>
        </div>
      </div>
    </section>
  );
}
