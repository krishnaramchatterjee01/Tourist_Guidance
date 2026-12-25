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

export const MAX_WHEEL_SPEED_FACTOR = 1.95;
export const VELOCITY_IDLE_RESET_MS = 260;
export const VELOCITY_MIN_DT_MS = 16;
export const DISTINCT_NOTCH_MIN_GAP_MS = 38;
export const RETARGET_MIN_GAP_MS = 46;
export const BURST_MAX_HOLD_MS = 85;
export const BURST_CHAIN_MIN_HOLD_MS = 72;
export const BURST_CHAIN_DELTA_THRESHOLD_PX = 340;

export function clampScroll(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Normalizes DOM wheel deltaY across pixel, line, and page modes and clamps extreme spikes.
 */
export function normalizeWheelDeltaY({ deltaY = 0, deltaMode = 0, vh = 900 } = {}) {
  const safeY = Number.isFinite(Number(deltaY)) ? Number(deltaY) : 0;
  if (safeY === 0) return 0;
  let px = safeY;
  if (deltaMode === 1) {
    px = safeY * 34;
  } else if (deltaMode === 2) {
    px = safeY * Math.max(480, Math.round((Number(vh) || 900) * 0.85));
  }
  return clampScroll(px, -600, 600);
}

/**
 * Tracks bounded directional wheel notch cadence and amplitude to scale scroll
 * responsiveness symmetrically for intentional rapid/strong input in both directions.
 */
export function createWheelVelocityTracker() {
  let lastEventT = 0;
  let lastAcceptedT = 0;
  let lastDirection = 0;
  let emaRatePxPerSec = 0;
  let speedFactor = 1;
  let unacceptedBurstDeltaPx = 0;

  const reset = () => {
    lastEventT = 0;
    lastAcceptedT = 0;
    lastDirection = 0;
    emaRatePxPerSec = 0;
    speedFactor = 1;
    unacceptedBurstDeltaPx = 0;
  };

  const evaluate = ({ deltaPx = 0, direction = 0, now = 0 } = {}) => {
    const absDelta = Math.abs(Number(deltaPx) || 0);
    const dir = direction > 0 ? 1 : direction < 0 ? -1 : 0;
    const safeNow = Number.isFinite(Number(now)) ? Number(now) : 0;

    if (absDelta < 0.5 || dir === 0 || safeNow <= 0) {
      return {
        shouldAcceptStep: false,
        isSameBurstEcho: false,
        speedFactor: 1,
        emaRatePxPerSec: 0
      };
    }

    if (lastDirection !== 0 && dir !== lastDirection) {
      reset();
    }

    const dtEvent = lastEventT > 0 ? safeNow - lastEventT : Infinity;
    const dtAccepted = lastAcceptedT > 0 ? safeNow - lastAcceptedT : Infinity;

    if (dtEvent > VELOCITY_IDLE_RESET_MS) {
      emaRatePxPerSec = 0;
      unacceptedBurstDeltaPx = 0;
    } else if (dtEvent >= 0) {
      const clampedDt = Math.max(VELOCITY_MIN_DT_MS, dtEvent);
      const instantRate = clampScroll((absDelta / clampedDt) * 1000, 0, 6000);
      emaRatePxPerSec =
        emaRatePxPerSec > 0 ? 0.45 * emaRatePxPerSec + 0.55 * instantRate : instantRate;
    }

    const ampNorm = clampScroll((absDelta - 175) / 165, 0, 1);
    const rateNorm = clampScroll((emaRatePxPerSec - 500) / 1900, 0, 1);
    speedFactor = Number(
      clampScroll(
        Math.max(1 + 0.6 * ampNorm, 1 + 0.9 * rateNorm),
        1,
        MAX_WHEEL_SPEED_FACTOR
      ).toFixed(3)
    );

    const accumulatedDelta = unacceptedBurstDeltaPx + absDelta;
    const sustainedRapidChain =
      dtAccepted >= BURST_CHAIN_MIN_HOLD_MS && accumulatedDelta >= BURST_CHAIN_DELTA_THRESHOLD_PX;
    const isSameBurstEcho =
      dtEvent < DISTINCT_NOTCH_MIN_GAP_MS && dtAccepted < BURST_MAX_HOLD_MS && !sustainedRapidChain;
    const shouldAcceptStep =
      lastAcceptedT === 0 ||
      dtAccepted >= BURST_MAX_HOLD_MS ||
      sustainedRapidChain ||
      (dtEvent >= DISTINCT_NOTCH_MIN_GAP_MS && dtAccepted >= RETARGET_MIN_GAP_MS);

    lastDirection = dir;
    lastEventT = safeNow;
    if (shouldAcceptStep) {
      lastAcceptedT = safeNow;
      unacceptedBurstDeltaPx = 0;
    } else {
      unacceptedBurstDeltaPx = accumulatedDelta;
    }

    return {
      shouldAcceptStep,
      isSameBurstEcho,
      speedFactor,
      emaRatePxPerSec: Math.round(emaRatePxPerSec)
    };
  };

  return {
    evaluate,
    reset,
    getSnapshot: () => ({
      lastEventT,
      lastAcceptedT,
      lastDirection,
      emaRatePxPerSec: Math.round(emaRatePxPerSec),
      speedFactor,
      unacceptedBurstDeltaPx
    })
  };
}

/**
 * Checks whether a wheel event originated inside an explicitly excluded overlay,
 * input, or independently scrollable vertical container.
 */
export function isWheelPreventedByNode(event) {
  if (!event) return false;
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  for (let i = 0; i < path.length; i += 1) {
    const node = path[i];
    if (
      !node ||
      (typeof window !== 'undefined' && node === window) ||
      (typeof document !== 'undefined' &&
        (node === document || node === document.documentElement))
    ) {
      continue;
    }
    if (shouldPreventLenisScroll(node)) return true;
    if (typeof node.hasAttribute === 'function' && node.hasAttribute('data-lenis-prevent-wheel')) {
      return true;
    }
    if (
      typeof document !== 'undefined' &&
      node.tagName === 'INPUT' &&
      node.type === 'number' &&
      document.activeElement === node
    ) {
      return true;
    }
  }
  let node = event.target;
  const deltaY = Number(event.deltaY) || 0;
  while (
    node &&
    typeof document !== 'undefined' &&
    node !== document.body &&
    node !== document.documentElement
  ) {
    if (node.nodeType === 1) {
      if (
        shouldPreventLenisScroll(node) ||
        (typeof node.hasAttribute === 'function' && node.hasAttribute('data-lenis-prevent-wheel'))
      ) {
        return true;
      }
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const oy = window.getComputedStyle(node)?.overflowY;
        if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
          if (node.scrollHeight > node.clientHeight + 1) {
            const canDown = deltaY > 0 && Math.ceil(node.scrollTop + node.clientHeight) < node.scrollHeight;
            const canUp = deltaY < 0 && node.scrollTop > 0;
            if (canDown || canUp) return true;
          }
        }
      }
    }
    node = node.parentNode;
  }
  return false;
}

