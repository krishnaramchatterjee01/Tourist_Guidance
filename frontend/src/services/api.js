/**
 * Centralized API Client Service for Explore India
 * Communicates with the Node.js Express REST API using native Fetch & AbortController.
 */

const API_BASE = import.meta.env?.VITE_API_BASE_URL || '/api';

// Held strictly in JS memory (never persisted to storage) for CSRF defense on cookie-authenticated admin POSTs
let inMemoryAdminCsrfToken = null;

/**
 * Generic request helper with error handling
 */
async function request(endpoint, options = {}) {
  const url = `${API_BASE}${endpoint}`;
  const mergedHeaders = {
    'Accept': 'application/json',
    ...(options.headers || {})
  };
  try {
    const response = await fetch(url, {
      ...options,
      headers: mergedHeaders
    });

    if (!response.ok) {
      let errorMsg = `HTTP Error ${response.status}: ${response.statusText}`;
      let errorData = null;
      try {
        const errorJson = await response.json();
        errorData = errorJson;
        if (errorJson && errorJson.message) {
          errorMsg = errorJson.message;
        }
      } catch {
        // Fallback to response text
      }
      const error = new Error(errorMsg);
      error.status = response.status;
      error.data = errorData;
      throw error;
    }

    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') {
      // Request was cancelled intentionally
      throw error;
    }
    console.error(`[API Service Error] ${endpoint}:`, error.message);
    throw error;
  }
}

// ==========================================
// 1. Health and Readiness
// ==========================================
export async function getHealth() {
  return request('/health');
}

export async function getReadiness() {
  return request('/ready');
}

// ==========================================
// 2. States and Union Territories
// ==========================================
export async function getStates(type = null, { signal } = {}) {
  const query = type ? `?type=${encodeURIComponent(type)}` : '';
  const res = await request(`/states${query}`, { signal });
  return res.data || [];
}

export async function getStateBySlug(stateSlug, { signal } = {}) {
  if (!stateSlug) return null;
  const res = await request(`/states/${encodeURIComponent(stateSlug)}`, { signal });
  return res.data || null;
}

// ==========================================
// 3. Districts
// ==========================================
export async function getDistrictsByState(stateSlug, { signal } = {}) {
  if (!stateSlug) return [];
  const res = await request(`/states/${encodeURIComponent(stateSlug)}/districts`, { signal });
  return res.data || [];
}

export async function getDistrictDetails(stateSlug, districtSlug, { signal } = {}) {
  if (!stateSlug || !districtSlug) return null;
  const res = await request(
    `/states/${encodeURIComponent(stateSlug)}/districts/${encodeURIComponent(districtSlug)}`,
    { signal }
  );
  return res.data || null;
}

export async function getDistrictPlaces(stateSlug, districtSlug, { category, search, includeInformational = false, signal } = {}) {
  if (!stateSlug || !districtSlug) return null;
  const params = new URLSearchParams();
  if (category) params.append('category', category);
  if (typeof search === 'string' && search.trim()) params.append('search', search.trim());
  if (includeInformational) params.append('includeInformational', 'true');
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await request(
    `/states/${encodeURIComponent(stateSlug)}/districts/${encodeURIComponent(districtSlug)}/places${qs}`,
    { signal }
  );
  return res.data || null;
}

export async function getDistrictPlaceDetail(stateSlug, districtSlug, spotSlug, { signal } = {}) {
  if (!stateSlug || !districtSlug || !spotSlug) return null;
  const res = await request(
    `/states/${encodeURIComponent(stateSlug)}/districts/${encodeURIComponent(districtSlug)}/places/${encodeURIComponent(spotSlug)}`,
    { signal }
  );
  return res.data || null;
}

// ==========================================
// 4. Tourist Places
// ==========================================
export async function getTouristPlaces({ category, limit, page, fields, signal } = {}) {
  const params = new URLSearchParams();
  if (category && category !== 'all') params.append('category', category);
  if (limit) params.append('limit', limit);
  if (page) params.append('page', page);
  if (fields) params.append('fields', fields);

  const queryStr = params.toString() ? `?${params.toString()}` : '';
  const res = await request(`/places${queryStr}`, { signal });
  return res.data || [];
}

