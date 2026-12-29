import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PERFECT_MATCH_STEPS,
  createInitialPreferences,
  toggleArraySelection,
  hasMeaningfulPreference,
  buildMatchPayload,
  countActivePreferenceGroups,
  formatGeographicScopeText,
  formatConfidenceMeta,
  resolveResultDestinationUrl,
  formatAppliedSummaryItems
} from '../src/utils/perfectMatch.js';
import { getLogicalPageKey } from '../src/utils/scrollPolicy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 2 Perfect Match Frontend Suite', () => {
  test('1. Pure preference helpers handle multi-select toggles, limits, validation, and payload building', () => {
    const init = createInitialPreferences();
    assert.equal(hasMeaningfulPreference(init), false);
    assert.equal(countActivePreferenceGroups(init), 0);

    let list = [];
    list = toggleArraySelection(list, 'mountains-hills', 2);
    list = toggleArraySelection(list, 'waterfalls-lakes', 2);
    list = toggleArraySelection(list, 'beaches-coast', 2); // capped at 2
    assert.deepEqual(list, ['mountains-hills', 'waterfalls-lakes']);
    list = toggleArraySelection(list, 'mountains-hills', 2);
    assert.deepEqual(list, ['waterfalls-lakes']);

    const prefs = {
      ...init,
      interests: list,
      familyFriendly: true,
      entryFee: 'free',
      stateSlug: 'west-bengal',
      districtSlug: 'darjeeling'
    };
    assert.equal(hasMeaningfulPreference(prefs), true);
    assert.equal(countActivePreferenceGroups(prefs), 4);
    assert.deepEqual(buildMatchPayload(prefs, { page: 2, limit: 12 }), {
      page: 2,
      limit: 12,
      interests: ['waterfalls-lakes'],
      familyFriendly: true,
      entryFee: 'free',
      stateSlug: 'west-bengal',
      districtSlug: 'darjeeling'
    });
    assert.equal(PERFECT_MATCH_STEPS.length, 3);
  });

  test('2. Dynamic scope text, confidence qualification, summary labels, and canonical URL resolution', () => {
    const facets = {
      totalEligibleDestinations: 312,
      availableStates: [
        { slug: 'andhra-pradesh', name: 'Andhra Pradesh', count: 84 },
        { slug: 'west-bengal', name: 'West Bengal', count: 228 }
      ],
      availableInterests: [{ slug: 'mountains-hills', label: 'Mountains & Hills', count: 55 }],
      availableDistricts: [{ slug: 'darjeeling', name: 'Darjeeling', stateSlug: 'west-bengal', count: 78 }]
    };

    const scope = formatGeographicScopeText(facets);
    assert.match(scope, /312 publicly available destinations/);
    assert.match(scope, /Andhra Pradesh and West Bengal/);
    assert.equal(/map verified/i.test(scope), false);

    assert.equal(formatConfidenceMeta('limited').notice, 'Limited data available for this recommendation.');
    assert.equal(formatConfidenceMeta('high').notice, null);

    assert.equal(
      resolveResultDestinationUrl({ canonicalUrl: '/states/west-bengal/darjeeling/places/tiger-hill' }),
      '/states/west-bengal/darjeeling/places/tiger-hill'
    );
    assert.equal(
      resolveResultDestinationUrl({ stateSlug: 'west-bengal', districtSlug: 'purulia', slug: 'joychandi-pahar' }),
      '/states/west-bengal/purulia/places/joychandi-pahar'
    );

    const summary = formatAppliedSummaryItems(
      { interests: ['mountains-hills'], stateSlug: 'west-bengal', districtSlug: 'darjeeling', entryFee: 'free' },
      facets
    );
    assert.ok(summary.some((s) => s.label === 'Mountains & Hills'));
    assert.ok(summary.some((s) => s.label === 'Darjeeling, West Bengal'));
  });

  test('3. Routing, CSS import, API wiring, privacy (no web storage), and honest budget/suitability guards', () => {
    assert.equal(getLogicalPageKey('/explore/perfect-match'), 'perfect-match');

    const appSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'App.jsx'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');
    const apiSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'services', 'api.js'), 'utf8');
    const pageSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'PerfectMatch.jsx'), 'utf8');
    const cardSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'components', 'PerfectMatchResultCard.jsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'styles', 'perfectMatch.css'), 'utf8');

    assert.match(appSrc, /path="\/explore\/perfect-match"/);
    assert.match(mainSrc, /\.\/styles\/perfectMatch\.css/);
    assert.match(apiSrc, /export async function getRecommendationFacets/);
    assert.match(apiSrc, /export async function findPerfectMatches/);

    // No persistent client storage of user preferences (strip comments before asserting)
    const pageCodeOnly = pageSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    assert.equal(/localStorage|sessionStorage/.test(pageCodeOnly), false);
    // No hardcoded 290 destination count or "Map Verified" phrasing
    assert.equal(/\b290\b/.test(pageSrc), false);
    assert.equal(/map verified/i.test(pageSrc), false);
    // Whole-trip budget explicitly disabled / coming soon
    assert.match(pageSrc, /aria-disabled="true"/);
    assert.match(pageSrc, /Coming Soon/);
    // Duplicate submission protection
    assert.match(pageSrc, /submittingRef\.current/);
    // Score vs coverage separation and full-size primary image fallback in result card
    assert.match(cardSrc, /src=\{item\.image \|\| item\.thumbnailUrl\}/);
    assert.match(cardSrc, /backupImage=\{item\.backupImage \|\| null\}/);
    assert.match(cardSrc, /pm-score-pill/);
    assert.match(cardSrc, /pm-coverage-box/);
    assert.match(cardSrc, /pm-advisories-block/);
    assert.match(cardSrc, /pm-missing-notes/);
    // Scoped responsive & dark/reduced-motion CSS
    assert.match(cssSrc, /\[data-theme="dark"\]/);
    assert.match(cssSrc, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });
});
