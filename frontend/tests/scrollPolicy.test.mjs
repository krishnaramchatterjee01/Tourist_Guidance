import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getLogicalPageKey,
  classifyRouteScrollAction,
  createScrollPositionStore,
  createScrollLockManager,
  createOverlayEscapeManager,
  scheduleScrollRestoration
} from '../src/utils/scrollPolicy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 1 Route Scroll Policy, History Restoration & Lock Coordination', () => {
  test('getLogicalPageKey distinguishes legacy query-routed states and districts while grouping same-list filters', () => {
    assert.equal(getLogicalPageKey('/', ''), 'home');
    assert.equal(getLogicalPageKey('/index.html', ''), 'home');
    assert.equal(getLogicalPageKey('/discover', ''), 'discover');
    assert.equal(getLogicalPageKey('/explore', ''), 'explore');
    assert.equal(getLogicalPageKey('/explore.html', ''), 'explore');
    assert.equal(getLogicalPageKey('/explore/perfect-match', ''), 'perfect-match');

    // Legacy state URLs distinguish ?state=
    assert.equal(getLogicalPageKey('/west-bengal.html', ''), 'state-directory:west-bengal');
    assert.equal(getLogicalPageKey('/west-bengal.html', '?state=andhra_pradesh'), 'state-directory:andhra-pradesh');
    assert.equal(getLogicalPageKey('/states/west-bengal', ''), 'state-directory:west-bengal');

    // Legacy district URLs distinguish ?name= and ?state=
    assert.equal(getLogicalPageKey('/district.html', '?name=purulia&state=west-bengal'), 'district-landing:west-bengal:purulia');
    assert.equal(getLogicalPageKey('/district.html', '?name=darjeeling&state=west-bengal'), 'district-landing:west-bengal:darjeeling');
    assert.equal(getLogicalPageKey('/district.html', '?district=kalimpong&state=west_bengal'), 'district-landing:west-bengal:kalimpong');

    // DistrictPlaces keeps the same logical identity across category & search filter query changes
    const placesAll = getLogicalPageKey('/states/west-bengal/purulia/places', '?category=all');
    const placesOffbeat = getLogicalPageKey('/states/west-bengal/purulia/places', '?category=offbeat');
    const placesSearch = getLogicalPageKey('/states/west-bengal/purulia/places', '?search=waterfall');
    assert.equal(placesAll, 'district-places:west-bengal:purulia');
    assert.equal(placesOffbeat, placesAll);
    assert.equal(placesSearch, placesAll);

    // Different district in DistrictPlaces yields distinct key
    assert.notEqual(
      getLogicalPageKey('/states/west-bengal/darjeeling/places', '?category=all'),
      placesAll
    );

    // Individual spots remain distinct
    assert.notEqual(
      getLogicalPageKey('/states/west-bengal/purulia/places/ayodhya-hills', ''),
      getLogicalPageKey('/states/west-bengal/purulia/places/matha-forest', '')
    );
  });

  test('classifyRouteScrollAction separates initial load, new logical page, same-list filter, #search, and history POP', () => {
    const homeEntry = { key: 'k1', pathname: '/', search: '', hash: '', logicalPageKey: 'home' };
    const homeSearchEntry = { key: 'k2', pathname: '/', search: '', hash: '#search', logicalPageKey: 'home' };
    const placesAll = {
      key: 'k3',
      pathname: '/states/west-bengal/purulia/places',
      search: '?category=all',
      hash: '',
      logicalPageKey: 'district-places:west-bengal:purulia'
    };
    const placesOffbeat = {
      key: 'k4',
      pathname: '/states/west-bengal/purulia/places',
      search: '?category=offbeat',
      hash: '',
      logicalPageKey: 'district-places:west-bengal:purulia'
    };
    const spotDetail = {
      key: 'k5',
      pathname: '/states/west-bengal/purulia/places/ayodhya-hills',
      search: '',
      hash: '',
      logicalPageKey: 'spot-detail:west-bengal:purulia:ayodhya-hills'
    };

    // Initial load without anchor leaves native scroll untouched; with #search focuses search
    assert.equal(classifyRouteScrollAction({ prevEntry: null, nextEntry: homeEntry, navigationType: 'POP' }), 'none');
    assert.equal(classifyRouteScrollAction({ prevEntry: null, nextEntry: homeSearchEntry, navigationType: 'POP' }), 'focus-search');

    // Cross-route PUSH to new logical page resets to top; #search focuses search
    assert.equal(classifyRouteScrollAction({ prevEntry: homeEntry, nextEntry: placesAll, navigationType: 'PUSH' }), 'reset-top');
    assert.equal(classifyRouteScrollAction({ prevEntry: placesAll, nextEntry: homeSearchEntry, navigationType: 'PUSH' }), 'focus-search');

    // Same-list category or search switch preserves current scroll context
    assert.equal(classifyRouteScrollAction({ prevEntry: placesAll, nextEntry: placesOffbeat, navigationType: 'PUSH' }), 'preserve');

    // POP back/forward with saved position restores by history entry key
    assert.equal(
      classifyRouteScrollAction({ prevEntry: spotDetail, nextEntry: placesAll, navigationType: 'POP', hasSavedPosition: true }),
      'restore'
    );
    // POP without saved position falls back cleanly without forcing reset-top
    assert.equal(
      classifyRouteScrollAction({ prevEntry: spotDetail, nextEntry: placesAll, navigationType: 'POP', hasSavedPosition: false }),
      'none'
    );
  });

  test('createScrollPositionStore isolates repeated URLs by history entry key and caps capacity', () => {
    const store = createScrollPositionStore({ maxEntries: 3 });
    store.set('visit-1', { x: 0, y: 420 });
    store.set('visit-2', { x: 0, y: 1280 });
    assert.deepEqual(store.get('visit-1'), { x: 0, y: 420 });
    assert.deepEqual(store.get('visit-2'), { x: 0, y: 1280 });

    store.set('visit-3', { x: 0, y: 100 });
    store.set('visit-4', { x: 0, y: 200 });
    assert.equal(store.size(), 3);
    assert.equal(store.has('visit-1'), false);
    assert.deepEqual(store.get('visit-2'), { x: 0, y: 1280 });
  });

  test('createScrollLockManager coordinates overlapping owners and compensates dynamic scrollbar width', () => {
    const props = new Map();
    const fakeDoc = {
      documentElement: {
        clientWidth: 1425,
        style: {
          overflow: '',
          getPropertyValue: (k) => props.get(k) || '',
          setProperty: (k, v) => props.set(k, String(v)),
          removeProperty: (k) => props.delete(k)
        }
      },
      body: {
        style: {
          overflow: 'visible',
          paddingRight: '4px'
        }
      }
    };
    const fakeWin = {
      innerWidth: 1440,
      getComputedStyle: () => ({ paddingRight: '4px' })
    };

    const lock = createScrollLockManager(fakeDoc, fakeWin);
    assert.equal(lock.isLocked(), false);

    // First owner acquires lock with measured 15px scrollbar compensation
    assert.equal(lock.acquire('navbar-mobile-menu'), true);
    assert.equal(lock.isLocked(), true);
    assert.equal(fakeDoc.documentElement.style.overflow, 'hidden');
    assert.equal(fakeDoc.body.style.overflow, 'hidden');
    assert.equal(fakeDoc.body.style.paddingRight, '19px');
    assert.equal(props.get('--scroll-lock-compensation'), '15px');

    // Second owner joins; releasing first owner must NOT unlock or clear styles
    assert.equal(lock.acquire('destination-modal'), true);
    assert.equal(lock.release('navbar-mobile-menu'), true);
    assert.equal(lock.isLocked(), true);
    assert.equal(fakeDoc.body.style.overflow, 'hidden');

    // Releasing non-owner returns false safely
    assert.equal(lock.release('attraction-modal'), false);

    // Final owner release restores exact pre-lock styles
    assert.equal(lock.release('destination-modal'), true);
    assert.equal(lock.isLocked(), false);
    assert.equal(fakeDoc.documentElement.style.overflow, '');
    assert.equal(fakeDoc.body.style.overflow, 'visible');
    assert.equal(fakeDoc.body.style.paddingRight, '4px');
    assert.equal(props.has('--scroll-lock-compensation'), false);
  });

  test('Phase 1 page and modal source invariants stay intact across active frontend files', () => {
    for (const rel of [
      'src/pages/Explore.jsx',
      'src/pages/States.jsx',
      'src/pages/TopPlaces.jsx',
      'src/pages/ComingSoon.jsx',
      'src/pages/StateDirectory.jsx'
    ]) {
      const code = fs.readFileSync(path.join(frontendRoot, rel), 'utf8');
      assert.equal(/window\.scrollTo\s*\(/.test(code), false, `${rel} must not call window.scrollTo directly`);
    }

    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');
    const htmlBlock = styleCss.match(/html\s*\{[\s\S]*?\}/)?.[0] || '';
    assert.equal(/scroll-behavior\s*:\s*smooth/.test(htmlBlock), false, 'html must not force CSS scroll-behavior: smooth');
    assert.match(styleCss, /\.detail-modal-card\b/);
    assert.match(styleCss, /\.detail-modal-image\b/);
    assert.match(styleCss, /\.detail-modal-content\b/);

    const diariesCode = fs.readFileSync(path.join(frontendRoot, 'src/components/TravelDiariesSection.jsx'), 'utf8');
    assert.match(diariesCode, /slideSourceRef\.current === 'autoplay'/);
    assert.match(diariesCode, /scrollIntoView\(/);
  });

  test('createOverlayEscapeManager dismisses only topmost overlay by z-index priority and LIFO tie-breaking', () => {
    const listeners = new Map();
    const fakeWin = {
      addEventListener(type, fn, cap) {
        listeners.set(`${type}:${Boolean(cap)}`, fn);
      },
      removeEventListener(type, fn, cap) {
        const key = `${type}:${Boolean(cap)}`;
        if (listeners.get(key) === fn) listeners.delete(key);
      }
    };

    const dismissed = [];
    const manager = createOverlayEscapeManager(fakeWin);

    manager.register('destination-modal', {
      priority: 2000,
      onEscape: () => dismissed.push('destination-modal')
    });
    manager.register('navbar-mobile-menu', {
      priority: 9999,
      onEscape: () => dismissed.push('navbar-mobile-menu')
    });
    manager.register('attraction-modal', {
      priority: 10000,
      onEscape: () => dismissed.push('attraction-modal')
    });

    assert.equal(listeners.size, 1);
    assert.equal(manager.getTopmostId(), 'attraction-modal');

    let defaultPrevented = false;
    listeners.get('keydown:true')({
      key: 'Escape',
      preventDefault: () => { defaultPrevented = true; }
    });
    assert.equal(defaultPrevented, true);
    assert.deepEqual(dismissed, ['attraction-modal']);

    // Simulate component closing topmost overlay -> next topmost becomes active
    let remaining = manager.unregister('attraction-modal');
    assert.equal(remaining.id, 'navbar-mobile-menu');
    assert.equal(manager.getTopmostId(), 'navbar-mobile-menu');

    listeners.get('keydown:true')({ key: 'Escape', preventDefault: () => {} });
    assert.deepEqual(dismissed, ['attraction-modal', 'navbar-mobile-menu']);

    remaining = manager.unregister('navbar-mobile-menu');
    assert.equal(remaining.id, 'destination-modal');

    listeners.get('keydown:true')({ key: 'Escape', preventDefault: () => {} });
    assert.deepEqual(dismissed, ['attraction-modal', 'navbar-mobile-menu', 'destination-modal']);

    remaining = manager.unregister('destination-modal');
    assert.equal(remaining, null);
    assert.equal(listeners.size, 0);
  });

  test('scheduleScrollRestoration cleans up without clobbering saved position on unmount and avoids late jumps past maxWaitMs', async () => {
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevRO = globalThis.ResizeObserver;

    const scrollCalls = [];
    const activeWinListeners = new Set();
    let roDisconnected = false;
    let roCallback = null;
    let mockScrollHeight = 700;

    globalThis.window = {
      innerHeight: 600,
      scrollTo: (opts) => scrollCalls.push(opts),
      addEventListener: (ev, fn) => activeWinListeners.add(`${ev}:${fn.name}`),
      removeEventListener: (ev, fn) => activeWinListeners.delete(`${ev}:${fn.name}`),
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout
    };
    globalThis.document = {
      documentElement: {
        get scrollHeight() {
          return mockScrollHeight;
        }
      },
      body: {}
    };
    globalThis.ResizeObserver = class {
      constructor(cb) {
        roCallback = cb;
      }
      observe() {}
      disconnect() {
        roDisconnected = true;
      }
    };

    try {
      // 1. Effect cleanup / cancel() must NOT fire onSettled (preserves StrictMode / rapid Back-Forward saved Y)
      let settledCount = 0;
      const cancelEarly = scheduleScrollRestoration({ x: 0, y: 1200 }, {
        maxWaitMs: 100,
        onSettled: () => { settledCount += 1; }
      });
      cancelEarly();
      assert.equal(settledCount, 0);
      assert.equal(roDisconnected, true);
      assert.equal(activeWinListeners.size, 0);

      // 2. Exceeding maxWaitMs stops bounded wait, settles cleanly, and ignores later height expansion
      roDisconnected = false;
      roCallback = null;
      scrollCalls.length = 0;
      mockScrollHeight = 850; // maxScrollY = 250 < 1200

      let timeoutSettledWith = null;
      scheduleScrollRestoration({ x: 0, y: 1200 }, {
        maxWaitMs: 30,
        onSettled: (restored) => { timeoutSettledWith = restored; }
      });

      await new Promise((r) => setTimeout(r, 60));
      assert.equal(timeoutSettledWith, false);
      assert.equal(roDisconnected, true);
      assert.equal(activeWinListeners.size, 0);
      assert.deepEqual(scrollCalls, [{ left: 0, top: 250, behavior: 'instant' }]);

      // Even if a delayed response finishes after timeout, invoking stale roCallback causes no late jump
      mockScrollHeight = 2500;
      if (roCallback) roCallback();
      assert.equal(scrollCalls.length, 1);

      // 3. Route loading readiness gate: while [data-route-loading="true"] is active,
      // restoration does not jump prematurely (preventing loading->content scroll-anchor drift)
      // and waits past short maxWaitMs until async loading completes within maxLoadingWaitMs.
      const prevMutationObserver = globalThis.MutationObserver;
      const prevNode = globalThis.Node;
      class FakeNode {}
      class FakeBody extends FakeNode {}
      let moCallback = null;
      let moDisconnected = false;
      let routeLoading = true;
      mockScrollHeight = 1400; // maxScrollY = 800 >= targetY = 500 during spinner!
      scrollCalls.length = 0;

      globalThis.Node = FakeNode;
      globalThis.document = {
        documentElement: {
          get scrollHeight() {
            return mockScrollHeight;
          }
        },
        body: new FakeBody(),
        querySelector: (sel) => (sel === '[data-route-loading="true"]' && routeLoading ? {} : null)
      };
      globalThis.MutationObserver = class {
        constructor(cb) {
          moCallback = cb;
        }
        observe() {}
        disconnect() {
          moDisconnected = true;
        }
      };

      try {
        let settledLoading = null;
        scheduleScrollRestoration(
          { x: 0, y: 500 },
          {
            maxWaitMs: 30,
            maxLoadingWaitMs: 250,
            onSettled: (restored) => {
              settledLoading = restored;
            }
          }
        );

        // Wait past maxWaitMs (30ms) while route is still loading -> must NOT jump or settle prematurely
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(scrollCalls.length, 0);
        assert.equal(settledLoading, null);

        // Simulate API completing and final grid expanding
        routeLoading = false;
        mockScrollHeight = 4200;
        if (moCallback) moCallback();

        assert.equal(settledLoading, true);
        assert.equal(moDisconnected, true);
        assert.deepEqual(scrollCalls, [{ left: 0, top: 500, behavior: 'instant' }]);

        // 4. Hard cap maxLoadingWaitMs prevents infinite wait if network stalls indefinitely
        routeLoading = true;
        mockScrollHeight = 900; // maxScrollY = 300
        scrollCalls.length = 0;
        let capSettled = null;
        scheduleScrollRestoration(
          { x: 0, y: 1200 },
          {
            maxWaitMs: 20,
            maxLoadingWaitMs: 50,
            onSettled: (restored) => {
              capSettled = restored;
            }
          }
        );
        await new Promise((r) => setTimeout(r, 90));
        assert.equal(capSettled, false);
        assert.deepEqual(scrollCalls, [{ left: 0, top: 300, behavior: 'instant' }]);
      } finally {
        globalThis.MutationObserver = prevMutationObserver;
        globalThis.Node = prevNode;
      }
    } finally {
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
      globalThis.ResizeObserver = prevRO;
    }
  });
});
