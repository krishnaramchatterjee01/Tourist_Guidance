import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validPoint,
  haversineFactor,
  calculateHaversineDistanceKm,
  nearestSpotId,
  locateSpot
} from '../src/utils/nearestSpot.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');

const origin = { latitude: 23.0, longitude: 86.0 };
const baseSpot = {
  id: 22,
  latitude: 23.0,
  longitude: 86.0,
  publicationStatus: 'publishable',
  mapVerificationStatus: 'verified_pin'
};
const okGeo = (coords = origin) => ({
  getCurrentPosition: (ok) => ok({ coords })
});

test('1-2. Haversine selects nearest eligible spot by straight-line great-circle distance', () => {
  const puruliaOrigin = { latitude: 23.3321, longitude: 86.3652 };
  const spots = [
    { ...baseSpot, id: 101, latitude: 23.2, longitude: 86.1 }, // ~31km
    { ...baseSpot, id: 102, latitude: 23.34, longitude: 86.37 }, // ~1km (closest)
    { ...baseSpot, id: 103, latitude: 23.62, longitude: 86.85 } // ~59km
  ];
  assert.equal(nearestSpotId(puruliaOrigin, spots), 102);
  const dClose = calculateHaversineDistanceKm(puruliaOrigin, spots[1]);
  const dFar = calculateHaversineDistanceKm(puruliaOrigin, spots[0]);
  assert.ok(dClose > 0 && dClose < 5);
  assert.ok(dFar > dClose);
});

test('3-4. Haversine accounts for latitude scaling on longitude offsets accurately', () => {
  const highLatOrigin = { latitude: 60.0, longitude: 10.0 };
  // At 60N, 1 deg lon = ~55.6km while 1 deg lat = ~111.2km
  const lonSpot = { ...baseSpot, id: 4, latitude: 60.0, longitude: 11.0 };
  const latSpot = { ...baseSpot, id: 5, latitude: 60.8, longitude: 10.0 };
  assert.equal(nearestSpotId(highLatOrigin, [latSpot, lonSpot]), 4);

  const eqOrigin = { latitude: 0, longitude: 80.0 };
  const eqSingleZero = { ...baseSpot, id: 6, latitude: 0, longitude: 80.5 };
  assert.equal(validPoint(eqOrigin), true);
  assert.equal(nearestSpotId(eqOrigin, [eqSingleZero]), 6);
});

test('5-11. Enforces verified pin/entrance + publishable/advisory and rejects all ineligible statuses', () => {
  const eligible = [
    { ...baseSpot, id: 7, publicationStatus: 'publishable_with_advisory', mapVerificationStatus: 'verified_entrance', latitude: 23.02 },
    { ...baseSpot, id: 8, publicationStatus: 'publishable', mapVerificationStatus: 'verified_pin', latitude: 23.05 }
  ];
  assert.equal(nearestSpotId(origin, eligible), 7);

  const rejected = [
    { ...baseSpot, id: 1, publicationStatus: 'informational_only' },
    { ...baseSpot, id: 2, publicationStatus: 'pending_verification' },
    { ...baseSpot, id: 3, publicationStatus: 'rejected_merged' },
    { ...baseSpot, id: 4, publicationStatus: 'draft' },
    { ...baseSpot, id: 5, publicationStatus: undefined },
    { ...baseSpot, id: 6, mapVerificationStatus: 'map_search_only' },
    { ...baseSpot, id: 9, mapVerificationStatus: 'pending_verification' },
    { ...baseSpot, id: 10, mapVerificationStatus: 'rejected' },
    { ...baseSpot, id: 11, mapVerificationStatus: null },
    { ...baseSpot, id: 12, mapVerificationStatus: 'unknown' }
  ];
  assert.equal(nearestSpotId(origin, rejected), null);
});

