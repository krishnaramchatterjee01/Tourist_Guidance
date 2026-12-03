import crypto from 'crypto';

export const ADMIN_SESSION_COOKIE = 'cims_admin_session';
const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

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

export function isProxiedRequest(req) {
  if (!req || typeof req.get !== 'function') return false;
  return Boolean(
    req.get('x-forwarded-for') ||
      req.get('x-real-ip') ||
      req.get('forwarded') ||
      req.get('via')
  );
}

function safeTimingEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function deriveSessionSigningSecret(configuredKey) {
  return crypto
    .createHmac('sha256', configuredKey)
    .update('explore-india-cims-admin-session-v1')
    .digest();
}

export function createAdminSessionToken(configuredKey, ttlMs = DEFAULT_SESSION_TTL_MS) {
  const expiresAt = Date.now() + ttlMs;
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = `${expiresAt}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', deriveSessionSigningSecret(configuredKey))
    .update(payload)
    .digest('hex');
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token, configuredKey) {
  if (!token || typeof token !== 'string' || !configuredKey) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;

  const [expStr, nonce, sigHex] = parts;
  if (!/^\d+$/.test(expStr) || !nonce || !sigHex) return false;

  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) return false;

  const expectedSig = crypto
    .createHmac('sha256', deriveSessionSigningSecret(configuredKey))
    .update(`${expStr}.${nonce}`)
    .digest('hex');

  return safeTimingEqual(sigHex, expectedSig);
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function isRequestAdminAuthenticated(req) {
  const configuredKey = process.env.CIMS_ADMIN_KEY?.trim() || '';
  const nodeEnv = process.env.NODE_ENV || 'development';

  if (configuredKey.length > 0) {
    const providedHeaderKey = typeof req.get === 'function' ? req.get('x-admin-key') || '' : '';
    if (providedHeaderKey && safeTimingEqual(providedHeaderKey, configuredKey)) {
      return true;
    }

    const cookieHeader = typeof req.get === 'function' ? req.get('cookie') || '' : '';
    const cookies = parseCookies(cookieHeader);
    const sessionToken = cookies[ADMIN_SESSION_COOKIE];
    return verifyAdminSessionToken(sessionToken, configuredKey);
  }

  if (nodeEnv === 'production') {
    return false;
  }

  // In non-production without CIMS_ADMIN_KEY, reject any proxied request even if remoteAddress is loopback
  if (isProxiedRequest(req)) {
    return false;
  }

  const clientIp = req.ip || req.socket?.remoteAddress || '';
  return isLoopbackIp(clientIp);
}

function formatSessionCookie(value, { maxAgeSec, isProd }) {
  const attrs = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/api/admin',
    `Max-Age=${maxAgeSec}`
  ];
  if (isProd) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

/**
 * Guards all CIMS admin endpoints (read & mutation):
 * - Enforces HMAC session cookie or x-admin-key whenever CIMS_ADMIN_KEY is configured.
 * - Fails closed in production and behind proxies when CIMS_ADMIN_KEY is missing.
 */
export function requireAdminAuth(req, res, next) {
  if (!isRequestAdminAuthenticated(req)) {
    const configuredKey = process.env.CIMS_ADMIN_KEY?.trim() || '';
    const nodeEnv = process.env.NODE_ENV || 'development';

    let message = 'Forbidden: invalid or missing admin authentication';
    if (!configuredKey && nodeEnv === 'production') {
      message = 'Forbidden: admin access is disabled until CIMS_ADMIN_KEY is configured';
    } else if (!configuredKey && isProxiedRequest(req)) {
      message = 'Forbidden: proxied admin requests require CIMS_ADMIN_KEY authentication';
    }

    return res.status(403).json({
      success: false,
      authRequired: Boolean(configuredKey) || nodeEnv === 'production',
      message
    });
  }

  return next();
}

export function getAdminAuthStatus(req, res) {
  const configuredKey = process.env.CIMS_ADMIN_KEY?.trim() || '';
  const nodeEnv = process.env.NODE_ENV || 'development';
  const authRequired = Boolean(configuredKey) || nodeEnv === 'production' || isProxiedRequest(req);
  const authenticated = isRequestAdminAuthenticated(req);

  res.json({
    success: true,
    authRequired,
    authenticated
  });
}

export function loginAdminSession(req, res) {
  const configuredKey = process.env.CIMS_ADMIN_KEY?.trim() || '';
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  if (!configuredKey) {
    if (isProd || isProxiedRequest(req)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: CIMS_ADMIN_KEY is not configured on the server'
      });
    }
    return res.json({
      success: true,
      authRequired: false,
      authenticated: isRequestAdminAuthenticated(req)
    });
  }

  const submittedKey = typeof req.body?.adminKey === 'string' ? req.body.adminKey.trim() : '';
  if (!submittedKey || !safeTimingEqual(submittedKey, configuredKey)) {
    return res.status(403).json({
      success: false,
      message: 'Invalid admin authentication key'
    });
  }

  const token = createAdminSessionToken(configuredKey, DEFAULT_SESSION_TTL_MS);
  res.setHeader(
    'Set-Cookie',
    formatSessionCookie(token, { maxAgeSec: Math.floor(DEFAULT_SESSION_TTL_MS / 1000), isProd })
  );

  return res.json({
    success: true,
    authRequired: true,
    authenticated: true
  });
}

export function logoutAdminSession(req, res) {
  const isProd = (process.env.NODE_ENV || 'development') === 'production';
  res.setHeader('Set-Cookie', formatSessionCookie('', { maxAgeSec: 0, isProd }));
  return res.json({
    success: true,
    authenticated: false
  });
}

// Preserve exported name compatibility
export const requireAdminMutationAuth = requireAdminAuth;

export default requireAdminAuth;
