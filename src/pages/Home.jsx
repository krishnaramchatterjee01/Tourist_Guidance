import React, { useRef, useEffect, useState, useCallback } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import SearchAutocomplete from '../components/SearchAutocomplete';
import SliderSection from '../components/SliderSection';
import { getFeaturedDestinations } from '../services/api';

export default function Home() {
  const utSliderRef = useRef(null);
  const exploreSliderRef = useRef(null);
  const placesSliderRef = useRef(null);
  const videoRef = useRef(null);

  const [isVideoPlaying, setIsVideoPlaying] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const [featured, setFeatured] = useState({
    unionTerritories: [],
    explore: [],
    topPlaces: []
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchFeatured = useCallback((signal) => {
    setLoading(true);
    setError(null);

    getFeaturedDestinations({ signal })
      .then((data) => {
        setFeatured({
          unionTerritories: data.unionTerritories || [],
          explore: data.explore || [],
          topPlaces: data.topPlaces || []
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

  useEffect(() => {
    document.title = 'Explore India — Discover Breathtaking Destinations';

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) return;

    gsap.registerPlugin(ScrollTrigger);

    const ctx = gsap.context(() => {
      const heroTl = gsap.timeline({ defaults: { ease: 'power3.out' } });

      const navbarInner = document.querySelector('.navbar-inner');
      const heroBadge = document.querySelector('.hero-badge-wrapper') || document.querySelector('.hero-badge');
      const heroTitle = document.querySelector('.hero-title');
      const searchContainer = document.querySelector('.search-container');
      const firstSection = document.querySelector('#carousel-section');

      if (navbarInner) {
        heroTl.fromTo(
          navbarInner,
          { y: -35, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.9, clearProps: 'transform,opacity' },
          0.1
        );
      }

      if (heroBadge) {
        heroTl.fromTo(
          heroBadge,
          { y: 20, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.7, clearProps: 'transform,opacity' },
          0.2
        );
      }

      if (heroTitle) {
        heroTl.fromTo(
          heroTitle,
          { y: 35, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.9, clearProps: 'transform,opacity' },
          0.35
        );
      }

      if (searchContainer) {
        heroTl.fromTo(
          searchContainer,
          { y: 25, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.8, clearProps: 'transform,opacity' },
          0.5
        );
      }

      if (firstSection) {
        heroTl.fromTo(
          firstSection,
          { opacity: 0 },
          { opacity: 1, duration: 1, clearProps: 'opacity' },
          0.65
        );
      }
    });

    return () => ctx.revert();
  }, []);

  useEffect(() => {
    const mediaQuery = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    if (mediaQuery) {
      setPrefersReducedMotion(mediaQuery.matches);
      if (mediaQuery.matches) {
        setIsVideoPlaying(false);
        if (videoRef.current) videoRef.current.pause();
      }
      const handler = (e) => {
        setPrefersReducedMotion(e.matches);
        if (e.matches) {
          setIsVideoPlaying(false);
          if (videoRef.current) videoRef.current.pause();
        }
      };
      mediaQuery.addEventListener('change', handler);
      return () => mediaQuery.removeEventListener('change', handler);
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPlay = () => setIsVideoPlaying(true);
    const onPause = () => setIsVideoPlaying(false);
    const onError = () => setIsVideoPlaying(false);

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('error', onError);

    // Initial check: sync state with video
    if (video.paused) {
      setIsVideoPlaying(false);
    }

    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('error', onError);
    };
  }, []);

  const toggleVideoPlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().then(() => {
        setIsVideoPlaying(true);
      }).catch((err) => {
        console.warn('Hero video playback failed:', err);
        setIsVideoPlaying(false);
      });
    } else {
      video.pause();
      setIsVideoPlaying(false);
    }
  };

  const handleCardMatch = (name) => {
    if (utSliderRef.current && utSliderRef.current.revealCard(name)) return true;
    if (exploreSliderRef.current && exploreSliderRef.current.revealCard(name)) return true;
    if (placesSliderRef.current && placesSliderRef.current.revealCard(name)) return true;
    return false;
  };

  const formatSlides = (slides) => {
    return slides.map((s) => ({
      ...s,
      buttonUrl: s.buttonUrl?.startsWith('/') ? s.buttonUrl : `/${s.buttonUrl || ''}`
    }));
  };

  return (
    <main>
      {/* ===== 3. HERO SECTION WITH SEARCH & CINEMATIC KASHMIR VIDEO ===== */}
      <header className="hero" id="hero">
        {/* Background Video Layer with Poster Fallback */}
        <div className="hero-video-wrapper">
          <video
            ref={videoRef}
            className="hero-video"
            autoPlay={!prefersReducedMotion}
            muted
            loop
            playsInline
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

      {/* ===== 4. UNION TERRITORIES ADVERTISEMENT SLIDER ===== */}
      {!loading && !error && featured.unionTerritories.length > 0 && (
        <SliderSection
          ref={utSliderRef}
          id="carousel-section"
          className="section carousel-section home-slider-section"
          ariaLabel="Union Territories Advertisement Slider"
          tag="Union Territories"
          title="Wonders Across India"
          subtitle="Discover the diverse landscapes and timeless heritage of India's 8 Union Territories."
          sliderType="union-territories"
          slides={formatSlides(featured.unionTerritories)}
        />
      )}

      {/* ===== 5. DISCOVER YOUR NEXT ADVENTURE SLIDER ===== */}
      {!loading && !error && featured.explore.length > 0 && (
        <SliderSection
          ref={exploreSliderRef}
          id="explore"
          className="section home-slider-section"
          ariaLabel="Featured Journeys Slider"
          tag="Featured Journeys"
          title="Discover Your Next Adventure"
          subtitle="Explore the most breathtaking destinations across India."
          sliderType="explore"
          slides={formatSlides(featured.explore)}
          bottomLink={{ url: '/explore.html', text: 'Explore All Destinations' }}
        />
      )}

      {/* ===== 6. INDIA'S MOST LOVED DESTINATIONS SLIDER ===== */}
      {!loading && !error && featured.topPlaces.length > 0 && (
        <SliderSection
          ref={placesSliderRef}
          id="top-places"
          className="section home-slider-section"
          ariaLabel="Iconic Wonders Slider"
          tag="Iconic Wonders"
          title="India's Most Loved Destinations"
          subtitle="Discover timeless heritage, monumental architecture, and wonders celebrated around the world."
          sliderType="top-places"
          slides={formatSlides(featured.topPlaces)}
          bottomLink={{ url: '/top-places.html', text: 'View All Iconic Attractions' }}
        />
      )}
    </main>
  );
}
