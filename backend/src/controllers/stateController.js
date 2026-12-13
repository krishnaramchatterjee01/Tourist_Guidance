import StateModel from '../models/State.js';
import DistrictModel from '../models/District.js';
import { serializeState, serializeDistrict } from '../utils/serializer.js';
import { CACHE_KEYS } from '../cache/readCache.js';
import { sendCachedJson } from '../middleware/cacheHeaders.js';

export async function getStates(req, res, next) {
  try {
    const { type } = req.query; // 'state' or 'ut'
    const cleanType = typeof type === 'string' && type.trim() ? type.trim().toLowerCase() : null;
    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.statesList(cleanType || 'all'),
      tags: ['states_list', 'catalog'],
      ttlMs: 60000,
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      loader: async () => {
        const rows = await StateModel.getAll(cleanType);
        return {
          success: true,
          data: rows.map((r) => serializeState(r))
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

export async function getStateBySlug(req, res, next) {
  try {
    const { stateSlug } = req.params;
    const cleanSlug = String(stateSlug || '').toLowerCase().trim();
    await sendCachedJson(req, res, {
      cacheKey: CACHE_KEYS.stateDetail(cleanSlug),
      tags: [`state:${cleanSlug}`, `state_detail:${cleanSlug}`, 'states_list', 'catalog'],
      ttlMs: 60000,
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
      loader: async () => {
        const state = await StateModel.getBySlug(cleanSlug);
        if (!state) {
          return {
            __notFound: true,
            body: {
              success: false,
              message: `State or Union Territory '${stateSlug}' not found`
            }
          };
        }
        const districts = await DistrictModel.getByStateSlug(cleanSlug);
        const serializedDistricts = districts.map((d) => serializeDistrict(d, state));
        return {
          success: true,
          data: serializeState(state, serializedDistricts)
        };
      }
    });
  } catch (error) {
    next(error);
  }
}

export default {
  getStates,
  getStateBySlug
};
