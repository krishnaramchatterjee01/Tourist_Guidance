import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseHiddenGemsSearchParams,
  buildHiddenGemsSearchParams,
  toggleInterestSelection,
  hasActiveHiddenGemsFilters,
  buildContextualSummaryText,
  resolveDiscoveryNarrative,
  buildInformationIndicators,
  formatAccessibilityLabel,
  selectPrimaryRestrictionNote,
  truncateExcerpt
} from '../src/utils/hiddenGems.js';
import { getLogicalPageKey } from '../src/utils/scrollPolicy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Hidden Gems Phase 2 — Frontend Helpers & Integration Contracts', () => {
  test('Parses, deduplicates, sanitizes, and serializes URL search params with dependent district invariant', () => {
    const parsed = parseHiddenGemsSearchParams(
      '?interests=wildlife-eco,nature-scenic,wildlife-eco&state=west-bengal&district=purulia&season=winter&page=2'
    );
    assert.deepEqual(parsed.interests, ['nature-scenic', 'wildlife-eco']);
    assert.equal(parsed.state, 'west-bengal');
    assert.equal(parsed.district, 'purulia');
    assert.equal(parsed.season, 'winter');
    assert.equal(parsed.page, 2);
    assert.equal(parsed.hasInvalidDistrictWithoutState, false);

    // District without State must be dropped honestly
    const orphan = parseHiddenGemsSearchParams('?district=purulia&page=abc');
    assert.equal(orphan.district, '');
    assert.equal(orphan.state, '');
    assert.equal(orphan.page, 1);
    assert.equal(orphan.hasInvalidDistrictWithoutState, true);

    const rebuilt = buildHiddenGemsSearchParams({
      interests: ['tea-rural', 'nature-scenic', 'tea-rural'],
      state: 'west-bengal',
      district: 'darjeeling',
      season: 'autumn',
      page: 1
    });
    assert.equal(
      rebuilt.toString(),
      'interests=nature-scenic%2Ctea-rural&state=west-bengal&district=darjeeling&season=autumn'
    );
  });

  test('Toggles interests deterministically and formats contextual summary strictly from trusted facet labels', () => {
    assert.deepEqual(toggleInterestSelection([], 'nature-scenic'), ['nature-scenic']);
    assert.deepEqual(toggleInterestSelection(['nature-scenic'], 'heritage-history'), [
      'heritage-history',
      'nature-scenic'
    ]);
    assert.deepEqual(toggleInterestSelection(['heritage-history', 'nature-scenic'], 'nature-scenic'), [
      'heritage-history'
    ]);

    assert.equal(hasActiveHiddenGemsFilters({ interests: [], state: '', district: '', season: '' }), false);
    assert.equal(hasActiveHiddenGemsFilters({ interests: ['nature-scenic'] }), true);

    const facets = {
      interests: [
        { slug: 'nature-scenic', label: 'Nature & Scenic Places' },
        { slug: 'waterfalls-lakes', label: 'Waterfalls & Lakes' }
      ],
      states: [{ slug: 'west-bengal', name: 'West Bengal' }],
      districts: [{ slug: 'purulia', name: 'Purulia' }],
      seasons: [{ slug: 'winter', label: 'Winter (Dec–Feb)' }]
    };

    const summary = buildContextualSummaryText(
      {
        interests: ['nature-scenic', 'waterfalls-lakes'],
        state: 'west-bengal',
        district: 'purulia',
        season: 'winter'
      },
      facets
    );
    assert.equal(
      summary,
      'Showing Nature & Scenic Places or Waterfalls & Lakes discoveries in Purulia, West Bengal with recorded winter (dec–feb) guidance.'
    );

    // Untrusted slug must never appear as a trusted label
    const untrustedSummary = buildContextualSummaryText({ interests: ['injected-fake'] }, facets);
    assert.equal(untrustedSummary.includes('injected-fake'), false);
  });

  test('Applies WP3 narrative hierarchy accurately without fabricating copy', () => {
    assert.equal(
      resolveDiscoveryNarrative({
        highlights: 'Unique rock ridge',
        culturalNaturalSignificance: 'Older heritage site',
        aboutText: 'About',
        description: 'Desc'
      }).heading,
      'Why discover this place?'
    );
    assert.equal(
      resolveDiscoveryNarrative({
        highlights: null,
        culturalNaturalSignificance: 'Sacred woodland grove',
        aboutText: 'About',
        description: 'Desc'
      }).source,
      'culturalNaturalSignificance'
    );
    assert.equal(
      resolveDiscoveryNarrative({
        highlights: '',
        culturalNaturalSignificance: '',
        aboutText: 'Recorded overview.',
        description: 'Desc'
      }).heading,
      'About this place'
    );
    assert.equal(
      resolveDiscoveryNarrative({
        description: 'General description only.'
      }).source,
      'description'
    );
    assert.equal(resolveDiscoveryNarrative({}), null);
  });

  test('Distinguishes advisories, unconfirmed fees, missing images, and none_identified honestly', () => {
    const indicators = buildInformationIndicators({
      publicAccessStatus: 'unconfirmed',
      travelAdvisoryStatus: 'none_identified',
      entryFeeStatus: 'unconfirmed',
      bestTimeToVisit: null,
      sourceCount: 0,
      availability: { hasSeasonalInfo: false, hasSourceProvenance: false },
      image: { hasActivePrimaryImage: false, isPlaceholder: true }
    });

    const labels = indicators.map((i) => i.label);
    assert.ok(labels.includes('Access status unconfirmed'));
    assert.ok(labels.includes('No specific advisory recorded'));
    assert.ok(labels.includes('Entry fee unconfirmed'));
    assert.ok(labels.includes('Seasonal information unavailable'));
    assert.ok(labels.includes('Source references unavailable'));
    assert.ok(labels.includes('Destination image unavailable'));
    assert.equal(labels.some((l) => /guaranteed safe|free entry/i.test(l)), false);

    assert.equal(formatAccessibilityLabel('easy'), 'Easy terrain (recorded)');
    assert.equal(formatAccessibilityLabel('unknown'), 'Physical accessibility not confirmed');
    assert.equal(selectPrimaryRestrictionNote({ travelAdvisoryStatus: 'significant_hazards', safetyNotes: 'Cliff edge' }).level, 'hazard');
    assert.equal(selectPrimaryRestrictionNote({ publicAccessStatus: 'permission_required' }).badgeType, 'permit');
    assert.equal(selectPrimaryRestrictionNote({ publicAccessStatus: 'seasonal' }).badgeType, 'restriction');
    assert.equal(selectPrimaryRestrictionNote({ publicAccessStatus: 'unconfirmed' }).badgeType, 'unconfirmed');
    assert.equal(truncateExcerpt('Short text', 50), 'Short text');
  });

  test('Registers /explore/hidden-gems route, scrollPolicy key, and stylesheet while omitting Featured Hidden Gems', () => {
    assert.equal(getLogicalPageKey('/explore/hidden-gems', '?state=west-bengal'), 'hidden-gems');

    const appSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'App.jsx'), 'utf8');
    const mainSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'main.jsx'), 'utf8');
    const pageSrc = fs.readFileSync(path.join(frontendRoot, 'src', 'pages', 'HiddenGems.jsx'), 'utf8');

    assert.match(appSrc, /path="\/explore\/hidden-gems"/);
    assert.ok(appSrc.indexOf('/explore/hidden-gems') < appSrc.indexOf('path="*"'));
    assert.match(mainSrc, /\.\/styles\/hiddenGems\.css/);
    assert.equal(/Featured Hidden Gems/i.test(pageSrc), false);
    assert.equal(/is_featured|crowd-free|most secret|guaranteed safe/i.test(pageSrc), false);
  });
});
