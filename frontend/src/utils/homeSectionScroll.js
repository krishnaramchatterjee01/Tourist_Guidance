import {
  shouldPreventLenisScroll,
  isWheelPreventedByNode,
  clampScroll,
  normalizeWheelDeltaY,
  createWheelVelocityTracker,
  MAX_WHEEL_SPEED_FACTOR,
  VELOCITY_IDLE_RESET_MS,
  VELOCITY_MIN_DT_MS,
  DISTINCT_NOTCH_MIN_GAP_MS,
  RETARGET_MIN_GAP_MS,
  BURST_MAX_HOLD_MS
} from './smoothScroll.js';

export {
  clampScroll,
  normalizeWheelDeltaY,
  createWheelVelocityTracker,
  MAX_WHEEL_SPEED_FACTOR,
  VELOCITY_IDLE_RESET_MS,
  VELOCITY_MIN_DT_MS,
  DISTINCT_NOTCH_MIN_GAP_MS,
  RETARGET_MIN_GAP_MS,
  BURST_MAX_HOLD_MS
};

export const HOME_SECTION_IDS = Object.freeze(['hero', 'attractions', 'top-places']);

export const DISCRETE_WHEEL_MIN_PX = 58;
export const DISCRETE_HIRES_SUBTICK_MIN_PX = 28;
export const DISCRETE_HIRES_BURST_PX = 84;
export const DISCRETE_HIRES_WINDOW_MS = 45;
export const HIRES_CONFIRM_WAIT_MS = 38;
export const HIRES_MAX_STREAM_TICKS = 4;
export const TRACKPAD_STREAM_WINDOW_MS = 140;
export const SAME_GESTURE_SUPPRESS_QUIET_MS = 140;
export const CHAIN_LOCKOUT_MS = 185;
export const BOUNDARY_TOLERANCE_PX = 40;
export const ALIGNMENT_MAX_PROXIMITY_DESKTOP_PX = 96;
export const ALIGNMENT_MAX_PROXIMITY_MOBILE_PX = 84;
export const ALIGNMENT_MIN_MOVEMENT_PX = 16;
export const ALIGNMENT_DEADZONE_PX = 2;
export const FOOTER_CLEAR_BOTTOM_MARGIN_PX = 120;
export const MIN_TRANSITION_DURATION_S = 0.24;
export const MIN_FAST_TRANSITION_DURATION_S = 0.21;
export const TRANSITION_DURATION_S = 0.42;
export const ALIGNMENT_DURATION_S = 0.28;
export const PROGRAMMATIC_SUPPRESS_WINDOW_MS = 380;
export const SECTION_ADVANCE_PROGRESS_THRESHOLD = 0.75;
export const SECTION_ADVANCE_MIN_ELAPSED_MS = 260;
export const SECTION_CHAIN_RAPID_FOLLOWUP_NOTCHES = 3;
export const SECTION_CHAIN_RAPID_FOLLOWUP_DELTA_PX = 340;
export const SECTION_CHAIN_RAPID_MIN_ELAPSED_MS = 110;
export const SECTION_CHAIN_RAPID_MIN_PROGRESS = 0.14;
export const SECTION_CHAIN_CONTINUATION_NOTCHES = 2;
export const SECTION_CHAIN_CONTINUATION_DELTA_PX = 220;
export const SECTION_CHAIN_CONTINUATION_SPEED_FACTOR = 1.25;
export const SECTION_CHAIN_CONTINUATION_MIN_ELAPSED_MS = 80;

const NAVIGATION_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'Tab'
]);

/**
 * Scales Section A transition duration proportionally for short/mid-flight steps and
 * adapts duration cleanly within [MIN_FAST_TRANSITION_DURATION_S, TRANSITION_DURATION_S]
 * under rapid/high-amplitude wheel speedFactor.
 */
export function computeTransitionDurationS({
  fromY = 0,
  toY = 0,
  vh = 900,
  speedFactor = 1
} = {}) {
  const safeSpeed = clampScroll(Number(speedFactor) || 1, 1, MAX_WHEEL_SPEED_FACTOR);
  const dist = Math.abs((Number(toY) || 0) - (Number(fromY) || 0));
  const fullSpan = Math.max(440, Math.round((Number(vh) || 900) * 0.62));
  const baseDur =
    dist >= fullSpan
      ? TRANSITION_DURATION_S
      : clampScroll(
          TRANSITION_DURATION_S * (dist / fullSpan),
          MIN_TRANSITION_DURATION_S,
          TRANSITION_DURATION_S
        );
  if (safeSpeed <= 1.001) {
    return Number(baseDur.toFixed(3));
  }
  return Number(
    clampScroll(baseDur / safeSpeed, MIN_FAST_TRANSITION_DURATION_S, TRANSITION_DURATION_S).toFixed(3)
  );
}

export function easeSmoothSectionTransition(t) {
  const clamped = Math.max(0, Math.min(1, t));
  const sine = -(Math.cos(Math.PI * clamped) - 1) / 2;
  return 0.15 * clamped + 0.85 * sine;
}

export function easeOutQuartic(t) {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - (1 - clamped) ** 4;
}

export function getProximityRangePx(vh = 900, isTouchDevice = false) {
  const safeVh = Math.max(320, Number(vh) || 900);
  if (isTouchDevice || safeVh < 700) {
    return Math.min(ALIGNMENT_MAX_PROXIMITY_MOBILE_PX, Math.round(safeVh * 0.1));
  }
  return Math.min(ALIGNMENT_MAX_PROXIMITY_DESKTOP_PX, Math.round(safeVh * 0.11));
}

/**
 * Pure geometry model builder for rendered, ready Home sections and shared Footer.
 * Accounts for built-in top padding before moving up for navbar obstruction once,
 * distinguishes fitting vs tall sections so tall sections stay readable end-to-end,
 * and deduplicates clamped stops.
 */
