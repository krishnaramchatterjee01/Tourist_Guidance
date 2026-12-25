import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 8 Premium Button Design System & Micro-Interaction Suite', () => {
  test('Centralized buttons.css defines all 4 primary families, 7 secondary palettes, dark tokens, hover-capability & reduced-motion guards', () => {
    const buttonsCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'buttons.css'), 'utf8');
    const mainJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');

    assert.equal(mainJsx.includes("./styles/buttons.css"), true);

    // 4 primary families
    assert.match(buttonsCss, /#065f46[\s\S]*?#047857/i);
    assert.match(buttonsCss, /#115e59[\s\S]*?#0f766e/i);
    assert.match(buttonsCss, /#b38d4e[\s\S]*?#e8d5ae/i);
    assert.match(buttonsCss, /#39290e/i);
    assert.match(buttonsCss, /#9a3412[\s\S]*?#c2410c/i);

    // 7 secondary palettes
    for (const hex of ['#e4efe5', '#f5e9d1', '#ddf0ec', '#f8e5da', '#f5e1e7', '#ede7f6', '#e9edf2']) {
      assert.equal(buttonsCss.toLowerCase().includes(hex), true, `Expected secondary background token ${hex}`);
    }

    // Dark theme overrides, hover capability isolation, and reduced motion
    assert.match(buttonsCss, /\[data-theme="dark"\]/);
    assert.match(buttonsCss, /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
    assert.match(buttonsCss, /@media\s*\(hover:\s*none\),\s*\(pointer:\s*coarse\)/);
    assert.match(buttonsCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  test('Navbar Option D preserves clean Explore India branding (no star icon) and maps route themes accurately', () => {
    const navbarSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'Navbar.jsx'), 'utf8');

    // No star symbol inserted into brand logo
    const logoBlock = navbarSrc.match(/className="logo"[\s\S]*?<\/Link>/)?.[0] || '';
    assert.equal(logoBlock.includes('Explore India'), true);
    assert.equal(/[★✦⭐]/.test(logoBlock), false);

    // Option D route attributes on desktop and mobile links + nested route matching
    for (const routeTheme of ['home', 'states', 'top-places', 'explore']) {
      const count = navbarSrc.split(`data-nav-theme="${routeTheme}"`).length - 1;
      assert.equal(count, 2, `Expected desktop + mobile data-nav-theme="${routeTheme}"`);
    }
    assert.equal(navbarSrc.includes("location.pathname.startsWith('/district')"), true);
    assert.equal(navbarSrc.includes("location.pathname.startsWith('/places/')"), true);
  });

  test('Category buttons stay neutral when navigation-only and expose semantic categories without inline accent overrides', () => {
    const statesSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'States.jsx'), 'utf8');
    const regionCardSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'RegionCard.jsx'), 'utf8');
    const districtPlacesSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'DistrictPlaces.jsx'), 'utf8');
    const exploreSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'Explore.jsx'), 'utf8');
    const topPlacesSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'TopPlaces.jsx'), 'utf8');

    assert.equal(statesSrc.includes('states-category-btn--primary'), false);
    assert.equal(statesSrc.includes('data-category={tab.key}'), true);
    assert.equal(regionCardSrc.includes("background: 'var(--accent)'"), false);
    assert.equal(districtPlacesSrc.includes('data-category={cat.key}'), true);
    assert.equal(exploreSrc.includes('className="explore-page"'), true);
    assert.equal(topPlacesSrc.includes('className="top-places-page"'), true);
  });

  test('Destination card refinements enforce Sunshine Yellow / Golden Explore button, 44/56 width hierarchy, and category overlay removal without losing Offbeat/filtering', () => {
    const buttonsCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'buttons.css'), 'utf8');
    const districtsCss = fs.readFileSync(path.join(frontendRoot, 'districts.css'), 'utf8');
    const districtPlacesSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'DistrictPlaces.jsx'), 'utf8');
    const districtDetailSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'DistrictDetail.jsx'), 'utf8');

    // Task 1: Sunshine Yellow default + Golden Gradient hover + no emerald override on .btn-detail:hover
    assert.match(buttonsCss, /--btn-sunshine-grad:\s*linear-gradient\(135deg,\s*#fff4cc\s+0%,\s*#fce9a7\s+100%\)/i);
    assert.match(buttonsCss, /--btn-sunshine-grad-hover:\s*linear-gradient\(135deg,\s*#ffd54f\s+0%,\s*#ddaa38\s+100%\)/i);
    assert.match(buttonsCss, /--btn-sunshine-text:\s*#59400d/i);
    assert.match(buttonsCss, /--btn-sunshine-border:\s*#ebd58c/i);
    assert.match(buttonsCss, /--btn-sunshine-border-hover:\s*#d3a02c/i);
    assert.match(buttonsCss, /\.attraction-actions\s+\.btn-detail[\s\S]*?var\(--btn-sunshine-grad\)/);
    assert.match(buttonsCss, /\.attraction-actions\s+\.btn-detail:hover[\s\S]*?var\(--btn-sunshine-grad-hover\)[\s\S]*?translateY\(-2px\)/);

    const genericEmeraldHoverBlock = buttonsCss.match(/\.btn:hover:not\(:disabled\),[\s\S]*?\}/)?.[0] || '';
    assert.equal(genericEmeraldHoverBlock.includes('.btn-detail'), false);
    assert.equal(/\.btn-detail:hover\s*\{[\s\S]*?var\(--accent-hover\)/.test(districtsCss), false);

    // Task 2: Desktop ~44% / ~56% size hierarchy (flex: 44 vs flex: 56)
    assert.match(districtsCss, /\.btn-maps\s*\{[\s\S]*?flex:\s*44\s+1\s+0%/);
    assert.match(districtsCss, /\.btn-detail\s*\{[\s\S]*?flex:\s*56\s+1\s+0%/);
    assert.match(districtsCss, /\.dpl-spots-grid\s+\.dpl-spot-body\s+\.btn-maps\s*\{[\s\S]*?flex:\s*44\s+1\s+0%/);
    assert.match(districtsCss, /\.dpl-spots-grid\s+\.dpl-spot-body\s+\.btn-detail\s*\{[\s\S]*?flex:\s*56\s+1\s+0%/);

    // Task 3: Destination type overlay labels removed, Offbeat badge & classification logic preserved
    assert.equal(districtPlacesSrc.includes('attraction-category-badge'), false);
    assert.equal(districtDetailSrc.includes('className="attraction-category"'), false);
    assert.match(districtPlacesSrc, /\{spot\.isOffbeat\s*&&\s*\([\s\S]*?className="dpl-media-badges"[\s\S]*?className="dpl-offbeat-badge"/);
    assert.equal(districtPlacesSrc.includes('DISTRICT_CATEGORY_OPTIONS'), true);
    assert.equal(districtPlacesSrc.includes('places.map'), true);
  });

  test('Mobile touch feedback helper and CSS active/touch rules cover Explore, Maps, compact 3-col cards, and mobile 86%/100% hierarchy', () => {
    const buttonsCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'buttons.css'), 'utf8');
    const districtsCss = fs.readFileSync(path.join(frontendRoot, 'districts.css'), 'utf8');
    const mainJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');
    const touchJs = fs.readFileSync(path.join(frontendRoot, 'src', 'utils', 'touchFeedback.js'), 'utf8');

    // Passive touch helper initialized cleanly in main.jsx with scroll cancellation and zero preventDefault
    assert.equal(mainJsx.includes("from './utils/touchFeedback'"), true);
    assert.equal(mainJsx.includes('initTouchFeedback()'), true);
    assert.equal(touchJs.includes('{ passive: true }'), true);
    assert.equal(touchJs.includes('preventDefault'), false);
    assert.equal(touchJs.includes('is-touch-active'), true);

    // Rich touch/active gradient & press feedback on Explore & Google Maps
    assert.match(buttonsCss, /\.attraction-actions\s+\.btn-detail:is\(:active,\s*\.is-touch-active\)[\s\S]*?var\(--btn-sunshine-grad-hover\)[\s\S]*?var\(--btn-sunshine-shadow-hover\)/);
    assert.match(buttonsCss, /\.attraction-actions\s+\.btn-maps:is\(:active,\s*\.is-touch-active\)[\s\S]*?var\(--btn-mist-bg-hover\)[\s\S]*?var\(--btn-teal-shadow\)/);
    assert.match(buttonsCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.btn-detail:is\(:active,\s*\.is-touch-active\)[\s\S]*?transform:\s*none\s*!important/);

    // Compact mobile 3-col card proportions + mobile button hierarchy (~86% centered Maps vs 100% taller Explore)
    assert.match(districtsCss, /\.dpl-spots-grid\s+\.dpl-spot-media\s*\{[\s\S]*?aspect-ratio:\s*4\s*\/\s*3;/);
    assert.match(districtsCss, /\.dpl-spots-grid\s+\.dpl-card-location\s*\{[\s\S]*?white-space:\s*nowrap;[\s\S]*?text-overflow:\s*ellipsis;/);
    assert.match(districtsCss, /\.dpl-spots-grid\s+\.dpl-spot-body\s+\.btn-maps\s*\{[\s\S]*?width:\s*86%;[\s\S]*?align-self:\s*center;[\s\S]*?min-height:\s*30px;/);
    assert.match(districtsCss, /\.dpl-spots-grid\s+\.dpl-spot-body\s+\.btn-detail\s*\{[\s\S]*?width:\s*100%;[\s\S]*?min-height:\s*34px;/);
  });
});
