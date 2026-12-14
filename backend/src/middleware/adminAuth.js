import crypto from 'crypto';
import { env } from '../config/env.js';

export const ADMIN_SESSION_COOKIE = 'cims_admin_session';
const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const MAX_REVOKED_SESSIONS = 10000;
const UNSAFE_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Server-side revocation store mapping revoked session nonce (jti) -> expiry timestamp
const revokedSessionNonces = new Map();

function pruneRevokedSessions(now = Date.now()) {
  for (const [nonce, expiresAt] of revokedSessionNonces.entries()) {
    if (!Number.isFinite(expiresAt) || expiresAt <= now) {
      revokedSessionNonces.delete(nonce);
    }
  }
  while (revokedSessionNonces.size >= MAX_REVOKED_SESSIONS) {
    const oldestKey = revokedSessionNonces.keys().next().value;
    if (!oldestKey) break;
    revokedSessionNonces.delete(oldestKey);
  }
}

export function revokeSessionNonce(nonce, expiresAt) {
  if (!nonce || !Number.isFinite(expiresAt)) return;
  pruneRevokedSessions();
  revokedSessionNonces.set(nonce, expiresAt);
}

export function isSessionNonceRevoked(nonce) {
  if (!nonce) return false;
  const expiresAt = revokedSessionNonces.get(nonce);
  if (!expiresAt) return false;
  if (Date.now() >= expiresAt) {
    revokedSessionNonces.delete(nonce);
    return false;
  }
  return true;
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

export function deriveCsrfTokenForSession(expiresAt, nonce, configuredKey) {
  if (!configuredKey || !nonce || !Number.isFinite(Number(expiresAt))) return '';
  return crypto
    .createHmac('sha256', deriveSessionSigningSecret(configuredKey))
    .update(`csrf.${expiresAt}.${nonce}`)
    .digest('hex');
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

export function parseVerifiedSessionToken(token, configuredKey) {
  if (!token || typeof token !== 'string' || !configuredKey) {
    return { valid: false };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { valid: false };
  }

  const [expStr, nonce, sigHex] = parts;
  if (!/^\d+$/.test(expStr) || !nonce || !sigHex) {
    return { valid: false };
  }

  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt) {
    return { valid: false, expired: true };
  }

  const expectedSig = crypto
    .createHmac('sha256', deriveSessionSigningSecret(configuredKey))
    .update(`${expStr}.${nonce}`)
    .digest('hex');

  if (!safeTimingEqual(sigHex, expectedSig)) {
    return { valid: false };
  }

  if (isSessionNonceRevoked(nonce)) {
    return { valid: false, revoked: true, nonce, expiresAt };
  }

  return {
    valid: true,
    expiresAt,
    nonce,
    csrfToken: deriveCsrfTokenForSession(expiresAt, nonce, configuredKey)
  };
}

export function verifyAdminSessionToken(token, configuredKey) {
  return parseVerifiedSessionToken(token, configuredKey).valid;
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

function getAllowedOrigins(req) {
  const allowed = new Set();
  for (const rawOrigin of [process.env.CIMS_FRONTEND_URL, process.env.FRONTEND_URL, env.FRONTEND_URL]) {
    if (!rawOrigin) continue;
    try {
      allowed.add(new URL(rawOrigin).origin.toLowerCase());
    } catch {
      // ignore invalid FRONTEND_URL / CIMS_FRONTEND_URL
    }
  }

  const host = typeof req?.get === 'function' ? req.get('host') : '';
  if (host) {
    const proto = req.protocol || 'http';
    allowed.add(`${proto}://${host}`.toLowerCase());
    allowed.add(`https://${host}`.toLowerCase());
    allowed.add(`http://${host}`.toLowerCase());
  }

  if ((process.env.NODE_ENV || 'development') !== 'production') {
    for (const devOrigin of [
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://localhost:5173',
      'http://127.0.0.1:5173'
    ]) {
      allowed.add(devOrigin);
    }
  }

  return allowed;
}

function isOriginAllowed(req) {
  const origin = typeof req?.get === 'function' ? req.get('origin') : '';
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin).origin.toLowerCase();
    return getAllowedOrigins(req).has(parsedOrigin);
  } catch {
    return false;
  }
}

