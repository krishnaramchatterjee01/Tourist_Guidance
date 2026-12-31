import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  findCollectionItemImageOverride,
  applyCollectionItemImageOverride,
  getCollectionItemImageOverrides
} from '../src/utils/collectionImageOverrides.js';
import {
  serializeTopPlaceItem,
  serializeSliderItem
} from '../src/utils/serializer.js';

const EXPECTED_KEYS = [
  { collectionSlug: 'top-places', collectionId: 2, itemId: 18, destinationName: 'Golden Temple', commonsPageId: 110067805, license: 'CC BY-SA 4.0' },
  { collectionSlug: 'home-top-slider', collectionId: 5, itemId: 48, destinationName: 'Golden Temple', commonsPageId: 110067805, license: 'CC BY-SA 4.0' },
  { collectionSlug: 'top-places', collectionId: 2, itemId: 19, destinationName: 'India Gate', commonsPageId: 103940846, license: 'CC BY 4.0' },
  { collectionSlug: 'home-top-slider', collectionId: 5, itemId: 49, destinationName: 'India Gate', commonsPageId: 103940846, license: 'CC BY 4.0' },
  { collectionSlug: 'top-places', collectionId: 2, itemId: 23, destinationName: 'Qutub Minar', commonsPageId: 21465151, license: 'CC BY-SA 3.0' },
  { collectionSlug: 'top-places', collectionId: 2, itemId: 29, destinationName: 'Varanasi Ghats', commonsPageId: 6386005, license: 'CC BY 2.0' }
];

