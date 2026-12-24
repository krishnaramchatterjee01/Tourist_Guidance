import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  getAttractionsVisibleCount,
  computeAttractionsLayout,
  getAlignedScrollLeft,
  getNearestAlignedIndex,
  computeRevealStartIndex,
  wrapLoopX,
  normalizeAttractionSlides,
  selectAttractionsSource
} from '../src/utils/attractionsCarousel.js';

describe('Attractions Carousel Responsive Layout & Alignment Math', () => {
  test('Breakpoint tiers assign exact visible card counts across desktop, tablet, and mobile', () => {
    for (const w of [1920, 1440, 1366, 1280, 1025]) {
      assert.equal(getAttractionsVisibleCount(w), 5, `Expected 5 cards at ${w}px`);
    }
    for (const w of [1024, 820, 768]) {
      assert.equal(getAttractionsVisibleCount(w), 3, `Expected 3 cards at ${w}px`);
    }
    for (const w of [767, 430, 390, 360, 320]) {
      assert.equal(getAttractionsVisibleCount(w), 2, `Expected 2 cards at ${w}px`);
    }
  });

  test('Calculated trackWidth fits visibleCount equal integer cards cleanly with gap > padX shadow buffer', () => {
    const cases = [
      { viewportWidth: 1920, containerInnerWidth: 1272 },
      { viewportWidth: 1440, containerInnerWidth: 1272 },
      { viewportWidth: 1366, containerInnerWidth: 1272 },
      { viewportWidth: 1280, containerInnerWidth: 1222 },
      { viewportWidth: 1025, containerInnerWidth: 983 },
      { viewportWidth: 1024, containerInnerWidth: 974 },
      { viewportWidth: 820, containerInnerWidth: 770 },
      { viewportWidth: 768, containerInnerWidth: 718 },
      { viewportWidth: 767, containerInnerWidth: 725 },
      { viewportWidth: 430, containerInnerWidth: 406 },
      { viewportWidth: 390, containerInnerWidth: 366 },
      { viewportWidth: 360, containerInnerWidth: 336 },
      { viewportWidth: 320, containerInnerWidth: 296 }
    ];

    for (const c of cases) {
      const layout = computeAttractionsLayout({ ...c, itemCount: 8 });
      assert.equal(Number.isInteger(layout.cardWidth), true, `cardWidth must be integer at ${c.viewportWidth}`);
      assert.equal(
        layout.trackWidth,
        layout.visibleCount * layout.cardWidth + (layout.visibleCount - 1) * layout.gap + 2 * layout.padX
      );
      assert.ok(
        layout.trackWidth <= c.containerInnerWidth,
        `trackWidth (${layout.trackWidth}) must fit inside containerInnerWidth (${c.containerInnerWidth}) at ${c.viewportWidth}`
      );
      assert.ok(
        layout.gap > layout.padX,
        `gap (${layout.gap}) must exceed padX (${layout.padX}) to prevent adjacent peek clipping`
      );
      assert.equal(layout.hasOverflow, true);
      assert.equal(layout.maxIndex, 8 - layout.visibleCount);
    }
  });

  test('Handles empty list and lists smaller than visibleCount without overflow', () => {
    const empty = computeAttractionsLayout({
      viewportWidth: 1440,
      containerInnerWidth: 1272,
      itemCount: 0
    });
    assert.equal(empty.hasOverflow, false);
    assert.equal(empty.maxIndex, 0);

    const threeOnDesktop = computeAttractionsLayout({
      viewportWidth: 1440,
      containerInnerWidth: 1272,
      itemCount: 3
    });
    assert.equal(threeOnDesktop.visibleCount, 5);
    assert.equal(threeOnDesktop.hasOverflow, false);
    assert.equal(threeOnDesktop.maxIndex, 0);
    assert.equal(
      threeOnDesktop.trackWidth,
      3 * threeOnDesktop.cardWidth + 2 * threeOnDesktop.gap + 2 * threeOnDesktop.padX
    );
  });

  test('Aligned scrollLeft and nearest index lookup avoid cumulative fractional drift', () => {
    const layout = computeAttractionsLayout({
      viewportWidth: 1440,
      containerInnerWidth: 1272,
      itemCount: 8
    });
    const offsets = Array.from({ length: 8 }, (_, i) => layout.padX + i * layout.stepWidth);
    const maxScrollLeft = layout.maxIndex * layout.stepWidth;

    for (let i = 0; i <= layout.maxIndex; i += 1) {
      const left = getAlignedScrollLeft(i, {
        cardOffsets: offsets,
        stepWidth: layout.stepWidth,
        padX: layout.padX,
        maxIndex: layout.maxIndex,
        maxScrollLeft
      });
      assert.equal(left, i * layout.stepWidth);
      assert.equal(
        getNearestAlignedIndex(left + 2, {
          cardOffsets: offsets,
          stepWidth: layout.stepWidth,
          padX: layout.padX,
          maxIndex: layout.maxIndex
        }),
        i
      );
    }
  });

  test('revealCard keeps aligned window if target is already visible and snaps cleanly in loop when offscreen', () => {
    assert.equal(
      computeRevealStartIndex(2, { currentStartIndex: 0, visibleCount: 5, itemCount: 8 }),
      0
    );
    assert.equal(
      computeRevealStartIndex(6, { currentStartIndex: 0, visibleCount: 5, itemCount: 8 }),
      4
    );
    assert.equal(
      computeRevealStartIndex(1, { currentStartIndex: 4, visibleCount: 5, itemCount: 8 }),
      7
    );
    assert.equal(
      computeRevealStartIndex(4, { currentStartIndex: 0, visibleCount: 1, itemCount: 8 }),
      4
    );
  });

  test('wrapLoopX keeps translateX within [-3L, -L] for seamless forward and reverse wrapping', () => {
    const step = 254;
    const setLen = 6 * step;
    const forwardWrap = wrapLoopX(-3 * setLen - step, setLen);
    assert.equal(forwardWrap.x, -2 * setLen - step);
    assert.equal(forwardWrap.deltaSets, 1);

    const reverseWrap = wrapLoopX(-setLen + step, setLen);
    assert.equal(reverseWrap.x, -2 * setLen + step);
    assert.equal(reverseWrap.deltaSets, -1);
  });

  test('wrapLoopX keeps translateX within [-3L, -L] across 16-card collections for 2+ forward cycles', () => {
    const layout16 = computeAttractionsLayout({
      viewportWidth: 1440,
      containerInnerWidth: 1272,
      itemCount: 16
    });
    const setLen = 16 * layout16.stepWidth;
    let x = -2 * setLen;
    const seenStarts = [];
    for (let step = 0; step < 32; step += 1) {
      x -= layout16.stepWidth;
      const wrapped = wrapLoopX(x, setLen);
      x = wrapped.x;
      assert.ok(x >= -3 * setLen && x <= -setLen);
      const startIdx = (Math.round((-2 * setLen - x) / layout16.stepWidth) % 16 + 16) % 16;
      seenStarts.push(startIdx);
    }
    assert.deepEqual(
      seenStarts,
      Array.from({ length: 32 }, (_, i) => (i + 1) % 16)
    );
  });

  test('normalizeAttractionSlides preserves CIMS fields and defaults missing slider fields cleanly', () => {
    const rawExplore = Array.from({ length: 16 }, (_, idx) => ({
      id: idx + 1,
      name: `Dest ${idx + 1}`,
      state: 'State',
      image: `https://example.com/${idx + 1}.jpg`,
      onlineImageId: idx + 100,
      backupImage: `https://example.com/bkp-${idx + 1}.jpg`,
      attribution: 'CC BY-SA 4.0'
    }));

    const selected = selectAttractionsSource(rawExplore, [{ title: 'Fallback' }]);
    assert.equal(selected.length, 16);
    assert.equal(selectAttractionsSource([], [{ title: 'Fallback' }])[0].title, 'Fallback');

    const normalized = normalizeAttractionSlides(selected);
    assert.equal(normalized.length, 16);
    assert.equal(normalized[6].title, 'Dest 7');
    assert.equal(normalized[6].destination, 'Dest 7');
    assert.equal(normalized[6].alt, 'Dest 7');
    assert.equal(normalized[6].buttonUrl, '/explore');
    assert.equal(normalized[6].onlineImageId, 106);
    assert.equal(normalized[6].backupImage, 'https://example.com/bkp-7.jpg');
    assert.equal(normalized[6].attribution, 'CC BY-SA 4.0');
  });
});
