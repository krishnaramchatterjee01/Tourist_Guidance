import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SEARCH_ALIAS_RULES,
  normalizeSearchQuery,
  matchAliasRules
} from '../src/models/Search.js';
import { serializeState } from '../src/utils/serializer.js';

describe('Pan-India Canonical Search Aliases & Serializer URLs (Phase 2)', () => {
  test('normalizeSearchQuery lowercases, strips punctuation, and normalizes separators', () => {
    assert.equal(normalizeSearchQuery('  Leh / Leh-Ladakh! '), 'leh leh ladakh');
    assert.equal(normalizeSearchQuery('City of Lakes'), 'city of lakes');
    assert.equal(normalizeSearchQuery('Sri Vijaya Puram'), 'sri vijaya puram');
  });

  test('All 15 legacy destination aliases resolve deterministically without legacy .html routes', () => {
    const cases = [
      ['udaipur', 'rajasthan', 'udaipur', '/state/rajasthan/udaipur'],
      ['city of lakes', 'rajasthan', 'udaipur', '/state/rajasthan/udaipur'],
      ['rishikesh', 'uttarakhand', 'dehradun', '/state/uttarakhand/dehradun/places?search=rishikesh'],
      ['hampi', 'karnataka', 'vijayanagara', '/state/karnataka/vijayanagara/places?search=hampi'],
      ['munnar', 'kerala', 'idukki', '/state/kerala/idukki/places?search=munnar'],
      ['andaman islands', 'andaman-and-nicobar-islands', 'south-andaman', '/state/andaman-and-nicobar-islands/south-andaman'],
      ['sri vijaya puram', 'andaman-and-nicobar-islands', 'south-andaman', '/state/andaman-and-nicobar-islands/south-andaman'],
      ['port blair', 'andaman-and-nicobar-islands', 'south-andaman', '/state/andaman-and-nicobar-islands/south-andaman'],
      ['leh ladakh', 'ladakh', 'leh', '/state/ladakh/leh'],
      ['goa', 'goa', 'kushavati', '/state/goa/kushavati'],
      ['varanasi', 'uttar-pradesh', 'varanasi', '/state/uttar-pradesh/varanasi'],
      ['kashi', 'uttar-pradesh', 'varanasi', '/state/uttar-pradesh/varanasi'],
      ['manali', 'himachal-pradesh', 'kullu', '/state/himachal-pradesh/kullu/places?search=manali'],
      ['jaipur', 'rajasthan', 'jaipur', '/state/rajasthan/jaipur'],
      ['pink city', 'rajasthan', 'jaipur', '/state/rajasthan/jaipur'],
      ['alleppey', 'kerala', 'alappuzha', '/state/kerala/alappuzha'],
      ['alappuzha', 'kerala', 'alappuzha', '/state/kerala/alappuzha'],
      ['amritsar', 'punjab', 'amritsar', '/state/punjab/amritsar'],
      ['shillong', 'meghalaya', 'east-khasi-hills', '/state/meghalaya/east-khasi-hills'],
      ['jaisalmer', 'rajasthan', 'jaisalmer', '/state/rajasthan/jaisalmer'],
      ['gokarna', 'karnataka', 'uttara-kannada', '/state/karnataka/uttara-kannada/places?search=gokarna'],
      ['umiam lake', 'meghalaya', 'ri-bhoi', '/state/meghalaya/ri-bhoi']
    ];

    for (const [input, expState, expDistrict, expUrl] of cases) {
      const { rules } = matchAliasRules(input);
      assert.ok(rules.length >= 1, `Expected alias rule match for '${input}'`);
      const allDistricts = rules.flatMap((r) => r.districts);
      const hit = allDistricts.find(
        (d) => d.stateSlug === expState && d.districtSlug === expDistrict
      );
      assert.ok(hit, `Expected ${expState}/${expDistrict} for '${input}'`);
      assert.equal(hit.url, expUrl);
      assert.equal(hit.url.includes('.html'), false, `Legacy .html URL found for '${input}'`);
    }

    for (const rule of SEARCH_ALIAS_RULES) {
      for (const d of rule.districts) {
        assert.equal(d.url.includes('.html'), false, `Legacy .html URL in rule ${rule.id}`);
      }
    }
  });

  test('Namesake and multi-district safety guards enforce Rishikesh split, Goa 3 districts, Jaipur/Joypur, and Umiam/Ri Bhoi', () => {
    const rishikesh = matchAliasRules('rishikesh').rules[0];
    assert.deepEqual(
      rishikesh.districts.map((d) => d.districtSlug),
      ['dehradun', 'tehri-garhwal', 'pauri-garhwal']
    );
    assert.equal(rishikesh.districtFirst, true);

    const goa = matchAliasRules('goa').rules[0];
    assert.deepEqual(goa.stateSlugs, ['goa']);
    assert.deepEqual(
      goa.districts.map((d) => d.districtSlug),
      ['north-goa', 'south-goa', 'kushavati']
    );

    const jaipur = matchAliasRules('jaipur').rules[0];
    assert.ok(jaipur.excludeStateSlugs.includes('west-bengal'));
    assert.equal(jaipur.excludeNameRegex.test('Joypur'), true);
    assert.equal(jaipur.excludeNameRegex.test('Jaipur'), false);

    const udaipur = matchAliasRules('udaipur').rules[0];
    assert.ok(udaipur.excludeDistrictSlugs.includes('chhota-udaipur'));

    const umiam = matchAliasRules('umiam lake').rules[0];
    assert.deepEqual(
      umiam.districts.map((d) => d.districtSlug),
      ['ri-bhoi']
    );
    assert.ok(umiam.excludeDistrictSlugs.includes('east-khasi-hills'));

    const varanasi = matchAliasRules('kashi').rules[0];
    assert.equal(varanasi.excludePlaceNameRegex.test('Kashipur Rajbari'), true);
  });

  test('serializeState emits canonical /state/:slug even when DB button_url holds legacy west-bengal.html', () => {
    const s = serializeState({
      id: 21,
      name: 'Rajasthan',
      slug: 'rajasthan',
      region_type: 'state',
      capital: 'Jaipur',
      button_url: 'west-bengal.html?state=rajasthan',
      image_url: '/images/destination-placeholder.svg'
    });
    assert.equal(s.url, '/state/rajasthan');
    assert.equal(s.buttonUrl, '/state/rajasthan');

    const fallback = serializeState({
      id: 6,
      name: 'Goa',
      slug: 'goa',
      region_type: 'state',
      capital: 'Panaji',
      button_url: null,
      image_url: '/images/destination-placeholder.svg'
    });
    assert.equal(fallback.url, '/state/goa');
    assert.equal(fallback.buttonUrl, '/state/goa');
  });
});