/**
 * Computes symmetric velocity-adaptive delta scaling and lerp damping for
 * non-Home continuous wheel routes using already-normalized Lenis virtualScroll
 * deltas (avoiding double deltaMode normalization). Preserves normal/slow ticks
 * and continuous trackpad streams at Lenis defaults.
 */
export function evaluateContinuousWheelAdaptation({
  deltaX = 0,
  deltaY = 0,
  rawDeltaMode = 0,
  rawDeltaY = 0,
  now = 0,
  tracker,
  recentSmallStreamUntil = 0
} = {}) {
  const absX = Math.abs(Number(deltaX) || 0);
  const absY = Math.abs(Number(deltaY) || 0);
  const dir = deltaY > 0 ? 1 : deltaY < 0 ? -1 : 0;

  if (absY < 0.5 || dir === 0 || absX > absY) {
    return {
      action: 'passthrough',
      direction: 0,
      speedFactor: 1,
      adjustedDeltaY: deltaY,
      adaptiveLerp: LENIS_TRIAL_OPTIONS.lerp,
      nextSmallStreamUntil: recentSmallStreamUntil
    };
  }

  const isLineMode = rawDeltaMode === 1 && Math.abs(Number(rawDeltaY) || 0) >= 1;
  const inSmallStream = now > 0 && now <= recentSmallStreamUntil;
  const mostlyVertical = absX <= Math.max(4, absY * 0.15);
  const isDiscreteWheel = isLineMode || (absY >= 58 && mostlyVertical && !inSmallStream);

  if (!isDiscreteWheel) {
    if (tracker) tracker.reset();
    return {
      action: 'passthrough',
      direction: dir,
      speedFactor: 1,
      adjustedDeltaY: deltaY,
      adaptiveLerp: LENIS_TRIAL_OPTIONS.lerp,
      nextSmallStreamUntil: rawDeltaMode === 0 && absY < 58 ? now + 140 : recentSmallStreamUntil
    };
  }

  // Compensate Lenis's small 100/6 LINE_HEIGHT scaling to comparable pixel magnitude when measuring velocity
  const measurePx = isLineMode ? clampScroll(Math.abs(Number(rawDeltaY)) * 34, 48, 600) : clampScroll(absY, 0, 600);
  const vel = tracker
    ? tracker.evaluate({ deltaPx: measurePx, direction: dir, now })
    : { speedFactor: 1 };

  if (vel.speedFactor <= 1.05) {
    return {
      action: 'passthrough',
      direction: dir,
      speedFactor: vel.speedFactor,
      adjustedDeltaY: deltaY,
      adaptiveLerp: LENIS_TRIAL_OPTIONS.lerp,
      nextSmallStreamUntil: 0
    };
  }

  const deltaBoost = 1 + (vel.speedFactor - 1) * 0.72;
  const baseDelta = isLineMode ? dir * Math.max(absY, measurePx) : deltaY;
  const adjustedDeltaY = clampScroll(Math.round(baseDelta * deltaBoost), -720, 720);
  const adaptiveLerp = Number(
    clampScroll(0.16 + (vel.speedFactor - 1) * 0.14, 0.16, 0.29).toFixed(3)
  );

  return {
    action: 'boost',
    direction: dir,
    speedFactor: vel.speedFactor,
    adjustedDeltaY,
    adaptiveLerp,
    nextSmallStreamUntil: 0
  };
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
  let blurHandler = null;
  let visibilityHandler = null;
  let destroyed = false;
  const continuousVelocityTracker = createWheelVelocityTracker();
  let recentSmallStreamUntil = 0;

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
    if (blurHandler && typeof window !== 'undefined') {
      window.removeEventListener('blur', blurHandler);
      blurHandler = null;
    }
    if (visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', visibilityHandler);
      visibilityHandler = null;
    }
    continuousVelocityTracker.reset();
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
              const allowed = activeVirtualScrollInterceptor(data);
              if (allowed === false) {
                continuousVelocityTracker.reset();
                recentSmallStreamUntil = 0;
                return false;
              }
            }
            const ev = data?.event;
            if (
              !lenis ||
              !ev ||
              ev.type !== 'wheel' ||
              lenis.isStopped ||
              lenis.isLocked ||
              ev.ctrlKey ||
              ev.metaKey ||
              ev.shiftKey ||
              ev.altKey ||
              isWheelPreventedByNode(ev)
            ) {
              return true;
            }
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            const adapt = evaluateContinuousWheelAdaptation({
              deltaX: data.deltaX,
              deltaY: data.deltaY,
              rawDeltaMode: ev.deltaMode || 0,
              rawDeltaY: ev.deltaY,
              now,
              tracker: continuousVelocityTracker,
              recentSmallStreamUntil
            });
            recentSmallStreamUntil = adapt.nextSmallStreamUntil;
            if (adapt.action !== 'boost') {
              return true;
            }
            if (typeof window !== 'undefined' && typeof document !== 'undefined') {
              const domLimit = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
              if (adapt.direction > 0 && domLimit > (lenis.limit || 0) + 2 && typeof lenis.resize === 'function') {
                lenis.resize();
              }
            }
            const sameDir = Math.sign((lenis.targetScroll ?? lenis.animatedScroll) - lenis.animatedScroll) === adapt.direction;
            const anchor = sameDir ? (lenis.targetScroll ?? lenis.animatedScroll) : lenis.animatedScroll;
            const maxLim = Math.max(0, lenis.limit || 0);
            const nextTarget = clampScroll(anchor + adapt.adjustedDeltaY, 0, maxLim);
            if (ev.cancelable) ev.preventDefault();
            lenis.scrollTo(nextTarget, {
              programmatic: false,
              lerp: adapt.adaptiveLerp
            });
            return false;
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
        continuousVelocityTracker.reset();
        if (locked) {
          lenis.stop();
        } else {
          lenis.start();
        }
      });
    }

    if (typeof registerSync === 'function') {
      offSync = registerSync(() => {
        continuousVelocityTracker.reset();
        recentSmallStreamUntil = 0;
        if (lenis) {
          if (typeof lenis.resize === 'function') {
            lenis.resize();
          }
          if (typeof lenis.reset === 'function') {
            lenis.reset();
          }
        }
      });
    }

    if (typeof window !== 'undefined') {
      blurHandler = () => {
        continuousVelocityTracker.reset();
        recentSmallStreamUntil = 0;
      };
      window.addEventListener('blur', blurHandler);
    }
    if (typeof document !== 'undefined') {
      visibilityHandler = () => {
        continuousVelocityTracker.reset();
        recentSmallStreamUntil = 0;
      };
      document.addEventListener('visibilitychange', visibilityHandler);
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
