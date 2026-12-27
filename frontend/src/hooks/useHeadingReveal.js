import { useLayoutEffect } from 'react';
import { useNavigationType } from 'react-router-dom';
import { attachHeadingRevealObserver, resolveIsTrueHistoryPop } from '../utils/motionReveal';

/**
 * Coordinates pre-paint Fade-Up setup and IntersectionObserver triggering for
 * semantic page headings and subheadings without FOUC or duplicate re-renders.
 */
export function useHeadingReveal(
  containerRef,
  { groups = [], enabled = true, deps = [] } = {}
) {
  const navigationType = useNavigationType();

  useLayoutEffect(() => {
    const el = containerRef?.current;
    if (!enabled || !el || !Array.isArray(groups) || groups.length === 0) {
      return undefined;
    }

    return attachHeadingRevealObserver(el, {
      groups,
      navigationType,
      isHistoryPop: resolveIsTrueHistoryPop(navigationType)
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, enabled, navigationType, ...deps]);
}
