import crypto from 'node:crypto';

export function sanitizeRequestId(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  if (/^[a-zA-Z0-9_-]{4,64}$/.test(clean)) return clean;
  return null;
}

export function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  const requestId = sanitizeRequestId(req.headers['x-request-id']) || crypto.randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  res.on('finish', () => {
    const durationMs = Number(((Number(process.hrtime.bigint() - start)) / 1e6).toFixed(2));
    // Log sanitized path without query parameters, cookies, or secrets
    const sanitizedPath = String(req.originalUrl || req.url || '').split('?')[0];

    if (process.env.NODE_ENV !== 'test' || process.env.ENABLE_STRUCTURED_LOGS === 'true') {
      const logEntry = {
        timestamp: new Date().toISOString(),
        requestId,
        method: req.method,
        path: sanitizedPath,
        status: res.statusCode,
        durationMs,
        cacheStatus: res.locals?.cacheStatus || 'NONE'
      };
      console.log(JSON.stringify(logEntry));
    }
  });
  next();
}

export default requestLogger;