test('12-23. Rejects invalid, missing, out-of-range, Null Island coordinates and malformed IDs safely', () => {
  assert.equal(validPoint({ latitude: 0, longitude: 0 }), false);
  assert.equal(validPoint({ latitude: 0, longitude: 77.2 }), true);
  assert.equal(validPoint({ latitude: 23.2, longitude: 0 }), true);
  assert.equal(validPoint({ latitude: null, longitude: 86 }), false);
  assert.equal(validPoint({ latitude: 23, longitude: undefined }), false);
  assert.equal(validPoint({ latitude: NaN, longitude: 86 }), false);
  assert.equal(validPoint({ latitude: Infinity, longitude: 86 }), false);
  assert.equal(validPoint({ latitude: 90.01, longitude: 86 }), false);
  assert.equal(validPoint({ latitude: -90.01, longitude: 86 }), false);
  assert.equal(validPoint({ latitude: 23, longitude: 180.01 }), false);
  assert.equal(validPoint({ latitude: 23, longitude: -180.01 }), false);
  assert.equal(validPoint({ latitude: true, longitude: 86 }), false);
  assert.equal(validPoint({ latitude: '', longitude: 86 }), false);

  const badPlaces = [
    { ...baseSpot, id: 0 },
    { ...baseSpot, id: -5 },
    { ...baseSpot, id: 1.5 },
    { ...baseSpot, id: 'abc' },
    { ...baseSpot, id: '   ' },
    { ...baseSpot, id: '' },
    { ...baseSpot, latitude: 0, longitude: 0 },
    { ...baseSpot, latitude: null },
    { ...baseSpot, longitude: undefined },
    { ...baseSpot, latitude: NaN },
    { ...baseSpot, longitude: Infinity },
    { ...baseSpot, latitude: -95 },
    { ...baseSpot, longitude: 190 },
    null,
    'corrupt-entry',
    42
  ];
  assert.equal(nearestSpotId(origin, badPlaces), null);
  assert.equal(haversineFactor(origin, origin), 0);
});

test('24-29. Safely handles empty, null, undefined, non-array datasets, invalid origin, and deterministic ties', () => {
  assert.equal(nearestSpotId(origin, []), null);
  assert.equal(nearestSpotId(origin, null), null);
  assert.equal(nearestSpotId(origin, undefined), null);
  assert.equal(nearestSpotId(origin, { bad: true }), null);
  assert.equal(nearestSpotId(null, [baseSpot]), null);
  assert.equal(nearestSpotId({ latitude: 0, longitude: 0 }, [baseSpot]), null);
  assert.equal(nearestSpotId({ latitude: 95, longitude: 86 }, [baseSpot]), null);

  // Tie broken deterministically by lower numeric ID even with duplicate IDs present
  assert.equal(
    nearestSpotId(origin, [
      { ...baseSpot, id: 50 },
      { ...baseSpot, id: 12 },
      { ...baseSpot, id: 12 },
      { ...baseSpot, id: 99 }
    ]),
    12
  );
  // Positive numeric string ID supported cleanly
  assert.equal(nearestSpotId(origin, [{ ...baseSpot, id: '19' }]), 19);
});

