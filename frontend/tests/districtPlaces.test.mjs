import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISTRICT_CATEGORY_OPTIONS,
  normalizeSlug,
  normalizeDistrictCategory,
  buildDistrictLandingPath,
  buildDistrictPlacesUrl,
  filterDistrictAttractions,
  getDistrictListingHeading,
  resolveDistrictHeroProps
} from '../src/utils/districtPlaces.js';

describe('District Landing & Tourist Spot Listing Utilities Suite', () => {
  test('Category options define exactly All, Top Rated, Offbeat with zero default selection', () => {
    assert.deepEqual(
      DISTRICT_CATEGORY_OPTIONS.map((c) => c.label),
      ['All', 'Top Rated', 'Offbeat']
    );
    assert.deepEqual(normalizeDistrictCategory('all'), {
      valid: true,
      category: 'all',
      requestedCategory: 'all'
    });
    assert.deepEqual(normalizeDistrictCategory('TOP-RATED'), {
      valid: true,
      category: 'top-rated',
      requestedCategory: 'top-rated'
    });
    assert.deepEqual(normalizeDistrictCategory('offbeat'), {
      valid: true,
      category: 'offbeat',
      requestedCategory: 'offbeat'
    });
    assert.deepEqual(normalizeDistrictCategory('', { hasSearch: true }), {
      valid: true,
      category: '',
      requestedCategory: ''
    });
    assert.deepEqual(normalizeDistrictCategory('invalid-cat'), {
      valid: false,
      category: '',
      requestedCategory: 'invalid-cat'
    });
  });

  test('URL builders encode slugs and trimmed search queries cleanly', () => {
    assert.equal(buildDistrictLandingPath('west_bengal', 'purulia'), '/states/west-bengal/purulia');
    assert.equal(
      buildDistrictPlacesUrl('west-bengal', 'purulia', { category: 'all' }),
      '/states/west-bengal/purulia/places?category=all'
    );
    assert.equal(
      buildDistrictPlacesUrl('west-bengal', 'purulia', { search: '  ayodhya hills  ' }),
      '/states/west-bengal/purulia/places?search=ayodhya+hills'
    );
    assert.equal(normalizeSlug('  South_24_Parganas '), 'south-24-parganas');
  });

  test('District attraction filtering matches case-insensitively and never returns other districts', () => {
    const puruliaSpots = [
      {
        name: 'Ayodhya Hills (Ajodhya Hills)',
        location: 'Baghmundi, Purulia',
        highlights: 'Bamni Falls, Turga Dam',
        description: 'Dalma Hill range plateau'
      },
      {
        name: 'Joychandi Pahar',
        location: 'Raghunathpur, Purulia',
        highlights: 'Rock Climbing, Chandi Mata Hilltop Temple',
        description: 'Rocky monadnock peak'
      }
    ];

    const ayodhyaMatches = filterDistrictAttractions(puruliaSpots, '  AYODHYA  ');
    assert.equal(ayodhyaMatches.length, 1);
    assert.equal(ayodhyaMatches[0].name, 'Ayodhya Hills (Ajodhya Hills)');

    const climbMatches = filterDistrictAttractions(puruliaSpots, 'climbing');
    assert.equal(climbMatches.length, 1);
    assert.equal(climbMatches[0].name, 'Joychandi Pahar');

    const crossDistrict = filterDistrictAttractions(puruliaSpots, 'Darjeeling');
    assert.equal(crossDistrict.length, 0);
  });

  test('Dynamic headings format All, Top Rated, Offbeat, Search, and Invalid categories', () => {
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', category: 'all' }),
      'Explore All Places in Purulia'
    );
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', category: 'top-rated' }),
      'Top Rated Places in Purulia'
    );
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', category: 'offbeat' }),
      'Discover Offbeat Purulia'
    );
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', search: 'ayodhya' }),
      'Search Results in Purulia'
    );
    assert.equal(
      getDistrictListingHeading({ districtName: 'Purulia', validCategory: false }),
      'Category Unavailable in Purulia'
    );
  });

  test('resolveDistrictHeroProps prefers active verified CIMS image while preserving backup fallback metadata', () => {
    const props = resolveDistrictHeroProps({
      image: 'https://upload.wikimedia.org/commons/Baronti_Lake.JPG',
      heroImage: 'https://thumb.wikimedia.org/old-replaced.jpg',
      backupImage: 'https://upload.wikimedia.org/commons/backup.jpg',
      onlineImageId: 2397,
      photographer: 'Dr. Sibsankar Jana',
      license: 'CC BY-SA 4.0',
      attribution: 'Baronti Lake by Dr. Sibsankar Jana'
    });
    assert.equal(props.src, 'https://upload.wikimedia.org/commons/Baronti_Lake.JPG');
    assert.equal(props.backupImage, 'https://upload.wikimedia.org/commons/backup.jpg');
    assert.equal(props.onlineImageId, 2397);

    const placeholderHero = resolveDistrictHeroProps({
      image: '/images/destination-placeholder.svg',
      heroImage: 'https://upload.wikimedia.org/commons/verified-hero.jpg'
    });
    assert.equal(placeholderHero.src, 'https://upload.wikimedia.org/commons/verified-hero.jpg');
  });
});
