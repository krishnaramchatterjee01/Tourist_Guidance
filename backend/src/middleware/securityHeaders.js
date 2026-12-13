import helmet from 'helmet';

export const VETTED_IMAGE_ORIGINS = [
  'https://upload.wikimedia.org',
  'https://thumb.wikimedia.org',
  'https://commons.wikimedia.org',
  'https://live.staticflickr.com',
  'https://pd.w.org',
  'https://wbcadc.com',
  'https://www.kushalpalli.in',
  'https://ajodhyaflametree.com',
  'https://images.unsplash.com'
];

export function resolveCspMode() {
  const raw = String(process.env.CSP_MODE || 'enforce').trim().toLowerCase();
  if (raw === 'off' || raw === 'disabled' || raw === 'false') return 'off';
  if (raw === 'report-only' || raw === 'report_only' || raw === 'reportonly') return 'report-only';
  return 'enforce';
}

export function buildCspDirectives() {
  const extraImgOrigins = String(process.env.CSP_EXTRA_IMG_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('https://'));

  const directives = {
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'self'"],
    objectSrc: ["'none'"],
    scriptSrc: ["'self'"],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
    imgSrc: ["'self'", 'data:', 'blob:', ...new Set([...VETTED_IMAGE_ORIGINS, ...extraImgOrigins])],
    mediaSrc: ["'self'"],
    connectSrc: ["'self'"]
  };

  // Disable implicit upgrade-insecure-requests on local HTTP setups unless explicitly opted in for TLS deployments
  if (process.env.CSP_UPGRADE_INSECURE_REQUESTS === 'true') {
    directives.upgradeInsecureRequests = [];
  } else {
    directives.upgradeInsecureRequests = null;
  }

  return directives;
}

export function createSecurityHeadersMiddleware() {
  const mode = resolveCspMode();
  const contentSecurityPolicy =
    mode === 'off'
      ? false
      : {
          useDefaults: true,
          reportOnly: mode === 'report-only',
          directives: buildCspDirectives()
        };

  return helmet({
    contentSecurityPolicy,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  });
}

export function securityHeadersMiddleware(req, res, next) {
  return createSecurityHeadersMiddleware()(req, res, next);
}

export default {
  VETTED_IMAGE_ORIGINS,
  resolveCspMode,
  buildCspDirectives,
  createSecurityHeadersMiddleware,
  securityHeadersMiddleware
};
