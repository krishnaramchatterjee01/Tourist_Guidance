import { Router } from 'express';
import { testConnection } from '../config/db.js';
import stateController from '../controllers/stateController.js';
import districtController from '../controllers/districtController.js';
import placeController from '../controllers/placeController.js';
import collectionController from '../controllers/collectionController.js';
import searchController from '../controllers/searchController.js';
import imageController from '../controllers/imageController.js';
import recommendationController from '../controllers/recommendationController.js';
import hiddenGemsController from '../controllers/hiddenGemsController.js';
import passportController from '../controllers/passportController.js';
import {
  requireAdminAuth,
  getAdminAuthStatus,
  loginAdminSession,
  logoutAdminSession
} from '../middleware/adminAuth.js';
import { reportFailureLimiter, adminLoginLimiter } from '../middleware/rateLimiter.js';
import { setNoStoreHeaders } from '../middleware/cacheHeaders.js';
import { resolveAppRole } from '../config/runtimeConfig.js';

function requireCimsRoleEnabled(req, res, next) {
  const role = resolveAppRole({ defaultRole: 'combined', strict: false });
  if (role === 'public_api') {
    return res.status(503).json({
      success: false,
      code: 'CIMS_SEPARATED_PROCESS_REQUIRED',
      message: 'Administrative CIMS endpoints are disabled in public_api runtime and isolated to the cims_worker service.'
    });
  }
  return next();
}

const router = Router();

// ==========================================
// 1. Health and Readiness
// ==========================================
router.get('/health', setNoStoreHeaders, (req, res) => {
  res.json({
    success: true,
    status: 'UP',
    timestamp: new Date().toISOString()
  });
});

router.get('/ready', setNoStoreHeaders, async (req, res) => {
  const result = await testConnection();
  if (result.connected) {
    res.json({
      success: true,
      status: 'READY',
      database: 'CONNECTED',
      timestamp: new Date().toISOString()
    });
  } else {
    res.status(503).json({
      success: false,
      status: 'NOT_READY',
      database: 'UNAVAILABLE',
      error: result.error,
      timestamp: new Date().toISOString()
    });
  }
});

// ==========================================
// 2. States and Union Territories
// ==========================================
router.get('/states', stateController.getStates);
router.get('/states/:stateSlug', stateController.getStateBySlug);

// ==========================================
// 3. Districts
// ==========================================
router.get('/states/:stateSlug/districts', districtController.getDistrictsByState);
router.get('/states/:stateSlug/districts/:districtSlug', districtController.getDistrictDetails);
router.get('/states/:stateSlug/districts/:districtSlug/places', districtController.getDistrictPlaces);
router.get('/states/:stateSlug/districts/:districtSlug/places/:spotSlug', districtController.getDistrictPlaceDetail);

// ==========================================
// 4. Tourist Places
// ==========================================
router.get('/places', placeController.getPlaces);
router.get('/places/:id', placeController.getPlaceById);

// ==========================================
// 5. Curated Collections
// ==========================================
router.get('/destinations', collectionController.getDestinations);
router.get('/top-places', collectionController.getTopPlaces);
router.get('/featured', collectionController.getFeatured);
router.get('/credits/collection-items', collectionController.getCollectionImageCredits);

// ==========================================
// 6. Global Search
// ==========================================
router.get('/search', searchController.search);

// ==========================================
// 6b. Personalized Recommendations (Perfect Match)
// ==========================================
router.get('/recommendations/facets', recommendationController.getRecommendationFacets);
router.post('/recommendations/match', recommendationController.postRecommendationMatch);

// ==========================================
// 6c. Hidden Gems Discovery (Read-Only)
// ==========================================
router.get('/hidden-gems/facets', hiddenGemsController.getHiddenGemsFacets);
router.get('/hidden-gems', hiddenGemsController.getHiddenGems);

// ==========================================
// 6d. Travel Passport Destination Picker (Read-Only Catalogue Only)
// ==========================================
router.get('/passport/destinations', passportController.getPassportDestinations);

// ==========================================
// 7. Centralized Image Management System (CIMS)
// ==========================================
router.post('/images/report-failure', reportFailureLimiter, imageController.reportFailure);

router.use('/admin', setNoStoreHeaders, requireCimsRoleEnabled);
router.get('/admin/auth/status', getAdminAuthStatus);
router.post('/admin/auth/login', adminLoginLimiter, loginAdminSession);
router.post('/admin/auth/logout', logoutAdminSession);

router.use('/admin/images', requireAdminAuth);
router.get('/admin/images/overview', requireAdminAuth, imageController.getDashboardOverview);
router.get('/admin/images/filters', requireAdminAuth, imageController.getAdminFilterOptions);
router.get('/admin/images', requireAdminAuth, imageController.getAdminImagesList);
router.post('/admin/images/:id/verify', requireAdminAuth, imageController.triggerManualVerify);
router.post('/admin/images/collect-wb', requireAdminAuth, imageController.triggerCollectPilot);

export default router;