test('30-38. locateSpot handles missing geo, insecure context, error codes 1/2/3, aborts, network failure, and empty list', async () => {
  // 30. Missing geo in secure & insecure context
  const missingSecure = await locateSpot(null, assert.fail, new AbortController().signal, { isSecureContext: true });
  assert.match(missingSecure.error, /unavailable/i);
  const missingInsecure = await locateSpot(null, assert.fail, new AbortController().signal, { isSecureContext: false });
  assert.match(missingInsecure.error, /HTTPS/i);

  // 31-33. Permission denied (1), position unavailable (2), timeout (3)
  const err1 = await locateSpot({ getCurrentPosition: (_, fail) => fail({ code: 1 }) }, assert.fail, new AbortController().signal, { isSecureContext: true });
  assert.match(err1.error, /permission|site settings/i);
  assert.equal(/HTTPS/i.test(err1.error), false);
  const err2 = await locateSpot({ getCurrentPosition: (_, fail) => fail({ code: 2 }) }, assert.fail, new AbortController().signal);
  assert.match(err2.error, /unavailable/i);
  const err3 = await locateSpot({ getCurrentPosition: (_, fail) => fail({ code: 3 }) }, assert.fail, new AbortController().signal);
  assert.match(err3.error, /timed out/i);

  // 34. Already-aborted signal
  const preAbort = new AbortController();
  preAbort.abort();
  await assert.rejects(locateSpot(okGeo(), assert.fail, preAbort.signal), { name: 'AbortError' });

  // 35. Abort while waiting for getCurrentPosition
  const midGeoAbort = new AbortController();
  const pendingGeo = locateSpot({ getCurrentPosition: () => {} }, assert.fail, midGeoAbort.signal);
  midGeoAbort.abort();
  await assert.rejects(pendingGeo, { name: 'AbortError' });

  // 36. Abort during API request
  const apiAbort = new AbortController();
  await assert.rejects(
    locateSpot(
      okGeo(),
      async () => {
        apiAbort.abort();
        return [baseSpot];
      },
      apiAbort.signal
    ),
    { name: 'AbortError' }
  );

  // 37. API network failure propagates cleanly
  await assert.rejects(
    locateSpot(
      okGeo(),
      async () => {
        throw new Error('Network down');
      },
      new AbortController().signal
    ),
    /Network down/
  );

  // 38. No eligible destination & successful request params check (no coords sent)
  const emptyRes = await locateSpot(okGeo(), async () => [], new AbortController().signal);
  assert.match(emptyRes.error, /No verified tourist spots/i);

  const signal = new AbortController().signal;
  const successRes = await locateSpot(
    okGeo(),
    async (opts) => {
      assert.deepEqual(opts, { limit: 'all', fields: 'geo', signal });
      assert.equal('latitude' in opts, false);
      assert.equal('longitude' in opts, false);
      return [baseSpot];
    },
    signal
  );
  assert.equal(successRes.path, '/places/22');
  assert.equal(successRes.spotId, 22);
});

