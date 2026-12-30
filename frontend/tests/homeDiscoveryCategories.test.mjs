import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CANONICAL_INTEREST_SLUGS,
  HOME_DISCOVERY_CATEGORIES,
  PERFECT_MATCH_ROUTE,
  buildPerfectMatchInterestUrl,
  validateHomeDiscoveryCategories,
  buildHomeDiscoverySlides
} from '../src/data/homeDiscoveryCategories.js';
import {
  PUBLIC_PLACEHOLDER_URL,
  isPlaceholderUrl,
  buildImageCandidates
} from '../src/utils/imageFallbackCore.js';
import {
  computeAttractionsLayout,
  computeRevealStartIndex,
  getAttractionsVisibleCount,
  normalizeAttractionSlides,
  wrapLoopX
} from '../src/utils/attractionsCarousel.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(frontendRoot, '..');

const APPROVED_SEQUENCE = [
  { id: 'heritage', title: 'Heritage', interestSlug: 'heritage-history' },
  { id: 'nature', title: 'Nature', interestSlug: 'nature-scenic' },
  { id: 'mountain', title: 'Mountain', interestSlug: 'mountains-hills' },
  { id: 'waterfalls', title: 'Waterfalls', interestSlug: 'waterfalls-lakes' },
  { id: 'lake', title: 'Lake', interestSlug: 'waterfalls-lakes' },
  { id: 'wildlife-eco', title: 'Wildlife Eco', interestSlug: 'wildlife-eco' },
  { id: 'beaches-coast', title: 'Beaches & Coast', interestSlug: 'beaches-coast' },
  { id: 'spiritual', title: 'Spiritual', interestSlug: 'spiritual-pilgrimage' },
  { id: 'adventure', title: 'Adventure', interestSlug: 'adventure-trekking' },
  { id: 'culture-crafts', title: 'Culture & Crafts', interestSlug: 'culture-crafts' },
  { id: 'urban-leisure', title: 'Urban Leisure', interestSlug: 'urban-leisure' },
  { id: 'tea-rural', title: 'Tea & Rural', interestSlug: 'tea-rural' }
];

function readBackendCanonicalInterestSlugs() {
  const taxonomySrc = fs.readFileSync(
    path.join(repoRoot, 'backend', 'src', 'services', 'destinationTaxonomy.js'),
    'utf8'
  );
  const blockMatch = taxonomySrc.match(/export const INTEREST_OPTIONS = Object\.freeze\(\[([\s\S]*?)\]\);/);
  assert.ok(blockMatch, 'Could not locate INTEREST_OPTIONS in destinationTaxonomy.js');
  return [...blockMatch[1].matchAll(/slug:\s*'([^']+)'/g)].map((m) => m[1]);
}

describe('Homepage Discovery Categories Data & Taxonomy Integrity', () => {
  test('Contains exactly 12 approved cards in exact approved order with 12 unique IDs and 11 canonical interests', () => {
    const result = validateHomeDiscoveryCategories(HOME_DISCOVERY_CATEGORIES);
    assert.equal(result.valid, true, result.errors.join('; '));
    assert.equal(result.totalCards, 12);
    assert.equal(result.uniqueIds, 12);
    assert.equal(result.uniqueInterests, 11);

    assert.deepEqual(
      HOME_DISCOVERY_CATEGORIES.map(({ id, title, interestSlug }) => ({ id, title, interestSlug })),
      APPROVED_SEQUENCE
    );

    for (const cat of HOME_DISCOVERY_CATEGORIES) {
      assert.equal(typeof cat.description, 'string');
      assert.ok(cat.description.trim().length > 10, `Missing description on ${cat.id}`);
    }
  });

  test('CANONICAL_INTEREST_SLUGS matches backend destinationTaxonomy.js INTEREST_OPTIONS exactly', () => {
    const backendSlugs = readBackendCanonicalInterestSlugs();
    assert.equal(backendSlugs.length, 11);
    assert.deepEqual([...CANONICAL_INTEREST_SLUGS], backendSlugs);
  });

  test('Waterfalls and Lake remain separate visual cards sharing waterfalls-lakes', () => {
    const waterfalls = HOME_DISCOVERY_CATEGORIES.find((c) => c.id === 'waterfalls');
    const lake = HOME_DISCOVERY_CATEGORIES.find((c) => c.id === 'lake');
    assert.ok(waterfalls && lake);
    assert.notEqual(waterfalls.id, lake.id);
    assert.notEqual(waterfalls.title, lake.title);
    assert.equal(waterfalls.interestSlug, 'waterfalls-lakes');
    assert.equal(lake.interestSlug, 'waterfalls-lakes');
  });

  test('validateHomeDiscoveryCategories rejects unsupported slugs, duplicate IDs, and missing fields', () => {
    const invalid = [
      { id: 'heritage', title: 'Heritage', description: 'Valid desc.', interestSlug: 'heritage-history' },
      { id: 'heritage', title: 'Duplicate ID', description: 'Valid desc.', interestSlug: 'made-up-slug' },
      { id: '', title: '', description: '', interestSlug: '' }
    ];
    const check = validateHomeDiscoveryCategories(invalid);
    assert.equal(check.valid, false);
    assert.ok(check.errors.some((e) => e.includes('Duplicate category id')));
    assert.ok(check.errors.some((e) => e.includes('unsupported interestSlug')));
    assert.ok(check.errors.some((e) => e.includes('missing a non-empty id')));
  });
});

