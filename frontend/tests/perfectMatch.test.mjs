import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PERFECT_MATCH_STEPS,
  createInitialPreferences,
  parseInitialInterestFromSearch,
  toggleArraySelection,
  hasMeaningfulPreference,
  buildMatchPayload,
  countActivePreferenceGroups,
  formatGeographicScopeText,
  formatConfidenceMeta,
  resolveResultDestinationUrl,
  formatAppliedSummaryItems
} from '../src/utils/perfectMatch.js';
import { CANONICAL_INTEREST_SLUGS } from '../src/data/homeDiscoveryCategories.js';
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

  test('4. URL query interest preselection validates all 11 canonical slugs, rejects invalid/conflicting params, and never auto-submits', () => {
    assert.equal(getLogicalPageKey('/explore/perfect-match', '?interest=heritage-history'), 'perfect-match');

    for (const slug of CANONICAL_INTEREST_SLUGS) {
      const parsed = parseInitialInterestFromSearch(`?interest=${slug}`);
      assert.deepEqual(parsed, { interestSlug: slug, hasParam: true, isValid: true });
      const initPrefs = createInitialPreferences(parsed.interestSlug);
      assert.deepEqual(initPrefs.interests, [slug]);

      // Normal toggle allows adding another interest or deselecting the preselected one
      const added = toggleArraySelection(initPrefs.interests, slug === 'tea-rural' ? 'heritage-history' : 'tea-rural', 6);
      assert.equal(added.length, 2);
      const removed = toggleArraySelection(initPrefs.interests, slug, 6);
      assert.deepEqual(removed, []);
    }

    // Missing parameter preserves default empty selection
    assert.deepEqual(parseInitialInterestFromSearch(''), { interestSlug: null, hasParam: false, isValid: false });
    assert.deepEqual(createInitialPreferences(null).interests, []);

    // Normalization & invalid parameters
    assert.deepEqual(parseInitialInterestFromSearch('?interest=%20HERITAGE-HISTORY%20'), {
      interestSlug: 'heritage-history',
      hasParam: true,
      isValid: true
    });
    assert.deepEqual(parseInitialInterestFromSearch('?interest=invalid-value'), {
      interestSlug: null,
      hasParam: true,
      isValid: false
    });
    assert.deepEqual(createInitialPreferences('invalid-value').interests, []);

    // Repeated identical valid slug accepted; conflicting repeated slugs safely ignored
    assert.deepEqual(parseInitialInterestFromSearch('?interest=waterfalls-lakes&interest=waterfalls-lakes'), {
      interestSlug: 'waterfalls-lakes',
      hasParam: true,
      isValid: true
    });
    assert.deepEqual(parseInitialInterestFromSearch('?interest=heritage-history&interest=nature-scenic'), {
      interestSlug: null,
      hasParam: true,
      isValid: false
    });

    // Source invariants: reads query via React Router, validates against availableInterests, clears on reset, never auto-submits
    const pageSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'PerfectMatch.jsx'), 'utf8');
    assert.match(pageSrc, /useLocation/);
    assert.match(pageSrc, /useSearchParams/);
    assert.match(pageSrc, /parseInitialInterestFromSearch\(location\.search\)/);
    assert.match(pageSrc, /setSearchParams\(\{\},\s*\{\s*replace:\s*true\s*\}\)/);
    assert.match(pageSrc, /availableInterests/);
    const effectMatch = pageSrc.match(/if \(appliedSearchRef\.current === location\.search\) return;[\s\S]*?\}, \[location\.search, parsedQueryInterest\]\);/);
    assert.ok(effectMatch, 'Missing search-change sync effect');
    assert.equal(/runMatch|findPerfectMatches/.test(effectMatch[0]), false);
  });
});
