import crypto from 'node:crypto';

export function computeWeakEtag(payload) {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const hash = crypto.createHash('sha256').update(serialized).digest('hex').slice(0, 24);
  return `W/"${hash}"`;
}

export class BoundedReadCache {
  constructor(options = {}) {
    this.maxEntries = Math.max(parseInt(options.maxEntries ?? process.env.READ_CACHE_MAX_ENTRIES ?? 500, 10) || 500, 1);
    this.maxBytes = Math.max(parseInt(options.maxBytes ?? process.env.READ_CACHE_MAX_BYTES ?? (25 * 1024 * 1024), 10) || (25 * 1024 * 1024), 1024);
    this.maxEntryBytes = Math.max(parseInt(options.maxEntryBytes ?? process.env.READ_CACHE_MAX_ENTRY_BYTES ?? (2 * 1024 * 1024), 10) || (2 * 1024 * 1024), 512);
    this.enabledOverride = options.enabled !== undefined ? options.enabled : null;
    this.entries = new Map();
    this.inFlight = new Map();
    this.totalBytes = 0;
    this.metrics = {
      hits: 0,
      misses: 0,
      coalesced: 0,
      expirations: 0,
      evictions: 0,
      invalidations: 0,
      staleFlightPrevented: 0,
      oversizedSkips: 0
    };
  }

  isEnabled() {
    if (typeof this.enabledOverride === 'boolean') return this.enabledOverride;
    if (process.env.ENABLE_READ_CACHE === 'false') return false;
    if (process.env.ENABLE_READ_CACHE === 'true') return true;
    return process.env.NODE_ENV !== 'test';
  }

  setEnabled(value) {
    this.enabledOverride = typeof value === 'boolean' ? value : null;
    if (value === false) {
      this.clear();
    }
  }

