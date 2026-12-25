import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 8B Global Multi-Font Travel Typography, Portals, Single-Line Region CTA & Breadcrumbs', () => {
  test('Self-hosted Plus Jakarta Sans, DM Sans & Playfair Display WOFF2 assets, OFL licenses, and centralized tokens are wired offline', () => {
    const typographyCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'typography.css'), 'utf8');
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');
    const mainJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(frontendRoot, 'index.html'), 'utf8');

    const fontsDir = path.join(frontendRoot, 'src', 'assets', 'fonts');
    for (const file of [
      'plus-jakarta-sans-latin-wght-normal.woff2',
      'dm-sans-latin-wght-normal.woff2',
      'playfair-display-latin-wght-italic.woff2',
      'playfair-display-latin-wght-normal.woff2',
      'LICENSE-PLUS-JAKARTA-SANS.txt',
      'LICENSE-DM-SANS.txt',
      'LICENSE-PLAYFAIR-DISPLAY.txt'
    ]) {
      const full = path.join(fontsDir, file);
      assert.equal(fs.existsSync(full), true, `Expected font or license file ${file}`);
      assert.ok(fs.statSync(full).size > 2000, `Expected non-empty asset ${file}`);
    }

    // Legacy Manrope removed after migration
    assert.equal(fs.existsSync(path.join(fontsDir, 'manrope-latin-wght-normal.woff2')), false);
    assert.equal(styleCss.includes('Manrope'), false);

    // Offline self-hosted fonts without external Google Fonts requests
    assert.equal(indexHtml.includes('fonts.googleapis.com'), false);
    assert.equal(indexHtml.includes('fonts.gstatic.com'), false);
    assert.equal(mainJsx.includes("./styles/typography.css"), true);

    assert.match(typographyCss, /@font-face[\s\S]*?font-family:\s*'Plus Jakarta Sans'[\s\S]*?font-display:\s*swap/);
    assert.match(typographyCss, /@font-face[\s\S]*?font-family:\s*'DM Sans'[\s\S]*?font-display:\s*swap/);
    assert.match(typographyCss, /@font-face[\s\S]*?font-family:\s*'Playfair Display'[\s\S]*?font-style:\s*italic[\s\S]*?font-display:\s*swap/);

    // Centralized semantic tokens & responsive clamp scales
    for (const token of [
      '--font-display:',
      '--font-body:',
      '--font-ui:',
      '--font-editorial:',
      '--font-heading:',
      '--font-navbar:',
      '--type-hero-main:',
      '--type-hero-size:',
      '--type-district-size:',
      '--type-spot-size:',
      '--type-section-size:',
      '--type-editorial-size:',
      '--type-btn-size:',
      '--type-breadcrumb-size:',
      '--lh-hero:',
      '--lh-body:'
    ]) {
      assert.equal(typographyCss.includes(token), true, `Expected token ${token}`);
    }

    // Selective editorial Playfair role restricted to taglines/editorial subtitles
    assert.match(
      typographyCss,
      /#attractions\s+\.attractions-tagline,\s*#top-places\s+\.travel-diaries-subtitle,\s*\.dl-tagline,\s*\.district-hero-tagline\s*\{[\s\S]*?font-family:\s*var\(--font-editorial\);[\s\S]*?font-style:\s*italic;/
    );

    // Admin dashboard isolation: no admin selectors or universal * font override
    assert.equal(/\.admin-|#admin/i.test(typographyCss), false);
    assert.equal(/\*\s*\{[\s\S]*?font-family/.test(typographyCss), false);
  });

  test('State Tourism Portal Hero and Breadcrumb pill styles meet responsive legibility, border, and dark-mode contracts', () => {
    const districtsCss = fs.readFileSync(path.join(frontendRoot, 'districts.css'), 'utf8');

    // Breadcrumb thin neutral light border (#dde3ea) + dark surface + wrapping resilience
    assert.match(districtsCss, /\.breadcrumbs\s*\{[\s\S]*?border:\s*1px solid #dde3ea;[\s\S]*?flex-wrap:\s*wrap;/i);
    assert.match(districtsCss, /\[data-theme="dark"\]\s+\.breadcrumbs\s*\{[\s\S]*?border-color:\s*rgba\(255,\s*255,\s*255,\s*0\.16\)/);

    // State portal hero scales with var(--type-hero-size), Plus Jakarta Sans display, balanced wrapping, and mobile 2x2 stats grid
    assert.match(districtsCss, /\.wb-title\s*\{[\s\S]*?font-family:\s*var\(--font-display[\s\S]*?font-size:\s*var\(--type-hero-size[\s\S]*?overflow-wrap:\s*break-word;/);
    assert.match(districtsCss, /\.wb-hero\s+\.state-stats-bar\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
  });

  test('RegionCard Explore Districts CTA enforces single-line nowrap responsive sizing on narrow mobile screens', () => {
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');
    assert.match(styleCss, /@media\s*\(max-width:\s*480px\)[\s\S]*?\.state-card\s+\.btn\.state-btn\s*\{[\s\S]*?width:\s*100%;[\s\S]*?white-space:\s*nowrap;[\s\S]*?font-size:\s*clamp\(/);
  });
});
