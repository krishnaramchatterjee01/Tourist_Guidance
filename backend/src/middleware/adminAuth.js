import crypto from 'crypto';

function isLoopbackIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return false;
  const ip = rawIp.trim().toLowerCase();
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '::ffff:127.0.0.1' ||
    ip === 'localhost'
  );
}

function safeTimingEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Guards CIMS admin mutation endpoints against unauthorized remote/public calls.
 * - If CIMS_ADMIN_KEY is configured, requires a matching `x-admin-key` header in all environments.
 * - If unconfigured: fails closed in production; in dev/test allows loopback requests only.
 */
export function requireAdminMutationAuth(req, res, next) {
  const configuredKey = process.env.CIMS_ADMIN_KEY;
  const nodeEnv = process.env.NODE_ENV || 'development';

  if (configuredKey && configuredKey.trim().length > 0) {
    const providedKey = req.get('x-admin-key') || '';
    if (!safeTimingEqual(providedKey, configuredKey.trim())) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: invalid or missing admin authentication key'
      });
    }
    return next();
  }

  if (nodeEnv === 'production') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: admin mutations are disabled until CIMS_ADMIN_KEY is configured'
    });
  }

  const clientIp = req.ip || req.socket?.remoteAddress || '';
  if (!isLoopbackIp(clientIp)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: admin mutation endpoints accept only local requests without an admin key'
    });
  }

  return next();
}

export default requireAdminMutationAuth;
