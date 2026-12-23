import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createScrollLockManager,
  registerSmoothScrollSync,
  syncSmoothScrollPosition
} from '../src/utils/scrollPolicy.js';
import {
  LENIS_TRIAL_OPTIONS,
  isSmoothScrollFlagEnabled,
  isAdminRoute,
  evaluateSmoothScrollEligibility,
  shouldPreventLenisScroll,
  createSmoothScrollController
} from '../src/utils/smoothScroll.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 2 Lenis + GSAP Smooth Scroll Integration', () => {
  test('feature flag, /admin exclusion, pointer capability, and reduced-motion eligibility rules', () => {
    assert.equal(isSmoothScrollFlagEnabled({}), true);
    assert.equal(isSmoothScrollFlagEnabled({ VITE_SMOOTH_SCROLL: 'true' }), true);
    assert.equal(isSmoothScrollFlagEnabled({ VITE_SMOOTH_SCROLL: 'false' }), false);
    assert.equal(isSmoothScrollFlagEnabled({ VITE_SMOOTH_SCROLL: 'FALSE' }), false);
    assert.equal(isSmoothScrollFlagEnabled({ VITE_SMOOTH_SCROLL: '0' }), false);

    assert.equal(isAdminRoute('/admin'), true);
    assert.equal(isAdminRoute('/admin/images'), true);
    assert.equal(isAdminRoute('/admin/images/nested'), true);
    assert.equal(isAdminRoute('/states/west-bengal'), false);
    assert.equal(isAdminRoute('/'), false);

    assert.equal(
      evaluateSmoothScrollEligibility({
        pathname: '/',
        env: {},
        matchesReducedMotion: false,
        matchesFinePointer: true
      }),
      true
    );
    assert.equal(
      evaluateSmoothScrollEligibility({
        pathname: '/admin/images',
        env: {},
        matchesReducedMotion: false,
        matchesFinePointer: true
      }),
      false
    );
    assert.equal(
      evaluateSmoothScrollEligibility({
        pathname: '/',
        env: { VITE_SMOOTH_SCROLL: 'false' },
        matchesReducedMotion: false,
        matchesFinePointer: true
      }),
      false
    );
    assert.equal(
      evaluateSmoothScrollEligibility({
        pathname: '/',
        env: {},
        matchesReducedMotion: true,
        matchesFinePointer: true
      }),
      false
    );
    assert.equal(
      evaluateSmoothScrollEligibility({
        pathname: '/',
        env: {},
        matchesReducedMotion: false,
        matchesFinePointer: false
      }),
      false
    );
  });

  test('shouldPreventLenisScroll isolates modals, autocomplete dropdowns, and mobile menu while leaving carousels smoothable', () => {
    const makeNode = (classes = [], attrs = {}) => ({
      classList: { contains: (c) => classes.includes(c) },
      hasAttribute: (a) => Object.prototype.hasOwnProperty.call(attrs, a)
    });

    for (const cls of [
      'detail-modal-card',
      'attraction-modal',
      'autocomplete-dropdown',
      'search-suggestions',
      'district-autocomplete',
      'dl-autocomplete',
      'mobile-menu'
    ]) {
      assert.equal(shouldPreventLenisScroll(makeNode([cls])), true, cls);
    }
    assert.equal(shouldPreventLenisScroll(makeNode([], { 'data-lenis-prevent': '' })), true);
    assert.equal(shouldPreventLenisScroll(makeNode(['attractions-container'])), false);
    assert.equal(shouldPreventLenisScroll(makeNode(['travel-diaries-container'])), false);
    assert.equal(shouldPreventLenisScroll(null), false);
  });

  test('scroll lock subscription delivers initial snapshot and notifies only on lock/unlock transitions', () => {
    const props = new Map();
    const fakeDoc = {
      documentElement: {
        clientWidth: 1430,
        style: {
          overflow: '',
          getPropertyValue: (k) => props.get(k) || '',
          setProperty: (k, v) => props.set(k, String(v)),
          removeProperty: (k) => props.delete(k)
        }
      },
      body: { style: { overflow: '', paddingRight: '' } }
    };
    const fakeWin = { innerWidth: 1440, getComputedStyle: () => ({ paddingRight: '0px' }) };
    const lock = createScrollLockManager(fakeDoc, fakeWin);

    const events = [];
    const unsubscribe = lock.subscribe((locked) => events.push(locked));
    assert.deepEqual(events, [false]);

    lock.acquire('destination-modal');
    lock.acquire('navbar-mobile-menu');
    lock.release('navbar-mobile-menu');
    lock.release('destination-modal');

    // Only 1 transition to true (first acquire) and 1 transition to false (final release)
    assert.deepEqual(events, [false, true, false]);
    unsubscribe();
  });

  test('createSmoothScrollController drives one GSAP ticker clock, syncs ScrollTrigger, coordinates locks & reset(), and cleans up completely', () => {
    const calls = {
      tickerAdded: [],
      tickerRemoved: [],
      stUpdates: 0,
      stKills: 0,
      lagSmoothingCalls: 0,
      rafTimes: [],
      stops: 0,
      starts: 0,
      resets: 0,
      destroys: 0
    };
    let capturedOptions = null;
    const scrollListeners = new Set();

    class FakeLenis {
      constructor(opts) {
        capturedOptions = opts;
      }
      on(ev, cb) {
        assert.equal(ev, 'scroll');
        scrollListeners.add(cb);
        return () => scrollListeners.delete(cb);
      }
      raf(ms) {
        calls.rafTimes.push(ms);
      }
      stop() {
        calls.stops += 1;
      }
      start() {
        calls.starts += 1;
      }
      reset() {
        calls.resets += 1;
      }
      destroy() {
        calls.destroys += 1;
      }
    }

    const fakeGsap = {
      ticker: {
        add(fn) {
          calls.tickerAdded.push(fn);
        },
        remove(fn) {
          calls.tickerRemoved.push(fn);
        },
        lagSmoothing() {
          calls.lagSmoothingCalls += 1;
        }
      }
    };
    const fakeScrollTrigger = {
      update() {
        calls.stUpdates += 1;
      },
      killAll() {
        calls.stKills += 1;
      }
    };

    const lockListeners = new Set();
    let currentLocked = true; // Simulate mounting while an overlay lock already exists!
    const subscribeLock = (cb) => {
      lockListeners.add(cb);
      cb(currentLocked);
      return () => lockListeners.delete(cb);
    };

    const controller = createSmoothScrollController({
      LenisClass: FakeLenis,
      gsapInstance: fakeGsap,
      ScrollTriggerPlugin: fakeScrollTrigger,
      subscribeLock,
      registerSync: registerSmoothScrollSync
    });

    assert.equal(controller.active, true);
    assert.deepEqual(
      {
        smoothWheel: capturedOptions.smoothWheel,
        syncTouch: capturedOptions.syncTouch,
        autoRaf: capturedOptions.autoRaf,
        anchors: capturedOptions.anchors,
        wheelMultiplier: capturedOptions.wheelMultiplier,
        lerp: capturedOptions.lerp,
        stopInertiaOnNavigate: capturedOptions.stopInertiaOnNavigate,
        allowNestedScroll: capturedOptions.allowNestedScroll
      },
      {
        smoothWheel: true,
        syncTouch: false,
        autoRaf: false,
        anchors: false,
        wheelMultiplier: 1,
        lerp: LENIS_TRIAL_OPTIONS.lerp,
        stopInertiaOnNavigate: false,
        allowNestedScroll: false
      }
    );
    assert.equal(calls.stops, 1, 'mounting during an active lock must immediately stop Lenis');
    assert.equal(calls.tickerAdded.length, 1);
    assert.equal(calls.lagSmoothingCalls, 0);

    // Tick converts seconds -> ms; scroll callback updates ScrollTrigger
    calls.tickerAdded[0](1.5);
    assert.deepEqual(calls.rafTimes, [1500]);
    for (const cb of scrollListeners) cb();
    assert.equal(calls.stUpdates, 1);

    // Unlock transitions call start(); router sync calls reset()
    currentLocked = false;
    for (const cb of lockListeners) cb(false);
    assert.equal(calls.starts, 1);

    syncSmoothScrollPosition();
    assert.equal(calls.resets, 1);

    // Teardown removes exact ticker callback & subscriptions without ScrollTrigger.killAll()
    controller.destroy();
    assert.equal(calls.tickerRemoved.length, 1);
    assert.strictEqual(calls.tickerRemoved[0], calls.tickerAdded[0]);
    assert.equal(scrollListeners.size, 0);
    assert.equal(lockListeners.size, 0);
    assert.equal(calls.destroys, 1);
    assert.equal(calls.stKills, 0);

    // Sync after destroy is a clean no-op
    syncSmoothScrollPosition();
    assert.equal(calls.resets, 1);
  });

  test('createSmoothScrollController falls back cleanly to native scroll if initialization throws', () => {
    class ThrowingLenis {
      constructor() {
        throw new Error('simulated init error');
      }
    }
    const origWarn = console.warn;
    let warned = false;
    console.warn = () => { warned = true; };
    try {
      const controller = createSmoothScrollController({
        LenisClass: ThrowingLenis,
        gsapInstance: { ticker: { add() {}, remove() {} } },
        ScrollTriggerPlugin: { update() {} }
      });
      assert.equal(controller.active, false);
      assert.equal(controller.getInstance(), null);
      assert.equal(warned, true);
    } finally {
      console.warn = origWarn;
    }
  });

  test('Phase 2 wiring invariants stay intact in active frontend entry and components', () => {
    const mainCode = fs.readFileSync(path.join(frontendRoot, 'src/main.jsx'), 'utf8');
    assert.match(mainCode, /import\s+['"]lenis\/dist\/lenis\.css['"]/);

    const hookCode = fs.readFileSync(path.join(frontendRoot, 'src/hooks/useSmoothScroll.js'), 'utf8');
    assert.equal(/ScrollTrigger\.killAll/.test(hookCode), false);
    assert.equal(/lagSmoothing/.test(hookCode), false);

    for (const rel of ['src/pages/Explore.jsx', 'src/pages/States.jsx', 'src/pages/TopPlaces.jsx']) {
      const code = fs.readFileSync(path.join(frontendRoot, rel), 'utf8');
      assert.match(code, /data-lenis-prevent-horizontal/);
    }
  });

  test('Phase 3 mobile touch-action, pinch-zoom, ScrollTrigger mobile resize guard, and carousel touch-start invariants hold', () => {
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');
    const filterTabsBlock = styleCss.match(/\.filter-tabs\s*\{[\s\S]*?\}/)?.[0] || '';
    assert.match(filterTabsBlock, /touch-action:\s*auto/);
    const attractionsViewportBlock = styleCss.match(/#attractions\s+\.attractions-viewport\s*\{[\s\S]*?\}/)?.[0] || '';
    assert.match(attractionsViewportBlock, /touch-action:\s*pan-y\s+pinch-zoom/);
    const diariesViewportBlock = styleCss.match(/#top-places\s+\.travel-diaries-viewport\s*\{[\s\S]*?\}/)?.[0] || '';
    assert.match(diariesViewportBlock, /touch-action:\s*pan-y\s+pinch-zoom/);
    assert.match(styleCss, /min-height:\s*100svh/);
    assert.match(styleCss, /height:\s*100dvh/);

    const homeCode = fs.readFileSync(path.join(frontendRoot, 'src/pages/Home.jsx'), 'utf8');
    assert.match(homeCode, /ScrollTrigger\.config\(\{\s*ignoreMobileResize:\s*true\s*\}\)/);
    assert.match(homeCode, /min-width:\s*769px/);
    assert.match(homeCode, /max-width:\s*768px/);

    const attCode = fs.readFileSync(path.join(frontendRoot, 'src/components/AttractionsSection.jsx'), 'utf8');
    const attTouchStart = attCode.match(/const handleTouchStart\s*=\s*\(e\)\s*=>\s*\{[\s\S]*?\n  \};/)?.[0] || '';
    assert.equal(/setIsInteracting\(true\)/.test(attTouchStart), false);
    assert.match(attTouchStart, /e\.touches\.length\s*>\s*1/);
    const attTouchMove = attCode.match(/const handleTouchMove\s*=\s*\(e\)\s*=>\s*\{[\s\S]*?\n  \};/)?.[0] || '';
    assert.match(attTouchMove, /e\.touches\.length\s*>\s*1/);

    const tdCode = fs.readFileSync(path.join(frontendRoot, 'src/components/TravelDiariesSection.jsx'), 'utf8');
    const tdTouchStart = tdCode.match(/const handleTouchStart\s*=\s*\(e\)\s*=>\s*\{[\s\S]*?\n  \};/)?.[0] || '';
    assert.equal(/setIsTouchingCard\(true\)/.test(tdTouchStart), false);
    assert.match(tdTouchStart, /e\.touches\.length\s*>\s*1/);
    const tdTouchMove = tdCode.match(/const handleTouchMove\s*=\s*\(e\)\s*=>\s*\{[\s\S]*?\n  \};/)?.[0] || '';
    assert.match(tdTouchMove, /e\.touches\.length\s*>\s*1/);
  });
});