test('API client getTouristPlaces sends fields=geo, limit=all, forwards signal, and preserves existing callers', async () => {
  const apiSrc = fs.readFileSync(path.join(frontendRoot, 'src/services/api.js'), 'utf8');
  assert.match(apiSrc, /export async function getTouristPlaces\(\{ category, limit, page, fields, signal \} = \{\}\)/);
  assert.match(apiSrc, /if \(fields\) params\.append\('fields', fields\)/);
  assert.equal(apiSrc.includes('latitude') && apiSrc.includes('longitude') && apiSrc.includes('navigator.geolocation'), false);

  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: [{ id: 22, latitude: 23, longitude: 86 }] })
    };
  };

  try {
    const { getTouristPlaces } = await import('../src/services/api.js');
    const controller = new AbortController();
    const geoData = await getTouristPlaces({ limit: 'all', fields: 'geo', signal: controller.signal });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/places?limit=all&fields=geo');
    assert.equal(calls[0].options.signal, controller.signal);
    assert.equal(geoData.length, 1);

    await getTouristPlaces({ category: 'heritage', page: 2, limit: 20 });
    assert.equal(calls[1].url, '/api/places?category=heritage&limit=20&page=2');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Navbar, NearestSpotButton, Homepage Search, and active stylesheet invariants hold', () => {
  const navbarSrc = fs.readFileSync(path.join(frontendRoot, 'src/components/Navbar.jsx'), 'utf8');
  const btnSrc = fs.readFileSync(path.join(frontendRoot, 'src/components/NearestSpotButton.jsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(frontendRoot, 'src/App.jsx'), 'utf8');
  const homeSrc = fs.readFileSync(path.join(frontendRoot, 'src/pages/Home.jsx'), 'utf8');
  const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');
  const buttonsCss = fs.readFileSync(path.join(frontendRoot, 'src/styles/buttons.css'), 'utf8');
  const touchSrc = fs.readFileSync(path.join(frontendRoot, 'src/utils/touchFeedback.js'), 'utf8');

  // Old Navbar Search button removed, replaced by NearestSpotButton without key={location.key}
  assert.equal(navbarSrc.includes('search-toggle-btn'), false);
  assert.equal(navbarSrc.includes('handleSearchShortcut'), false);
  assert.equal(navbarSrc.includes('<NearestSpotButton'), true);
  assert.equal(navbarSrc.includes('key={location.key}'), false);

  // Homepage search & App.jsx #search anchor preserved intact
  assert.match(homeSrc, /<SearchAutocomplete\b/);
  assert.match(appSrc, /scheduleSearchFocus/);
  assert.match(appSrc, /focus-search/);

  // NearestSpotButton accessibility, wrapper, and route-aware cancellation checks
  assert.match(btnSrc, /className="nearest-spot-wrapper"/);
  assert.match(btnSrc, /id="nearest-spot-btn"/);
  assert.match(btnSrc, /aria-busy=\{busy\}/);
  assert.match(btnSrc, /aria-disabled=\{busy\}/);
  assert.equal(/(?<!-)\bdisabled=\{busy\}/.test(btnSrc), false);
  assert.match(btnSrc, /role="status"/);
  assert.match(btnSrc, /aria-live="polite"/);
  assert.match(btnSrc, /activeControllerRef\.current/);
  assert.match(btnSrc, /\[location\.pathname\]/);

  // Active stylesheet, Light Theme-Toggle surface match, Dark Midnight Navy default, Burnished Copper hover, spacing & touchFeedback wiring
  assert.match(styleCss, /\.nav-actions\s*\{[\s\S]*?gap:\s*20px;/);
  assert.match(styleCss, /@media\s*\(max-width:\s*768px\)[\s\S]*?\.nav-actions\s*\{[\s\S]*?gap:\s*14px;/);
  assert.match(styleCss, /@media\s*\(max-width:\s*480px\)[\s\S]*?\.nav-actions\s*\{[\s\S]*?gap:\s*13px;/);
  assert.match(styleCss, /\.nearest-spot-wrapper\s*\{[\s\S]*?position:\s*relative/);
  assert.match(styleCss, /\.nearest-spot-toggle\s*\{[\s\S]*?background:\s*var\(--bg-glass\)[\s\S]*?color:\s*#9a6b22[\s\S]*?border:\s*1px solid var\(--border-light\)/i);
  assert.match(styleCss, /\[data-theme="dark"\]\s+\.nearest-spot-toggle\s*\{[\s\S]*?#142033/);
  assert.match(styleCss, /\.nearest-spot-status\s*\{/);
  assert.match(styleCss, /var\(--bg-glass-heavy\)/);
  assert.match(buttonsCss, /\.nearest-spot-toggle:hover\s*\{[\s\S]*?background:\s*#40271f[\s\S]*?color:\s*#ffffff/i);
  assert.match(buttonsCss, /\[data-theme="dark"\]\s+\.nearest-spot-toggle:hover\s*\{[\s\S]*?background:\s*#40271f[\s\S]*?color:\s*#f2c879/i);
  assert.match(buttonsCss, /\.nearest-spot-toggle:is\(:active,\s*\.is-touch-active\)\s*\{[\s\S]*?#e6d2a8/i);
  assert.match(buttonsCss, /\[data-theme="dark"\]\s+\.nearest-spot-toggle:is\(:active,\s*\.is-touch-active\)\s*\{[\s\S]*?#263852/);
  assert.match(buttonsCss, /\.nearest-spot-toggle:focus-visible\s*\{[\s\S]*?#9a6b22/i);
  assert.match(buttonsCss, /\[data-theme="dark"\]\s+\.nearest-spot-toggle:focus-visible\s*\{[\s\S]*?#f2c879/i);
  assert.match(touchSrc, /'\.nearest-spot-toggle'/);
});
