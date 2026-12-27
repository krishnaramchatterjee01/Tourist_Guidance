import { useLayoutEffect } from 'react';
import { useNavigationType } from 'react-router-dom';
import {
  attachViewportRevealObserver,
  classifyCardMotionVariant,
  resolveIsTrueHistoryPop
} from '../utils/motionReveal';

/**
 * Shared public card viewport entrance hook.
 * Uses pre-paint useLayoutEffect so initial-viewport cards perform a smooth
 * staggered entrance without a visible flash-then-hide bounce, while strictly
 * excluding protected homepage carousel sections (#attractions, #top-places).
 */
export function useCardReveal(
  containerRef,
  { family, selector, enabled = true, deps = [] } = {}
) {
  const variantConfig = classifyCardMotionVariant(family);
  const navigationType = useNavigationType();

  useLayoutEffect(() => {
    const el = containerRef?.current;
    if (!enabled || !el || !selector || !variantConfig || !variantConfig.revealType) {
      return undefined;
    }

    return attachViewportRevealObserver(el, {
      selector,
      variant: variantConfig.revealType,
      staggerStepMs: variantConfig.staggerStepMs || 0,
      maxStaggerDelayMs: variantConfig.maxStaggerDelayMs || 0,
      isHistoryPop: resolveIsTrueHistoryPop(navigationType)
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, family, selector, enabled, navigationType, ...deps]);
}
