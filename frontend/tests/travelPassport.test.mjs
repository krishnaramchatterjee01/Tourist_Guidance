import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXPLORE_FEATURES } from '../src/data/exploreFeaturesData.js';
import { getLogicalPageKey } from '../src/utils/scrollPolicy.js';
import {
  PASSPORT_PRIVACY_DISCLOSURE,
  UNAVAILABLE_DESTINATION_MESSAGE
} from '../src/utils/passportMetrics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

function readFrontend(relPath) {
  return fs.readFileSync(path.join(frontendRoot, relPath), 'utf8');
}

describe('Travel Passport Phase 2 integration wiring & safety checks', () => {
  test('Route, stylesheet, and scrollPolicy key are wired properly', () => {
    const appSrc = readFrontend('src/App.jsx');
    const mainSrc = readFrontend('src/main.jsx');

    assert.match(appSrc, /import TravelPassport from '\.\/pages\/TravelPassport'/);
    assert.match(appSrc, /path="\/explore\/travel-passport"\s+element=\{<TravelPassport \/>\}/);
    assert.ok(
      appSrc.indexOf('/explore/travel-passport') < appSrc.indexOf('path="*"'),
      'TravelPassport route must appear before wildcard fallback'
    );
    assert.ok(mainSrc.includes("import './styles/travelPassport.css';"));
    assert.equal(getLogicalPageKey('/explore/travel-passport'), 'travel-passport');
    assert.equal(getLogicalPageKey('/explore/travel-passport/'), 'travel-passport');
  });

  test('Verbatim MVP privacy disclosure and delisted destination message match approved wording', () => {
    assert.equal(
      PASSPORT_PRIVACY_DISCLOSURE,
      'In the MVP, Passport visit records are stored locally in IndexedDB and are not submitted to the Explore India backend.'
    );
    assert.equal(
      UNAVAILABLE_DESTINATION_MESSAGE,
      'Destination no longer listed in the current public catalogue.'
    );

    const pageSrc = readFrontend('src/pages/TravelPassport.jsx');
    const modalSrc = readFrontend('src/components/passport/VisitRecordModal.jsx');
    const stampSrc = readFrontend('src/components/passport/PassportStampCard.jsx');

    assert.ok(pageSrc.includes('PASSPORT_PRIVACY_DISCLOSURE'));
    assert.ok(modalSrc.includes('PASSPORT_PRIVACY_DISCLOSURE'));
    assert.ok(pageSrc.includes('UNAVAILABLE_DESTINATION_MESSAGE'));
    assert.ok(stampSrc.includes('UNAVAILABLE_DESTINATION_MESSAGE'));
  });

  test('SpotDetail exposes Mark as Visited for eligible places and excludes informational_only spots', () => {
    const spotSrc = readFrontend('src/pages/SpotDetail.jsx');

    assert.ok(spotSrc.includes("import VisitRecordModal from '../components/passport/VisitRecordModal'"));
    assert.ok(spotSrc.includes("import passportStore from '../utils/passportStore'"));
    assert.ok(spotSrc.includes('id="sd-passport-visit-btn"'));
    assert.ok(spotSrc.includes('Mark as Visited'));
    assert.ok(spotSrc.includes("spot.publicationStatus === 'publishable' || spot.publicationStatus === 'publishable_with_advisory'"));
    assert.ok(spotSrc.includes('passportStore.createVisit'));
  });

  test('Travel Passport source avoids prohibited claims, unsafe sinks, localStorage primary persistence, and Math.random', () => {
    const files = [
      'src/utils/passportMetrics.js',
      'src/utils/passportStore.js',
      'src/components/passport/PassportStampCard.jsx',
      'src/components/passport/VisitRecordModal.jsx',
      'src/pages/TravelPassport.jsx'
    ];

    for (const rel of files) {
      const src = readFrontend(rel);
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      assert.equal(/dangerouslySetInnerHTML/i.test(codeOnly), false, `dangerouslySetInnerHTML forbidden in ${rel}`);
      assert.equal(/\binnerHTML\b/i.test(codeOnly), false, `innerHTML forbidden in ${rel}`);
      assert.equal(/\blocalStorage\b/.test(codeOnly), false, `localStorage forbidden in ${rel}`);
      assert.equal(/Math\.random\s*\(/.test(codeOnly), false, `Math.random forbidden in ${rel}`);
      assert.equal(/never leaves the device/i.test(src), false, `overstated privacy claim forbidden in ${rel}`);
      assert.equal(/verified state stamps/i.test(src), false, `verified state stamps claim forbidden in ${rel}`);
      assert.equal(/Konark\s*·\s*Odisha/i.test(src), false, `legacy Card 03 location forbidden in ${rel}`);
    }
  });

  test('VisitRecordModal reuses centralized scrollPolicy lock and Escape stack', () => {
    const modalSrc = readFrontend('src/components/passport/VisitRecordModal.jsx');
    assert.ok(modalSrc.includes('acquireScrollLock'));
    assert.ok(modalSrc.includes('releaseScrollLock'));
    assert.ok(modalSrc.includes('registerOverlayEscape'));
    assert.ok(modalSrc.includes('unregisterOverlayEscape'));
    assert.ok(modalSrc.includes('lastFailedContentKeyRef'));
    assert.ok(modalSrc.includes('operationIdRef'));
  });

  test('Explore Feature Card 03 uses approved copy and Cards 04-05 remain preview-only', () => {
    const card03 = EXPLORE_FEATURES.find((f) => f.id === 'travel-passport');
    const card04 = EXPLORE_FEATURES.find((f) => f.id === 'seasonal-explorer');
    const card05 = EXPLORE_FEATURES.find((f) => f.id === 'offline-guide');

    assert.ok(card03);
    assert.equal(card03.locationLabel, 'Journey Log');
    assert.equal(
      card03.description,
      'Record your journeys, collect destination-inspired digital stamps, and preserve your personal travel history across India.'
    );
    assert.equal(card03.futureRoute, '/explore/travel-passport');
    assert.equal(/verified state stamps|Konark/i.test(`${card03.locationLabel} ${card03.description}`), false);

    assert.equal(Boolean(card04?.isAvailable), false);
    assert.equal(Boolean(card05?.isAvailable), false);
  });
});
