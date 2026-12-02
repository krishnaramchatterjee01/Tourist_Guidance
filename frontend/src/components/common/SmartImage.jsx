import React, { forwardRef, useState, useRef, useMemo, useEffect } from 'react';
import { reportImageFailure } from '../../services/api';
import {
  buildImageCandidates,
  advanceCandidateState,
  defaultFallbackImage,
  TERMINAL_FALLBACK
} from '../../utils/imageFallback';

// Session-wide failure report deduplication (prevents duplicate failure reports across
// re-renders or cloned carousel items like TravelDiariesSection).
const reportedFailureKeys = new Set();
const MAX_REPORTED_KEYS = 500;

function recordFailureReportOnce(onlineImageId, failedUrl, reason) {
  if (!onlineImageId || !failedUrl) return;
  const key = `${onlineImageId}::${failedUrl}`;
  if (reportedFailureKeys.has(key)) return;

  if (reportedFailureKeys.size >= MAX_REPORTED_KEYS) {
    reportedFailureKeys.clear();
  }
  reportedFailureKeys.add(key);

  reportImageFailure(onlineImageId, reason).catch(() => {
    // Non-blocking report attempt
  });
}

/**
 * SmartImage — Centralized, resilient image component with ordered multi-tier fallback:
 * primary CIMS -> backup CIMS -> explicit local fallback -> verified SVG placeholder -> terminal SVG.
 * Never triggers infinite onError loops, discards stale events on prop changes, and swaps
 * onlineImageId + attribution dynamically to match the currently displayed candidate.
 */
const SmartImage = forwardRef(function SmartImage(
  {
    src,
    alt = '',
    className,
    style,
    fallbackSrc = defaultFallbackImage,
    backupImage,
    backupOnlineImageId,
    backupProvider,
    backupPhotographer,
    backupLicense,
    backupAttribution,
    backupSourcePageUrl,
    backupImageMeta,
    srcSet,
    sizes,
    loading,
    decoding,
    fetchPriority,
    onlineImageId,
    provider,
    photographer,
    license,
    attribution,
    sourcePageUrl,
    disableFailureReport = false,
    onLoad,
    onError,
    title,
    ...restProps
  },
  ref
) {
  const candidates = useMemo(
    () =>
      buildImageCandidates({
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
        defaultFallback: defaultFallbackImage
      }),
    [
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
      fallbackSrc
    ]
  );

  // Key representing the logical source chain to cleanly reset failure state when props change
  const chainKey = useMemo(
    () => `${src || ''}||${backupImage || backupImageMeta?.url || ''}||${onlineImageId || ''}`,
    [src, backupImage, backupImageMeta?.url, onlineImageId]
  );

  const [state, setState] = useState(() => ({
    chainKey,
    candidateIndex: 0,
    failedUrls: []
  }));

  // Track latest active URL to discard stale async browser img events
  const activeChainKeyRef = useRef(chainKey);
  activeChainKeyRef.current = chainKey;

  useEffect(() => {
    setState((prev) => {
      if (prev.chainKey === chainKey) return prev;
      return {
        chainKey,
        candidateIndex: 0,
        failedUrls: []
      };
    });
  }, [chainKey]);

  const effectiveState =
    state.chainKey === chainKey
      ? state
      : { chainKey, candidateIndex: 0, failedUrls: [] };

  const activeCandidate =
    candidates[effectiveState.candidateIndex] ||
    candidates[candidates.length - 1] || {
      url: TERMINAL_FALLBACK,
      tier: 'terminal',
      isOnline: false,
      isPlaceholder: true,
      onlineImageId: null
    };

  const activeUrlRef = useRef(activeCandidate.url);
  activeUrlRef.current = activeCandidate.url;

  const handleError = (e) => {
    // Discard stale events from superseded sources
    const eventSrc = e?.currentTarget?.getAttribute?.('src');
    if (
      activeChainKeyRef.current !== chainKey ||
      (eventSrc && eventSrc !== activeUrlRef.current)
    ) {
      return;
    }

    // Never report placeholders or local assets as online CIMS failures
    if (
      !disableFailureReport &&
      activeCandidate.isOnline &&
      !activeCandidate.isPlaceholder &&
      activeCandidate.onlineImageId
    ) {
      recordFailureReportOnce(
        activeCandidate.onlineImageId,
        activeCandidate.url,
        `Client ${activeCandidate.tier} image load failure`
      );
    }

    setState((prev) => {
      const current =
        prev.chainKey === chainKey
          ? prev
          : { chainKey, candidateIndex: 0, failedUrls: [] };

      const next = advanceCandidateState(current, candidates);
      if (next.candidateIndex === current.candidateIndex && next.failedUrls.length === current.failedUrls.length) {
        return current;
      }

      return {
        chainKey,
        candidateIndex: next.candidateIndex,
        failedUrls: next.failedUrls
      };
    });

    if (typeof onError === 'function') {
      onError(e);
    }
  };

  const handleLoad = (e) => {
    const eventSrc = e?.currentTarget?.getAttribute?.('src');
    if (
      activeChainKeyRef.current !== chainKey ||
      (eventSrc && eventSrc !== activeUrlRef.current)
    ) {
      return;
    }
    if (typeof onLoad === 'function') {
      onLoad(e);
    }
  };

  const isFallbackActive = activeCandidate.tier !== 'primary';
  const effectiveSrcSet = isFallbackActive ? undefined : srcSet;
  const effectiveSizes = isFallbackActive ? undefined : sizes;

  // Dynamic hover title & attribution synchronized strictly to the currently displayed candidate
  const effectiveTitle = activeCandidate.isPlaceholder
    ? title
    : title ||
      activeCandidate.attribution ||
      (activeCandidate.photographer
        ? `Photo by ${activeCandidate.photographer}${activeCandidate.license ? ` (${activeCandidate.license})` : ''}`
        : undefined);

  return (
    <img
      ref={ref}
      src={activeCandidate.url}
      alt={alt}
      title={effectiveTitle}
      className={className}
      style={style}
      loading={loading}
      decoding={decoding}
      fetchpriority={fetchPriority}
      referrerPolicy="no-referrer"
      srcSet={effectiveSrcSet}
      sizes={effectiveSizes}
      onLoad={handleLoad}
      onError={handleError}
      data-fallback={isFallbackActive ? 'true' : undefined}
      data-image-tier={activeCandidate.tier}
      data-online-image-id={activeCandidate.onlineImageId || undefined}
      data-provider={activeCandidate.provider || undefined}
      data-license={activeCandidate.license || undefined}
      data-photographer={activeCandidate.photographer || undefined}
      data-attribution={activeCandidate.attribution || undefined}
      data-source-url={activeCandidate.sourcePageUrl || undefined}
      {...restProps}
    />
  );
});

export default SmartImage;
export { defaultFallbackImage };
