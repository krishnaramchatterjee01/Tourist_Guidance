import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXPLORE_FEATURES,
  FEATURE_CARDS_COUNT,
  resolveCircularOffset,
  computeFeatureDeckMetrics,
  getDeckSlotTransform,
  resolveFeatureCardAction
} from '../src/data/exploreFeaturesData.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 1 Explore Feature Card Experience Suite', () => {
  test('Defines exactly five ordered feature cards without Near Me duplication and with vetted photography attribution', () => {
    assert.equal(FEATURE_CARDS_COUNT, 5);
    assert.equal(EXPLORE_FEATURES.length, 5);

    assert.deepEqual(
      EXPLORE_FEATURES.map((f) => [f.number, f.id, f.title, f.targetPhase]),
      [
        ['01', 'perfect-match', 'Perfect Match', 2],
        ['02', 'hidden-gems', 'Hidden Gems', 3],
        ['03', 'travel-passport', 'Travel Passport', 4],
        ['04', 'seasonal-explorer', 'Seasonal Explorer', 5],
        ['05', 'offline-guide', 'Offline Guide', 6]
      ]
    );

    const seenImages = new Set();
    for (const card of EXPLORE_FEATURES) {
      assert.equal(/near\s*me|nearest/i.test(card.title), false);
      assert.ok(card.description.length > 20);
      assert.equal(card.highlights.length, 4);
      assert.match(card.image.src, /^https:\/\/upload\.wikimedia\.org\//);
      assert.equal(seenImages.has(card.image.src), false, `Duplicate image on ${card.id}`);
      seenImages.add(card.image.src);
      assert.ok(card.image.attribution.length > 10);
      assert.ok(card.image.onlineImageId > 0);
      if (card.id === 'perfect-match') {
        assert.equal(card.isAvailable, true);
        assert.equal(card.futureRoute, '/explore/perfect-match');
      } else if (card.id === 'hidden-gems') {
        assert.equal(card.isAvailable, true);
        assert.equal(card.futureRoute, '/explore/hidden-gems');
        assert.equal(/meghalaya|nongriat/i.test(card.locationLabel), false);
      } else if (card.id === 'travel-passport') {
        assert.equal(card.isAvailable, true);
        assert.equal(card.futureRoute, '/explore/travel-passport');
        assert.equal(/konark|odisha/i.test(card.locationLabel), false);
      } else {
        assert.equal(Boolean(card.isAvailable), false);
      }
    }
  });

  test('resolveCircularOffset maintains symmetric [-2, +2] 5-card coverflow coordinates across rotations', () => {
    for (let active = 0; active < 5; active += 1) {
      const offsets = [0, 1, 2, 3, 4].map((idx) => resolveCircularOffset(idx, active, 5));
      const sorted = [...offsets].sort((a, b) => a - b);
      assert.deepEqual(sorted, [-2, -1, 0, 1, 2]);
      assert.equal(offsets[active], 0);
    }
  });

  test('computeFeatureDeckMetrics scales all 9 responsive widths within viewport without horizontal overflow', () => {
    const widths = [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920];
    for (const w of widths) {
      const m = computeFeatureDeckMetrics(w);
      const outerGeom = getDeckSlotTransform(2, m);
      const fullHalfSpan = Math.abs(outerGeom.x) + (m.cardWidth * outerGeom.scale) / 2;
      assert.ok(
        fullHalfSpan * 2 <= w,
        `Deck span ${(fullHalfSpan * 2).toFixed(1)}px must fit within ${w}px viewport`
      );
      assert.ok(m.stageHeight > m.cardHeight);
    }
    // Enlarged card metrics remain ~8-10% above baseline while fitting all 9 responsive widths
    assert.equal(computeFeatureDeckMetrics(1440).cardWidth, 320);
    assert.equal(computeFeatureDeckMetrics(1440).cardHeight, 468);
  });

  test('Discover.jsx hosts ExploreFeaturesHero with once-only entrance, enlarged cards, and safe Perfect Match navigation while Explore.jsx retains legacy directory', () => {
    const mainJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'App.jsx'), 'utf8');
    const discoverSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'Discover.jsx'), 'utf8');
    const exploreSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'Explore.jsx'), 'utf8');
    const heroSrc = fs.readFileSync(
      path.join(frontendRoot, 'src', 'components', 'ExploreFeaturesHero.jsx'),
      'utf8'
    );
    const cardSrc = fs.readFileSync(
      path.join(frontendRoot, 'src', 'components', 'ExploreFeatureCard.jsx'),
      'utf8'
    );
    const cssSrc = fs.readFileSync(
      path.join(frontendRoot, 'src', 'styles', 'exploreFeatures.css'),
      'utf8'
    );

    assert.equal(mainJsx.includes("./styles/exploreFeatures.css"), true);
    assert.match(appSrc, /path="\/discover"/);
    assert.match(appSrc, /<Discover \/>/);
    assert.match(discoverSrc, /<ExploreFeaturesHero \/>/);

    // Phase 2 relocation: ExploreFeaturesHero mounts solely on /discover (no double mount)
    assert.equal(exploreSrc.includes('<ExploreFeaturesHero />'), false);

    // Transitional Phase 2 preservation: Explore.jsx retains directory-hero, search, and #explore-grid
    const dirPos = exploreSrc.indexOf('className="directory-hero"');
    const gridPos = exploreSrc.indexOf('id="explore-grid"');
    assert.ok(dirPos > 0 && gridPos > dirPos);
    assert.match(exploreSrc, /id="explore-search-input"/);
    assert.match(exploreSrc, /family:\s*'explore-card'/);

    // Removed visual clutter elements must stay absent while preserving continuous autoplay & interactions
    assert.equal(/CURATED TRAVEL SUITE/i.test(heroSrc), false);
    assert.equal(heroSrc.includes('ef-eyebrow'), false);
    assert.equal(heroSrc.includes('ef-autoplay-toggle'), false);
    assert.equal(heroSrc.includes('ef-interaction-hint'), false);
    assert.equal(cssSrc.includes('ef-eyebrow'), false);
    assert.equal(cssSrc.includes('ef-autoplay-toggle'), false);
    assert.equal(cssSrc.includes('ef-interaction-hint'), false);
    assert.match(heroSrc, /AUTOPLAY_INTERVAL_MS/);
    assert.match(heroSrc, /isAutoplayActive/);

    // Hero wires GSAP Stage A & B timeline cleanly before Stage C autoplay & honors reduced motion & home bg asset
    assert.match(heroSrc, /\/images\/home-adventure-section-background\.webp/);
    assert.match(heroSrc, /gsap\.context/);
    assert.match(heroSrc, /data-animation-stage=\{stage\}/);
    assert.match(heroSrc, /stage === 'ready'/);
    assert.match(heroSrc, /prefers-reduced-motion: reduce/);
    assert.match(heroSrc, /ArrowLeft/);
    assert.match(heroSrc, /ArrowRight/);

    // GSAP-safe centering: never use individual CSS translate:-50% -50% on .ef-card-slot
    assert.equal(/\.ef-card-slot\s*\{[^}]*\btranslate\s*:/.test(cssSrc), false);
    assert.match(cssSrc, /\.ef-card-slot\s*\{[^}]*inset:\s*0;[^}]*margin:\s*auto;/);
    assert.match(heroSrc, /clearProps:\s*'translate,rotate,scale'/);

    // Once-only tab-session entrance guard & zero-flash GSAP -> React handoff
    assert.match(heroSrc, /hasExploreEntrancePlayedThisSession/);
    assert.match(heroSrc, /data-transitions-ready/);
    assert.match(heroSrc, /transformPerspective:\s*1100/);
    assert.equal(/clearProps:\s*'transform,opacity,zIndex'/.test(heroSrc), false);
    assert.match(cssSrc, /data-transitions-ready="false"/);

    // Navigation wired exclusively for available feature card (Perfect Match) with drag/swipe guards
    assert.match(heroSrc, /useNavigate/);
    assert.match(heroSrc, /resolveFeatureCardAction/);
    assert.match(heroSrc, /suppressClickUntilRef/);
    assert.match(heroSrc, /DRAG_CLICK_SUPPRESS_PX/);
    assert.match(cardSrc, /feature\.isAvailable/);
    assert.match(cardSrc, /ef-card-live-tag/);
    assert.equal(cardSrc.includes('<Link'), false);
    assert.match(cardSrc, /aria-expanded/);

    // Scoped stylesheet uses Dark Mode & reduced-motion safeguards
    assert.match(cssSrc, /\[data-theme="dark"\]\s+\.explore-features-section/);
    assert.match(cssSrc, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  test('resolveFeatureCardAction navigates only on intentional ready-state clicks for Perfect Match and protects drag/swipe/flank/other cards', () => {
    const perfectMatch = EXPLORE_FEATURES[0];
    const otherCards = EXPLORE_FEATURES.slice(1);

    // 1. Intentional click/Enter on centered Perfect Match navigates to /explore/perfect-match
    assert.deepEqual(
      resolveFeatureCardAction({ feature: perfectMatch, offset: 0, stage: 'ready' }),
      { type: 'navigate', route: '/explore/perfect-match' }
    );

    // 2. Clicking flank Perfect Match centers it instead of jumping immediately
    assert.deepEqual(
      resolveFeatureCardAction({ feature: perfectMatch, offset: -1, stage: 'ready' }),
      { type: 'focus', route: null }
    );

    // 3. Drag, swipe suppression, autoplay wrap, or pre-ready entrance never trigger navigation
    assert.deepEqual(
      resolveFeatureCardAction({ feature: perfectMatch, offset: 0, stage: 'ready', isDragging: true }),
      { type: 'ignore', route: null }
    );
    assert.deepEqual(
      resolveFeatureCardAction({ feature: perfectMatch, offset: 0, stage: 'ready', clickSuppressed: true }),
      { type: 'ignore', route: null }
    );
    assert.deepEqual(
      resolveFeatureCardAction({ feature: perfectMatch, offset: 0, stage: 'ready', isWrappingBack: true }),
      { type: 'ignore', route: null }
    );
    assert.deepEqual(
      resolveFeatureCardAction({ feature: perfectMatch, offset: 0, stage: 'entering' }),
      { type: 'toggle-preview', route: null }
    );

    // 4. Cards 02 (Hidden Gems) and 03 (Travel Passport) are now navigable; Cards 04–05 remain non-navigating previews
    const hiddenGems = EXPLORE_FEATURES.find((f) => f.id === 'hidden-gems');
    const travelPassport = EXPLORE_FEATURES.find((f) => f.id === 'travel-passport');
    const previewOnlyCards = otherCards.filter(
      (f) => f.id !== 'hidden-gems' && f.id !== 'travel-passport'
    );

    assert.deepEqual(
      resolveFeatureCardAction({ feature: hiddenGems, offset: 0, stage: 'ready' }),
      { type: 'navigate', route: '/explore/hidden-gems' }
    );
    assert.deepEqual(
      resolveFeatureCardAction({ feature: hiddenGems, offset: 0, stage: 'ready', isDragging: true }),
      { type: 'ignore', route: null }
    );
    assert.deepEqual(
      resolveFeatureCardAction({ feature: hiddenGems, offset: 1, stage: 'ready' }),
      { type: 'focus', route: null }
    );

    assert.deepEqual(
      resolveFeatureCardAction({ feature: travelPassport, offset: 0, stage: 'ready' }),
      { type: 'navigate', route: '/explore/travel-passport' }
    );
    assert.deepEqual(
      resolveFeatureCardAction({ feature: travelPassport, offset: 0, stage: 'ready', isDragging: true }),
      { type: 'ignore', route: null }
    );
    assert.deepEqual(
      resolveFeatureCardAction({ feature: travelPassport, offset: 1, stage: 'ready' }),
      { type: 'focus', route: null }
    );

    for (const card of previewOnlyCards) {
      assert.deepEqual(
        resolveFeatureCardAction({ feature: card, offset: 0, stage: 'ready' }),
        { type: 'toggle-preview', route: null },
        `${card.id} must remain non-navigating`
      );
      assert.deepEqual(
        resolveFeatureCardAction({ feature: card, offset: 1, stage: 'ready' }),
        { type: 'focus', route: null }
      );
    }
  });
});
