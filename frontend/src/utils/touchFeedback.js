/**
 * Lightweight, passive touch-press visual feedback helper.
 * Ensures immediate feedback on quick mobile taps where native :active can lag,
 * cancels cleanly on scroll drag or touchcancel, and never blocks navigation or scrolling.
 */
const INTERACTIVE_SELECTOR = [
  '.btn-detail',
  '.btn-maps',
  '.ui-btn',
  '.btn',
  '.search-btn',
  '.sd-gmaps-btn',
  '.dl-submit-btn',
  '.dpl-search-btn',
  '.directory-submit-btn',
  '.states-category-btn',
  '.dl-category-btn',
  '.dpl-pill-btn',
  '.filter-tab',
  '.dpl-back-btn',
  '.back-to-wb-btn',
  '.states-listing-back-btn',
  '.district-card-btn',
  '.sd-acc-btn',
  '.state-card',
  '.district-card',
  '.sd-nearby-item',
  '.mobile-nav-link',
  '.search-toggle',
  '.nearest-spot-toggle',
  '.theme-toggle',
  '.hamburger',
  '.mobile-menu-close',
  '.hero-video-toggle',
  '.attractions-nav-arrow',
  '.ef-nav-arrow',
  '.ef-autoplay-toggle',
  '.travel-diaries-nav-arrow',
  '.travel-diaries-play-pause-btn',
  '.social-link'
].join(', ');

const SCROLL_CANCEL_THRESHOLD_PX = 8;
const RELEASE_HOLD_MS = 135;

export function initTouchFeedback() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let activeEl = null;
  let startX = 0;
  let startY = 0;
  let releaseTimer = null;

  const clearReleaseTimer = () => {
    if (releaseTimer !== null) {
      window.clearTimeout(releaseTimer);
      releaseTimer = null;
    }
  };

  const clearActive = () => {
    clearReleaseTimer();
    if (activeEl) {
      activeEl.classList.remove('is-touch-active');
      activeEl = null;
    }
  };

  const prefersReducedMotion = () =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const onTouchStart = (e) => {
    if (!e.touches || e.touches.length !== 1) {
      clearActive();
      return;
    }
    const target = e.target?.closest?.(INTERACTIVE_SELECTOR);
    if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') {
      clearActive();
      return;
    }

    clearActive();
    activeEl = target;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    target.classList.add('is-touch-active');
  };

  const onTouchMove = (e) => {
    if (!activeEl || !e.touches || e.touches.length === 0) return;
    const dx = Math.abs(e.touches[0].clientX - startX);
    const dy = Math.abs(e.touches[0].clientY - startY);
    if (dx > SCROLL_CANCEL_THRESHOLD_PX || dy > SCROLL_CANCEL_THRESHOLD_PX) {
      clearActive();
    }
  };

  const onTouchEnd = () => {
    if (!activeEl) return;
    if (prefersReducedMotion()) {
      clearActive();
      return;
    }
    const elToRelease = activeEl;
    clearReleaseTimer();
    releaseTimer = window.setTimeout(() => {
      elToRelease.classList.remove('is-touch-active');
      if (activeEl === elToRelease) {
        activeEl = null;
      }
      releaseTimer = null;
    }, RELEASE_HOLD_MS);
  };

  document.addEventListener('touchstart', onTouchStart, { passive: true });
  document.addEventListener('touchmove', onTouchMove, { passive: true });
  document.addEventListener('touchend', onTouchEnd, { passive: true });
  document.addEventListener('touchcancel', clearActive, { passive: true });
  window.addEventListener('scroll', clearActive, { passive: true });

  return () => {
    clearActive();
    document.removeEventListener('touchstart', onTouchStart);
    document.removeEventListener('touchmove', onTouchMove);
    document.removeEventListener('touchend', onTouchEnd);
    document.removeEventListener('touchcancel', clearActive);
    window.removeEventListener('scroll', clearActive);
  };
}
