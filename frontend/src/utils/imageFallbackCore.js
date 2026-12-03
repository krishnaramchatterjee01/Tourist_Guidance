export const LEGACY_BROKEN_PLACEHOLDER = '/assets/images/destination-placeholder.svg';

export const TERMINAL_FALLBACK =
  'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201%201%22%2F%3E';

export const isNonEmptyString = (val) => typeof val === 'string' && val.trim().length > 0;

/**
 * Resolves the canonical public SVG placeholder path using Vite's BASE_URL when available.
 */
export function resolvePublicPlaceholderUrl() {
  let baseUrl = '/';
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) {
      baseUrl = import.meta.env.BASE_URL;
    }
  } catch {
    baseUrl = '/';
  }
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${normalizedBase}images/destination-placeholder.svg`;
}

export const PUBLIC_PLACEHOLDER_URL = resolvePublicPlaceholderUrl();

export function normalizeFrontendImageUrl(rawUrl) {
  if (!isNonEmptyString(rawUrl)) return null;
  const trimmed = rawUrl.trim();
  if (trimmed === LEGACY_BROKEN_PLACEHOLDER) {
    return PUBLIC_PLACEHOLDER_URL;
  }
  return trimmed;
}

export function isRemoteHttpUrl(url) {
  return isNonEmptyString(url) && /^https?:\/\//i.test(url.trim());
}

export function isPlaceholderUrl(url, bundledFallback = null) {
  if (!isNonEmptyString(url)) return true;
  const trimmed = url.trim();
  return (
    trimmed === LEGACY_BROKEN_PLACEHOLDER ||
    trimmed === '/images/destination-placeholder.svg' ||
    trimmed === PUBLIC_PLACEHOLDER_URL ||
    (bundledFallback && trimmed === bundledFallback) ||
    trimmed === TERMINAL_FALLBACK ||
    trimmed.endsWith('/images/destination-placeholder.svg')
  );
}

export function normalizePositiveId(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : null;
}

/**
 * Builds an ordered, deduplicated multi-tier candidate chain:
 * 1. Primary image (with matched onlineImageId + attribution)
 * 2. Backup image (with its own matched onlineImageId + attribution)
 * 3. Custom local fallback image (without online ID/attribution)
 * 4. Verified public SVG placeholder
 * 5. Bundled static SVG asset fallback
 * 6. Inline 1x1 transparent SVG terminal fallback (prevents onError loops)
 */
export function buildImageCandidates({
  src,
  onlineImageId,
  provider,
  photographer,
  license,
  attribution,
  sourcePageUrl,
  backupImage,
  backupOnlineImageId,
  backupProvider,
  backupPhotographer,
  backupLicense,
  backupAttribution,
  backupSourcePageUrl,
  backupImageMeta,
  fallbackSrc,
  defaultFallback = PUBLIC_PLACEHOLDER_URL
} = {}) {
  const candidates = [];
  const seenUrls = new Set();

  const pushCandidate = (candidate) => {
    const normalized = normalizeFrontendImageUrl(candidate.url);
    if (!normalized || seenUrls.has(normalized)) return;
    seenUrls.add(normalized);
    candidates.push({
      ...candidate,
      url: normalized
    });
  };

  const normalizedPrimary = normalizeFrontendImageUrl(src);
  if (normalizedPrimary && !isPlaceholderUrl(normalizedPrimary, defaultFallback)) {
    const validPrimaryId = normalizePositiveId(onlineImageId);
    const isOnline = Boolean(validPrimaryId || isRemoteHttpUrl(normalizedPrimary));
    pushCandidate({
      url: normalizedPrimary,
      tier: 'primary',
      isOnline,
      isPlaceholder: false,
      onlineImageId: isOnline ? validPrimaryId : null,
      provider: isOnline ? (provider || null) : null,
      photographer: isOnline ? (photographer || null) : null,
      license: isOnline ? (license || null) : null,
      attribution: isOnline ? (attribution || null) : null,
      sourcePageUrl: isOnline ? (sourcePageUrl || null) : null
    });
  }

  const resolvedBackupUrl = normalizeFrontendImageUrl(backupImage || backupImageMeta?.url);
  if (resolvedBackupUrl && !isPlaceholderUrl(resolvedBackupUrl, defaultFallback)) {
    const validBackupId = normalizePositiveId(backupOnlineImageId ?? backupImageMeta?.onlineImageId);
    const isOnline = Boolean(validBackupId || isRemoteHttpUrl(resolvedBackupUrl));
    pushCandidate({
      url: resolvedBackupUrl,
      tier: 'backup',
      isOnline,
      isPlaceholder: false,
      onlineImageId: isOnline ? validBackupId : null,
      provider: isOnline ? (backupProvider ?? backupImageMeta?.provider ?? null) : null,
      photographer: isOnline ? (backupPhotographer ?? backupImageMeta?.photographer ?? null) : null,
      license: isOnline ? (backupLicense ?? backupImageMeta?.license ?? null) : null,
      attribution: isOnline ? (backupAttribution ?? backupImageMeta?.attribution ?? null) : null,
      sourcePageUrl: isOnline ? (backupSourcePageUrl ?? backupImageMeta?.sourcePageUrl ?? null) : null
    });
  }

  const normalizedCustomFallback = normalizeFrontendImageUrl(fallbackSrc);
  if (normalizedCustomFallback && !isPlaceholderUrl(normalizedCustomFallback, defaultFallback)) {
    pushCandidate({
      url: normalizedCustomFallback,
      tier: 'local',
      isOnline: false,
      isPlaceholder: false,
      onlineImageId: null,
      provider: null,
      photographer: null,
      license: null,
      attribution: null,
      sourcePageUrl: null
    });
  }

  pushCandidate({
    url: PUBLIC_PLACEHOLDER_URL,
    tier: 'placeholder',
    isOnline: false,
    isPlaceholder: true,
    onlineImageId: null,
    provider: null,
    photographer: null,
    license: null,
    attribution: null,
    sourcePageUrl: null
  });

  if (isNonEmptyString(defaultFallback)) {
    pushCandidate({
      url: defaultFallback,
      tier: 'placeholder',
      isOnline: false,
      isPlaceholder: true,
      onlineImageId: null,
      provider: null,
      photographer: null,
      license: null,
      attribution: null,
      sourcePageUrl: null
    });
  }

  pushCandidate({
    url: TERMINAL_FALLBACK,
    tier: 'terminal',
    isOnline: false,
    isPlaceholder: true,
    onlineImageId: null,
    provider: null,
    photographer: null,
    license: null,
    attribution: null,
    sourcePageUrl: null
  });

  return candidates;
}

/**
 * Computes next non-failed candidate index on image error while guaranteeing termination.
 */
export function advanceCandidateState(currentState, candidates) {
  const active = candidates[currentState.candidateIndex];
  const failedSet = new Set(currentState.failedUrls || []);
  if (active?.url) {
    failedSet.add(active.url);
  }

  let nextIndex = currentState.candidateIndex + 1;
  while (nextIndex < candidates.length && failedSet.has(candidates[nextIndex].url)) {
    nextIndex += 1;
  }
  if (nextIndex >= candidates.length) {
    nextIndex = Math.max(0, candidates.length - 1);
  }

  return {
    candidateIndex: nextIndex,
    failedUrls: Array.from(failedSet)
  };
}

/**
 * Computes normalized chainKey and resets error state when the underlying entity/source changes.
 */
export function buildChainKey({ src, backupImage, backupImageMeta, onlineImageId } = {}) {
  return `${src || ''}||${backupImage || backupImageMeta?.url || ''}||${onlineImageId || ''}`;
}

export function resolveChainStateReset(currentState, nextChainKey) {
  if (currentState && currentState.chainKey === nextChainKey) {
    return currentState;
  }
  return {
    chainKey: nextChainKey,
    candidateIndex: 0,
    failedUrls: []
  };
}

/**
 * Guards async img load/error handlers against stale events from superseded sources.
 */
export function isStaleImageEvent({ activeChainKey, eventChainKey, activeUrl, eventSrc }) {
  if (activeChainKey !== eventChainKey) return true;
  if (eventSrc && activeUrl && eventSrc !== activeUrl) return true;
  return false;
}

/**
 * Extracts standardized CIMS props from any serialized entity object for <SmartImage />.
 */
export function getEntityImageProps(entity) {
  if (!entity || typeof entity !== 'object') return {};
  return {
    onlineImageId: entity.onlineImageId ?? undefined,
    provider: entity.provider ?? undefined,
    photographer: entity.photographer ?? undefined,
    license: entity.license ?? undefined,
    attribution: entity.attribution ?? undefined,
    sourcePageUrl: entity.sourcePageUrl ?? undefined,
    backupImage: entity.backupImage ?? undefined,
    backupOnlineImageId: entity.backupOnlineImageId ?? undefined,
    backupProvider: entity.backupProvider ?? undefined,
    backupPhotographer: entity.backupPhotographer ?? undefined,
    backupLicense: entity.backupLicense ?? undefined,
    backupAttribution: entity.backupAttribution ?? undefined,
    backupSourcePageUrl: entity.backupSourcePageUrl ?? undefined,
    backupImageMeta: entity.backupImageMeta ?? undefined
  };
}
