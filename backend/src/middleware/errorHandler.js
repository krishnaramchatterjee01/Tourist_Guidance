const TRANSIENT_DB_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_SEQUENCE_TIMEOUT',
  'PROTOCOL_ENQUEUE_AFTER_QUIT',
  'ER_QUERY_TIMEOUT',
  'ER_CLIENT_INTERACTION_TIMEOUT',
  'ER_CON_COUNT_ERROR',
  'ETIMEDOUT',
  'ENOTFOUND',
  'POOL_ENQUEUELIMIT'
]);

const TRANSIENT_DB_ERRNOS = new Set([
  1040, // ER_CON_COUNT_ERROR
  1317, // ER_QUERY_INTERRUPTED
  3024  // ER_QUERY_TIMEOUT (MAX_EXECUTION_TIME exceeded)
]);

export function isOverloadOrDbUnavailableError(err) {
  if (!err) return false;
  if (TRANSIENT_DB_ERROR_CODES.has(err.code)) return true;
  if (TRANSIENT_DB_ERRNOS.has(err.errno)) return true;
  if (typeof err.message === 'string' && /Queue limit reached/i.test(err.message)) return true;
  return false;
}

function clearCacheValidators(res) {
  if (typeof res.removeHeader === 'function') {
    res.removeHeader('ETag');
    res.removeHeader('Last-Modified');
  }
}

export function errorHandler(err, req, res, next) {
  const isDev = process.env.NODE_ENV === 'development';

  if (isOverloadOrDbUnavailableError(err)) {
    const retryAfter = Math.max(parseInt(err.retryAfterSeconds ?? process.env.RETRY_AFTER_SECONDS ?? 5, 10) || 5, 1);
    res.setHeader('Retry-After', String(retryAfter));
    res.setHeader('Cache-Control', 'no-store');
    clearCacheValidators(res);
    return res.status(503).json({
      success: false,
      code: 'SERVICE_UNAVAILABLE',
      retryAfterSeconds: retryAfter,
      message: 'Database service is temporarily busy or unavailable. Please retry shortly.'
    });
  }

  const statusCode = err.statusCode || 500;
  res.setHeader('Cache-Control', 'no-store');
  clearCacheValidators(res);
  const safeMessage =
    statusCode >= 500 && !isDev
      ? 'Internal Server Error'
      : (err.message || 'Internal Server Error');

  const response = {
    success: false,
    message: safeMessage
  };

  if (isDev && err.stack) {
    response.stack = err.stack;
  }

  return res.status(statusCode).json(response);
}

export function notFoundHandler(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  clearCacheValidators(res);
  res.status(404).json({
    success: false,
    message: `API endpoint not found: ${req.method} ${req.originalUrl}`
  });
}

export default {
  isOverloadOrDbUnavailableError,
  errorHandler,
  notFoundHandler
};
