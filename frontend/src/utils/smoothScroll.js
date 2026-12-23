import Lenis from 'lenis';

/**
 * Default desktop mouse-wheel smoothing trial options for lenis@1.3.32.
 * Uses lerp without mixing duration, drives RAF via GSAP ticker, leaves touch
 * scrolling native (syncTouch: false), and relies on explicit router sync
 * (reset()) plus targeted nested-container exclusions.
 */
export const LENIS_TRIAL_OPTIONS = Object.freeze({
  smoothWheel: true,
  syncTouch: false,
  autoRaf: false,
  anchors: false,
  wheelMultiplier: 1,
  lerp: 0.16,
  respectReducedMotion: true,
  stopInertiaOnNavigate: false,
  allowNestedScroll: false
});

export const LENIS_PREVENT_CLASSES = Object.freeze([
  'detail-modal-card',
  'attraction-modal',
  'autocomplete-dropdown',
  'search-suggestions',
  'district-autocomplete',
  'dl-autocomplete',
  'mobile-menu'
]);

/**
 * Checks whether the Vite build/dev flag keeps smooth scrolling enabled.
 * Enabled by default unless VITE_SMOOTH_SCROLL is explicitly 'false', '0', or 'off'.
 */
export function isSmoothScrollFlagEnabled(env) {
  const raw =
    env && typeof env === 'object'
      ? env.VITE_SMOOTH_SCROLL
      : typeof import.meta !== 'undefined'
        ? import.meta.env?.VITE_SMOOTH_SCROLL
        : undefined;
  if (raw === undefined || raw === null || raw === '') return true;
  const normalized = String(raw).trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0' && normalized !== 'off';
}

/**
 * Checks whether Phase 4 Home section scrolling and coordinated transitions are enabled.
 * Enabled by default unless VITE_HOME_SECTION_SCROLL is explicitly 'false', '0', or 'off'.
 */
export function isHomeSectionScrollFlagEnabled(env) {
  const raw =
    env && typeof env === 'object'
      ? env.VITE_HOME_SECTION_SCROLL
      : typeof import.meta !== 'undefined'
        ? import.meta.env?.VITE_HOME_SECTION_SCROLL
        : undefined;
  if (raw === undefined || raw === null || raw === '') return true;
  const normalized = String(raw).trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0' && normalized !== 'off';
}

/**
 * Excludes /admin and all nested /admin/* routes unconditionally.
 */
export function isAdminRoute(pathname = '/') {
  const normalized = String(pathname || '/').trim().toLowerCase();
  return normalized === '/admin' || normalized.startsWith('/admin/');
}

/**
 * Computes whether desktop wheel smoothing should be active right now.
 */
export function evaluateSmoothScrollEligibility({
  pathname = '/',
  env = typeof import.meta !== 'undefined' ? import.meta.env : undefined,
  matchesReducedMotion = false,
  matchesFinePointer = false
} = {}) {
  if (!isSmoothScrollFlagEnabled(env)) return false;
  if (isAdminRoute(pathname)) return false;
  if (matchesReducedMotion) return false;
  if (!matchesFinePointer) return false;
  return true;
}

/**
 * Targeted nested exclusion check for scrollable modals, dropdowns, and mobile overlays.
 */
export function shouldPreventLenisScroll(node) {
  if (!node || typeof node !== 'object') return false;
  if (typeof node.hasAttribute === 'function' && node.hasAttribute('data-lenis-prevent')) {
    return true;
  }
  const classList = node.classList;
  if (!classList || typeof classList.contains !== 'function') return false;
  for (let i = 0; i < LENIS_PREVENT_CLASSES.length; i += 1) {
    if (classList.contains(LENIS_PREVENT_CLASSES[i])) {
      return true;
    }
  }
  return false;
}

/**
 * Computes whether Phase 4 Home section scrolling (A) and idle boundary
 * alignment (B) are permitted right now. Respects VITE_HOME_SECTION_SCROLL,
 * VITE_SMOOTH_SCROLL=false native override, reduced motion, and route readiness.
 */
export function evaluateHomeSectionScrollEligibility({
  pathname = '/',
  env = typeof import.meta !== 'undefined' ? import.meta.env : undefined,
  matchesReducedMotion = false,
  matchesFinePointer = false,
  hasReadySections = false
} = {}) {
  const normalizedPath = String(pathname || '/').trim().toLowerCase();
  const isHomeRoute = normalizedPath === '/' || normalizedPath === '/index.html';
  const phase4Enabled =
    isHomeRoute &&
    isHomeSectionScrollFlagEnabled(env) &&
    isSmoothScrollFlagEnabled(env) &&
    !matchesReducedMotion &&
    Boolean(hasReadySections);

  return {
    isHomeRoute,
    phase4Enabled,
    allowStepA: phase4Enabled && Boolean(matchesFinePointer),
    allowIdleAlignB: phase4Enabled,
    allowCoordinatedRevealsC:
      isHomeRoute &&
      isHomeSectionScrollFlagEnabled(env) &&
      !matchesReducedMotion &&
      Boolean(hasReadySections)
  };
}

