import { useState, useEffect, useMemo } from 'react';
import {
  buildImageCandidates,
  defaultFallbackImage,
  PUBLIC_PLACEHOLDER_URL
} from '../utils/imageFallback';

/**
 * useBackgroundImage — Reusable React hook for handling CSS background-image fallback.
 * Attempts primary URL -> backup URL -> local placeholder -> bundled SVG asset cleanly.
 * Discards pending listeners on unmount or source change to prevent memory leaks/stale state.
 */
export function useBackgroundImage(src, fallbackOrOptions = PUBLIC_PLACEHOLDER_URL) {
  const options =
    typeof fallbackOrOptions === 'object' && fallbackOrOptions !== null
      ? fallbackOrOptions
      : { fallbackSrc: fallbackOrOptions };

  const backupImage = options.backupImage || null;
  const fallbackSrc = options.fallbackSrc || PUBLIC_PLACEHOLDER_URL;

  const candidates = useMemo(
    () =>
      buildImageCandidates({
        src,
        backupImage,
        fallbackSrc,
        defaultFallback: defaultFallbackImage
      }),
    [src, backupImage, fallbackSrc]
  );

  const initialUrl = candidates[0]?.url || PUBLIC_PLACEHOLDER_URL;
  const [bgUrl, setBgUrl] = useState(initialUrl);

  useEffect(() => {
    if (!candidates.length) {
      setBgUrl(PUBLIC_PLACEHOLDER_URL);
      return;
    }

    if (typeof Image === 'undefined') {
      setBgUrl(candidates[0].url);
      return;
    }

    let isCancelled = false;
    let activeImg = null;

    const tryCandidate = (index) => {
      if (isCancelled) return;
      const candidate = candidates[index];
      if (!candidate) {
        setBgUrl(defaultFallbackImage);
        return;
      }

      if (candidate.isPlaceholder || candidate.tier === 'terminal') {
        setBgUrl(candidate.url);
        return;
      }

      const img = new Image();
      activeImg = img;
      img.referrerPolicy = 'no-referrer';

      img.onload = () => {
        if (!isCancelled) {
          setBgUrl(candidate.url);
        }
      };

      img.onerror = () => {
        if (!isCancelled) {
          tryCandidate(index + 1);
        }
      };

      img.src = candidate.url;
    };

    setBgUrl(candidates[0].url);
    tryCandidate(0);

    return () => {
      isCancelled = true;
      if (activeImg) {
        activeImg.onload = null;
        activeImg.onerror = null;
      }
    };
  }, [candidates]);

  return bgUrl;
}

export default useBackgroundImage;
