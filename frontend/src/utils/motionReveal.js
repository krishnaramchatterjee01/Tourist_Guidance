/**
 * Explore India — Centralized Phase 9 Motion Policy & Viewport Reveal Helpers
 * Pure utilities work in Node tests without a DOM; DOM observer safely guards
 * fail-safe visibility, bounded batch stagger, protected homepage exclusion,
 * and History POP scroll restoration compatibility.
 */

export const PROTECTED_HOMEPAGE_SECTION_IDS = Object.freeze(['attractions', 'top-places']);

export const CARD_MOTION_MATRIX = Object.freeze({
  'homepage-attractions': Object.freeze({
    id: 'homepage-attractions',
    interaction: 'existing-preserved',
    entrance: 'existing-preserved',
    depth: 'animation-14-shadow-only',
    revealType: null
  }),
  'homepage-top-places': Object.freeze({
    id: 'homepage-top-places',
    interaction: 'existing-preserved',
    entrance: 'existing-preserved',
    depth: 'animation-14-shadow-only',
    revealType: null
  }),
  'state-card': Object.freeze({
    id: 'state-card',
    interaction: 'animation-10',
    entrance: 'animation-12',
    depth: 'animation-14-moderate',
    revealType: 'stagger-up',
    staggerStepMs: 85,
    maxStaggerDelayMs: 340
  }),
  'ut-card': Object.freeze({
    id: 'ut-card',
    interaction: 'animation-10',
    entrance: 'animation-12',
    depth: 'animation-14-moderate',
    revealType: 'stagger-up',
    staggerStepMs: 85,
    maxStaggerDelayMs: 340
  }),
  'district-card': Object.freeze({
    id: 'district-card',
    interaction: 'animation-10',
    entrance: 'animation-12',
    depth: 'animation-14-moderate',
    revealType: 'stagger-up',
    staggerStepMs: 85,
    maxStaggerDelayMs: 340
  }),
  'destination-card': Object.freeze({
    id: 'destination-card',
    interaction: 'animation-10',
    entrance: 'animation-12',
    depth: 'animation-14-subtle',
    revealType: 'stagger-up',
    staggerStepMs: 70,
    maxStaggerDelayMs: 280
  }),
  'explore-card': Object.freeze({
    id: 'explore-card',
    interaction: 'animation-10',
    entrance: 'animation-13',
    depth: 'animation-14-premium',
    revealType: 'scale-reveal',
    staggerStepMs: 90,
    maxStaggerDelayMs: 360
  }),
  'top-places-card': Object.freeze({
    id: 'top-places-card',
    interaction: 'animation-10',
    entrance: 'animation-13',
    depth: 'animation-14-premium',
    revealType: 'scale-reveal',
    staggerStepMs: 90,
    maxStaggerDelayMs: 360
  }),
  'accommodation-card': Object.freeze({
    id: 'accommodation-card',
    interaction: 'animation-10',
    entrance: 'animation-11',
    depth: 'animation-14-subtle',
    revealType: 'fade-up',
    staggerStepMs: 75,
    maxStaggerDelayMs: 225
  }),
  'nearby-card': Object.freeze({
    id: 'nearby-card',
    interaction: 'animation-10',
    entrance: 'animation-11',
    depth: 'animation-14-subtle',
    revealType: 'fade-up',
    staggerStepMs: 75,
    maxStaggerDelayMs: 225
  }),
  'info-section': Object.freeze({
    id: 'info-section',
    interaction: 'none',
    entrance: 'animation-11',
    depth: 'animation-14-subtle-static',
    revealType: 'fade-up',
    staggerStepMs: 0,
    maxStaggerDelayMs: 0
  })
});

