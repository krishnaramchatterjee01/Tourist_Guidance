import React, { useRef, useEffect, useState, useCallback } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import SearchAutocomplete from '../components/SearchAutocomplete';
import AttractionsSection from '../components/AttractionsSection';
import TravelDiariesSection from '../components/TravelDiariesSection';
import { getFeaturedDestinations, getDestinations } from '../services/api';
import { normalizeAttractionSlides, selectAttractionsSource } from '../utils/attractionsCarousel';

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });

export default function Home() {
  const mainRef = useRef(null);
  const heroRef = useRef(null);
  const exploreSliderRef = useRef(null);
  const placesSliderRef = useRef(null);
  const videoRef = useRef(null);

  // Unified playback condition refs
  const userPausedRef = useRef(false);
  const isHeroVisibleRef = useRef(true);
  const isDocHiddenRef = useRef(typeof document !== 'undefined' ? document.hidden : false);
  const prefersReducedMotionRef = useRef(false);
  const pendingPlayIdRef = useRef(0);

  const [isVideoPlaying, setIsVideoPlaying] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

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

  // Coordinated video playback state machine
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
                setIsVideoPlaying(true);
              }
            })
            .catch((err) => {
              if (err && err.name !== 'AbortError') {
                console.warn('Hero video playback prevented:', err);
              }
              setIsVideoPlaying(false);
            });
        }
      } else {
        setIsVideoPlaying(true);
      }
    } else {
      pendingPlayIdRef.current++;
      if (!video.paused) {
        video.pause();
      }
      setIsVideoPlaying(false);
    }
  }, []);

  // Above-the-fold Hero entrance animation (desktop vs mobile responsive, reduced-motion safe)
  useEffect(() => {
    document.title = 'Explore India — Discover Breathtaking Destinations';

    const playHeroEntrance = ({ yBadge, yTitle, ySearch, durScale, offsetScale }) => {
      const heroTl = gsap.timeline({ defaults: { ease: 'power2.out' } });

      const heroBadge = mainRef.current?.querySelector('.hero-badge-wrapper');
      const heroTitle = mainRef.current?.querySelector('.hero-title');
      const searchContainer = mainRef.current?.querySelector('.search-container');

      if (heroBadge) {
        heroTl.fromTo(
          heroBadge,
          { y: yBadge, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.45 * durScale, clearProps: 'transform,opacity' },
          0.05 * offsetScale
        );
      }

      if (heroTitle) {
        heroTl.fromTo(
          heroTitle,
          { y: yTitle, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.55 * durScale, clearProps: 'transform,opacity' },
          0.14 * offsetScale
        );
      }

      if (searchContainer) {
        heroTl.fromTo(
          searchContainer,
          { y: ySearch, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.5 * durScale, clearProps: 'transform,opacity' },
          0.25 * offsetScale
        );
      }
    };

    const mm = gsap.matchMedia(mainRef);
    mm.add('(min-width: 769px) and (prefers-reduced-motion: no-preference)', () => {
      playHeroEntrance({ yBadge: 18, yTitle: 24, ySearch: 20, durScale: 1, offsetScale: 1 });
    });
    mm.add('(max-width: 768px) and (prefers-reduced-motion: no-preference)', () => {
      playHeroEntrance({ yBadge: 8, yTitle: 10, ySearch: 8, durScale: 0.5, offsetScale: 0.4 });
    });

    return () => mm.revert();
  }, []);

  // Lightweight ScrollTrigger reveals for below-the-fold sections (desktop vs mobile, POP/fast-flick safe)
  useEffect(() => {
    if (loading || error) return;
    if (!featured.explore.length && !featured.topPlaces.length) return;

    const registerRevealTriggers = ({ yOffset, duration }) => {
      const rootEl = mainRef.current;
      if (!rootEl) return;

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
            // On rapid flick or history POP below trigger, reveal cleanly without late opacity dip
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
      registerRevealTriggers({ yOffset: 20, duration: 0.42 });
    });
    mm.add('(max-width: 768px) and (prefers-reduced-motion: no-preference)', () => {
      registerRevealTriggers({ yOffset: 10, duration: 0.24 });
    });

    return () => mm.revert();
  }, [loading, error, featured.explore.length, featured.topPlaces.length]);

  // Reduced-motion detection synced with video playback coordinator
  useEffect(() => {
    const mediaQuery =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!mediaQuery) return;

    const applyMotionPreference = (matches) => {
      prefersReducedMotionRef.current = matches;
      setPrefersReducedMotion(matches);
      syncVideoPlayback();
    };

    applyMotionPreference(mediaQuery.matches);
    const handler = (e) => applyMotionPreference(e.matches);
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, [syncVideoPlayback]);

  // Viewport-aware video playback + document visibility + native media event sync
  useEffect(() => {
    const video = videoRef.current;
    const hero = heroRef.current;
    if (!video || !hero) return;

    const onPlay = () => setIsVideoPlaying(true);
    const onPause = () => setIsVideoPlaying(false);
    const onError = () => setIsVideoPlaying(false);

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
  }, [syncVideoPlayback]);

  const toggleVideoPlay = () => {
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
  };

  const handleCardMatch = (name) => {
    if (exploreSliderRef.current && exploreSliderRef.current.revealCard(name)) return true;
    if (placesSliderRef.current && placesSliderRef.current.revealCard(name)) return true;
    return false;
  };

  const formatSlides = (slides) => normalizeAttractionSlides(slides);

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
        <button
          type="button"
          className="hero-video-toggle"
          onClick={toggleVideoPlay}
          aria-label={isVideoPlaying ? 'Pause cinematic background video' : 'Play cinematic background video'}
          title={isVideoPlaying ? 'Pause background video' : 'Play background video'}
        >
          {isVideoPlaying ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
              <rect x="6" y="4" width="4" height="16" rx="1.5" />
              <rect x="14" y="4" width="4" height="16" rx="1.5" />
            </svg>
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
              <polygon points="6,4 20,12 6,20" />
            </svg>
          )}
          <span>{isVideoPlaying ? 'Pause' : 'Play'}</span>
        </button>
      </header>

      {/* Loading state for carousels */}
      {loading && (
        <div style={{ textAlign: 'center', padding: '60px 20px' }}>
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
      {!loading && !error && featured.explore.length > 0 && (
        <AttractionsSection
          ref={exploreSliderRef}
          destinations={formatSlides(featured.explore)}
          id="attractions"
          discoverMoreUrl="/explore"
        />
      )}

      {/* ===== 5. INDIA'S MOST LOVED DESTINATIONS (TRAVEL DIARIES) ===== */}
      {!loading && !error && featured.topPlaces.length > 0 && (
        <TravelDiariesSection
          ref={placesSliderRef}
          destinations={formatSlides(featured.topPlaces)}
          id="top-places"
          discoverMoreUrl="/top-places.html"
        />
      )}
    </main>
  );
}
