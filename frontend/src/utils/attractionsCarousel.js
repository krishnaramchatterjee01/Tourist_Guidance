/**
 * Pure layout and scroll-alignment helpers for AttractionsSection.
 * Ensures exact visible card counts (5 desktop, 3 tablet, 2 mobile),
 * integer card widths derived from available track space, zero partial
 * edge clipping, and drift-free card-indexed scrolling.
 */

export function getAttractionsVisibleCount(viewportWidth) {
  const width = Number(viewportWidth) || 0;
  if (width >= 1025) return 5;
  if (width >= 768) return 3;
  return 2;
}

export function computeAttractionsLayout({
  viewportWidth,
  containerInnerWidth,
  itemCount = 0
}) {
  const safeViewport = Math.max(320, Number(viewportWidth) || 1440);
  const safeContainerInner = Math.max(200, Math.floor(Number(containerInnerWidth) || safeViewport));
  const safeItemCount = Math.max(0, Math.floor(Number(itemCount) || 0));
  const visibleCount = getAttractionsVisibleCount(safeViewport);

  // Keep gap strictly greater than padX so adjacent off-screen cards sit
  // outside the horizontal clip boundary while active cards keep shadow room.
  let gap = 16;
  let padX = 8;
  if (visibleCount === 5 && safeViewport < 1140) {
    gap = 14;
    padX = 6;
  } else if (visibleCount === 2) {
    gap = safeViewport < 480 ? 12 : 14;
    padX = safeViewport < 480 ? 6 : 7;
  }

  let cardWidth;
  if (visibleCount === 1) {
    cardWidth = Math.max(200, Math.min(340, Math.floor(safeContainerInner - 2 * padX)));
  } else {
    const availableForCards = safeContainerInner - 2 * padX - (visibleCount - 1) * gap;
    const minCardWidth = visibleCount === 2 ? 120 : 150;
    cardWidth = Math.max(minCardWidth, Math.floor(availableForCards / visibleCount));
  }

  const cardHeight =
    visibleCount === 2
      ? Math.min(410, Math.max(215, Math.round(cardWidth * 1.48)))
      : Math.min(410, Math.max(285, Math.round(cardWidth * 1.5)));
  const renderedSlots = safeItemCount > 0 ? Math.min(visibleCount, safeItemCount) : visibleCount;
  const trackWidth = renderedSlots * cardWidth + Math.max(0, renderedSlots - 1) * gap + 2 * padX;
  const stepWidth = cardWidth + gap;
  const hasOverflow = safeItemCount > visibleCount;
  const maxIndex = hasOverflow ? safeItemCount - visibleCount : 0;

  return {
    visibleCount,
    gap,
    padX,
    cardWidth,
    cardHeight,
    trackWidth,
    stepWidth,
    hasOverflow,
    maxIndex
  };
}

export function clampStartIndex(index, maxIndex) {
  const safeMax = Math.max(0, Math.floor(Number(maxIndex) || 0));
  const safeIdx = Math.floor(Number(index) || 0);
  return Math.max(0, Math.min(safeMax, safeIdx));
}

export function getAlignedScrollLeft(
  index,
  { cardOffsets = [], stepWidth = 0, padX = 0, maxIndex = 0, maxScrollLeft = Infinity } = {}
) {
  const clampedIdx = clampStartIndex(index, maxIndex);
  let targetLeft;
  if (Array.isArray(cardOffsets) && typeof cardOffsets[clampedIdx] === 'number') {
    targetLeft = cardOffsets[clampedIdx] - padX;
  } else {
    targetLeft = clampedIdx * stepWidth;
  }
  const safeMaxScroll = Number.isFinite(maxScrollLeft) ? Math.max(0, maxScrollLeft) : Infinity;
  return Math.max(0, Math.min(safeMaxScroll, Math.round(targetLeft)));
}

export function getNearestAlignedIndex(
  scrollLeft,
  { cardOffsets = [], stepWidth = 1, padX = 0, maxIndex = 0 } = {}
) {
  const safeMax = Math.max(0, Math.floor(Number(maxIndex) || 0));
  if (safeMax === 0) return 0;

  const safeScroll = Math.max(0, Number(scrollLeft) || 0);
  if (Array.isArray(cardOffsets) && cardOffsets.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    const limit = Math.min(safeMax, cardOffsets.length - 1);
    for (let i = 0; i <= limit; i += 1) {
      const aligned = Math.max(0, cardOffsets[i] - padX);
      const dist = Math.abs(safeScroll - aligned);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  const safeStep = Math.max(1, Number(stepWidth) || 1);
  return clampStartIndex(Math.round(safeScroll / safeStep), safeMax);
}

export function computeRevealStartIndex(
  targetIndex,
  { currentStartIndex = 0, visibleCount = 5, itemCount = 0 } = {}
) {
  if (itemCount <= 0) return 0;
  const clampedTarget = clampStartIndex(targetIndex, itemCount - 1);
  if (itemCount <= visibleCount) return 0;

  const normCurrent = ((Math.round(currentStartIndex) % itemCount) + itemCount) % itemCount;
  for (let offset = 0; offset < visibleCount; offset += 1) {
    if ((normCurrent + offset) % itemCount === clampedTarget) {
      return normCurrent;
    }
  }

  return ((clampedTarget - Math.floor((visibleCount - 1) / 2)) % itemCount + itemCount) % itemCount;
}

export function wrapLoopX(x, setLength) {
  if (!setLength || setLength <= 0) return { x: 0, deltaSets: 0 };
  let wrapped = x;
  let deltaSets = 0;
  while (wrapped > -setLength) {
    wrapped -= setLength;
    deltaSets -= 1;
  }
  while (wrapped < -3 * setLength) {
    wrapped += setLength;
    deltaSets += 1;
  }
  return { x: wrapped, deltaSets };
}

export function normalizeAttractionSlides(slides = []) {
  if (!Array.isArray(slides)) return [];
  return slides.map((s) => {
    const rawUrl = s.buttonUrl || '/explore';
    const buttonUrl = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    const displayName = s.title || s.destination || s.name || '';
    return {
      ...s,
      title: displayName,
      destination: s.destination || displayName,
      alt: s.alt || displayName,
      buttonUrl
    };
  });
}

export function selectAttractionsSource(exploreItems = [], featuredExploreItems = []) {
  if (Array.isArray(exploreItems) && exploreItems.length > 0) {
    return exploreItems;
  }
  return Array.isArray(featuredExploreItems) ? featuredExploreItems : [];
}
