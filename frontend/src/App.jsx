import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { Routes, Route, useLocation, useNavigationType } from 'react-router-dom';
import Navbar from './components/Navbar';
import Footer from './components/Footer';

import Home from './pages/Home';
import Discover from './pages/Discover';
import Explore from './pages/Explore';
import PerfectMatch from './pages/PerfectMatch';
import HiddenGems from './pages/HiddenGems';
import TravelPassport from './pages/TravelPassport';
import States from './pages/States';
import StateRegions from './pages/StateRegions';
import TopPlaces from './pages/TopPlaces';
import StateDirectory from './pages/StateDirectory';
import DistrictLanding from './pages/DistrictLanding';
import DistrictPlaces from './pages/DistrictPlaces';
import SpotDetail from './pages/SpotDetail';
import ComingSoon from './pages/ComingSoon';
import Credits from './pages/Credits';
import AdminImages from './pages/AdminImages';
import {
  getLogicalPageKey,
  classifyRouteScrollAction,
  createScrollPositionStore,
  scheduleSearchFocus,
  scheduleScrollRestoration,
  syncSmoothScrollPosition,
  prefersReducedMotion
} from './utils/scrollPolicy';
import { useSmoothScroll } from './hooks/useSmoothScroll';

export default function App() {
  const location = useLocation();
  const navigationType = useNavigationType();

  useSmoothScroll(location.pathname);

  const currentEntry = {
    key: location.key || 'default',
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
    logicalPageKey: getLogicalPageKey(location.pathname, location.search)
  };

  const storeRef = useRef(null);
  if (!storeRef.current) {
    storeRef.current = createScrollPositionStore({ maxEntries: 50 });
  }

  const committedEntryRef = useRef(null);
  const activeKeyRef = useRef(currentEntry.key);
  const blockScrollWritesRef = useRef(false);
  const cancelPendingRef = useRef(null);

  // Synchronously seal the outgoing history entry BEFORE React mutates the DOM
  // so browser scroll clamping on route collapse cannot overwrite its saved Y.
  if (committedEntryRef.current && committedEntryRef.current.key !== currentEntry.key) {
    if (!blockScrollWritesRef.current && typeof window !== 'undefined') {
      storeRef.current.set(committedEntryRef.current.key, {
        x: window.scrollX,
        y: window.scrollY
      });
    }
    blockScrollWritesRef.current = true;
  }

  // Coordinate browser native scroll restoration without permanently mutating global setting
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history || !('scrollRestoration' in window.history)) {
      return undefined;
    }
    const previousRestoration = window.history.scrollRestoration;
    try {
      window.history.scrollRestoration = 'manual';
    } catch {
      return undefined;
    }

    const restoreSetting = () => {
      try {
        window.history.scrollRestoration = previousRestoration;
      } catch {
        // Ignore read-only environments
      }
    };

    const handlePageShow = (e) => {
      try {
        window.history.scrollRestoration = 'manual';
      } catch {
        // Ignore read-only environments
      }
      if (e?.persisted) {
        syncSmoothScrollPosition();
      }
    };

    window.addEventListener('pagehide', restoreSetting);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pagehide', restoreSetting);
      window.removeEventListener('pageshow', handlePageShow);
      restoreSetting();
    };
  }, []);

  // Track settled scroll position per history key (rAF-coalesced to avoid per-frame Map churn)
  useEffect(() => {
    let rafId = null;

    const flushScrollRecord = () => {
      rafId = null;
      if (blockScrollWritesRef.current) return;
      storeRef.current.set(activeKeyRef.current, {
        x: window.scrollX,
        y: window.scrollY
      });
    };

    const recordScroll = () => {
      if (blockScrollWritesRef.current || rafId !== null) return;
      rafId = window.requestAnimationFrame(flushScrollRecord);
    };

    const handlePopStateCapture = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      // Save outgoing scroll position if not already collapsed
      if (!blockScrollWritesRef.current) {
        storeRef.current.set(activeKeyRef.current, {
          x: window.scrollX,
          y: window.scrollY
        });
      }
      blockScrollWritesRef.current = true;
    };

    window.addEventListener('scroll', recordScroll, { passive: true });
    window.addEventListener('popstate', handlePopStateCapture, { capture: true });
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('scroll', recordScroll);
      window.removeEventListener('popstate', handlePopStateCapture, { capture: true });
    };
  }, []);

  useLayoutEffect(() => {
    if (cancelPendingRef.current) {
      cancelPendingRef.current();
      cancelPendingRef.current = null;
    }

    const prevEntry = committedEntryRef.current;
    const savedPos = storeRef.current.get(currentEntry.key);
    const action = classifyRouteScrollAction({
      prevEntry,
      nextEntry: currentEntry,
      navigationType,
      hasSavedPosition: Boolean(savedPos)
    });

    activeKeyRef.current = currentEntry.key;
    committedEntryRef.current = currentEntry;

    if (action === 'reset-top') {
      syncSmoothScrollPosition();
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      syncSmoothScrollPosition();
      storeRef.current.set(currentEntry.key, { x: 0, y: 0 });
      blockScrollWritesRef.current = false;
    } else if (action === 'restore') {
      blockScrollWritesRef.current = true;
      syncSmoothScrollPosition();
      cancelPendingRef.current = scheduleScrollRestoration(savedPos, {
        onSettled: () => {
          blockScrollWritesRef.current = false;
          storeRef.current.set(currentEntry.key, {
            x: window.scrollX,
            y: window.scrollY
          });
        }
      });
    } else if (action === 'focus-search') {
      blockScrollWritesRef.current = false;
      syncSmoothScrollPosition();
      cancelPendingRef.current = scheduleSearchFocus();
    } else if (action === 'anchor') {
      blockScrollWritesRef.current = false;
      syncSmoothScrollPosition();
      const targetId = currentEntry.hash.replace(/^#/, '');
      if (targetId) {
        const el = document.getElementById(targetId);
        if (el) {
          el.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'start'
          });
        }
      }
    } else {
      blockScrollWritesRef.current = false;
    }

    return () => {
      if (cancelPendingRef.current) {
        cancelPendingRef.current();
        cancelPendingRef.current = null;
      }
    };
  }, [currentEntry.key, currentEntry.pathname, currentEntry.search, currentEntry.hash, currentEntry.logicalPageKey, navigationType]);

  return (
    <>
      <Navbar />
      <Routes>
        {/* Home */}
        <Route path="/" element={<Home />} />
        <Route path="/index.html" element={<Home />} />

        {/* Discover (Phase 2 — Relocated ExploreFeaturesHero 5-card suite) */}
        <Route path="/discover" element={<Discover />} />

        {/* Explore (Transitional Legacy Directory retained during Phase 2; Perfect Match protected) */}
        <Route path="/explore" element={<Explore />} />
        <Route path="/explore.html" element={<Explore />} />
        <Route path="/explore/perfect-match" element={<PerfectMatch />} />
        <Route path="/explore/hidden-gems" element={<HiddenGems />} />
        <Route path="/explore/travel-passport" element={<TravelPassport />} />

        {/* States & Union Territories Directory (Landing + Dedicated Region Cards Listing) */}
        <Route path="/states" element={<States />} />
        <Route path="/states.html" element={<States />} />
        <Route path="/states/regions" element={<StateRegions />} />
        <Route path="/states/regions.html" element={<StateRegions />} />

        {/* Top Places */}
        <Route path="/top-places" element={<TopPlaces />} />
        <Route path="/top-places.html" element={<TopPlaces />} />

        {/* State Directory (West Bengal & Dynamic State Portal) */}
        <Route path="/west-bengal.html" element={<StateDirectory />} />
        <Route path="/state/:stateSlug" element={<StateDirectory />} />
        <Route path="/states/:stateSlug" element={<StateDirectory />} />

        {/* District Landing Page (reusable across all states & districts) */}
        <Route path="/district.html" element={<DistrictLanding />} />
        <Route path="/district/:districtSlug" element={<DistrictLanding />} />
        <Route path="/state/:stateSlug/:districtSlug" element={<DistrictLanding />} />
        <Route path="/states/:stateSlug/:districtSlug" element={<DistrictLanding />} />

        {/* District Category & Search Tourist Spot Listing Page */}
        <Route path="/district/:districtSlug/places" element={<DistrictPlaces />} />
        <Route path="/state/:stateSlug/:districtSlug/places" element={<DistrictPlaces />} />
        <Route path="/states/:stateSlug/:districtSlug/places" element={<DistrictPlaces />} />

        {/* Individual Tourist Spot Detail Page */}
        <Route path="/district/:districtSlug/places/:spotSlug" element={<SpotDetail />} />
        <Route path="/state/:stateSlug/:districtSlug/places/:spotSlug" element={<SpotDetail />} />
        <Route path="/states/:stateSlug/:districtSlug/places/:spotSlug" element={<SpotDetail />} />
        <Route path="/places/:spotSlug" element={<SpotDetail />} />

        {/* Coming Soon */}
        <Route path="/coming-soon" element={<ComingSoon />} />
        <Route path="/coming-soon.html" element={<ComingSoon />} />

        {/* Image Credits & Attribution */}
        <Route path="/credits" element={<Credits />} />

        {/* Centralized Image System Admin Dashboard */}
        <Route path="/admin/images" element={<AdminImages />} />

        {/* Fallback */}
        <Route path="*" element={<Home />} />
      </Routes>
      <Footer />
    </>
  );
}
