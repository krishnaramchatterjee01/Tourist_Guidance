import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  isHomeSectionScrollFlagEnabled,
  evaluateHomeSectionScrollEligibility,
  registerVirtualScrollInterceptor,
  createSmoothScrollController
} from '../src/utils/smoothScroll.js';

import {
  computeHomeSectionModel,
  resolveDiscreteStepTarget,
  resolveReverseInterruptionTarget,
  classifyWheelGesture,
  evaluateIdleAlignment,
  getProximityRangePx,
  easeSmoothSectionTransition,
  ALIGNMENT_MIN_MOVEMENT_PX,
  ALIGNMENT_DEADZONE_PX,
  shouldCancelAlignmentOnViewportResize,
  computeTransitionDurationS,
  MIN_TRANSITION_DURATION_S,
  TRANSITION_DURATION_S
} from '../src/utils/homeSectionScroll.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

describe('Phase 4 Home Section Scrolling, Eligibility & Reveal Coordination', () => {
  test('Phase 4 flags default on and respect VITE_HOME_SECTION_SCROLL=false, VITE_SMOOTH_SCROLL=false, reduced motion, and route/readiness gating', () => {
    assert.equal(isHomeSectionScrollFlagEnabled({}), true);
    assert.equal(isHomeSectionScrollFlagEnabled({ VITE_HOME_SECTION_SCROLL: 'true' }), true);
    assert.equal(isHomeSectionScrollFlagEnabled({ VITE_HOME_SECTION_SCROLL: 'false' }), false);
    assert.equal(isHomeSectionScrollFlagEnabled({ VITE_HOME_SECTION_SCROLL: '0' }), false);
    assert.equal(isHomeSectionScrollFlagEnabled({ VITE_HOME_SECTION_SCROLL: 'off' }), false);

    // Eligible desktop Home
    const desktopReady = evaluateHomeSectionScrollEligibility({
      pathname: '/',
      env: {},
      matchesReducedMotion: false,
      matchesFinePointer: true,
      hasReadySections: true
    });
    assert.deepEqual(desktopReady, {
      isHomeRoute: true,
      phase4Enabled: true,
      allowStepA: true,
      allowIdleAlignB: true,
      allowCoordinatedRevealsC: true
    });

    // Mobile/touch Home (no mouse step A, native panning + idle align B + C allowed)
    const mobileReady = evaluateHomeSectionScrollEligibility({
      pathname: '/index.html',
      env: {},
      matchesReducedMotion: false,
      matchesFinePointer: false,
      hasReadySections: true
    });
    assert.deepEqual(mobileReady, {
      isHomeRoute: true,
      phase4Enabled: true,
      allowStepA: false,
      allowIdleAlignB: true,
      allowCoordinatedRevealsC: true
    });

    // VITE_SMOOTH_SCROLL=false acts as native override for BOTH A and B
    const nativeOverride = evaluateHomeSectionScrollEligibility({
      pathname: '/',
      env: { VITE_SMOOTH_SCROLL: 'false' },
      matchesReducedMotion: false,
      matchesFinePointer: true,
      hasReadySections: true
    });
    assert.equal(nativeOverride.phase4Enabled, false);
    assert.equal(nativeOverride.allowStepA, false);
    assert.equal(nativeOverride.allowIdleAlignB, false);

    // Non-Home, loading/error, and reduced motion disable A/B (and reduced motion disables C animations)
    const exploreRoute = evaluateHomeSectionScrollEligibility({
      pathname: '/explore',
      env: {},
      matchesReducedMotion: false,
      matchesFinePointer: true,
      hasReadySections: true
    });
    assert.equal(exploreRoute.phase4Enabled, false);

    const stillLoading = evaluateHomeSectionScrollEligibility({
      pathname: '/',
      env: {},
      matchesReducedMotion: false,
      matchesFinePointer: true,
      hasReadySections: false
    });
    assert.equal(stillLoading.phase4Enabled, false);

    const reduced = evaluateHomeSectionScrollEligibility({
      pathname: '/',
      env: {},
      matchesReducedMotion: true,
      matchesFinePointer: true,
      hasReadySections: true
    });
    assert.equal(reduced.phase4Enabled, false);
    assert.equal(reduced.allowCoordinatedRevealsC, false);
  });

  test('computeHomeSectionModel builds fitting section anchors, respects navbar clearance without double-counting built-in padding, and deduplicates clamped stops', () => {
    const model = computeHomeSectionModel({
      vh: 900,
      maxScrollY: 1900,
      navBottom: 74,
      sections: [
        { id: 'hero', top: 0, bottom: 900, headingTop: 280, contentBottom: 620 },
        { id: 'attractions', top: 900, bottom: 1635, headingTop: 986, contentBottom: 1550 },
        { id: 'top-places', top: 1635, bottom: 2435, headingTop: 1721, contentBottom: 2353 }
      ],
      footer: { top: 2435, bottom: 2800 }
    });

    // Built-in 86px top padding exceeds navClearance (82px), so entryY equals exact section top
    assert.equal(model.navClearance, 82);
    assert.deepEqual(
      model.sections.map((s) => ({ id: s.id, entryY: s.entryY, trailingY: s.trailingY, isTall: s.isTall })),
      [
        { id: 'hero', entryY: 0, trailingY: 0, isTall: false },
        { id: 'attractions', entryY: 900, trailingY: 900, isTall: false },
        { id: 'top-places', entryY: 1635, trailingY: 1635, isTall: false }
      ]
    );
    assert.deepEqual(
      model.stops.map((s) => `${s.sectionId}:${s.y}:${s.isFooter}`),
      ['hero:0:false', 'attractions:900:false', 'top-places:1635:false']
    );
    assert.equal(model.footerStopY, 1900);

    // Tight/zoomed layout where padding is small lifts entryY just enough to clear fixed navbar
    const tightModel = computeHomeSectionModel({
      vh: 600,
      maxScrollY: 2200,
      navBottom: 76,
      sections: [
        { id: 'hero', top: 0, bottom: 600, headingTop: 160, contentBottom: 520 },
        { id: 'attractions', top: 600, bottom: 1380, headingTop: 630, contentBottom: 1310 }
      ],
      footer: { top: 1380, bottom: 2800 }
    });
    // headingTop (630) - navClearance (84) = 546 < 600; bottom (1380) - vh (600) = 780
    assert.equal(tightModel.sections[1].entryY, 546);
    assert.equal(tightModel.sections[1].isTall, true);
    assert.equal(tightModel.sections[1].trailingY, 780);
  });

  test('resolveDiscreteStepTarget steps cleanly through hero -> attractions -> top-places, lets footer scroll naturally downward, allows upward return, and preserves tall-section end-to-end travel', () => {
    const normalModel = computeHomeSectionModel({
      vh: 900,
      maxScrollY: 1900,
      navBottom: 74,
      sections: [
        { id: 'hero', top: 0, bottom: 900, headingTop: 280, contentBottom: 620 },
        { id: 'attractions', top: 900, bottom: 1635, headingTop: 986, contentBottom: 1550 },
        { id: 'top-places', top: 1635, bottom: 2435, headingTop: 1721, contentBottom: 2353 }
      ],
      footer: { top: 2435, bottom: 2800 }
    });

    assert.equal(resolveDiscreteStepTarget({ y: 0, direction: 1, model: normalModel })?.sectionId, 'attractions');
    assert.equal(resolveDiscreteStepTarget({ y: 900, direction: 1, model: normalModel })?.sectionId, 'top-places');
    // Footer does NOT aggressively snap downward from #top-places
    assert.equal(resolveDiscreteStepTarget({ y: 1635, direction: 1, model: normalModel }), null);
    assert.equal(resolveDiscreteStepTarget({ y: 1900, direction: 1, model: normalModel }), null);

    // Reverse cleanly from footer back to top-places -> attractions -> hero
    assert.equal(resolveDiscreteStepTarget({ y: 1900, direction: -1, model: normalModel })?.sectionId, 'top-places');
    assert.equal(resolveDiscreteStepTarget({ y: 1635, direction: -1, model: normalModel })?.sectionId, 'attractions');
    assert.equal(resolveDiscreteStepTarget({ y: 900, direction: -1, model: normalModel })?.sectionId, 'hero');
    assert.equal(resolveDiscreteStepTarget({ y: 0, direction: -1, model: normalModel }), null);

    // Tall section (short/zoomed viewport): enter leading edge -> scroll normally inside -> exit at far edge -> enter trailing on reverse
    const tallModel = computeHomeSectionModel({
      vh: 500,
      maxScrollY: 2200,
      navBottom: 70,
      sections: [
        { id: 'hero', top: 0, bottom: 500, headingTop: 120, contentBottom: 460 },
        { id: 'attractions', top: 500, bottom: 1260, headingTop: 586, contentBottom: 1180 },
        { id: 'top-places', top: 1260, bottom: 2100, headingTop: 1346, contentBottom: 2020 }
      ],
      footer: { top: 2100, bottom: 2700 }
    });
    const att = tallModel.sections[1];
    assert.equal(att.isTall, true);
    assert.equal(att.entryY, 500);
    assert.ok(att.trailingY > 650);

    // From hero -> attractions entry
    assert.equal(resolveDiscreteStepTarget({ y: 0, direction: 1, model: tallModel })?.y, att.entryY);
    // Inside tall section scrolling down -> returns null so user scrolls content freely
    assert.equal(resolveDiscreteStepTarget({ y: att.entryY, direction: 1, model: tallModel }), null);
    assert.equal(resolveDiscreteStepTarget({ y: att.entryY + 120, direction: 1, model: tallModel }), null);
    // At trailing edge (or inside trailing exposed band just past trailingY) -> advances to top-places
    assert.equal(resolveDiscreteStepTarget({ y: att.trailingY, direction: 1, model: tallModel })?.sectionId, 'top-places');
    assert.equal(resolveDiscreteStepTarget({ y: att.trailingY + 55, direction: 1, model: tallModel })?.sectionId, 'top-places');
    // Reversing from top-places -> exposes trailing content of tall attractions first
    assert.equal(resolveDiscreteStepTarget({ y: tallModel.sections[2].entryY, direction: -1, model: tallModel })?.y, att.trailingY);
    // Mid-way up tall section -> returns null until reaching top edge
    assert.equal(resolveDiscreteStepTarget({ y: att.trailingY, direction: -1, model: tallModel }), null);
    assert.equal(resolveDiscreteStepTarget({ y: att.entryY, direction: -1, model: tallModel })?.sectionId, 'hero');
  });

  test('classifyWheelGesture distinguishes discrete wheel notches (including deltaMode=1) from continuous trackpad streams & horizontal gestures', () => {
    const firstMouse = classifyWheelGesture({ deltaX: 0, deltaY: 120, deltaMode: 0, now: 1000, recentSmallStreamUntil: 0 });
    assert.equal(firstMouse.kind, 'discrete');
    assert.equal(firstMouse.direction, 1);

    const lineMouse = classifyWheelGesture({ deltaX: 0, deltaY: 3, deltaMode: 1, now: 1000, recentSmallStreamUntil: 0 });
    assert.equal(lineMouse.kind, 'discrete');

    const horiz = classifyWheelGesture({ deltaX: 120, deltaY: 10, deltaMode: 0, now: 1000, recentSmallStreamUntil: 0 });
    assert.equal(horiz.kind, 'ignore');

    // Trackpad starts small and stays continuous even if one tick briefly exceeds 48px
    const tp1 = classifyWheelGesture({ deltaX: 0, deltaY: 14, deltaMode: 0, now: 1000, recentSmallStreamUntil: 0 });
    assert.equal(tp1.kind, 'continuous');
    const tp2 = classifyWheelGesture({ deltaX: 0, deltaY: 54, deltaMode: 0, now: 1016, recentSmallStreamUntil: tp1.nextSmallStreamUntil });
    assert.equal(tp2.kind, 'continuous');

    // After quiet pause (> 140ms), fresh notch triggers discrete again
    const mouseAfter = classifyWheelGesture({ deltaX: 0, deltaY: -100, deltaMode: 0, now: 1300, recentSmallStreamUntil: tp2.nextSmallStreamUntil });
    assert.equal(mouseAfter.kind, 'discrete');
    assert.equal(mouseAfter.direction, -1);

    // High-resolution mouse sub-ticks (3 x 30px @ 10ms) accumulate into one discrete notch, whereas trackpad <28px does not
    const hr1 = classifyWheelGesture({ deltaX: 0, deltaY: 30, deltaMode: 0, now: 2000, recentSmallStreamUntil: 0, hiResAcc: 0, hiResLastT: 0 });
    assert.equal(hr1.kind, 'continuous');
    const hr2 = classifyWheelGesture({ deltaX: 0, deltaY: 30, deltaMode: 0, now: 2010, recentSmallStreamUntil: hr1.nextSmallStreamUntil, hiResAcc: hr1.nextHiResAcc, hiResLastT: hr1.nextHiResLastT });
    assert.equal(hr2.kind, 'continuous');
    const hr3 = classifyWheelGesture({ deltaX: 0, deltaY: 30, deltaMode: 0, now: 2020, recentSmallStreamUntil: hr2.nextSmallStreamUntil, hiResAcc: hr2.nextHiResAcc, hiResLastT: hr2.nextHiResLastT });
    assert.equal(hr3.kind, 'discrete');
    assert.equal(hr3.direction, 1);
    assert.equal(hr3.isHiResBurst, true);

    // Stronger single mouse click (>= 58px) classifies immediately without hi-res burst delay
    const strongMouse = classifyWheelGesture({ deltaX: 0, deltaY: 120, deltaMode: 0, now: 2500, recentSmallStreamUntil: 0 });
    assert.equal(strongMouse.kind, 'discrete');
    assert.equal(strongMouse.isHiResBurst, false);

    // Medium trackpad sub-ticks (50px < 58px) classify as hi-res candidate rather than uncancelable instant jump
    const mediumTp1 = classifyWheelGesture({ deltaX: 0, deltaY: 50, deltaMode: 0, now: 2800, recentSmallStreamUntil: 0, hiResAcc: 0, hiResLastT: 0 });
    const mediumTp2 = classifyWheelGesture({ deltaX: 0, deltaY: 50, deltaMode: 0, now: 2814, recentSmallStreamUntil: mediumTp1.nextSmallStreamUntil, hiResAcc: mediumTp1.nextHiResAcc, hiResLastT: mediumTp1.nextHiResLastT });
    assert.equal(mediumTp1.kind, 'continuous');
    assert.equal(mediumTp2.isHiResBurst, true);

    // Real 60-80Hz trackpad stream (24px every 14ms) stays continuous and never triggers A
    const tpFast1 = classifyWheelGesture({ deltaX: 0, deltaY: 24, deltaMode: 0, now: 3000, recentSmallStreamUntil: 0, hiResAcc: 0, hiResLastT: 0 });
    const tpFast2 = classifyWheelGesture({ deltaX: 0, deltaY: 24, deltaMode: 0, now: 3014, recentSmallStreamUntil: tpFast1.nextSmallStreamUntil, hiResAcc: tpFast1.nextHiResAcc, hiResLastT: tpFast1.nextHiResLastT });
    const tpFast3 = classifyWheelGesture({ deltaX: 0, deltaY: 24, deltaMode: 0, now: 3028, recentSmallStreamUntil: tpFast2.nextSmallStreamUntil, hiResAcc: tpFast2.nextHiResAcc, hiResLastT: tpFast2.nextHiResLastT });
    assert.equal(tpFast1.kind, 'continuous');
    assert.equal(tpFast2.kind, 'continuous');
    assert.equal(tpFast3.kind, 'continuous');

    // Proportional transition duration keeps full desktop steps at 0.42s and speeds short partial reversals
    assert.equal(computeTransitionDurationS({ fromY: 0, toY: 900, vh: 900 }), TRANSITION_DURATION_S);
    const shortRevDur = computeTransitionDurationS({ fromY: 240, toY: 0, vh: 900 });
    assert.ok(shortRevDur >= MIN_TRANSITION_DURATION_S && shortRevDur < TRANSITION_DURATION_S);

    // Symmetric smooth section easing avoids extreme early surge while delivering immediate initial motion
    assert.equal(easeSmoothSectionTransition(0), 0);
    assert.equal(Number(easeSmoothSectionTransition(0.5).toFixed(2)), 0.5);
    assert.equal(easeSmoothSectionTransition(1), 1);
    assert.ok(easeSmoothSectionTransition(0.24) > 0.12 && easeSmoothSectionTransition(0.24) < 0.25);
  });

  test('evaluateIdleAlignment aligns only within bounded proximity after real movement, leaves mid-section & footer untouched, and skips when zoomed', () => {
    const model = computeHomeSectionModel({
      vh: 900,
      maxScrollY: 1900,
      navBottom: 74,
      sections: [
        { id: 'hero', top: 0, bottom: 900, headingTop: 280, contentBottom: 620 },
        { id: 'attractions', top: 900, bottom: 1635, headingTop: 986, contentBottom: 1550 },
        { id: 'top-places', top: 1635, bottom: 2435, headingTop: 1721, contentBottom: 2353 }
      ],
      footer: { top: 2435, bottom: 2800 }
    });

    const prox = getProximityRangePx(900, false);
    assert.equal(prox, 96);

    // Near #attractions (900) after genuine downward movement
    const nearMatch = evaluateIdleAlignment({
      y: 830,
      gestureStartY: 500,
      model,
      proximityPx: prox,
      minMovementPx: ALIGNMENT_MIN_MOVEMENT_PX,
      deadzonePx: ALIGNMENT_DEADZONE_PX
    });
    assert.equal(nearMatch?.targetY, 900);
    assert.equal(nearMatch?.sectionId, 'attractions');

    // Tiny micro-nudge < minMovementPx -> skip
    assert.equal(
      evaluateIdleAlignment({ y: 890, gestureStartY: 882, model, proximityPx: prox }),
      null
    );

    // Far from anchors (mid-hero) -> keep user position
    assert.equal(
      evaluateIdleAlignment({ y: 450, gestureStartY: 100, model, proximityPx: prox }),
      null
    );

    // Moving down out of #top-places toward footer -> no magnetic pullback
    assert.equal(
      evaluateIdleAlignment({ y: 1710, gestureStartY: 1635, model, proximityPx: prox }),
      null
    );
    assert.equal(
      evaluateIdleAlignment({ y: 1850, gestureStartY: 1600, model, proximityPx: prox }),
      null
    );

    // Zoomed -> skip
    assert.equal(
      evaluateIdleAlignment({ y: 830, gestureStartY: 500, model, proximityPx: prox, zoomed: true }),
      null
    );

    // Mid-flight reverse resolution returns upstream anchor
    const rev = resolveReverseInterruptionTarget({
      y: 350,
      activeTransition: { fromY: 0, targetY: 900 },
      model
    });
    assert.equal(rev?.y, 0);

    // Dynamic mobile chrome bar / pinch viewport changes cancel alignment safely
    assert.equal(
      shouldCancelAlignmentOnViewportResize({
        prevHeight: 760,
        nextHeight: 820,
        zoomed: false,
        isTouching: false,
        hasPendingTouchB: true,
        hasActiveBTween: false
      }),
      true
    );
    assert.equal(
      shouldCancelAlignmentOnViewportResize({
        prevHeight: 800,
        nextHeight: 800,
        zoomed: true
      }),
      true
    );
    assert.equal(
      shouldCancelAlignmentOnViewportResize({
        prevHeight: 800,
        nextHeight: 810,
        zoomed: false,
        isTouching: false,
        hasPendingTouchB: true,
        hasActiveBTween: false
      }),
      false
    );
  });

  test('Lenis virtualScroll interceptor hook routes cleanly through createSmoothScrollController and cleans up', () => {
    let interceptResult = true;
    const unsub = registerVirtualScrollInterceptor((data) => {
      return data.deltaY > 0 ? interceptResult : true;
    });

    let capturedOptions = null;
    class FakeLenis {
      constructor(opts) {
        capturedOptions = opts;
      }
      on() { return () => {}; }
      destroy() {}
    }

    const ctrl = createSmoothScrollController({ LenisClass: FakeLenis });
    assert.equal(ctrl.active, true);
    assert.equal(typeof capturedOptions.virtualScroll, 'function');

    interceptResult = false;
    assert.equal(capturedOptions.virtualScroll({ deltaY: 120 }), false);
    assert.equal(capturedOptions.virtualScroll({ deltaY: -120 }), true);

    unsub();
    assert.equal(capturedOptions.virtualScroll({ deltaY: 120 }), true);
    ctrl.destroy();
  });

  test('Home.jsx wires Phase 4 flags, focus safety, coordinated reveal sequences, isolated video toggle, and memoized slides', () => {
    const homeCode = fs.readFileSync(path.join(frontendRoot, 'src/pages/Home.jsx'), 'utf8');
    assert.match(homeCode, /isHomeSectionScrollFlagEnabled/);
    assert.match(homeCode, /evaluateHomeSectionScrollEligibility/);
    assert.match(homeCode, /createHomeSectionScrollController/);
    assert.match(homeCode, /syncSmoothScrollPosition/);
    assert.match(homeCode, /focusin/);
    assert.match(homeCode, /contains\(document\.activeElement\)/);
    assert.match(homeCode, /HeroVideoToggle/);
    assert.match(homeCode, /useMemo\(\s*\(\) => normalizeAttractionSlides/);
    assert.doesNotMatch(homeCode, /setIsVideoPlaying/);
  });
});