export async function getPlaceById(id, { signal } = {}) {
  if (!id) return null;
  const res = await request(`/places/${encodeURIComponent(id)}`, { signal });
  return res.data || null;
}

// ==========================================
// 5. Curated Collections
// ==========================================
export async function getDestinations({ signal } = {}) {
  const res = await request('/destinations', { signal });
  return res.data || [];
}

export async function getTopPlaces({ signal } = {}) {
  const res = await request('/top-places', { signal });
  return res.data || [];
}

export async function getFeaturedDestinations({ signal } = {}) {
  const res = await request('/featured', { signal });
  return res.data || { unionTerritories: [], explore: [], topPlaces: [] };
}

export async function getCollectionItemCredits({ signal } = {}) {
  const res = await request('/credits/collection-items', { signal });
  return res.data || [];
}

// ==========================================
// 6. Global Search
// ==========================================
export async function searchDestinations(query, { signal, limit = 20 } = {}) {
  if (!query || typeof query !== 'string' || query.trim().length === 0) {
    return [];
  }
  const params = new URLSearchParams({
    q: query.trim(),
    limit: String(limit)
  });
  const res = await request(`/search?${params.toString()}`, { signal });
  return res.data || [];
}

// ==========================================
// 6b. Personalized Recommendations (Perfect Match)
// ==========================================
export async function getRecommendationFacets({ signal } = {}) {
  const res = await request('/recommendations/facets', { signal });
  return res.data || null;
}

export async function findPerfectMatches(preferences, { signal } = {}) {
  const res = await request('/recommendations/match', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(preferences || {}),
    signal
  });
  return res.data || null;
}

// ==========================================
// 6c. Hidden Gems Discovery (Read-Only)
// ==========================================
export async function getHiddenGems({ interests = [], state = '', district = '', season = '', page = 1, limit = 12, signal } = {}) {
  const params = new URLSearchParams();
  if (Array.isArray(interests) && interests.length > 0) {
    params.set('interests', interests.join(','));
  }
  if (state) params.set('state', state);
  if (district) params.set('district', district);
  if (season) params.set('season', season);
  if (page) params.set('page', String(page));
  if (limit) params.set('limit', String(limit));
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await request(`/hidden-gems${qs}`, { signal });
  return res.data || null;
}

export async function getHiddenGemsFacets({ interests = [], state = '', district = '', season = '', signal } = {}) {
  const params = new URLSearchParams();
  if (Array.isArray(interests) && interests.length > 0) {
    params.set('interests', interests.join(','));
  }
  if (state) params.set('state', state);
  if (district) params.set('district', district);
  if (season) params.set('season', season);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await request(`/hidden-gems/facets${qs}`, { signal });
  return res.data || null;
}

// ==========================================
// 6d. Travel Passport Destination Picker (Read-Only Public Catalogue Only)
// ==========================================
export async function getPassportDestinations({ q = '', page = 1, limit = 20, signal } = {}) {
  const params = new URLSearchParams();
  if (typeof q === 'string' && q.trim()) params.set('q', q.trim());
  if (page) params.set('page', String(page));
  if (limit) params.set('limit', String(limit));
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await request(`/passport/destinations${qs}`, { signal });
  return {
    items: Array.isArray(res?.data) ? res.data : [],
    pagination: res?.pagination || { page: 1, limit: 20, total: 0, totalPages: 0 }
  };
}

// ==========================================
// 7. Centralized Image Management System (CIMS)
// ==========================================
export async function reportImageFailure(imageId, reason = 'Client image load failure') {
  if (!imageId) return null;
  return request('/images/report-failure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageId, reason })
  });
}

