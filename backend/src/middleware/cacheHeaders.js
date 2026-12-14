import readCache from '../cache/readCache.js';

function normalizeTagToken(token) {
  return String(token || '').trim().replace(/^W\//i, '');
}

export function matchesIfNoneMatch(ifNoneMatchHeader, etag) {
  if (!ifNoneMatchHeader || !etag) return false;
  const trimmed = String(ifNoneMatchHeader).trim();
  if (!trimmed) return false;
  if (trimmed === '*') return true;

  const targetCore = normalizeTagToken(etag);
  const candidates = trimmed.split(',').map((t) => normalizeTagToken(t)).filter(Boolean);
  return candidates.includes(targetCore);
}

function clearCacheValidators(res) {
  if (typeof res.removeHeader === 'function') {
    res.removeHeader('ETag');
    res.removeHeader('Last-Modified');
  }
}

export function appendVaryHeader(res, field = 'Accept-Encoding') {
  if (typeof res?.vary === 'function') {
    res.vary(field);
    return;
  }
  if (typeof res?.setHeader !== 'function') return;

  const existing = typeof res.getHeader === 'function' ? res.getHeader('Vary') : null;
  const raw = Array.isArray(existing) ? existing.join(', ') : String(existing || '').trim();
  if (raw === '*') return;

  const tokens = raw ? raw.split(',').map((t) => t.trim()).filter(Boolean) : [];
  const lowerSet = new Set(tokens.map((t) => t.toLowerCase()));
  for (const candidate of (Array.isArray(field) ? field : [field])) {
    const clean = String(candidate || '').trim();
    if (!clean) continue;
    if (clean === '*') {
      res.setHeader('Vary', '*');
      return;
    }
    if (!lowerSet.has(clean.toLowerCase())) {
      lowerSet.add(clean.toLowerCase());
      tokens.push(clean);
    }
  }
  if (tokens.length > 0) {
    res.setHeader('Vary', tokens.join(', '));
  }
}

export function applyBypassCacheHeaders(res, { includeXCache = true, req = null } = {}) {
  const targetReq = req || res.req;
  if (targetReq?.headers) {
    delete targetReq.headers['if-none-match'];
    delete targetReq.headers['if-modified-since'];
  }
  appendVaryHeader(res, 'Accept-Encoding');
  res.setHeader('Cache-Control', 'no-store');
  clearCacheValidators(res);
  if (includeXCache) {
    res.setHeader('X-Cache', 'BYPASS');
    if (res.locals) {
      res.locals.cacheStatus = 'BYPASS';
    }
  }
}

export async function sendCachedJson(
  req,
  res,
  {
    cacheKey,
    tags = [],
    ttlMs = 30000,
    cacheControl = 'public, max-age=30, stale-while-revalidate=120',
    loader
  }
) {
  const enabledAtStart = readCache.isEnabled();
  const killEpochAtStart = readCache.getKillSwitchEpoch();
  const { entry, cacheHit, coalesced, bypassed } = await readCache.getOrLoad(cacheKey, loader, {
    ttlMs,
    tags
  });

  // Revalidate cache kill-switch state immediately before writing headers or sending the response
  const enabledAtEnd = readCache.isEnabled();
  const killEpochAtEnd = readCache.getKillSwitchEpoch();
  const mustBypass =
    Boolean(bypassed) ||
    !enabledAtStart ||
    !enabledAtEnd ||
    killEpochAtStart !== killEpochAtEnd;

  if (entry.value && entry.value.__notFound) {
    applyBypassCacheHeaders(res, { includeXCache: mustBypass, req });
    return res.status(404).json(entry.value.body);
  }

  if (mustBypass) {
    applyBypassCacheHeaders(res, { includeXCache: true, req });
    if (typeof entry.jsonStr === 'string') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(entry.jsonStr);
    }
    return res.json(entry.value);
  }

  appendVaryHeader(res, 'Accept-Encoding');
  res.setHeader('Cache-Control', cacheControl);
  if (entry.etag) {
    res.setHeader('ETag', entry.etag);
  }
  const cacheHeaderStatus = cacheHit
    ? 'HIT'
    : coalesced
      ? 'COALESCED'
      : 'MISS';
  res.setHeader('X-Cache', cacheHeaderStatus);
  res.locals.cacheStatus = cacheHeaderStatus;

  if (matchesIfNoneMatch(req.headers['if-none-match'], entry.etag)) {
    return res.status(304).end();
  }

  if (typeof entry.jsonStr === 'string') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.send(entry.jsonStr);
  }

  return res.json(entry.value);
}

export function defaultApiNoStoreHeaders(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  appendVaryHeader(res, 'Accept-Encoding');
  clearCacheValidators(res);
  if (!readCache.isEnabled() && req?.headers) {
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
  }
  next();
}

export function setNoStoreHeaders(req, res, next) {
  applyBypassCacheHeaders(res, { includeXCache: false, req });
  next();
}

export default {
  matchesIfNoneMatch,
  appendVaryHeader,
  applyBypassCacheHeaders,
  defaultApiNoStoreHeaders,
  sendCachedJson,
  setNoStoreHeaders
};
