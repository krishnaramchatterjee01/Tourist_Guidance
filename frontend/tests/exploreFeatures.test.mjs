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
  getDeckSlotTransform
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
  });

  test('Explore.jsx mounts ExploreFeaturesHero above preserved Curated Destinations directory without broken Phase 2–6 links', () => {
    const mainJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');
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

    // Explore.jsx renders feature showcase ABOVE existing directory-hero & #explore-grid
    const featPos = exploreSrc.indexOf('<ExploreFeaturesHero />');
    const dirPos = exploreSrc.indexOf('className="directory-hero"');
    const gridPos = exploreSrc.indexOf('id="explore-grid"');
    assert.ok(featPos > 0 && dirPos > featPos && gridPos > dirPos);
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

    // No unfinished Phase 2–6 <Link> or navigation in card component
    assert.equal(cardSrc.includes('futureRoute'), false);
    assert.equal(cardSrc.includes('<Link'), false);
    assert.match(cardSrc, /aria-expanded/);

    // Scoped stylesheet uses Dark Mode & reduced-motion safeguards
    assert.match(cssSrc, /\[data-theme="dark"\]\s+\.explore-features-section/);
    assert.match(cssSrc, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });
});
