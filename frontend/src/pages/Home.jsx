import React, { useRef, useEffect, useState, useCallback, useMemo, memo } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import SearchAutocomplete from '../components/SearchAutocomplete';
import AttractionsSection from '../components/AttractionsSection';
import TravelDiariesSection from '../components/TravelDiariesSection';
import { getFeaturedDestinations, getDestinations } from '../services/api';
import { normalizeAttractionSlides, selectAttractionsSource } from '../utils/attractionsCarousel';
import {
  isScrollLocked,
  subscribeScrollLock,
  registerSmoothScrollSync,
  syncSmoothScrollPosition
} from '../utils/scrollPolicy';
import {
  isHomeSectionScrollFlagEnabled,
  evaluateHomeSectionScrollEligibility,
  registerVirtualScrollInterceptor,
  getActiveSmoothScrollController,
  subscribeSmoothScrollController
} from '../utils/smoothScroll';
import { createHomeSectionScrollController } from '../utils/homeSectionScroll';

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });

const HeroVideoToggle = memo(function HeroVideoToggle({
  initialPlaying = true,
  syncRef,
  onToggle
}) {
  const [isPlaying, setIsPlaying] = useState(initialPlaying);

  useEffect(() => {
    if (syncRef) {
      syncRef.current = (nextPlaying) => {
        setIsPlaying((prev) => (prev === nextPlaying ? prev : Boolean(nextPlaying)));
      };
    }
    return () => {
      if (syncRef && syncRef.current) {
        syncRef.current = null;
      }
    };
  }, [syncRef]);

  return (
    <button
      type="button"
      className="hero-video-toggle"
      onClick={onToggle}
      aria-label={isPlaying ? 'Pause cinematic background video' : 'Play cinematic background video'}
      title={isPlaying ? 'Pause background video' : 'Play background video'}
    >
      {isPlaying ? (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
          <rect x="6" y="4" width="4" height="16" rx="1.5" />
          <rect x="14" y="4" width="4" height="16" rx="1.5" />
        </svg>
      ) : (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
          <polygon points="6,4 20,12 6,20" />
        </svg>
      )}
      <span>{isPlaying ? 'Pause' : 'Play'}</span>
    </button>
  );
});