export async function getAdminAuthStatus({ signal } = {}) {
  const res = await request('/admin/auth/status', { signal, credentials: 'include' });
  inMemoryAdminCsrfToken = res?.authenticated && res?.csrfToken ? res.csrfToken : null;
  return res;
}

export async function loginAdminSession(adminKey) {
  const res = await request('/admin/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ adminKey })
  });
  inMemoryAdminCsrfToken = res?.authenticated && res?.csrfToken ? res.csrfToken : null;
  return res;
}

export async function logoutAdminSession() {
  try {
    return await request('/admin/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: inMemoryAdminCsrfToken ? { 'x-csrf-token': inMemoryAdminCsrfToken } : {}
    });
  } finally {
    inMemoryAdminCsrfToken = null;
  }
}

export async function getAdminImageOverview({ signal } = {}) {
  const res = await request('/admin/images/overview', { signal, credentials: 'include' });
  return res.data || null;
}

export async function getAdminImageFilters({ stateId, stateSlug, districtId, signal } = {}) {
  const params = new URLSearchParams();
  if (stateId) params.append('stateId', String(stateId));
  if (stateSlug) params.append('stateSlug', String(stateSlug));
  if (districtId) params.append('districtId', String(districtId));

  const queryStr = params.toString() ? `?${params.toString()}` : '';
  const res = await request(`/admin/images/filters${queryStr}`, { signal, credentials: 'include' });
  return res.data || { states: [], districts: [], touristPlaces: [] };
}

export async function getAdminImagesList({
  status,
  stateId,
  stateSlug,
  districtId,
  placeId,
  entityType,
  imageRole,
  search,
  includeInactive,
  page = 1,
  limit = 25,
  signal
} = {}) {
  const params = new URLSearchParams();
  if (status && status !== 'all') params.append('status', status);
  if (stateId) params.append('stateId', String(stateId));
  if (stateSlug && stateSlug !== 'all') params.append('stateSlug', String(stateSlug));
  if (districtId) params.append('districtId', String(districtId));
  if (placeId) params.append('placeId', String(placeId));
  if (entityType && entityType !== 'all') params.append('entityType', entityType);
  if (imageRole && imageRole !== 'all') params.append('imageRole', imageRole);
  if (search && search.trim()) params.append('search', search.trim());
  if (includeInactive) params.append('includeInactive', 'true');
  if (page) params.append('page', String(page));
  if (limit) params.append('limit', String(limit));

  const queryStr = params.toString() ? `?${params.toString()}` : '';
  const res = await request(`/admin/images${queryStr}`, { signal, credentials: 'include' });
  return {
    items: res.data || [],
    total: typeof res.total === 'number' ? res.total : (res.data || []).length,
    page: res.page || page || 1,
    limit: res.limit || limit || 25,
    totalPages: typeof res.totalPages === 'number' ? res.totalPages : 1
  };
}

export async function verifyAdminImage(id) {
  if (!id) return null;
  return request(`/admin/images/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    credentials: 'include',
    headers: inMemoryAdminCsrfToken ? { 'x-csrf-token': inMemoryAdminCsrfToken } : {}
  });
}

export async function collectWestBengalPilot() {
  return request('/admin/images/collect-wb', {
    method: 'POST',
    credentials: 'include',
    headers: inMemoryAdminCsrfToken ? { 'x-csrf-token': inMemoryAdminCsrfToken } : {}
  });
}

export default {
  getHealth,
  getReadiness,
  getStates,
  getStateBySlug,
  getDistrictsByState,
  getDistrictDetails,
  getDistrictPlaces,
  getDistrictPlaceDetail,
  getTouristPlaces,
  getPlaceById,
  getDestinations,
  getTopPlaces,
  getFeaturedDestinations,
  getCollectionItemCredits,
  searchDestinations,
  reportImageFailure,
  getAdminAuthStatus,
  loginAdminSession,
  logoutAdminSession,
  getAdminImageOverview,
  getAdminImageFilters,
  getAdminImagesList,
  verifyAdminImage,
  collectWestBengalPilot
};
