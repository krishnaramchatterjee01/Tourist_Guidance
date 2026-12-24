import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  isHomeSectionScrollFlagEnabled,
  evaluateHomeSectionScrollEligibility,
  registerVirtualScrollInterceptor,
  createSmoothScrollController,
  evaluateContinuousWheelAdaptation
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
  MIN_FAST_TRANSITION_DURATION_S,
  TRANSITION_DURATION_S,
  MAX_WHEEL_SPEED_FACTOR,
  normalizeWheelDeltaY,
  createWheelVelocityTracker,
  createHomeSectionScrollController,
  evaluateActiveTransitionAdvance,
  SECTION_ADVANCE_PROGRESS_THRESHOLD,
  SECTION_ADVANCE_MIN_ELAPSED_MS,
  SECTION_CHAIN_RAPID_FOLLOWUP_NOTCHES,
  SECTION_CHAIN_RAPID_FOLLOWUP_DELTA_PX,
  SECTION_CHAIN_RAPID_MIN_ELAPSED_MS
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

  test('normalizeWheelDeltaY normalizes pixel, line, page modes and clamps extreme spikes cleanly', () => {
    assert.equal(normalizeWheelDeltaY({ deltaY: 0, deltaMode: 0, vh: 900 }), 0);
    assert.equal(normalizeWheelDeltaY({ deltaY: Number.NaN, deltaMode: 0, vh: 900 }), 0);
    assert.equal(normalizeWheelDeltaY({ deltaY: 120, deltaMode: 0, vh: 900 }), 120);
    assert.equal(normalizeWheelDeltaY({ deltaY: 3, deltaMode: 1, vh: 900 }), 102);
    assert.equal(normalizeWheelDeltaY({ deltaY: 1, deltaMode: 2, vh: 900 }), 600);
    assert.equal(normalizeWheelDeltaY({ deltaY: -4200, deltaMode: 0, vh: 900 }), -600);
    assert.equal(normalizeWheelDeltaY({ deltaY: 4200, deltaMode: 0, vh: 900 }), 600);
  });

  test('createWheelVelocityTracker scales speedFactor for rapid/strong input, bounds burst echoes, and resets cleanly on slow cadence, reversal, and zero-dt', () => {
    const tracker = createWheelVelocityTracker();

    // 1. Slow/normal single notch keeps exact 1.0x
    const n1 = tracker.evaluate({ deltaPx: 150, direction: 1, now: 1000 });
    assert.equal(n1.shouldAcceptStep, true);
    assert.equal(n1.speedFactor, 1);

    // 2. Slow cadence (> 260ms) resets velocity back to 1.0x
    const nSlow = tracker.evaluate({ deltaPx: 150, direction: 1, now: 1320 });
    assert.equal(nSlow.shouldAcceptStep, true);
    assert.equal(nSlow.speedFactor, 1);

    // 3. Rapid human wheel notches (50ms intervals) accept cleanly and ramp bounded speedFactor
    tracker.reset();
    const r0 = tracker.evaluate({ deltaPx: 150, direction: 1, now: 2000 });
    const r1 = tracker.evaluate({ deltaPx: 150, direction: 1, now: 2050 });
    const r2 = tracker.evaluate({ deltaPx: 150, direction: 1, now: 2100 });
    assert.equal(r0.shouldAcceptStep, true);
    assert.equal(r1.shouldAcceptStep, true);
    assert.equal(r2.shouldAcceptStep, true);
    assert.ok(r1.speedFactor > 1.4 && r1.speedFactor <= MAX_WHEEL_SPEED_FACTOR);
    assert.ok(r2.speedFactor >= r1.speedFactor && r2.speedFactor <= MAX_WHEEL_SPEED_FACTOR);

    // 4. Division-by-zero / duplicate 0ms event stays finite and suppressed as same-burst echo
    const zeroDt = tracker.evaluate({ deltaPx: 150, direction: 1, now: 2100 });
    assert.equal(Number.isFinite(zeroDt.speedFactor), true);
    assert.equal(zeroDt.shouldAcceptStep, false);
    assert.equal(zeroDt.isSameBurstEcho, true);

    // 5. Reversal immediately invalidates prior velocity
    const rev = tracker.evaluate({ deltaPx: -150, direction: -1, now: 2140 });
    assert.equal(rev.shouldAcceptStep, true);
    assert.equal(rev.speedFactor, 1);
    assert.equal(rev.emaRatePxPerSec, 0);

    // 6. Tight <44ms switch-bounce burst suppresses extra steps inside 115ms window
    tracker.reset();
    assert.equal(tracker.evaluate({ deltaPx: 120, direction: 1, now: 3000 }).shouldAcceptStep, true);
    assert.equal(tracker.evaluate({ deltaPx: 120, direction: 1, now: 3020 }).shouldAcceptStep, false);
    assert.equal(tracker.evaluate({ deltaPx: 120, direction: 1, now: 3040 }).shouldAcceptStep, false);
    assert.equal(tracker.evaluate({ deltaPx: 120, direction: 1, now: 3060 }).shouldAcceptStep, false);
    // Once sustained past 115ms or next distinct click >=44ms later, unlocks again cleanly
    assert.equal(tracker.evaluate({ deltaPx: 120, direction: 1, now: 3120 }).shouldAcceptStep, true);

    // 7. Single strong high-amplitude notch speeds transition without waiting for multi-tick cadence
    tracker.reset();
    const strong = tracker.evaluate({ deltaPx: 300, direction: 1, now: 4000 });
    assert.equal(strong.shouldAcceptStep, true);
    assert.ok(strong.speedFactor > 1.3 && strong.speedFactor <= MAX_WHEEL_SPEED_FACTOR);

    // 8. computeTransitionDurationS scales inversely with speedFactor within [MIN_FAST_TRANSITION_DURATION_S, TRANSITION_DURATION_S]
    assert.equal(computeTransitionDurationS({ fromY: 0, toY: 900, vh: 900, speedFactor: 1 }), TRANSITION_DURATION_S);
    const fastDur = computeTransitionDurationS({ fromY: 0, toY: 900, vh: 900, speedFactor: 1.9 });
    assert.ok(fastDur >= MIN_FAST_TRANSITION_DURATION_S && fastDur < 0.25);

    // 9. Mid-flight reversal resolves adjacent upstream stop after chained retargeting
    const model = computeHomeSectionModel({
      vh: 900,
      maxScrollY: 2068,
      navBottom: 74,
      sections: [
        { id: 'hero', top: 0, bottom: 900, headingTop: 280, contentBottom: 620 },
        { id: 'attractions', top: 900, bottom: 1784, headingTop: 986, contentBottom: 1700 },
        { id: 'top-places', top: 1784, bottom: 2584, headingTop: 1870, contentBottom: 2500 }
      ],
      footer: { top: 2584, bottom: 2968 }
    });
    const revFromMidSecondSection = resolveReverseInterruptionTarget({
      y: 1250,
      activeTransition: { fromY: 220, targetY: 1784, direction: 1 },
      model
    });
    assert.equal(revFromMidSecondSection?.sectionId, 'attractions');
    assert.equal(revFromMidSecondSection?.y, 900);
  });

  test('createHomeSectionScrollController retargets rapid spins through all stops, bounds burst flings, handles trackpad/reversal, and cleans up listeners', () => {
    const savedGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      performance: globalThis.performance
    };

    const winListeners = new Map();
    const docListeners = new Map();
    let mockNow = 1000;
    let mockScrollY = 0;

    const sectionRects = {
      '#hero': { top: 0, bottom: 900, height: 900 },
      '#attractions': { top: 900, bottom: 1784, height: 884 },
      '#top-places': { top: 1784, bottom: 2584, height: 800 },
      'footer.footer': { top: 2584, bottom: 2968, height: 384 }
    };

    const makeEl = (sel) => ({
      getBoundingClientRect: () => ({
        top: (sectionRects[sel]?.top ?? 0) - mockScrollY,
        bottom: (sectionRects[sel]?.bottom ?? 0) - mockScrollY,
        height: sectionRects[sel]?.height ?? 0
      }),
      querySelector: () => null,
      closest: () => null
    });

    const rootEl = {
      querySelector: (sel) => (sectionRects[sel] ? makeEl(sel) : null)
    };

    globalThis.performance = { now: () => mockNow };
    globalThis.document = {
      documentElement: { scrollHeight: 2968, clientHeight: 900, clientWidth: 1440 },
      querySelector: (sel) => (sel === 'footer.footer' ? makeEl(sel) : null),
      addEventListener: (ev, fn) => docListeners.set(ev, fn),
      removeEventListener: (ev, fn) => {
        if (docListeners.get(ev) === fn) docListeners.delete(ev);
      }
    };
    globalThis.window = {
      get scrollY() {
        return mockScrollY;
      },
      innerHeight: 900,
      scrollTo: () => {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      getComputedStyle: () => ({ position: 'fixed', display: 'flex' }),
      addEventListener: (ev, fn) => winListeners.set(ev, fn),
      removeEventListener: (ev, fn) => {
        if (winListeners.get(ev) === fn) winListeners.delete(ev);
      }
    };

    const scrollCalls = [];
    let lenisVirtualScrollCb = null;

    class MockLenis {
      constructor(opts) {
        lenisVirtualScrollCb = opts.virtualScroll;
        this.animatedScroll = 0;
        this.limit = 2068;
        this.isStopped = false;
        this.isLocked = false;
        this.isScrolling = false;
      }
      on() {
        return () => {};
      }
      scrollTo(target, opts) {
        scrollCalls.push({ target, duration: opts.duration, now: mockNow });
        this.isScrolling = 'smooth';
        this.animatedScroll = Math.min(this.limit, Math.max(0, target));
        mockScrollY = this.animatedScroll;
      }
      reset() {
        this.isScrolling = false;
      }
      destroy() {}
    }

    let smoothCtrl = null;
    let homeCtrl = null;

    try {
      smoothCtrl = createSmoothScrollController({ LenisClass: MockLenis });
      homeCtrl = createHomeSectionScrollController({
        rootEl,
        allowStepA: true,
        allowIdleAlignB: true,
        getController: () => smoothCtrl,
        registerVirtualScroll: registerVirtualScrollInterceptor
      });

      const sendWheel = (deltaY, dtMs = 0) => {
        mockNow += dtMs;
        let prevented = false;
        const allowed = lenisVirtualScrollCb({
          deltaX: 0,
          deltaY,
          event: {
            type: 'wheel',
            deltaY,
            deltaMode: 0,
            cancelable: true,
            target: null,
            preventDefault: () => {
              prevented = true;
            }
          }
        });
        return { allowed, prevented };
      };

      // A. Guarded 2-notch quick flick lands on #attractions (900), while sustained 6x120 @ 50ms rapid spin traverses through Hero -> Attractions -> Top Places -> Footer
      scrollCalls.length = 0;
      sendWheel(120, 0);
      mockScrollY = 180;
      smoothCtrl.getInstance().animatedScroll = 180;
      // 2nd notch at 50ms is protected from skipping #attractions early
      sendWheel(120, 50);
      assert.equal(scrollCalls.length, 1);
      assert.equal(scrollCalls[0].target, 900);
      // 3rd notch at 100ms holds #attractions until sustained rapid spin confirms at 4th notch (150ms)
      sendWheel(120, 50);
      assert.equal(scrollCalls.length, 1);
      sendWheel(120, 50); // chains -> 1784 (#top-places)
      mockScrollY = 1100;
      smoothCtrl.getInstance().animatedScroll = 1100;
      sendWheel(120, 50);
      sendWheel(120, 50); // chains -> 1964 (Footer)
      sendWheel(120, 50); // progresses Footer -> 2068

      assert.equal(scrollCalls.length, 4);
      assert.deepEqual(
        scrollCalls.map((c) => c.target),
        [900, 1784, 1964, 2068]
      );
      assert.ok(scrollCalls[0].duration === TRANSITION_DURATION_S);
      assert.ok(scrollCalls[1].duration < scrollCalls[0].duration);
      assert.ok(scrollCalls[1].duration >= MIN_FAST_TRANSITION_DURATION_S);

      // A2. Extra rapid notches while already heading to limitY (2068) from animatedScroll < limitY do NOT cancel transition
      mockScrollY = 1200;
      smoothCtrl.getInstance().animatedScroll = 1200;
      const extraAtBottomTarget = sendWheel(120, 50);
      assert.equal(extraAtBottomTarget.allowed, false);
      assert.equal(scrollCalls.length, 4);

      // B. Mid-flight reversal from 1250 steps back cleanly to #attractions (900) and resets acceleration
      mockScrollY = 1250;
      smoothCtrl.getInstance().animatedScroll = 1250;
      scrollCalls.length = 0;
      sendWheel(-120, 60);
      assert.equal(scrollCalls.length, 1);
      assert.equal(scrollCalls[0].target, 900);
      assert.equal(
        scrollCalls[0].duration,
        computeTransitionDurationS({ fromY: 1250, toY: 900, vh: 900, speedFactor: 1 })
      );

      // C. Tight 4x120 @ 20ms burst fling stays bounded to 1 section (#attractions)
      homeCtrl.cancelMotion({ haltLenisAtCurrent: true, clearPendingB: true });
      mockScrollY = 0;
      smoothCtrl.getInstance().animatedScroll = 0;
      scrollCalls.length = 0;
      sendWheel(120, 300);
      sendWheel(120, 20);
      sendWheel(120, 20);
      sendWheel(120, 20);
      assert.equal(scrollCalls.length, 1);
      assert.equal(scrollCalls[0].target, 900);

      // D. Trackpad small-delta stream passes continuously through Lenis (allowed === true)
      homeCtrl.cancelMotion({ haltLenisAtCurrent: true, clearPendingB: true });
      mockScrollY = 0;
      smoothCtrl.getInstance().animatedScroll = 0;
      const tp = sendWheel(24, 300);
      assert.equal(tp.allowed, true);
      assert.equal(tp.prevented, false);

      // E. Lifecycle destroy removes blur/visibility listeners cleanly
      assert.ok(winListeners.has('blur'));
      assert.ok(docListeners.has('visibilitychange'));
      homeCtrl.destroy();
      assert.equal(winListeners.has('blur'), false);
      assert.equal(docListeners.has('visibilitychange'), false);
    } finally {
      homeCtrl?.destroy?.();
      smoothCtrl?.destroy?.();
      globalThis.window = savedGlobals.window;
      globalThis.document = savedGlobals.document;
      globalThis.performance = savedGlobals.performance;
    }
  });

  test('Bidirectional symmetry: mirrored positive/negative velocity tracking, rapid Home upward chaining from Footer (1440px & 720px tall-section laptop), interior start, and reverse recovery', () => {
    // 1. Mirrored positive & negative wheel sequences produce identical speedFactor, acceptance, and EMA
    const posTracker = createWheelVelocityTracker();
    const negTracker = createWheelVelocityTracker();
    for (const [dt, dy] of [
      [1000, 120],
      [1050, 120],
      [1100, 120],
      [1120, 120],
      [1140, 120],
      [1180, 120]
    ]) {
      const pRes = posTracker.evaluate({ deltaPx: dy, direction: 1, now: dt });
      const nRes = negTracker.evaluate({ deltaPx: -dy, direction: -1, now: dt });
      assert.equal(pRes.shouldAcceptStep, nRes.shouldAcceptStep);
      assert.equal(pRes.isSameBurstEcho, nRes.isSameBurstEcho);
      assert.equal(pRes.speedFactor, nRes.speedFactor);
      assert.equal(pRes.emaRatePxPerSec, nRes.emaRatePxPerSec);
    }

    // 2. Sustained rapid physical-mouse spin at 20ms intervals unlocks cleanly past BURST_CHAIN_DELTA_THRESHOLD_PX (340px)
    const rapidBurstTracker = createWheelVelocityTracker();
    assert.equal(rapidBurstTracker.evaluate({ deltaPx: -120, direction: -1, now: 5000 }).shouldAcceptStep, true);
    assert.equal(rapidBurstTracker.evaluate({ deltaPx: -120, direction: -1, now: 5020 }).shouldAcceptStep, false);
    assert.equal(rapidBurstTracker.evaluate({ deltaPx: -120, direction: -1, now: 5040 }).shouldAcceptStep, false);
    // 3rd rapid notch at +72ms & >= 340px accumulated unlocks next step so 6x-120@20ms never starves
    assert.equal(rapidBurstTracker.evaluate({ deltaPx: -120, direction: -1, now: 5075 }).shouldAcceptStep, true);

    // 3. Laptop 1280x720 tall-section chaining works in both directions (no dead wall at trailingY)
    const laptopModel = computeHomeSectionModel({
      vh: 720,
      maxScrollY: 2089,
      navBottom: 74,
      sections: [
        { id: 'hero', top: 0, bottom: 720, headingTop: 220, contentBottom: 520 },
        { id: 'attractions', top: 720, bottom: 1604, headingTop: 806, contentBottom: 1520 },
        { id: 'top-places', top: 1604, bottom: 2376, headingTop: 1690, contentBottom: 2300 }
      ],
      footer: { top: 2376, bottom: 2809 }
    });
    assert.equal(laptopModel.sections[1].isTall, true);
    assert.equal(laptopModel.sections[2].isTall, true);
    // At rest inside tall #top-places trailingY, normal isolated notch keeps natural reading (null)
    assert.equal(
      resolveDiscreteStepTarget({ y: laptopModel.sections[2].trailingY, direction: -1, model: laptopModel }),
      null
    );
    // While chaining rapidly UPWARD from #top-places, jumps cleanly to #attractions (no tall-section stall)
    const chainedUpFromTopPlaces = resolveDiscreteStepTarget({
      y: laptopModel.sections[2].trailingY,
      direction: -1,
      model: laptopModel,
      isChaining: true,
      currentSectionId: 'top-places'
    });
    assert.equal(chainedUpFromTopPlaces?.sectionId, 'attractions');
    const chainedUpFromAttractions = resolveDiscreteStepTarget({
      y: chainedUpFromTopPlaces.y,
      direction: -1,
      model: laptopModel,
      isChaining: true,
      currentSectionId: 'attractions'
    });
    assert.equal(chainedUpFromAttractions?.sectionId, 'hero');
    assert.equal(chainedUpFromAttractions?.y, 0);

    // 4. Interior mid-section rapid notches step cleanly toward nearest boundary (both directions)
    const desktopModel = computeHomeSectionModel({
      vh: 900,
      maxScrollY: 2105,
      navBottom: 74,
      sections: [
        { id: 'hero', top: 0, bottom: 900, headingTop: 280, contentBottom: 620 },
        { id: 'attractions', top: 900, bottom: 1784, headingTop: 986, contentBottom: 1700 },
        { id: 'top-places', top: 1784, bottom: 2573, headingTop: 1870, contentBottom: 2490 }
      ],
      footer: { top: 2573, bottom: 3005 }
    });
    assert.equal(
      resolveDiscreteStepTarget({ y: 1450, direction: -1, model: desktopModel, allowInterior: true })?.sectionId,
      'attractions'
    );
    assert.equal(
      resolveDiscreteStepTarget({ y: 1450, direction: 1, model: desktopModel, allowInterior: true })?.sectionId,
      'top-places'
    );

    // 5. Realistic intermediate animatedScroll simulation on Controller: rapid upward spin & up->down reversal
    const savedGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      performance: globalThis.performance
    };
    const winListeners = new Map();
    const docListeners = new Map();
    let mockNow = 10000;
    let mockScrollY = 2105;

    const sectionRects = {
      '#hero': { top: 0, bottom: 900, height: 900 },
      '#attractions': { top: 900, bottom: 1784, height: 884 },
      '#top-places': { top: 1784, bottom: 2573, height: 789 },
      'footer.footer': { top: 2573, bottom: 3005, height: 432 }
    };
    const makeEl = (sel) => ({
      getBoundingClientRect: () => ({
        top: (sectionRects[sel]?.top ?? 0) - mockScrollY,
        bottom: (sectionRects[sel]?.bottom ?? 0) - mockScrollY,
        height: sectionRects[sel]?.height ?? 0
      }),
      querySelector: () => null,
      closest: () => null
    });

    globalThis.performance = { now: () => mockNow };
    globalThis.document = {
      documentElement: { scrollHeight: 3005, clientHeight: 900, clientWidth: 1440 },
      querySelector: (sel) => (sel === 'footer.footer' ? makeEl(sel) : null),
      addEventListener: (ev, fn) => docListeners.set(ev, fn),
      removeEventListener: (ev, fn) => {
        if (docListeners.get(ev) === fn) docListeners.delete(ev);
      }
    };
    globalThis.window = {
      get scrollY() {
        return mockScrollY;
      },
      innerHeight: 900,
      scrollTo: () => {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      getComputedStyle: () => ({ position: 'fixed', display: 'flex' }),
      addEventListener: (ev, fn) => winListeners.set(ev, fn),
      removeEventListener: (ev, fn) => {
        if (winListeners.get(ev) === fn) winListeners.delete(ev);
      }
    };

    const upCalls = [];
    let vsCb = null;
    class ProgressiveLenis {
      constructor(opts) {
        vsCb = opts.virtualScroll;
        this.animatedScroll = mockScrollY;
        this.targetScroll = mockScrollY;
        this.limit = 2105;
        this.isStopped = false;
        this.isLocked = false;
        this.isScrolling = false;
        this.resizeCount = 0;
      }
      on() {
        return () => {};
      }
      scrollTo(target, opts) {
        upCalls.push({ target, duration: opts.duration, lerp: opts.lerp, programmatic: opts.programmatic, now: mockNow });
        this.targetScroll = target;
        this.isScrolling = 'smooth';
        // Incremental realistic intermediate progress (30% toward target, NOT instant target jump)
        if (opts.programmatic !== false) {
          this.animatedScroll = Math.round(this.animatedScroll + (target - this.animatedScroll) * 0.32);
          mockScrollY = this.animatedScroll;
        }
      }
      resize() {
        this.resizeCount += 1;
      }
      reset() {
        this.isScrolling = false;
      }
      destroy() {}
    }

    let sCtrl = null;
    let hCtrl = null;
    try {
      sCtrl = createSmoothScrollController({ LenisClass: ProgressiveLenis });
      hCtrl = createHomeSectionScrollController({
        rootEl: { querySelector: (sel) => (sectionRects[sel] ? makeEl(sel) : null) },
        allowStepA: true,
        allowIdleAlignB: true,
        getController: () => sCtrl,
        registerVirtualScroll: registerVirtualScrollInterceptor
      });

      const wheel = (deltaY, dtMs, deltaMode = 0) => {
        mockNow += dtMs;
        let prevented = false;
        const allowed = vsCb({
          deltaX: 0,
          deltaY,
          event: {
            type: 'wheel',
            deltaY,
            deltaMode,
            cancelable: true,
            target: null,
            preventDefault: () => {
              prevented = true;
            }
          }
        });
        return { allowed, prevented };
      };

      // Sustained Upward 6x-120 @ 50ms from Footer (2105 -> 1784 -> 900 -> 0) with realistic incremental animatedScroll
      wheel(-120, 0);
      wheel(-120, 50);
      wheel(-120, 50);
      wheel(-120, 50);
      wheel(-120, 50);
      wheel(-120, 50);
      assert.deepEqual(
        upCalls.map((c) => c.target),
        [1784, 900, 0]
      );
      assert.ok(upCalls[1].duration < upCalls[0].duration || upCalls[1].duration <= 0.3);

      // Mid-flight UP->DOWN reversal resets velocity and returns toward downstream boundary (#attractions 900)
      mockScrollY = 1200;
      sCtrl.getInstance().animatedScroll = 1200;
      upCalls.length = 0;
      wheel(120, 50);
      assert.equal(upCalls.length, 1);
      assert.equal(upCalls[0].target, 1784);
      assert.ok(upCalls[0].duration > MIN_FAST_TRANSITION_DURATION_S);

      // Hero top saturation check: extra upward wheel when already targeting 0 stays clean and bounded
      mockScrollY = 300;
      sCtrl.getInstance().animatedScroll = 300;
      upCalls.length = 0;
      wheel(-120, 400);
      assert.equal(upCalls[0].target, 0);
      const extraUp = wheel(-120, 50);
      assert.equal(extraUp.allowed, false);
      assert.equal(upCalls.length, 1);

      hCtrl.destroy();
      hCtrl = null;

      // 6. Non-Home Continuous Scroll (State / District / Explore) bidirectional adaptation & double-normalization prevention
      const ctDown = createWheelVelocityTracker();
      const ctUp = createWheelVelocityTracker();
      // Normal single notch keeps passthrough (preserves Lenis defaults)
      assert.equal(
        evaluateContinuousWheelAdaptation({ deltaY: 120, rawDeltaY: 120, now: 1000, tracker: ctDown }).action,
        'passthrough'
      );
      assert.equal(
        evaluateContinuousWheelAdaptation({ deltaY: -120, rawDeltaY: -120, now: 1000, tracker: ctUp }).action,
        'passthrough'
      );
      // Rapid second & third notches trigger mirrored boost in BOTH + and - directions
      const boostDown = evaluateContinuousWheelAdaptation({ deltaY: 120, rawDeltaY: 120, now: 1050, tracker: ctDown });
      const boostUp = evaluateContinuousWheelAdaptation({ deltaY: -120, rawDeltaY: -120, now: 1050, tracker: ctUp });
      assert.equal(boostDown.action, 'boost');
      assert.equal(boostUp.action, 'boost');
      assert.equal(boostDown.adjustedDeltaY, -boostUp.adjustedDeltaY);
      assert.equal(boostDown.adaptiveLerp, boostUp.adaptiveLerp);
      assert.ok(boostDown.adaptiveLerp > 0.16 && boostDown.adaptiveLerp <= 0.29);

      // Strong continuous trackpad stream (+/- 40px @ 14ms) passes through cleanly without boosting
      const tpContDown = evaluateContinuousWheelAdaptation({ deltaY: 40, rawDeltaY: 40, now: 2000, tracker: ctDown });
      const tpContUp = evaluateContinuousWheelAdaptation({ deltaY: -40, rawDeltaY: -40, now: 2014, tracker: ctUp });
      assert.equal(tpContDown.action, 'passthrough');
      assert.equal(tpContUp.action, 'passthrough');

      // Controller downward hydration resize guard: if DOM scrollHeight expanded past stale lenis.limit, triggers resize()
      const inst = sCtrl.getInstance();
      inst.limit = 500;
      inst.animatedScroll = 200;
      inst.targetScroll = 200;
      globalThis.document.documentElement.scrollHeight = 4000;
      upCalls.length = 0;
      vsCb({ deltaX: 0, deltaY: 120, event: { type: 'wheel', deltaY: 120, deltaMode: 0, cancelable: true, preventDefault() {} } });
      mockNow += 50;
      vsCb({ deltaX: 0, deltaY: 120, event: { type: 'wheel', deltaY: 120, deltaMode: 0, cancelable: true, preventDefault() {} } });
      assert.ok(inst.resizeCount >= 1);
      assert.equal(upCalls.length, 1);
      assert.equal(upCalls[0].programmatic, false);
      assert.ok(upCalls[0].lerp > 0.16);
    } finally {
      hCtrl?.destroy?.();
      sCtrl?.destroy?.();
      globalThis.window = savedGlobals.window;
      globalThis.document = savedGlobals.document;
      globalThis.performance = savedGlobals.performance;
    }
  });

  test('Home section transition guard separates velocity adaptation from section skipping across normal, moderately fast, rapid, burst, reversal, and lifecycle cases', () => {
    // 1. Direct evaluateActiveTransitionAdvance guard rules
    const activeUnchained = { fromY: 0, targetY: 900, startedAt: 1000, isFooter: false, isChained: false };
    assert.equal(
      evaluateActiveTransitionAdvance({
        activeTransition: activeUnchained,
        currentY: 220,
        now: 1120,
        followUpNotches: 1,
        followUpDeltaPx: 120,
        speedFactor: 1.6,
        vh: 900
      }).allowAdvance,
      false
    );
    // Arrival window unlocks only when both >=75% progress and >=260ms elapsed
    assert.equal(
      evaluateActiveTransitionAdvance({
        activeTransition: activeUnchained,
        currentY: Math.round(900 * SECTION_ADVANCE_PROGRESS_THRESHOLD),
        now: 1000 + SECTION_ADVANCE_MIN_ELAPSED_MS,
        followUpNotches: 1,
        followUpDeltaPx: 120,
        speedFactor: 1,
        vh: 900
      }).reason,
      'section-arrived'
    );
    // Early rapid unlock requires >= 3 followUpNotches, >= 340px delta, >= 110ms elapsed, >= 14% progress
    assert.equal(
      evaluateActiveTransitionAdvance({
        activeTransition: activeUnchained,
        currentY: 200,
        now: 1000 + SECTION_CHAIN_RAPID_MIN_ELAPSED_MS,
        followUpNotches: SECTION_CHAIN_RAPID_FOLLOWUP_NOTCHES,
        followUpDeltaPx: SECTION_CHAIN_RAPID_FOLLOWUP_DELTA_PX,
        speedFactor: 1.7,
        vh: 900
      }).reason,
      'sustained-rapid-spin'
    );
    // Footer transitions stay responsive for continuous footer progress
    assert.equal(
      evaluateActiveTransitionAdvance({
        activeTransition: { fromY: 1784, targetY: 1964, startedAt: 1000, isFooter: true, isChained: false },
        currentY: 1810,
        now: 1050,
        followUpNotches: 1,
        followUpDeltaPx: 120
      }).reason,
      'footer-or-idle'
    );

    const savedGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      performance: globalThis.performance
    };

    for (const vpHeight of [900, 720]) {
      const winListeners = new Map();
      const docListeners = new Map();
      let mockNow = 2000;
      let mockScrollY = 0;
      let locked = false;
      const topPlacesY = vpHeight === 900 ? 1784 : 1604;
      const maxScroll = vpHeight === 900 ? 2105 : 2089;

      const sectionRects =
        vpHeight === 900
          ? {
              '#hero': { top: 0, bottom: 900, height: 900 },
              '#attractions': { top: 900, bottom: 1784, height: 884 },
              '#top-places': { top: 1784, bottom: 2584, height: 800 },
              'footer.footer': { top: 2584, bottom: 3005, height: 421 }
            }
          : {
              '#hero': { top: 0, bottom: 720, height: 720 },
              '#attractions': { top: 720, bottom: 1604, height: 884 },
              '#top-places': { top: 1604, bottom: 2376, height: 772 },
              'footer.footer': { top: 2376, bottom: 2809, height: 433 }
            };

      const makeEl = (sel) => ({
        getBoundingClientRect: () => ({
          top: (sectionRects[sel]?.top ?? 0) - mockScrollY,
          bottom: (sectionRects[sel]?.bottom ?? 0) - mockScrollY,
          height: sectionRects[sel]?.height ?? 0
        }),
        querySelector: () => null,
        closest: () => null
      });

      globalThis.performance = { now: () => mockNow };
      globalThis.document = {
        documentElement: { scrollHeight: maxScroll + vpHeight, clientHeight: vpHeight, clientWidth: 1280 },
        querySelector: (sel) => (sel === 'footer.footer' ? makeEl(sel) : null),
        addEventListener: (ev, fn) => docListeners.set(ev, fn),
        removeEventListener: (ev, fn) => {
          if (docListeners.get(ev) === fn) docListeners.delete(ev);
        }
      };
      globalThis.window = {
        get scrollY() {
          return mockScrollY;
        },
        innerHeight: vpHeight,
        scrollTo: () => {},
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        getComputedStyle: () => ({ position: 'fixed', display: 'flex' }),
        addEventListener: (ev, fn) => winListeners.set(ev, fn),
        removeEventListener: (ev, fn) => {
          if (winListeners.get(ev) === fn) winListeners.delete(ev);
        }
      };

      const calls = [];
      let vsCb = null;
      let lenisScrollListeners = [];
      let curTarget = 0;

      class GuardMockLenis {
        constructor(opts) {
          vsCb = opts.virtualScroll;
          this.animatedScroll = mockScrollY;
          this.targetScroll = mockScrollY;
          this.limit = maxScroll;
          this.isStopped = false;
          this.isLocked = false;
          this.isScrolling = false;
        }
        on(ev, cb) {
          if (ev === 'scroll') lenisScrollListeners.push(cb);
          return () => {
            lenisScrollListeners = lenisScrollListeners.filter((f) => f !== cb);
          };
        }
        scrollTo(target, opts) {
          curTarget = Math.min(this.limit, Math.max(0, target));
          calls.push({ target: curTarget, duration: opts.duration, now: mockNow });
          this.targetScroll = curTarget;
          this.isScrolling = 'smooth';
          // Simulate realistic partial transition progress (~30%)
          this.animatedScroll = Math.round(this.animatedScroll + (curTarget - this.animatedScroll) * 0.3);
          mockScrollY = this.animatedScroll;
        }
        reset() {
          this.isScrolling = false;
        }
        destroy() {}
      }

      let sCtrl = null;
      let hCtrl = null;
      try {
        sCtrl = createSmoothScrollController({ LenisClass: GuardMockLenis });
        hCtrl = createHomeSectionScrollController({
          rootEl: { querySelector: (sel) => (sectionRects[sel] ? makeEl(sel) : null) },
          allowStepA: true,
          allowIdleAlignB: true,
          isLocked: () => locked,
          getController: () => sCtrl,
          registerVirtualScroll: registerVirtualScrollInterceptor
        });

        const wheel = (deltaY, dtMs = 0) => {
          mockNow += dtMs;
          let prevented = false;
          const allowed = vsCb({
            deltaX: 0,
            deltaY,
            event: {
              type: 'wheel',
              deltaY,
              deltaMode: 0,
              cancelable: true,
              target: null,
              preventDefault: () => {
                prevented = true;
              }
            }
          });
          return { allowed, prevented };
        };

        // 2 & 3. Moderately fast 2-notch downward gesture (@ 80ms & @ 140ms) from Hero stays on #attractions
        for (const gapMs of [80, 140]) {
          hCtrl.cancelMotion({ haltLenisAtCurrent: true, clearPendingB: true });
          mockScrollY = 0;
          sCtrl.getInstance().animatedScroll = 0;
          calls.length = 0;
          wheel(120, 300);
          wheel(120, gapMs);
          assert.equal(calls.length, 1, `vp=${vpHeight} gap=${gapMs} should target #attractions only once`);
          assert.equal(calls[0].target, vpHeight);
        }

        // 4. High-amplitude 2-notch flick (180px @ 90ms) from Hero still lands on #attractions
        hCtrl.cancelMotion({ haltLenisAtCurrent: true, clearPendingB: true });
        mockScrollY = 0;
        sCtrl.getInstance().animatedScroll = 0;
        calls.length = 0;
        wheel(180, 300);
        wheel(180, 90);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].target, vpHeight);

        // 5 & 6. Moderately fast 2-notch upward gesture from #top-places stops on #attractions (never skips to Hero)
        const expectedUpAttrTarget =
          vpHeight === 900 ? 900 : hCtrl.getModel().sections[1].trailingY;
        for (const gapMs of [80, 140]) {
          hCtrl.cancelMotion({ haltLenisAtCurrent: true, clearPendingB: true });
          mockScrollY = topPlacesY;
          sCtrl.getInstance().animatedScroll = topPlacesY;
          calls.length = 0;
          wheel(-120, 300);
          wheel(-120, gapMs);
          assert.equal(calls.length, 1);
          assert.equal(calls[0].target, expectedUpAttrTarget);
        }

        // 7. Deliberate follow-up notch after transition arrival (>=75% progress & >=260ms elapsed) advances cleanly
        hCtrl.cancelMotion({ haltLenisAtCurrent: true, clearPendingB: true });
        mockScrollY = 0;
        sCtrl.getInstance().animatedScroll = 0;
        calls.length = 0;
        wheel(120, 300);
        mockScrollY = Math.round(vpHeight * 0.8);
        sCtrl.getInstance().animatedScroll = mockScrollY;
        wheel(120, 280);
        assert.equal(calls.length, 2);
        assert.deepEqual(calls.map((c) => c.target), [vpHeight, topPlacesY]);

        // 8. Lock / blur resets active velocity + follow-up state without errors
        locked = true;
        winListeners.get('blur')?.();
        assert.equal(wheel(120, 50).allowed, true);
        locked = false;
      } finally {
        hCtrl?.destroy?.();
        sCtrl?.destroy?.();
        globalThis.window = savedGlobals.window;
        globalThis.document = savedGlobals.document;
        globalThis.performance = savedGlobals.performance;
      }
    }
  });
});