describe('Collection Item Image Attribution Sidecar', () => {
  test('contains strictly the 6 approved unlinked collection_items entries with complete metadata', () => {
    const entries = getCollectionItemImageOverrides();
    assert.equal(entries.length, 6);

    for (const expected of EXPECTED_KEYS) {
      const match = entries.find(
        (e) => e.collectionSlug === expected.collectionSlug && e.itemId === expected.itemId
      );
      assert.ok(match, `Missing entry ${expected.collectionSlug}:${expected.itemId}`);
      assert.equal(match.collectionId, expected.collectionId);
      assert.equal(match.destinationName, expected.destinationName);
      assert.equal(match.commonsPageId, expected.commonsPageId);
      assert.equal(match.license, expected.license);
      assert.match(match.imageUrl, /^https:\/\/thumb\.wikimedia\.org\/wikipedia\/commons\/thumb\//);
      assert.match(match.sourcePageUrl, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      assert.match(match.licenseUrl, /^https:\/\/creativecommons\.org\/licenses\//);
      assert.ok(match.creator && match.creator.trim().length > 0);
      assert.ok(match.attribution && match.attribution.includes(match.license));
      assert.match(match.verifiedAt, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(match.originalFileTitle && match.originalFileTitle.startsWith('File:'));
      assert.ok(match.replacesDefect && match.replacesDefect.length > 0);
    }
  });

  test('applies verified replacement and attribution consistently to Top Places and Homepage slider', () => {
    const tpGolden = serializeTopPlaceItem(
      applyCollectionItemImageOverride({
        id: 18,
        collection_id: 2,
        collection_slug: 'top-places',
        place_id: null,
        destination_name: 'Golden Temple',
        image_url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/b/b4/Golden_Temple_Madikeri.jpg/1280px-Golden_Temple_Madikeri.jpg'
      })
    );
    const homeGolden = serializeSliderItem(
      applyCollectionItemImageOverride({
        id: 48,
        collection_id: 5,
        collection_slug: 'home-top-slider',
        place_id: null,
        destination_name: 'Golden Temple',
        image_url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/b/b4/Golden_Temple_Madikeri.jpg/1280px-Golden_Temple_Madikeri.jpg'
      })
    );

    assert.equal(tpGolden.image, homeGolden.image);
    assert.equal(tpGolden.attribution, homeGolden.attribution);
    assert.equal(tpGolden.license, 'CC BY-SA 4.0');
    assert.equal(tpGolden.photographer, 'Dey.sandip');
    assert.equal(tpGolden.onlineImageId, null);
    assert.equal(homeGolden.onlineImageId, null);
    assert.equal(tpGolden.imageStatus, 'verified_collection_override');
    assert.doesNotMatch(tpGolden.image, /Madikeri/);

    const tpGate = serializeTopPlaceItem(
      applyCollectionItemImageOverride({
        id: 19,
        collection_id: 2,
        collection_slug: 'top-places',
        place_id: null,
        destination_name: 'India Gate',
        image_url: 'https://upload.wikimedia.org/legacy.jpg'
      })
    );
    const homeGate = serializeSliderItem(
      applyCollectionItemImageOverride({
        id: 49,
        collection_id: 5,
        collection_slug: 'home-top-slider',
        place_id: null,
        destination_name: 'India Gate',
        image_url: 'https://upload.wikimedia.org/legacy.jpg'
      })
    );
    assert.equal(tpGate.image, homeGate.image);
    assert.equal(tpGate.license, 'CC BY 4.0');
    assert.equal(tpGate.photographer, 'Vyacheslav Argenberg');
    assert.equal(tpGate.onlineImageId, null);

    const tpQutub = serializeTopPlaceItem(
      applyCollectionItemImageOverride({
        id: 23,
        collection_id: 2,
        collection_slug: 'top-places',
        place_id: null,
        destination_name: 'Qutub Minar',
        image_url: 'https://upload.wikimedia.org/legacy.jpg'
      })
    );
    assert.equal(tpQutub.license, 'CC BY-SA 3.0');
    assert.equal(tpQutub.photographer, 'Prabu80');
    assert.match(tpQutub.image, /Qutb_Minar/);

    const tpVaranasi = serializeTopPlaceItem(
      applyCollectionItemImageOverride({
        id: 29,
        collection_id: 2,
        collection_slug: 'top-places',
        place_id: null,
        destination_name: 'Varanasi Ghats',
        image_url: 'https://upload.wikimedia.org/legacy.jpg'
      })
    );
    assert.equal(tpVaranasi.license, 'CC BY 2.0');
    assert.equal(tpVaranasi.photographer, 'u-suke (Yusuke Kawasaki)');
    assert.match(tpVaranasi.image, /Dashashwamedh_ghat/);
  });

  test('never overrides unrelated items, linked place_id rows, existing CIMS images, or mismatched identities', () => {
    const unrelated = {
      id: 17,
      collection_id: 2,
      collection_slug: 'top-places',
      place_id: null,
      destination_name: 'Taj Mahal',
      image_url: 'https://example.com/taj.jpg'
    };
    assert.equal(findCollectionItemImageOverride(unrelated), null);
    assert.equal(applyCollectionItemImageOverride(unrelated), unrelated);

    const exploreItem = {
      id: 18,
      collection_id: 1,
      collection_slug: 'explore',
      place_id: null,
      destination_name: 'Golden Temple',
      image_url: 'https://example.com/explore.jpg'
    };
    assert.equal(findCollectionItemImageOverride(exploreItem), null);

    const linkedRow = {
      id: 18,
      collection_id: 2,
      collection_slug: 'top-places',
      place_id: 999,
      destination_name: 'Golden Temple',
      image_url: 'https://example.com/cims.jpg'
    };
    assert.equal(findCollectionItemImageOverride(linkedRow), null);

    const existingCims = {
      id: 18,
      collection_id: 2,
      collection_slug: 'top-places',
      place_id: null,
      online_image_id: 1234,
      destination_name: 'Golden Temple',
      image_url: 'https://example.com/cims.jpg'
    };
    assert.equal(findCollectionItemImageOverride(existingCims), null);

    const wrongName = {
      id: 18,
      collection_id: 2,
      collection_slug: 'top-places',
      place_id: null,
      destination_name: 'Something Else',
      image_url: 'https://example.com/other.jpg'
    };
    assert.equal(findCollectionItemImageOverride(wrongName), null);

    const wrongCollectionId = {
      id: 18,
      collection_id: 99,
      collection_slug: 'top-places',
      place_id: null,
      destination_name: 'Golden Temple',
      image_url: 'https://example.com/other.jpg'
    };
    assert.equal(findCollectionItemImageOverride(wrongCollectionId), null);
  });

  test('wires override helper into CollectionModel and exposes public /credits/collection-items route', () => {
    const modelSrc = fs.readFileSync(new URL('../src/models/Collection.js', import.meta.url), 'utf8');
    assert.match(modelSrc, /applyCollectionItemImageOverride/);

    const routesSrc = fs.readFileSync(new URL('../src/routes/api.js', import.meta.url), 'utf8');
    assert.match(routesSrc, /router\.get\('\/credits\/collection-items',\s*collectionController\.getCollectionImageCredits\)/);

    const ctrlSrc = fs.readFileSync(new URL('../src/controllers/collectionController.js', import.meta.url), 'utf8');
    assert.match(ctrlSrc, /getCollectionItemImageOverrides/);
  });
});
