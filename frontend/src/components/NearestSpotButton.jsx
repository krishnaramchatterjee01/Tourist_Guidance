import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getTouristPlaces } from '../services/api';
import { locateSpot } from '../utils/nearestSpot';

const OVERALL_TIMEOUT_MS = 30000;
const STATUS_DISMISS_MS = 6500;

export default function NearestSpotButton({
  onStart,
  geoProvider,
  placeLoader = getTouristPlaces
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const activeControllerRef = useRef(null);
  const requestIdRef = useRef(0);
  const startPathnameRef = useRef(location.pathname);
  const ownNavigatedPathRef = useRef(null);
  const mountedRef = useRef(true);
  const overallTimerRef = useRef(null);
  const dismissTimerRef = useRef(null);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const clearOverallTimer = () => {
    if (overallTimerRef.current !== null) {
      clearTimeout(overallTimerRef.current);
      overallTimerRef.current = null;
    }
  };

  const clearDismissTimer = () => {
    if (dismissTimerRef.current !== null) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  };

  // Cleanup active request & timers on unmount without breaking focus elsewhere
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      clearOverallTimer();
      clearDismissTimer();
      if (activeControllerRef.current) {
        activeControllerRef.current.abort();
        activeControllerRef.current = null;
      }
    };
  }, []);

  // Cancel obsolete lookup only on genuine external pathname exit;
  // query-string (?...) and hash (#...) updates keep active lookups intact.
  useEffect(() => {
    const activeController = activeControllerRef.current;
    if (
      activeController &&
      location.pathname !== startPathnameRef.current &&
      location.pathname !== ownNavigatedPathRef.current
    ) {
      requestIdRef.current += 1;
      clearOverallTimer();
      clearDismissTimer();
      activeController.abort();
      activeControllerRef.current = null;
      setBusy(false);
      setMessage('');
    }
    if (ownNavigatedPathRef.current && location.pathname === ownNavigatedPathRef.current) {
      ownNavigatedPathRef.current = null;
    }
  }, [location.pathname]);

  // Auto-dismiss finished feedback messages cleanly
  useEffect(() => {
    clearDismissTimer();
    if (!message || busy) return undefined;
    dismissTimerRef.current = setTimeout(() => {
      dismissTimerRef.current = null;
      if (mountedRef.current) {
        setMessage('');
      }
    }, STATUS_DISMISS_MS);
    return clearDismissTimer;
  }, [message, busy]);

  async function findSpot() {
    if (activeControllerRef.current) return;
    if (typeof onStart === 'function') onStart();

    clearDismissTimer();
    clearOverallTimer();

    const controller = new AbortController();
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    activeControllerRef.current = controller;
    startPathnameRef.current = location.pathname;
    ownNavigatedPathRef.current = null;

    setBusy(true);
    setMessage('Finding the nearest tourist spot…');

    overallTimerRef.current = setTimeout(() => {
      overallTimerRef.current = null;
      if (requestIdRef.current !== requestId) return;
      requestIdRef.current += 1;
      controller.abort();
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      if (mountedRef.current) {
        setBusy(false);
        setMessage('Search timed out. Tap the arrow to retry.');
      }
    }, OVERALL_TIMEOUT_MS);

    try {
      const geo =
        geoProvider !== undefined
          ? geoProvider
          : (typeof navigator !== 'undefined' ? navigator.geolocation : null);
      const result = await locateSpot(geo, placeLoader, controller.signal);
      if (!mountedRef.current || controller.signal.aborted || requestIdRef.current !== requestId) {
        return;
      }
      setMessage(result.error || '');
      if (result.path) {
        ownNavigatedPathRef.current = result.path;
        navigate(result.path);
      }
    } catch (error) {
      if (!mountedRef.current || error?.name === 'AbortError' || controller.signal.aborted || requestIdRef.current !== requestId) {
        return;
      }
      setMessage('Could not load tourist spots. Please try again.');
    } finally {
      clearOverallTimer();
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
        if (mountedRef.current) {
          setBusy(false);
        }
      }
    }
  }

  return (
    <span className="nearest-spot-wrapper">
      <button
        type="button"
        id="nearest-spot-btn"
        className="nearest-spot-toggle"
        onClick={findSpot}
        aria-busy={busy}
        aria-disabled={busy}
        title="Find nearest tourist spot"
        aria-label="Find nearest tourist spot"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polygon points="3 11 22 2 13 21 11 13 3 11" />
        </svg>
      </button>
      <span
        className={`nearest-spot-status${message ? ' is-visible' : ''}`}
        role="status"
        aria-live="polite"
      >
        {message}
      </span>
    </span>
  );
}
