/**
 * Centralized public route scroll policy, history POP restoration helpers,
 * focus management, and reference-counted viewport scroll locking.
 * Pure helpers work safely in Node tests without a DOM; DOM helpers guard
 * window/document access cleanly.
 */

import { normalizeSlug } from './districtPlaces.js';

function safeDecode(segment) {
  if (!segment) return '';
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Derives the logical page identity from pathname + search, treating legacy
 * query-routed states/districts as distinct pages while keeping same-list
 * category/search filter parameters on DistrictPlaces within the same page.
 */
export function getLogicalPageKey(pathname = '/', search = '') {
  const rawPath = (pathname || '/').trim();
  const normalizedPath =
    rawPath.length > 1 ? rawPath.replace(/\/+$/, '').toLowerCase() : '/';
  const params = new URLSearchParams(search || '');

  if (normalizedPath === '/' || normalizedPath === '/index.html') {
    return 'home';
  }
  if (normalizedPath === '/discover') {
    return 'discover';
  }
  if (normalizedPath === '/explore' || normalizedPath === '/explore.html') {
    return 'explore';
  }
  if (normalizedPath === '/explore/perfect-match') {
    return 'perfect-match';
  }
  if (normalizedPath === '/explore/hidden-gems') {
    return 'hidden-gems';
  }
  if (normalizedPath === '/explore/travel-passport') {
    return 'travel-passport';
  }
  if (normalizedPath === '/states' || normalizedPath === '/states.html') {
    return 'states';
  }
  if (normalizedPath === '/top-places' || normalizedPath === '/top-places.html') {
    return 'top-places';
  }
  if (normalizedPath === '/coming-soon' || normalizedPath === '/coming-soon.html') {
    const title = (params.get('title') || '').trim().toLowerCase();
    return `coming-soon:${title}`;
  }
  if (normalizedPath === '/credits') {
    return 'credits';
  }
  if (normalizedPath === '/admin/images') {
    return 'admin-images';
  }
  if (normalizedPath === '/west-bengal.html') {
    const state = normalizeSlug(params.get('state'), 'west-bengal');
    return `state-directory:${state}`;
  }

  const stateMatch = normalizedPath.match(/^\/states?\/([^/]+)$/);
  if (stateMatch) {
    return `state-directory:${normalizeSlug(safeDecode(stateMatch[1]), 'west-bengal')}`;
  }

  if (normalizedPath === '/district.html') {
    const state = normalizeSlug(params.get('state'), 'west-bengal');
    const district = normalizeSlug(params.get('name') || params.get('district'), 'darjeeling');
    return `district-landing:${state}:${district}`;
  }

  const legacyDistMatch = normalizedPath.match(/^\/district\/([^/]+)$/);
  if (legacyDistMatch) {
    const state = normalizeSlug(params.get('state'), 'west-bengal');
    const district = normalizeSlug(safeDecode(legacyDistMatch[1]), 'darjeeling');
    return `district-landing:${state}:${district}`;
  }

  const distLandingMatch = normalizedPath.match(/^\/states?\/([^/]+)\/([^/]+)$/);
  if (distLandingMatch) {
    const state = normalizeSlug(safeDecode(distLandingMatch[1]), 'west-bengal');
    const district = normalizeSlug(safeDecode(distLandingMatch[2]), 'darjeeling');
    return `district-landing:${state}:${district}`;
  }

  const legacyPlacesMatch = normalizedPath.match(/^\/district\/([^/]+)\/places$/);
  if (legacyPlacesMatch) {
    const state = normalizeSlug(params.get('state'), 'west-bengal');
    const district = normalizeSlug(safeDecode(legacyPlacesMatch[1]), 'purulia');
    return `district-places:${state}:${district}`;
  }

  const distPlacesMatch = normalizedPath.match(/^\/states?\/([^/]+)\/([^/]+)\/places$/);
  if (distPlacesMatch) {
    const state = normalizeSlug(safeDecode(distPlacesMatch[1]), 'west-bengal');
    const district = normalizeSlug(safeDecode(distPlacesMatch[2]), 'purulia');
    return `district-places:${state}:${district}`;
  }

  const legacySpotMatch = normalizedPath.match(/^\/district\/([^/]+)\/places\/([^/]+)$/);
  if (legacySpotMatch) {
    const state = normalizeSlug(params.get('state'), '');
    const district = normalizeSlug(safeDecode(legacySpotMatch[1]), '');
    const spot = normalizeSlug(safeDecode(legacySpotMatch[2]), '');
    return `spot-detail:${state}:${district}:${spot}`;
  }

  const distSpotMatch = normalizedPath.match(/^\/states?\/([^/]+)\/([^/]+)\/places\/([^/]+)$/);
  if (distSpotMatch) {
    const state = normalizeSlug(safeDecode(distSpotMatch[1]), '');
    const district = normalizeSlug(safeDecode(distSpotMatch[2]), '');
    const spot = normalizeSlug(safeDecode(distSpotMatch[3]), '');
    return `spot-detail:${state}:${district}:${spot}`;
  }

  const rootSpotMatch = normalizedPath.match(/^\/places\/([^/]+)$/);
  if (rootSpotMatch) {
    return `spot-detail:::${normalizeSlug(safeDecode(rootSpotMatch[1]), '')}`;
  }

  return `other:${normalizedPath}`;
}

/**
 * Classifies what scroll action should run for a router commit:
 * - 'restore': History POP back/forward with a saved scroll entry
 * - 'focus-search': Explicit #search anchor (initial load or PUSH/REPLACE, or POP without saved Y)
 * - 'anchor': Explicit non-#search hash anchor
 * - 'reset-top': Navigating to a different logical page
 * - 'preserve': Same logical page (e.g., category or search filter query update)
 * - 'none': Initial document load without anchor (leave native scroll alone)
 */
export function classifyRouteScrollAction({
  prevEntry = null,
  nextEntry,
  navigationType = 'PUSH',
  hasSavedPosition = false
}) {
  const hash = nextEntry?.hash || '';

  if (!prevEntry) {
    if (hash === '#search') return 'focus-search';
    if (hash) return 'anchor';
    return 'none';
  }

  if (navigationType === 'POP') {
    if (hasSavedPosition) return 'restore';
    if (hash === '#search') return 'focus-search';
    if (hash) return 'anchor';
    return 'none';
  }

  if (hash === '#search') return 'focus-search';
  if (hash) return 'anchor';

  if (prevEntry.logicalPageKey !== nextEntry.logicalPageKey) {
    return 'reset-top';
  }

  return 'preserve';
}

/**
 * In-memory bounded scroll position store keyed by history entry key
 * (React Router location.key), so repeated URLs retain distinct positions.
 */
export function createScrollPositionStore({ maxEntries = 50 } = {}) {
  const positions = new Map();

  return {
    get(key) {
      if (!key) return null;
      return positions.get(key) || null;
    },
    has(key) {
      return Boolean(key && positions.has(key));
    },
    set(key, pos) {
      if (!key || !pos) return;
      const x = Math.max(0, Math.round(Number(pos.x) || 0));
      const y = Math.max(0, Math.round(Number(pos.y) || 0));
      if (positions.has(key)) {
        positions.delete(key);
      }
      positions.set(key, { x, y });
      while (positions.size > maxEntries) {
        const oldest = positions.keys().next().value;
        positions.delete(oldest);
      }
    },
    size() {
      return positions.size;
    },
    clear() {
      positions.clear();
    }
  };
}

/**
 * Reference-counted viewport scroll lock shared across Navbar mobile menu,
 * DestinationModal, and AttractionModal. Measures scrollbar width dynamically
 * before applying compensation and restores exact prior styles on final release.
 */
export function createScrollLockManager(doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null) {
  const owners = new Set();
  const listeners = new Set();
  let snapshot = null;

  const isLocked = () => owners.size > 0;

  const notify = (locked) => {
    for (const listener of Array.from(listeners)) {
      listener(locked);
    }
  };

  const acquire = (ownerId) => {
    if (!ownerId || !doc || !win) return false;
    if (owners.has(ownerId)) return true;

    const wasUnlocked = owners.size === 0;
    if (wasUnlocked) {
      const rootEl = doc.documentElement;
      const bodyEl = doc.body;
      const scrollbarWidth = Math.max(0, win.innerWidth - rootEl.clientWidth);
      const computedPaddingRight = bodyEl
        ? parseFloat(win.getComputedStyle(bodyEl).paddingRight) || 0
        : 0;

      snapshot = {
        htmlOverflow: rootEl.style.overflow,
        bodyOverflow: bodyEl ? bodyEl.style.overflow : '',
        bodyPaddingRight: bodyEl ? bodyEl.style.paddingRight : '',
        cssVarPrev: rootEl.style.getPropertyValue('--scroll-lock-compensation'),
        scrollbarWidth
      };

      rootEl.style.overflow = 'hidden';
      if (bodyEl) {
        bodyEl.style.overflow = 'hidden';
        if (scrollbarWidth > 0) {
          bodyEl.style.paddingRight = `${computedPaddingRight + scrollbarWidth}px`;
          rootEl.style.setProperty('--scroll-lock-compensation', `${scrollbarWidth}px`);
        }
      }
    }

    owners.add(ownerId);
    if (wasUnlocked) {
      notify(true);
    }
    return true;
  };

  const release = (ownerId) => {
    if (!ownerId || !owners.has(ownerId)) return false;
    owners.delete(ownerId);

    const becameUnlocked = owners.size === 0;
    if (becameUnlocked && doc && snapshot) {
      const rootEl = doc.documentElement;
      const bodyEl = doc.body;
      rootEl.style.overflow = snapshot.htmlOverflow;
      if (bodyEl) {
        bodyEl.style.overflow = snapshot.bodyOverflow;
        bodyEl.style.paddingRight = snapshot.bodyPaddingRight;
      }
      if (snapshot.cssVarPrev) {
        rootEl.style.setProperty('--scroll-lock-compensation', snapshot.cssVarPrev);
      } else {
        rootEl.style.removeProperty('--scroll-lock-compensation');
      }
      snapshot = null;
    }
    if (becameUnlocked) {
      notify(false);
    }
    return true;
  };

  const subscribe = (listener) => {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    listener(isLocked());
    return () => {
      listeners.delete(listener);
    };
  };

  const activeOwners = () => Array.from(owners);

  return { acquire, release, isLocked, subscribe, activeOwners };
}

const sharedScrollLock = createScrollLockManager();

export function acquireScrollLock(ownerId) {
  return sharedScrollLock.acquire(ownerId);
}

export function releaseScrollLock(ownerId) {
  return sharedScrollLock.release(ownerId);
}

export function subscribeScrollLock(listener) {
  return sharedScrollLock.subscribe(listener);
}

export function isScrollLocked() {
  return sharedScrollLock.isLocked();
}

const smoothScrollSyncHandlers = new Set();

/**
 * Registers an external smooth-scroll controller reset hook so router resets,
 * POP restoration, and focus reveals stop stale inertia and re-sync to native scroll.
 */
export function registerSmoothScrollSync(handler) {
  if (typeof handler !== 'function') return () => {};
  smoothScrollSyncHandlers.add(handler);
  return () => {
    smoothScrollSyncHandlers.delete(handler);
  };
}

export function syncSmoothScrollPosition() {
  for (const handler of Array.from(smoothScrollSyncHandlers)) {
    handler();
  }
}

/**
 * Coordinates global Escape key handling and focus restoration across
 * stacked overlays (Navbar mobile menu, DestinationModal, AttractionModal)
 * using explicit z-index priority and LIFO tie-breaking so Escape dismisses
 * only the single topmost overlay.
 */
export function createOverlayEscapeManager(win = typeof window !== 'undefined' ? window : null) {
  const overlays = new Map();
  let nextOrder = 0;

  const pickTopmost = () => {
    let best = null;
    for (const entry of overlays.values()) {
      if (
        !best ||
        entry.priority > best.priority ||
        (entry.priority === best.priority && entry.order > best.order)
      ) {
        best = entry;
      }
    }
    return best;
  };

  const onKeyDown = (e) => {
    if (e.key !== 'Escape' || overlays.size === 0) return;
    const topmost = pickTopmost();
    if (!topmost || typeof topmost.onEscape !== 'function') return;
    e.preventDefault();
    topmost.onEscape(e);
  };

  const register = (id, { priority = 0, onEscape, restoreFocus } = {}) => {
    if (!id) return false;
    const hadNone = overlays.size === 0;
    overlays.set(id, {
      id,
      priority: Number(priority) || 0,
      order: ++nextOrder,
      onEscape,
      restoreFocus
    });
    if (hadNone && win) {
      win.addEventListener('keydown', onKeyDown, true);
    }
    return true;
  };

  const unregister = (id) => {
    if (!id || !overlays.has(id)) return pickTopmost();
    overlays.delete(id);
    if (overlays.size === 0 && win) {
      win.removeEventListener('keydown', onKeyDown, true);
    }
    return pickTopmost();
  };

  const getTopmostId = () => pickTopmost()?.id || null;
  const activeIds = () => Array.from(overlays.keys());

  return { register, unregister, getTopmostId, activeIds };
}

const sharedOverlayStack = createOverlayEscapeManager();

export function registerOverlayEscape(id, options) {
  return sharedOverlayStack.register(id, options);
}

export function unregisterOverlayEscape(id) {
  return sharedOverlayStack.unregister(id);
}

export function getTopmostOverlayId() {
  return sharedOverlayStack.getTopmostId();
}

/**
 * Scrolls to #search-input cleanly and focuses it with preventScroll: true so
 * focus never causes a second browser jump. Returns a cancel function that
 * aborts pending work if the user navigates away or moves focus elsewhere.
 */
export function scheduleSearchFocus({ maxAttempts = 20, onComplete } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let cancelled = false;
  let rafId = null;
  let attempts = 0;

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    window.removeEventListener('pointerdown', cancel, true);
    window.removeEventListener('keydown', onKeyDown, true);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Tab' || e.key === 'Escape') {
      cancel();
    }
  };

  window.addEventListener('pointerdown', cancel, true);
  window.addEventListener('keydown', onKeyDown, true);

  const attempt = () => {
    if (cancelled) return;
    attempts += 1;
    const el = document.getElementById('search-input');
    if (el) {
      const reduced = prefersReducedMotion();
      const rect = el.getBoundingClientRect();
      const isComfortablyVisible = rect.top >= 88 && rect.bottom <= window.innerHeight - 24;
      if (!isComfortablyVisible) {
        syncSmoothScrollPosition();
        el.scrollIntoView({
          behavior: reduced ? 'auto' : 'smooth',
          block: 'center'
        });
      }
      el.focus({ preventScroll: true });
      cancel();
      if (onComplete) onComplete(true);
      return;
    }
    if (attempts < maxAttempts) {
      rafId = window.requestAnimationFrame(attempt);
    } else {
      cancel();
      if (onComplete) onComplete(false);
    }
  };

  rafId = window.requestAnimationFrame(attempt);
  return cancel;
}

