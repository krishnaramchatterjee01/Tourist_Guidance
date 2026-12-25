import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 8 Responsive Typography, Portal Hero, Single-Line Region CTA & Breadcrumbs', () => {
  test('Self-hosted Manrope & Inter WOFF2 font assets and centralized CSS typography tokens are wired offline', () => {
    const typographyCss = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'typography.css'), 'utf8');
    const mainJsx = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(frontendRoot, 'index.html'), 'utf8');

    const manropeFontPath = path.join(frontendRoot, 'src', 'assets', 'fonts', 'manrope-latin-wght-normal.woff2');
    const interFontPath = path.join(frontendRoot, 'src', 'assets', 'fonts', 'inter-latin-wght-normal.woff2');
    assert.equal(fs.existsSync(manropeFontPath), true);
    assert.equal(fs.existsSync(interFontPath), true);
    assert.ok(fs.statSync(manropeFontPath).size > 10000);
    assert.ok(fs.statSync(interFontPath).size > 10000);

    // Offline self-hosted fonts without external Google Fonts links
    assert.equal(indexHtml.includes('fonts.googleapis.com'), false);
    assert.equal(mainJsx.includes("./styles/typography.css"), true);
    assert.match(typographyCss, /@font-face[\s\S]*?font-family:\s*'Manrope'[\s\S]*?font-display:\s*swap/);
    assert.match(typographyCss, /@font-face[\s\S]*?font-family:\s*'Inter'[\s\S]*?font-display:\s*swap/);

    // Centralized typography tokens and clamp() scale
    for (const token of [
      '--font-heading:',
      '--font-body:',
      '--type-hero-size:',
      '--type-section-size:',
      '--type-subheading-size:',
      '--type-body-size:',
      '--type-card-title-size:',
      '--type-btn-size:',
      '--type-breadcrumb-size:',
      '--lh-hero:',
      '--lh-body:'
    ]) {
      assert.equal(typographyCss.includes(token), true, `Expected token ${token}`);
    }

    // Admin dashboard selectors excluded from public typography sheet
    assert.equal(/\.admin-|#admin/i.test(typographyCss), false);
  });

  test('State Tourism Portal Hero and Breadcrumb pill styles meet responsive legibility, border, and dark-mode contracts', () => {
    const districtsCss = fs.readFileSync(path.join(frontendRoot, 'districts.css'), 'utf8');

    // Breadcrumb thin neutral light border (#dde3ea) + dark surface + wrapping resilience
    assert.match(districtsCss, /\.breadcrumbs\s*\{[\s\S]*?border:\s*1px solid #dde3ea;[\s\S]*?flex-wrap:\s*wrap;/i);
    assert.match(districtsCss, /\[data-theme="dark"\]\s+\.breadcrumbs\s*\{[\s\S]*?border-color:\s*rgba\(255,\s*255,\s*255,\s*0\.16\)/);

    // State portal hero scales with var(--type-hero-size), balanced wrapping, and mobile 2x2 stats grid
    assert.match(districtsCss, /\.wb-title\s*\{[\s\S]*?font-family:\s*var\(--font-heading[\s\S]*?font-size:\s*var\(--type-hero-size[\s\S]*?overflow-wrap:\s*break-word;/);
    assert.match(districtsCss, /\.wb-hero\s+\.state-stats-bar\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
  });

  test('RegionCard Explore Districts CTA enforces single-line nowrap responsive sizing on narrow mobile screens', () => {
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');
    assert.match(styleCss, /@media\s*\(max-width:\s*480px\)[\s\S]*?\.state-card\s+\.btn\.state-btn\s*\{[\s\S]*?width:\s*100%;[\s\S]*?white-space:\s*nowrap;[\s\S]*?font-size:\s*clamp\(/);
  });
});
