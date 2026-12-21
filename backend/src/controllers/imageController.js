import imageService from '../services/images/imageService.js';
import imageCollector from '../services/images/imageCollector.js';
import imageVerifier from '../services/images/imageVerifier.js';
import { getPublicPool, getCimsServicePool } from '../config/db.js';

export async function reportFailure(req, res, next) {
  if (process.env.LOCAL_READ_ONLY === 'true') {
    return res.json({ success: true, ignored: true, queued: false });
  }
  try {
    const { imageId, reason } = req.body || {};
    const parsedId = parseInt(imageId, 10);

    if (!Number.isInteger(parsedId) || parsedId <= 0 || String(imageId).trim() !== String(parsedId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid imageId parameter. Must be a positive integer.'
      });
    }

    const result = await imageService.reportFailure(
      parsedId,
      String(reason || 'Client load error').slice(0, 255),
      { pool: getPublicPool() }
    );

    if (result?.notFound) {
      return res.status(404).json(result);
    }

    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function getDashboardOverview(req, res, next) {
  try {
    const overview = await imageService.getDashboardOverview({ pool: getCimsServicePool() });
    res.json({
      success: true,
      data: overview
    });
  } catch (error) {
    next(error);
  }
}

export async function getAdminFilterOptions(req, res, next) {
  try {
    const { stateId, stateSlug, districtId } = req.query;
    const options = await imageService.getAdminFilterOptions({
      stateId: stateId ? parseInt(stateId, 10) : null,
      stateSlug: stateSlug || null,
      districtId: districtId ? parseInt(districtId, 10) : null,
      pool: getCimsServicePool()
    });
    res.json({
      success: true,
      data: options
    });
  } catch (error) {
    next(error);
  }
}

export async function getAdminImagesList(req, res, next) {
  try {
    const {
      status,
      stateId,
      stateSlug,
      districtId,
      placeId,
      entityType,
      imageRole,
      search,
      includeInactive,
      page,
      limit
    } = req.query;

    const result = await imageService.getAdminImagesList({
      status: status || null,
      stateId: stateId ? parseInt(stateId, 10) : null,
      stateSlug: stateSlug || null,
      districtId: districtId ? parseInt(districtId, 10) : null,
      placeId: placeId ? parseInt(placeId, 10) : null,
      entityType: entityType || null,
      imageRole: imageRole || null,
      search: search || null,
      includeInactive: includeInactive === 'true' || includeInactive === '1',
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 25,
      pool: getCimsServicePool()
    });

    res.json({
      success: true,
      count: result.items.length,
      total: result.pagination.total,
      page: result.pagination.page,
      limit: result.pagination.limit,
      totalPages: result.pagination.totalPages,
      pagination: result.pagination,
      data: result.items
    });
  } catch (error) {
    next(error);
  }
}

export async function triggerManualVerify(req, res, next) {
  try {
    const { id } = req.params;
    const imageId = parseInt(id, 10);
    if (!Number.isInteger(imageId) || imageId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid image ID' });
    }

    const result = await imageVerifier.verifyImage(imageId, 'manual', { pool: getCimsServicePool() });
    if (result?.notFound) {
      return res.status(404).json(result);
    }
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export async function triggerCollectPilot(req, res, next) {
  try {
    const result = await imageCollector.collectWestBengalPilot({ forceRefresh: false, pool: getCimsServicePool() });
    if (!result || !result.success) {
      return res.status(500).json(
        result || {
          success: false,
          added: 0,
          updated: 0,
          unchanged: 0,
          errors: 1,
          message: 'West Bengal pilot sync failed'
        }
      );
    }
    res.json(result);
  } catch (error) {
    next(error);
  }
}

export default {
  reportFailure,
  getDashboardOverview,
  getAdminFilterOptions,
  getAdminImagesList,
  triggerManualVerify,
  triggerCollectPilot
};
