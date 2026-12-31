import CollectionModel from '../models/Collection.js';
import {
  serializeExploreItem,
  serializeTopPlaceItem,
  serializeSliderItem
} from '../utils/serializer.js';
import { getCollectionItemImageOverrides } from '../utils/collectionImageOverrides.js';
import { CACHE_KEYS } from '../cache/readCache.js';
import { sendCachedJson } from '../middleware/cacheHeaders.js';

export async function getDestinations(req, res, next) {
  try {
    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.collection('explore'),
      tags: ['collections_and_featured', 'catalog'],
      ttlMs: 60000,
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      loader: async () => {
        const items = await CollectionModel.getItems('explore');
        return {
          success: true,
          data: items.map((item) => serializeExploreItem(item))
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function getTopPlaces(req, res, next) {
  try {
    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.collection('top-places'),
      tags: ['collections_and_featured', 'catalog'],
      ttlMs: 60000,
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      loader: async () => {
        const items = await CollectionModel.getItems('top-places');
        return {
          success: true,
          data: items.map((item) => serializeTopPlaceItem(item))
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function getFeatured(req, res, next) {
  try {
    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.collection('featured'),
      tags: ['collections_and_featured', 'catalog'],
      ttlMs: 60000,
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      loader: async () => {
        const [utItems, exploreItems, topPlacesItems] = await Promise.all([
          CollectionModel.getItems('home-ut-slider'),
          CollectionModel.getItems('home-explore-slider'),
          CollectionModel.getItems('home-top-slider')
        ]);

        return {
          success: true,
          data: {
            unionTerritories: utItems.map((i) => serializeSliderItem(i)),
            explore: exploreItems.map((i) => serializeSliderItem(i)),
            topPlaces: topPlacesItems.map((i) => serializeSliderItem(i))
          }
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function getCollectionImageCredits(req, res, next) {
  try {
    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.collectionImageCredits(),
      tags: ['collections_and_featured', 'catalog'],
      ttlMs: 300000,
      cacheControl: 'public, max-age=300, stale-while-revalidate=600',
      loader: async () => ({
        success: true,
        data: getCollectionItemImageOverrides()
      })
    });
  } catch (error) {
    next(error);
  }
}

export default {
  getDestinations,
  getTopPlaces,
  getFeatured,
  getCollectionImageCredits
};