export function authenticateAdminRequest(req) {
  const configuredKey = process.env.CIMS_ADMIN_KEY?.trim() || '';

  // Strict fail-closed policy: empty or missing CIMS_ADMIN_KEY never authenticates
  if (configuredKey.length === 0) {
    return { authenticated: false, mode: 'unconfigured', configuredKey: '' };
  }

  const providedHeaderKey = typeof req?.get === 'function' ? req.get('x-admin-key') || '' : '';
  if (providedHeaderKey && safeTimingEqual(providedHeaderKey, configuredKey)) {
    return { authenticated: true, mode: 'header', configuredKey };
  }

  const cookieHeader = typeof req?.get === 'function' ? req.get('cookie') || '' : '';
  const cookies = parseCookies(cookieHeader);
  const sessionToken = cookies[ADMIN_SESSION_COOKIE];
  const claims = parseVerifiedSessionToken(sessionToken, configuredKey);

  if (claims.valid) {
    return { authenticated: true, mode: 'cookie', claims, configuredKey };
  }

  return {
    authenticated: false,
    mode: claims.revoked ? 'revoked' : claims.expired ? 'expired' : 'none',
    configuredKey
  };
}

export function isRequestAdminAuthenticated(req) {
  return authenticateAdminRequest(req).authenticated;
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

function verifyCookieCsrf(req, authResult) {
  if (!isOriginAllowed(req)) {
    return { ok: false, message: 'Forbidden: cross-origin admin request rejected' };
  }

  const providedCsrf = typeof req?.get === 'function' ? req.get('x-csrf-token') || '' : '';
  const expectedCsrf = authResult.claims?.csrfToken || '';
  if (!providedCsrf || !expectedCsrf || !safeTimingEqual(providedCsrf, expectedCsrf)) {
    return { ok: false, message: 'Forbidden: invalid or missing CSRF token' };
  }

  return { ok: true };
}

/**
 * Guards all CIMS admin endpoints (read & mutation):
 * - Always fails closed when CIMS_ADMIN_KEY is missing or empty.
 * - Requires HMAC session cookie (non-revoked, unexpired) or x-admin-key.
 * - Enforces CSRF token and Origin validation on cookie-authenticated unsafe methods.
 */
export function requireAdminAuth(req, res, next) {
  const auth = authenticateAdminRequest(req);
  if (!auth.authenticated) {
    const message =
      auth.mode === 'unconfigured'
        ? 'Forbidden: admin access is disabled until CIMS_ADMIN_KEY is configured'
        : auth.mode === 'revoked'
          ? 'Forbidden: admin session has been logged out'
          : 'Forbidden: invalid or missing admin authentication';

    return res.status(403).json({
      success: false,
      authRequired: true,
      message
    });
  }

  if (auth.mode === 'cookie' && UNSAFE_HTTP_METHODS.has(String(req.method || 'GET').toUpperCase())) {
    const csrfCheck = verifyCookieCsrf(req, auth);
    if (!csrfCheck.ok) {
      return res.status(403).json({
        success: false,
        authRequired: true,
        message: csrfCheck.message
      });
    }
  }

  req.adminAuth = auth;
  return next();
}

export function getAdminAuthStatus(req, res) {
  const auth = authenticateAdminRequest(req);
  const payload = {
    success: true,
    authRequired: true,
    authenticated: auth.authenticated
  };

  if (auth.authenticated && auth.mode === 'cookie' && auth.claims?.csrfToken) {
    payload.csrfToken = auth.claims.csrfToken;
  }

  res.json(payload);
}

export function loginAdminSession(req, res) {
  const configuredKey = process.env.CIMS_ADMIN_KEY?.trim() || '';
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';

  if (!configuredKey) {
    return res.status(403).json({
      success: false,
      authRequired: true,
      message: 'Forbidden: CIMS_ADMIN_KEY is not configured on the server'
    });
  }

  if (!isOriginAllowed(req)) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden: cross-origin login request rejected'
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
  const claims = parseVerifiedSessionToken(token, configuredKey);

  res.setHeader(
    'Set-Cookie',
    formatSessionCookie(token, { maxAgeSec: Math.floor(DEFAULT_SESSION_TTL_MS / 1000), isProd })
  );

  return res.json({
    success: true,
    authRequired: true,
    authenticated: true,
    csrfToken: claims.csrfToken
  });
}

export function logoutAdminSession(req, res) {
  const isProd = (process.env.NODE_ENV || 'development') === 'production';
  const auth = authenticateAdminRequest(req);

  if (auth.authenticated && auth.mode === 'cookie') {
    const csrfCheck = verifyCookieCsrf(req, auth);
    if (!csrfCheck.ok) {
      return res.status(403).json({
        success: false,
        message: csrfCheck.message
      });
    }
    revokeSessionNonce(auth.claims.nonce, auth.claims.expiresAt);
  }

  res.setHeader('Set-Cookie', formatSessionCookie('', { maxAgeSec: 0, isProd }));
  return res.json({
    success: true,
    authenticated: false
  });
}

export const requireAdminMutationAuth = requireAdminAuth;
