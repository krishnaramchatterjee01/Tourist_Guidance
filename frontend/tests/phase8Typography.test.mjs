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

describe('Phase 8C Card Typography, Division Badge Relocation & Mobile Grid Refinement', () => {
  test('Inter OFL license asset is restored and card typography selectors map cleanly to Plus Jakarta Sans and DM Sans', () => {
    const interLicense = path.join(frontendRoot, 'src', 'assets', 'fonts', 'LICENSE-INTER.txt');
    const typographyCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'typography.css'), 'utf8');

    assert.equal(fs.existsSync(interLicense), true);
    assert.ok(fs.statSync(interLicense).size > 2000);

    for (const selector of [
      '.district-tagline',
      '.district-desc',
      '.explore-card p',
      '.place-card p',
      '.filter-summary',
      '.district-counter-badge',
      '.dl-division-badge',
      '.sd-nearby-copy > span'
    ]) {
      assert.equal(typographyCss.includes(selector), true, `Expected DM Sans rule coverage for ${selector}`);
    }
  });

  test('District division badge is removed from StateDirectory cards and relocated between dl-title and dl-tagline in DistrictLanding', () => {
    const stateDirectoryJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'StateDirectory.jsx'), 'utf8');
    const districtLandingJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'DistrictLanding.jsx'), 'utf8');

    assert.equal(stateDirectoryJsx.includes('district-badge'), false);
    assert.match(
      districtLandingJsx,
      /<h1 className="dl-title"[^>]*>[\s\S]*?<\/h1>[\s\S]*?adminBadgeText && \([\s\S]*?className="dl-division-badge"[\s\S]*?<p className="dl-tagline"/
    );
    assert.match(districtLandingJsx, /rawDivision\.toLowerCase\(\) !== 'official district'/);
  });

  test('Mobile district grid uses 2-column repeat(2, minmax(0, 1fr)), stacks filter-summary cleanly, and preserves 3-column spot grid', () => {
    const districtsCss = fs.readFileSync(path.join(frontendRoot, 'districts.css'), 'utf8');
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');

    assert.match(
      districtsCss,
      /@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*?\.districts-grid\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/
    );
    assert.match(
      districtsCss,
      /\.district-counter-badge\s*\{[\s\S]*?white-space:\s*nowrap;/
    );
    assert.match(
      districtsCss,
      /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\.filter-summary\s*\{[\s\S]*?flex-direction:\s*column;/
    );
    assert.match(
      districtsCss,
      /\.dpl-results-section\s+\.attractions-grid\.dpl-spots-grid\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/
    );
    assert.match(
      districtsCss,
      /\.dpl-spots-grid\s+\.dpl-spot-body\s+\.attraction-desc\s*\{\s*font-size:\s*clamp\(0\.69rem,/
    );
    assert.match(
      styleCss,
      /\.directory-hero\s+\.search-container\s*\{[\s\S]*?width:\s*100%;/
    );
  });
});

describe('Global Premium Card & Tourist Spot Information Reading Typography', () => {
  test('Semantic tourist information reading tokens and comfort measures exist without admin leakage', () => {
    const typographyCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'typography.css'), 'utf8');
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');

    for (const token of [
      '--type-info-heading:',
      '--type-info-subheading:',
      '--type-info-body:',
      '--type-info-instruction:',
      '--type-info-label:',
      '--type-info-value:',
      '--measure-reading:',
      '--lh-info-heading:',
      '--lh-info-body:',
      '--lh-info-instruction:'
    ]) {
      assert.equal(typographyCss.includes(token), true, `Expected semantic info token ${token}`);
    }

    assert.equal(styleCss.includes("var(--font-navbar, 'Plus Jakarta Sans'"), false);
    assert.equal(/\.admin-|#admin/i.test(typographyCss), false);
  });

  test('SpotDetail enforces 8-level typography hierarchy: Plus Jakarta Sans sections, DM Sans subheadings/labels/safety, and 68ch measure', () => {
    const typographyCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'typography.css'), 'utf8');
    const districtsCss = fs.readFileSync(path.join(frontendRoot, 'districts.css'), 'utf8');

    assert.match(
      typographyCss,
      /\.sd-subblock h3\s*\{[\s\S]*?font-family:\s*var\(--font-body\);[\s\S]*?font-size:\s*var\(--type-info-subheading\);[\s\S]*?font-weight:\s*var\(--fw-semibold\);/
    );
    assert.equal(typographyCss.includes('.sd-card h3.sd-acc-title'), true);
    assert.match(typographyCss, /\.sd-bengali-name,[\s\S]*?Noto Sans Bengali/);

    assert.match(districtsCss, /\.sd-card h2\s*\{[\s\S]*?font-family:\s*var\(--font-display[\s\S]*?font-size:\s*var\(--type-info-heading/);
    assert.match(districtsCss, /\.sd-card p\s*\{[\s\S]*?max-inline-size:\s*var\(--measure-reading/);
    assert.match(districtsCss, /\.sd-safety-notes-text\s*\{[\s\S]*?font-size:\s*var\(--type-info-instruction/);
    assert.match(districtsCss, /\.sd-safety-seasonal\s*\{[\s\S]*?font-size:\s*var\(--type-info-instruction/);
    assert.match(districtsCss, /\.sd-visitor-label\s*\{[\s\S]*?font-size:\s*var\(--type-info-label/);
    assert.match(districtsCss, /\.sd-visitor-label\s*\{[\s\S]*?color:\s*#595960/);
    assert.match(districtsCss, /\[data-theme="dark"\]\s+\.sd-visitor-label\s*\{[\s\S]*?color:\s*#a1a1aa/);
    assert.doesNotMatch(districtsCss, /\.sd-visitor-label\s*\{[^}]*text-transform:\s*uppercase/);
    assert.doesNotMatch(districtsCss, /\.sd-dl dt\s*\{[^}]*text-transform:\s*uppercase/);
    assert.equal(typographyCss.includes('.autocomplete-item .item-name'), true);
    assert.equal(typographyCss.includes('.autocomplete-item .item-desc'), true);
    assert.equal(typographyCss.includes('.autocomplete-item .item-type-badge'), true);
  });

  test('RegionCard mobile layout supports zoom reflow and refined legibility', () => {
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');
    assert.match(
      styleCss,
      /@media\s*\(max-width:\s*480px\)[\s\S]*?\.state-card\s*\{\s*min-height:\s*204px;\s*height:\s*auto;\s*\}/
    );
    assert.match(
      styleCss,
      /@media\s*\(max-width:\s*480px\)[\s\S]*?\.state-card-desc\s*\{\s*font-size:\s*clamp\(0\.75rem,/
    );
  });
});
