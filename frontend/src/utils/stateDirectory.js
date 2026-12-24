export const STATE_DIRECTORY_LANDING_PATH = '/states';
export const STATE_DIRECTORY_REGIONS_PATH = '/states/regions';

export const STATE_CATEGORY_TABS = Object.freeze([
  {
    key: 'all',
    routeValue: 'all',
    regionCategory: 'all',
    label: 'All',
    title: 'All Regions of India',
    badge: 'All Regions Directory',
    subtitle: 'Browse all 28 states and 8 union territories of India.',
    searchPlaceholder: 'Search regions, states, or capitals...',
    countUnit: 'Regions'
  },
  {
    key: 'states',
    routeValue: 'states',
    regionCategory: 'state',
    label: '28 States',
    title: 'States of India',
    badge: 'States Directory',
    subtitle: 'Explore all 28 Indian states and open each state tourism portal.',
    searchPlaceholder: 'Search states or capitals...',
    countUnit: 'Regions'
  },
  {
    key: 'union-territories',
    routeValue: 'union-territories',
    regionCategory: 'ut',
    label: '8 Union Territories',
    title: 'Union Territories of India',
    badge: 'Union Territories Directory',
    subtitle: 'Discover all 8 union territories of India across coastlines, islands, and Himalayan valleys.',
    searchPlaceholder: 'Search union territories...',
    countUnit: 'Regions'
  }
]);

const TAB_BY_KEY = new Map(STATE_CATEGORY_TABS.map((tab) => [tab.key, tab]));

const CATEGORY_ALIASES = Object.freeze({
  all: 'all',
  states: 'states',
  state: 'states',
  'union-territories': 'union-territories',
  'union-territory': 'union-territories',
  ut: 'union-territories',
  uts: 'union-territories'
});

/**
 * Validates and normalizes State Directory listing ?category= query parameter.
 * Empty/missing defaults cleanly to 'all'; unknown non-empty values return valid: false.
 */
export function parseStateDirectoryCategory(rawCategory = '') {
  const trimmed = String(rawCategory || '').trim().toLowerCase();
  if (!trimmed) {
    const tab = TAB_BY_KEY.get('all');
    return {
      valid: true,
      explicit: false,
      key: tab.key,
      regionCategory: tab.regionCategory,
      requestedCategory: '',
      tab
    };
  }

  const canonicalKey = CATEGORY_ALIASES[trimmed];
  if (!canonicalKey || !TAB_BY_KEY.has(canonicalKey)) {
    return {
      valid: false,
      explicit: true,
      key: null,
      regionCategory: null,
      requestedCategory: String(rawCategory || '').trim(),
      tab: null
    };
  }

  const tab = TAB_BY_KEY.get(canonicalKey);
  return {
    valid: true,
    explicit: true,
    key: tab.key,
    regionCategory: tab.regionCategory,
    requestedCategory: String(rawCategory || '').trim(),
    tab
  };
}

/**
 * Builds canonical route URL for the dedicated Region Cards Listing Page.
 */
export function buildStateRegionsUrl({ category = 'all', search = '' } = {}) {
  const parsed = parseStateDirectoryCategory(category);
  const key = parsed.valid ? parsed.key : 'all';
  const params = new URLSearchParams();
  params.set('category', key);
  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    params.set('search', trimmedSearch);
  }
  return `${STATE_DIRECTORY_REGIONS_PATH}?${params.toString()}`;
}

export function getRegionTargetUrl(region) {
  const raw = region?.buttonUrl || region?.url;
  if (!raw) return STATE_DIRECTORY_LANDING_PATH;
  return raw.startsWith('/') ? raw : `/${raw}`;
}

function compareRegionsAlphabetically(a, b) {
  const catRank = (cat) => (cat === 'state' ? 0 : cat === 'ut' ? 1 : 2);
  const rankDiff = catRank(a?.category) - catRank(b?.category);
  if (rankDiff !== 0) return rankDiff;
  return String(a?.name || '').localeCompare(String(b?.name || ''), 'en', { sensitivity: 'base' });
}

/**
 * Deduplicates regions by normalized name, applies category + search filters
 * across name, title, capital, and description, and keeps alphabetical ordering.
 */
export function filterAndSortRegions(regions = [], { category = 'all', search = '' } = {}) {
  if (!Array.isArray(regions)) return [];
  const parsed = parseStateDirectoryCategory(category);
  if (!parsed.valid) return [];

  const q = String(search || '').trim().toLowerCase();
  const seen = new Set();
  const matched = [];

  for (const region of regions) {
    if (!region || !region.name) continue;
    const dedupKey = `${String(region.category || '').toLowerCase()}:${String(region.name).trim().toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    if (parsed.regionCategory !== 'all' && region.category !== parsed.regionCategory) {
      continue;
    }

    if (q) {
      const nameMatch = region.name.toLowerCase().includes(q);
      const titleMatch = region.title && region.title.toLowerCase().includes(q);
      const capitalMatch = region.capital && region.capital.toLowerCase().includes(q);
      const descMatch = region.desc && region.desc.toLowerCase().includes(q);
      if (!nameMatch && !titleMatch && !capitalMatch && !descMatch) {
        continue;
      }
    }

    matched.push(region);
  }

  return matched.sort(compareRegionsAlphabetically);
}

/**
 * Builds ranked autocomplete suggestions across state/UT names and capitals.
 */
export function getRegionAutocompleteMatches(regions = [], query = '', limit = 6) {
  const q = String(query || '').trim().toLowerCase();
  if (!q || !Array.isArray(regions)) return [];

  const deduped = filterAndSortRegions(regions, { category: 'all', search: q });
  return deduped
    .sort((a, b) => {
      const aPrefix =
        a.name.toLowerCase().startsWith(q) || (a.capital && a.capital.toLowerCase().startsWith(q));
      const bPrefix =
        b.name.toLowerCase().startsWith(q) || (b.capital && b.capital.toLowerCase().startsWith(q));
      if (aPrefix !== bPrefix) return aPrefix ? -1 : 1;
      return compareRegionsAlphabetically(a, b);
    })
    .slice(0, limit);
}