describe('Adapter Contract, Direct Perfect Match URLs, Self-Hosted Assets & Manifest', () => {
  test('buildPerfectMatchInterestUrl validates canonical slugs and builds safe URLs', () => {
    for (const slug of CANONICAL_INTEREST_SLUGS) {
      assert.equal(buildPerfectMatchInterestUrl(slug), `${PERFECT_MATCH_ROUTE}?interest=${slug}`);
      assert.equal(buildPerfectMatchInterestUrl(`  ${slug.toUpperCase()}  `), `${PERFECT_MATCH_ROUTE}?interest=${slug}`);
    }
    assert.equal(buildPerfectMatchInterestUrl('invalid-slug'), null);
    assert.equal(buildPerfectMatchInterestUrl(''), null);
    assert.equal(buildPerfectMatchInterestUrl(null), null);
    assert.equal(buildPerfectMatchInterestUrl('waterfalls-lakes'), '/explore/perfect-match?interest=waterfalls-lakes');
    assert.throws(() =>
      buildHomeDiscoverySlides([{ id: 'bad', title: 'Bad', description: 'Bad', interestSlug: 'nope' }])
    );
  });

  test('buildHomeDiscoverySlides preserves required fields, direct Perfect Match targetUrl, self-hosted responsive AVIF/WebP/JPEG sets, placeholder fallback, and zero CIMS metadata', () => {
    const slides = normalizeAttractionSlides(buildHomeDiscoverySlides(HOME_DISCOVERY_CATEGORIES));
    assert.equal(slides.length, 12);

    const seenPrimaryImages = new Set();
    for (const slide of slides) {
      assert.ok(slide.id);
      assert.ok(slide.title);
      assert.equal(slide.destination, slide.title);
      assert.equal(slide.name, slide.title);
      assert.ok(slide.description);
      assert.equal(slide.desc, slide.description);
      assert.ok(CANONICAL_INTEREST_SLUGS.includes(slide.interestSlug));
      assert.equal(slide.category, slide.interestSlug);
      assert.equal(slide.targetUrl, `/explore/perfect-match?interest=${slide.interestSlug}`);
      assert.equal(slide.targetUrl.includes('/explore?'), false);

      // Primary image must be a unique self-hosted JPG fallback, NOT placeholder or remote Wikimedia URL
      assert.equal(slide.image, `/images/discovery/${slide.id}/${slide.id}-480x720.jpg`);
      assert.equal(isPlaceholderUrl(slide.image), false);
      assert.equal(/^https?:\/\//i.test(slide.image), false);
      assert.equal(seenPrimaryImages.has(slide.image), false, `Duplicate image on ${slide.id}`);
      seenPrimaryImages.add(slide.image);

      // Neutral placeholder retained strictly as error fallback
      assert.equal(slide.placeholderImage, PUBLIC_PLACEHOLDER_URL);

      // Responsive image sets
      assert.ok(slide.responsiveImages);
      assert.match(slide.responsiveImages.avifSrcSet, /320x480\.avif 320w, .*480x720\.avif 480w, .*720x1080\.avif 720w/);
      assert.match(slide.responsiveImages.webpSrcSet, /320x480\.webp 320w, .*480x720\.webp 480w, .*720x1080\.webp 720w/);
      assert.match(slide.responsiveImages.jpgSrcSet, /320x480\.jpg 320w, .*480x720\.jpg 480w, .*720x1080\.jpg 720w/);
      assert.equal(slide.responsiveImages.fallbackSrc, slide.image);
      assert.ok(slide.responsiveImages.sizes.includes('238px'));

      // Zero old CIMS metadata leakage
      assert.equal(slide.onlineImageId, null);
      assert.equal(slide.backupImage, null);
      assert.equal(slide.attribution, null);
    }

    // Waterfalls and Lake must use distinct image assets
    const waterfalls = slides.find((s) => s.id === 'waterfalls');
    const lake = slides.find((s) => s.id === 'lake');
    assert.notEqual(waterfalls.image, lake.image);
  });

  test('All 108 generated variants exist on disk with exact naming, valid manifest, SHA-256, and Valley of Flowers dual credit', () => {
    const manifestPath = path.join(frontendRoot, 'src', 'data', 'discoveryImageCredits.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.totalCategories, 12);
    assert.equal(manifest.totalVariants, 108);
    assert.equal(manifest.totalSkippedVariants, 0);
    assert.equal(manifest.images.length, 12);

    const discoveryRoot = path.join(frontendRoot, 'public', 'images', 'discovery');
    const diskFiles = [];
    for (const cat of HOME_DISCOVERY_CATEGORIES) {
      const catDir = path.join(discoveryRoot, cat.id);
      assert.equal(fs.existsSync(catDir), true, `Missing asset dir for ${cat.id}`);
      const files = fs.readdirSync(catDir);
      assert.equal(files.length, 9, `Expected 9 variants in ${cat.id}, got ${files.length}`);
      for (const f of files) {
        assert.equal(f.includes('original'), false, `Original must not sit in public dir: ${f}`);
        diskFiles.push(`${cat.id}/${f}`);
      }

      const rec = manifest.images.find((r) => r.categoryId === cat.id);
      assert.ok(rec, `Missing manifest entry for ${cat.id}`);
      assert.match(rec.originalSha256, /^[0-9a-f]{64}$/);
      assert.ok(rec.sourcePageUrl.startsWith('https://commons.wikimedia.org/wiki/File:'));
      assert.ok(rec.directFileUrl.startsWith('https://upload.wikimedia.org/wikipedia/commons/'));
      assert.equal(rec.directFileUrl.includes('utm_'), false);
      assert.ok(rec.licenseUrl.startsWith('http'));
      assert.equal(rec.outputs.length, 9);
      assert.equal(rec.skipped.length, 0);
      assert.ok(rec.cropRectangle.width > 0 && rec.cropRectangle.height > 0);
      const cropRatio = rec.cropRectangle.width / rec.cropRectangle.height;
      assert.ok(Math.abs(cropRatio - 2 / 3) < 0.002, `Crop ratio drift on ${cat.id}: ${cropRatio}`);

      for (const out of rec.outputs) {
        const abs = path.join(frontendRoot, 'public', out.path.replace(/^\//, ''));
        assert.equal(fs.existsSync(abs), true, `Missing output ${out.path}`);
        assert.ok(fs.statSync(abs).size > 0);
        assert.ok(out.width <= rec.cropRectangle.width && out.height <= rec.cropRectangle.height, `Upscale detected on ${out.path}`);
      }
    }
    assert.equal(diskFiles.length, 108);

    // Valley of Flowers must preserve both original and derivative creators
    const nature = manifest.images.find((r) => r.categoryId === 'nature');
    assert.equal(nature.attributionChain.length, 2);
    assert.equal(nature.attributionChain[0].name, 'Rohit Sharma');
    assert.equal(nature.attributionChain[1].name, 'UnpetitproleX');

    // Public placeholder must still exist intact
    assert.equal(fs.existsSync(path.join(frontendRoot, 'public', 'images', 'destination-placeholder.svg')), true);
  });

  test('Public /credits route, Footer link, scrollPolicy key, and DiscoveryCategoryPicture wiring are present', () => {
    const appSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'App.jsx'), 'utf8');
    assert.match(appSrc, /path="\/credits"/);
    assert.match(appSrc, /<Credits \/>/);

    const footerSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'Footer.jsx'), 'utf8');
    assert.match(footerSrc, /to="\/credits"/);
    assert.match(footerSrc, /Image Credits/);

    const scrollSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'utils', 'scrollPolicy.js'), 'utf8');
    assert.match(scrollSrc, /normalizedPath === '\/credits'/);

    const creditsSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'Credits.jsx'), 'utf8');
    assert.match(creditsSrc, /discoveryImageCredits\.json/);
    assert.match(creditsSrc, /attributionChain/);

    const attSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'AttractionsSection.jsx'), 'utf8');
    assert.match(attSrc, /DiscoveryCategoryPicture/);
    assert.match(attSrc, /SmartImage/);
    assert.match(attSrc, /<Link[\s\S]*?to=\{destUrl\}[\s\S]*?className="attraction-card-trigger"/);
    assert.match(attSrc, /dest\.targetUrl \|\| dest\.buttonUrl \|\| '\/explore'/);
    assert.match(attSrc, /suppressClickUntilRef\.current/);
    assert.match(attSrc, /onDragStart=\{\(e\) => e\.preventDefault\(\)\}/);
    assert.doesNotMatch(attSrc, /attraction-explore-btn/);
    assert.doesNotMatch(attSrc, /selectedFlatIdx/);
    assert.doesNotMatch(attSrc, /handleCardSelect/);
    assert.doesNotMatch(attSrc, /suppressOutsideClearUntilRef/);
  });
});