let activeVirtualScrollInterceptor = null;
let activeSmoothScrollController = null;
const controllerListeners = new Set();

/**
 * Registers the single active Home virtualScroll interceptor invoked by Lenis
 * before consuming wheel input. Returns an unsubscribe cleanup callback.
 */
export function registerVirtualScrollInterceptor(handler) {
  if (typeof handler !== 'function') return () => {};
  activeVirtualScrollInterceptor = handler;
  return () => {
    if (activeVirtualScrollInterceptor === handler) {
      activeVirtualScrollInterceptor = null;
    }
  };
}

export function getActiveSmoothScrollController() {
  return activeSmoothScrollController;
}

export function subscribeSmoothScrollController(listener) {
  if (typeof listener !== 'function') return () => {};
  controllerListeners.add(listener);
  listener(activeSmoothScrollController);
  return () => {
    controllerListeners.delete(listener);
  };
}

function setActiveSmoothScrollController(controller) {
  activeSmoothScrollController = controller || null;
  for (const listener of Array.from(controllerListeners)) {
    listener(activeSmoothScrollController);
  }
}

/**
 * Creates and coordinates a single Lenis instance driven by GSAP's ticker
 * and synchronized with ScrollTrigger, shared scroll locks, and router programmatic scrolls.
 */
export function createSmoothScrollController({
  LenisClass = Lenis,
  gsapInstance,
  ScrollTriggerPlugin,
  subscribeLock,
  registerSync,
  virtualScrollHandler,
  onControllerChange = setActiveSmoothScrollController,
  options = {}
} = {}) {
  let lenis = null;
  let offScroll = null;
  let offLock = null;
  let offSync = null;
  let tickHandler = null;
  let destroyed = false;

  const controller = {
    active: true,
    getInstance: () => lenis,
    reset: () => {
      if (lenis && typeof lenis.reset === 'function') {
        lenis.reset();
      }
    },
    destroy: () => destroy()
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;

    if (typeof onControllerChange === 'function') {
      onControllerChange(null, controller);
    }

    if (offSync) {
      offSync();
      offSync = null;
    }
    if (offLock) {
      offLock();
      offLock = null;
    }
    if (tickHandler && gsapInstance?.ticker?.remove) {
      gsapInstance.ticker.remove(tickHandler);
      tickHandler = null;
    }
    if (offScroll) {
      offScroll();
      offScroll = null;
    }
    if (lenis) {
      try {
        lenis.destroy();
      } catch {
        // Ignore teardown errors during fallback
      }
      lenis = null;
    }
  };

  try {
    const resolvedVirtualScroll =
      typeof virtualScrollHandler === 'function'
        ? virtualScrollHandler
        : (data) => {
            if (typeof activeVirtualScrollInterceptor === 'function') {
              return activeVirtualScrollInterceptor(data);
            }
            return true;
          };

    lenis = new LenisClass({
      ...LENIS_TRIAL_OPTIONS,
      prevent: shouldPreventLenisScroll,
      virtualScroll: resolvedVirtualScroll,
      ...options
    });

    if (ScrollTriggerPlugin && typeof ScrollTriggerPlugin.update === 'function') {
      const handleScroll = () => ScrollTriggerPlugin.update();
      offScroll = lenis.on('scroll', handleScroll);
    }

    if (gsapInstance?.ticker?.add) {
      tickHandler = (timeSeconds) => {
        if (lenis) {
          lenis.raf(timeSeconds * 1000);
        }
      };
      gsapInstance.ticker.add(tickHandler);
    }

    if (typeof subscribeLock === 'function') {
      offLock = subscribeLock((locked) => {
        if (!lenis) return;
        if (locked) {
          lenis.stop();
        } else {
          lenis.start();
        }
      });
    }

    if (typeof registerSync === 'function') {
      offSync = registerSync(() => {
        if (lenis && typeof lenis.reset === 'function') {
          lenis.reset();
        }
      });
    }

    if (typeof onControllerChange === 'function') {
      onControllerChange(controller);
    }

    return controller;
  } catch (err) {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('Lenis smooth scrolling disabled (falling back to native scroll):', err);
    }
    destroy();
    return {
      active: false,
      getInstance: () => null,
      reset: () => {},
      destroy: () => {}
    };
  }
}
