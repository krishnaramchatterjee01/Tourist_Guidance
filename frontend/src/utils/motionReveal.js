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
