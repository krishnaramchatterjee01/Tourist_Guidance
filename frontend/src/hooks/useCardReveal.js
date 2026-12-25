import { useEffect } from 'react';
import { attachViewportRevealObserver, classifyCardMotionVariant } from '../utils/motionReveal';

/**
 * Shared public card viewport entrance hook.
 * Strictly skipped for protected homepage carousel sections (#attractions, #top-places).
 */
export function useCardReveal(
  containerRef,
  { family, selector, enabled = true, deps = [] } = {}
) {
  const variantConfig = classifyCardMotionVariant(family);

  useEffect(() => {
    const el = containerRef?.current;
    if (!enabled || !el || !selector || !variantConfig || !variantConfig.revealType) {
      return undefined;
    }

    return attachViewportRevealObserver(el, {
      selector,
      variant: variantConfig.revealType,
      staggerStepMs: variantConfig.staggerStepMs || 0,
      maxStaggerDelayMs: variantConfig.maxStaggerDelayMs || 0
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, family, selector, enabled, ...deps]);
}