describe('Homepage Integration & Shared System Preservation', () => {
  test('Home.jsx decouples #attractions from /api/destinations and home-explore-slider while preserving Top Places /api/featured', () => {
    const homeSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'Home.jsx'), 'utf8');
    assert.match(homeSrc, /HOME_DISCOVERY_CATEGORIES/);
    assert.match(homeSrc, /buildHomeDiscoverySlides/);
    assert.doesNotMatch(homeSrc, /getDestinations/);
    assert.doesNotMatch(homeSrc, /selectAttractionsSource/);
    assert.doesNotMatch(homeSrc, /featured\.explore/);
    assert.match(homeSrc, /getFeaturedDestinations/);
    assert.match(homeSrc, /setTopPlaces\(featuredData\?\.topPlaces \|\| \[\]\)/);

    // #attractions must render immediately without gating on loading or error
    assert.match(homeSrc, /\{exploreSlides\.length > 0 && \(\s*<AttractionsSection/);
    assert.match(homeSrc, /\{!loading && !error && topPlacesSlides\.length > 0 && \(\s*<TravelDiariesSection/);
  });

  test('Preserves AttractionsSection carousel constants, Explore Directory, and collection APIs', () => {
    const attSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'AttractionsSection.jsx'), 'utf8');
    assert.match(attSrc, /const SET_COUNT = 5;/);
    assert.match(attSrc, /const MIDDLE_SET_INDEX = 2;/);
    assert.match(attSrc, /const AUTOPLAY_INTERVAL_MS = 2000;/);
    assert.match(attSrc, /const SLIDE_DURATION_MS = 420;/);
    assert.match(attSrc, /Math\.abs\(dx\) >= 36/);
    assert.match(attSrc, /Date\.now\(\) \+ 250/);

    const exploreSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'Explore.jsx'), 'utf8');
    assert.match(exploreSrc, /getDestinations/);
    assert.match(exploreSrc, /id="explore-grid"/);

    const apiRoutesSrc = fs.readFileSync(path.join(repoRoot, 'backend', 'src', 'routes', 'api.js'), 'utf8');
    assert.match(apiRoutesSrc, /router\.get\('\/destinations'/);
    assert.match(apiRoutesSrc, /router\.get\('\/top-places'/);
    assert.match(apiRoutesSrc, /router\.get\('\/featured'/);
  });
});

describe('12-Card Carousel Responsive Layout & Seamless Loop Verification', () => {
  const viewportWidths = [
    { viewportWidth: 320, containerInnerWidth: 296, expectedVisible: 2 },
    { viewportWidth: 360, containerInnerWidth: 336, expectedVisible: 2 },
    { viewportWidth: 390, containerInnerWidth: 366, expectedVisible: 2 },
    { viewportWidth: 430, containerInnerWidth: 406, expectedVisible: 2 },
    { viewportWidth: 768, containerInnerWidth: 718, expectedVisible: 3 },
    { viewportWidth: 1024, containerInnerWidth: 974, expectedVisible: 3 },
    { viewportWidth: 1280, containerInnerWidth: 1222, expectedVisible: 5 },
    { viewportWidth: 1440, containerInnerWidth: 1272, expectedVisible: 5 },
    { viewportWidth: 1920, containerInnerWidth: 1272, expectedVisible: 5 }
  ];

  test('All 9 target viewports preserve exact visible counts, integer widths, overflow loop eligibility, and gap > padX', () => {
    for (const vp of viewportWidths) {
      assert.equal(getAttractionsVisibleCount(vp.viewportWidth), vp.expectedVisible);
      const layout = computeAttractionsLayout({
        viewportWidth: vp.viewportWidth,
        containerInnerWidth: vp.containerInnerWidth,
        itemCount: 12
      });
      assert.equal(layout.visibleCount, vp.expectedVisible);
      assert.equal(Number.isInteger(layout.cardWidth), true);
      assert.equal(layout.hasOverflow, true);
      assert.equal(layout.maxIndex, 12 - vp.expectedVisible);
      assert.ok(layout.gap > layout.padX);
      assert.ok(layout.trackWidth <= vp.containerInnerWidth);
    }

    // Verify exact desktop default baseline (238 x 357)
    const desktop = computeAttractionsLayout({
      viewportWidth: 1440,
      containerInnerWidth: 1272,
      itemCount: 12
    });
    assert.equal(desktop.cardWidth, 238);
    assert.equal(desktop.cardHeight, 357);
    assert.equal(desktop.gap, 16);
    assert.equal(desktop.padX, 8);
  });

  test('Seamless wrapLoopX cycles cleanly across all 12 logical cards forward and backward with zero lost or duplicated cards', () => {
    const layout = computeAttractionsLayout({
      viewportWidth: 1440,
      containerInnerWidth: 1272,
      itemCount: 12
    });
    const n = 12;
    const setLen = n * layout.stepWidth;

    // Forward across 2 full cycles (24 steps)
    let x = -2 * setLen;
    const forwardSeen = [];
    for (let step = 0; step < 24; step += 1) {
      x -= layout.stepWidth;
      const wrapped = wrapLoopX(x, setLen);
      x = wrapped.x;
      assert.ok(x >= -3 * setLen && x <= -setLen);
      const startIdx = (Math.round((-2 * setLen - x) / layout.stepWidth) % n + n) % n;
      forwardSeen.push(startIdx);
    }
    assert.deepEqual(
      forwardSeen,
      Array.from({ length: 24 }, (_, i) => (i + 1) % n)
    );

    // Reverse from index 0 across boundary to index 11 and back through all 12 cards
    x = -2 * setLen;
    const reverseSeen = [];
    for (let step = 0; step < 24; step += 1) {
      x += layout.stepWidth;
      const wrapped = wrapLoopX(x, setLen);
      x = wrapped.x;
      assert.ok(x >= -3 * setLen && x <= -setLen);
      const startIdx = (Math.round((-2 * setLen - x) / layout.stepWidth) % n + n) % n;
      reverseSeen.push(startIdx);
    }
    assert.deepEqual(
      reverseSeen,
      Array.from({ length: 24 }, (_, i) => ((n - 1 - i) % n + n) % n)
    );

    // computeRevealStartIndex reaches every card cleanly
    for (let idx = 0; idx < 12; idx += 1) {
      const start = computeRevealStartIndex(idx, { currentStartIndex: 0, visibleCount: 5, itemCount: 12 });
      assert.ok(start >= 0 && start < 12);
    }
  });
});
