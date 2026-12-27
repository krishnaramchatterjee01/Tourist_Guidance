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
    staggerStepMs: 60,
    maxStaggerDelayMs: 180
  }),
  'ut-card': Object.freeze({
    id: 'ut-card',
    interaction: 'animation-10',
    entrance: 'animation-12',
    depth: 'animation-14-moderate',
    revealType: 'stagger-up',
    staggerStepMs: 60,
    maxStaggerDelayMs: 180
  }),
  'district-card': Object.freeze({
    id: 'district-card',
    interaction: 'animation-10',
    entrance: 'animation-12',
    depth: 'animation-14-moderate',
    revealType: 'stagger-up',
    staggerStepMs: 60,
    maxStaggerDelayMs: 180
  }),
  'destination-card': Object.freeze({
    id: 'destination-card',
    interaction: 'animation-10',
    entrance: 'animation-11',
    depth: 'animation-14-subtle',
    revealType: 'fade-up',
    staggerStepMs: 0,
    maxStaggerDelayMs: 0
  }),
  'explore-card': Object.freeze({
    id: 'explore-card',
    interaction: 'animation-10',
    entrance: 'animation-13',
    depth: 'animation-14-premium',
    revealType: 'scale-reveal',
    staggerStepMs: 45,
    maxStaggerDelayMs: 135
  }),
  'top-places-card': Object.freeze({
    id: 'top-places-card',
    interaction: 'animation-10',
    entrance: 'animation-13',
    depth: 'animation-14-premium',
    revealType: 'scale-reveal',
    staggerStepMs: 45,
    maxStaggerDelayMs: 135
  }),
  'accommodation-card': Object.freeze({
    id: 'accommodation-card',
    interaction: 'animation-10',
    entrance: 'animation-11',
    depth: 'animation-14-subtle',
    revealType: 'fade-up',
    staggerStepMs: 0,
    maxStaggerDelayMs: 0
  }),
  'nearby-card': Object.freeze({
    id: 'nearby-card',
    interaction: 'animation-10',
    entrance: 'animation-11',
    depth: 'animation-14-subtle',
    revealType: 'fade-up',
    staggerStepMs: 0,
    maxStaggerDelayMs: 0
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

/**
 * Attaches a single shared IntersectionObserver to a non-homepage card container.
 * - Never attaches to protected homepage carousels (#attractions, #top-places).
 * - Immediately reveals cards already in or above the viewport (including History POP
 *   restored scroll positions) without hiding previously visible content.
 * - Transitions entered cards to data-motion-state="entered" cleanly so hover/press
 *   transforms never conflict with entrance transforms.
 */
export function attachViewportRevealObserver(
  containerEl,
  {
    selector = '',
    variant = 'fade-up',
    staggerStepMs = 60,
    maxStaggerDelayMs = 180,
    settleTimeoutMs = 750,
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

  const timers = new Set();
  const cleanupListeners = [];

  const markEnteredImmediately = (el) => {
    el.setAttribute('data-motion-reveal', variant);
    el.style.removeProperty('--motion-delay');
    el.setAttribute('data-motion-state', 'entered');
  };

  if (reduced || typeof win.IntersectionObserver !== 'function') {
    for (const el of elements) {
      markEnteredImmediately(el);
    }
    return () => {};
  }

  const vh = win.innerHeight || 800;
  const pending = [];

  for (const el of elements) {
    if (el.getAttribute('data-motion-state') === 'entered') {
      continue;
    }

    const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    // Elements above or within the initial/restored viewport remain immediately visible
    if (!rect || rect.top <= vh + 24) {
      markEnteredImmediately(el);
    } else {
      el.setAttribute('data-motion-reveal', variant);
      el.setAttribute('data-motion-state', 'pending');
      pending.push(el);
    }
  }

  if (!pending.length) {
    return () => {};
  }

  let io = null;
  let disposed = false;

  const finalizeElement = (el) => {
    if (disposed || !el) return;
    if (el.getAttribute('data-motion-state') !== 'entered') {
      el.style.removeProperty('--motion-delay');
      el.setAttribute('data-motion-state', 'entered');
    }
  };

  const triggerElementEntrance = (el, batchIndex) => {
    if (disposed || !el) return;
    const state = el.getAttribute('data-motion-state');
    if (state === 'entering' || state === 'entered') return;

    const delayMs = computeBoundedStaggerDelayMs(batchIndex, {
      stepMs: staggerStepMs,
      maxDelayMs: maxStaggerDelayMs
    });

    if (delayMs > 0) {
      el.style.setProperty('--motion-delay', `${delayMs}ms`);
    } else {
      el.style.removeProperty('--motion-delay');
    }

    el.setAttribute('data-motion-state', 'entering');

    const onEnd = (e) => {
      if (e && e.target !== el) return;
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

  io = new win.IntersectionObserver(
    (entries) => {
      if (disposed) return;
      let batchIndex = 0;
      for (const entry of entries) {
        if (!entry.isIntersecting && entry.intersectionRatio <= 0) continue;
        const target = entry.target;
        if (io) io.unobserve(target);
        triggerElementEntrance(target, batchIndex);
        batchIndex += 1;
      }
    },
    { threshold: 0.04, rootMargin: '0px 0px 36px 0px' }
  );

  for (const el of pending) {
    io.observe(el);
  }

  return () => {
    disposed = true;
    if (io) {
      io.disconnect();
      io = null;
    }
    for (const id of timers) {
      win.clearTimeout(id);
    }
    timers.clear();
    for (const off of cleanupListeners) {
      off();
    }
    cleanupListeners.length = 0;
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
