import { useEffect, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  subscribeScrollLock,
  registerSmoothScrollSync
} from '../utils/scrollPolicy';
import {
  evaluateSmoothScrollEligibility,
  createSmoothScrollController
} from '../utils/smoothScroll';

gsap.registerPlugin(ScrollTrigger);

function getMediaQueryList(query) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  return window.matchMedia(query);
}

/**
 * Single root-owned smooth wheel scroll lifecycle hook.
 * Dynamically enables desktop wheel smoothing via Lenis + GSAP ticker on
 * eligible public routes when a fine pointer is active and reduced motion
 * is off, tearing down cleanly for /admin routes, media changes, and StrictMode.
 */
export function useSmoothScroll(pathname) {
  const [matchesReducedMotion, setMatchesReducedMotion] = useState(() => {
    const mq = getMediaQueryList('(prefers-reduced-motion: reduce)');
    return Boolean(mq && mq.matches);
  });

  const [matchesFinePointer, setMatchesFinePointer] = useState(() => {
    const mq = getMediaQueryList('(pointer: fine)');
    return Boolean(mq && mq.matches);
  });

  useEffect(() => {
    const reducedMq = getMediaQueryList('(prefers-reduced-motion: reduce)');
    const pointerMq = getMediaQueryList('(pointer: fine)');

    const onReducedChange = (e) => setMatchesReducedMotion(Boolean(e.matches));
    const onPointerChange = (e) => setMatchesFinePointer(Boolean(e.matches));

    if (reducedMq) {
      setMatchesReducedMotion(Boolean(reducedMq.matches));
      reducedMq.addEventListener('change', onReducedChange);
    }
    if (pointerMq) {
      setMatchesFinePointer(Boolean(pointerMq.matches));
      pointerMq.addEventListener('change', onPointerChange);
    }

    return () => {
      if (reducedMq) reducedMq.removeEventListener('change', onReducedChange);
      if (pointerMq) pointerMq.removeEventListener('change', onPointerChange);
    };
  }, []);

  const isEligible = evaluateSmoothScrollEligibility({
    pathname,
    matchesReducedMotion,
    matchesFinePointer
  });

  useEffect(() => {
    if (!isEligible || typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }

    const controller = createSmoothScrollController({
      gsapInstance: gsap,
      ScrollTriggerPlugin: ScrollTrigger,
      subscribeLock: subscribeScrollLock,
      registerSync: registerSmoothScrollSync
    });

    return () => {
      controller.destroy();
    };
  }, [isEligible]);

  return isEligible;
}
