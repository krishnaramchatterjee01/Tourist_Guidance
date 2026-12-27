import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROTECTED_HOMEPAGE_SECTION_IDS,
  CARD_MOTION_MATRIX,
  computeBoundedStaggerDelayMs,
  classifyCardMotionVariant,
  isProtectedHomepageElement,
  attachViewportRevealObserver
} from '../src/utils/motionReveal.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

function createMockElement({ top = 0, protectedAncestors = false, tag = 'article' } = {}) {
  const attrs = new Map();
  const styles = new Map();
  const listeners = new Map();

  const el = {
    tagName: tag.toUpperCase(),
    setAttribute(name, val) {
      attrs.set(name, String(val));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    closest(selector) {
      if (!protectedAncestors) return null;
      return selector.includes('#attractions') ? { id: 'attractions' } : null;
    },
    getBoundingClientRect() {
      return { top, bottom: top + 280, left: 0, right: 300, width: 300, height: 280 };
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) || []) {
        fn(evt);
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
    style: {
      setProperty(k, v) {
        styles.set(k, String(v));
      },
      removeProperty(k) {
        styles.delete(k);
      },
      getPropertyValue(k) {
        return styles.get(k) || '';
      }
    }
  };

  return el;
}

describe('Phase 9 Global Premium Card Motion & 3D Depth Suite', () => {
  test('Centralized motion.css & main.jsx define depth tokens, dark overrides, reduced motion, admin isolation, and shadow-only homepage carousel rules', () => {
    const mainJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');
    const motionCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'motion.css'), 'utf8');
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');
    const districtsCss = fs.readFileSync(path.join(frontendRoot, 'districts.css'), 'utf8');
    const touchJs = fs.readFileSync(path.join(frontendRoot, 'src', 'utils', 'touchFeedback.js'), 'utf8');

    assert.equal(mainJsx.includes("./styles/motion.css"), true);
    assert.match(motionCss, /--motion-dur-hover-enter:\s*340ms/);
    assert.match(motionCss, /--motion-dur-hover-return:\s*290ms/);
    assert.match(motionCss, /--motion-lift-restored:\s*-8px/);
    assert.match(motionCss, /--motion-perspective:\s*1100px/);
    assert.match(motionCss, /translateY\(var\(--motion-lift-restored\)\)/);
    assert.match(motionCss, /--elev-level1-rest/);
    assert.match(motionCss, /--elev-level2-rest/);
    assert.match(motionCss, /--elev-level3-rest/);
    assert.match(motionCss, /--elev-dark-surface-2:\s*#101722/);
    assert.match(motionCss, /--elev-dark-surface-3:\s*#131c29/);
    assert.match(motionCss, /--depth-rest-subtle/);
    assert.match(motionCss, /--depth-hover-moderate/);
    assert.match(motionCss, /--depth-hover-premium/);
    assert.match(motionCss, /--hp-sec2-shadow-rest/);
    assert.match(motionCss, /--hp-sec3-shadow-hover/);
    assert.match(motionCss, /\[data-theme="dark"\]/);
    assert.match(motionCss, /@media\s*\(max-width:\s*768px\)/);
    assert.match(motionCss, /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
    assert.match(motionCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

    // Phase 9C regression guard: restored -8px lift + perspective/scale on all five regressed card families
    for (const sel of [
      /\.explore-page\s+\.explore-card:hover/,
      /\.top-places-page\s+\.place-card:hover/,
      /\.states-listing-page\s+\.state-card:hover/,
      /\.districts-container\s+\.district-card:hover/,
      /\.dpl-spots-grid\s+\.dpl-spot-card:hover/
    ]) {
      assert.match(motionCss, sel);
    }

    // Strictly no admin selectors in motion.css (excluding header comments)
    const strippedMotionCss = motionCss.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(strippedMotionCss.includes('.admin'), false);
    assert.equal(strippedMotionCss.includes('/admin'), false);

    // Protected homepage sections must only override box-shadow, never transform/transition
    const sec2Rule = motionCss.match(/#attractions\s+\.attraction-card\s*\{[\s\S]*?\}/)?.[0] || '';
    const sec3Rule = motionCss.match(/#top-places\s+\.travel-diaries-card\s*\{[\s\S]*?\}/)?.[0] || '';
    assert.equal(sec2Rule.includes('box-shadow: var(--hp-sec2-shadow-rest)'), true);
    assert.equal(sec2Rule.includes('transform'), false);
    assert.equal(sec3Rule.includes('box-shadow: var(--hp-sec3-shadow-rest)'), true);
    assert.equal(sec3Rule.includes('transform'), false);

    // Mobile containment must not clip layered card shadows on <=900px or <=768px cards
    assert.equal(districtsCss.includes('contain: layout style;'), true);
    assert.equal(districtsCss.includes('contain: layout style paint;'), false);
    assert.equal(styleCss.includes('contain: layout style;'), true);
    assert.equal(styleCss.includes('contain: layout style paint;'), false);

    // Non-protected card touch press selectors wired in touchFeedback
    for (const sel of ['.state-card', '.district-card', '.sd-nearby-item']) {
      assert.equal(touchJs.includes(`'${sel}'`), true, `Expected touchFeedback selector ${sel}`);
    }
  });

  test('CARD_MOTION_MATRIX classifies protected homepage vs non-homepage card families accurately', () => {
    assert.deepEqual(PROTECTED_HOMEPAGE_SECTION_IDS, ['attractions', 'top-places']);

    assert.equal(classifyCardMotionVariant('homepage-attractions')?.revealType, null);
    assert.equal(classifyCardMotionVariant('homepage-top-places')?.depth, 'animation-14-shadow-only');

    assert.equal(CARD_MOTION_MATRIX['state-card'].entrance, 'animation-12');
    assert.equal(CARD_MOTION_MATRIX['ut-card'].entrance, 'animation-12');
    assert.equal(CARD_MOTION_MATRIX['district-card'].entrance, 'animation-12');
    assert.equal(CARD_MOTION_MATRIX['destination-card'].entrance, 'animation-11');
    assert.equal(CARD_MOTION_MATRIX['explore-card'].entrance, 'animation-13');
    assert.equal(CARD_MOTION_MATRIX['top-places-card'].entrance, 'animation-13');
    assert.equal(CARD_MOTION_MATRIX['accommodation-card'].entrance, 'animation-11');
    assert.equal(CARD_MOTION_MATRIX['nearby-card'].entrance, 'animation-11');
    assert.equal(CARD_MOTION_MATRIX['info-section'].interaction, 'none');

    // Bounded stagger never exceeds configured cap regardless of card count
    assert.equal(computeBoundedStaggerDelayMs(0, { stepMs: 60, maxDelayMs: 180 }), 0);
    assert.equal(computeBoundedStaggerDelayMs(2, { stepMs: 60, maxDelayMs: 180 }), 120);
    assert.equal(computeBoundedStaggerDelayMs(25, { stepMs: 60, maxDelayMs: 180 }), 180);
  });

  test('Protected homepage containers are completely rejected by attachViewportRevealObserver', () => {
    const protectedEl = createMockElement({ top: 1200, protectedAncestors: true });
    assert.equal(isProtectedHomepageElement(protectedEl), true);

    let ioCreated = false;
    const container = {
      closest: () => ({ id: 'attractions' }),
      querySelectorAll: () => [protectedEl]
    };

    const cleanup = attachViewportRevealObserver(container, {
      selector: '.attraction-card',
      variant: 'fade-up',
      win: {
        innerHeight: 800,
        matchMedia: () => ({ matches: false }),
        IntersectionObserver: class {
          constructor() {
            ioCreated = true;
          }
        }
      }
    });

    assert.equal(ioCreated, false);
    assert.equal(protectedEl.getAttribute('data-motion-state'), null);
    assert.equal(typeof cleanup, 'function');
    cleanup();
  });

  test('Viewport reveal keeps in/above-viewport cards visible, reveals below-fold batches smoothly, and cleans up timers/observers', () => {
    const inViewCard = createMockElement({ top: 240 });
    const passedCard = createMockElement({ top: -180 }); // History POP restored scroll position
    const belowFoldA = createMockElement({ top: 1400 });
    const belowFoldB = createMockElement({ top: 1750 });

    const observed = [];
    let ioCallback = null;
    let disconnected = false;
    let clearedTimers = 0;

    const container = {
      closest: () => null,
      querySelectorAll: () => [inViewCard, passedCard, belowFoldA, belowFoldB]
    };

    const fakeWin = {
      innerHeight: 800,
      matchMedia: () => ({ matches: false }),
      setTimeout: (fn) => {
        const id = { fn };
        return id;
      },
      clearTimeout: () => {
        clearedTimers += 1;
      },
      IntersectionObserver: class {
        constructor(cb) {
          ioCallback = cb;
        }
        observe(el) {
          observed.push(el);
        }
        unobserve() {}
        disconnect() {
          disconnected = true;
        }
      }
    };

    const cleanup = attachViewportRevealObserver(container, {
      selector: '.district-card',
      variant: 'stagger-up',
      staggerStepMs: 60,
      maxStaggerDelayMs: 180,
      win: fakeWin
    });

    // Above/in-viewport cards must stay immediately visible without pending flicker
    assert.equal(inViewCard.getAttribute('data-motion-state'), 'entered');
    assert.equal(passedCard.getAttribute('data-motion-state'), 'entered');
    assert.equal(belowFoldA.getAttribute('data-motion-state'), 'pending');
    assert.equal(belowFoldB.getAttribute('data-motion-state'), 'pending');
    assert.deepEqual(observed, [belowFoldA, belowFoldB]);

    // Trigger IO batch intersection
    ioCallback([
      { isIntersecting: true, intersectionRatio: 0.4, target: belowFoldA },
      { isIntersecting: true, intersectionRatio: 0.2, target: belowFoldB }
    ]);

    assert.equal(belowFoldA.getAttribute('data-motion-state'), 'entering');
    assert.equal(belowFoldB.getAttribute('data-motion-state'), 'entering');
    assert.equal(belowFoldB.style.getPropertyValue('--motion-delay'), '60ms');

    // Cleanly settles on transitionend so hover transform is unblocked
    belowFoldA.dispatchEvent({ type: 'transitionend', target: belowFoldA });
    assert.equal(belowFoldA.getAttribute('data-motion-state'), 'entered');
    assert.equal(belowFoldA.style.getPropertyValue('--motion-delay'), '');

    cleanup();
    assert.equal(disconnected, true);
    assert.ok(clearedTimers >= 2);
  });

  test('Fail-safe visibility engages under prefers-reduced-motion or missing IntersectionObserver', () => {
    const belowFoldCard = createMockElement({ top: 1500 });
    const container = {
      closest: () => null,
      querySelectorAll: () => [belowFoldCard]
    };

    attachViewportRevealObserver(container, {
      selector: '.explore-card',
      variant: 'scale-reveal',
      win: {
        innerHeight: 800,
        matchMedia: () => ({ matches: true }),
        IntersectionObserver: class {}
      }
    });
    assert.equal(belowFoldCard.getAttribute('data-motion-state'), 'entered');

    const noIoCard = createMockElement({ top: 1500 });
    attachViewportRevealObserver(
      { closest: () => null, querySelectorAll: () => [noIoCard] },
      {
        selector: '.place-card',
        variant: 'scale-reveal',
        win: {
          innerHeight: 800,
          matchMedia: () => ({ matches: false })
        }
      }
    );
    assert.equal(noIoCard.getAttribute('data-motion-state'), 'entered');
  });

  test('All non-homepage public card pages wire useCardReveal cleanly while keeping Home carousels and SpotDetail hero untouched', () => {
    const checkHook = (file, expectedPattern) => {
      const src = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', file), 'utf8');
      assert.equal(expectedPattern.test(src), true, `Expected ${file} to match ${expectedPattern}`);
    };

    checkHook('Explore.jsx', /family:\s*'explore-card'/);
    checkHook('TopPlaces.jsx', /family:\s*'top-places-card'/);
    checkHook('StateRegions.jsx', /family:\s*'state-card'/);
    checkHook('StateDirectory.jsx', /family:\s*'district-card'/);
    checkHook('DistrictPlaces.jsx', /family:\s*'destination-card'/);
    checkHook('DistrictPlaces.jsx', /family:\s*'info-section'/);
    checkHook('SpotDetail.jsx', /family:\s*'accommodation-card'/);
    checkHook('SpotDetail.jsx', /family:\s*'nearby-card'/);
    checkHook('SpotDetail.jsx', /selector:\s*'\.sd-card:not\(\.sd-hero\)'/);

    const homeSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'Home.jsx'), 'utf8');
    assert.equal(homeSrc.includes('useCardReveal'), false);
  });
});