export function computeHomeSectionModel({
  vh = 900,
  maxScrollY = 0,
  navBottom = 0,
  sections = [],
  footer = null
} = {}) {
  const safeVh = Math.max(240, Number(vh) || 900);
  const safeMax = Math.max(0, Math.round(Number(maxScrollY) || 0));
  const navClearance = navBottom > 0 ? Math.ceil(navBottom + 8) : 0;

  const builtSections = [];
  const stops = [];

  const pushUniqueStop = (stop) => {
    const prev = stops[stops.length - 1];
    if (prev && Math.abs(prev.y - stop.y) <= 2) {
      return;
    }
    stops.push(stop);
  };

  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    if (!sec || !sec.id) continue;

    const rawTop = Math.max(0, Number(sec.top) || 0);
    const rawBottom = Math.max(rawTop, Number(sec.bottom) || rawTop);
    const contentBottom = Math.max(rawTop, Number(sec.contentBottom ?? rawBottom) || rawBottom);
    const headingTop = typeof sec.headingTop === 'number' ? sec.headingTop : rawTop;

    let entryY;
    if (sec.id === 'hero' || i === 0) {
      entryY = 0;
    } else {
      const headingClearTop = headingTop - navClearance;
      const idealTop = Math.min(rawTop, Math.max(0, headingClearTop));
      entryY = clampScroll(Math.round(idealTop), 0, safeMax);
    }

    const tallByContent = contentBottom > entryY + safeVh - 4;
    const tallByHeight = rawBottom - entryY > safeVh + 48;
    const isTall = sec.id !== 'hero' && (tallByContent || tallByHeight);

    let trailingY = entryY;
    if (isTall) {
      const desiredTrail = Math.max(contentBottom - safeVh + 24, rawBottom - safeVh);
      trailingY = clampScroll(Math.round(desiredTrail), entryY, safeMax);
    }

    const resolvedIsTall = trailingY - entryY > 24;
    if (!resolvedIsTall) {
      trailingY = entryY;
    }

    const sectionRecord = {
      id: sec.id,
      entryY,
      trailingY,
      isTall: resolvedIsTall,
      rawTop: Math.round(rawTop),
      rawBottom: Math.round(rawBottom)
    };
    builtSections.push(sectionRecord);

    pushUniqueStop({
      y: entryY,
      sectionId: sec.id,
      edge: 'entry',
      isFooter: false
    });
    if (resolvedIsTall) {
      pushUniqueStop({
        y: trailingY,
        sectionId: sec.id,
        edge: 'trailing',
        isFooter: false
      });
    }
  }

  const lastSection = builtSections[builtSections.length - 1] || null;
  const lastSectionTrailingY = lastSection ? lastSection.trailingY : null;

  let footerTopY = null;
  if (footer && typeof footer.top === 'number' && typeof footer.bottom === 'number') {
    if (safeMax - (lastSectionTrailingY ?? 0) > 24) {
      footerTopY = clampScroll(Math.round(footer.top - navClearance), 0, safeMax);
    }
  }

  return {
    vh: safeVh,
    maxScrollY: safeMax,
    navClearance,
    sections: builtSections,
    stops,
    lastSectionTrailingY,
    footerStopY: footerTopY
  };
}

/**
 * Resolves the target stop for one deliberate discrete mouse-wheel step (A).
 * Returns null when the user is mid-way through a tall section (so all content
 * stays scrollable), between distant anchors, or already at an outer edge.
 */
export function resolveDiscreteStepTarget({
  y = 0,
  direction = 1,
  model,
  boundaryTol = BOUNDARY_TOLERANCE_PX,
  isChaining = false,
  allowInterior = false,
  currentSectionId = null
} = {}) {
  if (!model || !Array.isArray(model.stops) || model.stops.length === 0) {
    return null;
  }
  const safeY = Number(y) || 0;
  const dir = direction >= 0 ? 1 : -1;

  if (!isChaining && !allowInterior) {
    // Preserve end-to-end reading inside tall sections unless at the exiting edge.
    for (let i = 0; i < model.sections.length; i += 1) {
      const sec = model.sections[i];
      if (!sec.isTall) continue;
      if (dir > 0 && safeY >= sec.entryY - boundaryTol && safeY < sec.trailingY - boundaryTol) {
        return null;
      }
      if (dir < 0 && safeY > sec.entryY + boundaryTol && safeY <= sec.trailingY + boundaryTol) {
        return null;
      }
    }

    // Must start near an aligned stop, exiting a tall section's trailing band, or in footer moving up.
    const isNearStop = model.stops.some((stop) => Math.abs(stop.y - safeY) <= boundaryTol);
    const inTallTrailingExitBand =
      dir > 0 &&
      model.sections.some(
        (sec) => sec.isTall && safeY >= sec.trailingY - boundaryTol && safeY <= sec.rawBottom
      );
    const inFooterZone =
      model.lastSectionTrailingY !== null && safeY > model.lastSectionTrailingY + boundaryTol;

    if (!isNearStop && !inTallTrailingExitBand && !inFooterZone) {
      return null;
    }

    // Inside footer below last section: scroll naturally down into Footer without forced snapping;
    // allow crisp UP return back to last section when reversing from inside a fitting footer or near its top.
    if (inFooterZone) {
      if (dir > 0) {
        return null;
      }
      const footerScrollSpan =
        model.lastSectionTrailingY !== null ? model.maxScrollY - model.lastSectionTrailingY : 0;
      const isTallFooter = footerScrollSpan > model.vh * 0.75;
      if (
        isTallFooter &&
        model.lastSectionTrailingY !== null &&
        safeY > model.lastSectionTrailingY + model.vh * 0.35
      ) {
        return null;
      }
    }
  }

  if (dir > 0) {
    for (let i = 0; i < model.stops.length; i += 1) {
      const stop = model.stops[i];
      if (isChaining && currentSectionId && stop.sectionId === currentSectionId) continue;
      if (stop.y > safeY + boundaryTol) {
        return stop;
      }
    }
    return null;
  }

  for (let i = model.stops.length - 1; i >= 0; i -= 1) {
    const stop = model.stops[i];
    if (isChaining && currentSectionId && stop.sectionId === currentSectionId) continue;
    if (stop.y < safeY - boundaryTol) {
      return stop;
    }
  }
  return null;
}

/**
 * Resolves the reverse stop when interrupting an active A transition mid-flight.
 */
export function resolveReverseInterruptionTarget({ y = 0, activeTransition, model } = {}) {
  if (!model || !Array.isArray(model.stops) || model.stops.length === 0) return null;
  const safeY = Number(y) || 0;
  const revDir = activeTransition?.direction === -1 ? 1 : -1;

  if (revDir < 0) {
    for (let i = model.stops.length - 1; i >= 0; i -= 1) {
      if (model.stops[i].y < safeY - 4) {
        return model.stops[i];
      }
    }
  } else {
    for (let i = 0; i < model.stops.length; i += 1) {
      if (model.stops[i].y > safeY + 4) {
        return model.stops[i];
      }
    }
  }

  if (activeTransition && typeof activeTransition.fromY === 'number') {
    const matched = model.stops.find((s) => Math.abs(s.y - activeTransition.fromY) <= 4);
    if (matched) return matched;
  }
  return revDir < 0 ? model.stops[0] : model.stops[model.stops.length - 1];
}

