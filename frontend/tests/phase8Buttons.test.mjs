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
});