export function isRouteLoadingInDom(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || typeof doc.querySelector !== 'function') return false;
  return Boolean(doc.querySelector('[data-route-loading="true"]'));
}

/**
 * Restores a saved scroll position for a POP history entry, waiting via
 * ResizeObserver + active route loading readiness until asynchronous page
 * content grows tall enough to reach target.y. Stops immediately on user
 * input, new navigation, or unmount.
 */
export function scheduleScrollRestoration(
  target,
  { maxWaitMs = 2500, maxLoadingWaitMs = 10000, onSettled } = {}
) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !target) {
    return () => {};
  }

  const targetX = Math.max(0, Number(target.x) || 0);
  const targetY = Math.max(0, Number(target.y) || 0);

  if (targetY === 0 && targetX === 0) {
    syncSmoothScrollPosition();
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    syncSmoothScrollPosition();
    if (onSettled) onSettled(true);
    return () => {};
  }

  let finished = false;
  let postLoadTimerId = null;
  let loadingCapTimerId = null;
  let ro = null;
  let mo = null;

  const stop = (restored = false, notify = true) => {
    if (finished) return;
    finished = true;
    if (postLoadTimerId !== null) {
      window.clearTimeout(postLoadTimerId);
      postLoadTimerId = null;
    }
    if (loadingCapTimerId !== null) {
      window.clearTimeout(loadingCapTimerId);
      loadingCapTimerId = null;
    }
    if (ro) {
      ro.disconnect();
      ro = null;
    }
    if (mo) {
      mo.disconnect();
      mo = null;
    }
    window.removeEventListener('wheel', onUserInterrupt, true);
    window.removeEventListener('touchstart', onUserInterrupt, true);
    window.removeEventListener('pointerdown', onUserInterrupt, true);
    window.removeEventListener('keydown', onKeyInterrupt, true);
    if (notify && onSettled) onSettled(restored);
  };

  const onUserInterrupt = () => stop(false, true);
  const onKeyInterrupt = (e) => {
    if (
      e.key === 'ArrowDown' ||
      e.key === 'ArrowUp' ||
      e.key === 'PageDown' ||
      e.key === 'PageUp' ||
      e.key === 'Home' ||
      e.key === 'End' ||
      e.key === ' '
    ) {
      stop(false, true);
    }
  };

  const ensurePostLoadDeadline = () => {
    if (finished || postLoadTimerId !== null) return;
    postLoadTimerId = window.setTimeout(() => {
      tryRestore(true);
    }, Math.max(0, Number(maxWaitMs) || 0));
  };

  const tryRestore = (allowPartial = false) => {
    if (finished) return;
    const routeLoading = isRouteLoadingInDom(document);
    if (!routeLoading) {
      ensurePostLoadDeadline();
    }
    if (routeLoading && !allowPartial) {
      return;
    }

    const root = document.documentElement;
    const maxScrollY = Math.max(0, root.scrollHeight - window.innerHeight);

    if (maxScrollY >= targetY) {
      syncSmoothScrollPosition();
      window.scrollTo({ left: targetX, top: targetY, behavior: 'instant' });
      syncSmoothScrollPosition();
      stop(true, true);
      return;
    }

    if (allowPartial) {
      if (maxScrollY > 0) {
        syncSmoothScrollPosition();
        window.scrollTo({ left: targetX, top: maxScrollY, behavior: 'instant' });
        syncSmoothScrollPosition();
      }
      stop(false, true);
    }
  };

  window.addEventListener('wheel', onUserInterrupt, { passive: true, capture: true });
  window.addEventListener('touchstart', onUserInterrupt, { passive: true, capture: true });
  window.addEventListener('pointerdown', onUserInterrupt, { passive: true, capture: true });
  window.addEventListener('keydown', onKeyInterrupt, { passive: true, capture: true });

  // Attempt immediately, then observe async DOM expansion & loading completion
  tryRestore(false);

  if (!finished) {
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        tryRestore(false);
      });
      ro.observe(document.documentElement);
      if (document.body) ro.observe(document.body);
    }

    if (typeof MutationObserver !== 'undefined' && document.body && typeof Node !== 'undefined' && document.body instanceof Node) {
      mo = new MutationObserver(() => {
        tryRestore(false);
      });
      mo.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-route-loading']
      });
    }

    if (isRouteLoadingInDom(document)) {
      const capMs = Math.max(Math.max(0, Number(maxWaitMs) || 0), Number(maxLoadingWaitMs) || 10000);
      loadingCapTimerId = window.setTimeout(() => {
        tryRestore(true);
      }, capMs);
    } else {
      ensurePostLoadDeadline();
    }
  }

  return () => stop(false, false);
}