/**
 * Separates transition speed adaptation from Home section advancement authorization.
 * Normal and moderately fast multi-tick wheel gestures reach the active destination
 * section rather than skipping over #attractions (or upstream stops) mid-transition,
 * while genuine sustained rapid spins or late arrival ticks still chain cleanly.
 */
export function evaluateActiveTransitionAdvance({
  activeTransition,
  currentY = 0,
  now = 0,
  followUpNotches = 0,
  followUpDeltaPx = 0,
  speedFactor = 1,
  vh = 900
} = {}) {
  if (!activeTransition || activeTransition.isFooter) {
    return { allowAdvance: true, reason: 'footer-or-idle', progress: 1, elapsedMs: 0 };
  }

  const span = Math.abs((Number(activeTransition.targetY) || 0) - (Number(activeTransition.fromY) || 0));
  const traveled = Math.abs((Number(currentY) || 0) - (Number(activeTransition.fromY) || 0));
  const progress = span > 1 ? clampScroll(traveled / span, 0, 1) : 1;
  const remainingPx = Math.max(0, span - traveled);
  const elapsedMs = Math.max(0, (Number(now) || 0) - (Number(activeTransition.startedAt) || 0));
  const maxRemainingWindowPx = Math.max(220, Math.round((Number(vh) || 900) * 0.25));

  if (
    progress >= SECTION_ADVANCE_PROGRESS_THRESHOLD &&
    remainingPx <= maxRemainingWindowPx &&
    elapsedMs >= SECTION_ADVANCE_MIN_ELAPSED_MS
  ) {
    return { allowAdvance: true, reason: 'section-arrived', progress, elapsedMs };
  }

  if (activeTransition.isChained) {
    const canContinueRapidChain =
      followUpNotches >= SECTION_CHAIN_CONTINUATION_NOTCHES &&
      followUpDeltaPx >= SECTION_CHAIN_CONTINUATION_DELTA_PX &&
      Number(speedFactor) >= SECTION_CHAIN_CONTINUATION_SPEED_FACTOR &&
      elapsedMs >= SECTION_CHAIN_CONTINUATION_MIN_ELAPSED_MS &&
      progress >= SECTION_CHAIN_RAPID_MIN_PROGRESS;
    const canContinueLateChain = progress >= 0.7 && elapsedMs >= 180;
    if (canContinueRapidChain || canContinueLateChain) {
      return { allowAdvance: true, reason: 'chained-rapid-continuation', progress, elapsedMs };
    }
    return { allowAdvance: false, reason: 'hold-chained-destination', progress, elapsedMs };
  }

  const isSustainedRapidSpin =
    followUpNotches >= SECTION_CHAIN_RAPID_FOLLOWUP_NOTCHES &&
    followUpDeltaPx >= SECTION_CHAIN_RAPID_FOLLOWUP_DELTA_PX &&
    elapsedMs >= SECTION_CHAIN_RAPID_MIN_ELAPSED_MS &&
    progress >= SECTION_CHAIN_RAPID_MIN_PROGRESS;

  if (isSustainedRapidSpin) {
    return { allowAdvance: true, reason: 'sustained-rapid-spin', progress, elapsedMs };
  }

  return { allowAdvance: false, reason: 'protect-current-section', progress, elapsedMs };
}

/**
 * Classifies vertical wheel events into:
 * - 'ignore': horizontal or zero delta
 * - 'discrete': clear notched mouse wheel click or rapid high-res vertical wheel burst
 * - 'continuous': precision trackpad / momentum / soft small stream
 */
export function classifyWheelGesture({
  deltaX = 0,
  deltaY = 0,
  deltaMode = 0,
  now = 0,
  recentSmallStreamUntil = 0,
  hiResAcc = 0,
  hiResLastT = 0
} = {}) {
  const absX = Math.abs(Number(deltaX) || 0);
  const absY = Math.abs(Number(deltaY) || 0);

  if (absY < 0.5 || absX > absY) {
    return {
      kind: 'ignore',
      isHiResBurst: false,
      nextSmallStreamUntil: recentSmallStreamUntil,
      nextHiResAcc: 0,
      nextHiResLastT: 0
    };
  }

  const dir = deltaY > 0 ? 1 : -1;

  if (deltaMode === 1 && absY >= 1) {
    return {
      kind: 'discrete',
      direction: dir,
      isHiResBurst: false,
      nextSmallStreamUntil: 0,
      nextHiResAcc: 0,
      nextHiResLastT: 0
    };
  }

  const inSmallStream = now > 0 && now <= recentSmallStreamUntil;
  const mostlyVertical = absX <= Math.max(4, absY * 0.15);

  if (absY >= DISCRETE_WHEEL_MIN_PX && mostlyVertical && !inSmallStream) {
    return {
      kind: 'discrete',
      direction: dir,
      isHiResBurst: false,
      nextSmallStreamUntil: 0,
      nextHiResAcc: 0,
      nextHiResLastT: 0
    };
  }

  // Accumulate rapid high-resolution notched wheel sub-ticks (>= 28px, strictly vertical) inside 45ms
  const withinBurst =
    absX === 0 &&
    now > 0 &&
    hiResLastT > 0 &&
    now - hiResLastT <= DISCRETE_HIRES_WINDOW_MS &&
    Math.sign(hiResAcc || dir) === dir;

  if (mostlyVertical && absY >= DISCRETE_HIRES_SUBTICK_MIN_PX && absX === 0 && !inSmallStream) {
    const nextAcc = withinBurst ? hiResAcc + deltaY : deltaY;
    if (Math.abs(nextAcc) >= DISCRETE_HIRES_BURST_PX) {
      return {
        kind: 'discrete',
        direction: dir,
        isHiResBurst: true,
        nextSmallStreamUntil: 0,
        nextHiResAcc: 0,
        nextHiResLastT: 0
      };
    }
    return {
      kind: 'continuous',
      direction: dir,
      isHiResBurst: false,
      nextSmallStreamUntil: recentSmallStreamUntil,
      nextHiResAcc: nextAcc,
      nextHiResLastT: now
    };
  }

  return {
    kind: 'continuous',
    direction: dir,
    isHiResBurst: false,
    nextSmallStreamUntil: now + TRACKPAD_STREAM_WINDOW_MS,
    nextHiResAcc: 0,
    nextHiResLastT: 0
  };
}