  #deleteEntry(key, entry) {
    this.entries.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - (entry?.bytes || 0));
  }

  get(key) {
    if (!this.isEnabled()) return null;
    const entry = this.entries.get(key);
    if (!entry) {
      this.metrics.misses += 1;
      return null;
    }

    if (Date.now() >= entry.expiresAt) {
      this.#deleteEntry(key, entry);
      this.metrics.expirations += 1;
      this.metrics.misses += 1;
      return null;
    }

    // LRU touch: re-insert as most recently used
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.metrics.hits += 1;
    return entry;
  }

  set(key, value, { ttlMs = 30000, tags = [], etag = null } = {}) {
    if (!this.isEnabled()) return null;
    const jsonStr = JSON.stringify(value);
    const bytes = Buffer.byteLength(jsonStr, 'utf8');

    if (bytes > this.maxEntryBytes || bytes > this.maxBytes) {
      this.metrics.oversizedSkips += 1;
      return null;
    }

    const existing = this.entries.get(key);
    if (existing) {
      this.#deleteEntry(key, existing);
    }

    const safeTtl = Math.max(Number(ttlMs) || 1000, 1);
    const entry = {
      key,
      value,
      jsonStr,
      etag: etag || computeWeakEtag(jsonStr),
      tags: new Set(Array.isArray(tags) ? tags.filter(Boolean) : []),
      bytes,
      createdAt: Date.now(),
      expiresAt: Date.now() + safeTtl
    };

    this.entries.set(key, entry);
    this.totalBytes += bytes;

    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldest = this.entries.entries().next().value;
      if (!oldest) break;
      this.#deleteEntry(oldest[0], oldest[1]);
      this.metrics.evictions += 1;
    }

    return entry;
  }

  async getOrLoad(key, loaderFn, { ttlMs = 30000, tags = [], getDynamicTags = null, shouldCache = null } = {}) {
    const cached = this.get(key);
    if (cached) {
      return {
        entry: cached,
        cacheHit: true,
        coalesced: false
      };
    }

    if (!this.isEnabled()) {
      const value = await loaderFn();
      return {
        entry: {
          key,
          value,
          etag: computeWeakEtag(value),
          tags: new Set(tags),
          bytes: 0
        },
        cacheHit: false,
        coalesced: false
      };
    }

    const existingFlight = this.inFlight.get(key);
    if (existingFlight && !existingFlight.stale) {
      this.metrics.coalesced += 1;
      const entry = await existingFlight.promise;
      return {
        entry,
        cacheHit: false,
        coalesced: true
      };
    }

    const flight = {
      key,
      tags: new Set(Array.isArray(tags) ? tags.filter(Boolean) : []),
      stale: false,
      promise: null
    };

    flight.promise = (async () => {
      try {
        const value = await loaderFn();
        if (typeof getDynamicTags === 'function') {
          const dynTags = getDynamicTags(value) || [];
          for (const dt of dynTags) {
            if (dt) flight.tags.add(dt);
          }
        }

        const jsonStr = JSON.stringify(value);
        const computedEtag = computeWeakEtag(jsonStr);
        const cacheable = typeof shouldCache === 'function' ? Boolean(shouldCache(value)) : !(value && value.__notFound);

        if (!cacheable || flight.stale || !this.isEnabled()) {
          if (flight.stale) this.metrics.staleFlightPrevented += 1;
          return {
            key,
            value,
            jsonStr,
            etag: computedEtag,
            tags: flight.tags,
            bytes: Buffer.byteLength(jsonStr, 'utf8')
          };
        }

        const stored = this.set(key, value, {
          ttlMs,
          tags: Array.from(flight.tags),
          etag: computedEtag
        });

        return stored || {
          key,
          value,
          jsonStr,
          etag: computedEtag,
          tags: flight.tags,
          bytes: Buffer.byteLength(jsonStr, 'utf8')
        };
      } finally {
        if (this.inFlight.get(key) === flight) {
          this.inFlight.delete(key);
        }
      }
    })();

    this.inFlight.set(key, flight);
    const entry = await flight.promise;
    return {
      entry,
      cacheHit: false,
      coalesced: false
    };
  }

  invalidateKey(key) {
    let removed = 0;
    const existing = this.entries.get(key);
    if (existing) {
      this.#deleteEntry(key, existing);
      removed += 1;
    }
    const flight = this.inFlight.get(key);
    if (flight) {
      flight.stale = true;
      this.inFlight.delete(key);
    }
    this.metrics.invalidations += 1;
    return removed;
  }

  invalidateByPrefix(prefix) {
    if (!prefix) return 0;
    let removed = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (key.startsWith(prefix)) {
        this.#deleteEntry(key, entry);
        removed += 1;
      }
    }
    for (const [key, flight] of this.inFlight.entries()) {
      if (key.startsWith(prefix)) {
        flight.stale = true;
        this.inFlight.delete(key);
      }
    }
    this.metrics.invalidations += 1;
    return removed;
  }

  invalidateTags(tags = []) {
    const tagSet = new Set(Array.isArray(tags) ? tags.filter(Boolean) : [tags].filter(Boolean));
    if (tagSet.size === 0) return 0;

    let removed = 0;
    for (const [key, entry] of this.entries.entries()) {
      for (const t of entry.tags) {
        if (tagSet.has(t)) {
          this.#deleteEntry(key, entry);
          removed += 1;
          break;
        }
      }
    }

    for (const [key, flight] of this.inFlight.entries()) {
      for (const t of flight.tags) {
        if (tagSet.has(t)) {
          flight.stale = true;
          this.inFlight.delete(key);
          break;
        }
      }
    }

    this.metrics.invalidations += 1;
    return removed;
  }

  clear() {
    const prevSize = this.entries.size;
    this.entries.clear();
    this.totalBytes = 0;
    for (const [key, flight] of this.inFlight.entries()) {
      flight.stale = true;
      this.inFlight.delete(key);
    }
    this.metrics.invalidations += 1;
    return prevSize;
  }

  getStats() {
    return {
      enabled: this.isEnabled(),
      size: this.entries.size,
      maxEntries: this.maxEntries,
      totalBytes: this.totalBytes,
      maxBytes: this.maxBytes,
      maxEntryBytes: this.maxEntryBytes,
      inFlightCount: this.inFlight.size,
      ...this.metrics
    };
  }
}

export const CACHE_KEYS = {
  statesList: (type = 'all') => `states:list:type=${String(type || 'all').toLowerCase()}`,
  stateDetail: (stateSlug) => `state:detail:${String(stateSlug).toLowerCase()}`,
  stateDistricts: (stateSlug) => `state:districts:${String(stateSlug).toLowerCase()}`,
  districtDetail: (stateSlug, districtSlug, fields = 'summary') =>
    `district:detail:${String(stateSlug).toLowerCase()}:${String(districtSlug).toLowerCase()}:fields=${fields}`,
  districtPlaces: (stateSlug, districtSlug, { category = '', search = '', page = '', limit = '', fields = 'summary' } = {}) =>
    `district:places:${String(stateSlug).toLowerCase()}:${String(districtSlug).toLowerCase()}:cat=${category}:search=${search}:page=${page}:limit=${limit}:fields=${fields}`,
  placeDetail: (stateSlug, districtSlug, spotSlug) =>
    `place:detail:${String(stateSlug).toLowerCase()}:${String(districtSlug).toLowerCase()}:${String(spotSlug).toLowerCase()}`,
  placesList: ({ category = '', page = 1, limit = 100, fields = 'summary' } = {}) =>
    `places:list:cat=${category}:page=${page}:limit=${limit}:fields=${fields}`,
  placeById: (idOrSlug) => `places:by_id:${String(idOrSlug).toLowerCase()}`,
  collection: (name) => `collections:${name}`
};

export const readCache = new BoundedReadCache();

export default readCache;