export default function Home() {
  const mainRef = useRef(null);
  const heroRef = useRef(null);
  const exploreSliderRef = useRef(null);
  const placesSliderRef = useRef(null);
  const videoRef = useRef(null);
  const videoToggleSyncRef = useRef(null);

  // Unified playback condition refs
  const userPausedRef = useRef(false);
  const isHeroVisibleRef = useRef(true);
  const isDocHiddenRef = useRef(typeof document !== 'undefined' ? document.hidden : false);
  const prefersReducedMotionRef = useRef(false);
  const pendingPlayIdRef = useRef(0);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [matchesFinePointer, setMatchesFinePointer] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(pointer: fine)').matches;
  });

  const revealedSectionsRef = useRef(new Set());
  const revealTimelinesRef = useRef(new Map());
  const revealSectionRef = useRef(null);
  const sectionScrollControllerRef = useRef(null);

  const [featured, setFeatured] = useState({
    explore: [],
    topPlaces: []
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchFeatured = useCallback((signal) => {
    setLoading(true);
    setError(null);

    Promise.all([
      getFeaturedDestinations({ signal }),
      getDestinations({ signal }).catch((err) => {
        if (err.name === 'AbortError') throw err;
        return [];
      })
    ])
      .then(([featuredData, exploreDestinations]) => {
        setFeatured({
          explore: selectAttractionsSource(exploreDestinations, featuredData.explore),
          topPlaces: featuredData.topPlaces || []
        });
        setLoading(false);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Unable to connect to the database');
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchFeatured(controller.signal);
    return () => controller.abort();
  }, [fetchFeatured]);

  // Coordinated video playback state machine (updates isolated toggle without re-rendering Home)
  const syncVideoToggle = useCallback((playing) => {
    if (videoToggleSyncRef.current) {
      videoToggleSyncRef.current(Boolean(playing));
    }
  }, []);

  const syncVideoPlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    const shouldPlay =
      isHeroVisibleRef.current &&
      !isDocHiddenRef.current &&
      !userPausedRef.current &&
      !prefersReducedMotionRef.current;

    if (shouldPlay) {
      if (video.paused) {
        const attemptId = ++pendingPlayIdRef.current;
        const playPromise = video.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              if (
                pendingPlayIdRef.current !== attemptId ||
                !isHeroVisibleRef.current ||
                isDocHiddenRef.current ||
                userPausedRef.current ||
                prefersReducedMotionRef.current
              ) {
                if (!video.paused) video.pause();
              } else {
                syncVideoToggle(true);
              }
            })
            .catch((err) => {
              if (err && err.name !== 'AbortError') {
                console.warn('Hero video playback prevented:', err);
              }
              syncVideoToggle(false);
            });
        }
      } else {
        syncVideoToggle(true);
      }
    } else {
      pendingPlayIdRef.current++;
      if (!video.paused) {
        video.pause();
      }
      syncVideoToggle(false);
    }
  }, [syncVideoToggle]);

  // Above-the-fold Hero entrance animation (desktop vs mobile responsive, reduced-motion safe)
  useEffect(() => {
    document.title = 'Explore India — Discover Breathtaking Destinations';

    const playHeroEntrance = ({ yBadge, yTitle, ySearch, durTitle, durSub, badgeDelay, titleDelay, searchDelay }) => {
      const heroTl = gsap.timeline({ defaults: { ease: 'power3.out' } });

      const heroBadge = mainRef.current?.querySelector('.hero-badge-wrapper');
      const heroTitle = mainRef.current?.querySelector('.hero-title');
      const searchContainer = mainRef.current?.querySelector('.search-container');

      if (heroTitle) {
        heroTl.fromTo(
          heroTitle,
          { y: yTitle, opacity: 0 },
          { y: 0, opacity: 1, duration: durTitle, clearProps: 'transform,opacity' },
          titleDelay
        );
      }

      if (heroBadge) {
        heroTl.fromTo(
          heroBadge,
          { y: yBadge, opacity: 0 },
          { y: 0, opacity: 1, duration: durSub, clearProps: 'transform,opacity' },
          badgeDelay
        );
      }

      if (searchContainer) {
        heroTl.fromTo(
          searchContainer,
          { y: ySearch, opacity: 0 },
          { y: 0, opacity: 1, duration: durSub, clearProps: 'transform,opacity' },
          searchDelay
        );
      }
    };

    const mm = gsap.matchMedia(mainRef);
    mm.add('(min-width: 769px) and (prefers-reduced-motion: no-preference)', () => {
      playHeroEntrance({
        yTitle: 28,
        yBadge: 18,
        ySearch: 20,
        durTitle: 0.68,
        durSub: 0.58,
        titleDelay: 0.04,
        badgeDelay: 0.16,
        searchDelay: 0.24
      });
    });
    mm.add('(max-width: 768px) and (prefers-reduced-motion: no-preference)', () => {
      playHeroEntrance({
        yTitle: 16,
        yBadge: 10,
        ySearch: 12,
        durTitle: 0.48,
        durSub: 0.42,
        titleDelay: 0.02,
        badgeDelay: 0.10,
        searchDelay: 0.14
      });
    });

    return () => mm.revert();
  }, []);

  // Coordinated section reveals for below-the-fold sections (desktop vs mobile, A/B/focus/POP/reduced-motion safe)
  useEffect(() => {
    if (loading || error) return undefined;
    if (!featured.explore.length && !featured.topPlaces.length) return undefined;

    const rootEl = mainRef.current;
    if (!rootEl) return undefined;

    const clearSectionNodesImmediate = (sectionId) => {
      const activeTl = revealTimelinesRef.current.get(sectionId);
      if (activeTl) {
        activeTl.kill();
        revealTimelinesRef.current.delete(sectionId);
      }
      const secEl = rootEl.querySelector(`#${sectionId}`);
      if (!secEl) return;
      const nodes =
        sectionId === 'attractions'
          ? [
              secEl.querySelector('.attractions-title'),
              secEl.querySelector('.attractions-tagline-wrapper'),
              secEl.querySelector('.attractions-container')
            ].filter(Boolean)
          : [
              secEl.querySelector('.travel-diaries-title'),
              secEl.querySelector('.travel-diaries-subtitle'),
              secEl.querySelector('.travel-diaries-container')
            ].filter(Boolean);
      if (nodes.length > 0) {
        gsap.set(nodes, { clearProps: 'transform,opacity' });
      }
    };

    if (!isHomeSectionScrollFlagEnabled()) {
      // Phase 3 fallback path when VITE_HOME_SECTION_SCROLL=false
      const registerLegacyTriggers = ({ yOffset, duration }) => {
        const revealSelectors = [
          '#attractions .attractions-header',
          '#attractions .attractions-container',
          '#top-places .travel-diaries-header',
          '#top-places .travel-diaries-container'
        ];
        revealSelectors.forEach((sel) => {
          const el = rootEl.querySelector(sel);
          if (!el) return;
          ScrollTrigger.create({
            trigger: el,
            start: 'top 92%',
            once: true,
            onEnter: (self) => {
              const rect = el.getBoundingClientRect();
              const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
              if (self.progress >= 0.99 || rect.bottom < vh * 0.15) {
                gsap.set(el, { clearProps: 'transform,opacity' });
                return;
              }
              gsap.fromTo(
                el,
                { y: yOffset, opacity: 0 },
                {
                  y: 0,
                  opacity: 1,
                  duration,
                  ease: 'power2.out',
                  clearProps: 'transform,opacity',
                  overwrite: 'auto'
                }
              );
            }
          });
        });
        ScrollTrigger.refresh();
      };

      const mm = gsap.matchMedia(mainRef);
      mm.add('(min-width: 769px) and (prefers-reduced-motion: no-preference)', () => {
        registerLegacyTriggers({ yOffset: 20, duration: 0.42 });
      });
      mm.add('(max-width: 768px) and (prefers-reduced-motion: no-preference)', () => {
        registerLegacyTriggers({ yOffset: 10, duration: 0.24 });
      });
      return () => mm.revert();
    }

    const revealSection = (sectionId, { immediate = false } = {}) => {
      if (!sectionId) return;
      const secEl = rootEl.querySelector(`#${sectionId}`);
      if (!secEl) return;

      if (immediate || prefersReducedMotionRef.current || secEl.contains(document.activeElement)) {
        revealedSectionsRef.current.add(sectionId);
        clearSectionNodesImmediate(sectionId);
        return;
      }

      if (revealedSectionsRef.current.has(sectionId)) return;
      revealedSectionsRef.current.add(sectionId);

      const titleEl =
        sectionId === 'attractions'
          ? secEl.querySelector('.attractions-title')
          : secEl.querySelector('.travel-diaries-title');
      const subtitleEl =
        sectionId === 'attractions'
          ? secEl.querySelector('.attractions-tagline-wrapper')
          : secEl.querySelector('.travel-diaries-subtitle');
      const bodyEl =
        sectionId === 'attractions'
          ? secEl.querySelector('.attractions-container')
          : secEl.querySelector('.travel-diaries-container');

      const targets = [titleEl, subtitleEl, bodyEl].filter(Boolean);
      if (targets.length === 0) return;

      const isMobile =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width: 768px)').matches;

      const yTitle = isMobile ? 16 : 26;
      const ySub = isMobile ? 11 : 18;
      const yBody = isMobile ? 6 : 10;
      const titleDur = isMobile ? 0.52 : 0.68;
      const subDur = isMobile ? 0.46 : 0.60;
      const subDelay = isMobile ? 0.095 : 0.12;
      const bodyDur = isMobile ? 0.20 : 0.26;
      const bodyDelay = isMobile ? 0.04 : 0.06;

      const tl = gsap.timeline({
        defaults: { ease: 'power3.out' },
        onComplete: () => {
          revealTimelinesRef.current.delete(sectionId);
        }
      });

      if (titleEl) {
        tl.fromTo(
          titleEl,
          { y: yTitle, opacity: 0 },
          { y: 0, opacity: 1, duration: titleDur, clearProps: 'transform,opacity', overwrite: 'auto' },
          0
        );
      }
      if (subtitleEl) {
        tl.fromTo(
          subtitleEl,
          { y: ySub, opacity: 0 },
          { y: 0, opacity: 1, duration: subDur, clearProps: 'transform,opacity', overwrite: 'auto' },
          titleEl ? subDelay : 0
        );
      }
      if (bodyEl) {
        tl.fromTo(
          bodyEl,
          { y: yBody, opacity: 0 },
          { y: 0, opacity: 1, duration: bodyDur, clearProps: 'transform,opacity', overwrite: 'auto' },
          titleEl ? bodyDelay : 0
        );
      }
      revealTimelinesRef.current.set(sectionId, tl);
    };

    revealSectionRef.current = revealSection;

    if (prefersReducedMotion) {
      ['attractions', 'top-places'].forEach((id) => revealSection(id, { immediate: true }));
      return () => {
        revealSectionRef.current = null;
      };
    }

    const handleFocusIn = (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const att = rootEl.querySelector('#attractions');
      if (att && att.contains(target)) {
        revealSection('attractions', { immediate: true });
      }
      const tp = rootEl.querySelector('#top-places');
      if (tp && tp.contains(target)) {
        revealSection('top-places', { immediate: true });
      }
    };

    rootEl.addEventListener('focusin', handleFocusIn, true);

    const mm = gsap.matchMedia(mainRef);
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      ['attractions', 'top-places'].forEach((id) => {
        const secEl = rootEl.querySelector(`#${id}`);
        if (!secEl) return;

        ScrollTrigger.create({
          trigger: secEl,
          start: 'top 92%',
          once: true,
          onEnter: (self) => {
            const rect = secEl.getBoundingClientRect();
            const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
            const pastTrigger = self.progress >= 0.99 || rect.bottom < vh * 0.15;
            revealSection(id, { immediate: pastTrigger });
          }
        });
      });
      ScrollTrigger.refresh();
    });

    return () => {
      rootEl.removeEventListener('focusin', handleFocusIn, true);
      revealSectionRef.current = null;
      revealTimelinesRef.current.forEach((tl) => tl.kill());
      revealTimelinesRef.current.clear();
      mm.revert();
    };
  }, [loading, error, featured.explore.length, featured.topPlaces.length, prefersReducedMotion]);

  // Phase 4 section stepping (A) and idle boundary alignment (B) lifecycle on Home
  useEffect(() => {
    const hasReadySections =
      !loading && !error && (featured.explore.length > 0 || featured.topPlaces.length > 0);
    const eligibility = evaluateHomeSectionScrollEligibility({
      pathname: '/',
      matchesReducedMotion: prefersReducedMotion,
      matchesFinePointer,
      hasReadySections
    });

    if (!eligibility.phase4Enabled || !mainRef.current) {
      return undefined;
    }

    const controller = createHomeSectionScrollController({
      rootEl: mainRef.current,
      gsapInstance: gsap,
      allowStepA: eligibility.allowStepA,
      allowIdleAlignB: eligibility.allowIdleAlignB,
      isLocked: isScrollLocked,
      getController: getActiveSmoothScrollController,
      registerVirtualScroll: registerVirtualScrollInterceptor,
      subscribeController: subscribeSmoothScrollController,
      subscribeLock: subscribeScrollLock,
      registerSync: registerSmoothScrollSync,
      onRevealSection: (sectionId) => {
        if (revealSectionRef.current) {
          revealSectionRef.current(sectionId);
        }
      }
    });

    sectionScrollControllerRef.current = controller;

    return () => {
      if (sectionScrollControllerRef.current === controller) {
        sectionScrollControllerRef.current = null;
      }
      controller.destroy();
    };
  }, [loading, error, featured.explore.length, featured.topPlaces.length, prefersReducedMotion, matchesFinePointer]);

  // Reduced-motion & pointer-capability detection synced with video playback & Phase 4
  useEffect(() => {
    const mediaQuery =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)');
    const pointerQuery =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(pointer: fine)');

    const applyMotionPreference = (matches) => {
      prefersReducedMotionRef.current = matches;
      setPrefersReducedMotion(matches);
      syncVideoPlayback();
    };

    const motionHandler = (e) => applyMotionPreference(Boolean(e.matches));
    const pointerHandler = (e) => setMatchesFinePointer(Boolean(e.matches));

    if (mediaQuery) {
      applyMotionPreference(Boolean(mediaQuery.matches));
      mediaQuery.addEventListener('change', motionHandler);
    }
    if (pointerQuery) {
      setMatchesFinePointer(Boolean(pointerQuery.matches));
      pointerQuery.addEventListener('change', pointerHandler);
    }

    return () => {
      if (mediaQuery) mediaQuery.removeEventListener('change', motionHandler);
      if (pointerQuery) pointerQuery.removeEventListener('change', pointerHandler);
    };
  }, [syncVideoPlayback]);

  // Viewport-aware video playback + document visibility + native media event sync
  useEffect(() => {
    const video = videoRef.current;
    const hero = heroRef.current;
    if (!video || !hero) return;

    const onPlay = () => syncVideoToggle(true);
    const onPause = () => syncVideoToggle(false);
    const onError = () => syncVideoToggle(false);

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('error', onError);

    const handleVisibility = () => {
      isDocHiddenRef.current = document.hidden;
      syncVideoPlayback();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    let io;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          if (!entry.isIntersecting || entry.intersectionRatio < 0.08) {
            if (isHeroVisibleRef.current) {
              isHeroVisibleRef.current = false;
              syncVideoPlayback();
            }
          } else if (entry.isIntersecting && entry.intersectionRatio >= 0.12) {
            if (!isHeroVisibleRef.current) {
              isHeroVisibleRef.current = true;
              syncVideoPlayback();
            }
          }
        },
        { threshold: [0, 0.08, 0.12, 0.25] }
      );
      io.observe(hero);
    }

    syncVideoPlayback();

    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('error', onError);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (io) io.disconnect();
      pendingPlayIdRef.current++;
      if (!video.paused) {
        video.pause();
      }
    };
  }, [syncVideoPlayback, syncVideoToggle]);

  const toggleVideoPlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused) {
      userPausedRef.current = false;
      isHeroVisibleRef.current = true;
      prefersReducedMotionRef.current = false;
      syncVideoPlayback();
    } else {
      userPausedRef.current = true;
      syncVideoPlayback();
    }
  }, [syncVideoPlayback]);

  const handleCardMatch = (name) => {
    syncSmoothScrollPosition();
    sectionScrollControllerRef.current?.suppressProgrammatic(900);
    if (exploreSliderRef.current && exploreSliderRef.current.revealCard(name)) {
      revealSectionRef.current?.('attractions', { immediate: true });
      return true;
    }
    if (placesSliderRef.current && placesSliderRef.current.revealCard(name)) {
      revealSectionRef.current?.('top-places', { immediate: true });
      return true;
    }
    return false;
  };

  const exploreSlides = useMemo(
    () => normalizeAttractionSlides(featured.explore),
    [featured.explore]
  );
  const topPlacesSlides = useMemo(
    () => normalizeAttractionSlides(featured.topPlaces),
    [featured.topPlaces]
  );

  return (
    <main ref={mainRef}>
      {/* ===== 3. HERO SECTION WITH SEARCH & CINEMATIC KASHMIR VIDEO ===== */}
      <header className="hero" id="hero" ref={heroRef}>
        {/* Background Video Layer with Poster Fallback */}
        <div className="hero-video-wrapper">
          <video
            ref={videoRef}
            className="hero-video"
            autoPlay={!prefersReducedMotion}
            muted
            loop
            playsInline
            preload="auto"
            poster="/kashmir-poster.jpg"
            aria-hidden="true"
          >
            <source src="/explore-india-hero-v5-zoom-clouds.mp4" type="video/mp4" />
          </video>
          {/* Readability & Color Grading Overlay */}
          <div className="hero-overlay"></div>
        </div>

        <div className="hero-content">
          <div className="hero-badge-wrapper">
            <span className="hero-badge-line" aria-hidden="true"></span>
            <span className="hero-badge">Discover Incredible India</span>
            <span className="hero-badge-line" aria-hidden="true"></span>
          </div>
          <h1 className="hero-title">Experience the Timeless<br className="desktop-break" /> Soul of India</h1>

          <SearchAutocomplete onCardMatch={handleCardMatch} />
        </div>

        {/* Accessible Video Control Button */}
        <HeroVideoToggle
          initialPlaying={!prefersReducedMotion}
          syncRef={videoToggleSyncRef}
          onToggle={toggleVideoPlay}
        />
      </header>

      {/* Loading state for carousels */}
      {loading && (
        <div data-route-loading="true" style={{ textAlign: 'center', padding: '60px 20px' }}>
          <div style={{
            width: '40px',
            height: '40px',
            border: '3px solid rgba(0, 113, 227, 0.2)',
            borderTopColor: 'var(--accent)',
            borderRadius: '50%',
            margin: '0 auto 16px',
            animation: 'spin 0.8s linear infinite'
          }} />
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
            Loading curated travel collections...
          </p>
        </div>
      )}

      {/* Error state */}
      {error && !loading && (
        <div className="no-results-card" style={{ display: 'block', maxWidth: '600px', margin: '40px auto' }}>
          <div className="no-results-icon">⚠️</div>
          <h3>Service Unavailable</h3>
          <p>{error}</p>
          <button className="btn" type="button" onClick={() => fetchFeatured()}>
            Retry Connection
          </button>
        </div>
      )}

      {/* ===== 4. ATTRACTIONS CAROUSEL SECTION ===== */}
      {!loading && !error && exploreSlides.length > 0 && (
        <AttractionsSection
          ref={exploreSliderRef}
          destinations={exploreSlides}
          id="attractions"
          discoverMoreUrl="/explore"
        />
      )}

      {/* ===== 5. INDIA'S MOST LOVED DESTINATIONS (TRAVEL DIARIES) ===== */}
      {!loading && !error && topPlacesSlides.length > 0 && (
        <TravelDiariesSection
          ref={placesSliderRef}
          destinations={topPlacesSlides}
          id="top-places"
          discoverMoreUrl="/top-places.html"
        />
      )}
    </main>
  );
}
