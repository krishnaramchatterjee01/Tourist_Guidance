import defaultBundledFallback from '../assets/images/destination-placeholder.svg';
import * as core from './imageFallbackCore.js';

export const {
  LEGACY_BROKEN_PLACEHOLDER,
  TERMINAL_FALLBACK,
  isNonEmptyString,
  resolvePublicPlaceholderUrl,
  PUBLIC_PLACEHOLDER_URL,
  normalizeFrontendImageUrl,
  isRemoteHttpUrl,
  normalizePositiveId,
  advanceCandidateState,
  buildChainKey,
  resolveChainStateReset,
  isStaleImageEvent,
  getEntityImageProps
} = core;

export function isPlaceholderUrl(url) {
  return core.isPlaceholderUrl(url, defaultBundledFallback);
}

export function buildImageCandidates(options = {}) {
  return core.buildImageCandidates({
    defaultFallback: defaultBundledFallback,
    ...options
  });
}

export { defaultBundledFallback as defaultFallbackImage };
