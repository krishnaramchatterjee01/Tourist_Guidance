import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { regionsData } from '../src/data/regionsData.js';
import {
  STATE_CATEGORY_TABS,
  parseStateDirectoryCategory,
  buildStateRegionsUrl,
  getRegionTargetUrl,
  filterAndSortRegions,
  getRegionAutocompleteMatches
} from '../src/utils/stateDirectory.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 7B Dedicated State Directory Landing & Region Listing Suite', () => {
  test('regionsData contains exactly 36 deduplicated regions: 28 states and 8 union territories in deterministic order', () => {
    const all = filterAndSortRegions(regionsData, { category: 'all' });
    const states = filterAndSortRegions(regionsData, { category: 'states' });
    const uts = filterAndSortRegions(regionsData, { category: 'union-territories' });

    assert.equal(all.length, 36);
    assert.equal(states.length, 28);
    assert.equal(uts.length, 8);
    assert.equal(new Set(all.map((r) => `${r.category}:${r.name}`)).size, 36);
    assert.ok(states.every((r) => r.category === 'state'));
    assert.ok(uts.every((r) => r.category === 'ut'));
  });

  test('parseStateDirectoryCategory normalizes valid categories & aliases and flags invalid values safely', () => {
    assert.equal(parseStateDirectoryCategory('').key, 'all');
    assert.equal(parseStateDirectoryCategory('').valid, true);
    assert.equal(parseStateDirectoryCategory('all').key, 'all');
    assert.equal(parseStateDirectoryCategory('states').key, 'states');
    assert.equal(parseStateDirectoryCategory('state').key, 'states');
    assert.equal(parseStateDirectoryCategory('union-territories').key, 'union-territories');
    assert.equal(parseStateDirectoryCategory('ut').key, 'union-territories');

    const invalid = parseStateDirectoryCategory('unknown-region-group');
    assert.equal(invalid.valid, false);
    assert.equal(invalid.requestedCategory, 'unknown-region-group');
    assert.deepEqual(filterAndSortRegions(regionsData, { category: 'unknown-region-group' }), []);
  });

  test('buildStateRegionsUrl, getRegionTargetUrl, and search filtering preserve capital/name search & URL safety', () => {
    assert.equal(buildStateRegionsUrl({ category: 'all' }), '/states/regions?category=all');
    assert.equal(buildStateRegionsUrl({ category: 'states' }), '/states/regions?category=states');
    assert.equal(
      buildStateRegionsUrl({ category: 'union-territories', search: 'Port Blair' }),
      '/states/regions?category=union-territories&search=Port+Blair'
    );

    assert.equal(getRegionTargetUrl({ buttonUrl: 'west-bengal.html?state=goa' }), '/west-bengal.html?state=goa');

    // Capital search across full region dataset
    const jaipurMatch = filterAndSortRegions(regionsData, { category: 'all', search: 'Jaipur' });
    assert.equal(jaipurMatch.length, 1);
    assert.equal(jaipurMatch[0].name, 'Rajasthan');

    const lehSuggestions = getRegionAutocompleteMatches(regionsData, 'leh');
    assert.ok(lehSuggestions.some((r) => r.name === 'Ladakh'));

    assert.deepEqual(STATE_CATEGORY_TABS.map((t) => t.label), ['All', '28 States', '8 Union Territories']);
    assert.deepEqual(STATE_CATEGORY_TABS.map((t) => t.title), [
      'All Regions of India',
      'States of India',
      'Union Territories of India'
    ]);
    assert.deepEqual(STATE_CATEGORY_TABS.map((t) => t.searchPlaceholder), [
      'Search regions, states, or capitals...',
      'Search states or capitals...',
      'Search union territories...'
    ]);
    assert.ok(STATE_CATEGORY_TABS.every((t) => t.countUnit === 'Regions'));
  });

  test('Landing Page removes region card grid and region count while integrating Image 1, enlarged buttons, and independent Listing Page + Image 11', () => {
    const statesSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'States.jsx'), 'utf8');
    const regionsSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'StateRegions.jsx'), 'utf8');
    const attractionsSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'AttractionsSection.jsx'), 'utf8');
    const travelDiariesSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'TravelDiariesSection.jsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'App.jsx'), 'utf8');
    const styleCss = fs.readFileSync(path.join(frontendRoot, 'style.css'), 'utf8');

    // Landing page invariants: zero card grid, zero region-count bar, zero stale card hint, Image 1 present
    assert.equal(statesSrc.includes('states-grid'), false);
    assert.equal(statesSrc.includes('directory-stats-bar'), false);
    assert.equal(statesSrc.includes('visible-count'), false);
    assert.equal(statesSrc.includes('Click any card to explore'), false);
    assert.equal(statesSrc.includes('Complete Pan-India Directory'), true);
    assert.equal(statesSrc.includes('Explore India by State'), true);
    assert.equal(statesSrc.includes('states-category-btn'), true);
    assert.equal(statesSrc.includes('/images/state-directory-india-background.webp'), true);
    assert.equal(statesSrc.includes('RegionCard'), false);

    // Listing page & App router invariants: independent shell, no Landing Image 1, explicit back link & dynamic Regions count
    assert.equal(regionsSrc.includes('states-listing-page'), true);
    assert.equal(regionsSrc.includes('directory-hero'), false);
    assert.equal(regionsSrc.includes('state-directory-india-background.webp'), false);
    assert.equal(regionsSrc.includes('id="states-grid"'), true);
    assert.equal(regionsSrc.includes('RegionCard'), true);
    assert.equal(regionsSrc.includes('invalid-region-category'), true);
    assert.ok(appSrc.indexOf('path="/states/regions"') !== -1);
    assert.ok(appSrc.indexOf('path="/states/regions"') < appSrc.indexOf('path="/states/:stateSlug"'));

    // Homepage second-section Image 11 scoped strictly to AttractionsSection (#attractions)
    assert.equal(attractionsSrc.includes('/images/home-adventure-section-background.webp'), true);
    assert.equal(travelDiariesSrc.includes('home-adventure-section-background.webp'), false);
    assert.equal(fs.existsSync(path.join(frontendRoot, 'public', 'images', 'state-directory-india-background.webp')), true);
    assert.equal(fs.existsSync(path.join(frontendRoot, 'public', 'images', 'home-adventure-section-background.webp')), true);

    // Mobile 2-column state grid + full-bleed cover map fitting + zero parallax/attachment-fixed
    assert.match(styleCss, /@media\s*\(max-width:\s*768px\)[\s\S]*?\.states-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
    assert.match(styleCss, /\.states-landing-bg-img\s*\{[\s\S]*?object-fit:\s*cover;/);
    assert.equal(/background-attachment:\s*fixed/i.test(styleCss), false);
  });
});
