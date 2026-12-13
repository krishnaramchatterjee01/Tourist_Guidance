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
  const { entry, cacheHit, coalesced } = await readCache.getOrLoad(cacheKey, loader, {
    ttlMs,
    tags
  });

  if (entry.value && entry.value.__notFound) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Accept-Encoding');
    return res.status(404).json(entry.value.body);
  }

  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Cache-Control', cacheControl);
  if (entry.etag) {
    res.setHeader('ETag', entry.etag);
  }
  const cacheHeaderStatus = cacheHit
    ? 'HIT'
    : coalesced
      ? 'COALESCED'
      : readCache.isEnabled()
        ? 'MISS'
        : 'BYPASS';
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

export function setNoStoreHeaders(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Accept-Encoding');
  next();
}

export default {
  matchesIfNoneMatch,
  sendCachedJson,
  setNoStoreHeaders
};