/**
 * Evaluates whether idle boundary alignment (B) should run after an eligible
 * trackpad or touch scroll settles. Returns null when far from anchors,
 * movement < minMovementPx, zoomed, or near/entering Footer.
 */
export function evaluateIdleAlignment({
  y = 0,
  gestureStartY = 0,
  model,
  proximityPx = ALIGNMENT_MAX_PROXIMITY_DESKTOP_PX,
  minMovementPx = ALIGNMENT_MIN_MOVEMENT_PX,
  deadzonePx = ALIGNMENT_DEADZONE_PX,
  zoomed = false
} = {}) {
  if (zoomed || !model || !Array.isArray(model.stops)) return null;

  const safeY = Number(y) || 0;
  const startY = Number(gestureStartY) || 0;
  if (Math.abs(safeY - startY) < minMovementPx) {
    return null;
  }

  const lastTrailing = model.lastSectionTrailingY;
  if (lastTrailing !== null) {
    const movedDownIntoFooter = startY <= lastTrailing + 40 && safeY > lastTrailing + deadzonePx;
    const nearPageBottomWithFooter =
      model.footerStopY !== null && safeY >= model.maxScrollY - FOOTER_CLEAR_BOTTOM_MARGIN_PX;
    if (safeY > lastTrailing + proximityPx || movedDownIntoFooter || nearPageBottomWithFooter) {
      return null;
    }
  }

  let best = null;
  for (let i = 0; i < model.stops.length; i += 1) {
    const stop = model.stops[i];
    if (stop.isFooter) continue;
    const dist = Math.abs(stop.y - safeY);
    if (dist > deadzonePx && dist <= proximityPx) {
      if (!best || dist < best.dist) {
        best = {
          targetY: stop.y,
          sectionId: stop.sectionId,
          edge: stop.edge,
          dist
        };
      }
    }
  }

  return best;
}

/**
 * Determines whether a visualViewport resize (pinch zoom or dynamic mobile browser
 * chrome bar expand/collapse during touch/alignment) should cancel pending or
 * active idle alignment so layout changes never cause unsolicited scroll jumps.
 */
export function shouldCancelAlignmentOnViewportResize({
  prevHeight = 0,
  nextHeight = 0,
  zoomed = false,
  isTouching = false,
  hasPendingTouchB = false,
  hasActiveBTween = false
} = {}) {
  if (zoomed) return true;
  const deltaH = Math.abs((Number(nextHeight) || 0) - (Number(prevHeight) || 0));
  if (deltaH > 24 && (isTouching || hasPendingTouchB || hasActiveBTween)) {
    return true;
  }
  return false;
}



/**
 * Coordinates Home section stepping (A), gentle idle alignment (B), and
 * transition-coupled section reveals (C) on top of the single Lenis + GSAP ticker.
 */
