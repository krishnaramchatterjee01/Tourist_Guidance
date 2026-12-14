import SearchModel from '../models/Search.js';
import readCache from '../cache/readCache.js';
import { applyBypassCacheHeaders } from '../middleware/cacheHeaders.js';

export async function search(req, res, next) {
  try {
    const { q, limit = 20 } = req.query;
    const enabledAtStart = readCache.isEnabled();
    const killEpochAtStart = readCache.getKillSwitchEpoch();

    if (!q || typeof q !== 'string' || q.trim().length === 0) {
      const bypassed = !enabledAtStart || !readCache.isEnabled() || killEpochAtStart !== readCache.getKillSwitchEpoch();
      applyBypassCacheHeaders(res, { includeXCache: bypassed, req });
      return res.json({
        success: true,
        data: []
      });
    }

    const results = await SearchModel.search(q, limit);
    const bypassed = !enabledAtStart || !readCache.isEnabled() || killEpochAtStart !== readCache.getKillSwitchEpoch();
    applyBypassCacheHeaders(res, { includeXCache: bypassed, req });
    res.json({
      success: true,
      data: results
    });
  } catch (error) {
    next(error);
  }
}

export default {
  search
};