export function isMotionReduced(win = typeof window !== 'undefined' ? window : null) {
  if (!win || typeof win.matchMedia !== 'function') return false;
  return Boolean(win.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Computes strictly bounded stagger delay within a visible IntersectionObserver batch
 * so fast scrolling through long lists never queues unbounded delays.
 */
export function computeBoundedStaggerDelayMs(batchIndex = 0, { stepMs = 60, maxDelayMs = 180 } = {}) {
  const safeIdx = Math.max(0, Math.floor(Number(batchIndex) || 0));
  const safeStep = Math.max(0, Number(stepMs) || 0);
  const safeMax = Math.max(0, Number(maxDelayMs) || 0);
  return Math.min(safeMax, safeIdx * safeStep);
}

export function classifyCardMotionVariant(family = '') {
  return CARD_MOTION_MATRIX[family] || null;
}

export function isProtectedHomepageElement(el) {
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(
    el.closest('#attractions, #top-places, .home-attractions-section, .travel-diaries-section')
  );
}

function sortElementsVisualOrder(list) {
  if (!Array.isArray(list) || list.length <= 1) return list;
  return list
    .map((el, index) => {
      const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      return {
        el,
        index,
        row: r ? Math.round(r.top / 24) : 0,
        left: r ? r.left : index
      };
    })
    .sort((a, b) => (a.row !== b.row ? a.row - b.row : a.left !== b.left ? a.left - b.left : a.index - b.index))
    .map((item) => item.el);
}

/**
 * Attaches a single shared IntersectionObserver + lightweight fast-scroll reconciler
 * to a non-homepage card container.
 * - Never attaches to protected homepage carousels (#attractions, #top-places).
 * - Executes pre-paint initial-viewport entrance animation on fresh page entries without
 *   flash-then-hide (fixing DEFECT 01).
 * - Uses negative bottom rootMargin + 0.08 threshold on desktop to prevent premature offscreen
 *   triggering (fixing DEFECT 02).
 * - Keeps POP history restorations, reduced-motion users, and already-scrolled-above cards
 *   immediately visible ('entered').
 * - Guarantees zero permanently stuck 'pending' cards during rapid scrolling (DEFECT 05).
 */
export function attachViewportRevealObserver(
  containerEl,
  {
    selector = '',
    variant = 'stagger-up',
    staggerStepMs = 85,
    maxStaggerDelayMs = 340,
    settleTimeoutMs = 850,
    isHistoryPop = false,
    rootMargin = null,
    threshold = null,
    win = typeof window !== 'undefined' ? window : null
  } = {}
) {
  if (!containerEl || !selector || !win || typeof containerEl.querySelectorAll !== 'function') {
    return () => {};
  }

  if (isProtectedHomepageElement(containerEl)) {
    return () => {};
  }

  const reduced = isMotionReduced(win);
  const elements = Array.from(containerEl.querySelectorAll(selector)).filter(
    (el) => !isProtectedHomepageElement(el)
  );

  if (!elements.length) {
    return () => {};
  }

  const markEnteredImmediately = (el) => {
    if (!el) return;
    el.setAttribute('data-motion-reveal', variant);
    el.style.removeProperty('--motion-delay');
    el.setAttribute('data-motion-state', 'entered');
  };

  if (reduced || isHistoryPop || typeof win.IntersectionObserver !== 'function') {
    for (const el of elements) {
      markEnteredImmediately(el);
    }
    return () => {};
  }

  const isMobile =
    typeof win.matchMedia === 'function' && Boolean(win.matchMedia('(max-width: 768px)').matches);
  const activeStepMs = isMobile ? Math.round(staggerStepMs * 0.72) : staggerStepMs;
  const activeMaxDelayMs = isMobile ? Math.round(maxStaggerDelayMs * 0.72) : maxStaggerDelayMs;
  const activeRootMargin = rootMargin || (isMobile ? '0px 0px -20px 0px' : '0px 0px -36px 0px');
  const activeThreshold = typeof threshold === 'number' ? threshold : (isMobile ? 0.06 : 0.08);
  const bottomInsetPx = isMobile ? 20 : 36;

  const vh = win.innerHeight || 900;
  const timers = new Set();
  const rafIds = new Set();
  const cleanupListeners = [];
  const initialVisible = [];
  const belowFold = [];
  const pendingSet = new Set();
  let io = null;
  let scrollSyncRaf = null;
  let scrollListenersAttached = false;
  let disposed = false;

  const scheduleRaf = (fn) => {
    if (typeof win.requestAnimationFrame === 'function') {
      const id = win.requestAnimationFrame((ts) => {
        rafIds.delete(id);
        fn(ts);
      });
      rafIds.add(id);
      return id;
    }
    const tid = win.setTimeout(() => {
      timers.delete(tid);
      fn(Date.now());
    }, 16);
    timers.add(tid);
    return tid;
  };

  const finalizeElement = (el) => {
    if (disposed || !el) return;
    if (el.getAttribute('data-motion-state') !== 'entered') {
      el.style.removeProperty('--motion-delay');
      el.setAttribute('data-motion-state', 'entered');
    }
  };

  const detachScrollReconciler = () => {
    if (!scrollListenersAttached) return;
    scrollListenersAttached = false;
    if (typeof win.removeEventListener === 'function') {
      win.removeEventListener('scroll', onScrollOrResize);
      win.removeEventListener('resize', onScrollOrResize);
    }
    if (scrollSyncRaf !== null && typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(scrollSyncRaf);
      scrollSyncRaf = null;
    }
  };

  const markSettledOut = (el) => {
    pendingSet.delete(el);
    if (io && typeof io.unobserve === 'function') {
      io.unobserve(el);
    }
    if (pendingSet.size === 0) {
      detachScrollReconciler();
    }
  };

  const triggerElementEntrance = (el, batchIndex) => {
    if (disposed || !el) return;
    markSettledOut(el);

    const state = el.getAttribute('data-motion-state');
    if (state === 'entering' || state === 'entered') return;

    const delayMs = computeBoundedStaggerDelayMs(batchIndex, {
      stepMs: activeStepMs,
      maxDelayMs: activeMaxDelayMs
    });

    if (delayMs > 0) {
      el.style.setProperty('--motion-delay', `${delayMs}ms`);
    } else {
      el.style.removeProperty('--motion-delay');
    }

    el.setAttribute('data-motion-reveal', variant);
    el.setAttribute('data-motion-state', 'entering');

    const onEnd = (e) => {
      if (e && e.target !== el) return;
      if (e && e.propertyName && e.propertyName !== 'opacity' && e.propertyName !== 'transform') {
        return;
      }
      if (e && typeof e.elapsedTime === 'number' && e.elapsedTime <= 0) {
        return;
      }
      el.removeEventListener('transitionend', onEnd);
      finalizeElement(el);
    };
    if (typeof el.addEventListener === 'function') {
      el.addEventListener('transitionend', onEnd);
      cleanupListeners.push(() => el.removeEventListener('transitionend', onEnd));
    }

    const fallbackId = win.setTimeout(() => {
      timers.delete(fallbackId);
      finalizeElement(el);
    }, settleTimeoutMs + delayMs);
    timers.add(fallbackId);
  };

  const reconcilePending = () => {
    scrollSyncRaf = null;
    if (disposed || pendingSet.size === 0) {
      detachScrollReconciler();
      return;
    }

    const currentVh = win.innerHeight || vh;
    const doc = win.document;
    const docHeight = doc?.documentElement?.scrollHeight || 0;
    const currentScrollY = Number(win.scrollY || 0);
    const atPageBottom = docHeight > 0 && currentScrollY + currentVh >= docHeight - 24;

    const scrolledPast = [];
    const nowVisible = [];

    for (const el of Array.from(pendingSet)) {
      if (el.isConnected === false) {
        pendingSet.delete(el);
        continue;
      }
      const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      if (!r) continue;

      if (r.bottom <= 12) {
        scrolledPast.push(el);
      } else if (r.top < (atPageBottom ? currentVh : currentVh - bottomInsetPx) && r.bottom > 0) {
        nowVisible.push(el);
      }
    }

    for (const el of scrolledPast) {
      markSettledOut(el);
      markEnteredImmediately(el);
    }

    if (nowVisible.length > 0) {
      const ordered = sortElementsVisualOrder(nowVisible);
      ordered.forEach((el, idx) => triggerElementEntrance(el, idx));
    }

    if (pendingSet.size === 0) {
      detachScrollReconciler();
    }
  };

  function onScrollOrResize() {
    if (disposed || pendingSet.size === 0 || scrollSyncRaf !== null) return;
    if (typeof win.requestAnimationFrame === 'function') {
      scrollSyncRaf = win.requestAnimationFrame(reconcilePending);
    } else {
      reconcilePending();
    }
  }

  for (const el of elements) {
    const existingState = el.getAttribute('data-motion-state');
    if (existingState === 'entered' || existingState === 'entering') {
      continue;
    }

    const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    if (rect && rect.bottom <= -8) {
      markEnteredImmediately(el);
      continue;
    }

    el.setAttribute('data-motion-reveal', variant);
    el.setAttribute('data-motion-state', 'pending');

    if (!rect || (rect.top < vh * 0.98 && rect.bottom > -8)) {
      initialVisible.push(el);
    } else {
      belowFold.push(el);
      pendingSet.add(el);
    }
  }

  if (initialVisible.length > 0) {
    // Force initial pending opacity/scale to compute pre-paint before triggering entrance wave
    void containerEl.offsetHeight;
    const orderedInitial = sortElementsVisualOrder(initialVisible);
    scheduleRaf(() => {
      if (disposed) return;
      orderedInitial.forEach((el, idx) => triggerElementEntrance(el, idx));
    });
  }

  if (belowFold.length > 0) {
    io = new win.IntersectionObserver(
      (entries) => {
        if (disposed) return;
        const scrolledPastBatch = [];
        const enteringBatch = [];

        for (const entry of entries) {
          const target = entry.target;
          if (!entry.isIntersecting && entry.intersectionRatio <= 0) {
            if (entry.boundingClientRect && entry.boundingClientRect.bottom <= 12) {
              scrolledPastBatch.push(target);
            }
            continue;
          }
          enteringBatch.push(target);
        }

        for (const el of scrolledPastBatch) {
          markSettledOut(el);
          markEnteredImmediately(el);
        }

        if (enteringBatch.length > 0) {
          const ordered = sortElementsVisualOrder(enteringBatch);
          ordered.forEach((el, idx) => triggerElementEntrance(el, idx));
        }
      },
      { threshold: activeThreshold, rootMargin: activeRootMargin }
    );

    for (const el of belowFold) {
      io.observe(el);
    }

    if (typeof win.addEventListener === 'function') {
      scrollListenersAttached = true;
      win.addEventListener('scroll', onScrollOrResize, { passive: true });
      win.addEventListener('resize', onScrollOrResize, { passive: true });
    }
  }

  return () => {
    disposed = true;
    detachScrollReconciler();
    if (io) {
      io.disconnect();
      io = null;
    }
    for (const rid of rafIds) {
      if (typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rid);
      }
    }
    rafIds.clear();
    for (const id of timers) {
      win.clearTimeout(id);
    }
    timers.clear();
    for (const off of cleanupListeners) {
      off();
    }
    cleanupListeners.length = 0;
    pendingSet.clear();

    for (const el of elements) {
      const st = el.getAttribute('data-motion-state');
      if (st === 'pending' || st === 'entering') {
        el.style.removeProperty('--motion-delay');
        if (typeof el.removeAttribute === 'function') {
          el.removeAttribute('data-motion-state');
        } else {
          el.setAttribute('data-motion-state', 'entered');
        }
      }
    }
  };
}

let hasSpaNavigationOccurred = false;

/**
 * React Router v6 reports navigationType === 'POP' on initial hard page loads too.
 * Treat POP as a true history Back/Forward restoration only after an in-app SPA
 * navigation has occurred or when browser Navigation Timing reports 'back_forward'.
 */
export function resolveIsTrueHistoryPop(
  navigationType = 'PUSH',
  win = typeof window !== 'undefined' ? window : null
) {
  if (navigationType === 'PUSH' || navigationType === 'REPLACE') {
    hasSpaNavigationOccurred = true;
    return false;
  }
  if (navigationType !== 'POP') {
    return false;
  }
  if (hasSpaNavigationOccurred) {
    return true;
  }
  try {
    const entries = win?.performance?.getEntriesByType?.('navigation');
    return Boolean(entries && entries[0] && entries[0].type === 'back_forward');
  } catch {
    return false;
  }
}

/**
 * Coordinates Fade-Up entrance animations for semantic main headings and subheadings.
 * - Executes genuine entrance motion even for initially visible headings (fixes initial
 *   viewport bypass without visible text flash when invoked inside useLayoutEffect).
 * - Immediately reveals content on prefers-reduced-motion, missing IntersectionObserver,
 *   true POP history restoration, or already-scrolled elements above the viewport.
 */
export function attachHeadingRevealObserver(
  containerEl,
  {
    groups = [],
    subheadingDelayMs = 120,
    secondaryDelayMs = 190,
    settleTimeoutMs = 950,
    navigationType = 'PUSH',
    isHistoryPop = null,
    win = typeof window !== 'undefined' ? window : null
  } = {}
) {
  if (!containerEl || !win || !Array.isArray(groups) || groups.length === 0) {
    return () => {};
  }

  if (isProtectedHomepageElement(containerEl)) {
    return () => {};
  }

  const resolvedUnits = [];
  const seenHeadings = new Set();

  for (const group of groups) {
    const {
      scopeSelector = null,
      headingSelector = null,
      subheadingSelector = null,
      secondarySelector = null
    } = group || {};
    if (!headingSelector) continue;

    const scopes = scopeSelector
      ? Array.from(containerEl.querySelectorAll(scopeSelector))
      : [containerEl];

    for (const scope of scopes) {
      const headings = Array.from(scope.querySelectorAll(headingSelector));
      for (const headingEl of headings) {
        if (seenHeadings.has(headingEl) || isProtectedHomepageElement(headingEl)) continue;
        seenHeadings.add(headingEl);

        const subEl = subheadingSelector
          ? scope.querySelector(subheadingSelector) || containerEl.querySelector(subheadingSelector)
          : null;
        const secondaryEl = secondarySelector
          ? scope.querySelector(secondarySelector) || containerEl.querySelector(secondarySelector)
          : null;

        resolvedUnits.push({
          headingEl,
          subEl: subEl && !isProtectedHomepageElement(subEl) ? subEl : null,
          secondaryEl: secondaryEl && !isProtectedHomepageElement(secondaryEl) ? secondaryEl : null
        });
      }
    }
  }

  if (!resolvedUnits.length) {
    return () => {};
  }

  const reduced = isMotionReduced(win);
  const isPopNavigation =
    typeof isHistoryPop === 'boolean' ? isHistoryPop : navigationType === 'POP';
  const mobileMatch =
    typeof win.matchMedia === 'function' && win.matchMedia('(max-width: 768px)').matches;
  const activeSubDelay = mobileMatch ? Math.min(95, subheadingDelayMs) : subheadingDelayMs;
  const activeSecDelay = mobileMatch ? Math.min(150, secondaryDelayMs) : secondaryDelayMs;

  const markEnteredImmediately = (el, role) => {
    if (!el) return;
    el.setAttribute('data-heading-reveal', role);
    el.style.removeProperty('--heading-delay');
    el.setAttribute('data-heading-state', 'entered');
  };

  if (reduced || isPopNavigation || typeof win.IntersectionObserver !== 'function') {
    for (const unit of resolvedUnits) {
      markEnteredImmediately(unit.headingEl, 'heading');
      markEnteredImmediately(unit.subEl, 'subheading');
      markEnteredImmediately(unit.secondaryEl, 'subheading');
    }
    return () => {};
  }

  const vh = win.innerHeight || 900;
  const timers = new Set();
  const rafIds = new Set();
  const cleanupListeners = [];
  const immediateUnits = [];
  const belowFoldUnits = [];
  const unitByHeading = new Map();
  let io = null;
  let disposed = false;

  const scheduleRaf = (fn) => {
    if (typeof win.requestAnimationFrame === 'function') {
      const id = win.requestAnimationFrame((ts) => {
        rafIds.delete(id);
        fn(ts);
      });
      rafIds.add(id);
      return id;
    }
    const tid = win.setTimeout(() => {
      timers.delete(tid);
      fn(Date.now());
    }, 16);
    timers.add(tid);
    return tid;
  };

  const finalizeNode = (el) => {
    if (disposed || !el) return;
    if (el.getAttribute('data-heading-state') !== 'entered') {
      el.style.removeProperty('--heading-delay');
      el.setAttribute('data-heading-state', 'entered');
    }
  };

  const enterNode = (el, role, delayMs = 0) => {
    if (disposed || !el) return;
    const state = el.getAttribute('data-heading-state');
    if (state === 'entering' || state === 'entered') return;

    if (delayMs > 0) {
      el.style.setProperty('--heading-delay', `${delayMs}ms`);
    } else {
      el.style.removeProperty('--heading-delay');
    }

    el.setAttribute('data-heading-reveal', role);
    el.setAttribute('data-heading-state', 'entering');

    const onEnd = (e) => {
      if (e && e.target !== el) return;
      el.removeEventListener('transitionend', onEnd);
      finalizeNode(el);
    };

    if (typeof el.addEventListener === 'function') {
      el.addEventListener('transitionend', onEnd);
      cleanupListeners.push(() => el.removeEventListener('transitionend', onEnd));
    }

    const tid = win.setTimeout(() => {
      timers.delete(tid);
      finalizeNode(el);
    }, settleTimeoutMs + delayMs);
    timers.add(tid);
  };

  const triggerUnit = (unit) => {
    if (disposed || !unit) return;
    enterNode(unit.headingEl, 'heading', 0);
    if (unit.subEl) enterNode(unit.subEl, 'subheading', activeSubDelay);
    if (unit.secondaryEl) enterNode(unit.secondaryEl, 'subheading', activeSecDelay);
  };

  for (const unit of resolvedUnits) {
    const hState = unit.headingEl.getAttribute('data-heading-state');
    if (hState === 'entering' || hState === 'entered') {
      continue;
    }

    const rect =
      typeof unit.headingEl.getBoundingClientRect === 'function'
        ? unit.headingEl.getBoundingClientRect()
        : null;

    if (rect && rect.bottom <= -8) {
      markEnteredImmediately(unit.headingEl, 'heading');
      markEnteredImmediately(unit.subEl, 'subheading');
      markEnteredImmediately(unit.secondaryEl, 'subheading');
      continue;
    }

    unit.headingEl.setAttribute('data-heading-reveal', 'heading');
    unit.headingEl.setAttribute('data-heading-state', 'pending');
    if (unit.subEl && unit.subEl.getAttribute('data-heading-state') !== 'entered') {
      unit.subEl.setAttribute('data-heading-reveal', 'subheading');
      unit.subEl.setAttribute('data-heading-state', 'pending');
    }
    if (unit.secondaryEl && unit.secondaryEl.getAttribute('data-heading-state') !== 'entered') {
      unit.secondaryEl.setAttribute('data-heading-reveal', 'subheading');
      unit.secondaryEl.setAttribute('data-heading-state', 'pending');
    }

    if (!rect || rect.top < vh * 0.96) {
      immediateUnits.push(unit);
    } else {
      belowFoldUnits.push(unit);
      unitByHeading.set(unit.headingEl, unit);
    }
  }

  if (immediateUnits.length > 0) {
    // Force initial pending styles to compute before triggering transitions cleanly
    void containerEl.offsetHeight;
    scheduleRaf(() => {
      if (disposed) return;
      for (const unit of immediateUnits) {
        triggerUnit(unit);
      }
    });
  }

  if (belowFoldUnits.length > 0) {
    io = new win.IntersectionObserver(
      (entries) => {
        if (disposed) return;
        for (const entry of entries) {
          const target = entry.target;
          const unit = unitByHeading.get(target);
          if (!unit) continue;

          if (entry.boundingClientRect && entry.boundingClientRect.bottom <= 0) {
            if (io) io.unobserve(target);
            markEnteredImmediately(unit.headingEl, 'heading');
            markEnteredImmediately(unit.subEl, 'subheading');
            markEnteredImmediately(unit.secondaryEl, 'subheading');
            continue;
          }

          if (!entry.isIntersecting && entry.intersectionRatio <= 0) continue;
          if (io) io.unobserve(target);
          triggerUnit(unit);
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    );

    for (const unit of belowFoldUnits) {
      io.observe(unit.headingEl);
    }
  }

  return () => {
    disposed = true;
    if (io) {
      io.disconnect();
      io = null;
    }
    for (const rid of rafIds) {
      if (typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rid);
      }
    }
    rafIds.clear();
    for (const id of timers) {
      win.clearTimeout(id);
    }
    timers.clear();
    for (const off of cleanupListeners) {
      off();
    }
    cleanupListeners.length = 0;

    // Never leave unentered nodes stuck hidden if cleaned up before completing
    for (const unit of resolvedUnits) {
      for (const node of [unit.headingEl, unit.subEl, unit.secondaryEl]) {
        if (!node) continue;
        const st = node.getAttribute('data-heading-state');
        if (st === 'pending' || st === 'entering') {
          node.style.removeProperty('--heading-delay');
          if (typeof node.removeAttribute === 'function') {
            node.removeAttribute('data-heading-state');
          } else {
            node.setAttribute('data-heading-state', 'entered');
          }
        }
      }
    }
  };
}