export function createHomeSectionScrollController({
  rootEl,
  gsapInstance,
  allowStepA = false,
  allowIdleAlignB = false,
  isLocked = () => false,
  getController = () => null,
  registerVirtualScroll = () => () => {},
  subscribeController = () => () => {},
  subscribeLock = () => () => {},
  registerSync = () => () => {},
  onRevealSection = () => {}
} = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !rootEl) {
    return {
      recompute: () => null,
      getModel: () => null,
      suppressProgrammatic: () => {},
      cancelMotion: () => {},
      destroy: () => {}
    };
  }

  let destroyed = false;
  let model = null;
  let modelRafId = null;

  let recentSmallStreamUntil = 0;
  let hiResAcc = 0;
  let hiResLastT = 0;
  let hiResOriginY = 0;
  let hiResBurstTicks = 0;
  let hiResConfirmTimerId = null;
  let hiResCandidate = null;
  let suppressUntilT = 0;
  const velocityTracker = createWheelVelocityTracker();

  // Transition A state (managed via single Lenis instance)
  let activeA = null;
  let aRevealTimeoutId = null;

  // Alignment B state
  let pendingBSource = null; // 'trackpad-wheel' | 'touch' | null
  let gestureStartY = window.scrollY;
  let isTouching = false;
  let touchWasPinch = false;
  let touchHadMove = false;
  let nativeIdleTimerId = null;
  let trackpadSettleTimerId = null;
  let activeBTween = null;
  let lenisBRunning = false;
  let lastViewportHeight =
    (typeof window !== 'undefined' && (window.visualViewport?.height || window.innerHeight)) || 0;

  let offControllerSub = null;
  let offLenisScroll = null;
  let offVirtualScroll = null;
  let offLockSub = null;
  let offSyncSub = null;
  let resizeObserver = null;

  const isZoomed = () => Boolean(window.visualViewport && window.visualViewport.scale > 1.02);

  const cancelHiResCandidate = ({ markTrackpadStreamAt = 0 } = {}) => {
    if (hiResConfirmTimerId !== null) {
      window.clearTimeout(hiResConfirmTimerId);
      hiResConfirmTimerId = null;
    }
    hiResCandidate = null;
    hiResBurstTicks = 0;
    if (markTrackpadStreamAt > 0) {
      recentSmallStreamUntil = Math.max(
        recentSmallStreamUntil,
        markTrackpadStreamAt + TRACKPAD_STREAM_WINDOW_MS
      );
      hiResAcc = 0;
      hiResLastT = 0;
    }
  };

  const clearTimers = () => {
    cancelHiResCandidate();
    if (aRevealTimeoutId !== null) {
      window.clearTimeout(aRevealTimeoutId);
      aRevealTimeoutId = null;
    }
    if (nativeIdleTimerId !== null) {
      window.clearTimeout(nativeIdleTimerId);
      nativeIdleTimerId = null;
    }
    if (trackpadSettleTimerId !== null) {
      window.clearTimeout(trackpadSettleTimerId);
      trackpadSettleTimerId = null;
    }
  };

  const stopBTween = () => {
    if (activeBTween) {
      activeBTween.kill();
      activeBTween = null;
    }
    if (lenisBRunning) {
      lenisBRunning = false;
      const lenis = getController()?.getInstance?.();
      if (lenis && lenis.isScrolling === 'smooth' && !activeA) {
        lenis.reset();
      }
    }
  };

  const cancelActiveA = ({ haltLenisAtCurrent = false } = {}) => {
    if (aRevealTimeoutId !== null) {
      window.clearTimeout(aRevealTimeoutId);
      aRevealTimeoutId = null;
    }
    if (!activeA) return;
    const prevA = activeA;
    activeA = null;
    if (haltLenisAtCurrent) {
      const lenis = getController()?.getInstance?.();
      if (lenis) {
        lenis.reset();
      }
    }
    return prevA;
  };

  const cancelAllMotion = ({ haltLenisAtCurrent = false, clearPendingB = true } = {}) => {
    clearTimers();
    stopBTween();
    cancelActiveA({ haltLenisAtCurrent });
    velocityTracker.reset();
    if (clearPendingB) {
      pendingBSource = null;
    }
  };

  const suppressProgrammatic = (durationMs = PROGRAMMATIC_SUPPRESS_WINDOW_MS) => {
    suppressUntilT = performance.now() + durationMs;
    cancelAllMotion({ haltLenisAtCurrent: false, clearPendingB: true });
  };

  const measureModelNow = () => {
    if (destroyed || !rootEl) return null;
    const scrollY = window.scrollY;
    const vh = window.innerHeight || document.documentElement.clientHeight || 900;
    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - vh);

    const navEl = document.querySelector('.navbar-inner') || document.querySelector('.navbar');
    let navBottom = 0;
    if (navEl) {
      const navStyle = window.getComputedStyle(document.querySelector('.navbar') || navEl);
      if (navStyle?.position === 'fixed' && navStyle?.display !== 'none') {
        const nr = navEl.getBoundingClientRect();
        if (nr.height > 0 && nr.bottom > 0) {
          navBottom = nr.bottom;
        }
      }
    }

    const measuredSections = [];
    for (const id of HOME_SECTION_IDS) {
      const el = rootEl.querySelector(`#${id}`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.height <= 0) continue;

      let headingEl = null;
      let endEl = null;
      if (id === 'attractions') {
        headingEl = el.querySelector('.attractions-title') || el.querySelector('.attractions-header');
        endEl = el.querySelector('.attractions-cta-wrapper') || el.querySelector('.attractions-container');
      } else if (id === 'top-places') {
        headingEl = el.querySelector('.travel-diaries-title') || el.querySelector('.travel-diaries-header');
        endEl = el.querySelector('.travel-diaries-cta-wrapper') || el.querySelector('.travel-diaries-container');
      } else if (id === 'hero') {
        headingEl = el.querySelector('.hero-content');
        endEl = headingEl;
      }

      const headingRect = headingEl ? headingEl.getBoundingClientRect() : r;
      const endRect = endEl ? endEl.getBoundingClientRect() : r;

      measuredSections.push({
        id,
        top: r.top + scrollY,
        bottom: r.bottom + scrollY,
        headingTop: headingRect.top + scrollY,
        contentBottom: Math.max(endRect.bottom + scrollY, r.top + scrollY)
      });
    }

    const footerEl = document.querySelector('footer.footer');
    let footerRectObj = null;
    if (footerEl) {
      const fr = footerEl.getBoundingClientRect();
      if (fr.height > 0) {
        footerRectObj = { top: fr.top + scrollY, bottom: fr.bottom + scrollY };
      }
    }

    model = computeHomeSectionModel({
      vh,
      maxScrollY,
      navBottom,
      sections: measuredSections,
      footer: footerRectObj
    });
    return model;
  };

  const scheduleRecompute = () => {
    if (destroyed || modelRafId !== null) return;
    modelRafId = window.requestAnimationFrame(() => {
      modelRafId = null;
      measureModelNow();
    });
  };

  const runAlignmentB = (source) => {
    if (destroyed || !allowIdleAlignB) return;
    if (pendingBSource !== source) return;
    pendingBSource = null;

    const now = performance.now();
    if (now < suppressUntilT || activeA || isLocked() || isTouching || touchWasPinch || isZoomed()) {
      return;
    }

    const currentModel = model || measureModelNow();
    if (!currentModel) return;

    const lenis = getController()?.getInstance?.();
    const curY = lenis ? lenis.animatedScroll : window.scrollY;
    const isTouchRun = source === 'touch';
    const proximityPx = getProximityRangePx(currentModel.vh, isTouchRun);

    const candidate = evaluateIdleAlignment({
      y: curY,
      gestureStartY,
      model: currentModel,
      proximityPx,
      minMovementPx: ALIGNMENT_MIN_MOVEMENT_PX,
      deadzonePx: ALIGNMENT_DEADZONE_PX,
      zoomed: isZoomed()
    });

    if (!candidate) return;

    if (lenis && allowStepA && !isTouchRun) {
      lenisBRunning = true;
      lenis.scrollTo(candidate.targetY, {
        duration: ALIGNMENT_DURATION_S,
        easing: easeOutQuartic,
        programmatic: true,
        userData: { phase4Kind: 'B' },
        onComplete: () => {
          lenisBRunning = false;
        }
      });
    } else if (gsapInstance?.to) {
      const proxy = { y: window.scrollY };
      activeBTween = gsapInstance.to(proxy, {
        y: candidate.targetY,
        duration: ALIGNMENT_DURATION_S,
        ease: 'power2.out',
        onUpdate: () => {
          if (isTouching || isLocked() || isZoomed() || !allowIdleAlignB) {
            stopBTween();
            return;
          }
          window.scrollTo({ top: proxy.y, behavior: 'instant' });
        },
        onComplete: () => {
          activeBTween = null;
        }
      });
    }
  };

  const startTransitionA = (
    targetStop,
    dir,
    fromY,
    now,
    speedFactor = 1,
    { isChained = false } = {}
  ) => {
    const lenis = getController()?.getInstance?.();
    if (!lenis || lenis.isStopped || lenis.isLocked) return false;

    clearTimers();
    stopBTween();
    pendingBSource = null;

    const currentModel = model || measureModelNow();
    const clampedTarget = clampScroll(
      targetStop.y,
      0,
      Math.max(0, Math.min(lenis.limit ?? currentModel.maxScrollY, currentModel.maxScrollY))
    );

    if (Math.abs(clampedTarget - lenis.animatedScroll) <= 1.5) {
      return false;
    }

    const token = {
      type: 'A',
      direction: dir,
      fromY,
      targetY: clampedTarget,
      sectionId: targetStop.sectionId,
      isFooter: Boolean(targetStop.isFooter),
      startedAt: now,
      isChained: Boolean(isChained),
      followUpNotches: 0,
      followUpDeltaPx: 0
    };
    activeA = token;

    const transitionDurationS = computeTransitionDurationS({
      fromY: lenis.animatedScroll,
      toY: clampedTarget,
      vh: currentModel?.vh,
      speedFactor
    });

    lenis.scrollTo(clampedTarget, {
      duration: transitionDurationS,
      easing: easeSmoothSectionTransition,
      programmatic: true,
      userData: { phase4Kind: 'A', sectionId: targetStop.sectionId },
      onComplete: () => {
        if (activeA === token) {
          activeA = null;
          pendingBSource = null;
        }
      }
    });

    return true;
  };

  const armHiResBurstConfirmation = (direction, now, originY, initialTicks) => {
    const schedule = () => {
      if (hiResConfirmTimerId !== null) window.clearTimeout(hiResConfirmTimerId);
      hiResConfirmTimerId = window.setTimeout(() => {
        hiResConfirmTimerId = null;
        const cand = hiResCandidate;
        hiResCandidate = null;
        if (
          destroyed ||
          !cand ||
          !allowStepA ||
          activeA ||
          isLocked() ||
          isTouching ||
          isZoomed() ||
          performance.now() < suppressUntilT
        ) {
          return;
        }
        const lenis = getController()?.getInstance?.();
        if (!lenis || lenis.isStopped || lenis.isLocked) return;
        const currentModel = model || measureModelNow();
        const curY = lenis.animatedScroll;
        const stop = resolveDiscreteStepTarget({
          y: cand.originY,
          direction: cand.direction,
          model: currentModel
        });
        if (stop) {
          const fireNow = performance.now();
          const vel = velocityTracker.evaluate({
            deltaPx: DISCRETE_HIRES_BURST_PX,
            direction: cand.direction,
            now: fireNow
          });
          startTransitionA(stop, cand.direction, curY, fireNow, vel.speedFactor);
        }
      }, HIRES_CONFIRM_WAIT_MS);
    };

    if (!hiResCandidate) {
      hiResCandidate = {
        direction,
        originY,
        tickCount: Math.max(2, initialTicks || 2)
      };
    } else {
      hiResCandidate.tickCount += 1;
    }
    if (hiResCandidate.tickCount > HIRES_MAX_STREAM_TICKS) {
      cancelHiResCandidate({ markTrackpadStreamAt: now });
      return false;
    }
    schedule();
    return true;
  };

  const handleVirtualScroll = (data) => {
    if (destroyed || !data || !data.event) return true;
    const { event, deltaX, deltaY } = data;
    if (event.type !== 'wheel') return true;
    if (isLocked() || isTouching || isZoomed()) return true;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return true;
    if (isWheelPreventedByNode(event)) return true;

    const now = performance.now();
    if (now < suppressUntilT) {
      recentSmallStreamUntil = 0;
      return true;
    }

    const lenis = getController()?.getInstance?.();
    if (!lenis || lenis.isStopped || lenis.isLocked) return true;

    const prevHiResLastT = hiResLastT;
    const prevHiResAcc = hiResAcc;
    const cls = classifyWheelGesture({
      deltaX,
      deltaY,
      deltaMode: event.deltaMode || 0,
      now,
      recentSmallStreamUntil,
      hiResAcc,
      hiResLastT
    });
    recentSmallStreamUntil = cls.nextSmallStreamUntil;
    hiResAcc = cls.nextHiResAcc;
    hiResLastT = cls.nextHiResLastT;

    let burstTickCountForConfirm = hiResBurstTicks;
    if (cls.isHiResBurst) {
      burstTickCountForConfirm = (prevHiResLastT > 0 ? hiResBurstTicks : 0) + 1;
      if (prevHiResAcc === 0) {
        hiResOriginY = lenis.animatedScroll;
      }
      hiResBurstTicks = 0;
    } else if (hiResLastT > 0) {
      if (prevHiResAcc === 0 || prevHiResLastT === 0) {
        hiResOriginY = lenis.animatedScroll;
        hiResBurstTicks = 1;
      } else {
        hiResBurstTicks += 1;
      }
    } else if (!hiResCandidate) {
      hiResBurstTicks = 0;
    }

    if (cls.kind === 'ignore') {
      cancelHiResCandidate();
      return true;
    }

    const currentModelForNorm = model || measureModelNow();
    const normalizedDeltaY = normalizeWheelDeltaY({
      deltaY,
      deltaMode: event.deltaMode || 0,
      vh: currentModelForNorm?.vh
    });

    // If a high-res burst candidate is waiting to settle, promote 5+ continuous medium ticks into trackpad scroll
    if (hiResCandidate) {
      const absDeltaY = Math.abs(Number(deltaY) || 0);
      if (
        cls.direction !== hiResCandidate.direction ||
        Math.abs(Number(deltaX) || 0) > 0 ||
        absDeltaY < DISCRETE_HIRES_SUBTICK_MIN_PX
      ) {
        cancelHiResCandidate({ markTrackpadStreamAt: now });
        velocityTracker.reset();
      } else if (absDeltaY < DISCRETE_WHEEL_MIN_PX) {
        armHiResBurstConfirmation(cls.direction, now, hiResOriginY, burstTickCountForConfirm);
        return true;
      } else {
        cancelHiResCandidate();
      }
    }

    if (cls.kind === 'continuous' && !hiResLastT) {
      velocityTracker.reset();
    }

    // If an A transition is currently running:
    if (activeA) {
      if (cls.direction === activeA.direction) {
        if (allowStepA && cls.kind === 'discrete') {
          const vel = velocityTracker.evaluate({
            deltaPx: normalizedDeltaY,
            direction: cls.direction,
            now
          });
          if (!vel.isSameBurstEcho) {
            activeA.followUpNotches += 1;
            activeA.followUpDeltaPx += Math.abs(normalizedDeltaY);
          }
          if (vel.shouldAcceptStep) {
            const currentModel = currentModelForNorm || measureModelNow();
            const advanceGate = evaluateActiveTransitionAdvance({
              activeTransition: activeA,
              currentY: lenis.animatedScroll,
              now,
              followUpNotches: activeA.followUpNotches,
              followUpDeltaPx: activeA.followUpDeltaPx,
              speedFactor: vel.speedFactor,
              vh: currentModel?.vh
            });
            if (!advanceGate.allowAdvance) {
              if (event.cancelable) event.preventDefault();
              return false;
            }
            const nextStop = activeA.isFooter
              ? null
              : resolveDiscreteStepTarget({
                  y: activeA.targetY,
                  direction: cls.direction,
                  model: currentModel,
                  isChaining: true,
                  currentSectionId: activeA.sectionId
                });
            if (nextStop) {
              if (event.cancelable) event.preventDefault();
              cancelActiveA({ haltLenisAtCurrent: false });
              startTransitionA(nextStop, cls.direction, lenis.animatedScroll, now, vel.speedFactor, {
                isChained: true
              });
              return false;
            }
            // Progress swiftly through the Footer when rapidly spinning past the last section stop
            const limitY = Math.max(
              0,
              Math.min(lenis.limit ?? currentModel?.maxScrollY ?? 0, currentModel?.maxScrollY ?? 0)
            );
            const lastSec = currentModel?.sections?.[currentModel.sections.length - 1] || null;
            const atOrPastLastSection =
              activeA.isFooter ||
              (lastSec && activeA.sectionId === lastSec.id) ||
              activeA.targetY >= (currentModel?.lastSectionTrailingY ?? Infinity) - BOUNDARY_TOLERANCE_PX;
            if (cls.direction > 0 && atOrPastLastSection) {
              const anchorY = Math.max(activeA.targetY, currentModel?.lastSectionTrailingY ?? 0);
              if (anchorY < limitY - 2) {
                const stepPx = Math.max(Math.round(Math.abs(normalizedDeltaY) * 1.45), 180);
                const nextFooterY = clampScroll(anchorY + stepPx, 0, limitY);
                if (event.cancelable) event.preventDefault();
                cancelActiveA({ haltLenisAtCurrent: false });
                startTransitionA(
                  { y: nextFooterY, sectionId: 'footer', edge: 'footer', isFooter: true },
                  1,
                  lenis.animatedScroll,
                  now,
                  vel.speedFactor
                );
                return false;
              }
              if (lenis.animatedScroll >= limitY - 2) {
                cancelActiveA({ haltLenisAtCurrent: false });
                return true;
              }
              if (event.cancelable) event.preventDefault();
              return false;
            }
          }
        }

        if (event.cancelable) event.preventDefault();
        return false;
      }
      // Deliberate reverse discrete input interrupts cleanly and returns toward previous boundary
      if (cls.kind === 'discrete') {
        const curY = lenis.animatedScroll;
        const currentModel = currentModelForNorm || measureModelNow();
        const reverseTarget = resolveReverseInterruptionTarget({
          y: curY,
          activeTransition: activeA,
          model: currentModel
        });
        cancelActiveA({ haltLenisAtCurrent: false });
        const vel = velocityTracker.evaluate({
          deltaPx: normalizedDeltaY,
          direction: cls.direction,
          now
        });
        if (reverseTarget) {
          if (event.cancelable) event.preventDefault();
          startTransitionA(reverseTarget, cls.direction, curY, now, vel.speedFactor);
          return false;
        }
      }
      // Small reverse trackpad input yields immediately to free scrolling
      cancelActiveA({ haltLenisAtCurrent: true });
      velocityTracker.reset();
      gestureStartY = lenis.animatedScroll;
      pendingBSource = allowIdleAlignB ? 'trackpad-wheel' : null;
      return true;
    }

    // Cancel any ongoing gentle B tween immediately on fresh wheel input
    if (lenisBRunning || activeBTween) {
      stopBTween();
    }

    if (allowStepA && cls.kind === 'discrete') {
      if (cls.isHiResBurst) {
        armHiResBurstConfirmation(cls.direction, now, hiResOriginY, burstTickCountForConfirm);
        return true;
      }

      const vel = velocityTracker.evaluate({
        deltaPx: normalizedDeltaY,
        direction: cls.direction,
        now
      });
      if (!vel.shouldAcceptStep) {
        if (event.cancelable) event.preventDefault();
        return false;
      }

      const currentModel = currentModelForNorm || measureModelNow();
      const curY = lenis.animatedScroll;
      const targetStop = resolveDiscreteStepTarget({
        y: curY,
        direction: cls.direction,
        model: currentModel,
        allowInterior: vel.speedFactor > 1.05
      });

      if (targetStop) {
        if (event.cancelable) event.preventDefault();
        const started = startTransitionA(targetStop, cls.direction, curY, now, vel.speedFactor);
        if (started) return false;
      }
    }

    // Continuous trackpad or non-boundary wheel flows through Lenis smooth wheel cleanly
    if (allowIdleAlignB) {
      if (pendingBSource !== 'trackpad-wheel') {
        gestureStartY = lenis.animatedScroll;
      }
      pendingBSource = 'trackpad-wheel';
      if (trackpadSettleTimerId !== null) {
        window.clearTimeout(trackpadSettleTimerId);
        trackpadSettleTimerId = null;
      }
    }
    return true;
  };

  // Track Lenis idle completion for trackpad B settlement
  const bindController = (controller) => {
    if (offLenisScroll) {
      offLenisScroll();
      offLenisScroll = null;
    }
    const lenis = controller?.getInstance?.();
    if (!lenis) return;

    offLenisScroll = lenis.on('scroll', (inst) => {
      if (destroyed) return;
      if (pendingBSource === 'trackpad-wheel' && inst.isScrolling === false && !activeA && !isTouching) {
        if (trackpadSettleTimerId !== null) window.clearTimeout(trackpadSettleTimerId);
        trackpadSettleTimerId = window.setTimeout(() => {
          trackpadSettleTimerId = null;
          if (!destroyed && pendingBSource === 'trackpad-wheel' && inst.isScrolling === false) {
            runAlignmentB('trackpad-wheel');
          }
        }, 120);
      } else if (pendingBSource === 'trackpad-wheel' && inst.isScrolling === 'smooth' && trackpadSettleTimerId !== null) {
        window.clearTimeout(trackpadSettleTimerId);
        trackpadSettleTimerId = null;
      }
    });
  };

  // Native touch + interruption handlers (works seamlessly when Lenis is absent on mobile/hybrid touch)
  const onTouchStart = (e) => {
    cancelAllMotion({ haltLenisAtCurrent: true, clearPendingB: true });
    isTouching = true;
    touchHadMove = false;
    if ((e.touches && e.touches.length > 1) || isZoomed()) {
      touchWasPinch = true;
    } else if (!touchWasPinch || (e.touches && e.touches.length <= 1)) {
      touchWasPinch = Boolean(e.touches && e.touches.length > 1) || isZoomed();
      gestureStartY = window.scrollY;
    }
  };

  const onTouchMove = (e) => {
    if (e.touches && e.touches.length > 1) {
      touchWasPinch = true;
      cancelAllMotion({ haltLenisAtCurrent: false, clearPendingB: true });
      return;
    }
    touchHadMove = true;
  };

  const scheduleTouchIdleAlign = () => {
    if (nativeIdleTimerId !== null) window.clearTimeout(nativeIdleTimerId);
    nativeIdleTimerId = window.setTimeout(() => {
      nativeIdleTimerId = null;
      if (!destroyed && pendingBSource === 'touch' && !isTouching) {
        runAlignmentB('touch');
      }
    }, 210);
  };

  const onTouchEndOrCancel = (e) => {
    const remaining = e.touches ? e.touches.length : 0;
    if (e.type !== 'touchcancel' && remaining > 0) return;
    isTouching = false;
    const hadMove = touchHadMove;
    touchHadMove = false;
    if (touchWasPinch || isZoomed() || !hadMove || !allowIdleAlignB) {
      touchWasPinch = false;
      pendingBSource = null;
      return;
    }
    pendingBSource = 'touch';
    scheduleTouchIdleAlign();
  };

  const onNativeScroll = () => {
    if (activeBTween) return;
    if (pendingBSource === 'touch' && !isTouching) {
      scheduleTouchIdleAlign();
    } else if (!isTouching && !touchHadMove && !activeA && !lenisBRunning && pendingBSource === null) {
      // Unrelated native scroll (scrollbar drag, keyboard, focus jump)
      gestureStartY = window.scrollY;
    }
  };

  const onNativeScrollEnd = () => {
    if (pendingBSource === 'touch' && !isTouching) {
      if (nativeIdleTimerId !== null) {
        window.clearTimeout(nativeIdleTimerId);
        nativeIdleTimerId = null;
      }
      runAlignmentB('touch');
    }
  };

  const onKeyDown = (e) => {
    if (!NAVIGATION_KEYS.has(e.key)) return;
    cancelAllMotion({ haltLenisAtCurrent: true, clearPendingB: true });
    suppressProgrammatic(220);
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.clientX >= document.documentElement.clientWidth) {
      // Scrollbar interaction cancels any pending/active smoothing cleanly
      cancelAllMotion({ haltLenisAtCurrent: true, clearPendingB: true });
      suppressProgrammatic(350);
    } else if (activeA || lenisBRunning || activeBTween) {
      stopBTween();
    }
  };

  const onVisualViewportChange = () => {
    const nextHeight = window.visualViewport?.height || window.innerHeight || 0;
    const cancelTouchB = shouldCancelAlignmentOnViewportResize({
      prevHeight: lastViewportHeight,
      nextHeight,
      zoomed: isZoomed(),
      isTouching,
      hasPendingTouchB: pendingBSource === 'touch',
      hasActiveBTween: Boolean(activeBTween)
    });
    lastViewportHeight = nextHeight;

    if (isZoomed()) {
      cancelAllMotion({ haltLenisAtCurrent: false, clearPendingB: true });
    } else if (cancelTouchB) {
      stopBTween();
      if (nativeIdleTimerId !== null) {
        window.clearTimeout(nativeIdleTimerId);
        nativeIdleTimerId = null;
      }
      pendingBSource = null;
      gestureStartY = window.scrollY;
    }
    scheduleRecompute();
  };

  // Wire subscriptions and listeners once
  offVirtualScroll = registerVirtualScroll(handleVirtualScroll);
  offControllerSub = subscribeController(bindController);
  offLockSub = subscribeLock((locked) => {
    if (locked) {
      cancelAllMotion({ haltLenisAtCurrent: false, clearPendingB: true });
    }
  });
  offSyncSub = registerSync(() => {
    suppressProgrammatic(PROGRAMMATIC_SUPPRESS_WINDOW_MS);
  });

  const onWindowBlurOrVisibility = () => {
    velocityTracker.reset();
    if (activeA) {
      activeA.followUpNotches = 0;
      activeA.followUpDeltaPx = 0;
    }
    clearTimers();
  };

  window.addEventListener('touchstart', onTouchStart, { passive: true });
  window.addEventListener('touchmove', onTouchMove, { passive: true });
  window.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
  window.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });
  window.addEventListener('scroll', onNativeScroll, { passive: true });
  window.addEventListener('scrollend', onNativeScrollEnd, { passive: true });
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('resize', scheduleRecompute, { passive: true });
  window.addEventListener('blur', onWindowBlurOrVisibility);
  document.addEventListener('visibilitychange', onWindowBlurOrVisibility);
  window.visualViewport?.addEventListener('resize', onVisualViewportChange);

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      scheduleRecompute();
    });
    resizeObserver.observe(rootEl);
  }

  measureModelNow();

  return {
    recompute: measureModelNow,
    getModel: () => model,
    suppressProgrammatic,
    cancelMotion: cancelAllMotion,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      cancelAllMotion({ haltLenisAtCurrent: false, clearPendingB: true });
      if (modelRafId !== null) {
        window.cancelAnimationFrame(modelRafId);
        modelRafId = null;
      }
      if (offVirtualScroll) offVirtualScroll();
      if (offControllerSub) offControllerSub();
      if (offLenisScroll) offLenisScroll();
      if (offLockSub) offLockSub();
      if (offSyncSub) offSyncSub();
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEndOrCancel);
      window.removeEventListener('touchcancel', onTouchEndOrCancel);
      window.removeEventListener('scroll', onNativeScroll);
      window.removeEventListener('scrollend', onNativeScrollEnd);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', scheduleRecompute);
      window.removeEventListener('blur', onWindowBlurOrVisibility);
      document.removeEventListener('visibilitychange', onWindowBlurOrVisibility);
      window.visualViewport?.removeEventListener('resize', onVisualViewportChange);
    }
  };
}
